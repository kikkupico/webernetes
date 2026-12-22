/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import { isNotFoundError } from "../../client/errors.js";
import * as k8s from "../../client/index.js";
import { getClock } from "../../clock-context.js";
import type { ProcessContext } from "../cri/index.js";
import { BaseImage } from "./base.js";
import { finishedJobCondition } from "./job-controller.js";

/**
 * Models kubernetes/pkg/controller/ttlafterfinished: deletes a Job, and its pods, once
 * its spec.ttlSecondsAfterFinished have passed.
 */
export class TTLAfterFinishedController extends BaseImage {
	static readonly imageName = "webernetes/ttl-after-finished-controller";
	static readonly imageVersion = "1.0";

	readonly defaultCommand = ["ttl-after-finished-controller"];

	override async exec(ctx: ProcessContext, argv: readonly string[]): Promise<number> {
		if (argv[0] !== "ttl-after-finished-controller") {
			return await super.exec(ctx, argv);
		}
		const informer = k8s.makeInformer(
			ctx.kubeConfig,
			"/apis/batch/v1/jobs",
			async () => await ctx.api.batchv1.listJobForAllNamespaces(),
		);
		const look = (job: k8s.V1Job) => {
			const remaining = remainingMs(ctx, job);
			if (remaining !== undefined) {
				ctx.setTimeout(async () => await deleteIfExpired(ctx, job), Math.max(remaining, 1));
			}
		};
		informer.on("add", look);
		informer.on("update", look);
		await informer.start();
		try {
			return await ctx.waitUntilKilled();
		} finally {
			await informer.stop();
		}
	}
}

/** How long the Job still has; undefined if it has no end. */
function remainingMs(ctx: ProcessContext, job: k8s.V1Job): number | undefined {
	const ttlSeconds = job.spec?.ttlSecondsAfterFinished;
	const finished = finishedJobCondition(job)?.lastTransitionTime;
	if (ttlSeconds === undefined || !finished || job.metadata?.deletionTimestamp) {
		return undefined;
	}
	return finished.getTime() + ttlSeconds * 1000 - getClock(ctx).now().getTime();
}

async function deleteIfExpired(ctx: ProcessContext, seen: k8s.V1Job): Promise<void> {
	const name = seen.metadata?.name ?? "";
	const namespace = seen.metadata?.namespace ?? "default";
	try {
		// The TTL may have been changed since, or the Job replaced by another of that name.
		const job = await ctx.api.batchv1.readNamespacedJob({ name, namespace });
		const remaining = remainingMs(ctx, job);
		if (job.metadata?.uid !== seen.metadata?.uid || remaining === undefined || remaining > 0) {
			return;
		}
		await ctx.api.batchv1.deleteNamespacedJob({
			name,
			namespace,
			propagationPolicy: "Foreground",
		});
	} catch (error) {
		if (!isNotFoundError(error)) {
			throw error;
		}
	}
}
