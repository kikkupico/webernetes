/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1Node, V1Pod, V1Taint } from "../../client/index.js";
import * as k8s from "../../client/index.js";
import { isNotFoundError } from "../../client/errors.js";
import type { EventRecorder } from "../../client-go/tools/record/event.js";
import { retryConflicts } from "../../retry.js";
import { toleratesTaint } from "../../util/taints/taints.js";
import { updatePodCondition } from "../api/v1/pod/util.js";
import type { ProcessContext } from "../cri/index.js";
import { EventRecorderImpl } from "../events.js";
import { BaseImage } from "./base.js";

const deleteRetryDelayMs = 1000;

/** Deletes the pods on a node that do not tolerate its NoExecute taints, or no longer do. */
// Models kubernetes/pkg/controller/tainteviction/taint_eviction.go Controller.
export class TaintEvictionController extends BaseImage {
	static readonly imageName = "webernetes/taint-eviction-controller";
	static readonly imageVersion = "1.0";

	readonly defaultCommand = ["taint-eviction-controller"];

	private events!: EventRecorder;
	private readonly nodes = new Map<string, V1Taint[]>();
	private readonly pods = new Map<string, V1Pod>();
	/** Pods to be deleted when their timer runs out, by namespace/name. */
	private readonly scheduled = new Map<string, number>();

	override async exec(ctx: ProcessContext, argv: readonly string[]): Promise<number> {
		if (argv[0] !== "taint-eviction-controller") {
			return await super.exec(ctx, argv);
		}
		this.events = new EventRecorderImpl({
			ctx,
			api: ctx.api.corev1,
			component: "taint-eviction-controller",
		});

		const nodeInformer = k8s.makeInformer(
			ctx.kubeConfig,
			"/api/v1/nodes",
			async () => await ctx.api.corev1.listNode(),
		);
		const podInformer = k8s.makeInformer(
			ctx.kubeConfig,
			"/api/v1/pods",
			async () => await ctx.api.corev1.listPodForAllNamespaces(),
		);
		nodeInformer.on("add", (node) => this.handleNode(ctx, node));
		nodeInformer.on("update", (node) => this.handleNode(ctx, node));
		nodeInformer.on("delete", (node) =>
			this.handleNode(ctx, { ...node, spec: { ...node.spec, taints: [] } }),
		);
		podInformer.on("add", (pod) => this.handlePod(ctx, pod));
		podInformer.on("update", (pod) => this.handlePod(ctx, pod));
		podInformer.on("delete", (pod) => {
			this.pods.delete(keyOf(pod));
			this.cancel(ctx, pod);
		});
		await nodeInformer.start();
		await podInformer.start();

		try {
			return await ctx.waitUntilKilled();
		} finally {
			await nodeInformer.stop();
			await podInformer.stop();
			for (const timer of this.scheduled.values()) {
				ctx.clearTimeout(timer);
			}
			this.scheduled.clear();
		}
	}

	// Models taint_eviction.go handleNodeUpdate.
	private handleNode(ctx: ProcessContext, node: V1Node): void {
		const name = node.metadata?.name ?? "";
		const taints = (node.spec?.taints ?? []).filter((taint) => taint.effect === "NoExecute");
		const before = this.nodes.get(name) ?? [];
		if (taints.length === 0) {
			this.nodes.delete(name);
		} else {
			this.nodes.set(name, taints);
		}
		if (taints.length === 0 && before.length === 0) {
			return;
		}
		for (const pod of this.pods.values()) {
			if (pod.spec?.nodeName === name) {
				this.processPodOnNode(ctx, pod, taints);
			}
		}
	}

	// Models taint_eviction.go handlePodUpdate.
	private handlePod(ctx: ProcessContext, pod: V1Pod): void {
		this.pods.set(keyOf(pod), pod);
		const nodeName = pod.spec?.nodeName;
		if (nodeName) {
			this.processPodOnNode(ctx, pod, this.nodes.get(nodeName) ?? []);
		}
	}

	// Models taint_eviction.go processPodOnNode.
	private processPodOnNode(ctx: ProcessContext, pod: V1Pod, taints: V1Taint[]): void {
		if (pod.metadata?.deletionTimestamp) {
			return;
		}
		if (taints.length === 0) {
			this.cancelWithEvent(ctx, pod);
			return;
		}
		const tolerations = pod.spec?.tolerations ?? [];
		const used = taints.map((taint) => tolerations.filter((t) => toleratesTaint(t, taint)));
		if (used.some((matching) => matching.length === 0)) {
			this.cancel(ctx, pod);
			this.schedule(ctx, pod, 0);
			return;
		}
		const seconds = used
			.flat()
			.map((toleration) => toleration.tolerationSeconds)
			.filter((value) => value !== undefined);
		if (seconds.length === 0) {
			// It tolerates them for as long as they are there.
			this.cancelWithEvent(ctx, pod);
			return;
		}
		// Whatever has been scheduled keeps its time: that is when the taint was first seen.
		if (!this.scheduled.has(keyOf(pod))) {
			this.schedule(ctx, pod, Math.max(0, Math.min(...seconds)) * 1000);
		}
	}

	private schedule(ctx: ProcessContext, pod: V1Pod, delayMs: number): void {
		const timer = ctx.setTimeout(() => void this.evict(ctx, pod), delayMs);
		this.scheduled.set(keyOf(pod), timer);
	}

	private cancel(ctx: ProcessContext, pod: V1Pod): boolean {
		const timer = this.scheduled.get(keyOf(pod));
		if (timer === undefined) {
			return false;
		}
		ctx.clearTimeout(timer);
		this.scheduled.delete(keyOf(pod));
		return true;
	}

	// Models taint_eviction.go cancelWorkWithEvent.
	private cancelWithEvent(ctx: ProcessContext, pod: V1Pod): void {
		if (this.cancel(ctx, pod)) {
			void this.record(pod, `Cancelling deletion of Pod ${keyOf(pod)}`);
		}
	}

	// Models taint_eviction.go deletePodHandler and addConditionAndDeletePod.
	private async evict(ctx: ProcessContext, pod: V1Pod): Promise<void> {
		const name = pod.metadata?.name ?? "";
		const namespace = pod.metadata?.namespace ?? "default";
		await this.record(pod, `Marking for deletion Pod ${keyOf(pod)}`);
		try {
			await retryConflicts(ctx, async () => {
				const latest = await ctx.api.corev1.readNamespacedPod({ name, namespace });
				if (latest.metadata?.uid !== pod.metadata?.uid) {
					return;
				}
				latest.status ??= {};
				const changed = updatePodCondition(ctx, latest.status, {
					type: "DisruptionTarget",
					status: "True",
					reason: "DeletionByTaintManager",
					message: "Taint manager: deleting due to NoExecute taint",
				});
				if (changed) {
					await ctx.api.corev1.replaceNamespacedPodStatus({ name, namespace, body: latest });
				}
				await ctx.api.corev1.deleteNamespacedPod({
					name,
					namespace,
					body: { preconditions: { uid: pod.metadata?.uid } },
				});
			});
			this.scheduled.delete(keyOf(pod));
		} catch (error) {
			this.scheduled.delete(keyOf(pod));
			if (!isNotFoundError(error) && !ctx.err()) {
				this.schedule(ctx, pod, deleteRetryDelayMs);
			}
		}
	}

	private async record(pod: V1Pod, message: string): Promise<void> {
		try {
			await this.events.event(
				{
					apiVersion: "v1",
					kind: "Pod",
					name: pod.metadata?.name,
					namespace: pod.metadata?.namespace,
				},
				"Normal",
				"TaintManagerEviction",
				message,
			);
		} catch {
			// An event that cannot be written is lost, as it is upstream.
		}
	}
}

function keyOf(pod: V1Pod): string {
	return `${pod.metadata?.namespace ?? "default"}/${pod.metadata?.name ?? ""}`;
}
