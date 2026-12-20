import * as k8s from "../../client/index.js";
import { isNotFoundError } from "../../client/errors.js";
import { retryConflicts } from "../../retry.js";
import type { EventRecorder } from "../../client-go/tools/record/event.js";
import { EventRecorderImpl } from "../events.js";
import type { ProcessContext } from "../cri/index.js";
import { BaseImage } from "./base.js";
import { Mutex } from "../../go/sync/mutex.js";
import * as time from "../../go/time.js";
import {
	SELECTED_NODE_ANNOTATION,
	effectiveNodeLabels,
	nodeMatchesAllowedTopologies,
	nodeMatchesVolumeNodeAffinity,
	pvMatchesClaim,
	resolveClaimStorageClassName,
} from "./volume-helpers.js";

function podKey(pod: V1Pod): string {
	return `${pod.metadata?.namespace ?? "default"}/${pod.metadata?.name ?? ""}`;
}

type V1Pod = k8s.V1Pod;

// Models staging/src/k8s.io/api/core/v1/toleration.go Toleration.ToleratesTaint.
function toleratesTaint(toleration: k8s.V1Toleration, taint: k8s.V1Taint): boolean {
	if (toleration.effect && toleration.effect !== taint.effect) {
		return false;
	}
	if (toleration.key && toleration.key !== taint.key) {
		return false;
	}
	switch (toleration.operator ?? "") {
		case "":
		case "Equal":
			return (toleration.value ?? "") === (taint.value ?? "");
		case "Exists":
			return true;
		default:
			return false;
	}
}

// Models the filter of pkg/scheduler/framework/plugins/tainttoleration: only
// NoSchedule and NoExecute taints keep a pod off a node.
function findUntoleratedTaint(node: k8s.V1Node, pod: V1Pod): k8s.V1Taint | undefined {
	return (node.spec?.taints ?? []).find(
		(taint) =>
			(taint.effect === "NoSchedule" || taint.effect === "NoExecute") &&
			!(pod.spec?.tolerations ?? []).some((toleration) => toleratesTaint(toleration, taint)),
	);
}

export class Scheduler extends BaseImage {
	static readonly imageName = "webernetes/kube-scheduler";
	static readonly imageVersion = "1.0";

	readonly defaultCommand = ["kube-scheduler"];
	private events: EventRecorder | undefined;
	private informer: k8s.Informer<V1Pod> | undefined;
	private pvcInformer: k8s.Informer<k8s.V1PersistentVolumeClaim> | undefined;
	private pvInformer: k8s.Informer<k8s.V1PersistentVolume> | undefined;
	private nodeInformer: k8s.Informer<k8s.V1Node> | undefined;
	private readonly pending = new Set<string>();
	private readonly needsReschedule = new Set<string>();
	private readonly knownPods = new Map<string, V1Pod>();
	private readonly pendingBindingsByNode = new Map<string, number>();
	private readonly schedulingLock = new Mutex();
	private readonly lastFailedReason = new Map<string, string>();

	override async exec(ctx: ProcessContext, argv: readonly string[]): Promise<number> {
		if (argv[0] !== "kube-scheduler") {
			return await super.exec(ctx, argv);
		}
		this.events = new EventRecorderImpl({
			ctx,
			api: ctx.api.corev1,
			component: "default-scheduler",
			timestampFormat: "eventTime",
		});
		this.informer = k8s.makeInformer(
			ctx.kubeConfig,
			"/api/v1/pods",
			async () => await ctx.api.corev1.listPodForAllNamespaces(),
		);
		this.pvcInformer = k8s.makeInformer(
			ctx.kubeConfig,
			"/api/v1/persistentvolumeclaims",
			async () => await ctx.api.corev1.listPersistentVolumeClaimForAllNamespaces(),
		);
		this.pvInformer = k8s.makeInformer(
			ctx.kubeConfig,
			"/api/v1/persistentvolumes",
			async () => await ctx.api.corev1.listPersistentVolume(),
		);
		this.nodeInformer = k8s.makeInformer(
			ctx.kubeConfig,
			"/api/v1/nodes",
			async () => await ctx.api.corev1.listNode(),
		);

		this.informer.on("add", (pod) => {
			this.knownPods.set(podKey(pod), pod);
			this.schedulePod(ctx, pod);
		});
		this.informer.on("update", (pod) => {
			this.knownPods.set(podKey(pod), pod);
			this.schedulePod(ctx, pod);
		});
		this.informer.on("delete", (pod) => {
			const key = podKey(pod);
			this.knownPods.delete(key);
			this.lastFailedReason.delete(key);
		});

		const rescheduleUnboundPods = () => {
			for (const pod of this.knownPods.values()) {
				if (!pod.spec?.nodeName && !pod.metadata?.deletionTimestamp) {
					this.schedulePod(ctx, pod);
				}
			}
		};
		this.pvcInformer.on("add", rescheduleUnboundPods);
		this.pvcInformer.on("update", rescheduleUnboundPods);
		this.pvInformer.on("add", rescheduleUnboundPods);
		this.pvInformer.on("update", rescheduleUnboundPods);
		this.nodeInformer.on("add", rescheduleUnboundPods);
		this.nodeInformer.on("update", rescheduleUnboundPods);

		await this.informer.start();
		await this.pvcInformer.start();
		await this.pvInformer.start();
		await this.nodeInformer.start();
		try {
			return await ctx.waitUntilKilled();
		} finally {
			await this.close();
		}
	}

	private async close(): Promise<void> {
		await this.informer?.stop();
		await this.pvcInformer?.stop();
		await this.pvInformer?.stop();
		await this.nodeInformer?.stop();
	}

	private schedulePod(ctx: ProcessContext, pod: V1Pod): void {
		const schedulerName = pod.spec?.schedulerName ?? "default-scheduler";
		if (
			pod.spec?.nodeName ||
			pod.metadata?.deletionTimestamp ||
			schedulerName !== "default-scheduler" ||
			!pod.metadata?.name
		) {
			return;
		}
		const key = podKey(pod);
		if (this.pending.has(key)) {
			this.needsReschedule.add(key);
			return;
		}
		this.pending.add(key);
		void this.bindPod(ctx, pod)
			.catch(() => undefined)
			.finally(() => {
				this.pending.delete(key);
				if (this.needsReschedule.delete(key)) {
					const latest = this.knownPods.get(key);
					if (latest && !latest.spec?.nodeName && !latest.metadata?.deletionTimestamp) {
						this.schedulePod(ctx, latest);
					}
				}
			});
	}

	private async recordFailedScheduling(pod: V1Pod, message: string): Promise<void> {
		const key = podKey(pod);
		if (this.lastFailedReason.get(key) === message) {
			return;
		}
		this.lastFailedReason.set(key, message);
		await this.events?.event(pod, "Warning", "FailedScheduling", message);
	}

	private async bindPod(ctx: ProcessContext, pod: V1Pod): Promise<void> {
		const selection = await this.schedulingLock.withLock(async () => {
			const res = await this.selectNodeAndClaims(ctx, pod);
			if (res.nodeName) {
				this.reserveBinding(res.nodeName);
			}
			return res;
		});

		if (!selection.nodeName) {
			if (selection.failureMessage) {
				await this.recordFailedScheduling(pod, selection.failureMessage);
			}
			return;
		}

		let bound: V1Pod | undefined;
		try {
			// For WaitForFirstConsumer claims, stamp selected-node and wait for pv-controller to bind them.
			if (selection.waitConsumerClaims.length > 0) {
				const podNamespace = pod.metadata?.namespace ?? "default";
				for (const claimName of selection.waitConsumerClaims) {
					await this.stampSelectedNodeOnClaim(ctx, podNamespace, claimName, selection.nodeName);
				}
				const allBound = await this.waitForClaimsBound(
					ctx,
					podNamespace,
					selection.waitConsumerClaims,
				);
				if (!allBound) {
					return;
				}
			}

			await retryConflicts(ctx, async () => {
				const name = pod.metadata?.name ?? "";
				const namespace = pod.metadata?.namespace ?? "default";
				const current = await ctx.api.corev1.readNamespacedPod({ name, namespace });
				if (current.spec?.nodeName || current.metadata?.deletionTimestamp) {
					return;
				}
				await ctx.api.corev1.createNamespacedPodBinding({
					name,
					namespace,
					body: {
						apiVersion: "v1",
						kind: "Binding",
						metadata: { name, namespace },
						target: {
							apiVersion: "v1",
							kind: "Node",
							name: selection.nodeName ?? "",
						},
					},
				});
				bound = await ctx.api.corev1.readNamespacedPod({ name, namespace });
			});
		} finally {
			this.releaseBinding(selection.nodeName);
		}
		if (bound) {
			this.lastFailedReason.delete(podKey(pod));
			await this.events?.event(
				bound,
				"Normal",
				"Scheduled",
				`Successfully assigned ${bound.metadata?.namespace ?? "default"}/${bound.metadata?.name ?? ""} to ${selection.nodeName}`,
			);
		}
	}

	private async selectNodeAndClaims(
		ctx: ProcessContext,
		pod: V1Pod,
	): Promise<{
		nodeName: string | undefined;
		waitConsumerClaims: string[];
		failureMessage?: string;
	}> {
		const allNodes = (await ctx.api.corev1.listNode()).items.filter((n) =>
			Boolean(n.metadata?.name),
		);
		if (allNodes.length === 0) {
			return {
				nodeName: undefined,
				waitConsumerClaims: [],
				failureMessage: "0/0 nodes are available: no nodes available to schedule pods.",
			};
		}

		let candidates = allNodes.filter((n) => !n.spec?.unschedulable);
		if (candidates.length === 0) {
			return {
				nodeName: undefined,
				waitConsumerClaims: [],
				failureMessage: `0/${allNodes.length} nodes are available: ${allNodes.length} node(s) were unschedulable.`,
			};
		}

		// Filter by taints: node.spec.taints the pod does not tolerate.
		const untolerated = new Map<string, number>();
		const unschedulableCount = allNodes.length - candidates.length;
		candidates = candidates.filter((node) => {
			const taint = findUntoleratedTaint(node, pod);
			if (!taint) {
				return true;
			}
			const reason = `node(s) had untolerated taint {${taint.key}: ${taint.value ?? ""}}`;
			untolerated.set(reason, (untolerated.get(reason) ?? 0) + 1);
			return false;
		});
		if (candidates.length === 0) {
			const reasons = [...untolerated].map(([reason, count]) => `${count} ${reason}`);
			if (unschedulableCount > 0) {
				reasons.push(`${unschedulableCount} node(s) were unschedulable`);
			}
			return {
				nodeName: undefined,
				waitConsumerClaims: [],
				failureMessage: `0/${allNodes.length} nodes are available: ${reasons.sort().join(", ")}.`,
			};
		}

		// Filter by pod.spec.nodeSelector if specified.
		if (pod.spec?.nodeSelector && Object.keys(pod.spec.nodeSelector).length > 0) {
			const selectorEntries = Object.entries(pod.spec.nodeSelector);
			candidates = candidates.filter((node) => {
				const labels = effectiveNodeLabels(node);
				return selectorEntries.every(([k, v]) => labels[k] === v);
			});
			if (candidates.length === 0) {
				return {
					nodeName: undefined,
					waitConsumerClaims: [],
					failureMessage: `0/${allNodes.length} nodes are available: ${allNodes.length} node(s) didn't match Pod's node affinity/selector.`,
				};
			}
		}

		const pvcVolumes = (pod.spec?.volumes ?? []).filter(
			(v) => v.persistentVolumeClaim !== undefined,
		);
		const waitConsumerClaims: string[] = [];

		if (pvcVolumes.length > 0) {
			const namespace = pod.metadata?.namespace ?? "default";
			const [pvsRes, scsRes] = await Promise.all([
				ctx.api.corev1.listPersistentVolume(),
				ctx.api.storagev1.listStorageClass(),
			]);
			const pvs = pvsRes.items;
			const scs = scsRes.items;
			const pvByName = new Map(
				pvs.filter((pv) => Boolean(pv.metadata?.name)).map((pv) => [pv.metadata?.name ?? "", pv]),
			);
			const scByName = new Map(
				scs.filter((sc) => Boolean(sc.metadata?.name)).map((sc) => [sc.metadata?.name ?? "", sc]),
			);

			for (const vol of pvcVolumes) {
				const claimName = vol.persistentVolumeClaim?.claimName ?? "";
				let pvc: k8s.V1PersistentVolumeClaim;
				try {
					pvc = await ctx.api.corev1.readNamespacedPersistentVolumeClaim({
						name: claimName,
						namespace,
					});
				} catch (error) {
					if (isNotFoundError(error)) {
						return {
							nodeName: undefined,
							waitConsumerClaims: [],
							failureMessage: `persistentvolumeclaim "${claimName}" not found`,
						};
					}
					throw error;
				}

				if (pvc.metadata?.deletionTimestamp) {
					return {
						nodeName: undefined,
						waitConsumerClaims: [],
						failureMessage: `persistentvolumeclaim "${claimName}" is being deleted`,
					};
				}

				if (pvc.status?.phase === "Bound" && pvc.spec?.volumeName) {
					const pv = pvByName.get(pvc.spec.volumeName);
					if (!pv) {
						return {
							nodeName: undefined,
							waitConsumerClaims: [],
							failureMessage: `persistentvolume "${pvc.spec.volumeName}" not found`,
						};
					}
					candidates = candidates.filter((node) =>
						nodeMatchesVolumeNodeAffinity(node, pv.spec?.nodeAffinity),
					);
					if (candidates.length === 0) {
						return {
							nodeName: undefined,
							waitConsumerClaims: [],
							failureMessage: `0/${allNodes.length} nodes are available: ${allNodes.length} node(s) had volume node affinity conflict.`,
						};
					}
					continue;
				}

				// Unbound PVC: check if WaitForFirstConsumer.
				const effectiveScName = resolveClaimStorageClassName(pvc, scs);
				const sc = effectiveScName ? scByName.get(effectiveScName) : undefined;
				if (sc?.volumeBindingMode === "WaitForFirstConsumer") {
					const existingSelected = pvc.metadata?.annotations?.[SELECTED_NODE_ANNOTATION];
					if (existingSelected) {
						candidates = candidates.filter((n) => n.metadata?.name === existingSelected);
					} else {
						candidates = candidates.filter((node) => {
							const hasStaticPv = pvs.some((pv) => pvMatchesClaim(pv, pvc, effectiveScName, node));
							if (hasStaticPv) {
								return true;
							}
							if (sc.provisioner && sc.provisioner !== "kubernetes.io/no-provisioner") {
								return nodeMatchesAllowedTopologies(node, sc.allowedTopologies);
							}
							return false;
						});
					}
					if (candidates.length === 0) {
						return {
							nodeName: undefined,
							waitConsumerClaims: [],
							failureMessage: `0/${allNodes.length} nodes are available: ${allNodes.length} node(s) didn't find available persistent volumes to bind.`,
						};
					}
					if (!waitConsumerClaims.includes(claimName)) {
						waitConsumerClaims.push(claimName);
					}
					continue;
				}

				// Immediate mode PVC that is still Pending.
				return {
					nodeName: undefined,
					waitConsumerClaims: [],
					failureMessage: `0/${allNodes.length} nodes are available: persistentvolumeclaim "${claimName}" is not bound.`,
				};
			}
		}

		const candidateNames = candidates.map((n) => n.metadata?.name ?? "");
		const podCountsByNode = await this.nonSystemPodCountsByNode(ctx, candidateNames);
		let bestName = candidateNames[0] ?? "";
		let bestCount = podCountsByNode.get(bestName) ?? 0;
		for (const nodeName of candidateNames.slice(1)) {
			const nodeCount = podCountsByNode.get(nodeName) ?? 0;
			if (nodeCount < bestCount) {
				bestName = nodeName;
				bestCount = nodeCount;
			}
		}
		return { nodeName: bestName, waitConsumerClaims };
	}

	private async stampSelectedNodeOnClaim(
		ctx: ProcessContext,
		namespace: string,
		claimName: string,
		nodeName: string,
	): Promise<void> {
		await retryConflicts(ctx, async () => {
			const latest = await ctx.api.corev1.readNamespacedPersistentVolumeClaim({
				name: claimName,
				namespace,
			});
			if (latest.status?.phase === "Bound" || latest.spec?.volumeName) {
				return;
			}
			if (latest.metadata?.annotations?.[SELECTED_NODE_ANNOTATION] === nodeName) {
				return;
			}
			latest.metadata ??= {};
			latest.metadata.annotations ??= {};
			latest.metadata.annotations[SELECTED_NODE_ANNOTATION] = nodeName;
			await ctx.api.corev1.replaceNamespacedPersistentVolumeClaim({
				name: claimName,
				namespace,
				body: latest,
			});
		});
	}

	private async waitForClaimsBound(
		ctx: ProcessContext,
		namespace: string,
		claimNames: readonly string[],
	): Promise<boolean> {
		for (let attempt = 0; attempt < 25; attempt++) {
			let allBound = true;
			for (const claimName of claimNames) {
				const pvc = await ctx.api.corev1.readNamespacedPersistentVolumeClaim({
					name: claimName,
					namespace,
				});
				if (pvc.status?.phase !== "Bound" || !pvc.spec?.volumeName) {
					allBound = false;
					break;
				}
			}
			if (allBound) {
				return true;
			}
			await time.after(ctx, 20).receive();
			if (ctx.err()) {
				return false;
			}
		}
		return false;
	}

	private async nonSystemPodCountsByNode(
		ctx: ProcessContext,
		nodeNames: string[],
	): Promise<Map<string, number>> {
		const counts = new Map<string, number>();
		for (const nodeName of nodeNames) {
			counts.set(nodeName, this.pendingBindingsByNode.get(nodeName) ?? 0);
		}
		const pods = (await ctx.api.corev1.listPodForAllNamespaces()).items;
		for (const pod of pods) {
			if (isSystemPod(pod) || !isScheduledActivePod(pod)) {
				continue;
			}
			const nodeName = pod.spec?.nodeName ?? "";
			if (!counts.has(nodeName)) {
				continue;
			}
			counts.set(nodeName, (counts.get(nodeName) ?? 0) + 1);
		}
		return counts;
	}

	private reserveBinding(nodeName: string): void {
		this.pendingBindingsByNode.set(nodeName, (this.pendingBindingsByNode.get(nodeName) ?? 0) + 1);
	}

	private releaseBinding(nodeName: string): void {
		const count = this.pendingBindingsByNode.get(nodeName) ?? 0;
		if (count <= 1) {
			this.pendingBindingsByNode.delete(nodeName);
			return;
		}
		this.pendingBindingsByNode.set(nodeName, count - 1);
	}
}

function isSystemPod(pod: V1Pod): boolean {
	return (pod.metadata?.namespace ?? "default") === "kube-system";
}

function isScheduledActivePod(pod: V1Pod): boolean {
	return (
		!!pod.spec?.nodeName &&
		pod.status?.phase !== "Succeeded" &&
		pod.status?.phase !== "Failed" &&
		!pod.metadata?.deletionTimestamp
	);
}
