/*!
 * SPDX-License-Identifier: Apache-2.0
 */
import * as k8s from "../../client/index.js";
import { isConflictError, isNotFoundError } from "../../client/errors.js";
import type { EventRecorder } from "../../client-go/tools/record/event.js";
import { new32a } from "../../fnv.js";
import { Channel, select } from "../../go/channel.js";
import * as time from "../../go/time.js";
import { retryConflicts } from "../../retry.js";
import type { ProcessContext } from "../cri/index.js";
import { EventRecorderImpl } from "../events.js";
import { pvAttacherName, pvRequiresVolumeAttachment } from "../kubelet/volume-manager.js";
import { BaseImage } from "./base.js";

function fnvHex(input: string): string {
	const h = new32a();
	h.write(input);
	return h.sum32().toString(16).padStart(8, "0");
}

function attachmentName(attacher: string, pvName: string, nodeName: string): string {
	return `csi-${fnvHex(`${attacher}/${pvName}/${nodeName}`)}${fnvHex(`${nodeName}:${pvName}:${attacher}`)}`;
}

function isSingleNodeExclusivePv(pv: k8s.V1PersistentVolume): boolean {
	const modes = pv.spec?.accessModes ?? [];
	if (modes.length === 0) {
		return false;
	}
	return modes.every((m) => m === "ReadWriteOnce" || m === "ReadWriteOncePod");
}

export class AttachDetachController extends BaseImage {
	static readonly imageName = "webernetes/attach-detach-controller";
	static readonly imageVersion = "1.0";

	readonly defaultCommand = ["attach-detach-controller"];

	private events: EventRecorder | undefined;
	private podInformer: k8s.Informer<k8s.V1Pod> | undefined;
	private pvcInformer: k8s.Informer<k8s.V1PersistentVolumeClaim> | undefined;
	private pvInformer: k8s.Informer<k8s.V1PersistentVolume> | undefined;
	private vaInformer: k8s.Informer<k8s.V1VolumeAttachment> | undefined;
	private readonly trigger = new Channel<void>(1);
	private readonly multiAttachWarned = new Set<string>();

	override async exec(ctx: ProcessContext, argv: readonly string[]): Promise<number> {
		if (argv[0] !== "attach-detach-controller") {
			return await super.exec(ctx, argv);
		}
		this.events = new EventRecorderImpl({
			ctx,
			api: ctx.api.corev1,
			component: "attachdetach-controller",
			timestampFormat: "eventTime",
		});

		const nudge = () => {
			this.trigger.trySend(undefined);
		};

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
		this.pvInformer = k8s.makeInformer(
			ctx.kubeConfig,
			"/api/v1/persistentvolumes",
			async () => await ctx.api.corev1.listPersistentVolume(),
		);
		this.vaInformer = k8s.makeInformer(
			ctx.kubeConfig,
			"/apis/storage.k8s.io/v1/volumeattachments",
			async () => await ctx.api.storagev1.listVolumeAttachment(),
		);

		const bindNudge = <T extends k8s.KubernetesObject>(inf: k8s.Informer<T>) => {
			inf.on("add", nudge);
			inf.on("update", nudge);
			inf.on("delete", nudge);
		};
		bindNudge(this.podInformer);
		bindNudge(this.pvcInformer);
		bindNudge(this.pvInformer);
		bindNudge(this.vaInformer);

		await this.podInformer.start();
		await this.pvcInformer.start();
		await this.pvInformer.start();
		await this.vaInformer.start();
		nudge();

		const workerPromise = this.workerLoop(ctx);
		try {
			return await ctx.waitUntilKilled();
		} finally {
			this.trigger.close();
			await this.podInformer.stop();
			await this.pvcInformer.stop();
			await this.pvInformer.stop();
			await this.vaInformer.stop();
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
				await this.reconcile(ctx);
			} catch {
				await time.after(ctx, 50).receive();
			}
		}
	}

	private async reconcile(ctx: ProcessContext): Promise<void> {
		const [podsRes, pvcsRes, pvsRes, vasRes] = await Promise.all([
			ctx.api.corev1.listPodForAllNamespaces(),
			ctx.api.corev1.listPersistentVolumeClaimForAllNamespaces(),
			ctx.api.corev1.listPersistentVolume(),
			ctx.api.storagev1.listVolumeAttachment(),
		]);

		const pvcByKey = new Map(
			pvcsRes.items.map((pvc) => [
				`${pvc.metadata?.namespace ?? "default"}/${pvc.metadata?.name ?? ""}`,
				pvc,
			]),
		);
		const pvByName = new Map(
			pvsRes.items
				.filter((pv) => Boolean(pv.metadata?.name))
				.map((pv) => [pv.metadata?.name ?? "", pv]),
		);

		// Map `${pvName}@${nodeName}` -> pods requesting attachment on that node.
		const desiredAttachments = new Map<
			string,
			{ pv: k8s.V1PersistentVolume; pvName: string; nodeName: string; pods: k8s.V1Pod[] }
		>();

		for (const pod of podsRes.items) {
			const nodeName = pod.spec?.nodeName;
			const phase = pod.status?.phase;
			if (!nodeName || phase === "Succeeded" || phase === "Failed") {
				continue;
			}
			const podNs = pod.metadata?.namespace ?? "default";
			for (const vol of pod.spec?.volumes ?? []) {
				const claimName = vol.persistentVolumeClaim?.claimName;
				if (!claimName) {
					continue;
				}
				const pvc = pvcByKey.get(`${podNs}/${claimName}`);
				const pvName = pvc?.spec?.volumeName;
				if (!pvc || pvc.status?.phase !== "Bound" || !pvName) {
					continue;
				}
				const pv = pvByName.get(pvName);
				if (!pv || pv.metadata?.deletionTimestamp || !pvRequiresVolumeAttachment(pv)) {
					continue;
				}
				const key = `${pvName}@${nodeName}`;
				let entry = desiredAttachments.get(key);
				if (!entry) {
					entry = { pv, pvName, nodeName, pods: [] };
					desiredAttachments.set(key, entry);
				}
				entry.pods.push(pod);
			}
		}

		// 1. Detach (delete) VolumeAttachments that are no longer desired by any active pod.
		const activeVasByPv = new Map<string, k8s.V1VolumeAttachment[]>();
		for (const va of vasRes.items) {
			const vaName = va.metadata?.name;
			const pvName = va.spec.source.persistentVolumeName;
			const nodeName = va.spec.nodeName;
			if (!vaName || !pvName) {
				continue;
			}
			const key = `${pvName}@${nodeName}`;
			if (!desiredAttachments.has(key)) {
				try {
					await ctx.api.storagev1.deleteVolumeAttachment({ name: vaName });
				} catch (error) {
					if (!isNotFoundError(error)) {
						throw error;
					}
				}
				continue;
			}
			let list = activeVasByPv.get(pvName);
			if (!list) {
				list = [];
				activeVasByPv.set(pvName, list);
			}
			list.push(va);
		}

		// 2. Create and mark attached any desired VolumeAttachments (enforcing RWO single-node exclusivity).
		for (const [key, desired] of desiredAttachments) {
			const { pv, pvName, nodeName, pods } = desired;
			const existingForPv = activeVasByPv.get(pvName) ?? [];
			const attachedElsewhere = existingForPv.find((va) => va.spec.nodeName !== nodeName);
			if (isSingleNodeExclusivePv(pv) && attachedElsewhere) {
				if (!this.multiAttachWarned.has(key)) {
					this.multiAttachWarned.add(key);
					for (const pod of pods) {
						await this.events?.event(
							pod,
							"Warning",
							"FailedAttachVolume",
							`Multi-Attach error for volume "${pvName}" Volume is already exclusively attached to node "${attachedElsewhere.spec.nodeName}" and can't be attached to another`,
						);
					}
				}
				continue;
			}
			this.multiAttachWarned.delete(key);

			const attacher = pvAttacherName(pv);
			const vaName = attachmentName(attacher, pvName, nodeName);
			let va = existingForPv.find((item) => item.metadata?.name === vaName);
			if (!va) {
				try {
					va = await ctx.api.storagev1.createVolumeAttachment({
						body: {
							apiVersion: "storage.k8s.io/v1",
							kind: "VolumeAttachment",
							metadata: { name: vaName },
							spec: {
								attacher,
								nodeName,
								source: { persistentVolumeName: pvName },
							},
						},
					});
					let list = activeVasByPv.get(pvName);
					if (!list) {
						list = [];
						activeVasByPv.set(pvName, list);
					}
					list.push(va);
				} catch (error) {
					if (isConflictError(error)) {
						va = await ctx.api.storagev1.readVolumeAttachment({ name: vaName });
					} else {
						throw error;
					}
				}
			}

			if (va && va.status?.attached !== true) {
				await retryConflicts(ctx, async () => {
					const latest = await ctx.api.storagev1.readVolumeAttachment({ name: vaName });
					latest.status = {
						...latest.status,
						attached: true,
					};
					await ctx.api.storagev1.replaceVolumeAttachmentStatus({
						name: vaName,
						body: latest,
					});
				});
			}
		}
	}
}
