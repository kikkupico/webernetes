/*!
 * SPDX-License-Identifier: Apache-2.0
 */
import { labelSelectorAsSelector } from "../../apimachinery/pkg/apis/meta/v1/helpers.js";
import { Set as LabelSet } from "../../apimachinery/pkg/labels/labels.js";
import * as k8s from "../../client/index.js";
import { isConflictError, isNotFoundError } from "../../client/errors.js";
import type { EventRecorder } from "../../client-go/tools/record/event.js";
import { deepClone } from "../../deep-clone.js";
import { deepEqual } from "../../deep-equal.js";
import { new32a } from "../../fnv.js";
import { Channel, select } from "../../go/channel.js";
import * as time from "../../go/time.js";
import { retryConflicts } from "../../retry.js";
import type { ProcessContext } from "../cri/index.js";
import { EventRecorderImpl } from "../events.js";
import { BaseImage } from "./base.js";

const POD_NAME_LABEL = "statefulset.kubernetes.io/pod-name";
const POD_INDEX_LABEL = "apps.kubernetes.io/pod-index";
const REVISION_HASH_LABEL = "controller-revision-hash";
const STATEFULSET_REVISION_LABEL = "controller.kubernetes.io/hash";

function isPodRunningAndReady(pod: k8s.V1Pod): boolean {
	if (pod.metadata?.deletionTimestamp || pod.status?.phase !== "Running") {
		return false;
	}
	return (pod.status.conditions ?? []).some((c) => c.type === "Ready" && c.status === "True");
}

function parsePodOrdinal(stsName: string, podName: string): number | undefined {
	const prefix = `${stsName}-`;
	if (!podName.startsWith(prefix)) {
		return undefined;
	}
	const suffix = podName.slice(prefix.length);
	if (!/^[0-9]+$/.test(suffix)) {
		return undefined;
	}
	return Number.parseInt(suffix, 10);
}

function computeTemplateHash(template: k8s.V1PodTemplateSpec | undefined): string {
	const serialized = JSON.stringify(template ?? {});
	const h = new32a();
	h.write(serialized);
	return h.sum32().toString(16).padStart(8, "0");
}

function extractTemplateFromRevision(
	rev: k8s.V1ControllerRevision | undefined,
	fallback: k8s.V1PodTemplateSpec,
): k8s.V1PodTemplateSpec {
	const data = rev?.data;
	if (data && typeof data === "object" && !Array.isArray(data)) {
		const spec = (data as { spec?: { template?: k8s.V1PodTemplateSpec } }).spec;
		if (spec?.template) {
			return deepClone(spec.template);
		}
	}
	return deepClone(fallback);
}

export class StatefulSetController extends BaseImage {
	static readonly imageName = "webernetes/statefulset-controller";
	static readonly imageVersion = "1.0";

	readonly defaultCommand = ["statefulset-controller"];

	private events: EventRecorder | undefined;
	private stsInformer: k8s.Informer<k8s.V1StatefulSet> | undefined;
	private podInformer: k8s.Informer<k8s.V1Pod> | undefined;
	private pvcInformer: k8s.Informer<k8s.V1PersistentVolumeClaim> | undefined;
	private revInformer: k8s.Informer<k8s.V1ControllerRevision> | undefined;
	private readonly trigger = new Channel<void>(1);

	override async exec(ctx: ProcessContext, argv: readonly string[]): Promise<number> {
		if (argv[0] !== "statefulset-controller") {
			return await super.exec(ctx, argv);
		}
		this.events = new EventRecorderImpl({
			ctx,
			api: ctx.api.corev1,
			component: "statefulset-controller",
			timestampFormat: "eventTime",
		});

		const nudge = () => {
			this.trigger.trySend(undefined);
		};

		this.stsInformer = k8s.makeInformer(
			ctx.kubeConfig,
			"/apis/apps/v1/statefulsets",
			async () => await ctx.api.appsv1.listStatefulSetForAllNamespaces(),
		);
		this.podInformer = k8s.makeInformer(
			ctx.kubeConfig,
			"/api/v1/pods",
			async () => await ctx.api.corev1.listPodForAllNamespaces(),
		);
		this.pvcInformer = k8s.makeInformer(
			ctx.kubeConfig,
			"/api/v1/persistentvolumeclaims",
			async () => await ctx.api.corev1.listPersistentVolumeClaimForAllNamespaces(),
		);
		this.revInformer = k8s.makeInformer(
			ctx.kubeConfig,
			"/apis/apps/v1/controllerrevisions",
			async () => await ctx.api.appsv1.listControllerRevisionForAllNamespaces(),
		);

		const bindNudge = <T extends k8s.KubernetesObject>(inf: k8s.Informer<T>) => {
			inf.on("add", nudge);
			inf.on("update", nudge);
			inf.on("delete", nudge);
		};
		bindNudge(this.stsInformer);
		bindNudge(this.podInformer);
		bindNudge(this.pvcInformer);
		bindNudge(this.revInformer);

		await this.stsInformer.start();
		await this.podInformer.start();
		await this.pvcInformer.start();
		await this.revInformer.start();
		nudge();

		const workerPromise = this.workerLoop(ctx);
		try {
			return await ctx.waitUntilKilled();
		} finally {
			this.trigger.close();
			await this.stsInformer.stop();
			await this.podInformer.stop();
			await this.pvcInformer.stop();
			await this.revInformer.stop();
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
		const stsList = (await ctx.api.appsv1.listStatefulSetForAllNamespaces()).items;
		for (const sts of stsList) {
			if (sts.metadata?.deletionTimestamp || !sts.metadata?.name) {
				continue;
			}
			await this.reconcileStatefulSet(ctx, sts);
		}
	}

	private async reconcileStatefulSet(ctx: ProcessContext, sts: k8s.V1StatefulSet): Promise<void> {
		const stsName = sts.metadata?.name ?? "";
		const namespace = sts.metadata?.namespace ?? "default";
		const spec = sts.spec;
		if (!spec) {
			return;
		}

		const [selector, selErr] = labelSelectorAsSelector(spec.selector);
		if (selErr || !selector || selector.empty()) {
			return;
		}

		// 1. Ensure update ControllerRevision exists for current template.
		const revisions = await this.listOwnedRevisions(ctx, sts, selector);
		const updateHash = computeTemplateHash(spec.template);
		const updateRevisionName = `${stsName}-${updateHash}`;
		let updateRev = revisions.find((r) => r.metadata?.name === updateRevisionName);
		if (!updateRev) {
			const maxRev = revisions.reduce((max, r) => Math.max(max, r.revision), 0);
			updateRev = await this.createControllerRevision(
				ctx,
				sts,
				updateRevisionName,
				updateHash,
				maxRev + 1,
			);
			revisions.push(updateRev);
		}
		revisions.sort((a, b) => a.revision - b.revision);

		// Determine currentRevision (preserved from existing status if still present, else updateRevision).
		let currentRevisionName = sts.status?.currentRevision || updateRevisionName;
		if (!revisions.some((r) => r.metadata?.name === currentRevisionName)) {
			currentRevisionName = updateRevisionName;
		}
		const revByName = new Map(
			revisions.filter((r) => Boolean(r.metadata?.name)).map((r) => [r.metadata?.name ?? "", r]),
		);

		// 2. Discover owned ordinal pods in namespace.
		const allPods = (await ctx.api.corev1.listNamespacedPod({ namespace })).items;
		const ordinalPods = new Map<number, k8s.V1Pod>();
		for (const pod of allPods) {
			const podName = pod.metadata?.name ?? "";
			const ord = parsePodOrdinal(stsName, podName);
			if (ord === undefined) {
				continue;
			}
			const controllerRef = (pod.metadata?.ownerReferences ?? []).find((ref) => ref.controller);
			if (controllerRef && controllerRef.uid !== sts.metadata?.uid) {
				continue;
			}
			if (!controllerRef && !selector.matches(new LabelSet(pod.metadata?.labels))) {
				continue;
			}
			// Ignore terminal Failed/Succeeded pods by deleting them so ordinal slot can be recreated.
			if (
				!pod.metadata?.deletionTimestamp &&
				(pod.status?.phase === "Failed" || pod.status?.phase === "Succeeded")
			) {
				try {
					await ctx.api.corev1.deleteNamespacedPod({ name: podName, namespace });
				} catch (error) {
					if (!isNotFoundError(error)) {
						throw error;
					}
				}
				continue;
			}
			ordinalPods.set(ord, pod);
		}

		const replicas = spec.replicas ?? 1;
		const startOrdinal = spec.ordinals?.start ?? 0;
		const endOrdinalExclusive = startOrdinal + replicas;
		const isParallel = spec.podManagementPolicy === "Parallel";
		const retentionWhenDeleted = spec.persistentVolumeClaimRetentionPolicy?.whenDeleted ?? "Retain";
		const retentionWhenScaled = spec.persistentVolumeClaimRetentionPolicy?.whenScaled ?? "Retain";

		// Reconcile ownerReferences on existing PVCs for active ordinals according to whenDeleted policy.
		for (let ord = startOrdinal; ord < endOrdinalExclusive; ord++) {
			await this.syncOrdinalPvcs(ctx, sts, ord, false, retentionWhenDeleted === "Delete");
		}

		// 3. Scale up missing pods in ordinal order [startOrdinal .. endOrdinalExclusive - 1].
		let blockedByOrderedReady = false;
		const partitionOffset =
			spec.updateStrategy?.type === "RollingUpdate"
				? (spec.updateStrategy.rollingUpdate?.partition ?? 0)
				: 0;
		const partitionOrdinal = startOrdinal + partitionOffset;

		for (let ord = startOrdinal; ord < endOrdinalExclusive; ord++) {
			const existing = ordinalPods.get(ord);
			if (!existing) {
				await this.syncOrdinalPvcs(ctx, sts, ord, true, retentionWhenDeleted === "Delete");
				const targetRevName = ord >= partitionOrdinal ? updateRevisionName : currentRevisionName;
				const targetTemplate = extractTemplateFromRevision(
					revByName.get(targetRevName),
					spec.template,
				);
				const created = await this.createOrdinalPod(ctx, sts, ord, targetRevName, targetTemplate);
				if (created) {
					ordinalPods.set(ord, created);
				}
				if (!isParallel) {
					blockedByOrderedReady = true;
					break;
				}
				continue;
			}
			if (!isParallel && !isPodRunningAndReady(existing)) {
				blockedByOrderedReady = true;
				break;
			}
		}

		// 4. Scale down condemned pods (ordinals outside [startOrdinal, endOrdinalExclusive)), highest ordinal first.
		const condemnedOrdinals = [...ordinalPods.keys()]
			.filter((ord) => ord < startOrdinal || ord >= endOrdinalExclusive)
			.sort((a, b) => b - a);

		if (condemnedOrdinals.length > 0 && (!blockedByOrderedReady || isParallel)) {
			for (const ord of condemnedOrdinals) {
				const pod = ordinalPods.get(ord);
				if (!pod) {
					continue;
				}
				const podName = pod.metadata?.name ?? "";
				if (pod.metadata?.deletionTimestamp) {
					if (!isParallel) {
						blockedByOrderedReady = true;
						break;
					}
					continue;
				}
				try {
					await ctx.api.corev1.deleteNamespacedPod({ name: podName, namespace });
					await this.events?.event(
						sts,
						"Normal",
						"SuccessfulDelete",
						`delete Pod ${podName} in StatefulSet ${stsName} successful`,
					);
				} catch (error) {
					if (!isNotFoundError(error)) {
						throw error;
					}
				}
				if (retentionWhenScaled === "Delete") {
					await this.deleteOrdinalPvcs(ctx, sts, ord);
				}
				ordinalPods.delete(ord);
				if (!isParallel) {
					blockedByOrderedReady = true;
					break;
				}
			}
		}

		// Cleanup any leftover whenScaled=Delete PVCs for already-deleted condemned pods.
		if (retentionWhenScaled === "Delete" && condemnedOrdinals.length === 0) {
			await this.cleanupScaledDownPvcs(ctx, sts, startOrdinal, endOrdinalExclusive);
		}

		// 5. RollingUpdate: walk from endOrdinalExclusive - 1 down to partitionOrdinal.
		if (
			!blockedByOrderedReady &&
			condemnedOrdinals.length === 0 &&
			(spec.updateStrategy?.type ?? "RollingUpdate") === "RollingUpdate"
		) {
			for (
				let ord = endOrdinalExclusive - 1;
				ord >= Math.max(startOrdinal, partitionOrdinal);
				ord--
			) {
				const pod = ordinalPods.get(ord);
				if (!pod) {
					break;
				}
				if (pod.metadata?.deletionTimestamp) {
					break;
				}
				const podRev = pod.metadata?.labels?.[REVISION_HASH_LABEL];
				if (podRev !== updateRevisionName) {
					const podName = pod.metadata?.name ?? "";
					try {
						await ctx.api.corev1.deleteNamespacedPod({ name: podName, namespace });
						await this.events?.event(
							sts,
							"Normal",
							"SuccessfulDelete",
							`delete Pod ${podName} in StatefulSet ${stsName} successful`,
						);
					} catch (error) {
						if (!isNotFoundError(error)) {
							throw error;
						}
					}
					ordinalPods.delete(ord);
					break;
				}
				if (!isPodRunningAndReady(pod)) {
					break;
				}
			}
		}

		// 6. Compute and update StatefulSet status.
		let totalCount = 0;
		let readyCount = 0;
		let currentCount = 0;
		let updatedCount = 0;
		for (const pod of ordinalPods.values()) {
			if (pod.status?.phase) {
				totalCount++;
			}
			if (isPodRunningAndReady(pod)) {
				readyCount++;
			}
			const rev = pod.metadata?.labels?.[REVISION_HASH_LABEL];
			if (rev === currentRevisionName) {
				currentCount++;
			}
			if (rev === updateRevisionName) {
				updatedCount++;
			}
		}

		const allUpdated =
			replicas === 0 ||
			(updatedCount === replicas && totalCount === replicas && partitionOffset === 0);
		const nextCurrentRevision = allUpdated ? updateRevisionName : currentRevisionName;
		if (nextCurrentRevision === updateRevisionName) {
			currentCount = updatedCount;
		}

		const desiredStatus: k8s.V1StatefulSetStatus = {
			observedGeneration: sts.metadata?.generation ?? 1,
			replicas: totalCount,
			readyReplicas: readyCount,
			availableReplicas: readyCount,
			currentReplicas: currentCount,
			updatedReplicas: updatedCount,
			currentRevision: nextCurrentRevision,
			updateRevision: updateRevisionName,
			collisionCount: sts.status?.collisionCount ?? 0,
		};

		if (!deepEqual(sts.status, desiredStatus)) {
			await retryConflicts(ctx, async () => {
				const latest = await ctx.api.appsv1.readNamespacedStatefulSet({
					name: stsName,
					namespace,
				});
				latest.status = desiredStatus;
				await ctx.api.appsv1.replaceNamespacedStatefulSetStatus({
					name: stsName,
					namespace,
					body: latest,
				});
			});
		}

		// Prune old unused ControllerRevisions exceeding revisionHistoryLimit.
		const historyLimit = spec.revisionHistoryLimit ?? 10;
		const inUseRevisions = new Set<string>([nextCurrentRevision, updateRevisionName]);
		for (const pod of ordinalPods.values()) {
			const rev = pod.metadata?.labels?.[REVISION_HASH_LABEL];
			if (rev) {
				inUseRevisions.add(rev);
			}
		}
		const deadRevisions = revisions.filter(
			(r) => r.metadata?.name && !inUseRevisions.has(r.metadata.name),
		);
		if (deadRevisions.length > historyLimit) {
			const toDelete = deadRevisions.slice(0, deadRevisions.length - historyLimit);
			for (const rev of toDelete) {
				try {
					await ctx.api.appsv1.deleteNamespacedControllerRevision({
						name: rev.metadata?.name ?? "",
						namespace,
					});
				} catch (error) {
					if (!isNotFoundError(error)) {
						throw error;
					}
				}
			}
		}
	}

	private async listOwnedRevisions(
		ctx: ProcessContext,
		sts: k8s.V1StatefulSet,
		selector: { matches(labels: LabelSet): boolean },
	): Promise<k8s.V1ControllerRevision[]> {
		const namespace = sts.metadata?.namespace ?? "default";
		const all = (await ctx.api.appsv1.listNamespacedControllerRevision({ namespace })).items;
		return all.filter((rev) => {
			const ctrl = (rev.metadata?.ownerReferences ?? []).find((r) => r.controller);
			if (ctrl) {
				return ctrl.uid === sts.metadata?.uid;
			}
			return selector.matches(new LabelSet(rev.metadata?.labels));
		});
	}

	private async createControllerRevision(
		ctx: ProcessContext,
		sts: k8s.V1StatefulSet,
		name: string,
		hash: string,
		revision: number,
	): Promise<k8s.V1ControllerRevision> {
		const namespace = sts.metadata?.namespace ?? "default";
		const labels: Record<string, string> = {
			...(sts.spec?.template?.metadata?.labels ?? {}),
			[STATEFULSET_REVISION_LABEL]: hash,
		};
		try {
			return await ctx.api.appsv1.createNamespacedControllerRevision({
				namespace,
				body: {
					apiVersion: "apps/v1",
					kind: "ControllerRevision",
					metadata: {
						name,
						namespace,
						labels,
						ownerReferences: [this.controllerOwnerRef(sts, true)],
					},
					data: {
						spec: {
							template: deepClone(sts.spec?.template ?? {}),
						},
					},
					revision,
				},
			});
		} catch (error) {
			if (isConflictError(error)) {
				return await ctx.api.appsv1.readNamespacedControllerRevision({ name, namespace });
			}
			throw error;
		}
	}

	private controllerOwnerRef(sts: k8s.V1StatefulSet, isController: boolean): k8s.V1OwnerReference {
		return {
			apiVersion: "apps/v1",
			kind: "StatefulSet",
			name: sts.metadata?.name ?? "",
			uid: sts.metadata?.uid ?? "",
			controller: isController,
			blockOwnerDeletion: true,
		};
	}

	private async syncOrdinalPvcs(
		ctx: ProcessContext,
		sts: k8s.V1StatefulSet,
		ordinal: number,
		createIfMissing: boolean,
		attachOwnerRef: boolean,
	): Promise<void> {
		const stsName = sts.metadata?.name ?? "";
		const namespace = sts.metadata?.namespace ?? "default";
		const podName = `${stsName}-${ordinal}`;
		for (const tpl of sts.spec?.volumeClaimTemplates ?? []) {
			const tplName = tpl.metadata?.name;
			if (!tplName) {
				continue;
			}
			const claimName = `${tplName}-${podName}`;
			let existing: k8s.V1PersistentVolumeClaim | undefined;
			try {
				existing = await ctx.api.corev1.readNamespacedPersistentVolumeClaim({
					name: claimName,
					namespace,
				});
			} catch (error) {
				if (!isNotFoundError(error)) {
					throw error;
				}
			}

			if (!existing) {
				if (!createIfMissing) {
					continue;
				}
				const claimLabels: Record<string, string> = {
					...(sts.spec?.selector?.matchLabels ?? {}),
					...(sts.spec?.template?.metadata?.labels ?? {}),
					...(tpl.metadata?.labels ?? {}),
				};
				try {
					await ctx.api.corev1.createNamespacedPersistentVolumeClaim({
						namespace,
						body: {
							apiVersion: "v1",
							kind: "PersistentVolumeClaim",
							metadata: {
								name: claimName,
								namespace,
								labels: claimLabels,
								annotations: tpl.metadata?.annotations
									? { ...tpl.metadata.annotations }
									: undefined,
								ownerReferences: attachOwnerRef ? [this.controllerOwnerRef(sts, false)] : undefined,
							},
							spec: deepClone(tpl.spec),
						},
					});
					await this.events?.event(
						sts,
						"Normal",
						"SuccessfulCreate",
						`create Claim ${claimName} Pod ${podName} in StatefulSet ${stsName} success`,
					);
				} catch (error) {
					if (!isConflictError(error)) {
						throw error;
					}
				}
				continue;
			}

			// Sync StatefulSet ownerReference when retention policy changes.
			const hasOwner = (existing.metadata?.ownerReferences ?? []).some(
				(r) => r.uid === sts.metadata?.uid,
			);
			if (attachOwnerRef && !hasOwner) {
				await retryConflicts(ctx, async () => {
					const latest = await ctx.api.corev1.readNamespacedPersistentVolumeClaim({
						name: claimName,
						namespace,
					});
					latest.metadata ??= {};
					const refs = [...(latest.metadata.ownerReferences ?? [])];
					if (!refs.some((r) => r.uid === sts.metadata?.uid)) {
						refs.push(this.controllerOwnerRef(sts, false));
					}
					latest.metadata.ownerReferences = refs;
					await ctx.api.corev1.replaceNamespacedPersistentVolumeClaim({
						name: claimName,
						namespace,
						body: latest,
					});
				});
			} else if (!attachOwnerRef && hasOwner) {
				await retryConflicts(ctx, async () => {
					const latest = await ctx.api.corev1.readNamespacedPersistentVolumeClaim({
						name: claimName,
						namespace,
					});
					latest.metadata ??= {};
					const refs = (latest.metadata.ownerReferences ?? []).filter(
						(r) => r.uid !== sts.metadata?.uid,
					);
					latest.metadata.ownerReferences = refs.length > 0 ? refs : undefined;
					await ctx.api.corev1.replaceNamespacedPersistentVolumeClaim({
						name: claimName,
						namespace,
						body: latest,
					});
				});
			}
		}
	}

	private async deleteOrdinalPvcs(
		ctx: ProcessContext,
		sts: k8s.V1StatefulSet,
		ordinal: number,
	): Promise<void> {
		const stsName = sts.metadata?.name ?? "";
		const namespace = sts.metadata?.namespace ?? "default";
		const podName = `${stsName}-${ordinal}`;
		for (const tpl of sts.spec?.volumeClaimTemplates ?? []) {
			const tplName = tpl.metadata?.name;
			if (!tplName) {
				continue;
			}
			const claimName = `${tplName}-${podName}`;
			try {
				await ctx.api.corev1.deleteNamespacedPersistentVolumeClaim({
					name: claimName,
					namespace,
				});
			} catch (error) {
				if (!isNotFoundError(error)) {
					throw error;
				}
			}
		}
	}

	private async cleanupScaledDownPvcs(
		ctx: ProcessContext,
		sts: k8s.V1StatefulSet,
		startOrdinal: number,
		endOrdinalExclusive: number,
	): Promise<void> {
		const templates = sts.spec?.volumeClaimTemplates ?? [];
		if (templates.length === 0) {
			return;
		}
		const stsName = sts.metadata?.name ?? "";
		const namespace = sts.metadata?.namespace ?? "default";
		const pvcs = (await ctx.api.corev1.listNamespacedPersistentVolumeClaim({ namespace })).items;
		for (const pvc of pvcs) {
			if (pvc.metadata?.deletionTimestamp) {
				continue;
			}
			const pvcName = pvc.metadata?.name ?? "";
			for (const tpl of templates) {
				const tplName = tpl.metadata?.name;
				if (!tplName) {
					continue;
				}
				const prefix = `${tplName}-${stsName}-`;
				if (!pvcName.startsWith(prefix)) {
					continue;
				}
				const suffix = pvcName.slice(prefix.length);
				if (!/^[0-9]+$/.test(suffix)) {
					continue;
				}
				const ord = Number.parseInt(suffix, 10);
				if (ord < startOrdinal || ord >= endOrdinalExclusive) {
					try {
						await ctx.api.corev1.deleteNamespacedPersistentVolumeClaim({
							name: pvcName,
							namespace,
						});
					} catch (error) {
						if (!isNotFoundError(error)) {
							throw error;
						}
					}
				}
			}
		}
	}

	private async createOrdinalPod(
		ctx: ProcessContext,
		sts: k8s.V1StatefulSet,
		ordinal: number,
		revisionName: string,
		template: k8s.V1PodTemplateSpec,
	): Promise<k8s.V1Pod | undefined> {
		const stsName = sts.metadata?.name ?? "";
		const namespace = sts.metadata?.namespace ?? "default";
		const podName = `${stsName}-${ordinal}`;
		const podSpec: k8s.V1PodSpec = deepClone(template.spec ?? { containers: [] });
		podSpec.hostname = podName;
		if (sts.spec?.serviceName) {
			podSpec.subdomain = sts.spec.serviceName;
		}

		// Inject volumeClaimTemplates PVC volume references into pod.spec.volumes.
		const templateVolumes = new Map<string, k8s.V1Volume>();
		for (const v of podSpec.volumes ?? []) {
			templateVolumes.set(v.name, v);
		}
		for (const tpl of sts.spec?.volumeClaimTemplates ?? []) {
			const tplName = tpl.metadata?.name;
			if (!tplName) {
				continue;
			}
			templateVolumes.set(tplName, {
				name: tplName,
				persistentVolumeClaim: {
					claimName: `${tplName}-${podName}`,
				},
			});
		}
		if (templateVolumes.size > 0) {
			podSpec.volumes = [...templateVolumes.values()];
		}

		const labels: Record<string, string> = {
			...(template.metadata?.labels ?? {}),
			[REVISION_HASH_LABEL]: revisionName,
			[POD_NAME_LABEL]: podName,
			[POD_INDEX_LABEL]: String(ordinal),
		};

		try {
			const created = await ctx.api.corev1.createNamespacedPod({
				namespace,
				body: {
					apiVersion: "v1",
					kind: "Pod",
					metadata: {
						name: podName,
						namespace,
						labels,
						annotations: template.metadata?.annotations
							? { ...template.metadata.annotations }
							: undefined,
						ownerReferences: [this.controllerOwnerRef(sts, true)],
					},
					spec: podSpec,
				},
			});
			await this.events?.event(
				sts,
				"Normal",
				"SuccessfulCreate",
				`create Pod ${podName} in StatefulSet ${stsName} successful`,
			);
			return created;
		} catch (error) {
			if (isConflictError(error)) {
				return await ctx.api.corev1.readNamespacedPod({ name: podName, namespace });
			}
			throw error;
		}
	}
}
