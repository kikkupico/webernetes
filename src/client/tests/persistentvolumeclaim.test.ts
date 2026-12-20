import { expect, it } from "vitest";
import { kubernetes } from "../../test/harnesses/kubernetes.js";
import { apiErrorCode, apiStatusMessage } from "../../test/harnesses/helpers.js";
import { waitFor } from "../../test/wait.js";
import type { V1PersistentVolumeClaim } from "../index.js";

kubernetes.describe("PersistentVolumeClaims", ({ core, storage, helpers }) => {
	const { createPod, eventsFor, exec, getTestNamespace, waitForPodReady } = helpers;

	const createClaim = async (
		name: string,
		storageClassName: string | undefined,
		request = "1Gi",
	): Promise<V1PersistentVolumeClaim> =>
		await core.createNamespacedPersistentVolumeClaim({
			namespace: await getTestNamespace(),
			body: {
				metadata: { name },
				spec: {
					storageClassName,
					accessModes: ["ReadWriteOnce"],
					resources: { requests: { storage: request } },
				},
			},
		});
	const readClaim = async (name: string): Promise<V1PersistentVolumeClaim> =>
		await core.readNamespacedPersistentVolumeClaim({ name, namespace: await getTestNamespace() });
	const eventMessages = async (claim: V1PersistentVolumeClaim): Promise<string[]> =>
		(await eventsFor(claim)).map((e) => `${e.type} ${e.reason}: ${e.message}`);

	it("should report a missing claim", async () => {
		const error = await readClaim("missing").catch((e: unknown) => e);
		expect(apiErrorCode(error)).toBe(404);
		expect(apiStatusMessage(error)).toBe('persistentvolumeclaims "missing" not found');
	});

	it("should default a claim and protect it from deletion", async () => {
		const claim = await createClaim("defaults", "");
		expect(claim.spec?.volumeMode).toBe("Filesystem");
		expect(claim.status?.phase).toBe("Pending");
		expect(claim.metadata?.finalizers).toEqual(["kubernetes.io/pvc-protection"]);
	});

	it("should reject a claim without access modes", async () => {
		const error = await core
			.createNamespacedPersistentVolumeClaim({
				namespace: await getTestNamespace(),
				body: {
					metadata: { name: "no-modes" },
					spec: { resources: { requests: { storage: "1Gi" } } },
				},
			})
			.catch((e: unknown) => e);
		expect(apiErrorCode(error)).toBe(422);
		expect(apiStatusMessage(error)).toBe(
			'PersistentVolumeClaim "no-modes" is invalid: spec.accessModes: Required value: at least 1 access mode is required',
		);
	});

	it("should bind the smallest volume that fits, without an event, and release it after", async () => {
		const suffix = await getTestNamespace();
		const className = `static-${suffix}`;
		const volumes = [
			[`big-${suffix}`, "10Gi"],
			[`fits-${suffix}`, "2Gi"],
			[`small-${suffix}`, "500Mi"],
		] as const;
		try {
			for (const [name, size] of volumes) {
				await core.createPersistentVolume({
					body: {
						metadata: { name },
						spec: {
							storageClassName: className,
							capacity: { storage: size },
							accessModes: ["ReadWriteOnce"],
							persistentVolumeReclaimPolicy: "Retain",
							hostPath: { path: `/tmp/${name}` },
						},
					},
				});
			}
			await waitFor(async () => {
				for (const [name] of volumes) {
					const volume = await core.readPersistentVolume({ name });
					expect(volume.status?.phase).toBe("Available");
				}
			});
			await createClaim("static", className);
			await waitFor(async () => {
				const claim = await readClaim("static");
				expect(claim.status?.phase).toBe("Bound");
				expect(claim.spec?.volumeName).toBe(`fits-${suffix}`);
				expect(claim.status?.capacity).toEqual({ storage: "2Gi" });
			});
			expect(await eventMessages(await readClaim("static"))).toEqual([]);

			await core.deleteNamespacedPersistentVolumeClaim({ name: "static", namespace: suffix });
			await waitFor(async () => {
				const volume = await core.readPersistentVolume({ name: `fits-${suffix}` });
				expect(volume.status?.phase).toBe("Released");
			});
		} finally {
			for (const [name] of volumes) {
				await core.deletePersistentVolume({ name }).catch(() => undefined);
			}
		}
	});

	it("should say when no volume is available and no class is set", async () => {
		const claim = await createClaim("no-class", "");
		await waitFor(async () => {
			expect(await eventMessages(claim)).toContain(
				"Normal FailedBinding: no persistent volumes available for this claim and no storage class is set",
			);
		});
	});

	it("should say when its storage class does not exist", async () => {
		const claim = await createClaim("no-such-class", "no-such-class");
		await waitFor(async () => {
			expect(await eventMessages(claim)).toContain(
				'Warning ProvisioningFailed: storageclass.storage.k8s.io "no-such-class" not found',
			);
		});
	});

	it("should say when its class has no provisioner", async () => {
		const name = `none-${await getTestNamespace()}`;
		await storage.createStorageClass({
			body: {
				metadata: { name },
				provisioner: "kubernetes.io/no-provisioner",
				volumeBindingMode: "Immediate",
			},
		});
		try {
			const claim = await createClaim("no-provisioner", name);
			await waitFor(async () => {
				expect(await eventMessages(claim)).toContain(
					"Warning ProvisioningFailed: no volume plugin matched name: kubernetes.io/no-provisioner",
				);
			});
		} finally {
			await storage.deleteStorageClass({ name });
		}
	});

	it("should wait for a consumer, then be provisioned on its node", async () => {
		const namespace = await getTestNamespace();
		const className = `local-${namespace}`;
		await storage.createStorageClass({
			body: {
				metadata: { name: className },
				provisioner: "rancher.io/local-path",
				reclaimPolicy: "Delete",
				volumeBindingMode: "WaitForFirstConsumer",
			},
		});
		try {
			const claim = await createClaim("dynamic", className);
			await waitFor(async () => {
				expect(await eventMessages(claim)).toEqual([
					"Normal WaitForFirstConsumer: waiting for first consumer to be created before binding",
				]);
			});
			expect((await readClaim("dynamic")).status?.phase).toBe("Pending");

			const pod = await waitForPodReady(
				await createPod({
					metadata: { name: "consumer" },
					spec: {
						terminationGracePeriodSeconds: 0,
						volumes: [{ name: "data", persistentVolumeClaim: { claimName: "dynamic" } }],
						containers: [
							{
								name: "app",
								image: "busybox:1.36",
								command: ["sleep", "3600"],
								volumeMounts: [{ name: "data", mountPath: "/data" }],
							},
						],
					},
				}),
			);
			const bound = await readClaim("dynamic");
			const volumeName = `pvc-${claim.metadata?.uid}`;
			expect(bound.status?.phase).toBe("Bound");
			expect(bound.spec?.volumeName).toBe(volumeName);
			expect(bound.metadata?.annotations).toMatchObject({
				"pv.kubernetes.io/bind-completed": "yes",
				"pv.kubernetes.io/bound-by-controller": "yes",
				"volume.beta.kubernetes.io/storage-provisioner": "rancher.io/local-path",
				"volume.kubernetes.io/selected-node": pod.spec?.nodeName,
				"volume.kubernetes.io/storage-provisioner": "rancher.io/local-path",
			});
			expect((await eventMessages(claim)).sort()).toEqual([
				"Normal ExternalProvisioning: Waiting for a volume to be created either by the external provisioner 'rancher.io/local-path' or manually by the system administrator. If volume creation is delayed, please verify that the provisioner is running and correctly registered.",
				`Normal Provisioning: External provisioner is provisioning volume for claim "${namespace}/dynamic"`,
				`Normal ProvisioningSucceeded: Successfully provisioned volume ${volumeName}`,
				"Normal WaitForFirstConsumer: waiting for first consumer to be created before binding",
			]);
			const write = await exec(pod, "app", ["sh", "-c", "echo hi > /data/f && cat /data/f"]);
			expect(write.stdout).toBe("hi\n");

			// in use: deletion waits for the pod
			await core.deleteNamespacedPersistentVolumeClaim({ name: "dynamic", namespace });
			expect((await readClaim("dynamic")).metadata?.deletionTimestamp).toBeDefined();
			await core.deleteNamespacedPod({ name: "consumer", namespace });
			await waitFor(async () => {
				const error = await readClaim("dynamic").catch((e: unknown) => e);
				expect(apiErrorCode(error)).toBe(404);
				const volumeError = await core
					.readPersistentVolume({ name: volumeName })
					.catch((e: unknown) => e);
				expect(apiErrorCode(volumeError)).toBe(404);
			});
		} finally {
			await storage.deleteStorageClass({ name: className });
		}
	});
});
