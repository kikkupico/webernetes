/*!
 * SPDX-License-Identifier: Apache-2.0
 */
import { Buffer } from "buffer";
import type {
	KubeClient,
	V1Container,
	V1KeyToPath,
	V1PersistentVolume,
	V1Pod,
	V1Volume,
} from "../../client/index.js";
import { isNotFoundError } from "../../client/errors.js";
import type { EventRecorder } from "../../client-go/tools/record/event.js";
import { extractFieldPathAsString } from "../../fieldpath/fieldpath.js";
import * as context from "../../go/context.js";
import * as time from "../../go/time.js";
import * as expansion from "../../third_party/forked/golang/expansion/index.js";
import {
	createVfsDir,
	createVfsFile,
	normalizeVfsPath,
	type VfsDir,
	type VirtualFileSystem,
} from "../cri/vfs.js";
import type { EnvVar, Mount } from "./container/runtime.js";
import { volumeNotReadyErrorMsg } from "./errors.js";

export interface MountedVolumeInfo {
	name: string;
	hostPath: string;
	readOnly: boolean;
	kind: "emptyDir" | "hostPath" | "configMap" | "secret" | "downwardAPI" | "projected" | "pvc";
	pvName?: string;
}

/** Not attached yet. The kubelet only waits for this: it is no event. */
class VolumeNotAttachedError extends Error {}

/** The claim cannot be turned into a volume, so there is nothing to mount yet. */
class ClaimProcessingError extends Error {
	constructor(namespace: string, claimName: string, reason: string) {
		super(`error processing PVC ${namespace}/${claimName}: ${reason}`);
	}
}

export function pvRequiresVolumeAttachment(pv: V1PersistentVolume): boolean {
	if (pv.spec?.hostPath || pv.spec?.local || pv.spec?.nfs) {
		return false;
	}
	return true;
}

export function pvAttacherName(pv: V1PersistentVolume): string {
	return pv.spec?.csi?.driver || "webernetes.io/csi";
}

export interface KubeletVolumeManagerOptions {
	nodeName: string;
	hostFs: VirtualFileSystem;
	pvVolumes: Map<string, VfsDir>;
	kubeClient: KubeClient;
	recorder: EventRecorder;
	enforceVolumeAttachments?: boolean;
}

export class KubeletVolumeManager {
	private readonly nodeName: string;
	private readonly hostFs: VirtualFileSystem;
	private readonly pvVolumes: Map<string, VfsDir>;
	private readonly kubeClient: KubeClient;
	private readonly recorder: EventRecorder;
	private readonly enforceVolumeAttachments: boolean;
	private readonly mountedByPod = new Map<string, Map<string, MountedVolumeInfo>>();
	private readonly activePods = new Map<string, V1Pod>();

	constructor(options: KubeletVolumeManagerOptions) {
		this.nodeName = options.nodeName;
		this.hostFs = options.hostFs;
		this.pvVolumes = options.pvVolumes;
		this.kubeClient = options.kubeClient;
		this.recorder = options.recorder;
		this.enforceVolumeAttachments = options.enforceVolumeAttachments ?? false;
	}

	private podVolumesBaseDir(podUID: string): string {
		return `/pods/${podUID}/volumes`;
	}

	getMountedVolumes(podUID: string): ReadonlyMap<string, MountedVolumeInfo> | undefined {
		return this.mountedByPod.get(podUID);
	}

	isPvMountedOnNode(pvName: string): boolean {
		for (const volMap of this.mountedByPod.values()) {
			for (const info of volMap.values()) {
				if (info.pvName === pvName) {
					return true;
				}
			}
		}
		return false;
	}

	async preparePodVolumes(ctx: context.Context, pod: V1Pod): Promise<Error | undefined> {
		const podUID = pod.metadata?.uid ?? "";
		const volumes = pod.spec?.volumes ?? [];
		if (!podUID || volumes.length === 0) {
			return undefined;
		}
		let podMounts = this.mountedByPod.get(podUID);
		if (!podMounts) {
			podMounts = new Map();
			this.mountedByPod.set(podUID, podMounts);
		}
		this.activePods.set(podUID, pod);

		for (const volume of volumes) {
			const [info, err] = await this.setupVolume(ctx, pod, podUID, volume);
			if (err || !info) {
				const reasonErr = err ?? new Error(`failed to set up volume "${volume.name}"`);
				if (reasonErr instanceof ClaimProcessingError) {
					void this.recorder.eventf(
						pod,
						"Warning",
						"FailedMount",
						"Unable to attach or mount volumes: unmounted volumes=[%s], unattached volumes=[], failed to process volumes=[%s]: %s",
						volume.name,
						volume.name,
						reasonErr.message,
					);
				} else if (!(reasonErr instanceof VolumeNotAttachedError)) {
					void this.recorder.eventf(
						pod,
						"Warning",
						"FailedMount",
						"MountVolume.SetUp failed for volume %q : %s",
						volume.name,
						reasonErr.message,
					);
				}
				return new Error(`${volumeNotReadyErrorMsg}: ${reasonErr.message}`, {
					cause: reasonErr,
				});
			}
			podMounts.set(volume.name, info);
		}
		return undefined;
	}

	async refreshActiveConfigVolumes(_ctx: context.Context): Promise<void> {
		for (const [podUID, pod] of this.activePods) {
			const podMounts = this.mountedByPod.get(podUID);
			if (!podMounts) {
				continue;
			}
			for (const volume of pod.spec?.volumes ?? []) {
				if (volume.configMap || volume.secret || volume.downwardAPI || volume.projected) {
					const [info, err] = await this.setupVolume(_ctx, pod, podUID, volume);
					if (!err && info) {
						podMounts.set(volume.name, info);
					}
				}
			}
		}
	}

	cleanupPodVolumes(podUID: string): void {
		this.activePods.delete(podUID);
		this.mountedByPod.delete(podUID);
		const podRoot = `/pods/${podUID}`;
		this.hostFs.unmountPrefix(podRoot);
		this.hostFs.delete(podRoot, true);
	}

	cleanupOrphanedPodVolumes(
		possiblyRunningPods: ReadonlySet<string>,
		runningRuntimeUids: ReadonlySet<string>,
	): void {
		for (const uid of [...this.mountedByPod.keys()]) {
			if (!possiblyRunningPods.has(uid) && !runningRuntimeUids.has(uid)) {
				this.cleanupPodVolumes(uid);
			}
		}
	}

	buildContainerMounts(
		pod: V1Pod,
		container: V1Container,
		envs: readonly EnvVar[],
	): [mounts: Mount[] | undefined, err: Error | undefined] {
		const volumeMounts = container.volumeMounts ?? [];
		if (volumeMounts.length === 0) {
			return [[], undefined];
		}
		const podUID = pod.metadata?.uid ?? "";
		const podMounts = this.mountedByPod.get(podUID);
		const envMap = new Map(envs.map((e) => [e.name, e.value]));
		const mappingFunc = expansion.mappingFuncFor(envMap);
		const mounts: Mount[] = [];

		for (const vm of volumeMounts) {
			const mounted = podMounts?.get(vm.name);
			if (!mounted) {
				return [undefined, new Error(`volume "${vm.name}" not found in pod volumes`)];
			}
			if (vm.subPath && vm.subPathExpr) {
				return [
					undefined,
					new Error(`volumeMount "${vm.name}" cannot specify both subPath and subPathExpr`),
				];
			}
			let subPath = vm.subPath ?? "";
			if (vm.subPathExpr) {
				subPath = expansion.expand(vm.subPathExpr, mappingFunc);
			}
			let hostPath = mounted.hostPath;
			if (subPath.length > 0) {
				if (subPath.startsWith("/") || subPath.split("/").includes("..")) {
					return [
						undefined,
						new Error(
							`error preparing subPath "${subPath}" for volume "${vm.name}": invalid subPath`,
						),
					];
				}
				hostPath = normalizeVfsPath(`${mounted.hostPath}/${subPath}`);
				if (!this.hostFs.exists(hostPath) && !mounted.readOnly) {
					this.hostFs.mkdir(hostPath, true);
				}
			}
			mounts.push({
				name: vm.name,
				containerPath: vm.mountPath,
				hostPath,
				readOnly: Boolean(vm.readOnly) || mounted.readOnly,
				recursiveReadOnly: false,
				selinuxRelabel: false,
			});
		}

		return [mounts, undefined];
	}

	private async setupVolume(
		ctx: context.Context,
		pod: V1Pod,
		podUID: string,
		volume: V1Volume,
	): Promise<[info: MountedVolumeInfo | undefined, err: Error | undefined]> {
		const namespace = pod.metadata?.namespace ?? "default";
		const baseDir = this.podVolumesBaseDir(podUID);

		if (volume.hostPath) {
			const rawPath = volume.hostPath.path;
			const hostPath = normalizeVfsPath(rawPath);
			const type = volume.hostPath.type ?? "";
			switch (type) {
				case "":
				case "DirectoryOrCreate":
					if (!this.hostFs.exists(hostPath)) {
						this.hostFs.mkdir(hostPath, true);
					}
					break;
				case "Directory":
					if (!this.hostFs.isDirectory(hostPath)) {
						return [
							undefined,
							new Error(`hostPath type check failed: ${rawPath} is not a directory`),
						];
					}
					break;
				case "FileOrCreate":
					if (!this.hostFs.exists(hostPath)) {
						this.hostFs.write(hostPath, "");
					}
					break;
				case "File":
					if (!this.hostFs.isFile(hostPath)) {
						return [undefined, new Error(`hostPath type check failed: ${rawPath} is not a file`)];
					}
					break;
				default:
					if (!this.hostFs.exists(hostPath)) {
						this.hostFs.mkdir(hostPath, true);
					}
					break;
			}
			return [{ name: volume.name, hostPath, readOnly: false, kind: "hostPath" }, undefined];
		}

		if (volume.configMap) {
			const hostPath = `${baseDir}/kubernetes.io~configmap/${volume.name}`;
			const dir = this.hostFs.mkdir(hostPath, true);
			const [files, err] = await this.collectConfigMapFiles(
				namespace,
				volume.configMap.name ?? "",
				volume.configMap.items,
				Boolean(volume.configMap.optional),
				volume.configMap.defaultMode ?? 0o644,
			);
			if (err || !files) {
				return [undefined, err];
			}
			syncDirFilesInPlace(dir, files);
			return [{ name: volume.name, hostPath, readOnly: true, kind: "configMap" }, undefined];
		}

		if (volume.secret) {
			const hostPath = `${baseDir}/kubernetes.io~secret/${volume.name}`;
			const dir = this.hostFs.mkdir(hostPath, true);
			const [files, err] = await this.collectSecretFiles(
				namespace,
				volume.secret.secretName ?? "",
				volume.secret.items,
				Boolean(volume.secret.optional),
				volume.secret.defaultMode ?? 0o644,
			);
			if (err || !files) {
				return [undefined, err];
			}
			syncDirFilesInPlace(dir, files);
			return [{ name: volume.name, hostPath, readOnly: true, kind: "secret" }, undefined];
		}

		if (volume.downwardAPI) {
			const hostPath = `${baseDir}/kubernetes.io~downward-api/${volume.name}`;
			const dir = this.hostFs.mkdir(hostPath, true);
			const files = this.collectDownwardAPIFiles(
				pod,
				volume.downwardAPI.items ?? [],
				volume.downwardAPI.defaultMode ?? 0o644,
			);
			syncDirFilesInPlace(dir, files);
			return [{ name: volume.name, hostPath, readOnly: true, kind: "downwardAPI" }, undefined];
		}

		if (volume.projected) {
			const hostPath = `${baseDir}/kubernetes.io~projected/${volume.name}`;
			const dir = this.hostFs.mkdir(hostPath, true);
			const defaultMode = volume.projected.defaultMode ?? 0o644;
			const merged = new Map<string, { content: string; mode: number }>();
			for (const src of volume.projected.sources ?? []) {
				if (src.configMap) {
					const [files, err] = await this.collectConfigMapFiles(
						namespace,
						src.configMap.name ?? "",
						src.configMap.items,
						Boolean(src.configMap.optional),
						defaultMode,
					);
					if (err || !files) {
						return [undefined, err];
					}
					for (const [k, v] of files) {
						merged.set(k, v);
					}
				}
				if (src.secret) {
					const [files, err] = await this.collectSecretFiles(
						namespace,
						src.secret.name ?? "",
						src.secret.items,
						Boolean(src.secret.optional),
						defaultMode,
					);
					if (err || !files) {
						return [undefined, err];
					}
					for (const [k, v] of files) {
						merged.set(k, v);
					}
				}
				if (src.downwardAPI) {
					const files = this.collectDownwardAPIFiles(pod, src.downwardAPI.items ?? [], defaultMode);
					for (const [k, v] of files) {
						merged.set(k, v);
					}
				}
				if (src.serviceAccountToken) {
					merged.set(src.serviceAccountToken.path, {
						content: "webernetes-simulated-sa-token",
						mode: defaultMode,
					});
				}
			}
			syncDirFilesInPlace(dir, merged);
			return [{ name: volume.name, hostPath, readOnly: true, kind: "projected" }, undefined];
		}

		if (volume.persistentVolumeClaim) {
			const claimName = volume.persistentVolumeClaim.claimName;
			let pvc;
			try {
				pvc = await this.kubeClient.corev1.readNamespacedPersistentVolumeClaim({
					name: claimName,
					namespace,
				});
			} catch (error) {
				if (isNotFoundError(error)) {
					return [
						undefined,
						new ClaimProcessingError(
							namespace,
							claimName,
							`failed to fetch PVC from API server: persistentvolumeclaims "${claimName}" not found`,
						),
					];
				}
				return [undefined, error instanceof Error ? error : new Error(String(error))];
			}
			const pvName = pvc.spec?.volumeName;
			if (pvc.status?.phase !== "Bound" || !pvName) {
				return [undefined, new ClaimProcessingError(namespace, claimName, "PVC is not bound")];
			}
			let pv;
			try {
				pv = await this.kubeClient.corev1.readPersistentVolume({ name: pvName });
			} catch (error) {
				if (isNotFoundError(error)) {
					return [
						undefined,
						new ClaimProcessingError(
							namespace,
							claimName,
							`failed to fetch PV ${pvName} from API server: persistentvolumes "${pvName}" not found`,
						),
					];
				}
				return [undefined, error instanceof Error ? error : new Error(String(error))];
			}

			if (this.enforceVolumeAttachments && pvRequiresVolumeAttachment(pv)) {
				const attached = await this.waitForVolumeAttachment(ctx, pvName);
				if (!attached) {
					return [
						undefined,
						new VolumeNotAttachedError(
							`volume "${pvName}" is not yet attached to node "${this.nodeName}" via VolumeAttachment`,
						),
					];
				}
			}

			const isReadOnlyOnly =
				(pv.spec?.accessModes ?? []).length > 0 &&
				(pv.spec?.accessModes ?? []).every((m) => m === "ReadOnlyMany");
			const readOnly = Boolean(volume.persistentVolumeClaim.readOnly) || isReadOnlyOnly;

			if (pv.spec?.hostPath) {
				const hp = normalizeVfsPath(pv.spec.hostPath.path);
				if (!this.hostFs.exists(hp)) {
					this.hostFs.mkdir(hp, true);
				}
				return [{ name: volume.name, hostPath: hp, readOnly, kind: "pvc", pvName }, undefined];
			}
			if (pv.spec?.local) {
				const lp = normalizeVfsPath(pv.spec.local.path);
				if (!this.hostFs.exists(lp)) {
					this.hostFs.mkdir(lp, true);
				}
				return [{ name: volume.name, hostPath: lp, readOnly, kind: "pvc", pvName }, undefined];
			}

			let pvDir = this.pvVolumes.get(pvName);
			if (!pvDir) {
				pvDir = createVfsDir();
				this.pvVolumes.set(pvName, pvDir);
			}
			const mountHostPath = `${baseDir}/kubernetes.io~pv/${pvName}`;
			this.hostFs.mkdir(`${baseDir}/kubernetes.io~pv`, true);
			this.hostFs.bindMount(mountHostPath, pvDir, false);
			return [
				{ name: volume.name, hostPath: mountHostPath, readOnly, kind: "pvc", pvName },
				undefined,
			];
		}

		// Default / emptyDir (also gracefully handles emptyDir or unrecognized inline volumes as emptyDir)
		const hostPath = `${baseDir}/kubernetes.io~empty-dir/${volume.name}`;
		this.hostFs.mkdir(hostPath, true);
		return [{ name: volume.name, hostPath, readOnly: false, kind: "emptyDir" }, undefined];
	}

	private async waitForVolumeAttachment(ctx: context.Context, pvName: string): Promise<boolean> {
		for (let attempt = 0; attempt < 6; attempt++) {
			const list = await this.kubeClient.storagev1.listVolumeAttachment();
			const attachedHere = list.items.some(
				(va) =>
					!va.metadata?.deletionTimestamp &&
					va.spec.nodeName === this.nodeName &&
					va.spec.source.persistentVolumeName === pvName &&
					va.status?.attached === true,
			);
			if (attachedHere) {
				return true;
			}
			if (attempt < 5) {
				await time.after(ctx, 40).receive();
				if (ctx.err()) {
					return false;
				}
			}
		}
		return false;
	}

	private async collectConfigMapFiles(
		namespace: string,
		name: string,
		items: V1KeyToPath[] | undefined,
		optional: boolean,
		defaultMode: number,
	): Promise<
		[files: Map<string, { content: string; mode: number }> | undefined, err: Error | undefined]
	> {
		const files = new Map<string, { content: string; mode: number }>();
		if (!name) {
			return [undefined, new Error("configMap volume source requires name")];
		}
		let cm;
		try {
			cm = await this.kubeClient.corev1.readNamespacedConfigMap({ name, namespace });
		} catch (error) {
			if (isNotFoundError(error)) {
				if (optional) {
					return [files, undefined];
				}
				return [undefined, new Error(`configmap "${name}" not found`)];
			}
			return [undefined, error instanceof Error ? error : new Error(String(error))];
		}
		const allData = new Map<string, string>();
		for (const [k, v] of Object.entries(cm.data ?? {})) {
			allData.set(k, v);
		}
		for (const [k, b64] of Object.entries(cm.binaryData ?? {})) {
			allData.set(k, Buffer.from(b64, "base64").toString("utf8"));
		}
		if (items && items.length > 0) {
			for (const item of items) {
				if (!allData.has(item.key)) {
					if (optional) {
						continue;
					}
					return [
						undefined,
						new Error(`configmap references non-existent config key: ${item.key}`),
					];
				}
				if (item.path.startsWith("/") || item.path.split("/").includes("..")) {
					return [undefined, new Error(`invalid item path "${item.path}"`)];
				}
				files.set(item.path, {
					content: allData.get(item.key) ?? "",
					mode: item.mode ?? defaultMode,
				});
			}
		} else {
			for (const [k, v] of allData) {
				files.set(k, { content: v, mode: defaultMode });
			}
		}
		return [files, undefined];
	}

	private async collectSecretFiles(
		namespace: string,
		name: string,
		items: V1KeyToPath[] | undefined,
		optional: boolean,
		defaultMode: number,
	): Promise<
		[files: Map<string, { content: string; mode: number }> | undefined, err: Error | undefined]
	> {
		const files = new Map<string, { content: string; mode: number }>();
		if (!name) {
			return [undefined, new Error("secret volume source requires secretName")];
		}
		let secret;
		try {
			secret = await this.kubeClient.corev1.readNamespacedSecret({ name, namespace });
		} catch (error) {
			if (isNotFoundError(error)) {
				if (optional) {
					return [files, undefined];
				}
				return [undefined, new Error(`secret "${name}" not found`)];
			}
			return [undefined, error instanceof Error ? error : new Error(String(error))];
		}
		const allData = new Map<string, string>();
		for (const [k, b64] of Object.entries(secret.data ?? {})) {
			allData.set(k, Buffer.from(b64, "base64").toString("utf8"));
		}
		if (items && items.length > 0) {
			for (const item of items) {
				if (!allData.has(item.key)) {
					if (optional) {
						continue;
					}
					return [undefined, new Error(`references non-existent secret key: ${item.key}`)];
				}
				if (item.path.startsWith("/") || item.path.split("/").includes("..")) {
					return [undefined, new Error(`invalid item path "${item.path}"`)];
				}
				files.set(item.path, {
					content: allData.get(item.key) ?? "",
					mode: item.mode ?? defaultMode,
				});
			}
		} else {
			for (const [k, v] of allData) {
				files.set(k, { content: v, mode: defaultMode });
			}
		}
		return [files, undefined];
	}

	private collectDownwardAPIFiles(
		pod: V1Pod,
		items: Array<{
			path: string;
			mode?: number;
			fieldRef?: { fieldPath: string };
		}>,
		defaultMode: number,
	): Map<string, { content: string; mode: number }> {
		const files = new Map<string, { content: string; mode: number }>();
		for (const item of items) {
			if (!item.fieldRef?.fieldPath) {
				continue;
			}
			const [val, err] = extractFieldPathAsString(pod, item.fieldRef.fieldPath);
			if (!err) {
				files.set(item.path, { content: val, mode: item.mode ?? defaultMode });
			}
		}
		return files;
	}
}

/**
 * Updates `dir` to match `desiredFiles` (supporting nested relative paths like
 * `sub/app.conf`). Replaces file nodes with fresh `VfsFile` instances when
 * contents change so directory mounts observe live updates while single-file
 * `subPath` bind mounts remain pinned to the original `VfsFile` node (matching
 * Kubernetes symlink swap semantics).
 */
function syncDirFilesInPlace(
	dir: VfsDir,
	desiredFiles: ReadonlyMap<string, { content: string; mode: number }>,
): void {
	const topLevelKeep = new Set<string>();
	const subdirsFiles = new Map<string, Map<string, { content: string; mode: number }>>();

	for (const [relPath, spec] of desiredFiles) {
		const clean = relPath.replace(/^\/+/, "");
		if (!clean) {
			continue;
		}
		const slashIdx = clean.indexOf("/");
		if (slashIdx === -1) {
			topLevelKeep.add(clean);
			const existing = dir.entries.get(clean);
			if (existing?.kind === "file" && existing.content === spec.content) {
				existing.mode = spec.mode;
			} else {
				dir.entries.set(clean, createVfsFile(spec.content, spec.mode));
			}
		} else {
			const head = clean.slice(0, slashIdx);
			const tail = clean.slice(slashIdx + 1);
			topLevelKeep.add(head);
			let bucket = subdirsFiles.get(head);
			if (!bucket) {
				bucket = new Map();
				subdirsFiles.set(head, bucket);
			}
			bucket.set(tail, spec);
		}
	}

	for (const [subdirName, childMap] of subdirsFiles) {
		let subdir = dir.entries.get(subdirName);
		if (!subdir || subdir.kind !== "dir") {
			subdir = createVfsDir();
			dir.entries.set(subdirName, subdir);
		}
		syncDirFilesInPlace(subdir, childMap);
	}

	for (const existingKey of [...dir.entries.keys()]) {
		if (!topLevelKeep.has(existingKey)) {
			dir.entries.delete(existingKey);
		}
	}
}
