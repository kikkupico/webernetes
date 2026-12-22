import type { V1DeleteOptions, V1Lease, V1LeaseList, V1Status } from "../../models/index.js";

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

export interface CoordinationV1ApiCreateNamespacedLeaseRequest extends WriteRequest {
	namespace: string;
	body: V1Lease;
}

export interface CoordinationV1ApiDeleteCollectionNamespacedLeaseRequest
	extends ListRequest, DeleteRequest {
	namespace: string;
}

export interface CoordinationV1ApiDeleteNamespacedLeaseRequest extends DeleteRequest {
	name: string;
	namespace: string;
}

export interface CoordinationV1ApiListNamespacedLeaseRequest extends ListRequest {
	namespace: string;
}

export interface CoordinationV1ApiListLeaseForAllNamespacesRequest extends ListRequest {}

export interface CoordinationV1ApiPatchNamespacedLeaseRequest extends PatchRequest {
	name: string;
	namespace: string;
	body: unknown;
}

export interface CoordinationV1ApiReadNamespacedLeaseRequest {
	name: string;
	namespace: string;
	pretty?: string;
}

export interface CoordinationV1ApiReplaceNamespacedLeaseRequest extends WriteRequest {
	name: string;
	namespace: string;
	body: V1Lease;
}

export interface CoordinationV1Api {
	createNamespacedLease(
		request: CoordinationV1ApiCreateNamespacedLeaseRequest,
		options?: unknown,
	): Promise<V1Lease>;

	deleteCollectionNamespacedLease(
		request: CoordinationV1ApiDeleteCollectionNamespacedLeaseRequest,
		options?: unknown,
	): Promise<V1Status>;

	deleteNamespacedLease(
		request: CoordinationV1ApiDeleteNamespacedLeaseRequest,
		options?: unknown,
	): Promise<V1Status>;

	listNamespacedLease(
		request: CoordinationV1ApiListNamespacedLeaseRequest,
		options?: unknown,
	): Promise<V1LeaseList>;

	listLeaseForAllNamespaces(
		request?: CoordinationV1ApiListLeaseForAllNamespacesRequest,
		options?: unknown,
	): Promise<V1LeaseList>;

	patchNamespacedLease(
		request: CoordinationV1ApiPatchNamespacedLeaseRequest,
		options?: unknown,
	): Promise<V1Lease>;

	readNamespacedLease(
		request: CoordinationV1ApiReadNamespacedLeaseRequest,
		options?: unknown,
	): Promise<V1Lease>;

	replaceNamespacedLease(
		request: CoordinationV1ApiReplaceNamespacedLeaseRequest,
		options?: unknown,
	): Promise<V1Lease>;
}
