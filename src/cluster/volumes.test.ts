import { expect, it } from "vitest";
import { isInvalidError, isNotFoundError } from "../client/errors.js";
import type { V1Taint } from "../client/index.js";
import { retryConflicts } from "../retry.js";
import { both } from "../test/describe.js";
import { waitFor } from "../test/wait.js";
import { Cluster } from "./cluster.js";
import { ReadOnlyFileSystemError, VirtualFileSystem, createVfsDir } from "./cri/vfs.js";

const FAST_WAIT = { timeout: 8_000, interval: 50 };

async function waitForPodReady(
	cluster: Cluster,
	name: string,
	namespace = "default",
): Promise<void> {
	await waitFor(async () => {
		const pod = await cluster.api.corev1.readNamespacedPod({ name, namespace });
		const ready = (pod.status?.conditions ?? []).some(
			(c) => c.type === "Ready" && c.status === "True",
		);
		if (pod.status?.phase !== "Running" || !ready) {
			const pvcs = (await cluster.api.corev1.listNamespacedPersistentVolumeClaim({ namespace }))
				.items;
			const events = (await cluster.api.corev1.listNamespacedEvent({ namespace })).items.map(
				(e) => `${e.involvedObject?.name}:${e.reason}:${e.message}`,
			);
			throw new Error(
				`Pod ${name} not ready: node=${pod.spec?.nodeName ?? "none"} phase=${pod.status?.phase ?? "none"} state=${JSON.stringify(pod.status?.containerStatuses)} pvcs=${JSON.stringify(pvcs.map((p) => ({ n: p.metadata?.name, phase: p.status?.phase, vol: p.spec?.volumeName })))} events=${JSON.stringify(events)}`,
			);
		}
	}, FAST_WAIT);
}

both.describe(
	"Volumes, PV/PVC, StorageClass, VolumeAttachment, ConfigMap/Secret, and StatefulSet",
	() => {
		it("VirtualFileSystem supports nested directories, bind mounts, and readOnly enforcement", () => {
			const host = new VirtualFileSystem();
			host.write("/shared/config/app.conf", "port=8080\n");

			const sharedDir = host.getNode("/shared/config") ?? createVfsDir();
			const containerVfs = new VirtualFileSystem(createVfsDir());
			containerVfs.bindMount("/etc/app", sharedDir, true);

			expect(containerVfs.read("/etc/app/app.conf")).toBe("port=8080\n");
			expect(containerVfs.readdir("/etc/app")).toEqual(["app.conf"]);
			expect(() => containerVfs.write("/etc/app/new.conf", "x")).toThrow(ReadOnlyFileSystemError);
			expect(() => containerVfs.delete("/etc/app/app.conf")).toThrow(ReadOnlyFileSystemError);

			// Updates on host propagate directly through the shared VfsDir
			host.write("/shared/config/extra.conf", "env=prod\n");
			expect(containerVfs.read("/etc/app/extra.conf")).toBe("env=prod\n");
		});

		it("shares emptyDir volumes across containers in a pod and cleans up on pod deletion", async () => {
			const cluster = new Cluster({ seed: 101 });
			await cluster.init();
			try {
				await cluster.api.corev1.createNamespacedPod({
					namespace: "default",
					body: {
						metadata: { name: "emptydir-pod" },
						spec: {
							terminationGracePeriodSeconds: 0,
							volumes: [{ name: "scratch", emptyDir: {} }],
							containers: [
								{
									name: "writer",
									image: "busybox:latest",
									command: ["sh", "-c", "echo 'hello from writer' > /work/msg.txt && sleep 3600"],
									volumeMounts: [{ name: "scratch", mountPath: "/work" }],
								},
								{
									name: "reader",
									image: "busybox:latest",
									command: ["sleep", "3600"],
									volumeMounts: [{ name: "scratch", mountPath: "/readonly-work", readOnly: true }],
								},
							],
						},
					},
				});

				await waitForPodReady(cluster, "emptydir-pod");

				await waitFor(async () => {
					const res = await cluster.exec("default", "emptydir-pod", "reader", [
						"cat",
						"/readonly-work/msg.txt",
					]);
					expect(res.exitCode).toBe(0);
					expect(res.stdout).toBe("hello from writer\n");
				});

				// Reader mount is readOnly: writing from reader fails with Read-only file system
				const writeAttempt = await cluster.exec("default", "emptydir-pod", "reader", [
					"touch",
					"/readonly-work/forbidden.txt",
				]);
				expect(writeAttempt.exitCode).toBe(1);
				expect(writeAttempt.stderr).toContain("Read-only file system");

				const pod = await cluster.api.corev1.readNamespacedPod({
					name: "emptydir-pod",
					namespace: "default",
				});
				const uid = pod.metadata?.uid ?? "";
				const server = cluster.servers.find((s) => s.name === pod.spec?.nodeName);
				if (!server) {
					throw new Error("Expected scheduled server");
				}
				expect(server.hostFs.exists(`/pods/${uid}`)).toBe(true);

				await cluster.api.corev1.deleteNamespacedPod({
					name: "emptydir-pod",
					namespace: "default",
					gracePeriodSeconds: 0,
				});

				await waitFor(async () => {
					expect(server.hostFs.exists(`/pods/${uid}`)).toBe(false);
				});
			} finally {
				await cluster.close();
			}
		});

		it("persists hostPath data across pod restarts on the same node and isolates across nodes", async () => {
			const cluster = new Cluster({ seed: 102 });
			await cluster.init();
			try {
				await cluster.api.corev1.createNamespacedPod({
					namespace: "default",
					body: {
						metadata: { name: "hostpath-writer" },
						spec: {
							nodeSelector: { "kubernetes.io/hostname": "node-1" },
							volumes: [
								{
									name: "host-vol",
									hostPath: { path: "/var/data/cache", type: "DirectoryOrCreate" },
								},
							],
							containers: [
								{
									name: "app",
									image: "busybox:latest",
									command: ["sh", "-c", "echo 'node1-data' > /cache/state.txt && sleep 3600"],
									volumeMounts: [{ name: "host-vol", mountPath: "/cache" }],
								},
							],
						},
					},
				});

				await waitForPodReady(cluster, "hostpath-writer");
				await waitFor(async () => {
					const res = await cluster.exec("default", "hostpath-writer", "app", [
						"cat",
						"/cache/state.txt",
					]);
					expect(res.stdout).toBe("node1-data\n");
				});

				await cluster.api.corev1.deleteNamespacedPod({
					name: "hostpath-writer",
					namespace: "default",
					gracePeriodSeconds: 0,
				});

				// Second pod on node-1 sees persisted file
				await cluster.api.corev1.createNamespacedPod({
					namespace: "default",
					body: {
						metadata: { name: "hostpath-reader-node1" },
						spec: {
							nodeSelector: { "kubernetes.io/hostname": "node-1" },
							volumes: [
								{
									name: "host-vol",
									hostPath: { path: "/var/data/cache", type: "Directory" },
								},
							],
							containers: [
								{
									name: "app",
									image: "busybox:latest",
									command: ["sleep", "3600"],
									volumeMounts: [{ name: "host-vol", mountPath: "/cache" }],
								},
							],
						},
					},
				});
				await waitForPodReady(cluster, "hostpath-reader-node1");
				const onNode1 = await cluster.exec("default", "hostpath-reader-node1", "app", [
					"cat",
					"/cache/state.txt",
				]);
				expect(onNode1.exitCode).toBe(0);
				expect(onNode1.stdout).toBe("node1-data\n");

				// Pod on node-2 does NOT see node-1's hostPath file
				await cluster.api.corev1.createNamespacedPod({
					namespace: "default",
					body: {
						metadata: { name: "hostpath-reader-node2" },
						spec: {
							nodeSelector: { "kubernetes.io/hostname": "node-2" },
							volumes: [
								{
									name: "host-vol",
									hostPath: { path: "/var/data/cache", type: "DirectoryOrCreate" },
								},
							],
							containers: [
								{
									name: "app",
									image: "busybox:latest",
									command: ["sleep", "3600"],
									volumeMounts: [{ name: "host-vol", mountPath: "/cache" }],
								},
							],
						},
					},
				});
				await waitForPodReady(cluster, "hostpath-reader-node2");
				const onNode2 = await cluster.exec("default", "hostpath-reader-node2", "app", [
					"cat",
					"/cache/state.txt",
				]);
				expect(onNode2.exitCode).toBe(1);
			} finally {
				await cluster.close();
			}
		});

		it("mounts ConfigMap & Secret volumes (items, subPath, readOnly, live updates) and resolves env/envFrom", async () => {
			const cluster = new Cluster({ seed: 103 });
			await cluster.init();
			try {
				// Create pod BEFORE ConfigMap exists to verify it waits in ContainerCreating and recovers once created
				await cluster.api.corev1.createNamespacedSecret({
					namespace: "default",
					body: {
						metadata: { name: "db-secret" },
						stringData: {
							username: "admin",
							password: "s3cr3t-value",
						},
					},
				});

				const storedSecret = await cluster.api.corev1.readNamespacedSecret({
					name: "db-secret",
					namespace: "default",
				});
				expect(storedSecret.stringData).toBeUndefined();
				expect(storedSecret.data?.["username"]).toBe("YWRtaW4=");

				await cluster.api.corev1.createNamespacedPod({
					namespace: "default",
					body: {
						metadata: { name: "cfg-pod" },
						spec: {
							terminationGracePeriodSeconds: 0,
							volumes: [
								{
									name: "cm-dir",
									configMap: { name: "app-config" },
								},
								{
									name: "secret-proj",
									secret: {
										secretName: "db-secret",
										items: [{ key: "password", path: "creds/db.pass" }],
									},
								},
								{
									name: "optional-cm",
									configMap: { name: "missing-optional", optional: true },
								},
							],
							containers: [
								{
									name: "app",
									image: "busybox:latest",
									command: ["sleep", "3600"],
									envFrom: [{ configMapRef: { name: "app-config" }, prefix: "CFG_" }],
									env: [
										{
											name: "DB_USER",
											valueFrom: { secretKeyRef: { name: "db-secret", key: "username" } },
										},
									],
									volumeMounts: [
										{ name: "cm-dir", mountPath: "/etc/config" },
										{
											name: "cm-dir",
											mountPath: "/etc/pinned.ini",
											subPath: "settings.ini",
										},
										{ name: "secret-proj", mountPath: "/etc/secrets" },
										{ name: "optional-cm", mountPath: "/etc/opt" },
									],
								},
							],
						},
					},
				});

				// Now create the missing ConfigMap: kubelet transient retry mounts and starts the pod
				await cluster.api.corev1.createNamespacedConfigMap({
					namespace: "default",
					body: {
						metadata: { name: "app-config" },
						data: {
							"settings.ini": "mode=v1\n",
							LOG_LEVEL: "debug",
						},
					},
				});

				await waitForPodReady(cluster, "cfg-pod");

				const cmRead = await cluster.exec("default", "cfg-pod", "app", [
					"cat",
					"/etc/config/settings.ini",
				]);
				expect(cmRead.stdout).toBe("mode=v1\n");

				const secRead = await cluster.exec("default", "cfg-pod", "app", [
					"cat",
					"/etc/secrets/creds/db.pass",
				]);
				expect(secRead.stdout).toBe("s3cr3t-value");

				const envRead = await cluster.exec("default", "cfg-pod", "app", [
					"printenv",
					"DB_USER",
					"CFG_LOG_LEVEL",
				]);
				expect(envRead.stdout).toBe("admin\ndebug\n");

				// ConfigMap mounts are always read-only
				const roAttempt = await cluster.exec("default", "cfg-pod", "app", [
					"rm",
					"/etc/config/settings.ini",
				]);
				expect(roAttempt.exitCode).toBe(1);
				expect(roAttempt.stderr).toContain("Read-only file system");

				// Updating ConfigMap updates directory mount (/etc/config/settings.ini), while subPath (/etc/pinned.ini) stays pinned!
				const cm = await cluster.api.corev1.readNamespacedConfigMap({
					name: "app-config",
					namespace: "default",
				});
				cm.data = { ...cm.data, "settings.ini": "mode=v2\n" };
				await cluster.api.corev1.replaceNamespacedConfigMap({
					name: "app-config",
					namespace: "default",
					body: cm,
				});

				await waitFor(async () => {
					const updatedDir = await cluster.exec("default", "cfg-pod", "app", [
						"cat",
						"/etc/config/settings.ini",
					]);
					expect(updatedDir.stdout).toBe("mode=v2\n");
				});

				const pinnedFile = await cluster.exec("default", "cfg-pod", "app", [
					"cat",
					"/etc/pinned.ini",
				]);
				expect(pinnedFile.stdout).toBe("mode=v1\n");

				// Immutable ConfigMap rejects further data edits
				await cluster.api.corev1.createNamespacedConfigMap({
					namespace: "default",
					body: {
						metadata: { name: "locked-cm" },
						immutable: true,
						data: { k: "v1" },
					},
				});
				let immutableRejected = false;
				try {
					await cluster.api.corev1.replaceNamespacedConfigMap({
						name: "locked-cm",
						namespace: "default",
						body: { metadata: { name: "locked-cm" }, immutable: true, data: { k: "v2" } },
					});
				} catch (error) {
					immutableRejected = isInvalidError(error);
				}
				expect(immutableRejected).toBe(true);
			} finally {
				await cluster.close();
			}
		});

		it("handles static PV binding, dynamic provisioning (Immediate & WaitForFirstConsumer), VolumeAttachment, cross-node PV persistence, pvc-protection, and reclaim policies", async () => {
			const cluster = new Cluster({ seed: 104 });
			await cluster.init();
			try {
				// 1. Static PV binding picks smallest sufficient PV and honors Retain reclaim policy
				await cluster.api.corev1.createPersistentVolume({
					body: {
						metadata: { name: "pv-large" },
						spec: {
							capacity: { storage: "10Gi" },
							accessModes: ["ReadWriteOnce"],
							persistentVolumeReclaimPolicy: "Retain",
							csi: { driver: "ebs.csi.aws.com", volumeHandle: "vol-large" },
						},
					},
				});
				await cluster.api.corev1.createPersistentVolume({
					body: {
						metadata: { name: "pv-small" },
						spec: {
							capacity: { storage: "2Gi" },
							accessModes: ["ReadWriteOnce"],
							persistentVolumeReclaimPolicy: "Retain",
							csi: { driver: "ebs.csi.aws.com", volumeHandle: "vol-small" },
						},
					},
				});

				await cluster.api.corev1.createNamespacedPersistentVolumeClaim({
					namespace: "default",
					body: {
						metadata: { name: "static-claim" },
						spec: {
							accessModes: ["ReadWriteOnce"],
							resources: { requests: { storage: "1Gi" } },
						},
					},
				});

				await waitFor(async () => {
					const pvc = await cluster.api.corev1.readNamespacedPersistentVolumeClaim({
						name: "static-claim",
						namespace: "default",
					});
					expect(pvc.status?.phase).toBe("Bound");
					expect(pvc.spec?.volumeName).toBe("pv-small");
				});

				// Delete static-claim -> pv-small transitions to Released (Retain policy)
				await cluster.api.corev1.deleteNamespacedPersistentVolumeClaim({
					name: "static-claim",
					namespace: "default",
				});
				await waitFor(async () => {
					const pv = await cluster.api.corev1.readPersistentVolume({ name: "pv-small" });
					expect(pv.status?.phase).toBe("Released");
				});

				// 2. Dynamic provisioning with WaitForFirstConsumer + VolumeAttachment + cross-node persistence + Delete reclaim
				await cluster.api.storagev1.createStorageClass({
					body: {
						metadata: { name: "fast-csi" },
						provisioner: "csi.webernetes.io",
						reclaimPolicy: "Delete",
						volumeBindingMode: "WaitForFirstConsumer",
					},
				});

				await cluster.api.corev1.createNamespacedPersistentVolumeClaim({
					namespace: "default",
					body: {
						metadata: { name: "app-data" },
						spec: {
							storageClassName: "fast-csi",
							accessModes: ["ReadWriteOnce"],
							resources: { requests: { storage: "5Gi" } },
						},
					},
				});

				// Remains Pending while no consumer pod exists
				const pendingPvc = await cluster.api.corev1.readNamespacedPersistentVolumeClaim({
					name: "app-data",
					namespace: "default",
				});
				expect(pendingPvc.status?.phase).toBe("Pending");

				// Schedule consumer pod pinned to node-1
				await cluster.api.corev1.createNamespacedPod({
					namespace: "default",
					body: {
						metadata: { name: "consumer-node1" },
						spec: {
							terminationGracePeriodSeconds: 0,
							nodeSelector: { "kubernetes.io/hostname": "node-1" },
							volumes: [{ name: "data", persistentVolumeClaim: { claimName: "app-data" } }],
							containers: [
								{
									name: "app",
									image: "busybox:latest",
									command: [
										"sh",
										"-c",
										"echo 'persisted-across-nodes' > /data/record.txt && sleep 3600",
									],
									volumeMounts: [{ name: "data", mountPath: "/data" }],
								},
							],
						},
					},
				});

				await waitForPodReady(cluster, "consumer-node1");

				const boundPvc = await cluster.api.corev1.readNamespacedPersistentVolumeClaim({
					name: "app-data",
					namespace: "default",
				});
				expect(boundPvc.status?.phase).toBe("Bound");
				expect(boundPvc.metadata?.annotations?.["volume.kubernetes.io/selected-node"]).toBe(
					"node-1",
				);
				const dynamicPvName = boundPvc.spec?.volumeName ?? "";

				// Verify VolumeAttachment exists and is attached to node-1
				const vas = await cluster.api.storagev1.listVolumeAttachment();
				const activeVa = vas.items.find(
					(va) => va.spec.source.persistentVolumeName === dynamicPvName,
				);
				expect(activeVa).toBeDefined();
				expect(activeVa?.spec.nodeName).toBe("node-1");
				expect(activeVa?.status?.attached).toBe(true);

				// Verify RWO Multi-Attach error if a second pod on node-2 tries to use the same RWO PVC while consumer-node1 is running
				await cluster.api.corev1.createNamespacedPod({
					namespace: "default",
					body: {
						metadata: { name: "consumer-node2" },
						spec: {
							terminationGracePeriodSeconds: 0,
							nodeName: "node-2",
							volumes: [{ name: "data", persistentVolumeClaim: { claimName: "app-data" } }],
							containers: [
								{
									name: "app",
									image: "busybox:latest",
									command: ["sleep", "3600"],
									volumeMounts: [{ name: "data", mountPath: "/data" }],
								},
							],
						},
					},
				});

				await waitFor(async () => {
					const events = await cluster.api.corev1.listNamespacedEvent({ namespace: "default" });
					const multiAttach = events.items.some(
						(e) =>
							e.involvedObject?.name === "consumer-node2" &&
							e.reason === "FailedAttachVolume" &&
							(e.message ?? "").startsWith("Multi-Attach error for volume") &&
							(e.message ?? "").endsWith("Volume is already used by pod(s) consumer-node1"),
					);
					expect(multiAttach).toBe(true);
				});

				// Delete consumer-node1 -> VolumeAttachment detaches from node-1 and attaches to node-2, and consumer-node2 reads the persisted file!
				await cluster.api.corev1.deleteNamespacedPod({
					name: "consumer-node1",
					namespace: "default",
					gracePeriodSeconds: 0,
				});

				await waitForPodReady(cluster, "consumer-node2");
				const crossNodeRead = await cluster.exec("default", "consumer-node2", "app", [
					"cat",
					"/data/record.txt",
				]);
				expect(crossNodeRead.exitCode).toBe(0);
				expect(crossNodeRead.stdout).toBe("persisted-across-nodes\n");

				// Test pvc-protection: deleting PVC while consumer-node2 is running keeps PVC with deletionTimestamp
				await cluster.api.corev1.deleteNamespacedPersistentVolumeClaim({
					name: "app-data",
					namespace: "default",
				});
				const protectedPvc = await cluster.api.corev1.readNamespacedPersistentVolumeClaim({
					name: "app-data",
					namespace: "default",
				});
				expect(protectedPvc.metadata?.deletionTimestamp).toBeDefined();

				// Once consumer-node2 is deleted, pvc-protection clears, PVC deletes, AND Delete reclaim policy deletes dynamic PV + VolumeAttachment!
				await cluster.api.corev1.deleteNamespacedPod({
					name: "consumer-node2",
					namespace: "default",
					gracePeriodSeconds: 0,
				});

				await waitFor(async () => {
					let pvcGone = false;
					try {
						await cluster.api.corev1.readNamespacedPersistentVolumeClaim({
							name: "app-data",
							namespace: "default",
						});
					} catch (error) {
						pvcGone = isNotFoundError(error);
					}
					expect(pvcGone).toBe(true);

					let pvGone = false;
					try {
						await cluster.api.corev1.readPersistentVolume({ name: dynamicPvName });
					} catch (error) {
						pvGone = isNotFoundError(error);
					}
					expect(pvGone).toBe(true);

					const remainingVas = await cluster.api.storagev1.listVolumeAttachment();
					expect(
						remainingVas.items.some((va) => va.spec.source.persistentVolumeName === dynamicPvName),
					).toBe(false);
				});
			} finally {
				await cluster.close();
			}
		});

		it("reconciles StatefulSet with volumeClaimTemplates, headless Service DNS, scale down/up retention, and rolling updates", async () => {
			const cluster = new Cluster({ seed: 105 });
			await cluster.init();
			try {
				await cluster.apply([
					{
						apiVersion: "storage.k8s.io/v1",
						kind: "StorageClass",
						metadata: {
							name: "standard",
							annotations: { "storageclass.kubernetes.io/is-default-class": "true" },
						},
						provisioner: "csi.webernetes.io",
						reclaimPolicy: "Delete",
						volumeBindingMode: "Immediate",
					},
					{
						apiVersion: "v1",
						kind: "Service",
						metadata: { name: "db-headless", namespace: "default" },
						spec: {
							clusterIP: "None",
							selector: { app: "db" },
							ports: [{ port: 5432, targetPort: 5432 }],
						},
					},
					{
						apiVersion: "apps/v1",
						kind: "StatefulSet",
						metadata: { name: "db", namespace: "default" },
						spec: {
							serviceName: "db-headless",
							replicas: 3,
							selector: { matchLabels: { app: "db" } },
							template: {
								metadata: { labels: { app: "db", ver: "v1" } },
								spec: {
									terminationGracePeriodSeconds: 0,
									containers: [
										{
											name: "db",
											image: "busybox:latest",
											command: [
												"sh",
												"-c",
												"test -f /var/lib/db/id || echo $HOSTNAME > /var/lib/db/id; sleep 3600",
											],
											env: [
												{
													name: "HOSTNAME",
													valueFrom: { fieldRef: { fieldPath: "metadata.name" } },
												},
											],
											volumeMounts: [{ name: "data", mountPath: "/var/lib/db" }],
										},
									],
								},
							},
							volumeClaimTemplates: [
								{
									metadata: { name: "data" },
									spec: {
										accessModes: ["ReadWriteOnce"],
										resources: { requests: { storage: "1Gi" } },
									},
								},
							],
						},
					},
				]);

				// Wait for all 3 ordinal pods and StatefulSet status
				await waitForPodReady(cluster, "db-0");
				await waitForPodReady(cluster, "db-1");
				await waitForPodReady(cluster, "db-2");

				await waitFor(async () => {
					const sts = await cluster.api.appsv1.readNamespacedStatefulSet({
						name: "db",
						namespace: "default",
					});
					expect(sts.status?.readyReplicas).toBe(3);
					expect(sts.status?.currentReplicas).toBe(3);
				}, FAST_WAIT);

				// Verify per-ordinal PVCs were created and mounted with distinct persistent data
				for (const ord of [0, 1, 2]) {
					const pvc = await cluster.api.corev1.readNamespacedPersistentVolumeClaim({
						name: `data-db-${ord}`,
						namespace: "default",
					});
					expect(pvc.status?.phase).toBe("Bound");

					await waitFor(async () => {
						const res = await cluster.exec("default", `db-${ord}`, "db", ["cat", "/var/lib/db/id"]);
						expect(res.stdout).toBe(`db-${ord}\n`);
					}, FAST_WAIT);
				}

				// Verify CoreDNS resolves headless service per-pod FQDN: db-1.db-headless.default.svc.cluster.local
				const db1Pod = await cluster.api.corev1.readNamespacedPod({
					name: "db-1",
					namespace: "default",
				});
				await waitFor(async () => {
					const dnsRes = await cluster.network.resolveDns(
						db1Pod,
						"db-1.db-headless.default.svc.cluster.local",
						"A",
					);
					expect(dnsRes.rcode).toBe("NOERROR");
					expect(dnsRes.answers[0]).toMatchObject({
						type: "A",
						address: db1Pod.status?.podIP,
					});
				}, FAST_WAIT);

				// Write extra state on db-1, scale down 3 -> 1, verify data-db-1 is retained, then scale up 1 -> 2 and verify data survived!
				await cluster.exec("default", "db-1", "db", [
					"sh",
					"-c",
					"echo 'important-row-42' > /var/lib/db/rows.txt",
				]);

				await cluster.api.appsv1.patchNamespacedStatefulSetScale(
					{
						name: "db",
						namespace: "default",
						body: { spec: { replicas: 1 } },
					},
					{ headers: { "Content-Type": "application/merge-patch+json" } },
				);

				await waitFor(async () => {
					const pods = await cluster.api.corev1.listNamespacedPod({ namespace: "default" });
					const names = pods.items.map((p) => p.metadata?.name).sort();
					expect(names).toEqual(["db-0"]);
				}, FAST_WAIT);

				// Retained PVC data-db-1 still exists
				const retainedPvc = await cluster.api.corev1.readNamespacedPersistentVolumeClaim({
					name: "data-db-1",
					namespace: "default",
				});
				expect(retainedPvc.status?.phase).toBe("Bound");

				// Scale back up to 2 and update template (ver: v2) -> rolling update preserves volume files!
				const sts = await cluster.api.appsv1.readNamespacedStatefulSet({
					name: "db",
					namespace: "default",
				});
				if (!sts.spec?.template.metadata) {
					throw new Error("Expected StatefulSet spec.template.metadata");
				}
				sts.spec.replicas = 2;
				sts.spec.template.metadata.labels = { app: "db", ver: "v2" };
				await cluster.api.appsv1.replaceNamespacedStatefulSet({
					name: "db",
					namespace: "default",
					body: sts,
				});

				await waitForPodReady(cluster, "db-1");
				await waitFor(async () => {
					const updatedSts = await cluster.api.appsv1.readNamespacedStatefulSet({
						name: "db",
						namespace: "default",
					});
					expect(updatedSts.status?.readyReplicas).toBe(2);
					expect(updatedSts.status?.updatedReplicas).toBe(2);
					expect(updatedSts.status?.currentRevision).toBe(updatedSts.status?.updateRevision);

					const pod0 = await cluster.api.corev1.readNamespacedPod({
						name: "db-0",
						namespace: "default",
					});
					const pod1 = await cluster.api.corev1.readNamespacedPod({
						name: "db-1",
						namespace: "default",
					});
					expect(pod0.metadata?.labels?.["ver"]).toBe("v2");
					expect(pod1.metadata?.labels?.["ver"]).toBe("v2");
				}, FAST_WAIT);

				const survived = await cluster.exec("default", "db-1", "db", [
					"cat",
					"/var/lib/db/rows.txt",
				]);
				expect(survived.stdout).toBe("important-row-42\n");
			} finally {
				await cluster.close();
			}
		}, 12_000);

		it("keeps pods off tainted nodes unless they tolerate the taint, and schedules them once it is gone", async () => {
			const cluster = new Cluster({ seed: 106 });
			await cluster.init();
			try {
				const setTaints = async (taints: V1Taint[] | undefined) => {
					for (const { metadata } of (await cluster.api.corev1.listNode()).items) {
						await retryConflicts(cluster.ctx, async () => {
							const node = await cluster.api.corev1.readNode({ name: metadata?.name ?? "" });
							node.spec = { ...node.spec, taints };
							await cluster.api.corev1.replaceNode({ name: metadata?.name ?? "", body: node });
						});
					}
				};
				const taint = { key: "maintenance", effect: "NoSchedule" };
				await setTaints([taint]);
				const containers = [{ name: "app", image: "busybox:latest", command: ["sleep", "3600"] }];
				await cluster.api.corev1.createNamespacedPod({
					namespace: "default",
					body: { metadata: { name: "plain" }, spec: { containers } },
				});
				await cluster.api.corev1.createNamespacedPod({
					namespace: "default",
					body: {
						metadata: { name: "tolerant" },
						spec: { containers, tolerations: [{ key: taint.key, operator: "Exists" }] },
					},
				});
				await waitForPodReady(cluster, "tolerant");
				await waitFor(async () => {
					const events = await cluster.api.corev1.listNamespacedEvent({ namespace: "default" });
					const failed = events.items.find(
						(e) => e.involvedObject?.name === "plain" && e.reason === "FailedScheduling",
					);
					expect(failed?.message).toBe(
						"0/3 nodes are available: 3 node(s) had untolerated taint(s).",
					);
				}, FAST_WAIT);
				const plain = await cluster.api.corev1.readNamespacedPod({
					name: "plain",
					namespace: "default",
				});
				expect(plain.spec?.nodeName).toBeUndefined();

				await setTaints(undefined);
				await waitForPodReady(cluster, "plain");
			} finally {
				await cluster.close();
			}
		});

		it("detaches a volume from a dead node only after the pod is gone and the wait for its unmount is over", async () => {
			const cluster = new Cluster({
				seed: 107,
				maxWaitForVolumeUnmountMs: 1_500,
				kubeletConfiguration: { nodeLeaseDurationSeconds: 2 },
				nodeControllerConfiguration: {
					nodeMonitorPeriodMs: 200,
					nodeMonitorGracePeriodMs: 1_500,
				},
			});
			await cluster.init();
			try {
				const usesClaim = (name: string, nodeName: string) => ({
					namespace: "default",
					body: {
						metadata: { name },
						spec: {
							nodeName,
							volumes: [{ name: "data", persistentVolumeClaim: { claimName: "disk" } }],
							containers: [
								{
									name: "app",
									image: "busybox:latest",
									command: ["sleep", "3600"],
									volumeMounts: [{ name: "data", mountPath: "/data" }],
								},
							],
						},
					},
				});
				const messages = async (podName: string) =>
					(await cluster.api.corev1.listNamespacedEvent({ namespace: "default" })).items
						.filter((e) => e.involvedObject?.name === podName)
						.map((e) => `${e.reason}: ${e.message}`);
				await cluster.api.storagev1.createStorageClass({
					body: { metadata: { name: "csi" }, provisioner: "csi.example.com" },
				});
				const claim = await cluster.api.corev1.createNamespacedPersistentVolumeClaim({
					namespace: "default",
					body: {
						metadata: { name: "disk" },
						spec: {
							storageClassName: "csi",
							accessModes: ["ReadWriteOnce"],
							resources: { requests: { storage: "1Gi" } },
						},
					},
				});
				const volume = `pvc-${claim.metadata?.uid}`;
				await cluster.api.corev1.createNamespacedPod(usesClaim("old", "node-2"));
				await waitForPodReady(cluster, "old");
				expect(await messages("old")).toContain(
					`SuccessfulAttachVolume: AttachVolume.Attach succeeded for volume "${volume}" `,
				);

				// the node dies and is found out (not node-1: the control plane runs there)
				await cluster.servers.find((s) => s.name === "node-2")?.close();
				await waitFor(async () => {
					const node = await cluster.api.corev1.readNode({ name: "node-2" });
					expect(node.status?.conditions?.find((c) => c.type === "Ready")?.status).toBe("Unknown");
				}, FAST_WAIT);
				await cluster.api.corev1.deleteNamespacedPod({ name: "old", namespace: "default" });
				await cluster.api.corev1.createNamespacedPod(usesClaim("new", "node-3"));

				const attachedTo = async () =>
					(await cluster.api.storagev1.listVolumeAttachment()).items.map((va) => va.spec.nodeName);
				// Terminating there for good, the old pod keeps its volume however long that takes
				cluster.clock.step(5_000);
				await waitFor(async () => {
					expect(await messages("new")).toContain(
						`FailedAttachVolume: Multi-Attach error for volume "${volume}" Volume is already used by pod(s) old`,
					);
				}, FAST_WAIT);
				expect(await attachedTo()).toEqual(["node-2"]);

				// force-deleted, it starts the wait
				await cluster.api.corev1.deleteNamespacedPod({
					name: "old",
					namespace: "default",
					gracePeriodSeconds: 0,
				});
				const start = cluster.clock.nowMs();
				await waitForPodReady(cluster, "new");
				expect(cluster.clock.nowMs() - start).toBeGreaterThanOrEqual(1_500);
				expect(await attachedTo()).toEqual(["node-3"]);
				expect((await messages("new")).filter((m) => m.startsWith("FailedMount"))).toEqual([]);
			} finally {
				await cluster.close();
			}
		});
	},
);
