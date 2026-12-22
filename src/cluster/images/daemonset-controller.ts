/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import { labelSelectorAsSelector } from "../../apimachinery/pkg/apis/meta/v1/helpers.js";
import { Set as LabelSet } from "../../apimachinery/pkg/labels/labels.js";
import { getScaledValueFromIntOrPercent } from "../../apimachinery/pkg/util/intstr/intstr.js";
import { newBackOff, type Backoff } from "../../client-go/util/flowcontrol/backoff.js";
import { isNotFoundError } from "../../client/errors.js";
import * as k8s from "../../client/index.js";
import { getClock } from "../../clock-context.js";
import {
	computeHash,
	nextPodAvailabilityCheck,
	RealPodControl,
} from "../../controller/controller-utils.js";
import { deepClone } from "../../deep-clone.js";
import { deepEqual } from "../../deep-equal.js";
import { Channel, select } from "../../go/channel.js";
import * as time from "../../go/time.js";
import { retryConflicts } from "../../retry.js";
import {
	taintNodeDiskPressure,
	taintNodeMemoryPressure,
	taintNodeNetworkUnavailable,
	taintNodeNotReady,
	taintNodePIDPressure,
	taintNodeUnreachable,
	taintNodeUnschedulable,
	toleratesTaint,
} from "../../util/taints/taints.js";
import { isPodAvailable, isPodReady } from "../api/v1/pod/util.js";
import type { ProcessContext } from "../cri/index.js";
import { EventRecorderImpl } from "../events.js";
import { DEPRECATED_TEMPLATE_GENERATION } from "../storage/daemonset.js";
import { BaseImage } from "./base.js";
import { matchesNodeAffinity } from "./scheduler.js";

const REVISION_HASH_LABEL = "controller-revision-hash";
const TEMPLATE_GENERATION_LABEL = "pod-template-generation";

type PodsByNode = Map<string, k8s.V1Pod[]>;

/** One DaemonSet as a sync finds it. */
interface Sync {
	daemonSet: k8s.V1DaemonSet;
	/** Of the revision that its template is now. */
	hash: string;
	nodes: k8s.V1Node[];
	podsByNode: PodsByNode;
	now: Date;
}

/**
 * Models kubernetes/pkg/controller/daemon: gives every eligible node one pod. It
 * decides which nodes those are itself, and pins each pod to its node with node
 * affinity; binding it is left to the scheduler.
 */
export class DaemonSetController extends BaseImage {
	static readonly imageName = "webernetes/daemonset-controller";
	static readonly imageVersion = "1.0";

	readonly defaultCommand = ["daemonset-controller"];

	private readonly trigger = new Channel<void>(1);
	private readonly nudge = () => {
		this.trigger.trySend(undefined);
	};

	override async exec(ctx: ProcessContext, argv: readonly string[]): Promise<number> {
		if (argv[0] !== "daemonset-controller") {
			return await super.exec(ctx, argv);
		}
		const recorder = new EventRecorderImpl({
			ctx,
			api: ctx.api.corev1,
			component: "daemonset-controller",
			timestampFormat: "eventTime",
		});
		const podControl = new RealPodControl(ctx.api.corev1, recorder);
		// Models NewDaemonSetsController's failedPodsBackoff: 1s, up to 15 minutes.
		const failedPodsBackoff = newBackOff(ctx, 1000, 15 * 60 * 1000);

		const informers = [
			this.watch(ctx, "/apis/apps/v1/daemonsets", () =>
				ctx.api.appsv1.listDaemonSetForAllNamespaces(),
			),
			this.watch(ctx, "/api/v1/pods", () => ctx.api.corev1.listPodForAllNamespaces()),
			this.watch(ctx, "/api/v1/nodes", () => ctx.api.corev1.listNode()),
		];
		for (const informer of informers) {
			await informer.start();
		}
		this.nudge();
		const worker = this.work(ctx, podControl, recorder, failedPodsBackoff);
		try {
			return await ctx.waitUntilKilled();
		} finally {
			for (const informer of informers) {
				await informer.stop();
			}
			this.trigger.close();
			await worker;
		}
	}

	private watch<T extends k8s.KubernetesObject>(
		ctx: ProcessContext,
		path: string,
		list: () => Promise<k8s.KubernetesListObject<T>>,
	): k8s.Informer<T> {
		const informer = k8s.makeInformer(ctx.kubeConfig, path, list);
		informer.on("add", this.nudge);
		informer.on("update", this.nudge);
		informer.on("delete", this.nudge);
		return informer;
	}

	private async work(
		ctx: ProcessContext,
		podControl: RealPodControl,
		recorder: EventRecorderImpl,
		backoff: Backoff,
	): Promise<void> {
		while (true) {
			const shouldContinue = await select()
				.case(ctx.done(), () => false)
				.case(this.trigger, ({ ok }) => ok);
			if (!shouldContinue) {
				return;
			}
			try {
				for (const daemonSet of (await ctx.api.appsv1.listDaemonSetForAllNamespaces()).items) {
					if (!daemonSet.metadata?.deletionTimestamp) {
						await this.syncDaemonSet(ctx, daemonSet, podControl, recorder, backoff);
					}
				}
			} catch {
				await time.after(ctx, 50).receive();
				this.nudge();
			}
		}
	}

	private syncAfter(ctx: ProcessContext, delayMs: number): void {
		ctx.setTimeout(this.nudge, delayMs);
	}

	// Models kubernetes/pkg/controller/daemon/daemon_controller.go syncDaemonSet.
	private async syncDaemonSet(
		ctx: ProcessContext,
		daemonSet: k8s.V1DaemonSet,
		podControl: RealPodControl,
		recorder: EventRecorderImpl,
		backoff: Backoff,
	): Promise<void> {
		const { current, old } = await this.constructHistory(ctx, daemonSet);
		const hash = current.metadata?.labels?.[REVISION_HASH_LABEL] ?? "";
		const look = async (): Promise<Sync> => ({
			daemonSet,
			hash,
			nodes: (await ctx.api.corev1.listNode()).items,
			podsByNode: await this.podsByNode(ctx, daemonSet),
			now: getClock(ctx).now(),
		});

		await this.manage(ctx, await look(), podControl, recorder, backoff);
		if (daemonSet.spec?.updateStrategy?.type === "RollingUpdate") {
			await this.rollingUpdate(ctx, await look(), podControl);
		}
		const after = await look();
		await this.cleanupHistory(ctx, after, old);
		await this.updateStatus(ctx, after);
	}

	/** The pods this DaemonSet controls, under the node each is on or is meant for. */
	private async podsByNode(ctx: ProcessContext, daemonSet: k8s.V1DaemonSet): Promise<PodsByNode> {
		const namespace = daemonSet.metadata?.namespace ?? "default";
		const [selector] = labelSelectorAsSelector(daemonSet.spec?.selector);
		const byNode: PodsByNode = new Map();
		for (const pod of (await ctx.api.corev1.listNamespacedPod({ namespace })).items) {
			const owner = pod.metadata?.ownerReferences?.find((ref) => ref.controller);
			const nodeName = targetNodeName(pod);
			if (
				owner?.uid !== daemonSet.metadata?.uid ||
				!selector?.matches(new LabelSet(pod.metadata?.labels)) ||
				!nodeName
			) {
				continue;
			}
			byNode.set(nodeName, [...(byNode.get(nodeName) ?? []), pod]);
		}
		for (const pods of byNode.values()) {
			pods.sort(byCreationTimestamp);
		}
		return byNode;
	}

	// Models kubernetes/pkg/controller/daemon/daemon_controller.go manage.
	private async manage(
		ctx: ProcessContext,
		sync: Sync,
		podControl: RealPodControl,
		recorder: EventRecorderImpl,
		backoff: Backoff,
	): Promise<void> {
		const toCreate: string[] = [];
		const toDelete: string[] = [];
		for (const node of sync.nodes) {
			const plan = await this.podsShouldBeOnNode(ctx, sync, node, recorder, backoff);
			if (plan.create) {
				toCreate.push(node.metadata?.name ?? "");
			}
			toDelete.push(...plan.delete);
		}
		// Models getUnscheduledPodsWithoutNode: nothing else would remove them.
		const nodeNames = new Set(sync.nodes.map((node) => node.metadata?.name));
		for (const [nodeName, pods] of sync.podsByNode) {
			if (!nodeNames.has(nodeName)) {
				toDelete.push(
					...pods
						.filter((pod) => !pod.spec?.nodeName && !pod.metadata?.deletionTimestamp)
						.map(podName),
				);
			}
		}
		await this.syncNodes(ctx, sync, podControl, toDelete, toCreate);
	}

	// Models kubernetes/pkg/controller/daemon/daemon_controller.go podsShouldBeOnNode.
	private async podsShouldBeOnNode(
		ctx: ProcessContext,
		{ daemonSet, hash, podsByNode, now }: Sync,
		node: k8s.V1Node,
		recorder: EventRecorderImpl,
		backoff: Backoff,
	): Promise<{ create: boolean; delete: string[] }> {
		const { shouldRun, shouldContinueRunning } = nodeShouldRunDaemonPod(node, daemonSet);
		const nodeName = node.metadata?.name ?? "";
		const pods = podsByNode.get(nodeName) ?? [];
		if (pods.length === 0) {
			return { create: shouldRun, delete: [] };
		}
		if (!shouldContinueRunning) {
			return {
				create: false,
				delete: pods.filter((pod) => !pod.metadata?.deletionTimestamp).map(podName),
			};
		}

		const toDelete: string[] = [];
		const running: k8s.V1Pod[] = [];
		for (const pod of pods) {
			// One that is being deleted keeps its place until it is gone.
			if (pod.metadata?.deletionTimestamp) {
				continue;
			}
			const phase = pod.status?.phase;
			if (phase !== "Failed" && phase !== "Succeeded") {
				running.push(pod);
				continue;
			}
			const which = `daemon pod ${pod.metadata?.namespace}/${podName(pod)} on node ${nodeName}`;
			if (phase === "Failed") {
				const key = `${daemonSet.metadata?.uid}/${daemonSet.status?.observedGeneration}/${nodeName}`;
				if (backoff.isInBackOffSinceUpdate(key, now)) {
					this.syncAfter(ctx, backoff.get(key));
					continue;
				}
				backoff.next(key, now);
				await recorder.event(
					daemonSet,
					"Warning",
					"FailedDaemonPod",
					`Found failed ${which}, will try to kill it`,
				);
			} else {
				await recorder.event(
					daemonSet,
					"Normal",
					"SucceededDaemonPod",
					`Found succeeded ${which}, will try to delete it`,
				);
			}
			toDelete.push(podName(pod));
		}

		if (!surges(daemonSet)) {
			return { create: false, delete: [...toDelete, ...running.slice(1).map(podName)] };
		}
		// With maxSurge a node may have one pod of each revision for a while.
		const [newPod, ...newer] = running.filter((pod) => isUpdated(pod, hash));
		const [oldPod, ...older] = running.filter((pod) => !isUpdated(pod, hash));
		toDelete.push(...newer.map(podName), ...older.map(podName));
		const minReadySeconds = daemonSet.spec?.minReadySeconds ?? 0;
		if (newPod && oldPod && isPodAvailable(newPod, minReadySeconds, now)) {
			toDelete.push(podName(oldPod));
		}
		return { create: false, delete: toDelete };
	}

	// Models kubernetes/pkg/controller/daemon/update.go rollingUpdate.
	private async rollingUpdate(
		ctx: ProcessContext,
		sync: Sync,
		podControl: RealPodControl,
	): Promise<void> {
		const { daemonSet, hash, podsByNode, now } = sync;
		const minReadySeconds = daemonSet.spec?.minReadySeconds ?? 0;
		const limits = updateLimits(sync);
		const surging = surges(daemonSet);
		// Pods that are not available anyway can go at once; the others wait their turn.
		const atOnce: string[] = [];
		const inTurn: string[] = [];
		let inProgress = 0;
		for (const [nodeName, pods] of podsByNode) {
			const live = pods.filter((pod) => !pod.metadata?.deletionTimestamp);
			const newPod = live.find((pod) => isUpdated(pod, hash));
			const oldPod = live.find((pod) => !isUpdated(pod, hash));
			const isAvailable = (pod: k8s.V1Pod) => isPodAvailable(pod, minReadySeconds, now);
			if (surging) {
				if (oldPod && newPod) {
					inProgress++;
				} else if (oldPod) {
					(isAvailable(oldPod) ? inTurn : atOnce).push(nodeName);
				}
				continue;
			}
			if (newPod) {
				inProgress += isAvailable(newPod) ? 0 : 1;
			} else if (!oldPod) {
				inProgress++;
			} else if (isAvailable(oldPod)) {
				inTurn.push(podName(oldPod));
			} else {
				atOnce.push(podName(oldPod));
				inProgress++;
			}
		}
		const room = Math.max(0, (surging ? limits.maxSurge : limits.maxUnavailable) - inProgress);
		const chosen = [...atOnce, ...inTurn.slice(0, room)];
		await this.syncNodes(ctx, sync, podControl, surging ? [] : chosen, surging ? chosen : []);
	}

	// Models kubernetes/pkg/controller/daemon/daemon_controller.go syncNodes.
	private async syncNodes(
		ctx: ProcessContext,
		{ daemonSet, hash }: Sync,
		podControl: RealPodControl,
		podsToDelete: readonly string[],
		nodesNeedingPods: readonly string[],
	): Promise<void> {
		const namespace = daemonSet.metadata?.namespace ?? "default";
		const owner = controllerRef(daemonSet);
		const errors: Error[] = [];
		for (const nodeName of nodesNeedingPods) {
			const template = podTemplateFor(daemonSet, nodeName, hash);
			const err = await podControl.createPods(ctx, namespace, template, daemonSet, owner);
			if (err) {
				errors.push(err);
			}
		}
		for (const name of podsToDelete) {
			const err = await podControl.deletePod(ctx, namespace, name, daemonSet);
			if (err && !isNotFoundError(err)) {
				errors.push(err);
			}
		}
		if (errors[0]) {
			throw errors[0];
		}
	}

	// Models kubernetes/pkg/controller/daemon/update.go constructHistory.
	private async constructHistory(
		ctx: ProcessContext,
		daemonSet: k8s.V1DaemonSet,
	): Promise<{ current: k8s.V1ControllerRevision; old: k8s.V1ControllerRevision[] }> {
		const namespace = daemonSet.metadata?.namespace ?? "default";
		const data = {
			spec: { template: { ...deepClone(daemonSet.spec?.template), $patch: "replace" } },
		};
		const owned = (
			await ctx.api.appsv1.listNamespacedControllerRevision({ namespace })
		).items.filter((revision) =>
			revision.metadata?.ownerReferences?.some(
				(ref) => ref.controller && ref.uid === daemonSet.metadata?.uid,
			),
		);
		const current = owned.find((revision) => deepEqual(revision.data, data));
		const old = owned.filter((revision) => revision !== current);
		const next = Math.max(0, ...old.map((revision) => revision.revision)) + 1;
		if (!current) {
			const hash = computeHash(daemonSet.spec?.template ?? {}, daemonSet.status?.collisionCount);
			const created = await ctx.api.appsv1.createNamespacedControllerRevision({
				namespace,
				body: {
					apiVersion: "apps/v1",
					kind: "ControllerRevision",
					metadata: {
						name: `${daemonSet.metadata?.name}-${hash}`,
						labels: { ...daemonSet.spec?.template.metadata?.labels, [REVISION_HASH_LABEL]: hash },
						annotations: { ...daemonSet.metadata?.annotations },
						ownerReferences: [controllerRef(daemonSet)],
					},
					data,
					revision: next,
				},
			});
			return { current: created, old };
		}
		// The template is what it was once before: that revision becomes the latest.
		if (current.revision < next) {
			current.revision = next;
			const updated = await ctx.api.appsv1.replaceNamespacedControllerRevision({
				name: current.metadata?.name ?? "",
				namespace,
				body: current,
			});
			return { current: updated, old };
		}
		return { current, old };
	}

	// Models kubernetes/pkg/controller/daemon/update.go cleanupHistory.
	private async cleanupHistory(
		ctx: ProcessContext,
		{ daemonSet, podsByNode }: Sync,
		old: k8s.V1ControllerRevision[],
	): Promise<void> {
		const excess = old.length - (daemonSet.spec?.revisionHistoryLimit ?? 10);
		if (excess <= 0) {
			return;
		}
		const live = new Set(
			[...podsByNode.values()].flat().map((pod) => pod.metadata?.labels?.[REVISION_HASH_LABEL]),
		);
		const unused = old
			.filter((revision) => !live.has(revision.metadata?.labels?.[REVISION_HASH_LABEL]))
			.sort((a, b) => a.revision - b.revision);
		for (const revision of unused.slice(0, excess)) {
			await ctx.api.appsv1.deleteNamespacedControllerRevision({
				name: revision.metadata?.name ?? "",
				namespace: daemonSet.metadata?.namespace ?? "default",
			});
		}
	}

	// Models kubernetes/pkg/controller/daemon/daemon_controller.go updateDaemonSetStatus.
	private async updateStatus(ctx: ProcessContext, sync: Sync): Promise<void> {
		const { daemonSet, hash, nodes, podsByNode, now } = sync;
		const minReadySeconds = daemonSet.spec?.minReadySeconds ?? 0;
		let desired = 0;
		let current = 0;
		let misscheduled = 0;
		let ready = 0;
		let available = 0;
		let updated = 0;
		let nextCheckMs: number | undefined;
		for (const node of nodes) {
			const [oldest] = podsByNode.get(node.metadata?.name ?? "") ?? [];
			if (!nodeShouldRunDaemonPod(node, daemonSet).shouldRun) {
				misscheduled += oldest ? 1 : 0;
				continue;
			}
			desired++;
			if (!oldest) {
				continue;
			}
			current++;
			ready += isPodReady(oldest) ? 1 : 0;
			available += isPodAvailable(oldest, minReadySeconds, now) ? 1 : 0;
			updated += isUpdated(oldest, hash) ? 1 : 0;
		}
		for (const pod of [...podsByNode.values()].flat()) {
			const check = nextPodAvailabilityCheck(pod, minReadySeconds, now);
			nextCheckMs = check === undefined ? nextCheckMs : Math.min(check, nextCheckMs ?? check);
		}
		if (nextCheckMs !== undefined) {
			this.syncAfter(ctx, nextCheckMs);
		}

		// Zeros in the optional fields are left out, as the real API server does.
		const status: k8s.V1DaemonSetStatus = {
			currentNumberScheduled: current,
			desiredNumberScheduled: desired,
			numberMisscheduled: misscheduled,
			numberReady: ready,
			observedGeneration: daemonSet.metadata?.generation,
			...(available > 0 && { numberAvailable: available }),
			...(desired > available && { numberUnavailable: desired - available }),
			...(updated > 0 && { updatedNumberScheduled: updated }),
			...(daemonSet.status?.collisionCount && {
				collisionCount: daemonSet.status.collisionCount,
			}),
		};
		if (deepEqual(daemonSet.status, status)) {
			return;
		}
		const name = daemonSet.metadata?.name ?? "";
		const namespace = daemonSet.metadata?.namespace ?? "default";
		await retryConflicts(ctx, async () => {
			const latest = await ctx.api.appsv1.readNamespacedDaemonSet({ name, namespace });
			latest.status = status;
			await ctx.api.appsv1.replaceNamespacedDaemonSetStatus({ name, namespace, body: latest });
		});
	}
}

function podName(pod: k8s.V1Pod): string {
	return pod.metadata?.name ?? "";
}

function isUpdated(pod: k8s.V1Pod, hash: string): boolean {
	return pod.metadata?.labels?.[REVISION_HASH_LABEL] === hash;
}

function byCreationTimestamp(a: k8s.V1Pod, b: k8s.V1Pod): number {
	const at = (pod: k8s.V1Pod) => pod.metadata?.creationTimestamp?.getTime() ?? 0;
	return at(a) - at(b) || podName(a).localeCompare(podName(b));
}

function controllerRef(daemonSet: k8s.V1DaemonSet): k8s.V1OwnerReference {
	return {
		apiVersion: "apps/v1",
		kind: "DaemonSet",
		name: daemonSet.metadata?.name ?? "",
		uid: daemonSet.metadata?.uid ?? "",
		controller: true,
		blockOwnerDeletion: true,
	};
}

// Models kubernetes/pkg/controller/daemon/util/daemonset_util.go SurgeCount and UnavailableCount.
function updateLimits({ daemonSet, nodes }: Sync): { maxSurge: number; maxUnavailable: number } {
	const desired = nodes.filter((node) => nodeShouldRunDaemonPod(node, daemonSet).shouldRun).length;
	const rollingUpdate = daemonSet.spec?.updateStrategy?.rollingUpdate;
	const count = (value: k8s.IntOrString | undefined) =>
		getScaledValueFromIntOrPercent(value ?? 0, desired, true)[0];
	return {
		maxSurge: count(rollingUpdate?.maxSurge),
		maxUnavailable: count(rollingUpdate?.maxUnavailable),
	};
}

function surges(daemonSet: k8s.V1DaemonSet): boolean {
	const { type, rollingUpdate } = daemonSet.spec?.updateStrategy ?? {};
	return (
		type === "RollingUpdate" &&
		getScaledValueFromIntOrPercent(rollingUpdate?.maxSurge ?? 0, 100, true)[0] > 0
	);
}

// Models kubernetes/pkg/controller/daemon/daemon_controller.go NodeShouldRunDaemonPod.
function nodeShouldRunDaemonPod(
	node: k8s.V1Node,
	daemonSet: k8s.V1DaemonSet,
): { shouldRun: boolean; shouldContinueRunning: boolean } {
	const spec = daemonSet.spec?.template.spec;
	if (
		(spec?.nodeName && spec.nodeName !== node.metadata?.name) ||
		!matchesNodeAffinity(node, spec)
	) {
		return { shouldRun: false, shouldContinueRunning: false };
	}
	const tolerations = daemonPodTolerations(spec);
	const untolerated = (node.spec?.taints ?? []).filter(
		(taint) =>
			(taint.effect === "NoSchedule" || taint.effect === "NoExecute") &&
			!tolerations.some((toleration) => toleratesTaint(toleration, taint)),
	);
	return {
		shouldRun: untolerated.length === 0,
		// A pod that is there already stays, unless the taint is one that evicts.
		shouldContinueRunning: !untolerated.some((taint) => taint.effect === "NoExecute"),
	};
}

// Models kubernetes/pkg/controller/daemon/util/daemonset_util.go AddOrUpdateDaemonPodTolerations.
function daemonPodTolerations(spec: k8s.V1PodSpec | undefined): k8s.V1Toleration[] {
	const tolerations = [...(spec?.tolerations ?? [])];
	const tolerate = (key: string, effect: string) => {
		const added: k8s.V1Toleration = { key, operator: "Exists", effect };
		const at = tolerations.findIndex(
			(t) =>
				t.key === key &&
				t.effect === effect &&
				(t.operator ?? "Equal") === "Exists" &&
				(t.value ?? "") === "",
		);
		if (at === -1) {
			tolerations.push(added);
		} else {
			tolerations[at] = added;
		}
	};
	tolerate(taintNodeNotReady, "NoExecute");
	tolerate(taintNodeUnreachable, "NoExecute");
	tolerate(taintNodeDiskPressure, "NoSchedule");
	tolerate(taintNodeMemoryPressure, "NoSchedule");
	tolerate(taintNodePIDPressure, "NoSchedule");
	tolerate(taintNodeUnschedulable, "NoSchedule");
	if (spec?.hostNetwork) {
		tolerate(taintNodeNetworkUnavailable, "NoSchedule");
	}
	return tolerations;
}

// Models kubernetes/pkg/controller/daemon/util/daemonset_util.go CreatePodTemplate and
// ReplaceDaemonSetPodNodeNameNodeAffinity.
function podTemplateFor(
	daemonSet: k8s.V1DaemonSet,
	nodeName: string,
	hash: string,
): k8s.V1PodTemplateSpec {
	const template = deepClone(daemonSet.spec?.template ?? {});
	const spec = template.spec ?? { containers: [] };
	template.spec = {
		...spec,
		tolerations: daemonPodTolerations(spec),
		affinity: {
			...spec.affinity,
			nodeAffinity: {
				...spec.affinity?.nodeAffinity,
				requiredDuringSchedulingIgnoredDuringExecution: {
					nodeSelectorTerms: [
						{ matchFields: [{ key: "metadata.name", operator: "In", values: [nodeName] }] },
					],
				},
			},
		},
	};
	template.metadata = {
		...template.metadata,
		labels: {
			...template.metadata?.labels,
			[TEMPLATE_GENERATION_LABEL]:
				daemonSet.metadata?.annotations?.[DEPRECATED_TEMPLATE_GENERATION] ?? "1",
			[REVISION_HASH_LABEL]: hash,
		},
	};
	return template;
}

// Models kubernetes/pkg/controller/daemon/util/daemonset_util.go GetTargetNodeName.
function targetNodeName(pod: k8s.V1Pod): string | undefined {
	if (pod.spec?.nodeName) {
		return pod.spec.nodeName;
	}
	const terms =
		pod.spec?.affinity?.nodeAffinity?.requiredDuringSchedulingIgnoredDuringExecution
			?.nodeSelectorTerms;
	return terms
		?.flatMap((term) => term.matchFields ?? [])
		.find((field) => field.key === "metadata.name" && field.operator === "In")?.values?.[0];
}
