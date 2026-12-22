import { expect, it } from "vitest";
import { kubernetes } from "../../test/harnesses/kubernetes.js";
import { apiErrorCode, apiStatusMessage } from "../../test/harnesses/helpers.js";
import type {
	V1DeleteOptions,
	V1Pod,
	V1PodDisruptionBudget,
	V1PodDisruptionBudgetSpec,
} from "../index.js";

const REFUSED = "Cannot evict pod as it would violate the pod's disruption budget.";

kubernetes.describe("PodDisruptionBudgets", ({ k8s, apps, batch, core, policy, helpers }) => {
	const { createPod, eventsFor, getTestNamespace, waitFor } = helpers;
	const mergePatchOptions = k8s.setHeaderOptions("Content-Type", k8s.PatchStrategy.MergePatch);
	const labels = { app: "web" };
	const selector = { matchLabels: labels };

	const podSpec = (command = ["sleep", "3600"]) => ({
		terminationGracePeriodSeconds: 1,
		containers: [{ name: "app", image: "busybox:1.36", command }],
	});

	const pods = async (): Promise<V1Pod[]> =>
		(
			await core.listNamespacedPod({
				namespace: await getTestNamespace(),
				labelSelector: "app=web",
			})
		).items;

	const isReady = (pod: V1Pod) =>
		!pod.metadata?.deletionTimestamp &&
		pod.status?.conditions?.some((c) => c.type === "Ready" && c.status === "True") === true;

	/** A Deployment with all of its pods Ready. */
	const deploy = async (replicas: number, command?: string[]): Promise<V1Pod[]> => {
		await apps.createNamespacedDeployment({
			namespace: await getTestNamespace(),
			body: {
				metadata: { name: "web" },
				spec: {
					replicas,
					selector,
					template: { metadata: { labels }, spec: podSpec(command) },
				},
			},
		});
		if (!command) {
			await waitFor(async () => {
				expect((await pods()).filter(isReady)).toHaveLength(replicas);
			});
		}
		return await pods();
	};

	const create = async (
		spec: V1PodDisruptionBudgetSpec,
		name = "web",
	): Promise<V1PodDisruptionBudget> =>
		await policy.createNamespacedPodDisruptionBudget({
			namespace: await getTestNamespace(),
			body: { metadata: { name }, spec },
		});

	const read = async (name = "web"): Promise<V1PodDisruptionBudget> =>
		await policy.readNamespacedPodDisruptionBudget({ name, namespace: await getTestNamespace() });

	const statusBecomes = async (
		expected: [allowed: number, current: number, desired: number, expectedPods: number],
		name = "web",
	): Promise<void> => {
		await waitFor(async () => {
			const { metadata, status } = await read(name);
			expect(status?.observedGeneration).toBe(metadata?.generation);
			expect([
				status?.disruptionsAllowed,
				status?.currentHealthy,
				status?.desiredHealthy,
				status?.expectedPods,
			]).toEqual(expected);
		});
	};

	const evict = async (pod: V1Pod | undefined, deleteOptions?: V1DeleteOptions): Promise<void> => {
		const name = pod?.metadata?.name ?? "";
		const namespace = await getTestNamespace();
		await core.createNamespacedPodEviction({
			name,
			namespace,
			body: { metadata: { name, namespace }, deleteOptions },
		});
	};

	const refusal = async (pod: V1Pod | undefined) =>
		await evict(pod).then(
			() => undefined,
			(error: unknown) => ({
				code: apiErrorCode(error),
				message: apiStatusMessage(error),
				cause: causeOf(error),
			}),
		);

	it("should say how many pods can be evicted", async () => {
		await deploy(3);
		const created = await create({ minAvailable: 2, selector });
		expect(created.metadata?.generation).toBe(1);
		await statusBecomes([1, 3, 2, 3]);
		const [condition] = (await read()).status?.conditions ?? [];
		expect(condition).toMatchObject({
			type: "DisruptionAllowed",
			status: "True",
			reason: "SufficientPods",
			message: "",
			observedGeneration: 1,
		});

		const change = async (spec: Record<string, unknown>) => {
			await policy.patchNamespacedPodDisruptionBudget(
				{ name: "web", namespace: await getTestNamespace(), body: { spec } },
				mergePatchOptions,
			);
		};
		await change({ minAvailable: "50%" });
		await statusBecomes([1, 3, 2, 3]);
		await change({ minAvailable: null, maxUnavailable: "50%" });
		await statusBecomes([2, 3, 1, 3]);
		await change({ maxUnavailable: 0 });
		await statusBecomes([0, 3, 3, 3]);
		expect((await read()).status?.conditions?.[0]).toMatchObject({
			status: "False",
			reason: "InsufficientPods",
		});
		// The number asked for counts, not the number there is.
		await change({ maxUnavailable: 1 });
		await apps.patchNamespacedDeployment(
			{ name: "web", namespace: await getTestNamespace(), body: { spec: { replicas: 5 } } },
			mergePatchOptions,
		);
		await statusBecomes([1, 5, 4, 5]);
	});

	it("should refuse an eviction that goes over the budget", async () => {
		const [pod] = await deploy(2);
		await create({ minAvailable: 2, selector });
		await statusBecomes([0, 2, 2, 2]);
		expect(await refusal(pod)).toEqual({
			code: 429,
			message: REFUSED,
			cause: {
				reason: "DisruptionBudget",
				message: "The disruption budget web needs 2 healthy pods and has 2 currently",
			},
		});
		expect((await pods()).filter(isReady)).toHaveLength(2);

		// Deleting is not evicting: nobody asks the budget.
		await core.deleteNamespacedPod({
			name: pod?.metadata?.name ?? "",
			namespace: await getTestNamespace(),
		});
		await waitFor(async () => {
			expect((await pods()).map((p) => p.metadata?.name)).not.toContain(pod?.metadata?.name);
		});
	});

	it("should let pods go one by one, as their replacements become Ready", async () => {
		const [first, second] = await deploy(2);
		await create({ minAvailable: 1, selector });
		await statusBecomes([1, 2, 1, 2]);

		await evict(first);
		// Counted down at once, before any controller has seen it.
		expect((await refusal(second))?.message).toBe(REFUSED);
		const leaving = (await pods()).find((p) => p.metadata?.name === first?.metadata?.name);
		expect(leaving?.metadata?.deletionTimestamp).toBeDefined();
		expect(leaving?.status?.conditions?.find((c) => c.type === "DisruptionTarget")).toMatchObject({
			status: "True",
			reason: "EvictionByEvictionAPI",
			message: "Eviction API: evicting",
		});

		await waitFor(async () => {
			expect(await refusal(second)).toBeUndefined();
		});
		await waitFor(async () => {
			const names = (await pods()).filter(isReady).map((p) => p.metadata?.name);
			expect(names).toHaveLength(2);
			expect(names).not.toContain(first?.metadata?.name);
			expect(names).not.toContain(second?.metadata?.name);
		});
	});

	it("should evict freely without a budget, and not at all with two", async () => {
		const [first, second] = await deploy(2);
		await evict(first, { gracePeriodSeconds: 0 });
		await waitFor(async () => {
			expect((await pods()).map((p) => p.metadata?.name)).not.toContain(first?.metadata?.name);
			expect((await pods()).filter(isReady)).toHaveLength(2);
		});

		await create({ minAvailable: 1, selector });
		await create({ maxUnavailable: 1, selector }, "other");
		await statusBecomes([1, 2, 1, 2]);
		await statusBecomes([1, 2, 1, 2], "other");
		expect(await refusal(second)).toMatchObject({
			code: 500,
			message:
				"This pod has more than one PodDisruptionBudget, which the eviction subresource does not support.",
		});
	});

	it("should only check when it is a dry run", async () => {
		const [pod] = await deploy(1);
		await create({ minAvailable: 0, selector });
		await statusBecomes([1, 1, 0, 1]);
		await evict(pod, { dryRun: ["All"] });
		expect((await read()).status?.disruptionsAllowed).toBe(1);
		const [after] = await pods();
		expect(after?.metadata?.uid).toBe(pod?.metadata?.uid);
		expect(after?.metadata?.deletionTimestamp).toBeUndefined();
	});

	it("should keep pods that are not Ready too, unless AlwaysAllow", async () => {
		await apps.createNamespacedDeployment({
			namespace: await getTestNamespace(),
			body: {
				metadata: { name: "web" },
				spec: {
					replicas: 1,
					selector,
					template: {
						metadata: { labels },
						spec: {
							terminationGracePeriodSeconds: 1,
							containers: [
								{
									name: "app",
									image: "busybox:1.36",
									command: ["sleep", "3600"],
									readinessProbe: { exec: { command: ["false"] }, periodSeconds: 1 },
								},
							],
						},
					},
				},
			},
		});
		await waitFor(async () => {
			expect((await pods()).map((p) => p.status?.phase)).toEqual(["Running"]);
		});
		const [pod] = await pods();
		await create({ minAvailable: 1, selector });
		await statusBecomes([0, 0, 1, 1]);
		expect((await refusal(pod))?.message).toBe(REFUSED);

		await policy.patchNamespacedPodDisruptionBudget(
			{
				name: "web",
				namespace: await getTestNamespace(),
				body: { spec: { unhealthyPodEvictionPolicy: "AlwaysAllow" } },
			},
			mergePatchOptions,
		);
		expect(await refusal(pod)).toBeUndefined();
	});

	it("should warn about pods without a controller", async () => {
		const pod = await createPod({ metadata: { name: "bare", labels }, spec: podSpec() });
		await waitFor(async () => {
			expect((await pods()).filter(isReady)).toHaveLength(1);
		});
		const budget = await create({ maxUnavailable: 1, selector });
		await statusBecomes([0, 1, 0, 0]);
		await waitFor(async () => {
			expect((await eventsFor(budget)).map((e) => `${e.type} ${e.reason}: ${e.message}`)).toContain(
				'Warning UnmanagedPods: Pods selected by this PodDisruptionBudget (selector: &LabelSelector{MatchLabels:map[string]string{app: web,},MatchExpressions:[]LabelSelectorRequirement{},}) were found to be unmanaged. As a result, the status of the PDB cannot be calculated correctly, which may result in undefined behavior. To account for these pods please set ".spec.minAvailable" field of the PDB to an integer value.',
			);
		});
		expect((await refusal(pod))?.code).toBe(429);
	});

	it("should allow nothing for pods whose controller has no scale", async () => {
		await batch.createNamespacedJob({
			namespace: await getTestNamespace(),
			body: {
				metadata: { name: "work" },
				spec: {
					template: { metadata: { labels }, spec: { ...podSpec(), restartPolicy: "Never" } },
				},
			},
		});
		await waitFor(async () => {
			expect((await pods()).filter(isReady)).toHaveLength(1);
		});
		await create({ maxUnavailable: 1, selector });
		await waitFor(async () => {
			const { status } = await read();
			expect(status?.disruptionsAllowed).toBe(0);
			expect(status?.conditions?.[0]).toMatchObject({
				type: "DisruptionAllowed",
				status: "False",
				reason: "SyncFailed",
				message: "jobs.batch does not implement the scale subresource",
			});
		});
	});

	it("should reject budgets that make no sense", async () => {
		const rejection = async (spec: V1PodDisruptionBudgetSpec) =>
			await create({ selector, ...spec }, "bad").then(() => undefined, apiStatusMessage);
		const invalid = 'PodDisruptionBudget.policy "bad" is invalid: ';
		expect(await rejection({ minAvailable: -1 })).toBe(
			`${invalid}spec.minAvailable: Invalid value: -1: must be greater than or equal to 0`,
		);
		expect(await rejection({ maxUnavailable: "150%" })).toBe(
			`${invalid}spec.maxUnavailable: Invalid value: "150%": must not be greater than 100%`,
		);
		expect(await rejection({ maxUnavailable: "abc" })).toBe(
			`${invalid}spec.maxUnavailable: Invalid value: "abc": a valid percent string must be a numeric string followed by an ending '%' (e.g. '1%',  or '93%', regex used for validation is '[0-9]+%')`,
		);
		expect(await rejection({ minAvailable: 1, unhealthyPodEvictionPolicy: "Other" })).toBe(
			`${invalid}spec.unhealthyPodEvictionPolicy: Unsupported value: "Other": supported values: "AlwaysAllow", "IfHealthyBudget"`,
		);
		const both = await create({ selector, minAvailable: 1, maxUnavailable: 1 }, "bad").then(
			() => undefined,
			apiErrorCode,
		);
		expect(both).toBe(422);
	});

	it("should reject an eviction of another pod, or of none", async () => {
		const namespace = await getTestNamespace();
		expect(await refusal({ metadata: { name: "nobody" } })).toMatchObject({
			code: 404,
			message: 'pods "nobody" not found',
		});
		const mismatch = await core
			.createNamespacedPodEviction({
				name: "one",
				namespace,
				body: { metadata: { name: "two", namespace } },
			})
			.then(() => undefined, apiStatusMessage);
		expect(mismatch).toBe("name in URL does not match name in Eviction object");
	});
});

/** The first of the causes in a Status, which is where the budget is named. */
function causeOf(error: unknown): unknown {
	if (!(error instanceof Error) || !("body" in error)) {
		return undefined;
	}
	const body: unknown = typeof error.body === "string" ? JSON.parse(error.body) : error.body;
	const details = isRecord(body) ? body.details : undefined;
	const causes = isRecord(details) ? details.causes : undefined;
	return Array.isArray(causes) ? causes[0] : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}
