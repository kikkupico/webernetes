import { expect, it } from "vitest";
import { kubernetes } from "../../test/harnesses/kubernetes.js";
import { waitFor } from "../../test/wait.js";
import type { V1StatefulSet } from "../index.js";

kubernetes.describe("StatefulSets", ({ apps, core, storage, helpers }) => {
	const { createService, eventsFor, exec, getTestNamespace, readPod, waitForPodReady } = helpers;

	it("should give each pod a stable name and its own claim", async () => {
		const namespace = await getTestNamespace();
		const className = `sts-${namespace}`;
		await storage.createStorageClass({
			body: {
				metadata: { name: className },
				provisioner: "rancher.io/local-path",
				reclaimPolicy: "Delete",
				volumeBindingMode: "WaitForFirstConsumer",
			},
		});
		try {
			const service = await createService({
				metadata: { name: "db" },
				spec: { clusterIP: "None", selector: { app: "db" }, ports: [{ port: 80 }] },
			});
			expect(service.spec?.clusterIP).toBe("None");
			expect(service.spec?.clusterIPs).toEqual(["None"]);

			const created: V1StatefulSet = await apps.createNamespacedStatefulSet({
				namespace,
				body: {
					metadata: { name: "db" },
					spec: {
						serviceName: "db",
						replicas: 2,
						selector: { matchLabels: { app: "db" } },
						template: {
							metadata: { labels: { app: "db" } },
							spec: {
								terminationGracePeriodSeconds: 1,
								containers: [
									{
										name: "app",
										image: "busybox:1.36",
										command: ["sleep", "3600"],
										volumeMounts: [{ name: "data", mountPath: "/data" }],
									},
								],
							},
						},
						volumeClaimTemplates: [
							{
								metadata: { name: "data" },
								spec: {
									storageClassName: className,
									accessModes: ["ReadWriteOnce"],
									resources: { requests: { storage: "1Gi" } },
								},
							},
						],
					},
				},
			});
			expect(created.spec?.podManagementPolicy).toBe("OrderedReady");
			expect(created.spec?.updateStrategy).toEqual({
				type: "RollingUpdate",
				rollingUpdate: { partition: 0 },
			});
			expect(created.spec?.revisionHistoryLimit).toBe(10);
			expect(created.spec?.persistentVolumeClaimRetentionPolicy).toEqual({
				whenDeleted: "Retain",
				whenScaled: "Retain",
			});

			await waitFor(async () => {
				const { status } = await apps.readNamespacedStatefulSet({ name: "db", namespace });
				expect(status).toMatchObject({
					replicas: 2,
					readyReplicas: 2,
					currentReplicas: 2,
					updatedReplicas: 2,
				});
			});
			const first = await readPod("db-1", namespace);
			expect(first.metadata?.labels).toMatchObject({
				app: "db",
				"apps.kubernetes.io/pod-index": "1",
				"statefulset.kubernetes.io/pod-name": "db-1",
			});
			expect(first.spec?.hostname).toBe("db-1");
			expect(first.spec?.subdomain).toBe("db");
			const messages = (await eventsFor(created)).map((e) => `${e.reason}: ${e.message}`);
			expect(messages.sort()).toEqual([
				"SuccessfulCreate: Create Claim data-db-0 Pod db-0 in StatefulSet db success",
				"SuccessfulCreate: Create Claim data-db-1 Pod db-1 in StatefulSet db success",
				"SuccessfulCreate: Create Pod db-0 in StatefulSet db successful",
				"SuccessfulCreate: Create Pod db-1 in StatefulSet db successful",
			]);

			// the replacement has the same name and the same data
			await exec(first, "app", ["sh", "-c", "echo row > /data/f"]);
			await core.deleteNamespacedPod({ name: "db-1", namespace });
			await waitFor(async () => {
				const pod = await readPod("db-1", namespace);
				expect(pod.metadata?.uid).not.toBe(first.metadata?.uid);
			});
			const second = await waitForPodReady("db-1", namespace);
			expect((await exec(second, "app", ["cat", "/data/f"])).stdout).toBe("row\n");

			// scaling down removes the pod and leaves its claim
			await waitFor(async () => {
				const latest = await apps.readNamespacedStatefulSet({ name: "db", namespace });
				if (latest.spec) {
					latest.spec.replicas = 1;
				}
				await apps.replaceNamespacedStatefulSet({ name: "db", namespace, body: latest });
			});
			await waitFor(async () => {
				const pods = await core.listNamespacedPod({ namespace });
				expect(pods.items.map((p) => p.metadata?.name)).toEqual(["db-0"]);
			});
			await waitFor(async () => {
				expect((await eventsFor(created)).map((e) => `${e.reason}: ${e.message}`)).toContain(
					"SuccessfulDelete: Delete Pod db-1 in StatefulSet db successful",
				);
			});
			const claims = await core.listNamespacedPersistentVolumeClaim({ namespace });
			expect(claims.items.map((c) => c.metadata?.name).sort()).toEqual(["data-db-0", "data-db-1"]);
		} finally {
			await apps.deleteNamespacedStatefulSet({ name: "db", namespace }).catch(() => undefined);
			await storage.deleteStorageClass({ name: className });
		}
	});
});
