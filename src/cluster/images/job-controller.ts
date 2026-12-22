/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import { isConflictError, isNotFoundError } from "../../client/errors.js";
import * as k8s from "../../client/index.js";
import { getClock } from "../../clock-context.js";
import { RealPodControl } from "../../controller/controller-utils.js";
import { deepClone } from "../../deep-clone.js";
import { deepEqual } from "../../deep-equal.js";
import { Channel, select } from "../../go/channel.js";
import * as time from "../../go/time.js";
import { retryConflicts } from "../../retry.js";
import { isPodReady } from "../api/v1/pod/util.js";
import type { ProcessContext } from "../cri/index.js";
import { EventRecorderImpl } from "../events.js";
import { BaseImage } from "./base.js";

// Models staging/src/k8s.io/api/batch/v1/types.go.
const TRACKING_FINALIZER = "batch.kubernetes.io/job-tracking";
const COMPLETION_INDEX = "batch.kubernetes.io/job-completion-index";

// Models kubernetes/pkg/controller/job/job_controller.go: how long to gather changes to
// pods before looking at their Job, and how long to wait after a pod has failed.
const SYNC_BATCH_PERIOD_MS = 1000;
const POD_FAILURE_BACKOFF_MS = 10_000;
const MAX_POD_FAILURE_BACKOFF_MS = 10 * 60 * 1000;
const MAX_POD_CREATE_DELETE_PER_SYNC = 500;

type JobConditionType =
	| "Complete"
	| "Failed"
	| "FailureTarget"
	| "SuccessCriteriaMet"
	| "Suspended";

/** Failures since a pod last succeeded, for the wait before the next one. */
interface BackoffRecord {
	failures: number;
	lastFailureMs: number;
}

export function jobCondition(
	job: k8s.V1Job,
	type: JobConditionType,
): k8s.V1JobCondition | undefined {
	return job.status?.conditions?.find((c) => c.type === type && c.status === "True");
}

/** Complete or Failed, once it is either. */
export function finishedJobCondition(job: k8s.V1Job): k8s.V1JobCondition | undefined {
	return jobCondition(job, "Complete") ?? jobCondition(job, "Failed");
}

/**
 * Models kubernetes/pkg/controller/job: runs pods until enough of them have succeeded.
 *
 * Every pod carries a finalizer, so that none can disappear before it has been counted.
 * Counting takes two writes: its UID goes into status.uncountedTerminatedPods, the
 * finalizer comes off, and only then does the number go up.
 */
export class JobController extends BaseImage {
	static readonly imageName = "webernetes/job-controller";
	static readonly imageVersion = "1.0";

	readonly defaultCommand = ["job-controller"];

	private readonly trigger = new Channel<void>(1);
	private readonly nudge = () => {
		this.trigger.trySend(undefined);
	};
	private batching = false;
	private readonly backoffs = new Map<string, BackoffRecord>();

	override async exec(ctx: ProcessContext, argv: readonly string[]): Promise<number> {
		if (argv[0] !== "job-controller") {
			return await super.exec(ctx, argv);
		}
		const recorder = new EventRecorderImpl({
			ctx,
			api: ctx.api.corev1,
			component: "job-controller",
			timestampFormat: "eventTime",
		});
		const podControl = new RealPodControl(ctx.api.corev1, recorder);

		const jobs = k8s.makeInformer(
			ctx.kubeConfig,
			"/apis/batch/v1/jobs",
			async () => await ctx.api.batchv1.listJobForAllNamespaces(),
		);
		jobs.on("add", this.nudge);
		jobs.on("update", this.nudge);
		jobs.on("delete", this.nudge);
		const pods = k8s.makeInformer(
			ctx.kubeConfig,
			"/api/v1/pods",
			async () => await ctx.api.corev1.listPodForAllNamespaces(),
		);
		const podChanged = (pod: k8s.V1Pod) => {
			if ((hasFinalizer(pod) || isJobs(pod)) && !this.batching) {
				this.batching = true;
				ctx.setTimeout(() => {
					this.batching = false;
					this.nudge();
				}, SYNC_BATCH_PERIOD_MS);
			}
		};
		pods.on("add", podChanged);
		pods.on("update", podChanged);
		pods.on("delete", podChanged);

		await jobs.start();
		await pods.start();
		this.nudge();
		const worker = this.work(ctx, podControl, recorder);
		try {
			return await ctx.waitUntilKilled();
		} finally {
			await jobs.stop();
			await pods.stop();
			this.trigger.close();
			await worker;
		}
	}

	private async work(
		ctx: ProcessContext,
		podControl: RealPodControl,
		recorder: EventRecorderImpl,
	): Promise<void> {
		while (true) {
			const shouldContinue = await select()
				.case(ctx.done(), () => false)
				.case(this.trigger, ({ ok }) => ok);
			if (!shouldContinue) {
				return;
			}
			try {
				const jobs = (await ctx.api.batchv1.listJobForAllNamespaces()).items;
				const pods = (await ctx.api.corev1.listPodForAllNamespaces()).items;
				for (const job of jobs) {
					await this.syncJob(ctx, job, pods, podControl, recorder);
				}
				await this.releaseOrphans(ctx, jobs, pods);
			} catch {
				await time.after(ctx, 50).receive();
				this.nudge();
			}
		}
	}

	private syncAfter(ctx: ProcessContext, delayMs: number): void {
		ctx.setTimeout(this.nudge, Math.max(delayMs, 1));
	}

	// Models kubernetes/pkg/controller/job/job_controller.go syncOrphanPod: nobody is left
	// to count these.
	private async releaseOrphans(
		ctx: ProcessContext,
		jobs: readonly k8s.V1Job[],
		pods: readonly k8s.V1Pod[],
	): Promise<void> {
		const uids = new Set(jobs.map((job) => job.metadata?.uid));
		for (const uid of this.backoffs.keys()) {
			if (!uids.has(uid)) {
				this.backoffs.delete(uid);
			}
		}
		for (const pod of pods) {
			if (hasFinalizer(pod) && !uids.has(ownerUid(pod))) {
				await removeTrackingFinalizer(ctx, pod);
			}
		}
	}

	// Models kubernetes/pkg/controller/job/job_controller.go syncJob.
	private async syncJob(
		ctx: ProcessContext,
		listed: k8s.V1Job,
		allPods: readonly k8s.V1Pod[],
		podControl: RealPodControl,
		recorder: EventRecorderImpl,
	): Promise<void> {
		const job = deepClone(listed);
		const pods = allPods.filter((pod) => ownerUid(pod) === job.metadata?.uid);
		if (finishedJobCondition(job)) {
			for (const pod of pods.filter(hasFinalizer)) {
				await removeTrackingFinalizer(ctx, pod);
			}
			return;
		}
		const spec = job.spec;
		if (!spec) {
			return;
		}
		const now = getClock(ctx).now();
		const status: k8s.V1JobStatus = { ...job.status };
		job.status = status;
		const suspended = spec.suspend === true;
		if (!status.startTime && !suspended) {
			status.startTime = now;
		}

		const active = pods.filter(isActive);
		const terminating = pods.filter((pod) => pod.metadata?.deletionTimestamp && !isTerminal(pod));
		const counted = this.count(job, pods, now);

		// 1. Has it come to an end?
		let ending = jobCondition(job, "FailureTarget") ?? jobCondition(job, "SuccessCriteriaMet");
		if (!ending) {
			const limit = spec.backoffLimit ?? 6;
			if (counted.failed > limit || restartedTooOften(job, pods, limit)) {
				ending = newCondition(
					"FailureTarget",
					"BackoffLimitExceeded",
					"Job has reached the specified backoff limit",
					now,
				);
			} else if (this.pastDeadline(ctx, job, now)) {
				ending = newCondition(
					"FailureTarget",
					"DeadlineExceeded",
					"Job was active longer than specified deadline",
					now,
				);
			} else if (
				spec.completions === undefined
					? counted.succeeded > 0 && active.length === 0
					: counted.succeeded >= spec.completions
			) {
				ending = newCondition(
					"SuccessCriteriaMet",
					"CompletionsReached",
					"Reached expected number of succeeded pods",
					now,
				);
			}
			if (ending) {
				status.conditions = [...(status.conditions ?? []), ending];
			}
		}

		// 2. Fewer pods, or more.
		let running = active.length;
		let stopping = terminating.length;
		let ready = active.filter(isPodReady).length;
		const stop = async (pod: k8s.V1Pod, release: boolean) => {
			// One that is no longer wanted is let go first, and so never counts as a failure.
			if (release) {
				await removeTrackingFinalizer(ctx, pod);
			}
			const err = await podControl.deletePod(
				ctx,
				job.metadata?.namespace ?? "default",
				pod.metadata?.name ?? "",
				job,
			);
			if (err && !isNotFoundError(err)) {
				throw err;
			}
			running--;
			stopping++;
			ready -= isPodReady(pod) ? 1 : 0;
		};
		const events: Array<["Normal" | "Warning", string, string]> = [];
		if (ending) {
			// So that the status says why before the first pod goes.
			await this.writeStatus(ctx, job);
			for (const pod of active) {
				await stop(pod, false);
			}
		} else if (suspended) {
			for (const pod of active) {
				await stop(pod, true);
			}
			if (!jobCondition(job, "Suspended")) {
				setSuspended(status, true, now);
				delete status.startTime;
				events.push(["Normal", "Suspended", "Job suspended"]);
			}
		} else {
			if (jobCondition(job, "Suspended")) {
				setSuspended(status, false, now);
				status.startTime = now;
				events.push(["Normal", "Resumed", "Job resumed"]);
			}
			if (!job.metadata?.deletionTimestamp) {
				const wanted = wantedActive(job, counted.succeeded, active.length);
				const surplus = active.length - wanted;
				if (surplus > 0) {
					for (const pod of [...active].sort(leastUsefulFirst).slice(0, surplus)) {
						await stop(pod, true);
					}
				} else {
					running += await this.createPods(
						ctx,
						job,
						active,
						// With this policy a pod is only replaced once it has really stopped.
						-surplus - (spec.podReplacementPolicy === "Failed" ? terminating.length : 0),
						podControl,
						now,
					);
				}
			}
		}
		status.active = running > 0 ? running : undefined;
		status.ready = ready;
		status.terminating = stopping;

		// 3. Count what has ended.
		const isFailing = ending?.type === "FailureTarget";
		const done = pods.filter(
			(pod) =>
				hasFinalizer(pod) &&
				(isSucceeded(pod) || isFailed(pod, job) || (isFailing && isTerminal(pod))),
		);
		for (const pod of done) {
			addUncounted(job, pod);
		}
		await this.writeStatus(ctx, job);
		for (const [type, reason, message] of events) {
			await recorder.event(job, type, reason, message);
		}
		for (const pod of done) {
			await removeTrackingFinalizer(ctx, pod);
		}
		settleUncounted(status);

		// 4. It has ended for good when nothing of it is still running.
		if (ending && running === 0 && stopping === 0) {
			const type = isFailing ? "Failed" : "Complete";
			status.conditions = [
				...(status.conditions ?? []),
				newCondition(type, ending.reason ?? "", ending.message ?? "", now),
			];
			if (type === "Complete") {
				status.completionTime = now;
			}
			await this.writeStatus(ctx, job);
			await (isFailing
				? recorder.event(job, "Warning", ending.reason ?? "", ending.message ?? "")
				: recorder.event(job, "Normal", "Completed", "Job completed"));
			return;
		}
		await this.writeStatus(ctx, job);
	}

	/** How many have succeeded and failed so far, with those that status doesn't have yet. */
	private count(
		job: k8s.V1Job,
		pods: readonly k8s.V1Pod[],
		now: Date,
	): { succeeded: number; failed: number } {
		const status = job.status ?? {};
		// Left over from a sync that did not get to its end: their finalizers are gone.
		const tracked = new Set(pods.filter(hasFinalizer).map((pod) => pod.metadata?.uid));
		settleUncounted(status, (uid) => !tracked.has(uid));
		const uncounted = status.uncountedTerminatedPods ?? {};
		const already = new Set([...(uncounted.succeeded ?? []), ...(uncounted.failed ?? [])]);
		const fresh = pods.filter((pod) => hasFinalizer(pod) && !already.has(pod.metadata?.uid ?? ""));
		const succeeded = fresh.filter(isSucceeded);
		const failed = fresh.filter((pod) => isFailed(pod, job));
		this.noteResults(job.metadata?.uid ?? "", succeeded, failed, now);

		const failures = (status.failed ?? 0) + (uncounted.failed?.length ?? 0) + failed.length;
		if (job.spec?.completionMode === "Indexed") {
			const indexes = completedIndexes(job);
			for (const pod of succeeded) {
				addIndex(indexes, pod, job);
			}
			return { succeeded: indexes.size, failed: failures };
		}
		return {
			succeeded: (status.succeeded ?? 0) + (uncounted.succeeded?.length ?? 0) + succeeded.length,
			failed: failures,
		};
	}

	// Models kubernetes/pkg/controller/job/backoff_utils.go newBackoffRecord.
	private noteResults(
		uid: string,
		succeeded: readonly k8s.V1Pod[],
		failed: readonly k8s.V1Pod[],
		now: Date,
	): void {
		const record = this.backoffs.get(uid) ?? { failures: 0, lastFailureMs: 0 };
		const lastSuccess = Math.max(0, ...succeeded.map((pod) => finishedAt(pod, now)));
		const after = failed.map((pod) => finishedAt(pod, now)).filter((ms) => ms > lastSuccess);
		if (succeeded.length > 0) {
			record.failures = 0;
		}
		record.failures += after.length;
		record.lastFailureMs = Math.max(record.lastFailureMs, ...after);
		this.backoffs.set(uid, record);
	}

	// Models kubernetes/pkg/controller/job/job_controller.go pastActiveDeadline.
	private pastDeadline(ctx: ProcessContext, job: k8s.V1Job, now: Date): boolean {
		const seconds = job.spec?.activeDeadlineSeconds;
		const startTime = job.status?.startTime;
		if (seconds === undefined || !startTime || job.spec?.suspend) {
			return false;
		}
		const remaining = startTime.getTime() + seconds * 1000 - now.getTime();
		if (remaining > 0) {
			this.syncAfter(ctx, remaining);
		}
		return remaining <= 0;
	}

	// Models the second half of kubernetes/pkg/controller/job/job_controller.go manageJob.
	private async createPods(
		ctx: ProcessContext,
		job: k8s.V1Job,
		active: readonly k8s.V1Pod[],
		wanted: number,
		podControl: RealPodControl,
		now: Date,
	): Promise<number> {
		if (wanted <= 0) {
			return 0;
		}
		const { failures, lastFailureMs } = this.backoffs.get(job.metadata?.uid ?? "") ?? {
			failures: 0,
			lastFailureMs: 0,
		};
		if (failures > 0) {
			const wait = Math.min(
				POD_FAILURE_BACKOFF_MS * 2 ** (failures - 1),
				MAX_POD_FAILURE_BACKOFF_MS,
			);
			const remaining = lastFailureMs + wait - now.getTime();
			if (remaining > 0) {
				this.syncAfter(ctx, remaining);
				return 0;
			}
		}
		const count = Math.min(wanted, MAX_POD_CREATE_DELETE_PER_SYNC);
		const indexes =
			job.spec?.completionMode === "Indexed" ? firstPendingIndexes(job, active, count) : undefined;
		let created = 0;
		for (let i = 0; i < (indexes?.length ?? count); i++) {
			const index = indexes?.[i];
			const err = await podControl.createPodsWithGenerateName(
				ctx,
				job.metadata?.namespace ?? "default",
				podTemplateFor(job, index),
				job,
				controllerRef(job),
				index === undefined ? "" : `${job.metadata?.name}-${index}-`,
			);
			if (err) {
				throw err;
			}
			created++;
		}
		return created;
	}

	private async writeStatus(ctx: ProcessContext, job: k8s.V1Job): Promise<void> {
		const name = job.metadata?.name ?? "";
		const namespace = job.metadata?.namespace ?? "default";
		const status: k8s.V1JobStatus = Object.fromEntries(
			Object.entries({ uncountedTerminatedPods: {}, ...job.status }).filter(
				([, value]) => value !== undefined,
			),
		);
		await retryConflicts(ctx, async () => {
			const latest = await ctx.api.batchv1.readNamespacedJob({ name, namespace });
			if (latest.metadata?.uid !== job.metadata?.uid || deepEqual(latest.status, status)) {
				return;
			}
			latest.status = deepClone(status);
			await ctx.api.batchv1.replaceNamespacedJobStatus({ name, namespace, body: latest });
		});
	}
}

function ownerUid(pod: k8s.V1Pod): string | undefined {
	return pod.metadata?.ownerReferences?.find((ref) => ref.controller)?.uid;
}

function isJobs(pod: k8s.V1Pod): boolean {
	return (
		pod.metadata?.ownerReferences?.some((ref) => ref.controller && ref.kind === "Job") === true
	);
}

function hasFinalizer(pod: k8s.V1Pod): boolean {
	return pod.metadata?.finalizers?.includes(TRACKING_FINALIZER) === true;
}

function isSucceeded(pod: k8s.V1Pod): boolean {
	return pod.status?.phase === "Succeeded";
}

function isTerminal(pod: k8s.V1Pod): boolean {
	return isSucceeded(pod) || pod.status?.phase === "Failed";
}

function isActive(pod: k8s.V1Pod): boolean {
	return !isTerminal(pod) && !pod.metadata?.deletionTimestamp;
}

// Models kubernetes/pkg/controller/job/job_controller.go isPodFailed.
function isFailed(pod: k8s.V1Pod, job: k8s.V1Job): boolean {
	if (pod.status?.phase === "Failed") {
		return true;
	}
	return (
		job.spec?.podReplacementPolicy !== "Failed" &&
		pod.metadata?.deletionTimestamp !== undefined &&
		!isSucceeded(pod)
	);
}

// Models kubernetes/pkg/controller/job/backoff_utils.go getFinishedTime.
function finishedAt(pod: k8s.V1Pod, now: Date): number {
	const ends = (pod.status?.containerStatuses ?? []).flatMap((container) => {
		const end = container.state?.terminated?.finishedAt;
		return end ? [new Date(end).getTime()] : [];
	});
	return ends.length > 0
		? Math.max(...ends)
		: (pod.metadata?.deletionTimestamp?.getTime() ?? now.getTime());
}

// Models kubernetes/pkg/controller/job/job_controller.go pastBackoffLimitOnFailure: with
// OnFailure it is the kubelet that tries again, inside the same pod.
function restartedTooOften(
	job: k8s.V1Job,
	pods: readonly k8s.V1Pod[],
	backoffLimit: number,
): boolean {
	if (job.spec?.template.spec?.restartPolicy !== "OnFailure") {
		return false;
	}
	let restarts = 0;
	for (const { status } of pods) {
		if (status?.phase !== "Running" && status?.phase !== "Pending") {
			continue;
		}
		for (const container of [
			...(status.initContainerStatuses ?? []),
			...(status.containerStatuses ?? []),
		]) {
			restarts += container.restartCount;
		}
	}
	return backoffLimit === 0 ? restarts > 0 : restarts >= backoffLimit;
}

function wantedActive(job: k8s.V1Job, succeeded: number, active: number): number {
	const parallelism = job.spec?.parallelism ?? 1;
	const completions = job.spec?.completions;
	if (completions === undefined) {
		// A work queue: once one pod has succeeded, no more are started.
		return succeeded > 0 ? Math.min(active, parallelism) : parallelism;
	}
	return Math.max(0, Math.min(completions - succeeded, parallelism));
}

function leastUsefulFirst(a: k8s.V1Pod, b: k8s.V1Pod): number {
	const rank = (pod: k8s.V1Pod) =>
		(pod.spec?.nodeName ? 1 : 0) +
		(pod.status?.phase === "Running" ? 1 : 0) +
		(isPodReady(pod) ? 1 : 0);
	const born = (pod: k8s.V1Pod) => pod.metadata?.creationTimestamp?.getTime() ?? 0;
	return rank(a) - rank(b) || born(b) - born(a);
}

function newCondition(
	type: JobConditionType,
	reason: string,
	message: string,
	now: Date,
	status = "True",
): k8s.V1JobCondition {
	return { type, status, reason, message, lastProbeTime: now, lastTransitionTime: now };
}

function setSuspended(status: k8s.V1JobStatus, suspended: boolean, now: Date): void {
	const condition = suspended
		? newCondition("Suspended", "JobSuspended", "Job suspended", now)
		: newCondition("Suspended", "JobResumed", "Job resumed", now, "False");
	const others = (status.conditions ?? []).filter((c) => c.type !== "Suspended");
	status.conditions = [...others, condition];
}

function addUncounted(job: k8s.V1Job, pod: k8s.V1Pod): void {
	const status = job.status ?? {};
	const uid = pod.metadata?.uid ?? "";
	if (isSucceeded(pod) && job.spec?.completionMode === "Indexed") {
		const indexes = completedIndexes(job);
		addIndex(indexes, pod, job);
		status.completedIndexes = formatIndexes(indexes);
		status.succeeded = indexes.size > 0 ? indexes.size : undefined;
		return;
	}
	const uncounted = { ...status.uncountedTerminatedPods };
	const list = isSucceeded(pod) ? "succeeded" : "failed";
	if (!uncounted.succeeded?.includes(uid) && !uncounted.failed?.includes(uid)) {
		uncounted[list] = [...(uncounted[list] ?? []), uid];
	}
	status.uncountedTerminatedPods = uncounted;
}

/** Turn UIDs whose finalizer is gone into numbers. */
function settleUncounted(
	status: k8s.V1JobStatus,
	isReleased: (uid: string) => boolean = () => true,
): void {
	const uncounted = { ...status.uncountedTerminatedPods };
	for (const list of ["succeeded", "failed"] as const) {
		const uids = uncounted[list] ?? [];
		const left = uids.filter((uid) => !isReleased(uid));
		if (left.length < uids.length) {
			status[list] = (status[list] ?? 0) + uids.length - left.length;
		}
		if (left.length > 0) {
			uncounted[list] = left;
		} else {
			delete uncounted[list];
		}
	}
	status.uncountedTerminatedPods = uncounted;
}

function indexOf(pod: k8s.V1Pod): number | undefined {
	const index = pod.metadata?.annotations?.[COMPLETION_INDEX];
	return index === undefined ? undefined : Number(index);
}

function addIndex(indexes: Set<number>, pod: k8s.V1Pod, job: k8s.V1Job): void {
	const index = indexOf(pod);
	if (index !== undefined && index < (job.spec?.completions ?? 0)) {
		indexes.add(index);
	}
}

// Models kubernetes/pkg/controller/job/indexed_job_utils.go parseIndexesFromString: "0,2-4".
function completedIndexes(job: k8s.V1Job): Set<number> {
	const indexes = new Set<number>();
	for (const range of (job.status?.completedIndexes ?? "").split(",").filter(Boolean)) {
		const [first = 0, last = first] = range.split("-").map(Number);
		for (let i = first; i <= last && i < (job.spec?.completions ?? 0); i++) {
			indexes.add(i);
		}
	}
	return indexes;
}

// Models kubernetes/pkg/controller/job/indexed_job_utils.go orderedIntervals.String: two in
// a row are written as "0,1", and more than two as "0-2".
function formatIndexes(indexes: ReadonlySet<number>): string {
	const ranges: Array<[number, number]> = [];
	for (const index of [...indexes].sort((a, b) => a - b)) {
		const last = ranges.at(-1);
		if (last && last[1] === index - 1) {
			last[1] = index;
		} else {
			ranges.push([index, index]);
		}
	}
	return ranges
		.map(([first, last]) =>
			first === last ? `${first}` : `${first}${last === first + 1 ? "," : "-"}${last}`,
		)
		.join(",");
}

// Models kubernetes/pkg/controller/job/indexed_job_utils.go firstPendingIndexes.
function firstPendingIndexes(
	job: k8s.V1Job,
	active: readonly k8s.V1Pod[],
	count: number,
): number[] {
	const taken = completedIndexes(job);
	for (const pod of active) {
		addIndex(taken, pod, job);
	}
	const pending: number[] = [];
	for (let i = 0; i < (job.spec?.completions ?? 0) && pending.length < count; i++) {
		if (!taken.has(i)) {
			pending.push(i);
		}
	}
	return pending;
}

function podTemplateFor(job: k8s.V1Job, index: number | undefined): k8s.V1PodTemplateSpec {
	const template = deepClone(job.spec?.template ?? {});
	const metadata = (template.metadata ??= {});
	metadata.finalizers = [...(metadata.finalizers ?? []), TRACKING_FINALIZER];
	if (index === undefined) {
		return template;
	}
	metadata.labels = { ...metadata.labels, [COMPLETION_INDEX]: String(index) };
	metadata.annotations = { ...metadata.annotations, [COMPLETION_INDEX]: String(index) };
	const spec = (template.spec ??= { containers: [] });
	spec.hostname = `${job.metadata?.name}-${index}`;
	const env: k8s.V1EnvVar = {
		name: "JOB_COMPLETION_INDEX",
		valueFrom: { fieldRef: { fieldPath: `metadata.labels['${COMPLETION_INDEX}']` } },
	};
	for (const container of [...(spec.initContainers ?? []), ...spec.containers]) {
		if (!container.env?.some(({ name }) => name === env.name)) {
			container.env = [...(container.env ?? []), env];
		}
	}
	return template;
}

function controllerRef(job: k8s.V1Job): k8s.V1OwnerReference {
	return {
		apiVersion: "batch/v1",
		kind: "Job",
		name: job.metadata?.name ?? "",
		uid: job.metadata?.uid ?? "",
		controller: true,
		blockOwnerDeletion: true,
	};
}

async function removeTrackingFinalizer(ctx: ProcessContext, pod: k8s.V1Pod): Promise<void> {
	const name = pod.metadata?.name ?? "";
	const namespace = pod.metadata?.namespace ?? "default";
	await retryConflicts(ctx, async () => {
		try {
			const latest = await ctx.api.corev1.readNamespacedPod({ name, namespace });
			if (latest.metadata?.uid !== pod.metadata?.uid || !hasFinalizer(latest)) {
				return;
			}
			const left = latest.metadata?.finalizers?.filter((f) => f !== TRACKING_FINALIZER) ?? [];
			latest.metadata = { ...latest.metadata, finalizers: left.length > 0 ? left : undefined };
			await ctx.api.corev1.replaceNamespacedPod({ name, namespace, body: latest });
		} catch (error) {
			if (isConflictError(error) || !isNotFoundError(error)) {
				throw error;
			}
		}
	});
}
