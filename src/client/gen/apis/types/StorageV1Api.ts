import type {
	V1DeleteOptions,
	V1Status,
	V1StorageClass,
	V1StorageClassList,
	V1VolumeAttachment,
	V1VolumeAttachmentList,
} from "../../models/index.js";

interface ListRequest {
	pretty?: string;
	allowWatchBookmarks?: boolean;
	_continue?: string;
	fieldSelector?: string;
	labelSelector?: string;
	limit?: number;
	resourceVersion?: string;
	resourceVersionMatch?: string;
	sendInitialEvents?: boolean;
	timeoutSeconds?: number;
	watch?: boolean;
}

interface DeleteRequest {
	pretty?: string;
	dryRun?: string;
	gracePeriodSeconds?: number;
	ignoreStoreReadErrorWithClusterBreakingPotential?: boolean;
	orphanDependents?: boolean;
	propagationPolicy?: string;
	body?: V1DeleteOptions;
}

interface WriteRequest {
	pretty?: string;
	dryRun?: string;
	fieldManager?: string;
	fieldValidation?: string;
}

interface PatchRequest extends WriteRequest {
	force?: boolean;
}

export interface StorageV1ApiCreateStorageClassRequest extends WriteRequest {
	body: V1StorageClass;
}

export interface StorageV1ApiDeleteCollectionStorageClassRequest
	extends ListRequest, DeleteRequest {}

export interface StorageV1ApiDeleteStorageClassRequest extends DeleteRequest {
	name: string;
}

export interface StorageV1ApiListStorageClassRequest extends ListRequest {}

export interface StorageV1ApiPatchStorageClassRequest extends PatchRequest {
	name: string;
	body: unknown;
}

export interface StorageV1ApiReadStorageClassRequest {
	name: string;
	pretty?: string;
}

export interface StorageV1ApiReplaceStorageClassRequest extends WriteRequest {
	name: string;
	body: V1StorageClass;
}

export interface StorageV1ApiCreateVolumeAttachmentRequest extends WriteRequest {
	body: V1VolumeAttachment;
}

export interface StorageV1ApiDeleteCollectionVolumeAttachmentRequest
	extends ListRequest, DeleteRequest {}

export interface StorageV1ApiDeleteVolumeAttachmentRequest extends DeleteRequest {
	name: string;
}

export interface StorageV1ApiListVolumeAttachmentRequest extends ListRequest {}

export interface StorageV1ApiPatchVolumeAttachmentRequest extends PatchRequest {
	name: string;
	body: unknown;
}

export interface StorageV1ApiPatchVolumeAttachmentStatusRequest extends PatchRequest {
	name: string;
	body: unknown;
}

export interface StorageV1ApiReadVolumeAttachmentRequest {
	name: string;
	pretty?: string;
}

export interface StorageV1ApiReadVolumeAttachmentStatusRequest {
	name: string;
	pretty?: string;
}

export interface StorageV1ApiReplaceVolumeAttachmentRequest extends WriteRequest {
	name: string;
	body: V1VolumeAttachment;
}

export interface StorageV1ApiReplaceVolumeAttachmentStatusRequest extends WriteRequest {
	name: string;
	body: V1VolumeAttachment;
}

export interface StorageV1Api {
	createStorageClass(
		request: StorageV1ApiCreateStorageClassRequest,
		options?: unknown,
	): Promise<V1StorageClass>;
	deleteCollectionStorageClass(
		request?: StorageV1ApiDeleteCollectionStorageClassRequest,
		options?: unknown,
	): Promise<V1Status>;
	deleteStorageClass(
		request: StorageV1ApiDeleteStorageClassRequest,
		options?: unknown,
	): Promise<V1StorageClass>;
	listStorageClass(
		request?: StorageV1ApiListStorageClassRequest,
		options?: unknown,
	): Promise<V1StorageClassList>;
	patchStorageClass(
		request: StorageV1ApiPatchStorageClassRequest,
		options?: unknown,
	): Promise<V1StorageClass>;
	readStorageClass(
		request: StorageV1ApiReadStorageClassRequest,
		options?: unknown,
	): Promise<V1StorageClass>;
	replaceStorageClass(
		request: StorageV1ApiReplaceStorageClassRequest,
		options?: unknown,
	): Promise<V1StorageClass>;

	createVolumeAttachment(
		request: StorageV1ApiCreateVolumeAttachmentRequest,
		options?: unknown,
	): Promise<V1VolumeAttachment>;
	deleteCollectionVolumeAttachment(
		request?: StorageV1ApiDeleteCollectionVolumeAttachmentRequest,
		options?: unknown,
	): Promise<V1Status>;
	deleteVolumeAttachment(
		request: StorageV1ApiDeleteVolumeAttachmentRequest,
		options?: unknown,
	): Promise<V1VolumeAttachment>;
	listVolumeAttachment(
		request?: StorageV1ApiListVolumeAttachmentRequest,
		options?: unknown,
	): Promise<V1VolumeAttachmentList>;
	patchVolumeAttachment(
		request: StorageV1ApiPatchVolumeAttachmentRequest,
		options?: unknown,
	): Promise<V1VolumeAttachment>;
	patchVolumeAttachmentStatus(
		request: StorageV1ApiPatchVolumeAttachmentStatusRequest,
		options?: unknown,
	): Promise<V1VolumeAttachment>;
	readVolumeAttachment(
		request: StorageV1ApiReadVolumeAttachmentRequest,
		options?: unknown,
	): Promise<V1VolumeAttachment>;
	readVolumeAttachmentStatus(
		request: StorageV1ApiReadVolumeAttachmentStatusRequest,
		options?: unknown,
	): Promise<V1VolumeAttachment>;
	replaceVolumeAttachment(
		request: StorageV1ApiReplaceVolumeAttachmentRequest,
		options?: unknown,
	): Promise<V1VolumeAttachment>;
	replaceVolumeAttachmentStatus(
		request: StorageV1ApiReplaceVolumeAttachmentStatusRequest,
		options?: unknown,
	): Promise<V1VolumeAttachment>;
}
