/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1Lease, V1Node, V1NodeCondition, V1Pod, V1Taint } from "../../client/index.js";
import * as k8s from "../../client/index.js";
import { isNotFoundError } from "../../client/errors.js";
import type { EventRecorder } from "../../client-go/tools/record/event.js";
import { deepClone } from "../../deep-clone.js";
import { retryConflicts } from "../../retry.js";
import * as time from "../../go/time.js";
import { Mutex } from "../../go/sync/mutex.js";
import {
	matchTaint,
	taintNodeDiskPressure,
	taintNodeMemoryPressure,
	taintNodeNetworkUnavailable,
	taintNodeNotReady,
	taintNodePIDPressure,
	taintNodeUnreachable,
	taintNodeUnschedulable,
} from "../../util/taints/taints.js";
import { updatePodCondition } from "../api/v1/pod/util.js";
import type { NodeControllerConfiguration } from "../cluster.js";
import { getCluster } from "../context.js";
import type { ProcessContext } from "../cri/index.js";
import { EventRecorderImpl } from "../events.js";
import { namespaceNodeLease } from "../kubelet/node-lease.js";
import { BaseImage } from "./base.js";

// Models kubernetes/pkg/controller/nodelifecycle/node_lifecycle_controller.go
// nodeConditionToTaintKeyStatusMap.
const conditionTaints: Record<string, Record<string, string>> = {
	Ready: { False: taintNodeNotReady, Unknown: taintNodeUnreachable },
	MemoryPressure: { True: taintNodeMemoryPressure },
	DiskPressure: { True: taintNodeDiskPressure },
	NetworkUnavailable: { True: taintNodeNetworkUnavailable },
	PIDPressure: { True: taintNodePIDPressure },
};
// Models node_lifecycle_controller.go taintKeyToNodeConditionMap, with the taint of a cordon.
const managedTaintKeys = new Set([
	taintNodeUnschedulable,
	...Object.values(conditionTaints).flatMap((byStatus) => Object.values(byStatus)),
]);

const notReadyNoExecute: V1Taint = { key: taintNodeNotReady, effect: "NoExecute" };
const unreachableNoExecute: V1Taint = { key: taintNodeUnreachable, effect: "NoExecute" };

// Models kubernetes/cmd/kube-controller-manager defaults --unhealthy-zone-threshold,
// --large-cluster-size-threshold and --secondary-node-eviction-rate.
const unhealthyZoneThreshold = 0.55;
const largeClusterThreshold = 50;
const secondaryEvictionLimiterQPS = 0.01;
// Models node_lifecycle_controller.go's period of doNoExecuteTaintingPass.
const nodeEvictionPeriodMs = 100;

// Models node_lifecycle_controller.go ZoneState.
type ZoneState = "Initial" | "Normal" | "FullDisruption" | "PartialDisruption";

interface NodeHealth {
	ready: V1NodeCondition | undefined;
	/** When this controller last saw a sign of life, by its own clock. */
	probeTimestampMs: number;
	lease: V1Lease | undefined;
}

interface Zone {
	state: ZoneState;
	/** Nodes waiting for their NoExecute taint. One that has it stays here until it recovers. */
	queue: Map<string, "waiting" | "done">;
	/** Taints a second, at most one at a time. */
	qps: number;
	nextAtMs: number;
}

/**
 * Notices nodes that have gone quiet, says so in their conditions, and keeps their
 * taints in step: NoSchedule keeps new pods away, NoExecute has the taint eviction
 * controller remove those that are there.
 */
// Models kubernetes/pkg/controller/nodelifecycle/node_lifecycle_controller.go Controller.
export class NodeLifecycleController extends BaseImage {
	static readonly imageName = "webernetes/node-lifecycle-controller";
	static readonly imageVersion = "1.0";

	readonly defaultCommand = ["node-lifecycle-controller"];

	private events!: EventRecorder;
	private config!: NodeControllerConfiguration;
	private readonly nodeHealth = new Map<string, NodeHealth>();
	private readonly knownNodes = new Map<string, V1Node>();
	private readonly nodesToRetry = new Set<string>();
	private readonly zones = new Map<string, Zone>();
	private readonly taintLocks = new Map<string, Mutex>();
	private lastPassMs: number | undefined;
	private nodeInformer: (k8s.Informer<V1Node> & k8s.ObjectCache<V1Node>) | undefined;

	override async exec(ctx: ProcessContext, argv: readonly string[]): Promise<number> {
		if (argv[0] !== "node-lifecycle-controller") {
			return await super.exec(ctx, argv);
		}
		this.config = getCluster(ctx).nodeControllerConfiguration;
		this.events = new EventRecorderImpl({
			ctx,
			api: ctx.api.corev1,
			component: "node-controller",
		});

		const nodeInformer = (this.nodeInformer = k8s.makeInformer(
			ctx.kubeConfig,
			"/api/v1/nodes",
			async () => await ctx.api.corev1.listNode(),
		));
		const podInformer = k8s.makeInformer(
			ctx.kubeConfig,
			"/api/v1/pods",
			async () => await ctx.api.corev1.listPodForAllNamespaces(),
		);
		const onNode = (node: V1Node) => void this.doNoScheduleTaintingPass(ctx, node);
		nodeInformer.on("add", onNode);
		nodeInformer.on("update", onNode);
		podInformer.on("add", (pod) => void this.processPod(ctx, pod));
		podInformer.on("update", (pod) => void this.processPod(ctx, pod));
		await nodeInformer.start();
		await podInformer.start();

		const loops = [
			this.every(ctx, this.config.nodeMonitorPeriodMs, () => this.monitorNodeHealth(ctx)),
			this.every(ctx, nodeEvictionPeriodMs, () => this.doNoExecuteTaintingPass(ctx)),
		];
		try {
			return await ctx.waitUntilKilled();
		} finally {
			await nodeInformer.stop();
			await podInformer.stop();
			await Promise.all(loops);
		}
	}

	private async every(
		ctx: ProcessContext,
		periodMs: number,
		pass: () => Promise<void>,
	): Promise<void> {
		while (!ctx.err()) {
			try {
				await pass();
			} catch {
				// The API could not be reached: the next pass tries again.
			}
			await time.after(ctx, periodMs).receive();
		}
	}

	private nowMs(ctx: ProcessContext): number {
		return getCluster(ctx).clock.nowMs();
	}

	// Models node_lifecycle_controller.go monitorNodeHealth.
	private async monitorNodeHealth(ctx: ProcessContext): Promise<void> {
		const { items: nodes } = await ctx.api.corev1.listNode();
		const { items: leases } = await ctx.api.coordinationv1.listNamespacedLease({
			namespace: namespaceNodeLease,
		});
		const leaseOf = new Map(leases.map((lease) => [lease.metadata?.name, lease]));

		// A real node's kubelet runs when this controller cannot. Here one clock drives
		// both, so if this pass is late (a browser slows a hidden page's timers down) the
		// heartbeats are too, and the nodes are not to blame for that.
		const now = this.nowMs(ctx);
		const late = now - (this.lastPassMs ?? now) - this.config.nodeMonitorPeriodMs;
		this.lastPassMs = now;
		if (late > 0) {
			for (const health of this.nodeHealth.values()) {
				health.probeTimestampMs += late;
			}
		}

		await this.classifyNodes(nodes);

		const zoneConditions = new Map<string, Array<V1NodeCondition | undefined>>();
		for (const listed of nodes) {
			const node = deepClone(listed);
			const name = node.metadata?.name ?? "";
			let current: V1NodeCondition | undefined;
			let observedStatus: string;
			try {
				[observedStatus, current] = await this.tryUpdateNodeHealth(ctx, node, leaseOf.get(name));
			} catch {
				continue;
			}
			const zone = zoneKey(node);
			zoneConditions.set(zone, [...(zoneConditions.get(zone) ?? []), current]);
			if (!current) {
				continue;
			}

			await this.processTaintBaseEviction(ctx, node, current.status);
			const failed = current.status !== "True" && observedStatus === "True";
			if (failed) {
				await this.recordNodeStatusChange(node, "NodeNotReady");
			}
			if (failed || (this.nodesToRetry.has(name) && observedStatus !== "True")) {
				await this.markPodsNotReady(ctx, name);
			}
		}
		await this.handleDisruption(ctx, zoneConditions, nodes);
	}

	// Models node_lifecycle_controller.go classifyNodes and what monitorNodeHealth does with it.
	private async classifyNodes(nodes: V1Node[]): Promise<void> {
		const names = new Set(nodes.map((node) => node.metadata?.name ?? ""));
		for (const node of nodes) {
			const name = node.metadata?.name ?? "";
			if (!this.knownNodes.has(name)) {
				await this.recordNodeEvent(node, "RegisteredNode", `Registered Node ${name} in Controller`);
			}
			this.knownNodes.set(name, node);
			if (!this.zones.has(zoneKey(node))) {
				this.zones.set(zoneKey(node), {
					state: "Initial",
					queue: new Map(),
					qps: this.config.nodeEvictionRate,
					nextAtMs: 0,
				});
			}
		}
		for (const [name, node] of this.knownNodes) {
			if (!names.has(name)) {
				await this.recordNodeEvent(node, "RemovingNode", `Removing Node ${name} from Controller`);
				this.knownNodes.delete(name);
				this.nodeHealth.delete(name);
				this.nodesToRetry.delete(name);
				this.taintLocks.delete(name);
				this.zones.get(zoneKey(node))?.queue.delete(name);
			}
		}
	}

	// Models node_lifecycle_controller.go tryUpdateNodeHealth. Returns the status of the
	// Ready condition as it was found, and the condition as it is now.
	private async tryUpdateNodeHealth(
		ctx: ProcessContext,
		node: V1Node,
		lease: V1Lease | undefined,
	): Promise<[observedStatus: string, current: V1NodeCondition | undefined]> {
		const name = node.metadata?.name ?? "";
		const now = this.nowMs(ctx);
		const found = readyCondition(node);
		const gracePeriodMs = found
			? this.config.nodeMonitorGracePeriodMs
			: this.config.nodeStartupGracePeriodMs;

		let health = this.nodeHealth.get(name);
		if (!health) {
			const created = new Date(node.metadata?.creationTimestamp ?? now).getTime();
			health = { ready: found, probeTimestampMs: found ? now : created, lease: undefined };
			this.nodeHealth.set(name, health);
		} else if (timeOf(health.ready?.lastHeartbeatTime) !== timeOf(found?.lastHeartbeatTime)) {
			health.probeTimestampMs = now;
		}
		health.ready = found;
		if (lease && timeOf(health.lease?.spec?.renewTime) < timeOf(lease.spec?.renewTime)) {
			health.lease = lease;
			health.probeTimestampMs = now;
		}

		const observedStatus = found?.status ?? "Unknown";
		if (now <= health.probeTimestampMs + gracePeriodMs) {
			return [observedStatus, found];
		}

		const transition = getCluster(ctx).clock.now();
		const conditions = (node.status ??= {}).conditions ?? [];
		node.status.conditions = conditions;
		let changed = false;
		for (const type of ["Ready", "MemoryPressure", "DiskPressure", "PIDPressure"]) {
			const condition = conditions.find((c) => c.type === type);
			if (!condition) {
				conditions.push({
					type,
					status: "Unknown",
					reason: "NodeStatusNeverUpdated",
					message: "Kubelet never posted node status.",
					lastHeartbeatTime: node.metadata?.creationTimestamp,
					lastTransitionTime: transition,
				});
				changed = true;
			} else if (condition.status !== "Unknown") {
				Object.assign(condition, {
					status: "Unknown",
					reason: "NodeStatusUnknown",
					message: "Kubelet stopped posting node status.",
					lastTransitionTime: transition,
				});
				changed = true;
			}
		}
		if (changed) {
			await ctx.api.corev1.replaceNodeStatus({ name, body: node });
			health.ready = readyCondition(node);
		}
		return [observedStatus, readyCondition(node)];
	}

	// Models node_lifecycle_controller.go processTaintBaseEviction.
	private async processTaintBaseEviction(
		ctx: ProcessContext,
		node: V1Node,
		status: string,
	): Promise<void> {
		const name = node.metadata?.name ?? "";
		const queue = this.zones.get(zoneKey(node))?.queue;
		if (status === "True") {
			queue?.delete(name);
			await this.markNodeAsReachable(ctx, node);
			return;
		}
		const [wanted, other] = noExecuteTaints(status);
		if (hasTaint(node, other)) {
			await this.swapTaints(ctx, name, [wanted], [other]);
		} else if (!hasTaint(node, wanted) && queue?.get(name) !== "waiting") {
			queue?.set(name, "waiting");
		}
	}

	private async markNodeAsReachable(ctx: ProcessContext, node: V1Node): Promise<void> {
		if (hasTaint(node, notReadyNoExecute) || hasTaint(node, unreachableNoExecute)) {
			await this.swapTaints(
				ctx,
				node.metadata?.name ?? "",
				[],
				[notReadyNoExecute, unreachableNoExecute],
			);
		}
	}

	// Models node_lifecycle_controller.go doNoExecuteTaintingPass.
	private async doNoExecuteTaintingPass(ctx: ProcessContext): Promise<void> {
		for (const zone of this.zones.values()) {
			const now = this.nowMs(ctx);
			const name = [...zone.queue].find(([, state]) => state === "waiting")?.[0];
			if (name === undefined || zone.qps <= 0 || now < zone.nextAtMs) {
				continue;
			}
			let node: V1Node;
			try {
				node = await ctx.api.corev1.readNode({ name });
			} catch (error) {
				if (isNotFoundError(error)) {
					zone.queue.delete(name);
					continue;
				}
				throw error;
			}
			const status = readyCondition(node)?.status;
			if (status === undefined || status === "True") {
				zone.queue.delete(name);
				continue;
			}
			// Upstream a node that has recovered by now uses up its turn as well.
			zone.nextAtMs = now + 1000 / zone.qps;
			const [wanted, other] = noExecuteTaints(status);
			await this.swapTaints(ctx, name, [wanted], [other]);
			if (zone.queue.has(name)) {
				zone.queue.set(name, "done");
			}
		}
	}

	// Models node_lifecycle_controller.go doNoScheduleTaintingPass.
	private async doNoScheduleTaintingPass(ctx: ProcessContext, node: V1Node): Promise<void> {
		const taintsFor = (node: V1Node): V1Taint[] => {
			const keys = (node.status?.conditions ?? [])
				.map((c) => conditionTaints[c.type]?.[c.status])
				.filter((key) => key !== undefined);
			if (node.spec?.unschedulable) {
				keys.push(taintNodeUnschedulable);
			}
			return keys.map((key) => ({ key, effect: "NoSchedule" }));
		};
		const staleOn = (node: V1Node, wanted: V1Taint[]) =>
			(node.spec?.taints ?? []).filter(
				(taint) =>
					taint.effect === "NoSchedule" &&
					managedTaintKeys.has(taint.key) &&
					!wanted.some((w) => matchTaint(w, taint)),
			);
		const isRight = (node: V1Node) => {
			const wanted = taintsFor(node);
			return wanted.every((t) => hasTaint(node, t)) && staleOn(node, wanted).length === 0;
		};
		if (isRight(node)) {
			return;
		}
		const name = node.metadata?.name ?? "";
		try {
			await this.updateTaints(ctx, name, (latest) => {
				const wanted = taintsFor(latest);
				return { add: wanted, remove: staleOn(latest, wanted) };
			});
		} catch {
			// Upstream queues the node again. Here its next update does, and there is one
			// at least whenever its condition changes.
		}
	}

	// Models kubernetes/pkg/controller/util/node/controller_utils.go SwapNodeControllerTaint.
	private async swapTaints(
		ctx: ProcessContext,
		name: string,
		add: V1Taint[],
		remove: V1Taint[],
	): Promise<void> {
		await this.updateTaints(ctx, name, () => ({ add, remove }));
	}

	private async updateTaints(
		ctx: ProcessContext,
		name: string,
		change: (node: V1Node) => { add: V1Taint[]; remove: V1Taint[] },
	): Promise<void> {
		const lock = this.taintLocks.get(name) ?? new Mutex();
		this.taintLocks.set(name, lock);
		await lock.withLock(async () => {
			await retryConflicts(ctx, async () => {
				let node: V1Node;
				try {
					node = await ctx.api.corev1.readNode({ name });
				} catch (error) {
					if (isNotFoundError(error)) {
						return;
					}
					throw error;
				}
				const { add, remove } = change(node);
				const missing = add.filter((taint) => !hasTaint(node, taint));
				const taints = (node.spec?.taints ?? []).filter(
					(taint) => !remove.some((r) => matchTaint(r, taint)),
				);
				if (missing.length === 0 && taints.length === (node.spec?.taints ?? []).length) {
					return;
				}
				const timeAdded = getCluster(ctx).clock.now();
				taints.push(...missing.map((taint) => ({ ...taint, timeAdded })));
				node.spec = { ...node.spec, taints: taints.length > 0 ? taints : undefined };
				await ctx.api.corev1.replaceNode({ name, body: node });
			});
		});
	}

	// Models node_lifecycle_controller.go processPod: a pod that is bound to a node after
	// the node failed.
	private async processPod(ctx: ProcessContext, pod: V1Pod): Promise<void> {
		const name = pod.spec?.nodeName;
		// Upstream goes by its last look at the node, which here can well be from before the
		// kubelet's first report.
		const node = name ? this.nodeInformer?.get(name) : undefined;
		const ready = node ? readyCondition(node) : undefined;
		if (!name || !ready || ready.status === "True") {
			return;
		}
		try {
			await this.markPodNotReady(ctx, pod);
		} catch {
			this.nodesToRetry.add(name);
		}
	}

	// Models kubernetes/pkg/controller/util/node/controller_utils.go MarkPodsNotReady.
	private async markPodsNotReady(ctx: ProcessContext, nodeName: string): Promise<void> {
		this.nodesToRetry.delete(nodeName);
		try {
			const { items } = await ctx.api.corev1.listPodForAllNamespaces({
				fieldSelector: `spec.nodeName=${nodeName}`,
			});
			for (const pod of items) {
				await this.markPodNotReady(ctx, pod);
			}
		} catch {
			this.nodesToRetry.add(nodeName);
		}
	}

	private async markPodNotReady(ctx: ProcessContext, listed: V1Pod): Promise<void> {
		const isReady = (pod: V1Pod) =>
			pod.status?.conditions?.some((c) => c.type === "Ready" && c.status === "True") === true;
		if (!isReady(listed)) {
			return;
		}
		const name = listed.metadata?.name ?? "";
		const namespace = listed.metadata?.namespace ?? "default";
		try {
			const pod = await ctx.api.corev1.readNamespacedPod({ name, namespace });
			if (pod.metadata?.uid !== listed.metadata?.uid || !isReady(pod) || !pod.status) {
				return;
			}
			updatePodCondition(ctx, pod.status, { type: "Ready", status: "False" });
			await ctx.api.corev1.replaceNamespacedPodStatus({ name, namespace, body: pod });
			await this.events.event(pod, "Warning", "NodeNotReady", "Node is not ready");
		} catch (error) {
			if (!isNotFoundError(error)) {
				throw error;
			}
		}
	}

	// Models node_lifecycle_controller.go handleDisruption. If no node anywhere reports, it
	// is more likely that this controller cannot see them than that all have failed.
	private async handleDisruption(
		ctx: ProcessContext,
		zoneConditions: Map<string, Array<V1NodeCondition | undefined>>,
		nodes: V1Node[],
	): Promise<void> {
		const states = new Map(
			[...zoneConditions].map(([zone, conditions]) => [zone, computeZoneState(conditions)]),
		);
		for (const zone of this.zones.keys()) {
			if (!states.has(zone)) {
				this.zones.delete(zone);
			}
		}
		const allDisrupted = [...states.values()].every((state) => state === "FullDisruption");
		const allWereDisrupted = [...this.zones.values()].every((z) => z.state === "FullDisruption");

		if (allDisrupted && !allWereDisrupted) {
			for (const node of nodes) {
				await this.markNodeAsReachable(ctx, await this.latest(ctx, node));
			}
		} else if (allWereDisrupted && !allDisrupted) {
			const now = this.nowMs(ctx);
			for (const health of this.nodeHealth.values()) {
				health.probeTimestampMs = now;
			}
		}
		for (const [key, state] of states) {
			const zone = this.zones.get(key);
			if (!zone) {
				continue;
			}
			zone.state = state;
			if (allDisrupted) {
				zone.qps = 0;
				zone.queue.clear();
			} else if (state === "PartialDisruption") {
				const size = zoneConditions.get(key)?.length ?? 0;
				zone.qps = size > largeClusterThreshold ? secondaryEvictionLimiterQPS : 0;
			} else {
				zone.qps = this.config.nodeEvictionRate;
			}
		}
	}

	private async latest(ctx: ProcessContext, node: V1Node): Promise<V1Node> {
		return await ctx.api.corev1.readNode({ name: node.metadata?.name ?? "" });
	}

	// Models kubernetes/pkg/controller/util/node/controller_utils.go RecordNodeEvent.
	private async recordNodeEvent(node: V1Node, reason: string, event: string): Promise<void> {
		await this.events.event(
			nodeReference(node),
			"Normal",
			reason,
			`Node ${node.metadata?.name} event: ${event}`,
		);
	}

	// Models kubernetes/pkg/controller/util/node/controller_utils.go RecordNodeStatusChange.
	private async recordNodeStatusChange(node: V1Node, status: string): Promise<void> {
		await this.events.event(
			nodeReference(node),
			"Normal",
			status,
			`Node ${node.metadata?.name} status is now: ${status}`,
		);
	}
}

function nodeReference(node: V1Node) {
	return {
		apiVersion: "v1",
		kind: "Node",
		name: node.metadata?.name,
		uid: node.metadata?.uid,
		namespace: "",
	};
}

function readyCondition(node: V1Node): V1NodeCondition | undefined {
	return node.status?.conditions?.find((c) => c.type === "Ready");
}

function hasTaint(node: V1Node, taint: V1Taint): boolean {
	return (node.spec?.taints ?? []).some((t) => matchTaint(t, taint));
}

/** The NoExecute taint for a status of the Ready condition, and the one it replaces. */
function noExecuteTaints(status: string): [wanted: V1Taint, other: V1Taint] {
	return status === "Unknown"
		? [unreachableNoExecute, notReadyNoExecute]
		: [notReadyNoExecute, unreachableNoExecute];
}

function timeOf(date: Date | undefined): number {
	return date ? new Date(date).getTime() : -1;
}

// Models k8s.io/component-helpers/node/topology/helpers.go GetZoneKey.
function zoneKey(node: V1Node): string {
	const labels = node.metadata?.labels ?? {};
	const region = labels["topology.kubernetes.io/region"] ?? "";
	const zone = labels["topology.kubernetes.io/zone"] ?? "";
	return region || zone ? `${region}:\0:${zone}` : "";
}

// Models node_lifecycle_controller.go ComputeZoneState.
function computeZoneState(conditions: Array<V1NodeCondition | undefined>): ZoneState {
	const ready = conditions.filter((c) => c?.status === "True").length;
	const notReady = conditions.length - ready;
	if (ready === 0 && notReady > 0) {
		return "FullDisruption";
	}
	if (notReady > 2 && notReady / conditions.length >= unhealthyZoneThreshold) {
		return "PartialDisruption";
	}
	return "Normal";
}
