import { expect, it } from "vitest";
import { kubernetes } from "../../test/harnesses/kubernetes.js";
import { apiErrorCode, apiStatusMessage } from "../../test/harnesses/helpers.js";
import type { V1Job, V1JobSpec, V1Pod, V1PodSpec } from "../index.js";

const UID = "batch.kubernetes.io/controller-uid";
const TRACKING = "batch.kubernetes.io/job-tracking";
const INDEX = "batch.kubernetes.io/job-completion-index";

kubernetes.describe("Jobs", ({ k8s, batch, core, helpers }) => {
	const { eventsFor, exec, getTestNamespace, waitFor } = helpers;
	const mergePatchOptions = k8s.setHeaderOptions("Content-Type", k8s.PatchStrategy.MergePatch);

	// Real time on a real cluster; the simulator's clock can be moved.
	const pass = async (seconds: number): Promise<void> => {
		await helpers.advanceTime?.(seconds * 1000);
	};

	const jobWith = (
		name: string,
		command: string[],
		spec: Partial<V1JobSpec> = {},
		podSpec: Partial<V1PodSpec> = {},
	): V1Job => ({
		metadata: { name },
		spec: {
			template: {
				spec: {
					restartPolicy: "Never",
					terminationGracePeriodSeconds: 1,
					containers: [{ name: "work", image: "busybox:1.36", command }],
					...podSpec,
				},
			},
			...spec,
		},
	});

	const create = async (body: V1Job): Promise<V1Job> =>
		await batch.createNamespacedJob({ namespace: await getTestNamespace(), body });

	const read = async (name: string): Promise<V1Job> =>
		await batch.readNamespacedJob({ name, namespace: await getTestNamespace() });

	const patchSpec = async (name: string, spec: Partial<V1JobSpec>): Promise<V1Job> =>
		await batch.patchNamespacedJob(
			{ name, namespace: await getTestNamespace(), body: { spec } },
			mergePatchOptions,
		);

	const podsOf = async (name: string): Promise<V1Pod[]> =>
		(
			await core.listNamespacedPod({
				namespace: await getTestNamespace(),
				labelSelector: `job-name=${name}`,
			})
		).items;

	const runningPods = async (name: string, count: number): Promise<V1Pod[]> => {
		let running: V1Pod[] = [];
		await waitFor(async () => {
			running = (await podsOf(name)).filter(
				(pod) => pod.status?.phase === "Running" && !pod.metadata?.deletionTimestamp,
			);
			expect(running).toHaveLength(count);
		});
		return running;
	};

	const conditions = (job: V1Job) =>
		(job.status?.conditions ?? []).map((c) => `${c.type}=${c.status} ${c.reason}: ${c.message}`);

	const messages = async (job: V1Job): Promise<string[]> =>
		(await eventsFor(job)).map((e) => `${e.type} ${e.reason}: ${e.message}`);

	const countOf = async (job: V1Job, reason: string): Promise<number> =>
		(await eventsFor(job)).filter((e) => e.reason === reason).length;

	/** Wait for the Job to be over, and return it as it is then. */
	const finished = async (name: string): Promise<V1Job> => {
		await waitFor(async () => {
			await pass(1);
			const { status } = await read(name);
			expect(status?.conditions?.map((c) => c.type)).toContainEqual(
				expect.stringMatching(/^(Complete|Failed)$/),
			);
		});
		return await read(name);
	};

	const COMPLETE = [
		"SuccessCriteriaMet=True CompletionsReached: Reached expected number of succeeded pods",
		"Complete=True CompletionsReached: Reached expected number of succeeded pods",
	];

	it("should run a pod to its end", async () => {
		const created = await create(jobWith("once", ["sleep", "1"]));
		const uid = created.metadata?.uid ?? "";
		const labels = {
			[UID]: uid,
			"batch.kubernetes.io/job-name": "once",
			"controller-uid": uid,
			"job-name": "once",
		};
		expect(created.metadata?.labels).toEqual(labels);
		expect(created.spec).toMatchObject({
			backoffLimit: 6,
			completionMode: "NonIndexed",
			completions: 1,
			manualSelector: false,
			parallelism: 1,
			podReplacementPolicy: "TerminatingOrFailed",
			selector: { matchLabels: { [UID]: uid } },
			suspend: false,
		});
		expect(created.spec?.template.metadata?.labels).toEqual(labels);

		const [pod] = await runningPods("once", 1);
		expect(pod?.metadata).toMatchObject({ finalizers: [TRACKING], generateName: "once-", labels });
		expect(pod?.metadata?.ownerReferences).toEqual([
			{
				apiVersion: "batch/v1",
				blockOwnerDeletion: true,
				controller: true,
				kind: "Job",
				name: "once",
				uid,
			},
		]);

		const { status } = await finished("once");
		expect(conditions({ status })).toEqual(COMPLETE);
		expect(status).toMatchObject({
			ready: 0,
			succeeded: 1,
			terminating: 0,
			uncountedTerminatedPods: {},
		});
		expect(status?.active).toBeUndefined();
		expect(status?.failed).toBeUndefined();
		expect(status?.completionTime?.getTime()).toBeGreaterThanOrEqual(
			status?.startTime?.getTime() ?? Infinity,
		);
		// The pod is kept, and can go now that it has been counted.
		const [after] = await podsOf("once");
		expect(after?.metadata?.name).toBe(pod?.metadata?.name);
		expect(after?.metadata?.finalizers).toBeUndefined();
		await waitFor(async () => {
			expect((await messages(created)).sort()).toEqual([
				"Normal Completed: Job completed",
				`Normal SuccessfulCreate: Created pod: ${pod?.metadata?.name}`,
			]);
		});
	});

	it("should run so many pods at a time until enough have succeeded", async () => {
		await create(jobWith("several", ["sleep", "2"], { completions: 3, parallelism: 2 }));
		await runningPods("several", 2);
		expect((await read("several")).status?.active).toBe(2);
		const { status } = await finished("several");
		expect(status?.succeeded).toBe(3);
		expect(await podsOf("several")).toHaveLength(3);
	});

	it("should make a new pod for one that fails, after a while, up to backoffLimit", async () => {
		const created = await create(jobWith("fails", ["false"], { backoffLimit: 1 }));
		await waitFor(async () => {
			await pass(1);
			expect((await read("fails")).status?.failed).toBe(1);
		});
		expect(await podsOf("fails")).toHaveLength(1);

		const { status } = await finished("fails");
		expect(conditions({ status })).toEqual([
			"FailureTarget=True BackoffLimitExceeded: Job has reached the specified backoff limit",
			"Failed=True BackoffLimitExceeded: Job has reached the specified backoff limit",
		]);
		expect(status?.failed).toBe(2);
		expect(status?.completionTime).toBeUndefined();
		const pods = await podsOf("fails");
		expect(pods.map((pod) => pod.status?.phase)).toEqual(["Failed", "Failed"]);
		const [first, second] = pods
			.map((pod) => pod.metadata?.creationTimestamp?.getTime() ?? 0)
			.sort((a, b) => a - b);
		expect((second ?? 0) - (first ?? 0)).toBeGreaterThanOrEqual(10_000);
		await waitFor(async () => {
			expect(await messages(created)).toContain(
				"Warning BackoffLimitExceeded: Job has reached the specified backoff limit",
			);
		});
	});

	it("should leave the retrying to the kubelet with OnFailure", async () => {
		const created = await create(
			jobWith("restarts", ["false"], { backoffLimit: 1 }, { restartPolicy: "OnFailure" }),
		);
		const { status } = await finished("restarts");
		expect(status?.conditions?.at(-1)?.reason).toBe("BackoffLimitExceeded");
		// one pod, restarted, and then deleted
		expect(status?.failed).toBe(1);
		await waitFor(async () => {
			expect(await countOf(created, "SuccessfulCreate")).toBe(1);
			expect(await countOf(created, "SuccessfulDelete")).toBe(1);
			expect(await podsOf("restarts")).toEqual([]);
		});
	});

	it("should stop at its deadline", async () => {
		const created = await create(jobWith("late", ["sleep", "3600"], { activeDeadlineSeconds: 3 }));
		await runningPods("late", 1);
		const { status } = await finished("late");
		expect(conditions({ status })).toEqual([
			"FailureTarget=True DeadlineExceeded: Job was active longer than specified deadline",
			"Failed=True DeadlineExceeded: Job was active longer than specified deadline",
		]);
		expect(status?.failed).toBe(1);
		await waitFor(async () => {
			expect(await podsOf("late")).toEqual([]);
			expect(await messages(created)).toContain(
				"Warning DeadlineExceeded: Job was active longer than specified deadline",
			);
		});
	});

	it("should stop its pods while it is suspended", async () => {
		const created = await create(
			jobWith("waits", ["sleep", "3600"], { completions: 2, parallelism: 2 }),
		);
		await runningPods("waits", 2);
		await patchSpec("waits", { suspend: true });
		await waitFor(async () => {
			await pass(1);
			const { status } = await read("waits");
			expect(conditions({ status })).toEqual(["Suspended=True JobSuspended: Job suspended"]);
			expect(status).toMatchObject({ ready: 0, terminating: 0 });
			expect(await podsOf("waits")).toEqual([]);
		});
		// They were not wanted any more, which is not the same as having failed.
		const { status } = await read("waits");
		expect([status?.active, status?.failed, status?.startTime]).toEqual([
			undefined,
			undefined,
			undefined,
		]);

		await patchSpec("waits", { suspend: false });
		await runningPods("waits", 2);
		await waitFor(async () => {
			const resumed = await read("waits");
			expect(conditions(resumed)).toEqual(["Suspended=False JobResumed: Job resumed"]);
			expect(resumed.status?.startTime).toBeDefined();
			const said = await messages(created);
			expect(said).toContain("Normal Suspended: Job suspended");
			expect(said).toContain("Normal Resumed: Job resumed");
		});
	});

	it("should number the pods of an Indexed Job", async () => {
		await create(
			jobWith("parts", ["sleep", "3600"], {
				completionMode: "Indexed",
				completions: 2,
				parallelism: 2,
			}),
		);
		const pods = await runningPods("parts", 2);
		pods.sort((a, b) => (a.metadata?.name ?? "").localeCompare(b.metadata?.name ?? ""));
		for (const [i, pod] of pods.entries()) {
			expect(pod.metadata?.generateName).toBe(`parts-${i}-`);
			expect(pod.metadata?.labels?.[INDEX]).toBe(String(i));
			expect(pod.metadata?.annotations?.[INDEX]).toBe(String(i));
			expect(pod.spec?.hostname).toBe(`parts-${i}`);
			const printed = await exec(pod, "work", ["printenv", "JOB_COMPLETION_INDEX"]);
			expect(printed.stdout).toBe(`${i}\n`);
		}
	});

	it("should keep which indexes are done", async () => {
		await create(
			jobWith("all-parts", ["true"], {
				completionMode: "Indexed",
				completions: 4,
				parallelism: 4,
			}),
		);
		const { status } = await finished("all-parts");
		expect(status).toMatchObject({ completedIndexes: "0-3", succeeded: 4 });
	});

	it("should start no more pods once one has succeeded, without completions", async () => {
		const created = await create(jobWith("queue", ["sleep", "1"], { parallelism: 2 }));
		expect(created.spec?.completions).toBeUndefined();
		const { status } = await finished("queue");
		expect(status?.succeeded).toBe(2);
		expect(conditions({ status })).toEqual(COMPLETE);
		expect(await podsOf("queue")).toHaveLength(2);
	});

	it("should count a pod that is deleted as failed, and replace it", async () => {
		const namespace = await getTestNamespace();
		await create(jobWith("deleted", ["sleep", "3600"]));
		const [first] = await runningPods("deleted", 1);
		await core.deleteNamespacedPod({ name: first?.metadata?.name ?? "", namespace });
		await waitFor(async () => {
			await pass(1);
			expect((await read("deleted")).status?.failed).toBe(1);
		});
		await waitFor(async () => {
			await pass(5);
			const running = (await podsOf("deleted")).filter((pod) => pod.status?.phase === "Running");
			expect(running).toHaveLength(1);
			expect(running[0]?.metadata?.name).not.toBe(first?.metadata?.name);
		});
	});

	it("should be deleted with its pods, ttlSecondsAfterFinished after its end", async () => {
		await create(jobWith("tidy", ["true"], { ttlSecondsAfterFinished: 3 }));
		await finished("tidy");
		await waitFor(async () => {
			await pass(1);
			const gone = await read("tidy").then(() => undefined, apiErrorCode);
			expect(gone).toBe(404);
			expect(await podsOf("tidy")).toEqual([]);
		});
	});

	it("should leave its pods behind when it is deleted, unless told otherwise", async () => {
		const namespace = await getTestNamespace();
		await create(jobWith("orphans", ["sleep", "3600"]));
		await create(jobWith("takes-all", ["sleep", "3600"]));
		await runningPods("orphans", 1);
		await runningPods("takes-all", 1);
		await batch.deleteNamespacedJob({ name: "orphans", namespace });
		await batch.deleteNamespacedJob({
			name: "takes-all",
			namespace,
			propagationPolicy: "Background",
		});
		await waitFor(async () => {
			await pass(1);
			expect(await podsOf("takes-all")).toEqual([]);
			const [left] = await podsOf("orphans");
			expect(left?.metadata?.ownerReferences ?? []).toEqual([]);
			expect(left?.metadata?.finalizers ?? []).toEqual([]);
			expect(left?.metadata?.deletionTimestamp).toBeUndefined();
		});
	});

	it("should reject specs that cannot work", async () => {
		const rejection = async (body: V1Job): Promise<string | undefined> =>
			await create(body).then(() => undefined, apiStatusMessage);
		const invalid = 'Job.batch "bad" is invalid: ';
		const bad = (spec: Partial<V1JobSpec>) => jobWith("bad", ["true"], spec);
		expect(await rejection(jobWith("bad", ["true"], {}, { restartPolicy: "Always" }))).toBe(
			`${invalid}spec.template.spec.restartPolicy: Required value: valid values: "OnFailure", "Never"`,
		);
		expect(await rejection(bad({ parallelism: -1 }))).toBe(
			`${invalid}spec.parallelism: Invalid value: -1: must be greater than or equal to 0`,
		);
		expect(await rejection(bad({ completionMode: "Indexed", parallelism: 2 }))).toBe(
			`${invalid}spec.completions: Required value: when completion mode is Indexed`,
		);
		expect(await rejection(bad({ completionMode: "Other" }))).toBe(
			`${invalid}spec.completionMode: Unsupported value: "Other": supported values: "NonIndexed", "Indexed"`,
		);

		await create(jobWith("fixed", ["sleep", "3600"]));
		const change = async (spec: Partial<V1JobSpec>) =>
			await patchSpec("fixed", spec).then(() => undefined, apiStatusMessage);
		expect(await change({ completions: 2 })).toBe(
			'Job.batch "fixed" is invalid: spec.completions: Invalid value: 2: field is immutable',
		);
		expect(await change({ completionMode: "Indexed" })).toBe(
			'Job.batch "fixed" is invalid: spec.completionMode: Invalid value: "Indexed": field is immutable',
		);
		expect(await change({ parallelism: 0 })).toBeUndefined();
	});
});
