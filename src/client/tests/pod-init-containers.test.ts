import { expect, it } from "vitest";
import { kubernetes } from "../../test/harnesses/kubernetes.js";
import { apiErrorCode, apiStatusMessage } from "../../test/harnesses/helpers.js";
import type { V1Container, V1ContainerStatus, V1Pod, V1PodSpec } from "../index.js";

kubernetes.describe("Pod init containers", ({ core, helpers }) => {
	const { createPod, eventsFor, getTestNamespace, readPod, waitFor } = helpers;

	const container = (name: string, command: string[], rest: Partial<V1Container> = {}) => ({
		name,
		image: "busybox:1.36",
		command,
		...rest,
	});
	const app = container("app", ["sleep", "3600"]);
	const podWith = (name: string, spec: Partial<V1PodSpec>): V1Pod => ({
		metadata: { name },
		spec: { terminationGracePeriodSeconds: 1, containers: [app], ...spec },
	});
	const stateOf = (status: V1ContainerStatus | undefined): string =>
		status?.state?.running
			? "running"
			: (status?.state?.terminated?.reason ?? status?.state?.waiting?.reason ?? "none");
	const initStates = (pod: V1Pod) => (pod.status?.initContainerStatuses ?? []).map(stateOf);
	const condition = (pod: V1Pod, type: string) => {
		const found = pod.status?.conditions?.find((c) => c.type === type);
		return { status: found?.status, reason: found?.reason, message: found?.message };
	};
	/** The kubelet's events in the order they happened, as "reason container". */
	const story = async (pod: V1Pod): Promise<string[]> =>
		(await eventsFor(pod))
			.filter((e) => ["Started", "Killing"].includes(e.reason ?? ""))
			.sort(
				(a, b) =>
					(a.metadata.creationTimestamp?.getTime() ?? 0) -
						(b.metadata.creationTimestamp?.getTime() ?? 0) ||
					Number(a.metadata.resourceVersion) - Number(b.metadata.resourceVersion),
			)
			.map((e) => `${e.reason} ${e.involvedObject.fieldPath}`);

	it("should run init containers one at a time, before the containers", async () => {
		const pod = await createPod(
			podWith("in-order", {
				initContainers: [container("one", ["sleep", "3"]), container("after", ["sleep", "3"])],
			}),
		);
		await waitFor(async () => {
			const now = await readPod(pod);
			expect(initStates(now)).toEqual(["running", "PodInitializing"]);
			expect(stateOf(now.status?.containerStatuses?.[0])).toBe("PodInitializing");
			expect(now.status?.phase).toBe("Pending");
			expect(condition(now, "Initialized")).toEqual({
				status: "False",
				reason: "ContainersNotInitialized",
				message: "containers with incomplete status: [one after]",
			});
		});
		await waitFor(async () => {
			const now = await readPod(pod);
			expect(initStates(now)).toEqual(["Completed", "running"]);
			expect(condition(now, "Initialized").message).toBe(
				"containers with incomplete status: [after]",
			);
		});
		await waitFor(async () => {
			const now = await readPod(pod);
			expect(now.status?.phase).toBe("Running");
			expect(initStates(now)).toEqual(["Completed", "Completed"]);
			expect(now.status?.initContainerStatuses?.map((s) => s.ready)).toEqual([true, true]);
			expect(now.status?.initContainerStatuses?.map((s) => s.started)).toEqual([false, false]);
			expect(condition(now, "Initialized").status).toBe("True");
			expect(condition(now, "Ready").status).toBe("True");
		});
		expect(await story(pod)).toEqual([
			"Started spec.initContainers{one}",
			"Started spec.initContainers{after}",
			"Started spec.containers{app}",
		]);
	});

	it("should share the pod's volumes and network with the containers", async () => {
		const mounts = { volumeMounts: [{ name: "work", mountPath: "/work" }] };
		const pod = await createPod(
			podWith("prepares", {
				volumes: [{ name: "work", emptyDir: {} }],
				initContainers: [container("setup", ["sh", "-c", "echo ready > /work/file"], mounts)],
				containers: [{ ...app, ...mounts }],
			}),
		);
		await waitFor(async () => {
			expect((await readPod(pod)).status?.phase).toBe("Running");
		});
		const result = await helpers.exec(pod, "app", ["cat", "/work/file"]);
		expect(result.stdout).toBe("ready\n");
	});

	it("should retry a failed init container and never start the rest", async () => {
		const pod = await createPod(
			podWith("retries", {
				initContainers: [container("one", ["false"]), container("two", ["true"])],
			}),
		);
		await waitFor(async () => {
			const now = await readPod(pod);
			const [one, two] = now.status?.initContainerStatuses ?? [];
			expect(now.status?.phase).toBe("Pending");
			expect(one?.restartCount).toBeGreaterThan(0);
			// Error until the kubelet has looked again: how soon that is, is not the point here
			expect(["Error", "CrashLoopBackOff"]).toContain(stateOf(one));
			expect(one?.lastState?.terminated).toMatchObject({ exitCode: 1, reason: "Error" });
			expect(stateOf(two)).toBe("PodInitializing");
			expect(stateOf(now.status?.containerStatuses?.[0])).toBe("PodInitializing");
		});
		expect((await eventsFor(pod)).find((e) => e.reason === "BackOff")).toMatchObject({
			involvedObject: { fieldPath: "spec.initContainers{one}" },
		});
	});

	it("should fail the pod when an init container fails and may not restart", async () => {
		const pod = await createPod(
			podWith("gives-up", {
				restartPolicy: "Never",
				initContainers: [container("one", ["false"])],
			}),
		);
		await waitFor(async () => {
			const now = await readPod(pod);
			expect(now.status?.phase).toBe("Failed");
			expect(initStates(now)).toEqual(["Error"]);
			expect(stateOf(now.status?.containerStatuses?.[0])).toBe("PodInitializing");
			expect(condition(now, "Initialized").reason).toBe("ContainersNotInitialized");
			expect(condition(now, "Ready").reason).toBe("PodFailed");
		});
	});

	// stops at once when told to, with exit code 0
	const pause = (name: string): V1Container => ({
		name,
		image: "registry.k8s.io/pause:3.10",
		restartPolicy: "Always",
	});

	it("should keep a sidecar running beside the containers", async () => {
		const pod = await createPod(
			podWith("sidecar", {
				initContainers: [
					container("proxy", ["sleep", "3600"], {
						restartPolicy: "Always",
						startupProbe: {
							exec: { command: ["true"] },
							initialDelaySeconds: 3,
							periodSeconds: 1,
						},
					}),
					container("setup", ["true"]),
				],
			}),
		);
		// it runs, but until its startup probe passes nothing after it starts
		await waitFor(async () => {
			const now = await readPod(pod);
			expect(initStates(now)).toEqual(["running", "PodInitializing"]);
			expect(now.status?.initContainerStatuses?.[0]?.started).toBe(false);
		});
		await helpers.advanceTime?.(3000);
		await waitFor(async () => {
			const now = await readPod(pod);
			expect(now.status?.phase).toBe("Running");
			expect(initStates(now)).toEqual(["running", "Completed"]);
			expect(now.status?.initContainerStatuses?.[0]).toMatchObject({
				started: true,
				ready: true,
				restartCount: 0,
			});
			expect(condition(now, "Ready").status).toBe("True");
		});
	});

	it("should restart a sidecar that exits, and leave the containers alone", async () => {
		const pod = await createPod(
			podWith("sidecar-exits", {
				initContainers: [container("proxy", ["sleep", "1"], { restartPolicy: "Always" })],
			}),
		);
		await waitFor(async () => {
			const now = await readPod(pod);
			expect(now.status?.initContainerStatuses?.[0]?.restartCount).toBeGreaterThan(0);
			expect(now.status?.containerStatuses?.[0]).toMatchObject({ restartCount: 0, ready: true });
		});
	});

	it("should stop sidecars once the containers are done", async () => {
		const pod = await createPod(
			podWith("runs-once", {
				restartPolicy: "Never",
				terminationGracePeriodSeconds: 5,
				initContainers: [pause("first"), pause("second")],
				containers: [container("app", ["sleep", "1"])],
			}),
		);
		await waitFor(async () => {
			expect(stateOf((await readPod(pod)).status?.containerStatuses?.[0])).toBe("Completed");
		});
		await waitFor(async () => {
			const now = await readPod(pod);
			expect(initStates(now)).toEqual(["Completed", "Completed"]);
			const ended = now.status?.initContainerStatuses?.map(
				(s) => s.state?.terminated?.finishedAt?.getTime() ?? 0,
			);
			// in reverse: the last to start is the first to stop
			expect(ended?.[0]).toBeGreaterThanOrEqual(ended?.[1] ?? Infinity);
		});
		await waitFor(async () => {
			expect((await readPod(pod)).status?.phase).toBe("Succeeded");
		});
		const killed = (await story(pod)).filter((line) => line.startsWith("Killing"));
		expect(killed.sort()).toEqual([
			"Killing spec.initContainers{first}",
			"Killing spec.initContainers{second}",
		]);
	});

	it("should stop sidecars after the containers when the pod is deleted", async () => {
		const pod = await createPod(
			podWith("deleted", {
				terminationGracePeriodSeconds: 5,
				initContainers: [pause("proxy")],
				containers: [{ ...app, lifecycle: { preStop: { sleep: { seconds: 3 } } } }],
			}),
		);
		await waitFor(async () => {
			expect(condition(await readPod(pod), "Ready").status).toBe("True");
		});
		await core.deleteNamespacedPod({
			name: "deleted",
			namespace: pod.metadata?.namespace ?? "",
		});
		// proxy stops as soon as it is told to, so while app runs it has not been told
		const asked = Date.now();
		while (Date.now() - asked < 2000) {
			const now = await readPod(pod);
			expect(stateOf(now.status?.containerStatuses?.[0])).toBe("running");
			expect(initStates(now)).toEqual(["running"]);
			await new Promise((resolve) => setTimeout(resolve, 200));
		}
	});

	it("should reject init containers that make no sense", async () => {
		const probe = { exec: { command: ["true"] } };
		const at = "spec.initContainers[0]";
		const forbidden = "Forbidden: may not be set for init containers without restartPolicy=Always";
		const cases: Array<[V1Container, string]> = [
			[container("app", ["true"]), `${at}.name: Duplicate value: "app"`],
			[container("i", ["true"], { readinessProbe: probe }), `${at}.readinessProbe: ${forbidden}`],
			[
				container("i", ["true"], {
					livenessProbe: probe,
					lifecycle: { preStop: { sleep: { seconds: 1 } } },
				}),
				`[${at}.lifecycle: ${forbidden}, ${at}.livenessProbe: ${forbidden}]`,
			],
			[
				container("i", ["true"], { restartPolicy: "Sometimes" }),
				`${at}.restartPolicy: Unsupported value: "Sometimes": supported values: "Always", "Never", "OnFailure"`,
			],
		];
		const namespace = await getTestNamespace();
		for (const [initContainer, message] of cases) {
			const error = await core
				.createNamespacedPod({
					namespace,
					body: podWith("invalid", { initContainers: [initContainer] }),
				})
				.catch((e: unknown) => e);
			expect(apiStatusMessage(error)).toBe(`Pod "invalid" is invalid: ${message}`);
			expect(apiErrorCode(error)).toBe(422);
		}
	});
});
