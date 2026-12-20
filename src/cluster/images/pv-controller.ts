/*!
 * SPDX-License-Identifier: Apache-2.0
 */
import * as k8s from "../../client/index.js";
import { isNotFoundError } from "../../client/errors.js";
import type { EventRecorder } from "../../client-go/tools/record/event.js";
import { Channel, select } from "../../go/channel.js";
import * as time from "../../go/time.js";
import { retryConflicts } from "../../retry.js";
import { getCluster } from "../context.js";
import type { ProcessContext } from "../cri/index.js";
import { EventRecorderImpl } from "../events.js";
import { PV_PROTECTION_FINALIZER } from "../storage/persistentvolume.js";
import { PVC_PROTECTION_FINALIZER } from "../storage/persistentvolumeclaim.js";
import { BaseImage } from "./base.js";
import {
	BETA_STORAGE_PROVISIONER_ANNOTATION,
	BIND_COMPLETED_ANNOTATION,
	BOUND_BY_CONTROLLER_ANNOTATION,
	PROVISIONED_BY_ANNOTATION,
	SELECTED_NODE_ANNOTATION,
	STORAGE_PROVISIONER_ANNOTATION,
	resolveClaimStorageClassName,
	selectSmallestMatchingPV,
} from "./volume-helpers.js";

function isPodUsingPvc(pod: k8s.V1Pod, namespace: string, pvcName: string): boolean {
	if ((pod.metadata?.namespace ?? "default") !== namespace) {
		return false;
	}
	const phase = pod.status?.phase;
	if (phase === "Succeeded" || phase === "Failed") {
		return false;
	}
	return (pod.spec?.volumes ?? []).some((v) => v.persistentVolumeClaim?.claimName === pvcName);
}

export class PVController extends BaseImage {
	static readonly imageName = "webernetes/pv-controller";
	static readonly imageVersion = "1.0";

	readonly defaultCommand = ["pv-controller"];

	private events: EventRecorder | undefined;
	private pvInformer: k8s.Informer<k8s.V1PersistentVolume> | undefined;
	private pvcInformer: k8s.Informer<k8s.V1PersistentVolumeClaim> | undefined;
	private scInformer: k8s.Informer<k8s.V1StorageClass> | undefined;
	private podInformer: k8s.Informer<k8s.V1Pod> | undefined;
	private readonly trigger = new Channel<void>(1);
	/** Claim uid and event reason, so that going over a claim again does not repeat its events. */
	private readonly reported = new Set<string>();

	override async exec(ctx: ProcessContext, argv: readonly string[]): Promise<number> {
		if (argv[0] !== "pv-controller") {
			return await super.exec(ctx, argv);
		}
		this.events = new EventRecorderImpl({
			ctx,
			api: ctx.api.corev1,
			component: "persistentvolume-controller",
			timestampFormat: "eventTime",
		});

		const nudge = () => {
			this.trigger.trySend(undefined);
		};

		this.pvInformer = k8s.makeInformer(
			ctx.kubeConfig,
			"/api/v1/persistentvolumes",
			async () => await ctx.api.corev1.listPersistentVolume(),
		);
		this.pvcInformer = k8s.makeInformer(
			ctx.kubeConfig,
			"/api/v1/persistentvolumeclaims",
			async () => await ctx.api.corev1.listPersistentVolumeClaimForAllNamespaces(),
		);
		this.scInformer = k8s.makeInformer(
			ctx.kubeConfig,
			"/apis/storage.k8s.io/v1/storageclasses",
			async () => await ctx.api.storagev1.listStorageClass(),
		);
		this.podInformer = k8s.makeInformer(
			ctx.kubeConfig,
			"/api/v1/pods",
			async () => await ctx.api.corev1.listPodForAllNamespaces(),
		);

		const bindNudge = <T extends k8s.KubernetesObject>(inf: k8s.Informer<T>) => {
			inf.on("add", nudge);
			inf.on("update", nudge);
			inf.on("delete", nudge);
		};
		bindNudge(this.pvInformer);
		bindNudge(this.pvcInformer);
		bindNudge(this.scInformer);
		bindNudge(this.podInformer);

		await this.pvInformer.start();
		await this.pvcInformer.start();
		await this.scInformer.start();
		await this.podInformer.start();
		nudge();

		const workerPromise = this.workerLoop(ctx);
		try {
			return await ctx.waitUntilKilled();
		} finally {
			await this.pvInformer.stop();
			await this.pvcInformer.stop();
			await this.scInformer.stop();
			await this.podInformer.stop();
			this.trigger.close();
			await workerPromise;
		}
	}

	private async workerLoop(ctx: ProcessContext): Promise<void> {
		while (true) {
			const shouldContinue = await select()
				.case(ctx.done(), () => false)
				.case(this.trigger, ({ ok }) => ok);
			if (!shouldContinue) {
				return;
			}
			try {
				await this.reconcileAll(ctx);
			} catch {
				await time.after(ctx, 50).receive();
			}
		}
	}

	private async reconcileAll(ctx: ProcessContext): Promise<void> {
		const [pvsRes, pvcsRes, scsRes, podsRes, nodesRes] = await Promise.all([
			ctx.api.corev1.listPersistentVolume(),
			ctx.api.corev1.listPersistentVolumeClaimForAllNamespaces(),
			ctx.api.storagev1.listStorageClass(),
			ctx.api.corev1.listPodForAllNamespaces(),
			ctx.api.corev1.listNode(),
		]);

		const pvs = pvsRes.items;
		const pvcs = pvcsRes.items;
		const scs = scsRes.items;
		const pods = podsRes.items;
		const nodesByName = new Map(
			nodesRes.items
				.filter((n) => Boolean(n.metadata?.name))
				.map((n) => [n.metadata?.name ?? "", n]),
		);
		const scByName = new Map(
			scs.filter((sc) => Boolean(sc.metadata?.name)).map((sc) => [sc.metadata?.name ?? "", sc]),
		);
		const pvcByKey = new Map(
			pvcs.map((pvc) => [
				`${pvc.metadata?.namespace ?? "default"}/${pvc.metadata?.name ?? ""}`,
				pvc,
			]),
		);
		const pvByName = new Map(
			pvs.filter((pv) => Boolean(pv.metadata?.name)).map((pv) => [pv.metadata?.name ?? "", pv]),
		);

		// 1. Reconcile PVC protection finalizers for terminating PVCs.
		for (const pvc of pvcs) {
			const pvcName = pvc.metadata?.name;
			const pvcNs = pvc.metadata?.namespace ?? "default";
			if (!pvcName || !pvc.metadata?.deletionTimestamp) {
				continue;
			}
			if (!(pvc.metadata.finalizers ?? []).includes(PVC_PROTECTION_FINALIZER)) {
				continue;
			}
			const inUse = pods.some((pod) => isPodUsingPvc(pod, pvcNs, pvcName));
			if (!inUse) {
				await this.removePvcFinalizer(ctx, pvcNs, pvcName);
				pvcByKey.delete(`${pvcNs}/${pvcName}`);
			}
		}

		// 2. Reconcile active PVCs (binding & dynamic provisioning).
		for (const pvc of pvcs) {
			const pvcName = pvc.metadata?.name;
			const pvcNs = pvc.metadata?.namespace ?? "default";
			if (!pvcName || pvc.metadata?.deletionTimestamp) {
				continue;
			}
			const effectiveScName = resolveClaimStorageClassName(pvc, scs);

			// Stamp defaulted storageClassName if needed while still unbound.
			if (
				pvc.spec?.storageClassName === undefined &&
				effectiveScName.length > 0 &&
				!pvc.spec?.volumeName
			) {
				pvc.spec ??= {};
				pvc.spec.storageClassName = effectiveScName;
			}

			if (pvc.spec?.volumeName) {
				const targetPv = pvByName.get(pvc.spec.volumeName);
				if (!targetPv) {
					if (
						pvc.metadata?.annotations?.[BIND_COMPLETED_ANNOTATION] === "yes" &&
						pvc.status?.phase !== "Lost"
					) {
						await this.setPvcPhase(ctx, pvcNs, pvcName, "Lost");
						await this.reportOnce(
							pvc,
							"Warning",
							"ClaimLost",
							"Bound claim has lost its PersistentVolume. Data on the volume is lost!",
						);
					}
					continue;
				}
				const claimRef = targetPv.spec?.claimRef;
				if (!claimRef) {
					await this.bindPvToClaim(ctx, targetPv, pvc);
					await this.completeClaimBind(ctx, pvc, targetPv);
				} else if (
					claimRef.namespace === pvcNs &&
					claimRef.name === pvcName &&
					(!claimRef.uid || claimRef.uid === pvc.metadata?.uid)
				) {
					if (targetPv.status?.phase !== "Bound") {
						await this.setPvPhase(ctx, targetPv.metadata?.name ?? "", "Bound");
					}
					if (pvc.status?.phase !== "Bound") {
						await this.completeClaimBind(ctx, pvc, targetPv);
					}
				}
				continue;
			}

			// Unbound PVC: check StorageClass & WaitForFirstConsumer.
			const sc = effectiveScName ? scByName.get(effectiveScName) : undefined;
			const isWaitConsumer = sc?.volumeBindingMode === "WaitForFirstConsumer";
			const selectedNodeName = pvc.metadata?.annotations?.[SELECTED_NODE_ANNOTATION];
			if (isWaitConsumer && !selectedNodeName) {
				await this.reportOnce(
					pvc,
					"Normal",
					"WaitForFirstConsumer",
					"waiting for first consumer to be created before binding",
				);
				continue;
			}

			const selectedNode = selectedNodeName ? nodesByName.get(selectedNodeName) : undefined;
			const candidatePv = selectSmallestMatchingPV(pvs, pvc, effectiveScName, selectedNode);
			if (candidatePv && candidatePv.metadata?.name) {
				const boundPv = await this.bindPvToClaim(ctx, candidatePv, pvc);
				if (boundPv) {
					pvByName.set(boundPv.metadata?.name ?? "", boundPv);
					const idx = pvs.findIndex((p) => p.metadata?.name === boundPv.metadata?.name);
					if (idx !== -1) {
						pvs[idx] = boundPv;
					}
					await this.completeClaimBind(ctx, pvc, boundPv);
				}
				continue;
			}

			// No volume fits. Models pv_controller.go syncUnboundClaim and provisionClaim.
			if (!effectiveScName) {
				await this.reportOnce(
					pvc,
					"Normal",
					"FailedBinding",
					"no persistent volumes available for this claim and no storage class is set",
				);
				continue;
			}
			if (!sc) {
				await this.reportOnce(
					pvc,
					"Warning",
					"ProvisioningFailed",
					`storageclass.storage.k8s.io "${effectiveScName}" not found`,
				);
				continue;
			}
			if (sc.provisioner.startsWith("kubernetes.io/")) {
				await this.reportOnce(
					pvc,
					"Warning",
					"ProvisioningFailed",
					`no volume plugin matched name: ${sc.provisioner}`,
				);
				continue;
			}
			const provisionedPv = await this.provisionDynamicVolume(ctx, pvc, sc, selectedNodeName);
			if (provisionedPv?.metadata?.name) {
				pvByName.set(provisionedPv.metadata.name, provisionedPv);
				pvs.push(provisionedPv);
				await this.completeClaimBind(ctx, pvc, provisionedPv);
			}
		}

		// 3. Reconcile PVs: reclaim released claims & PV protection finalizers.
		for (const pv of pvs) {
			const pvName = pv.metadata?.name;
			if (!pvName) {
				continue;
			}
			const claimRef = pv.spec?.claimRef;
			const liveClaim = claimRef
				? pvcByKey.get(`${claimRef.namespace ?? "default"}/${claimRef.name ?? ""}`)
				: undefined;
			const claimStillBound =
				Boolean(claimRef) &&
				Boolean(liveClaim) &&
				(!claimRef?.uid || liveClaim?.metadata?.uid === claimRef.uid);

			if (pv.metadata?.deletionTimestamp) {
				if (!claimStillBound && (pv.metadata.finalizers ?? []).includes(PV_PROTECTION_FINALIZER)) {
					await this.removePvFinalizer(ctx, pvName);
					getCluster(ctx)?.pvVolumes.delete(pvName);
				}
				continue;
			}

			if (pv.status?.phase === "Bound" && claimRef && !claimStillBound) {
				const reclaim = pv.spec?.persistentVolumeReclaimPolicy ?? "Retain";
				if (reclaim === "Delete") {
					try {
						await ctx.api.corev1.deletePersistentVolume({ name: pvName });
						await this.removePvFinalizer(ctx, pvName);
						getCluster(ctx)?.pvVolumes.delete(pvName);
					} catch (error) {
						if (!isNotFoundError(error)) {
							throw error;
						}
					}
				} else {
					await this.setPvPhase(ctx, pvName, "Released");
				}
			}
		}
	}

	private async reportOnce(
		pvc: k8s.V1PersistentVolumeClaim,
		type: "Normal" | "Warning",
		reason: string,
		message: string,
	): Promise<void> {
		const key = `${pvc.metadata?.uid ?? ""}/${reason}`;
		if (this.reported.has(key)) {
			return;
		}
		this.reported.add(key);
		await this.events?.event(pvc, type, reason, message);
	}

	private async bindPvToClaim(
		ctx: ProcessContext,
		pv: k8s.V1PersistentVolume,
		pvc: k8s.V1PersistentVolumeClaim,
	): Promise<k8s.V1PersistentVolume | undefined> {
		const pvName = pv.metadata?.name ?? "";
		let updated: k8s.V1PersistentVolume | undefined;
		await retryConflicts(ctx, async () => {
			const latest = await ctx.api.corev1.readPersistentVolume({ name: pvName });
			latest.metadata ??= {};
			latest.metadata.annotations ??= {};
			latest.metadata.annotations[BOUND_BY_CONTROLLER_ANNOTATION] = "yes";
			latest.spec ??= {};
			latest.spec.claimRef = {
				apiVersion: "v1",
				kind: "PersistentVolumeClaim",
				namespace: pvc.metadata?.namespace ?? "default",
				name: pvc.metadata?.name,
				uid: pvc.metadata?.uid,
				resourceVersion: pvc.metadata?.resourceVersion,
			};
			const saved = await ctx.api.corev1.replacePersistentVolume({
				name: pvName,
				body: latest,
			});
			saved.status = {
				...saved.status,
				phase: "Bound",
			};
			updated = await ctx.api.corev1.replacePersistentVolumeStatus({
				name: pvName,
				body: saved,
			});
		});
		return updated;
	}

	private async completeClaimBind(
		ctx: ProcessContext,
		pvc: k8s.V1PersistentVolumeClaim,
		pv: k8s.V1PersistentVolume,
	): Promise<void> {
		const name = pvc.metadata?.name ?? "";
		const namespace = pvc.metadata?.namespace ?? "default";
		const pvName = pv.metadata?.name ?? "";
		await retryConflicts(ctx, async () => {
			const latest = await ctx.api.corev1.readNamespacedPersistentVolumeClaim({
				name,
				namespace,
			});
			latest.metadata ??= {};
			latest.metadata.annotations ??= {};
			latest.metadata.annotations[BIND_COMPLETED_ANNOTATION] = "yes";
			latest.metadata.annotations[BOUND_BY_CONTROLLER_ANNOTATION] = "yes";
			latest.spec ??= {};
			if (!latest.spec.volumeName) {
				latest.spec.volumeName = pvName;
			}
			if (latest.spec.storageClassName === undefined && pv.spec?.storageClassName) {
				latest.spec.storageClassName = pv.spec.storageClassName;
			}
			const saved = await ctx.api.corev1.replaceNamespacedPersistentVolumeClaim({
				name,
				namespace,
				body: latest,
			});
			saved.status = {
				...saved.status,
				phase: "Bound",
				accessModes: [...(pv.spec?.accessModes ?? [])],
				capacity: { ...(pv.spec?.capacity ?? {}) },
			};
			await ctx.api.corev1.replaceNamespacedPersistentVolumeClaimStatus({
				name,
				namespace,
				body: saved,
			});
		});
	}

	private async provisionDynamicVolume(
		ctx: ProcessContext,
		pvc: k8s.V1PersistentVolumeClaim,
		sc: k8s.V1StorageClass,
		selectedNodeName: string | undefined,
	): Promise<k8s.V1PersistentVolume | undefined> {
		const pvcNs = pvc.metadata?.namespace ?? "default";
		const pvcName = pvc.metadata?.name ?? "";
		const pvName = `pvc-${pvc.metadata?.uid ?? `${pvcNs}-${pvcName}`}`;
		try {
			const existing = await ctx.api.corev1.readPersistentVolume({ name: pvName });
			return existing;
		} catch (error) {
			if (!isNotFoundError(error)) {
				throw error;
			}
		}

		// The controller asks for a volume by annotating the claim, and the driver's
		// own provisioner, a separate program, makes it. Both are played here, each
		// under its own name.
		await retryConflicts(ctx, async () => {
			const latest = await ctx.api.corev1.readNamespacedPersistentVolumeClaim({
				name: pvcName,
				namespace: pvcNs,
			});
			latest.metadata ??= {};
			latest.metadata.annotations = {
				...latest.metadata.annotations,
				[STORAGE_PROVISIONER_ANNOTATION]: sc.provisioner,
				[BETA_STORAGE_PROVISIONER_ANNOTATION]: sc.provisioner,
			};
			await ctx.api.corev1.replaceNamespacedPersistentVolumeClaim({
				name: pvcName,
				namespace: pvcNs,
				body: latest,
			});
		});
		await this.reportOnce(
			pvc,
			"Normal",
			"ExternalProvisioning",
			`Waiting for a volume to be created either by the external provisioner '${sc.provisioner}' or manually by the system administrator. If volume creation is delayed, please verify that the provisioner is running and correctly registered.`,
		);
		const provisioner = new EventRecorderImpl({
			ctx,
			api: ctx.api.corev1,
			component: sc.provisioner,
			timestampFormat: "eventTime",
		});
		await provisioner.event(
			pvc,
			"Normal",
			"Provisioning",
			`External provisioner is provisioning volume for claim "${pvcNs}/${pvcName}"`,
		);

		const requestedStorage = pvc.spec?.resources?.requests?.["storage"] ?? "1Gi";
		const isHostPathType =
			sc.parameters?.["type"] === "hostPath" || sc.provisioner.includes("local-path");

		let nodeAffinity: k8s.V1VolumeNodeAffinity | undefined;
		if (selectedNodeName && (isHostPathType || sc.volumeBindingMode === "WaitForFirstConsumer")) {
			if (isHostPathType || (sc.allowedTopologies && sc.allowedTopologies.length > 0)) {
				nodeAffinity = {
					required: {
						nodeSelectorTerms: [
							{
								matchExpressions: [
									{
										key: "kubernetes.io/hostname",
										operator: "In",
										values: [selectedNodeName],
									},
								],
							},
						],
					},
				};
			}
		} else if (sc.allowedTopologies && sc.allowedTopologies.length > 0) {
			nodeAffinity = {
				required: {
					nodeSelectorTerms: sc.allowedTopologies.map((term) => ({
						matchExpressions: (term.matchLabelExpressions ?? []).map((expr) => ({
							key: expr.key,
							operator: "In",
							values: [...expr.values],
						})),
					})),
				},
			};
		}

		const created = await ctx.api.corev1.createPersistentVolume({
			body: {
				apiVersion: "v1",
				kind: "PersistentVolume",
				metadata: {
					name: pvName,
					annotations: {
						[PROVISIONED_BY_ANNOTATION]: sc.provisioner,
						[BOUND_BY_CONTROLLER_ANNOTATION]: "yes",
					},
				},
				spec: {
					capacity: { storage: requestedStorage },
					accessModes: [...(pvc.spec?.accessModes ?? ["ReadWriteOnce"])],
					persistentVolumeReclaimPolicy: sc.reclaimPolicy ?? "Delete",
					storageClassName: sc.metadata?.name ?? "",
					volumeMode: pvc.spec?.volumeMode ?? "Filesystem",
					mountOptions: sc.mountOptions ? [...sc.mountOptions] : undefined,
					nodeAffinity,
					claimRef: {
						apiVersion: "v1",
						kind: "PersistentVolumeClaim",
						namespace: pvcNs,
						name: pvcName,
						uid: pvc.metadata?.uid,
						resourceVersion: pvc.metadata?.resourceVersion,
					},
					...(isHostPathType
						? { hostPath: { path: `/var/lib/webernetes/local-path/${pvName}` } }
						: { csi: { driver: sc.provisioner, volumeHandle: pvName } }),
				},
			},
		});

		created.status = { phase: "Bound" };
		const boundPv = await ctx.api.corev1.replacePersistentVolumeStatus({
			name: pvName,
			body: created,
		});

		await provisioner.event(
			pvc,
			"Normal",
			"ProvisioningSucceeded",
			`Successfully provisioned volume ${pvName}`,
		);
		return boundPv;
	}

	private async setPvPhase(ctx: ProcessContext, name: string, phase: string): Promise<void> {
		await retryConflicts(ctx, async () => {
			const latest = await ctx.api.corev1.readPersistentVolume({ name });
			latest.status = { ...latest.status, phase };
			await ctx.api.corev1.replacePersistentVolumeStatus({ name, body: latest });
		});
	}

	private async setPvcPhase(
		ctx: ProcessContext,
		namespace: string,
		name: string,
		phase: string,
	): Promise<void> {
		await retryConflicts(ctx, async () => {
			const latest = await ctx.api.corev1.readNamespacedPersistentVolumeClaim({
				name,
				namespace,
			});
			latest.status = { ...latest.status, phase };
			await ctx.api.corev1.replaceNamespacedPersistentVolumeClaimStatus({
				name,
				namespace,
				body: latest,
			});
		});
	}

	private async removePvcFinalizer(
		ctx: ProcessContext,
		namespace: string,
		name: string,
	): Promise<void> {
		try {
			await retryConflicts(ctx, async () => {
				const latest = await ctx.api.corev1.readNamespacedPersistentVolumeClaim({
					name,
					namespace,
				});
				const next = (latest.metadata?.finalizers ?? []).filter(
					(f) => f !== PVC_PROTECTION_FINALIZER,
				);
				latest.metadata ??= {};
				latest.metadata.finalizers = next.length > 0 ? next : undefined;
				await ctx.api.corev1.replaceNamespacedPersistentVolumeClaim({
					name,
					namespace,
					body: latest,
				});
			});
		} catch (error) {
			if (!isNotFoundError(error)) {
				throw error;
			}
		}
	}

	private async removePvFinalizer(ctx: ProcessContext, name: string): Promise<void> {
		try {
			await retryConflicts(ctx, async () => {
				const latest = await ctx.api.corev1.readPersistentVolume({ name });
				const next = (latest.metadata?.finalizers ?? []).filter(
					(f) => f !== PV_PROTECTION_FINALIZER,
				);
				latest.metadata ??= {};
				latest.metadata.finalizers = next.length > 0 ? next : undefined;
				await ctx.api.corev1.replacePersistentVolume({ name, body: latest });
			});
		} catch (error) {
			if (!isNotFoundError(error)) {
				throw error;
			}
		}
	}
}
