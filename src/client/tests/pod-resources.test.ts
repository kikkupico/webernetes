import { expect, it } from "vitest";
import { kubernetes } from "../../test/harnesses/kubernetes.js";
import {
	withoutOtherTestsNodes,
	isMadeByATest,
	apiErrorCode,
	apiStatusMessage,
} from "../../test/harnesses/helpers.js";
import { waitFor } from "../../test/wait.js";
import type { V1Pod, V1ResourceRequirements } from "../index.js";

kubernetes.describe("Pod resources", ({ core, helpers }) => {
	const { createPod, eventsFor, getTestNamespace } = helpers;

	const podWith = (
		name: string,
		resources: V1ResourceRequirements,
		spec: Partial<V1Pod["spec"]> = {},
	): V1Pod => ({
		metadata: { name },
		spec: {
			terminationGracePeriodSeconds: 0,
			...spec,
			containers: [{ name: "app", image: "registry.k8s.io/pause:3.10", resources }],
		},
	});
	const createError = async (pod: V1Pod): Promise<unknown> => {
		const namespace = await getTestNamespace();
		return await core.createNamespacedPod({ namespace, body: pod }).then(
			() => undefined,
			(e: unknown) => e,
		);
	};
	const failures = async (pod: V1Pod): Promise<string[]> =>
		(await eventsFor(pod))
			.filter((e) => e.reason === "FailedScheduling")
			.map((e) => withoutOtherTestsNodes(e.message ?? ""));
	const firstNode = async () => {
		const node = (await core.listNode()).items[0];
		if (!node?.metadata?.name) {
			throw new Error("Expected a node");
		}
		return { name: node.metadata.name, allocatable: node.status?.allocatable ?? {}, node };
	};

	it("should report what each node has and what pods may ask for", async () => {
		const { node } = await firstNode();
		for (const name of ["cpu", "memory", "ephemeral-storage", "pods"]) {
			expect(node.status?.capacity?.[name]).toMatch(/^[1-9]/);
			expect(node.status?.allocatable?.[name]).toMatch(/^[1-9]/);
		}
	});

	it("should store quantities in their canonical form", async () => {
		const cases: Array<[V1ResourceRequirements, V1ResourceRequirements]> = [
			[
				{
					requests: { cpu: "1500m", memory: "1024Mi", "ephemeral-storage": "1.5Gi" },
					limits: { cpu: "2000m", memory: "2000000000" },
				},
				{
					requests: { cpu: "1500m", memory: "1Gi", "ephemeral-storage": "1536Mi" },
					limits: { cpu: "2", memory: "2G" },
				},
			],
			[
				{ requests: { cpu: "0.1", memory: "1e3" }, limits: { cpu: "1.5", memory: "1000Ki" } },
				{ requests: { cpu: "100m", memory: "1e3" }, limits: { cpu: "1500m", memory: "1000Ki" } },
			],
			[{ requests: { cpu: "0.0001", memory: "512" } }, { requests: { cpu: "1m", memory: "512" } }],
			[{ requests: { cpu: "1000", memory: "0.5Ki" } }, { requests: { cpu: "1k", memory: "512" } }],
		];
		for (const [i, [given, stored]] of cases.entries()) {
			const pod = await createPod(podWith(`canonical-${i}`, given));
			expect(pod.spec?.containers[0]?.resources).toEqual(stored);
		}
	});

	it("should default requests to the limits", async () => {
		const pod = await createPod(
			podWith("defaulted", {
				limits: { cpu: "20m", memory: "20Mi" },
				requests: { memory: "10Mi" },
			}),
		);
		expect(pod.spec?.containers[0]?.resources).toEqual({
			limits: { cpu: "20m", memory: "20Mi" },
			requests: { cpu: "20m", memory: "10Mi" },
		});

		const podLevel = await createPod(
			podWith(
				"defaulted-pod-level",
				{ requests: { cpu: "10m" } },
				{ resources: { limits: { cpu: "30m", memory: "30Mi" } } },
			),
		);
		expect(podLevel.spec?.resources).toEqual({
			limits: { cpu: "30m", memory: "30Mi" },
			requests: { cpu: "10m", memory: "30Mi" },
		});
	});

	it("should reject resources that make no sense", async () => {
		const at = "spec.containers[0].resources";
		const cases: Array<[V1ResourceRequirements, string]> = [
			[
				{ requests: { cpu: "2" }, limits: { cpu: "1" } },
				`${at}.requests: Invalid value: "2": must be less than or equal to cpu limit of 1`,
			],
			[
				{ requests: { cpu: "-1" } },
				`${at}.requests[cpu]: Invalid value: "-1": must be greater than or equal to 0`,
			],
			[
				{ limits: { cpu: "-1" } },
				`[${at}.limits[cpu]: Invalid value: "-1": must be greater than or equal to 0, ${at}.requests[cpu]: Invalid value: "-1": must be greater than or equal to 0]`,
			],
			[
				{ requests: { foo: "1" } },
				`[${at}.requests[foo]: Invalid value: "foo": must be a standard resource type or fully qualified, ${at}.requests[foo]: Invalid value: "foo": must be a standard resource for containers]`,
			],
			[
				{ requests: { pods: "1" } },
				`${at}.requests[pods]: Invalid value: "pods": must be a standard resource for containers`,
			],
			[
				{ requests: { "nvidia.com/gpu": "1" } },
				`${at}.limits: Required value: Limit must be set for non overcommitable resources`,
			],
			[
				{ requests: { "nvidia.com/gpu": "1" }, limits: { "nvidia.com/gpu": "2" } },
				`${at}.requests: Invalid value: "1": must be equal to nvidia.com/gpu limit of 2`,
			],
			[
				{ limits: { "nvidia.com/gpu": "500m" } },
				`[${at}.limits[nvidia.com/gpu]: Invalid value: "500m": must be an integer, ${at}.requests[nvidia.com/gpu]: Invalid value: "500m": must be an integer]`,
			],
		];
		for (const [resources, message] of cases) {
			const error = await createError(podWith("invalid", resources));
			expect(apiStatusMessage(error)).toBe(`Pod "invalid" is invalid: ${message}`);
			expect(apiErrorCode(error)).toBe(422);
		}
	});

	it("should reject what is not a quantity", async () => {
		for (const cpu of ["abc", "", "1x", "1KiB"]) {
			const error = await createError(podWith("not-a-quantity", { requests: { cpu } }));
			expect(apiStatusMessage(error)).toBe(
				`Pod in version "v1" cannot be handled as a Pod: quantities must match the regular expression '^([+-]?[0-9.]+)([eEinumkKMGTP]*[-+]?[0-9]*)$'`,
			);
			expect(apiErrorCode(error)).toBe(400);
		}
	});

	it("should say which resources every node is short of", async () => {
		const cases: Array<[string, V1ResourceRequirements, string[]]> = [
			["cpu", { requests: { cpu: "1000" } }, ["Insufficient cpu"]],
			["limit", { limits: { cpu: "1000" } }, ["Insufficient cpu"]],
			[
				"both",
				{ requests: { cpu: "1000", memory: "9000Gi" } },
				["Insufficient cpu", "Insufficient memory"],
			],
			["gpu", { limits: { "nvidia.com/gpu": "1" } }, ["Insufficient nvidia.com/gpu"]],
			["disk", { requests: { "ephemeral-storage": "9000Ti" } }, ["Insufficient ephemeral-storage"]],
		];
		const total = (await core.listNode()).items.filter((node) => !isMadeByATest(node)).length;
		await getTestNamespace();
		await Promise.all(
			cases.map(async ([name, resources, reasons]) => {
				const pod = await createPod(podWith(`too-big-${name}`, resources));
				await waitFor(async () => {
					// what follows is about preemption, which the simulator does not have
					expect((await failures(pod)).map((m) => m.split(/\. |\.$/)[0])).toContain(
						`0/${total} nodes are available: ${reasons.map((r) => `${total} ${r}`).join(", ")}`,
					);
				});
			}),
		);
	});

	it("should count what pods request, and look again when one goes", async () => {
		const { name: nodeName, allocatable } = await firstNode();
		const cpu = `${Math.ceil(Number(allocatable["cpu"]) * 600)}m`;
		const spec = { nodeSelector: { "kubernetes.io/hostname": nodeName } };
		const first = await createPod(podWith("first", { requests: { cpu } }, spec));
		await waitFor(async () => {
			const read = await core.readNamespacedPod({
				name: "first",
				namespace: first.metadata?.namespace ?? "",
			});
			expect(read.status?.phase).toBe("Running");
		});
		const second = await createPod(podWith("second", { requests: { cpu } }, spec));
		await waitFor(async () => {
			expect((await failures(second)).join()).toContain("1 Insufficient cpu");
		});
		const namespace = second.metadata?.namespace ?? "";
		await core.deleteNamespacedPod({ name: "first", namespace });
		await waitFor(async () => {
			const read = await core.readNamespacedPod({ name: "second", namespace });
			expect(read.spec?.nodeName).toBe(nodeName);
			expect(read.status?.phase).toBe("Running");
		});
	});

	it("should have the kubelet refuse a pod that does not fit", async () => {
		const { name: nodeName, allocatable } = await firstNode();
		const pod = await createPod(podWith("forced", { requests: { cpu: "1000" } }, { nodeName }));
		const message = new RegExp(
			`^Node didn't have enough resource: cpu, requested: 1000000, used: \\d+, capacity: ${Number(allocatable["cpu"]) * 1000}$`,
		);
		await waitFor(async () => {
			const read = await core.readNamespacedPod({
				name: "forced",
				namespace: pod.metadata?.namespace ?? "",
			});
			expect(read.status?.phase).toBe("Failed");
			expect(read.status?.reason).toBe("OutOfcpu");
			expect(read.status?.message?.replace(/^Pod was rejected: /, "")).toMatch(message);
			const events = await eventsFor(pod);
			expect(events.find((e) => e.reason === "OutOfcpu")?.message).toMatch(message);
		});
	});
});
