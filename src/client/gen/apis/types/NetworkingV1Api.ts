import type {
	V1DeleteOptions,
	V1Ingress,
	V1IngressClass,
	V1IngressClassList,
	V1IngressList,
	V1Status,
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

export interface NetworkingV1ApiCreateIngressClassRequest extends WriteRequest {
	body: V1IngressClass;
}

export interface NetworkingV1ApiDeleteCollectionIngressClassRequest
	extends ListRequest, DeleteRequest {}

export interface NetworkingV1ApiDeleteIngressClassRequest extends DeleteRequest {
	name: string;
}

export interface NetworkingV1ApiListIngressClassRequest extends ListRequest {}

export interface NetworkingV1ApiPatchIngressClassRequest extends PatchRequest {
	name: string;
	body: unknown;
}

export interface NetworkingV1ApiReadIngressClassRequest {
	name: string;
	pretty?: string;
}

export interface NetworkingV1ApiReplaceIngressClassRequest extends WriteRequest {
	name: string;
	body: V1IngressClass;
}

export interface NetworkingV1ApiCreateNamespacedIngressRequest extends WriteRequest {
	namespace: string;
	body: V1Ingress;
}

export interface NetworkingV1ApiDeleteCollectionNamespacedIngressRequest
	extends ListRequest, DeleteRequest {
	namespace: string;
}

export interface NetworkingV1ApiDeleteNamespacedIngressRequest extends DeleteRequest {
	name: string;
	namespace: string;
}

export interface NetworkingV1ApiListNamespacedIngressRequest extends ListRequest {
	namespace: string;
}

export interface NetworkingV1ApiListIngressForAllNamespacesRequest extends ListRequest {}

export interface NetworkingV1ApiPatchNamespacedIngressRequest extends PatchRequest {
	name: string;
	namespace: string;
	body: unknown;
}

export interface NetworkingV1ApiReadNamespacedIngressRequest {
	name: string;
	namespace: string;
	pretty?: string;
}

export interface NetworkingV1ApiReplaceNamespacedIngressRequest extends WriteRequest {
	name: string;
	namespace: string;
	body: V1Ingress;
}

export interface NetworkingV1ApiPatchNamespacedIngressStatusRequest extends PatchRequest {
	name: string;
	namespace: string;
	body: unknown;
}

export interface NetworkingV1ApiReadNamespacedIngressStatusRequest {
	name: string;
	namespace: string;
	pretty?: string;
}

export interface NetworkingV1ApiReplaceNamespacedIngressStatusRequest extends WriteRequest {
	name: string;
	namespace: string;
	body: V1Ingress;
}

export interface NetworkingV1Api {
	createIngressClass(
		request: NetworkingV1ApiCreateIngressClassRequest,
		options?: unknown,
	): Promise<V1IngressClass>;
	deleteCollectionIngressClass(
		request?: NetworkingV1ApiDeleteCollectionIngressClassRequest,
		options?: unknown,
	): Promise<V1Status>;
	deleteIngressClass(
		request: NetworkingV1ApiDeleteIngressClassRequest,
		options?: unknown,
	): Promise<V1Status>;
	listIngressClass(
		request?: NetworkingV1ApiListIngressClassRequest,
		options?: unknown,
	): Promise<V1IngressClassList>;
	patchIngressClass(
		request: NetworkingV1ApiPatchIngressClassRequest,
		options?: unknown,
	): Promise<V1IngressClass>;
	readIngressClass(
		request: NetworkingV1ApiReadIngressClassRequest,
		options?: unknown,
	): Promise<V1IngressClass>;
	replaceIngressClass(
		request: NetworkingV1ApiReplaceIngressClassRequest,
		options?: unknown,
	): Promise<V1IngressClass>;

	createNamespacedIngress(
		request: NetworkingV1ApiCreateNamespacedIngressRequest,
		options?: unknown,
	): Promise<V1Ingress>;
	deleteCollectionNamespacedIngress(
		request: NetworkingV1ApiDeleteCollectionNamespacedIngressRequest,
		options?: unknown,
	): Promise<V1Status>;
	deleteNamespacedIngress(
		request: NetworkingV1ApiDeleteNamespacedIngressRequest,
		options?: unknown,
	): Promise<V1Status>;
	listNamespacedIngress(
		request: NetworkingV1ApiListNamespacedIngressRequest,
		options?: unknown,
	): Promise<V1IngressList>;
	listIngressForAllNamespaces(
		request?: NetworkingV1ApiListIngressForAllNamespacesRequest,
		options?: unknown,
	): Promise<V1IngressList>;
	patchNamespacedIngress(
		request: NetworkingV1ApiPatchNamespacedIngressRequest,
		options?: unknown,
	): Promise<V1Ingress>;
	readNamespacedIngress(
		request: NetworkingV1ApiReadNamespacedIngressRequest,
		options?: unknown,
	): Promise<V1Ingress>;
	replaceNamespacedIngress(
		request: NetworkingV1ApiReplaceNamespacedIngressRequest,
		options?: unknown,
	): Promise<V1Ingress>;
	patchNamespacedIngressStatus(
		request: NetworkingV1ApiPatchNamespacedIngressStatusRequest,
		options?: unknown,
	): Promise<V1Ingress>;
	readNamespacedIngressStatus(
		request: NetworkingV1ApiReadNamespacedIngressStatusRequest,
		options?: unknown,
	): Promise<V1Ingress>;
	replaceNamespacedIngressStatus(
		request: NetworkingV1ApiReplaceNamespacedIngressStatusRequest,
		options?: unknown,
	): Promise<V1Ingress>;
}
