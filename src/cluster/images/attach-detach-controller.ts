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
import { getCluster } from "../context.js";
import type { ProcessContext } from "../cri/index.js";
import { EventRecorderImpl } from "../events.js";
import { pvAttacherName, pvRequiresVolumeAttachment } from "../kubelet/volume-manager.js";
import { isNodeReady } from "../../util/node/node.js";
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

function notRunning(statuses: readonly k8s.V1ContainerStatus[] | undefined): boolean {
	return (statuses ?? []).every((s) => s.state?.terminated || s.state?.waiting);
}

// Models pkg/volume/util/util.go IsPodTerminated. A pod left Terminating on a dead
// node still has its containers down as running, so it keeps its volume there.
function isPodTerminated(pod: k8s.V1Pod): boolean {
	const status = pod.status;
	return (
		status?.phase === "Failed" ||
		status?.phase === "Succeeded" ||
		(pod.metadata?.deletionTimestamp !== undefined && notRunning(status?.containerStatuses))
	);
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
	/** `${pvName}@${nodeName}` -> when its volume was first no longer wanted there (ms). */
	private readonly detachRequestedAt = new Map<string, number>();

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
			await this.podInformer.stop();
			await this.pvcInformer.stop();
			await this.pvInformer.stop();
			await this.vaInformer.stop();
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
				const waitingForUnmount = await this.reconcile(ctx);
				if (waitingForUnmount) {
					// An unmount is nothing the API reports, so look again, as the real reconciler loop does.
					await time.after(ctx, 100).receive();
					if (!ctx.err()) {
						this.trigger.trySend(undefined);
					}
				}
			} catch {
				await time.after(ctx, 50).receive();
			}
		}
	}

	// Models pkg/controller/volume/attachdetach/reconciler: a volume is detached once
	// the node has unmounted it. A node that is not Ready gets a limited time to, and
	// none at all if someone has tainted it out-of-service.
	private async safeToDetach(
		ctx: ProcessContext,
		key: string,
		pvName: string,
		nodeName: string,
	): Promise<boolean> {
		const cluster = getCluster(ctx);
		const now = cluster.clock.nowMs();
		const requestedAt = this.detachRequestedAt.get(key) ?? now;
		this.detachRequestedAt.set(key, requestedAt);
		const server = cluster.servers.find((s) => s.name === nodeName);
		if (!server?.kubelet.volumeManager.isPvMountedOnNode(pvName)) {
			return true;
		}
		let node: k8s.V1Node;
		try {
			node = await ctx.api.corev1.readNode({ name: nodeName });
		} catch (error) {
			if (isNotFoundError(error)) {
				return now - requestedAt > cluster.maxWaitForVolumeUnmountMs;
			}
			throw error;
		}
		if (node.spec?.taints?.some((t) => t.key === "node.kubernetes.io/out-of-service")) {
			return true;
		}
		return !isNodeReady(node) && now - requestedAt > cluster.maxWaitForVolumeUnmountMs;
	}

	/** Returns whether a volume is waiting to be unmounted before it can be detached. */
	private async reconcile(ctx: ProcessContext): Promise<boolean> {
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
			if (!nodeName || isPodTerminated(pod)) {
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
		let waitingForUnmount = false;
		const activeVasByPv = new Map<string, k8s.V1VolumeAttachment[]>();
		for (const va of vasRes.items) {
			const vaName = va.metadata?.name;
			const pvName = va.spec.source.persistentVolumeName;
			const nodeName = va.spec.nodeName;
			if (!vaName || !pvName) {
				continue;
			}
			const key = `${pvName}@${nodeName}`;
			if (desiredAttachments.has(key)) {
				this.detachRequestedAt.delete(key);
			} else if (!(await this.safeToDetach(ctx, key, pvName, nodeName))) {
				waitingForUnmount = true;
			} else {
				this.detachRequestedAt.delete(key);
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
					const usedBy = [...desiredAttachments.values()]
						.filter((other) => other.pvName === pvName && other.nodeName !== nodeName)
						.flatMap((other) => other.pods);
					// All of them are in the claim's namespace, since a volume has one claim.
					const why =
						usedBy.length > 0
							? `Volume is already used by pod(s) ${usedBy.map((pod) => pod.metadata?.name).join(", ")}`
							: "Volume is already exclusively attached to one node and can't be attached to another";
					for (const pod of pods) {
						await this.events?.event(
							pod,
							"Warning",
							"FailedAttachVolume",
							`Multi-Attach error for volume "${pvName}" ${why}`,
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
				for (const pod of pods) {
					// The trailing space is Kubernetes' own.
					await this.events?.event(
						pod,
						"Normal",
						"SuccessfulAttachVolume",
						`AttachVolume.Attach succeeded for volume "${pvName}" `,
					);
				}
			}
		}
		return waitingForUnmount;
	}
}
