import { afterEach, expect, it } from "vitest";
import { kubernetes } from "../../test/harnesses/kubernetes.js";
import { apiStatusMessage, isMadeByATest } from "../../test/harnesses/helpers.js";
import type { V1DaemonSet, V1DaemonSetSpec, V1Pod, V1PodSpec, V1Taint } from "../index.js";

const REVISION = "controller-revision-hash";

// The nodes made here have no kubelet: a pod given to one stays Pending. Each test
// selects its own by label, so that it knows how many nodes there are.
kubernetes.describe("DaemonSets", ({ k8s, apps, core, helpers }) => {
	const { eventsFor, getTestNamespace, waitFor } = helpers;
	const mergePatchOptions = k8s.setHeaderOptions("Content-Type", k8s.PatchStrategy.MergePatch);
	const nodes: string[] = [];

	afterEach(async () => {
		for (const name of nodes.splice(0)) {
			await core.deleteNode({ name }).catch(() => undefined);
		}
	});

	const createNode = async (labels: Record<string, string>): Promise<string> => {
		const name = `ghost-${await getTestNamespace()}-${nodes.length}`;
		nodes.push(name);
		await core.createNode({
			body: {
				metadata: { name, labels },
				spec: { taints: [{ key: "ghost", effect: "NoSchedule" }] },
				status: { allocatable: { cpu: "4", memory: "8Gi", pods: "110" } },
			},
		});
		return name;
	};

	const setTaints = async (name: string, taints: V1Taint[]): Promise<void> => {
		await core.patchNode({ name, body: { spec: { taints } } }, mergePatchOptions);
	};

	// Tolerates the ghosts' own taints, and nothing else.
	const onGhosts = async (): Promise<Partial<V1PodSpec>> => ({
		nodeSelector: { fleet: await getTestNamespace() },
		tolerations: [
			{ key: "ghost", operator: "Exists" },
			{ key: "node.kubernetes.io/not-ready", operator: "Exists" },
		],
	});

	const daemonSet = (
		name: string,
		podSpec: Partial<V1PodSpec> = {},
		spec: Partial<V1DaemonSetSpec> = {},
	): V1DaemonSet => ({
		metadata: { name },
		spec: {
			selector: { matchLabels: { app: name } },
			template: {
				metadata: { labels: { app: name } },
				spec: {
					terminationGracePeriodSeconds: 1,
					containers: [{ name: "agent", image: "busybox:1.36", command: ["sleep", "3600"] }],
					...podSpec,
				},
			},
			...spec,
		},
	});

	const create = async (body: V1DaemonSet): Promise<V1DaemonSet> =>
		await apps.createNamespacedDaemonSet({ namespace: await getTestNamespace(), body });

	const read = async (name: string): Promise<V1DaemonSet> =>
		await apps.readNamespacedDaemonSet({ name, namespace: await getTestNamespace() });

	const podsOf = async (name: string): Promise<V1Pod[]> =>
		(
			await core.listNamespacedPod({
				namespace: await getTestNamespace(),
				labelSelector: `app=${name}`,
			})
		).items;

	const setEnv = async (name: string, value: string): Promise<void> => {
		await waitFor(async () => {
			const latest = await read(name);
			const container = latest.spec?.template.spec?.containers[0];
			if (container) {
				container.env = [{ name: "VERSION", value }];
			}
			await apps.replaceNamespacedDaemonSet({
				name,
				namespace: await getTestNamespace(),
				body: latest,
			});
		});
	};

	const messages = async (object: V1DaemonSet): Promise<string[]> =>
		(await eventsFor(object)).map((e) => `${e.reason}: ${e.message}`);

	const rejection = async (body: V1DaemonSet): Promise<string | undefined> => {
		try {
			await create(body);
		} catch (error) {
			return apiStatusMessage(error);
		}
		return undefined;
	};

	it("should run a pod on every node", async () => {
		const real = (await core.listNode()).items
			.filter((node) => !isMadeByATest(node))
			.map((node) => node.metadata?.name ?? "")
			.sort();
		// Its own affinity says which nodes: here all but those of other tests.
		const matchExpressions = [{ key: "kubernetes.io/hostname", operator: "In", values: real }];
		const created = await create(
			daemonSet("agent", {
				affinity: {
					nodeAffinity: {
						requiredDuringSchedulingIgnoredDuringExecution: {
							nodeSelectorTerms: [{ matchExpressions }],
						},
					},
				},
			}),
		);
		expect(created.spec?.updateStrategy).toEqual({
			type: "RollingUpdate",
			rollingUpdate: { maxSurge: 0, maxUnavailable: 1 },
		});
		expect(created.spec?.revisionHistoryLimit).toBe(10);
		expect(created.metadata?.annotations).toEqual({
			"deprecated.daemonset.template.generation": "1",
		});

		await waitFor(async () => {
			const { status } = await read("agent");
			expect(status).toEqual({
				currentNumberScheduled: real.length,
				desiredNumberScheduled: real.length,
				numberAvailable: real.length,
				numberMisscheduled: 0,
				numberReady: real.length,
				observedGeneration: 1,
				updatedNumberScheduled: real.length,
			});
		});
		const pods = await podsOf("agent");
		expect(pods.map((pod) => pod.spec?.nodeName).sort()).toEqual(real);

		const pod = pods[0];
		const nodeName = pod?.spec?.nodeName ?? "";
		const hash = pod?.metadata?.labels?.[REVISION];
		expect(pod?.metadata).toMatchObject({
			generateName: "agent-",
			labels: { app: "agent", [REVISION]: hash, "pod-template-generation": "1" },
			ownerReferences: [
				{
					apiVersion: "apps/v1",
					blockOwnerDeletion: true,
					controller: true,
					kind: "DaemonSet",
					name: "agent",
					uid: created.metadata?.uid,
				},
			],
		});
		// It is the scheduler that places it, but there is only one node it can choose.
		expect(pod?.spec?.affinity).toEqual({
			nodeAffinity: {
				requiredDuringSchedulingIgnoredDuringExecution: {
					nodeSelectorTerms: [
						{ matchFields: [{ key: "metadata.name", operator: "In", values: [nodeName] }] },
					],
				},
			},
		});
		expect(pod?.spec?.tolerations).toEqual([
			{ key: "node.kubernetes.io/not-ready", operator: "Exists", effect: "NoExecute" },
			{ key: "node.kubernetes.io/unreachable", operator: "Exists", effect: "NoExecute" },
			{ key: "node.kubernetes.io/disk-pressure", operator: "Exists", effect: "NoSchedule" },
			{ key: "node.kubernetes.io/memory-pressure", operator: "Exists", effect: "NoSchedule" },
			{ key: "node.kubernetes.io/pid-pressure", operator: "Exists", effect: "NoSchedule" },
			{ key: "node.kubernetes.io/unschedulable", operator: "Exists", effect: "NoSchedule" },
		]);
		const revision = await apps.readNamespacedControllerRevision({
			name: `agent-${hash}`,
			namespace: await getTestNamespace(),
		});
		expect(revision.revision).toBe(1);
		expect(revision.metadata?.labels).toEqual({ app: "agent", [REVISION]: hash });
	});

	it("should give a new node its pod, and lose it with the node", async () => {
		const fleet = await getTestNamespace();
		await create(daemonSet("agent", await onGhosts()));
		await waitFor(async () => {
			expect((await read("agent")).status).toEqual({
				currentNumberScheduled: 0,
				desiredNumberScheduled: 0,
				numberMisscheduled: 0,
				numberReady: 0,
				observedGeneration: 1,
			});
		});

		const first = await createNode({ fleet });
		const second = await createNode({ fleet });
		await waitFor(async () => {
			expect((await podsOf("agent")).map((pod) => pod.spec?.nodeName).sort()).toEqual([
				first,
				second,
			]);
			expect((await read("agent")).status).toEqual({
				currentNumberScheduled: 2,
				desiredNumberScheduled: 2,
				numberMisscheduled: 0,
				numberReady: 0,
				numberUnavailable: 2,
				observedGeneration: 1,
				updatedNumberScheduled: 2,
			});
		});

		await core.deleteNode({ name: second });
		await waitFor(async () => {
			await pass(20);
			expect((await podsOf("agent")).map((pod) => pod.spec?.nodeName)).toEqual([first]);
			expect((await read("agent")).status?.desiredNumberScheduled).toBe(1);
		});
	});

	it("should put a pod on a cordoned node", async () => {
		const fleet = await getTestNamespace();
		const node = await createNode({ fleet });
		await core.patchNode(
			{ name: node, body: { spec: { unschedulable: true } } },
			mergePatchOptions,
		);
		await create(daemonSet("agent", await onGhosts()));
		await waitFor(async () => {
			expect((await podsOf("agent")).map((pod) => pod.spec?.nodeName)).toEqual([node]);
		});
	});

	it("should leave out nodes with a taint its pods do not tolerate", async () => {
		const fleet = await getTestNamespace();
		const node = await createNode({ fleet });
		const own: V1Taint = { key: "ghost", effect: "NoSchedule" };
		await setTaints(node, [own, { key: "mine", effect: "NoSchedule" }]);
		const created = await create(daemonSet("agent", await onGhosts()));
		await waitFor(async () => {
			expect((await read("agent")).status).toMatchObject({
				desiredNumberScheduled: 0,
				observedGeneration: 1,
			});
		});
		expect(await podsOf("agent")).toEqual([]);

		await setTaints(node, [own]);
		await waitFor(async () => {
			expect((await podsOf("agent")).map((pod) => pod.spec?.nodeName)).toEqual([node]);
		});

		// NoSchedule does not concern a pod that is there already ...
		await setTaints(node, [own, { key: "mine", effect: "NoSchedule" }]);
		// (Kubernetes does not look again for this alone, so its status would be out of date.)
		await apps.patchNamespacedDaemonSet(
			{ name: "agent", namespace: fleet, body: { metadata: { labels: { look: "again" } } } },
			mergePatchOptions,
		);
		await waitFor(async () => {
			expect((await read("agent")).status).toMatchObject({
				desiredNumberScheduled: 0,
				numberMisscheduled: 1,
			});
		});
		expect((await podsOf("agent"))[0]?.metadata?.deletionTimestamp).toBeUndefined();
		// ... but NoExecute does.
		await setTaints(node, [own, { key: "mine", effect: "NoExecute" }]);
		await waitFor(async () => {
			expect((await read("agent")).status).toEqual({
				currentNumberScheduled: 0,
				desiredNumberScheduled: 0,
				numberMisscheduled: 1,
				numberReady: 0,
				observedGeneration: 1,
			});
			expect((await podsOf("agent"))[0]?.metadata?.deletionTimestamp).toBeDefined();
			expect(await messages(created)).toHaveLength(2);
		});
	});

	it("should replace a pod that is deleted, and one that failed", async () => {
		const namespace = await getTestNamespace();
		const node = await realNode();
		const created = await create(daemonSet("agent", { nodeSelector: hostname(node) }));
		const first = await readyPod("agent");
		await core.deleteNamespacedPod({ name: first, namespace });
		const second = await readyPod("agent", first);
		await core.patchNamespacedPodStatus(
			{ name: second, namespace, body: { status: { phase: "Failed", reason: "Evicted" } } },
			mergePatchOptions,
		);
		const third = await readyPod("agent", second);
		await waitFor(async () => {
			expect((await messages(created)).sort()).toEqual(
				[
					`FailedDaemonPod: Found failed daemon pod ${namespace}/${second} on node ${node}, will try to kill it`,
					`SuccessfulCreate: Created pod: ${first}`,
					`SuccessfulCreate: Created pod: ${second}`,
					`SuccessfulCreate: Created pod: ${third}`,
					`SuccessfulDelete: Deleted pod: ${second}`,
				].sort(),
			);
		});
	});

	it("should replace its pods when the template changes", async () => {
		const namespace = await getTestNamespace();
		await create(daemonSet("agent", { nodeSelector: hostname(await realNode()) }));
		const first = await readyPod("agent");
		const firstHash = await revisionOf(first);
		await setEnv("agent", "2");
		const second = await readyPod("agent", first);
		const secondHash = await revisionOf(second);
		expect(secondHash).not.toBe(firstHash);
		expect((await core.readNamespacedPod({ name: second, namespace })).metadata?.labels).toEqual({
			app: "agent",
			[REVISION]: secondHash,
			"pod-template-generation": "2",
		});

		// Going back is a new revision number for the old revision, not a third one.
		await waitFor(async () => {
			const latest = await read("agent");
			delete latest.spec?.template.spec?.containers[0]?.env;
			await apps.replaceNamespacedDaemonSet({ name: "agent", namespace, body: latest });
		});
		const third = await readyPod("agent", second);
		expect(await revisionOf(third)).toBe(firstHash);
		await waitFor(async () => {
			const { items } = await apps.listNamespacedControllerRevision({ namespace });
			expect(items.map((r) => [r.metadata?.name, r.revision]).sort()).toEqual(
				[
					[`agent-${firstHash}`, 3],
					[`agent-${secondHash}`, 2],
				].sort(),
			);
		});
	});

	it("should start the new pod first with maxSurge", async () => {
		const created = await create(
			daemonSet(
				"agent",
				{ nodeSelector: hostname(await realNode()) },
				{ updateStrategy: { rollingUpdate: { maxSurge: 1, maxUnavailable: 0 } } },
			),
		);
		const first = await readyPod("agent");
		await setEnv("agent", "2");
		// Both are there at once: the old one is asked to stop when the new one is ready.
		const second = await readyPod("agent", first);
		const deletedAt = await deletionOf(first);
		expect(deletedAt).toBeGreaterThanOrEqual((await readySince(second)) - 1000);
		await waitFor(async () => {
			expect((await podsOf("agent")).map((pod) => pod.metadata?.name)).toEqual([second]);
			expect((await messages(created)).sort()).toEqual(
				[
					`SuccessfulCreate: Created pod: ${first}`,
					`SuccessfulCreate: Created pod: ${second}`,
					`SuccessfulDelete: Deleted pod: ${first}`,
				].sort(),
			);
		});
	});

	it("should leave old pods alone with OnDelete", async () => {
		const namespace = await getTestNamespace();
		await create(
			daemonSet(
				"agent",
				{ nodeSelector: hostname(await realNode()) },
				{ updateStrategy: { type: "OnDelete" } },
			),
		);
		const first = await readyPod("agent");
		await setEnv("agent", "2");
		await waitFor(async () => {
			const { status } = await read("agent");
			expect(status).toMatchObject({ observedGeneration: 2, numberReady: 1 });
			expect(status?.updatedNumberScheduled).toBeUndefined();
		});
		expect((await podsOf("agent")).map((pod) => pod.metadata?.name)).toEqual([first]);
		await core.deleteNamespacedPod({ name: first, namespace });
		await readyPod("agent", first);
		await waitFor(async () => {
			expect((await read("agent")).status?.updatedNumberScheduled).toBe(1);
		});
	});

	it("should say why a pod does not fit on its node", async () => {
		const fleet = await getTestNamespace();
		await createNode({ fleet });
		await create(
			daemonSet("agent", {
				...(await onGhosts()),
				containers: [
					{ name: "agent", image: "busybox:1.36", resources: { requests: { cpu: "1000" } } },
				],
			}),
		);
		await waitFor(async () => {
			const pod = (await podsOf("agent"))[0];
			expect(pod?.spec?.nodeName).toBeUndefined();
			const events = await eventsFor({ ...pod, kind: "Pod" });
			// How many other nodes there are is up to the other tests.
			const said = events.map((e) => e.message ?? "").join("\n");
			expect(said).toContain("nodes are available: 1 Insufficient cpu, ");
			expect(said).toContain(" node(s) didn't satisfy plugin(s) [NodeAffinity]");
		});
	});

	it("should delete its pods with it", async () => {
		const namespace = await getTestNamespace();
		await create(daemonSet("agent"));
		await readyPod("agent");
		await apps.deleteNamespacedDaemonSet({ name: "agent", namespace });
		await waitFor(async () => {
			expect(await podsOf("agent")).toEqual([]);
			const { items } = await apps.listNamespacedControllerRevision({ namespace });
			expect(items).toEqual([]);
		});
	});

	it("should reject specs that cannot work", async () => {
		const invalid = 'DaemonSet.apps "agent" is invalid: ';
		const mislabelled = daemonSet("agent", {}, { selector: { matchLabels: { app: "other" } } });
		expect(await rejection(mislabelled)).toBe(
			`${invalid}spec.template.metadata.labels: Invalid value: {"app":"agent"}: \`selector\` does not match template \`labels\``,
		);
		expect(await rejection(daemonSet("agent", { restartPolicy: "Never" }))).toBe(
			`${invalid}spec.template.spec.restartPolicy: Unsupported value: "Never": supported values: "Always"`,
		);
		const update = (maxUnavailable: number, maxSurge: number) =>
			daemonSet("agent", {}, { updateStrategy: { rollingUpdate: { maxUnavailable, maxSurge } } });
		expect(await rejection(update(0, 0))).toBe(
			`${invalid}spec.updateStrategy.rollingUpdate.maxUnavailable: Required value: cannot be 0 when maxSurge is 0`,
		);
		expect(await rejection(update(1, 1))).toBe(
			`${invalid}spec.updateStrategy.rollingUpdate.maxSurge: Invalid value: 1: may not be set when maxUnavailable is non-zero`,
		);
		expect(await rejection(daemonSet("agent", {}, { minReadySeconds: -1 }))).toBe(
			`${invalid}spec.minReadySeconds: Invalid value: -1: must be greater than or equal to 0`,
		);

		const created = await create(daemonSet("agent", await onGhosts()));
		if (created.spec) {
			created.spec.selector = { matchLabels: { app: "other" } };
			created.spec.template.metadata = { labels: { app: "other" } };
		}
		delete created.metadata?.resourceVersion;
		const change = apps.replaceNamespacedDaemonSet({
			name: "agent",
			namespace: await getTestNamespace(),
			body: created,
		});
		expect(await change.then(() => undefined, apiStatusMessage)).toBe(
			`${invalid}spec.selector: Invalid value: {"matchLabels":{"app":"other"}}: field is immutable`,
		);
	});

	const pass = async (seconds: number): Promise<void> => {
		await helpers.advanceTime?.(seconds * 1000);
	};

	const realNode = async (): Promise<string> => {
		const node = (await core.listNode()).items.find((candidate) => !isMadeByATest(candidate));
		return node?.metadata?.name ?? "";
	};

	const hostname = (node: string) => ({ "kubernetes.io/hostname": node });

	/** The name of the one ready pod, when it is not the old one. */
	const readyPod = async (name: string, old?: string): Promise<string> => {
		let found = "";
		await waitFor(async () => {
			const ready = (await podsOf(name)).filter(
				(pod) =>
					pod.metadata?.name !== old &&
					!pod.metadata?.deletionTimestamp &&
					pod.status?.phase === "Running" &&
					pod.status.conditions?.some((c) => c.type === "Ready" && c.status === "True"),
			);
			expect(ready).not.toEqual([]);
			found = ready[0]?.metadata?.name ?? "";
		});
		return found;
	};

	/** When the pod was asked to stop, or never if it has not been. */
	const deletionOf = async (name: string): Promise<number> => {
		const pod = (await podsOf("agent")).find((candidate) => candidate.metadata?.name === name);
		const graceMs = (pod?.metadata?.deletionGracePeriodSeconds ?? 0) * 1000;
		return (pod?.metadata?.deletionTimestamp?.getTime() ?? Infinity) - graceMs;
	};

	const readySince = async (name: string): Promise<number> => {
		const pod = (await podsOf("agent")).find((candidate) => candidate.metadata?.name === name);
		const ready = pod?.status?.conditions?.find((c) => c.type === "Ready");
		return ready?.lastTransitionTime?.getTime() ?? 0;
	};

	const revisionOf = async (pod: string): Promise<string> => {
		const { metadata } = await core.readNamespacedPod({
			name: pod,
			namespace: await getTestNamespace(),
		});
		return metadata?.labels?.[REVISION] ?? "";
	};
});
