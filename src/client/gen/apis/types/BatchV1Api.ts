import type { V1DeleteOptions, V1Job, V1JobList, V1Status } from "../../models/index.js";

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

export interface BatchV1ApiCreateNamespacedJobRequest extends WriteRequest {
	namespace: string;
	body: V1Job;
}

export interface BatchV1ApiDeleteCollectionNamespacedJobRequest extends ListRequest, DeleteRequest {
	namespace: string;
}

export interface BatchV1ApiDeleteNamespacedJobRequest extends DeleteRequest {
	name: string;
	namespace: string;
}

export interface BatchV1ApiListNamespacedJobRequest extends ListRequest {
	namespace: string;
}

export interface BatchV1ApiListJobForAllNamespacesRequest extends ListRequest {}

export interface BatchV1ApiPatchNamespacedJobRequest extends PatchRequest {
	name: string;
	namespace: string;
	body: unknown;
}

export interface BatchV1ApiPatchNamespacedJobStatusRequest extends PatchRequest {
	name: string;
	namespace: string;
	body: unknown;
}

export interface BatchV1ApiReadNamespacedJobRequest {
	name: string;
	namespace: string;
	pretty?: string;
}

export interface BatchV1ApiReadNamespacedJobStatusRequest {
	name: string;
	namespace: string;
	pretty?: string;
}

export interface BatchV1ApiReplaceNamespacedJobRequest extends WriteRequest {
	name: string;
	namespace: string;
	body: V1Job;
}

export interface BatchV1ApiReplaceNamespacedJobStatusRequest extends WriteRequest {
	name: string;
	namespace: string;
	body: V1Job;
}

export interface BatchV1Api {
	createNamespacedJob(
		request: BatchV1ApiCreateNamespacedJobRequest,
		options?: unknown,
	): Promise<V1Job>;

	deleteCollectionNamespacedJob(
		request: BatchV1ApiDeleteCollectionNamespacedJobRequest,
		options?: unknown,
	): Promise<V1Status>;

	deleteNamespacedJob(
		request: BatchV1ApiDeleteNamespacedJobRequest,
		options?: unknown,
	): Promise<V1Status>;

	listNamespacedJob(
		request: BatchV1ApiListNamespacedJobRequest,
		options?: unknown,
	): Promise<V1JobList>;

	listJobForAllNamespaces(
		request?: BatchV1ApiListJobForAllNamespacesRequest,
		options?: unknown,
	): Promise<V1JobList>;

	patchNamespacedJob(
		request: BatchV1ApiPatchNamespacedJobRequest,
		options?: unknown,
	): Promise<V1Job>;

	patchNamespacedJobStatus(
		request: BatchV1ApiPatchNamespacedJobStatusRequest,
		options?: unknown,
	): Promise<V1Job>;

	readNamespacedJob(request: BatchV1ApiReadNamespacedJobRequest, options?: unknown): Promise<V1Job>;

	readNamespacedJobStatus(
		request: BatchV1ApiReadNamespacedJobStatusRequest,
		options?: unknown,
	): Promise<V1Job>;

	replaceNamespacedJob(
		request: BatchV1ApiReplaceNamespacedJobRequest,
		options?: unknown,
	): Promise<V1Job>;

	replaceNamespacedJobStatus(
		request: BatchV1ApiReplaceNamespacedJobStatusRequest,
		options?: unknown,
	): Promise<V1Job>;
}
