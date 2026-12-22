import { afterEach, expect, it } from "vitest";
import { kubernetes } from "../../test/harnesses/kubernetes.js";
import { apiErrorCode } from "../../test/harnesses/helpers.js";
import type {
	V1Lease,
	V1NodeCondition,
	V1Node,
	V1Pod,
	V1PodSpec,
	V1Taint,
	V1Toleration,
} from "../index.js";

const NOT_READY = "node.kubernetes.io/not-ready";
const UNREACHABLE = "node.kubernetes.io/unreachable";
const OUT_OF_SERVICE = "node.kubernetes.io/out-of-service";

// The nodes made here have no kubelet: the test plays its part, or leaves it silent.
kubernetes.describe("Node lifecycle", ({ k8s, core, coordination, helpers }) => {
	const { getTestNamespace, waitFor } = helpers;
	const mergePatchOptions = k8s.setHeaderOptions("Content-Type", k8s.PatchStrategy.MergePatch);
	const nodes: string[] = [];

	afterEach(async () => {
		for (const name of nodes.splice(0)) {
			await core.deleteNode({ name }).catch(() => undefined);
		}
	});

	// Real time on a real cluster; the simulator's clock can be moved.
	const pass = async (seconds: number): Promise<void> => {
		await helpers.advanceTime?.(seconds * 1000);
	};

	const readyCondition = (status: "True" | "False"): V1NodeCondition => ({
		type: "Ready",
		status,
		reason: status === "True" ? "KubeletReady" : "KubeletNotReady",
		message: "reported by the test",
		lastHeartbeatTime: new Date(),
		lastTransitionTime: new Date(),
	});

	const reportReady = async (name: string, status: "True" | "False" = "True"): Promise<void> => {
		const { lastHeartbeatTime, lastTransitionTime, ...rest } = readyCondition(status);
		const conditions = [
			{
				...rest,
				lastHeartbeatTime: lastHeartbeatTime?.toISOString(),
				lastTransitionTime: lastTransitionTime?.toISOString(),
			},
		];
		await core.patchNodeStatus({ name, body: { status: { conditions } } }, mergePatchOptions);
	};

	const createNode = async (ready?: "True" | "False"): Promise<string> => {
		const name = `ghost-${await getTestNamespace()}-${nodes.length}`;
		nodes.push(name);
		const created = await core.createNode({
			// The taint keeps other tests' pods away.
			body: {
				metadata: { name },
				spec: { taints: [{ key: "ghost", effect: "NoSchedule" }] },
				status: ready ? { conditions: [readyCondition(ready)] } : undefined,
			},
		});
		expect(created.spec?.taints).toEqual([
			{ key: "ghost", effect: "NoSchedule" },
			{ key: NOT_READY, effect: "NoSchedule" },
		]);
		return name;
	};

	const createReadyNode = async (): Promise<string> => {
		const name = await createNode();
		await reportReady(name);
		await waitFor(async () => {
			expect((await taints(name)).map((t) => t.key)).toEqual(["ghost"]);
		});
		return name;
	};

	const taints = async (name: string): Promise<V1Taint[]> =>
		(await core.readNode({ name })).spec?.taints ?? [];

	const addTaint = async (name: string, taint: V1Taint): Promise<void> => {
		await core.patchNode(
			{ name, body: { spec: { taints: [...(await taints(name)), taint] } } },
			mergePatchOptions,
		);
	};

	const createPod = async (
		name: string,
		nodeName: string | undefined,
		spec: Partial<V1PodSpec> = {},
	): Promise<V1Pod> =>
		await core.createNamespacedPod({
			namespace: await getTestNamespace(),
			body: {
				metadata: { name },
				spec: {
					nodeName,
					terminationGracePeriodSeconds: 5,
					containers: [{ name: "app", image: "busybox:1.36" }],
					...spec,
				},
			},
		});

	const readPod = async (name: string): Promise<V1Pod> =>
		await core.readNamespacedPod({ name, namespace: await getTestNamespace() });

	const reportPodReady = async (name: string): Promise<void> => {
		const pod = await readPod(name);
		const lastTransitionTime = new Date();
		pod.status = {
			...pod.status,
			phase: "Running",
			conditions: [
				{ type: "Ready", status: "True", lastTransitionTime },
				{ type: "ContainersReady", status: "True", lastTransitionTime },
			],
		};
		await core.replaceNamespacedPodStatus({
			name,
			namespace: await getTestNamespace(),
			body: pod,
		});
	};

	const condition = (object: V1Node | V1Pod, type: string) =>
		object.status?.conditions?.find((c) => c.type === type);

	const podEvents = async (name: string): Promise<string[]> => {
		const events = await core.listNamespacedEvent({ namespace: await getTestNamespace() });
		return events.items
			.filter((e) => e.involvedObject.kind === "Pod" && e.involvedObject.name === name)
			.map((e) => `${e.type} ${e.reason} ${e.source?.component}: ${e.message}`);
	};

	const nodeEvents = async (name: string): Promise<string[]> => {
		const events = await core.listNamespacedEvent({ namespace: "default" });
		return events.items
			.filter((e) => e.involvedObject.kind === "Node" && e.involvedObject.name === name)
			.map((e) => `${e.type} ${e.reason} ${e.source?.component}: ${e.message}`);
	};

	const tolerate = (key: string, tolerationSeconds?: number): V1Toleration => ({
		key,
		operator: "Exists",
		effect: "NoExecute",
		...(tolerationSeconds === undefined ? {} : { tolerationSeconds }),
	});

	it("gives a pod five minutes on a node that fails", async () => {
		const pod = await createPod("plain", undefined);
		expect(pod.spec?.tolerations).toEqual([tolerate(NOT_READY, 300), tolerate(UNREACHABLE, 300)]);
	});

	it("leaves the tolerations a pod has of its own", async () => {
		const pod = await createPod("own", undefined, { tolerations: [tolerate(UNREACHABLE, 5)] });
		expect(pod.spec?.tolerations).toEqual([tolerate(UNREACHABLE, 5), tolerate(NOT_READY, 300)]);

		const all: V1Toleration = { operator: "Exists" };
		expect((await createPod("all", undefined, { tolerations: [all] })).spec?.tolerations).toEqual([
			all,
		]);
	});

	it("keeps pods off a new node until its kubelet says it is ready", async () => {
		const name = await createNode("False");
		await pass(5);
		await waitFor(async () => {
			expect(await nodeEvents(name)).toContain(
				`Normal RegisteredNode node-controller: Node ${name} event: Registered Node ${name} in Controller`,
			);
		});
		expect(await taints(name)).toContainEqual(
			expect.objectContaining({ key: NOT_READY, effect: "NoSchedule" }),
		);

		await reportReady(name);
		await waitFor(async () => {
			expect(await taints(name)).toEqual([{ key: "ghost", effect: "NoSchedule" }]);
		});
	});

	it("taints a node whose kubelet reports that it is not ready", async () => {
		const name = await createReadyNode();
		await reportReady(name, "False");
		await pass(5);
		await waitFor(async () => {
			const found = await taints(name);
			expect(found.map((t) => `${t.key}:${t.effect}`).sort()).toEqual([
				"ghost:NoSchedule",
				`${NOT_READY}:NoExecute`,
				`${NOT_READY}:NoSchedule`,
			]);
			expect(found.find((t) => t.effect === "NoExecute")?.timeAdded).toBeInstanceOf(Date);
		});
	});

	it("gives up on a silent node, and evicts its pods when their tolerations run out", async () => {
		const name = await createReadyNode();
		await createPod("five", name, { tolerations: [tolerate(UNREACHABLE, 5)] });
		await createPod("ever", name, { tolerations: [tolerate(UNREACHABLE)] });
		await reportPodReady("five");
		await reportPodReady("ever");

		await pass(56);
		await waitFor(async () => {
			const node = await core.readNode({ name });
			expect(condition(node, "Ready")).toMatchObject({
				status: "Unknown",
				reason: "NodeStatusUnknown",
				message: "Kubelet stopped posting node status.",
			});
			expect(
				node.status?.conditions
					?.filter((c) => c.type !== "Ready")
					.map((c) => `${c.type}=${c.status} ${c.reason}: ${c.message}`),
			).toEqual(
				["MemoryPressure", "DiskPressure", "PIDPressure"].map(
					(type) => `${type}=Unknown NodeStatusNeverUpdated: Kubelet never posted node status.`,
				),
			);
			expect(node.spec?.taints?.map((t) => `${t.key}:${t.effect}`)).toEqual([
				"ghost:NoSchedule",
				`${UNREACHABLE}:NoSchedule`,
				`${UNREACHABLE}:NoExecute`,
			]);
			const ever = await readPod("ever");
			expect(condition(ever, "Ready")?.status).toBe("False");
			expect(condition(ever, "ContainersReady")?.status).toBe("True");
			expect(await nodeEvents(name)).toContain(
				`Normal NodeNotReady node-controller: Node ${name} status is now: NodeNotReady`,
			);
			expect(await podEvents("ever")).toEqual([
				"Warning NodeNotReady node-controller: Node is not ready",
			]);
		});

		await pass(6);
		await waitFor(async () => {
			const five = await readPod("five");
			expect(five.metadata?.deletionTimestamp).toBeDefined();
			expect(five.metadata?.deletionGracePeriodSeconds).toBe(5);
			expect(condition(five, "DisruptionTarget")).toMatchObject({
				status: "True",
				reason: "DeletionByTaintManager",
				message: "Taint manager: deleting due to NoExecute taint",
			});
			expect(await podEvents("five")).toContain(
				`Normal TaintManagerEviction taint-eviction-controller: Marking for deletion Pod ${await getTestNamespace()}/five`,
			);
		});

		// No kubelet has said that it stopped, so it stays; and the other was never told to go.
		await pass(30);
		expect((await readPod("five")).metadata?.deletionTimestamp).toBeDefined();
		expect((await readPod("ever")).metadata?.deletionTimestamp).toBeUndefined();
	});

	it("calls off an eviction when the node comes back", async () => {
		const name = await createReadyNode();
		await createPod("waits", name, { tolerations: [tolerate(NOT_READY, 300)] });
		await reportReady(name, "False");
		await pass(5);
		await waitFor(async () => {
			expect((await taints(name)).some((t) => t.effect === "NoExecute")).toBe(true);
		});

		await reportReady(name);
		await pass(5);
		await waitFor(async () => {
			expect(await taints(name)).toEqual([{ key: "ghost", effect: "NoSchedule" }]);
			expect(await podEvents("waits")).toContain(
				`Normal TaintManagerEviction taint-eviction-controller: Cancelling deletion of Pod ${await getTestNamespace()}/waits`,
			);
		});
		expect((await readPod("waits")).metadata?.deletionTimestamp).toBeUndefined();
	});

	it("evicts pods that do not tolerate a NoExecute taint at once", async () => {
		const name = await createReadyNode();
		await createPod("plain", name);
		await createPod("tolerant", name, {
			tolerations: [{ key: "maintenance", operator: "Equal", value: "disk", effect: "NoExecute" }],
		});
		await addTaint(name, { key: "maintenance", value: "disk", effect: "NoExecute" });
		await waitFor(async () => {
			expect((await readPod("plain")).metadata?.deletionTimestamp).toBeDefined();
		});
		expect((await readPod("tolerant")).metadata?.deletionTimestamp).toBeUndefined();
	});

	it("removes the pods of a node that is out of service, once it is not ready", async () => {
		const name = await createReadyNode();
		await createPod("stuck", name);
		await addTaint(name, { key: OUT_OF_SERVICE, value: "nodeshutdown", effect: "NoExecute" });
		await waitFor(async () => {
			expect((await readPod("stuck")).metadata?.deletionTimestamp).toBeDefined();
		});
		await pass(25);
		expect((await readPod("stuck")).metadata?.name).toBe("stuck");

		await reportReady(name, "False");
		await pass(25);
		await waitFor(async () => {
			expect(await readPod("stuck").then(() => undefined, apiErrorCode)).toBe(404);
		});
	});

	it("taints a cordoned node", async () => {
		const name = await createReadyNode();
		const cordon = async (unschedulable: boolean) =>
			await core.patchNode({ name, body: { spec: { unschedulable } } }, mergePatchOptions);
		await cordon(true);
		await waitFor(async () => {
			expect((await taints(name)).map((t) => `${t.key}:${t.effect}`)).toEqual([
				"ghost:NoSchedule",
				"node.kubernetes.io/unschedulable:NoSchedule",
			]);
		});
		await cordon(false);
		await waitFor(async () => {
			expect((await taints(name)).map((t) => t.key)).toEqual(["ghost"]);
		});
	});

	it("removes the pods of a node that no longer exists", async () => {
		const name = await createReadyNode();
		await createPod("orphan", name);
		await core.deleteNode({ name });
		await pass(25);
		await pass(45);
		await waitFor(async () => {
			expect(await readPod("orphan").then(() => undefined, apiErrorCode)).toBe(404);
		});
	});

	it("has every kubelet report its node's conditions and renew its Lease", async () => {
		const real = (await core.listNode()).items.find((n) => !n.metadata?.name?.startsWith("ghost-"));
		const name = real?.metadata?.name ?? "";
		expect(real?.status?.conditions?.map((c) => `${c.type}=${c.status} ${c.reason}`)).toEqual([
			"MemoryPressure=False KubeletHasSufficientMemory",
			"DiskPressure=False KubeletHasNoDiskPressure",
			"PIDPressure=False KubeletHasSufficientPID",
			"Ready=True KubeletReady",
		]);

		const readLease = async () =>
			await coordination.readNamespacedLease({ name, namespace: "kube-node-lease" });
		// The real client leaves it a string.
		const renewedAt = (lease: V1Lease) => new Date(lease.spec?.renewTime ?? Number.NaN).getTime();
		const before = await readLease();
		expect(before.metadata?.ownerReferences).toEqual([
			{ apiVersion: "v1", kind: "Node", name, uid: real?.metadata?.uid },
		]);
		expect(before.spec?.holderIdentity).toBe(name);
		expect(before.spec?.leaseDurationSeconds).toBe(40);
		await pass(11);
		await waitFor(async () => {
			expect(renewedAt(await readLease())).toBeGreaterThan(renewedAt(before));
		});
	});
});
