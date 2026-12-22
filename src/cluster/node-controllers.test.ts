import { expect, it, vi } from "vitest";
import { both } from "../test/describe.js";
import { Cluster } from "./index.js";

// What a real cluster cannot be asked to do in a test: lose its machines.
both.describe("Node controllers", { timeout: 20_000 }, () => {
	const newCluster = async (seed: number, nodeEvictionRate: number): Promise<Cluster> => {
		const cluster = new Cluster({
			seed,
			defaultTolerationSeconds: 1,
			kubeletConfiguration: { nodeLeaseDurationSeconds: 1 },
			nodeControllerConfiguration: {
				nodeMonitorPeriodMs: 100,
				nodeMonitorGracePeriodMs: 1_000,
				nodeEvictionRate,
			},
		});
		await cluster.init();
		return cluster;
	};
	// Not node-1: the control plane runs there.
	const cutPower = async (cluster: Cluster, ...names: string[]) => {
		await Promise.all(cluster.servers.filter((s) => names.includes(s.name)).map((s) => s.close()));
	};
	const runOn = async (cluster: Cluster, name: string, nodeName: string) => {
		await cluster.api.corev1.createNamespacedPod({
			namespace: "default",
			body: {
				metadata: { name },
				spec: {
					nodeName,
					containers: [{ name: "app", image: "busybox:latest", command: ["sleep", "3600"] }],
				},
			},
		});
		await vi.waitFor(async () => {
			expect(await podReady(cluster, name)).toBe("True");
		}, 5_000);
	};
	const readPod = async (cluster: Cluster, name: string) =>
		await cluster.api.corev1.readNamespacedPod({ name, namespace: "default" });
	const podReady = async (cluster: Cluster, name: string) =>
		(await readPod(cluster, name)).status?.conditions?.find((c) => c.type === "Ready")?.status;
	const isEvicted = async (cluster: Cluster, name: string) =>
		(await readPod(cluster, name)).metadata?.deletionTimestamp !== undefined;
	const ready = async (cluster: Cluster, name: string) =>
		(await cluster.api.corev1.readNode({ name })).status?.conditions?.find(
			(c) => c.type === "Ready",
		)?.status;
	const taints = async (cluster: Cluster, name: string) =>
		((await cluster.api.corev1.readNode({ name })).spec?.taints ?? []).map(
			(t) => `${t.key}:${t.effect}`,
		);

	it("evicts the pods of one failed node at a time", async () => {
		const cluster = await newCluster(201, 0.5);
		try {
			await runOn(cluster, "two", "node-2");
			await runOn(cluster, "three", "node-3");
			await cutPower(cluster, "node-2", "node-3");
			const evictedAt: number[] = [];
			await vi.waitFor(
				async () => {
					const both = await Promise.all(["two", "three"].map((n) => isEvicted(cluster, n)));
					const count = both.filter(Boolean).length;
					if (count > evictedAt.length) {
						evictedAt.push(cluster.clock.nowMs());
					}
					expect(evictedAt.length).toBe(2);
				},
				{ timeout: 10_000, interval: 20 },
			);
			expect(evictedAt[1] - evictedAt[0]).toBeGreaterThan(1_500);
		} finally {
			await cluster.close();
		}
	});

	it("evicts nothing when no node reports, and starts afresh when one does", async () => {
		const cluster = await newCluster(202, 100);
		try {
			await runOn(cluster, "two", "node-2");
			// The control plane goes on without a Node of its own.
			await cluster.api.corev1.deleteNode({ name: "node-1" });
			await cutPower(cluster, "node-2", "node-3");
			await vi.waitFor(async () => {
				expect(await ready(cluster, "node-2")).toBe("Unknown");
				expect(await ready(cluster, "node-3")).toBe("Unknown");
				expect(await podReady(cluster, "two")).toBe("False");
			}, 5_000);
			await cluster.clock.wait(2_000);
			expect(await taints(cluster, "node-2")).toEqual([
				"node.kubernetes.io/unreachable:NoSchedule",
			]);
			expect(await isEvicted(cluster, "two")).toBe(false);

			await cluster.api.corev1.createNode({
				body: { metadata: { name: "node-4" }, status: { conditions: [] } },
			});
			const report = async () => {
				const node = await cluster.api.corev1.readNode({ name: "node-4" });
				const lastHeartbeatTime = cluster.clock.now();
				node.status = { conditions: [{ type: "Ready", status: "True", lastHeartbeatTime }] };
				await cluster.api.corev1.replaceNodeStatus({ name: "node-4", body: node });
			};
			await vi.waitFor(async () => {
				await report();
				expect(await isEvicted(cluster, "two")).toBe(true);
			}, 6_000);
		} finally {
			await cluster.close();
		}
	});

	it("does not blame the nodes when its own clock has jumped", async () => {
		const cluster = await newCluster(203, 100);
		try {
			cluster.clock.step(60_000);
			await cluster.clock.wait(500);
			const events = await cluster.api.corev1.listNamespacedEvent({ namespace: "default" });
			expect(
				events.items.filter(
					(e) => e.reason === "NodeNotReady" && e.source?.component === "node-controller",
				),
			).toEqual([]);
			expect(await taints(cluster, "node-2")).toEqual([]);
		} finally {
			await cluster.close();
		}
	});
});
