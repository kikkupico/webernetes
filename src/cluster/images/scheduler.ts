import * as k8s from "../../client/index.js";
import { isNotFoundError } from "../../client/errors.js";
import { retryConflicts } from "../../retry.js";
import type { EventRecorder } from "../../client-go/tools/record/event.js";
import { EventRecorderImpl } from "../events.js";
import type { ProcessContext } from "../cri/index.js";
import { taintNodeUnschedulable, toleratesTaint } from "../../util/taints/taints.js";
import { BaseImage } from "./base.js";
import { fits } from "../scheduler/plugins/noderesources/fit.js";
import { Mutex } from "../../go/sync/mutex.js";
import * as time from "../../go/time.js";
import {
	SELECTED_NODE_ANNOTATION,
	effectiveNodeLabels,
	nodeMatchesAllowedTopologies,
	nodeMatchesNodeSelector,
	nodeMatchesVolumeNodeAffinity,
	pvMatchesClaim,
	resolveClaimStorageClassName,
} from "./volume-helpers.js";

function podKey(pod: V1Pod): string {
	return `${pod.metadata?.namespace ?? "default"}/${pod.metadata?.name ?? ""}`;
}

type V1Pod = k8s.V1Pod;

// Models the filter of pkg/scheduler/framework/plugins/tainttoleration: only
// NoSchedule and NoExecute taints keep a pod off a node.
function hasUntoleratedTaint(node: k8s.V1Node, pod: V1Pod): boolean {
	return (node.spec?.taints ?? []).some(
		(taint) =>
			(taint.effect === "NoSchedule" || taint.effect === "NoExecute") &&
			!(pod.spec?.tolerations ?? []).some((toleration) => toleratesTaint(toleration, taint)),
	);
}

// Models pkg/scheduler/framework/plugins/nodeunschedulable: cordoning keeps out the
// pods that do not tolerate it. Those of a DaemonSet do.
function isUnschedulableFor(node: k8s.V1Node, pod: V1Pod): boolean {
	const taint = { key: taintNodeUnschedulable, effect: "NoSchedule" };
	return (
		Boolean(node.spec?.unschedulable) &&
		!(pod.spec?.tolerations ?? []).some((toleration) => toleratesTaint(toleration, taint))
	);
}

/** What the pod's nodeSelector and required node affinity ask of the node. */
export function matchesNodeAffinity(node: k8s.V1Node, spec: k8s.V1PodSpec | undefined): boolean {
	const labels = effectiveNodeLabels(node);
	if (Object.entries(spec?.nodeSelector ?? {}).some(([key, value]) => labels[key] !== value)) {
		return false;
	}
	const required = spec?.affinity?.nodeAffinity?.requiredDuringSchedulingIgnoredDuringExecution;
	return !required || nodeMatchesNodeSelector(node, required.nodeSelectorTerms);
}

// Models pkg/scheduler/framework/plugins/nodeaffinity PreFilter: the only nodes
// worth a look, if every term of the pod's affinity names them.
function namedNodes(pod: V1Pod): Set<string> | undefined {
	const terms =
		pod.spec?.affinity?.nodeAffinity?.requiredDuringSchedulingIgnoredDuringExecution
			?.nodeSelectorTerms;
	if (!terms?.length) {
		return undefined;
	}
	const names = new Set<string>();
	for (const term of terms) {
		const fields = (term.matchFields ?? []).filter(
			(field) => field.key === "metadata.name" && field.operator === "In",
		);
		if (fields.length === 0) {
			return undefined;
		}
		const [first, ...rest] = fields.map((field) => field.values ?? []);
		for (const name of first ?? []) {
			if (rest.every((values) => values.includes(name))) {
				names.add(name);
			}
		}
	}
	return names;
}

interface PodVolumeClaims {
	/** The volume each bound claim names; undefined where that volume does not exist. */
	bound: Array<k8s.V1PersistentVolume | undefined>;
	/** Unbound claims whose class is WaitForFirstConsumer. */
	delayed: Array<{ claim: k8s.V1PersistentVolumeClaim; storageClass: k8s.V1StorageClass }>;
	volumes: k8s.V1PersistentVolume[];
}

/**
 * Why the pod cannot go on this node, in the words of the first scheduler plugin
 * that rejects it; empty if it can. The order is that of the default plugins:
 * NodeUnschedulable, TaintToleration, NodeAffinity, NodeResourcesFit, VolumeBinding.
 */
function unfitReasons(
	pod: V1Pod,
	node: k8s.V1Node,
	podsOnNode: readonly V1Pod[],
	claims: PodVolumeClaims,
): string[] {
	if (namedNodes(pod)?.has(node.metadata?.name ?? "") === false) {
		return ["node(s) didn't satisfy plugin(s) [NodeAffinity]"];
	}
	if (isUnschedulableFor(node, pod)) {
		return ["node(s) were unschedulable"];
	}
	if (hasUntoleratedTaint(node, pod)) {
		return ["node(s) had untolerated taint(s)"];
	}
	if (!matchesNodeAffinity(node, pod.spec)) {
		return ["node(s) didn't match Pod's node affinity/selector"];
	}
	const insufficient = fits(pod, node, podsOnNode);
	if (insufficient.length > 0) {
		return insufficient.map(({ reason }) => reason);
	}
	if (claims.bound.includes(undefined)) {
		return ["node(s) unavailable due to one or more pvc(s) bound to non-existent pv(s)"];
	}
	const reasons: string[] = [];
	if (!claims.bound.every((pv) => nodeMatchesVolumeNodeAffinity(node, pv?.spec?.nodeAffinity))) {
		reasons.push("node(s) didn't match PersistentVolume's node affinity");
	}
	if (!claims.delayed.every((delayed) => canBindOnNode(delayed, node, claims.volumes))) {
		reasons.push("node(s) didn't find available persistent volumes to bind");
	}
	return reasons;
}

function canBindOnNode(
	{ claim, storageClass }: PodVolumeClaims["delayed"][number],
	node: k8s.V1Node,
	volumes: readonly k8s.V1PersistentVolume[],
): boolean {
	const selectedNode = claim.metadata?.annotations?.[SELECTED_NODE_ANNOTATION];
	if (selectedNode) {
		return selectedNode === node.metadata?.name;
	}
	const className = storageClass.metadata?.name ?? "";
	return (
		volumes.some((pv) => pvMatchesClaim(pv, claim, className, node)) ||
		(storageClass.provisioner !== "kubernetes.io/no-provisioner" &&
			nodeMatchesAllowedTopologies(node, storageClass.allowedTopologies))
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
	// Models pkg/scheduler/backend/cache: pods given a node whose binding is still
	// under way. They take up room on it already.
	private readonly assumedPods = new Map<string, { pod: V1Pod; nodeName: string }>();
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

		const rescheduleUnboundPods = () => {
			for (const pod of this.knownPods.values()) {
				if (!pod.spec?.nodeName && !pod.metadata?.deletionTimestamp) {
					this.schedulePod(ctx, pod);
				}
			}
		};
		this.informer.on("add", (pod) => {
			this.knownPods.set(podKey(pod), pod);
			this.schedulePod(ctx, pod);
		});
		this.informer.on("update", (pod) => {
			const wasTerminal = isTerminalPod(this.knownPods.get(podKey(pod)));
			this.knownPods.set(podKey(pod), pod);
			this.schedulePod(ctx, pod);
			if (pod.spec?.nodeName && isTerminalPod(pod) && !wasTerminal) {
				rescheduleUnboundPods();
			}
		});
		this.informer.on("delete", (pod) => {
			const key = podKey(pod);
			this.knownPods.delete(key);
			this.lastFailedReason.delete(key);
			// what it had requested is free again
			if (pod.spec?.nodeName) {
				rescheduleUnboundPods();
			}
		});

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
				this.assumedPods.set(podKey(pod), { pod, nodeName: res.nodeName });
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
			this.assumedPods.delete(podKey(pod));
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
		const fail = (failureMessage: string) => ({
			nodeName: undefined,
			waitConsumerClaims: [],
			failureMessage,
		});
		if (allNodes.length === 0) {
			return fail("no nodes available to schedule pods");
		}
		const prefix = `0/${allNodes.length} nodes are available:`;

		const [claims, claimsErr] = await this.podVolumeClaims(ctx, pod);
		if (claimsErr !== undefined) {
			return fail(`${prefix} ${claimsErr}.`);
		}

		// Models pkg/scheduler/framework/types.go FitError: how many nodes each reason ruled out.
		const reasonCounts = new Map<string, number>();
		const candidateNames: string[] = [];
		const podsByNode = await this.podsByNode(ctx);
		for (const node of allNodes) {
			const reasons = unfitReasons(
				pod,
				node,
				podsByNode.get(node.metadata?.name ?? "") ?? [],
				claims,
			);
			for (const reason of reasons) {
				reasonCounts.set(reason, (reasonCounts.get(reason) ?? 0) + 1);
			}
			if (reasons.length === 0) {
				candidateNames.push(node.metadata?.name ?? "");
			}
		}
		if (candidateNames.length === 0) {
			const counted = [...reasonCounts].map(([reason, count]) => `${count} ${reason}`);
			return fail(`${prefix} ${counted.sort().join(", ")}.`);
		}

		const podCount = (nodeName: string) =>
			(podsByNode.get(nodeName) ?? []).filter(
				(other) => !isSystemPod(other) && !other.metadata?.deletionTimestamp,
			).length;
		let bestName = candidateNames[0] ?? "";
		let bestCount = podCount(bestName);
		for (const nodeName of candidateNames.slice(1)) {
			const nodeCount = podCount(nodeName);
			if (nodeCount < bestCount) {
				bestName = nodeName;
				bestCount = nodeCount;
			}
		}
		return {
			nodeName: bestName,
			waitConsumerClaims: claims.delayed.map(({ claim }) => claim.metadata?.name ?? ""),
		};
	}

	// Models pkg/scheduler/framework/plugins/volumebinding PreFilter: problems with
	// the pod's claims that rule out every node alike.
	private async podVolumeClaims(
		ctx: ProcessContext,
		pod: V1Pod,
	): Promise<[claims: PodVolumeClaims, err: undefined] | [claims: undefined, err: string]> {
		const claims: PodVolumeClaims = { bound: [], delayed: [], volumes: [] };
		const claimNames = new Set(
			(pod.spec?.volumes ?? []).flatMap((v) => v.persistentVolumeClaim?.claimName ?? []),
		);
		if (claimNames.size === 0) {
			return [claims, undefined];
		}
		const namespace = pod.metadata?.namespace ?? "default";
		const found: k8s.V1PersistentVolumeClaim[] = [];
		for (const name of claimNames) {
			let claim: k8s.V1PersistentVolumeClaim;
			try {
				claim = await ctx.api.corev1.readNamespacedPersistentVolumeClaim({ name, namespace });
			} catch (error) {
				if (isNotFoundError(error)) {
					return [undefined, `persistentvolumeclaim "${name}" not found`];
				}
				throw error;
			}
			if (claim.status?.phase === "Lost") {
				return [
					undefined,
					`persistentvolumeclaim "${name}" bound to non-existent persistentvolume "${claim.spec?.volumeName ?? ""}"`,
				];
			}
			if (claim.metadata?.deletionTimestamp) {
				return [undefined, `persistentvolumeclaim "${name}" is being deleted`];
			}
			found.push(claim);
		}

		const [volumes, storageClasses] = await Promise.all([
			ctx.api.corev1.listPersistentVolume(),
			ctx.api.storagev1.listStorageClass(),
		]);
		claims.volumes = volumes.items;
		for (const claim of found) {
			if (claim.status?.phase === "Bound" && claim.spec?.volumeName) {
				const volumeName = claim.spec.volumeName;
				claims.bound.push(volumes.items.find((pv) => pv.metadata?.name === volumeName));
				continue;
			}
			const className = resolveClaimStorageClassName(claim, storageClasses.items);
			const storageClass = storageClasses.items.find((sc) => sc.metadata?.name === className);
			if (claim.spec?.volumeName || storageClass?.volumeBindingMode !== "WaitForFirstConsumer") {
				return [undefined, "pod has unbound immediate PersistentVolumeClaims"];
			}
			claims.delayed.push({ claim, storageClass });
		}
		return [claims, undefined];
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

	/**
	 * The pods that take up room on each node: bound or about to be, and not
	 * finished. One that is Terminating still counts, until it is gone.
	 */
	private async podsByNode(ctx: ProcessContext): Promise<Map<string, V1Pod[]>> {
		const byNode = new Map<string, V1Pod[]>();
		const add = (nodeName: string, pod: V1Pod) => {
			const pods = byNode.get(nodeName);
			if (pods) {
				pods.push(pod);
			} else {
				byNode.set(nodeName, [pod]);
			}
		};
		const bound = new Set<string>();
		for (const pod of (await ctx.api.corev1.listPodForAllNamespaces()).items) {
			if (pod.spec?.nodeName && !isTerminalPod(pod)) {
				bound.add(podKey(pod));
				add(pod.spec.nodeName, pod);
			}
		}
		for (const [key, { pod, nodeName }] of this.assumedPods) {
			if (!bound.has(key)) {
				add(nodeName, pod);
			}
		}
		return byNode;
	}
}

function isSystemPod(pod: V1Pod): boolean {
	return (pod.metadata?.namespace ?? "default") === "kube-system";
}

function isTerminalPod(pod: V1Pod | undefined): boolean {
	return pod?.status?.phase === "Succeeded" || pod?.status?.phase === "Failed";
}
