import { retryConflicts } from "../../../../retry.js";
import { strategicMergePatch } from "../../../../apimachinery/pkg/util/strategicpatch/patch.js";
import { deepClone } from "../../../../deep-clone.js";
import type { Etcd } from "../../../../cluster/etcd.js";
import {
	StorageClassStore,
	Store,
	VolumeAttachmentStore,
} from "../../../../cluster/storage/index.js";
import type * as context from "../../../../go/context.js";
import { BadRequest, NotFound, UnsupportedMediaType } from "../../../errors.js";
import { filterByFields, parseFieldSelector } from "../../../fields.js";
import { filterByLabels, parseLabelSelector } from "../../../labels.js";
import { PatchStrategy } from "../../../patch.js";
import type {
	V1Status,
	V1StorageClass,
	V1StorageClassList,
	V1VolumeAttachment,
	V1VolumeAttachmentList,
} from "../../models/index.js";
import type {
	StorageV1Api as StorageV1ApiInterface,
	StorageV1ApiCreateStorageClassRequest,
	StorageV1ApiCreateVolumeAttachmentRequest,
	StorageV1ApiDeleteCollectionStorageClassRequest,
	StorageV1ApiDeleteCollectionVolumeAttachmentRequest,
	StorageV1ApiDeleteStorageClassRequest,
	StorageV1ApiDeleteVolumeAttachmentRequest,
	StorageV1ApiListStorageClassRequest,
	StorageV1ApiListVolumeAttachmentRequest,
	StorageV1ApiPatchStorageClassRequest,
	StorageV1ApiPatchVolumeAttachmentRequest,
	StorageV1ApiPatchVolumeAttachmentStatusRequest,
	StorageV1ApiReadStorageClassRequest,
	StorageV1ApiReadVolumeAttachmentRequest,
	StorageV1ApiReadVolumeAttachmentStatusRequest,
	StorageV1ApiReplaceStorageClassRequest,
	StorageV1ApiReplaceVolumeAttachmentRequest,
	StorageV1ApiReplaceVolumeAttachmentStatusRequest,
} from "../types/StorageV1Api.js";
import { rethrowApiErrors } from "./errors.js";
import { listResourceVersionOptions } from "./resource-version.js";
import { deleteResource } from "./delete.js";

export interface StorageV1ApiOptions {
	ctx: context.Context;
	etcd: Etcd;
}

export class StorageV1Api implements StorageV1ApiInterface {
	private readonly ctx: context.Context;
	private readonly storageClasses: Store<V1StorageClass>;
	private readonly volumeAttachments: Store<V1VolumeAttachment>;

	public constructor(options: StorageV1ApiOptions) {
		this.ctx = options.ctx;
		this.storageClasses = new StorageClassStore(this.ctx, options.etcd);
		this.volumeAttachments = new VolumeAttachmentStore(this.ctx, options.etcd);
	}

	public async createStorageClass(
		request: StorageV1ApiCreateStorageClassRequest,
	): Promise<V1StorageClass> {
		return await rethrowApiErrors(async () => await this.storageClasses.create(request.body));
	}

	public async deleteCollectionStorageClass(
		request: StorageV1ApiDeleteCollectionStorageClassRequest = {},
	): Promise<V1Status> {
		return await rethrowApiErrors(async () => {
			const list = await this.list(this.storageClasses, request);
			for (const item of list.items) {
				const name = item.metadata?.name;
				if (name) {
					await deleteResource(
						this.ctx,
						this.storageClasses,
						"StorageClass.storage.k8s.io",
						name,
						undefined,
						request,
					);
				}
			}
			return { status: "Success" };
		});
	}

	public async deleteStorageClass(
		request: StorageV1ApiDeleteStorageClassRequest,
	): Promise<V1StorageClass> {
		return await rethrowApiErrors(
			async () =>
				await deleteResource(
					this.ctx,
					this.storageClasses,
					"StorageClass.storage.k8s.io",
					request.name,
					undefined,
					request,
				),
		);
	}

	public async listStorageClass(
		request: StorageV1ApiListStorageClassRequest = {},
	): Promise<V1StorageClassList> {
		return await this.list(this.storageClasses, request);
	}

	public async patchStorageClass(
		request: StorageV1ApiPatchStorageClassRequest,
		options?: unknown,
	): Promise<V1StorageClass> {
		return await this.patchResource(
			this.storageClasses,
			"StorageClass.storage.k8s.io",
			request,
			options,
		);
	}

	public async readStorageClass(
		request: StorageV1ApiReadStorageClassRequest,
	): Promise<V1StorageClass> {
		return await rethrowApiErrors(async () => {
			const item = await this.storageClasses.get(request.name);
			if (!item) {
				throw new NotFound(`StorageClass.storage.k8s.io "${request.name}" not found`);
			}
			return item;
		});
	}

	public async replaceStorageClass(
		request: StorageV1ApiReplaceStorageClassRequest,
	): Promise<V1StorageClass> {
		return await this.replaceResource(this.storageClasses, request);
	}

	public async createVolumeAttachment(
		request: StorageV1ApiCreateVolumeAttachmentRequest,
	): Promise<V1VolumeAttachment> {
		return await rethrowApiErrors(async () => await this.volumeAttachments.create(request.body));
	}

	public async deleteCollectionVolumeAttachment(
		request: StorageV1ApiDeleteCollectionVolumeAttachmentRequest = {},
	): Promise<V1Status> {
		return await rethrowApiErrors(async () => {
			const list = await this.list(this.volumeAttachments, request);
			for (const item of list.items) {
				const name = item.metadata?.name;
				if (name) {
					await deleteResource(
						this.ctx,
						this.volumeAttachments,
						"VolumeAttachment.storage.k8s.io",
						name,
						undefined,
						request,
					);
				}
			}
			return { status: "Success" };
		});
	}

	public async deleteVolumeAttachment(
		request: StorageV1ApiDeleteVolumeAttachmentRequest,
	): Promise<V1VolumeAttachment> {
		return await rethrowApiErrors(
			async () =>
				await deleteResource(
					this.ctx,
					this.volumeAttachments,
					"VolumeAttachment.storage.k8s.io",
					request.name,
					undefined,
					request,
				),
		);
	}

	public async listVolumeAttachment(
		request: StorageV1ApiListVolumeAttachmentRequest = {},
	): Promise<V1VolumeAttachmentList> {
		return await this.list(this.volumeAttachments, request);
	}

	public async patchVolumeAttachment(
		request: StorageV1ApiPatchVolumeAttachmentRequest,
		options?: unknown,
	): Promise<V1VolumeAttachment> {
		return await this.patchResource(
			this.volumeAttachments,
			"VolumeAttachment.storage.k8s.io",
			request,
			options,
		);
	}

	public async patchVolumeAttachmentStatus(
		request: StorageV1ApiPatchVolumeAttachmentStatusRequest,
		options?: unknown,
	): Promise<V1VolumeAttachment> {
		return await rethrowApiErrors(async () => {
			validateMergePatchContentType(options);
			return await retryConflicts(this.ctx, async () => {
				const current = await this.volumeAttachments.get(request.name);
				if (!current) {
					throw new NotFound(`VolumeAttachment.storage.k8s.io "${request.name}" not found`);
				}
				validatePatchName(request.body, request.name);
				const patched = mergePatch(current, request.body);
				current.status = patched.status;
				return await this.volumeAttachments.update(request.name, current, {
					skipValidateUpdate: true,
				});
			});
		});
	}

	public async readVolumeAttachment(
		request: StorageV1ApiReadVolumeAttachmentRequest,
	): Promise<V1VolumeAttachment> {
		return await rethrowApiErrors(async () => {
			const item = await this.volumeAttachments.get(request.name);
			if (!item) {
				throw new NotFound(`VolumeAttachment.storage.k8s.io "${request.name}" not found`);
			}
			return item;
		});
	}

	public async readVolumeAttachmentStatus(
		request: StorageV1ApiReadVolumeAttachmentStatusRequest,
	): Promise<V1VolumeAttachment> {
		return await this.readVolumeAttachment(request);
	}

	public async replaceVolumeAttachment(
		request: StorageV1ApiReplaceVolumeAttachmentRequest,
	): Promise<V1VolumeAttachment> {
		return await this.replaceResource(this.volumeAttachments, request);
	}

	public async replaceVolumeAttachmentStatus(
		request: StorageV1ApiReplaceVolumeAttachmentStatusRequest,
	): Promise<V1VolumeAttachment> {
		return await rethrowApiErrors(async () => {
			const current = await this.volumeAttachments.get(request.name);
			if (!current) {
				throw new NotFound(`VolumeAttachment.storage.k8s.io "${request.name}" not found`);
			}
			current.status = request.body.status;
			return await this.volumeAttachments.update(request.name, current, {
				skipValidateUpdate: true,
			});
		});
	}

	private async list<T extends V1StorageClass | V1VolumeAttachment>(
		store: Store<T>,
		request: ListRequest,
	): Promise<{ metadata: { resourceVersion: string }; items: T[] }> {
		return await rethrowApiErrors(async () => {
			const selector = parseLabelSelector(request.labelSelector);
			const fieldSelector = parseFieldSelector(request.fieldSelector);
			const list = await store.listWithResourceVersion(
				undefined,
				listResourceVersionOptions(request),
			);
			return {
				metadata: {
					resourceVersion: list.resourceVersion,
				},
				items: filterByFields(filterByLabels(list.items, selector), fieldSelector),
			};
		});
	}

	private async replaceResource<T extends V1StorageClass | V1VolumeAttachment>(
		store: Store<T>,
		request: { name: string; body: T },
	): Promise<T> {
		return await rethrowApiErrors(async () => {
			const replace = async () => {
				request.body.metadata ??= {};
				request.body.metadata.name = request.name;
				return await store.update(request.name, request.body);
			};
			if (request.body.metadata?.resourceVersion) {
				return await replace();
			}
			return await retryConflicts(this.ctx, replace);
		});
	}

	private async patchResource<T extends V1StorageClass | V1VolumeAttachment>(
		store: Store<T>,
		kind: string,
		request: { name: string; body: unknown },
		options?: unknown,
	): Promise<T> {
		return await rethrowApiErrors(async () => {
			const patchStrategy = validateStoragePatchContentType(options);
			return await retryConflicts(this.ctx, async () => {
				const current = await store.get(request.name);
				if (!current) {
					throw new NotFound(`${kind} "${request.name}" not found`);
				}
				validatePatchName(request.body, request.name);
				const patched =
					patchStrategy === PatchStrategy.StrategicMergePatch
						? strategicMergePatch(current, request.body)
						: mergePatch(current, request.body);
				patched.metadata ??= {};
				patched.metadata.name = request.name;
				return await store.update(request.name, patched);
			});
		});
	}
}

interface ListRequest {
	_continue?: string;
	fieldSelector?: string;
	labelSelector?: string;
	resourceVersion?: string;
	resourceVersionMatch?: string;
}

type PatchObject = { [key: string]: PatchValue };
type PatchValue = PatchObject | PatchValue[] | string | number | boolean | null;

function validateMergePatchContentType(options: unknown): void {
	const contentType = getContentType(options);
	if (
		contentType !== PatchStrategy.MergePatch &&
		contentType !== PatchStrategy.StrategicMergePatch
	) {
		throw new UnsupportedMediaType(`Unsupported Media Type: ${contentType ?? ""}`);
	}
}

function validateStoragePatchContentType(options: unknown): PatchStrategy {
	const contentType = getContentType(options);
	if (
		contentType !== PatchStrategy.MergePatch &&
		contentType !== PatchStrategy.StrategicMergePatch
	) {
		throw new UnsupportedMediaType(`Unsupported Media Type: ${contentType ?? ""}`);
	}
	return contentType;
}

function getContentType(options: unknown): string | undefined {
	if (!isPatchObject(options) || !isPatchObject(options.headers)) {
		return undefined;
	}
	for (const [key, value] of Object.entries(options.headers)) {
		if (key.toLowerCase() === "content-type" && typeof value === "string") {
			return value.split(";")[0]?.trim();
		}
	}
	return undefined;
}

function validatePatchName(patch: unknown, name: string): void {
	if (!isPatchObject(patch) || !isPatchObject(patch.metadata)) {
		return;
	}
	const patchedName = patch.metadata.name;
	if (patchedName !== undefined && patchedName !== name) {
		throw new BadRequest(
			`the name of the object (${patchedName}) does not match the name on the URL (${name})`,
		);
	}
}

function mergePatch<T extends object>(target: T, patch: unknown): T {
	if (!isPatchObject(patch)) {
		throw new Error("Merge patch body must be an object");
	}
	return applyPatchObject(deepClone(target), patch);
}

function applyPatchObject<T extends object>(target: T, patch: PatchObject): T {
	const result = target as { [key: string]: unknown };
	for (const [key, value] of Object.entries(patch)) {
		if (value === null) {
			delete result[key];
			continue;
		}
		if (isPatchObject(value) && isPatchObject(result[key])) {
			result[key] = applyPatchObject(result[key], value);
			continue;
		}
		result[key] = deepClone(value);
	}
	return target;
}

function isPatchObject(value: unknown): value is PatchObject {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
