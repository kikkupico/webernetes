/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1Pod } from "../../client/index.js";
import { isNotFoundError } from "../../client/errors.js";
import * as time from "../../go/time.js";
import { isNodeReady } from "../../util/node/node.js";
import { hasTaintKey, taintNodeOutOfService } from "../../util/taints/taints.js";
import { updatePodCondition } from "../api/v1/pod/util.js";
import { getCluster } from "../context.js";
import type { ProcessContext } from "../cri/index.js";
import { BaseImage } from "./base.js";

/**
 * Removes pods that no kubelet will: those of a node that is gone or declared out of
 * service, and those deleted before they had a node. The limit on finished pods
 * (12500 in Kubernetes) is not modeled.
 */
// Models kubernetes/pkg/controller/podgc/gc_controller.go PodGCController.
export class PodGarbageCollector extends BaseImage {
	static readonly imageName = "webernetes/pod-garbage-collector";
	static readonly imageVersion = "1.0";

	readonly defaultCommand = ["pod-garbage-collector"];

	/** Nodes that pods are bound to and that do not exist, and when that was first seen. */
	private readonly missingNodes = new Map<string, number>();

	override async exec(ctx: ProcessContext, argv: readonly string[]): Promise<number> {
		if (argv[0] !== "pod-garbage-collector") {
			return await super.exec(ctx, argv);
		}
		const loop = this.loop(ctx);
		try {
			return await ctx.waitUntilKilled();
		} finally {
			await loop;
		}
	}

	private async loop(ctx: ProcessContext): Promise<void> {
		while (!ctx.err()) {
			try {
				await this.gc(ctx);
			} catch {
				// The API could not be reached: the next pass tries again.
			}
			await time.after(ctx, getCluster(ctx).nodeControllerConfiguration.podGCPeriodMs).receive();
		}
	}

	// Models gc_controller.go gc.
	private async gc(ctx: ProcessContext): Promise<void> {
		const { items: pods } = await ctx.api.corev1.listPodForAllNamespaces();
		const { items: nodes } = await ctx.api.corev1.listNode();
		const nodeByName = new Map(nodes.map((node) => [node.metadata?.name ?? "", node]));

		// Models gc_controller.go gcTerminating.
		for (const pod of pods) {
			const node = nodeByName.get(pod.spec?.nodeName ?? "");
			if (
				pod.metadata?.deletionTimestamp &&
				node &&
				!isNodeReady(node) &&
				hasTaintKey(node, taintNodeOutOfService)
			) {
				await this.markFailedAndDeletePod(ctx, pod);
			}
		}

		// Models gc_controller.go gcOrphaned and discoverDeletedNodes.
		const now = getCluster(ctx).clock.nowMs();
		const quarantineMs = getCluster(ctx).nodeControllerConfiguration.podGCQuarantineMs;
		for (const name of this.missingNodes.keys()) {
			if (nodeByName.has(name)) {
				this.missingNodes.delete(name);
			}
		}
		for (const pod of pods) {
			const nodeName = pod.spec?.nodeName;
			if (!nodeName || nodeByName.has(nodeName)) {
				continue;
			}
			const since = this.missingNodes.get(nodeName) ?? now;
			this.missingNodes.set(nodeName, since);
			if (now - since >= quarantineMs) {
				await this.markFailedAndDeletePod(ctx, pod, true);
			}
		}

		// Models gc_controller.go gcUnscheduledTerminating.
		for (const pod of pods) {
			if (pod.metadata?.deletionTimestamp && !pod.spec?.nodeName) {
				await this.markFailedAndDeletePod(ctx, pod);
			}
		}
	}

	// Models gc_controller.go markFailedAndDeletePodWithCondition.
	private async markFailedAndDeletePod(
		ctx: ProcessContext,
		pod: V1Pod,
		orphaned = false,
	): Promise<void> {
		const name = pod.metadata?.name ?? "";
		const namespace = pod.metadata?.namespace ?? "default";
		try {
			if (pod.status?.phase !== "Succeeded" && pod.status?.phase !== "Failed") {
				const status = { ...pod.status, phase: "Failed" };
				if (orphaned) {
					updatePodCondition(ctx, status, {
						type: "DisruptionTarget",
						status: "True",
						reason: "DeletionByPodGC",
						message: "PodGC: node no longer exists",
					});
				}
				await ctx.api.corev1.replaceNamespacedPodStatus({
					name,
					namespace,
					body: { ...pod, status },
				});
			}
			await ctx.api.corev1.deleteNamespacedPod({
				name,
				namespace,
				gracePeriodSeconds: 0,
				body: { gracePeriodSeconds: 0, preconditions: { uid: pod.metadata?.uid } },
			});
		} catch (error) {
			if (!isNotFoundError(error)) {
				throw error;
			}
		}
	}
}
