import { expect, it } from "vitest";
import { kubernetes } from "../../test/harnesses/kubernetes.js";
import { withoutOtherTestsNodes, apiErrorCode } from "../../test/harnesses/helpers.js";
import { waitFor } from "../../test/wait.js";
import type { V1Pod, V1Volume } from "../index.js";

kubernetes.describe("Pod volumes", ({ core, helpers }) => {
	const { createPod, eventsFor, exec, getTestNamespace, readPod, waitForPodReady } = helpers;

	const createPodWith = async (name: string, volume: Omit<V1Volume, "name">): Promise<V1Pod> =>
		await createPod({
			metadata: { name },
			spec: {
				terminationGracePeriodSeconds: 0,
				volumes: [{ name: "v", ...volume }],
				containers: [
					{
						name: "app",
						image: "busybox:1.36",
						command: ["sleep", "3600"],
						volumeMounts: [{ name: "v", mountPath: "/v" }],
					},
				],
			},
		});
	// What comes after the reasons is about preemption, which the simulator does not
	// have ("not found" is all 1.36 says of it here). Node counts differ too.
	const schedulingFailures = async (pod: V1Pod): Promise<string[]> =>
		(await eventsFor(pod))
			.filter((e) => e.reason === "FailedScheduling")
			.map((e) =>
				withoutOtherTestsNodes(e.message ?? "")
					.replace(/\. (not found|preemption: .*|no new claims to deallocate, .*)$/, ".")
					.replace(/^0\/\d+ /, "0/N ")
					.replace(/: \d+ node/, ": N node"),
			);
	const mountFailures = async (pod: V1Pod): Promise<string[]> =>
		(await eventsFor(pod)).filter((e) => e.reason === "FailedMount").map((e) => e.message ?? "");

	it("should delete a pod that was never scheduled at once", async () => {
		await createPod({
			metadata: { name: "nowhere" },
			spec: {
				nodeSelector: { "no-such-label": "x" },
				terminationGracePeriodSeconds: 30,
				containers: [{ name: "app", image: "busybox:1.36", command: ["sleep", "3600"] }],
			},
		});
		const namespace = await getTestNamespace();
		await core.deleteNamespacedPod({ name: "nowhere", namespace });
		const error = await core
			.readNamespacedPod({ name: "nowhere", namespace })
			.catch((e: unknown) => e);
		expect(apiErrorCode(error)).toBe(404);
	});

	it("should say when no node matches the selector", async () => {
		const pod = await createPod({
			metadata: { name: "selector" },
			spec: {
				nodeSelector: { "no-such-label": "x" },
				containers: [{ name: "app", image: "busybox:1.36", command: ["sleep", "3600"] }],
			},
		});
		await waitFor(async () => {
			expect(await schedulingFailures(pod)).toContain(
				"0/N nodes are available: N node(s) didn't match Pod's node affinity/selector.",
			);
		});
	});

	it("should not schedule a pod whose claim does not exist", async () => {
		const pod = await createPodWith("no-claim", { persistentVolumeClaim: { claimName: "nope" } });
		await waitFor(async () => {
			expect(await schedulingFailures(pod)).toContain(
				'0/N nodes are available: persistentvolumeclaim "nope" not found.',
			);
		});
	});

	it("should not schedule a pod whose claim is unbound", async () => {
		await core.createNamespacedPersistentVolumeClaim({
			namespace: await getTestNamespace(),
			body: {
				metadata: { name: "unbound" },
				spec: {
					storageClassName: "",
					accessModes: ["ReadWriteOnce"],
					resources: { requests: { storage: "1Gi" } },
				},
			},
		});
		const pod = await createPodWith("unbound", { persistentVolumeClaim: { claimName: "unbound" } });
		await waitFor(async () => {
			expect(await schedulingFailures(pod)).toContain(
				"0/N nodes are available: pod has unbound immediate PersistentVolumeClaims.",
			);
		});
	});

	it("should not schedule a pod away from its volume's node", async () => {
		const namespace = await getTestNamespace();
		const name = `elsewhere-${namespace}`;
		await core.createPersistentVolume({
			body: {
				metadata: { name },
				spec: {
					storageClassName: name,
					capacity: { storage: "1Gi" },
					accessModes: ["ReadWriteOnce"],
					persistentVolumeReclaimPolicy: "Retain",
					local: { path: "/tmp" },
					nodeAffinity: {
						required: {
							nodeSelectorTerms: [
								{
									matchExpressions: [
										{ key: "kubernetes.io/hostname", operator: "In", values: ["not-a-node"] },
									],
								},
							],
						},
					},
				},
			},
		});
		try {
			await core.createNamespacedPersistentVolumeClaim({
				namespace,
				body: {
					metadata: { name: "elsewhere" },
					spec: {
						storageClassName: name,
						volumeName: name,
						accessModes: ["ReadWriteOnce"],
						resources: { requests: { storage: "1Gi" } },
					},
				},
			});
			await waitFor(async () => {
				const claim = await core.readNamespacedPersistentVolumeClaim({
					name: "elsewhere",
					namespace,
				});
				expect(claim.status?.phase).toBe("Bound");
			});
			const pod = await createPodWith("elsewhere", {
				persistentVolumeClaim: { claimName: "elsewhere" },
			});
			await waitFor(async () => {
				expect(await schedulingFailures(pod)).toContain(
					"0/N nodes are available: N node(s) didn't match PersistentVolume's node affinity.",
				);
			});
		} finally {
			await core.deletePersistentVolume({ name });
		}
	});

	it("should say so when a pod put on a node by hand has an unbound claim", async () => {
		const namespace = await getTestNamespace();
		await core.createNamespacedPersistentVolumeClaim({
			namespace,
			body: {
				metadata: { name: "by-hand" },
				spec: {
					storageClassName: "",
					accessModes: ["ReadWriteOnce"],
					resources: { requests: { storage: "1Gi" } },
				},
			},
		});
		const node = (await core.listNode()).items.find((n) =>
			n.status?.conditions?.some((c) => c.type === "Ready" && c.status === "True"),
		);
		const pod = await createPod({
			metadata: { name: "by-hand" },
			spec: {
				nodeName: node?.metadata?.name,
				automountServiceAccountToken: false,
				terminationGracePeriodSeconds: 0,
				volumes: [{ name: "v", persistentVolumeClaim: { claimName: "by-hand" } }],
				containers: [
					{
						name: "app",
						image: "busybox:1.36",
						command: ["sleep", "3600"],
						volumeMounts: [{ name: "v", mountPath: "/v" }],
					},
				],
			},
		});
		await waitFor(async () => {
			expect(await mountFailures(pod)).toContain(
				`Unable to attach or mount volumes: unmounted volumes=[v], unattached volumes=[], failed to process volumes=[v]: error processing PVC ${namespace}/by-hand: PVC is not bound`,
			);
		});
	});

	it("should say which ConfigMap, Secret or key a mount is missing", async () => {
		const namespace = await getTestNamespace();
		await core.createNamespacedConfigMap({
			namespace,
			body: { metadata: { name: "cfg" }, data: { a: "1" } },
		});
		await core.createNamespacedSecret({
			namespace,
			body: { metadata: { name: "sec" }, stringData: { a: "1" } },
		});
		const noConfigMap = await createPodWith("no-cm", { configMap: { name: "nope" } });
		const noSecret = await createPodWith("no-sec", { secret: { secretName: "nope" } });
		const noKey = await createPodWith("no-key", {
			configMap: { name: "cfg", items: [{ key: "b", path: "b" }] },
		});
		const noSecretKey = await createPodWith("no-sec-key", {
			secret: { secretName: "sec", items: [{ key: "b", path: "b" }] },
		});
		await waitFor(async () => {
			expect(await mountFailures(noConfigMap)).toContain(
				'MountVolume.SetUp failed for volume "v" : configmap "nope" not found',
			);
			expect(await mountFailures(noSecret)).toContain(
				'MountVolume.SetUp failed for volume "v" : secret "nope" not found',
			);
			expect(await mountFailures(noKey)).toContain(
				'MountVolume.SetUp failed for volume "v" : configmap references non-existent config key: b',
			);
			expect(await mountFailures(noSecretKey)).toContain(
				'MountVolume.SetUp failed for volume "v" : references non-existent secret key: b',
			);
		});
		// The kubelet can record the event before it posts the pod's status.
		await waitFor(async () => {
			const pod = await readPod(noConfigMap);
			expect(pod.status?.phase).toBe("Pending");
			expect(pod.status?.containerStatuses?.[0]?.state?.waiting?.reason).toBe("ContainerCreating");
		});
	});

	it("should say which ConfigMap an env var is missing", async () => {
		const pod = await createPod({
			metadata: { name: "env" },
			spec: {
				terminationGracePeriodSeconds: 0,
				containers: [
					{
						name: "app",
						image: "busybox:1.36",
						command: ["sleep", "3600"],
						env: [{ name: "A", valueFrom: { configMapKeyRef: { name: "nope", key: "a" } } }],
					},
				],
			},
		});
		await waitFor(async () => {
			const waiting = (await readPod(pod)).status?.containerStatuses?.[0]?.state?.waiting;
			expect(waiting).toEqual({
				reason: "CreateContainerConfigError",
				message: 'configmap "nope" not found',
			});
		});
	});

	it("should mount ConfigMaps and Secrets as read-only files", async () => {
		const namespace = await getTestNamespace();
		await core.createNamespacedConfigMap({
			namespace,
			body: { metadata: { name: "files" }, data: { "app.conf": "color=blue\n" } },
		});
		const secret = await core.createNamespacedSecret({
			namespace,
			body: { metadata: { name: "files" }, stringData: { password: "hunter2" } },
		});
		expect(secret.type).toBe("Opaque");
		expect(secret.data).toEqual({ password: "aHVudGVyMg==" });
		expect(secret.stringData).toBeUndefined();
		const withConfig = await waitForPodReady(
			await createPodWith("with-cm", { configMap: { name: "files" } }),
		);
		const withSecret = await waitForPodReady(
			await createPodWith("with-sec", { secret: { secretName: "files" } }),
		);
		expect((await exec(withConfig, "app", ["cat", "/v/app.conf"])).stdout).toBe("color=blue\n");
		expect((await exec(withSecret, "app", ["cat", "/v/password"])).stdout).toBe("hunter2");
		const write = await exec(withConfig, "app", ["sh", "-c", "echo x > /v/new"]);
		expect(write.stderr).toContain("Read-only file system");
	});
});
