import type {
	V1DeleteOptions,
	V1PodDisruptionBudget,
	V1PodDisruptionBudgetList,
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

export interface PolicyV1ApiCreateNamespacedPodDisruptionBudgetRequest extends WriteRequest {
	namespace: string;
	body: V1PodDisruptionBudget;
}

export interface PolicyV1ApiDeleteCollectionNamespacedPodDisruptionBudgetRequest
	extends ListRequest, DeleteRequest {
	namespace: string;
}

export interface PolicyV1ApiDeleteNamespacedPodDisruptionBudgetRequest extends DeleteRequest {
	name: string;
	namespace: string;
}

export interface PolicyV1ApiListNamespacedPodDisruptionBudgetRequest extends ListRequest {
	namespace: string;
}

export interface PolicyV1ApiListPodDisruptionBudgetForAllNamespacesRequest extends ListRequest {}

export interface PolicyV1ApiPatchNamespacedPodDisruptionBudgetRequest extends PatchRequest {
	name: string;
	namespace: string;
	body: unknown;
}

export interface PolicyV1ApiPatchNamespacedPodDisruptionBudgetStatusRequest extends PatchRequest {
	name: string;
	namespace: string;
	body: unknown;
}

export interface PolicyV1ApiReadNamespacedPodDisruptionBudgetRequest {
	name: string;
	namespace: string;
	pretty?: string;
}

export interface PolicyV1ApiReadNamespacedPodDisruptionBudgetStatusRequest {
	name: string;
	namespace: string;
	pretty?: string;
}

export interface PolicyV1ApiReplaceNamespacedPodDisruptionBudgetRequest extends WriteRequest {
	name: string;
	namespace: string;
	body: V1PodDisruptionBudget;
}

export interface PolicyV1ApiReplaceNamespacedPodDisruptionBudgetStatusRequest extends WriteRequest {
	name: string;
	namespace: string;
	body: V1PodDisruptionBudget;
}

export interface PolicyV1Api {
	createNamespacedPodDisruptionBudget(
		request: PolicyV1ApiCreateNamespacedPodDisruptionBudgetRequest,
		options?: unknown,
	): Promise<V1PodDisruptionBudget>;

	deleteCollectionNamespacedPodDisruptionBudget(
		request: PolicyV1ApiDeleteCollectionNamespacedPodDisruptionBudgetRequest,
		options?: unknown,
	): Promise<V1Status>;

	deleteNamespacedPodDisruptionBudget(
		request: PolicyV1ApiDeleteNamespacedPodDisruptionBudgetRequest,
		options?: unknown,
	): Promise<V1Status>;

	listNamespacedPodDisruptionBudget(
		request: PolicyV1ApiListNamespacedPodDisruptionBudgetRequest,
		options?: unknown,
	): Promise<V1PodDisruptionBudgetList>;

	listPodDisruptionBudgetForAllNamespaces(
		request?: PolicyV1ApiListPodDisruptionBudgetForAllNamespacesRequest,
		options?: unknown,
	): Promise<V1PodDisruptionBudgetList>;

	patchNamespacedPodDisruptionBudget(
		request: PolicyV1ApiPatchNamespacedPodDisruptionBudgetRequest,
		options?: unknown,
	): Promise<V1PodDisruptionBudget>;

	patchNamespacedPodDisruptionBudgetStatus(
		request: PolicyV1ApiPatchNamespacedPodDisruptionBudgetStatusRequest,
		options?: unknown,
	): Promise<V1PodDisruptionBudget>;

	readNamespacedPodDisruptionBudget(
		request: PolicyV1ApiReadNamespacedPodDisruptionBudgetRequest,
		options?: unknown,
	): Promise<V1PodDisruptionBudget>;

	readNamespacedPodDisruptionBudgetStatus(
		request: PolicyV1ApiReadNamespacedPodDisruptionBudgetStatusRequest,
		options?: unknown,
	): Promise<V1PodDisruptionBudget>;

	replaceNamespacedPodDisruptionBudget(
		request: PolicyV1ApiReplaceNamespacedPodDisruptionBudgetRequest,
		options?: unknown,
	): Promise<V1PodDisruptionBudget>;

	replaceNamespacedPodDisruptionBudgetStatus(
		request: PolicyV1ApiReplaceNamespacedPodDisruptionBudgetStatusRequest,
		options?: unknown,
	): Promise<V1PodDisruptionBudget>;
}
