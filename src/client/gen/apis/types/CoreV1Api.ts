import {
	CoreV1Event,
	CoreV1EventList,
	V1Binding,
	V1ConfigMap,
	V1ConfigMapList,
	V1DeleteOptions,
	V1Namespace,
	V1NamespaceList,
	V1Node,
	V1NodeList,
	V1PersistentVolume,
	V1PersistentVolumeClaim,
	V1PersistentVolumeClaimList,
	V1PersistentVolumeList,
	V1Eviction,
	V1Pod,
	V1PodList,
	V1Secret,
	V1SecretList,
	V1Service,
	V1ServiceList,
	V1Status,
} from "../../models/index.js";

export interface CoreV1ApiCreateNamespacedEventRequest {
	namespace: string;
	body: CoreV1Event;
	pretty?: string;
	dryRun?: string;
	fieldManager?: string;
	fieldValidation?: string;
}

export interface CoreV1ApiDeleteNamespacedEventRequest {
	name: string;
	namespace: string;
	pretty?: string;
	dryRun?: string;
	gracePeriodSeconds?: number;
	ignoreStoreReadErrorWithClusterBreakingPotential?: boolean;
	orphanDependents?: boolean;
	propagationPolicy?: string;
	body?: V1DeleteOptions;
}

export interface CoreV1ApiListEventForAllNamespacesRequest {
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

export interface CoreV1ApiListNamespacedEventRequest {
	namespace: string;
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

export interface CoreV1ApiReadNamespacedEventRequest {
	name: string;
	namespace: string;
	pretty?: string;
}

export interface CoreV1ApiReplaceNamespacedEventRequest {
	name: string;
	namespace: string;
	body: CoreV1Event;
	pretty?: string;
	dryRun?: string;
	fieldManager?: string;
	fieldValidation?: string;
}

export interface CoreV1ApiCreateNamespacedPodRequest {
	namespace: string;
	body: V1Pod;
	pretty?: string;
	dryRun?: string;
	fieldManager?: string;
	fieldValidation?: string;
}

export interface CoreV1ApiCreateNamespacedPodBindingRequest {
	name: string;
	namespace: string;
	body: V1Binding;
	dryRun?: string;
	fieldManager?: string;
	fieldValidation?: string;
	pretty?: string;
}

export interface CoreV1ApiDeleteNamespacedPodRequest {
	name: string;
	namespace: string;
	pretty?: string;
	dryRun?: string;
	gracePeriodSeconds?: number;
	ignoreStoreReadErrorWithClusterBreakingPotential?: boolean;
	orphanDependents?: boolean;
	propagationPolicy?: string;
	body?: V1DeleteOptions;
}

export interface CoreV1ApiListNamespacedPodRequest {
	namespace: string;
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

export interface CoreV1ApiListPodForAllNamespacesRequest {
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

export interface CoreV1ApiReadNamespacedPodRequest {
	name: string;
	namespace: string;
	pretty?: string;
}

export interface CoreV1ApiPatchNamespacedPodRequest {
	name: string;
	namespace: string;
	body: unknown;
	pretty?: string;
	dryRun?: string;
	fieldManager?: string;
	fieldValidation?: string;
	force?: boolean;
}

export interface CoreV1ApiPatchNamespacedPodStatusRequest {
	name: string;
	namespace: string;
	body: unknown;
	pretty?: string;
	dryRun?: string;
	fieldManager?: string;
	fieldValidation?: string;
	force?: boolean;
}

export interface CoreV1ApiReplaceNamespacedPodRequest {
	name: string;
	namespace: string;
	body: V1Pod;
	pretty?: string;
	dryRun?: string;
	fieldManager?: string;
	fieldValidation?: string;
}

export interface CoreV1ApiCreateNamespacedPodEvictionRequest {
	name: string;
	namespace: string;
	body: V1Eviction;
	dryRun?: string;
	fieldManager?: string;
	fieldValidation?: string;
	pretty?: string;
}

export interface CoreV1ApiReplaceNamespacedPodStatusRequest {
	name: string;
	namespace: string;
	body: V1Pod;
	pretty?: string;
	dryRun?: string;
	fieldManager?: string;
	fieldValidation?: string;
}

export interface CoreV1ApiCreateNamespacedServiceRequest {
	namespace: string;
	body: V1Service;
	pretty?: string;
	dryRun?: string;
	fieldManager?: string;
	fieldValidation?: string;
}

export interface CoreV1ApiDeleteNamespacedServiceRequest {
	name: string;
	namespace: string;
	pretty?: string;
	dryRun?: string;
	gracePeriodSeconds?: number;
	ignoreStoreReadErrorWithClusterBreakingPotential?: boolean;
	orphanDependents?: boolean;
	propagationPolicy?: string;
	body?: V1DeleteOptions;
}

export interface CoreV1ApiListNamespacedServiceRequest {
	namespace: string;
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

export interface CoreV1ApiListServiceForAllNamespacesRequest {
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

export interface CoreV1ApiReadNamespacedServiceRequest {
	name: string;
	namespace: string;
	pretty?: string;
}

export interface CoreV1ApiPatchNamespacedServiceRequest {
	name: string;
	namespace: string;
	body: unknown;
	pretty?: string;
	dryRun?: string;
	fieldManager?: string;
	fieldValidation?: string;
	force?: boolean;
}

export interface CoreV1ApiReplaceNamespacedServiceRequest {
	name: string;
	namespace: string;
	body: V1Service;
	pretty?: string;
	dryRun?: string;
	fieldManager?: string;
	fieldValidation?: string;
}

export interface CoreV1ApiCreateNamespaceRequest {
	body: V1Namespace;
	pretty?: string;
	dryRun?: string;
	fieldManager?: string;
	fieldValidation?: string;
}

export interface CoreV1ApiListNamespaceRequest {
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

export interface CoreV1ApiCreateNodeRequest {
	body: V1Node;
	pretty?: string;
	dryRun?: string;
	fieldManager?: string;
	fieldValidation?: string;
}

export interface CoreV1ApiReadNodeRequest {
	name: string;
	pretty?: string;
}

export interface CoreV1ApiReadNodeStatusRequest {
	name: string;
	pretty?: string;
}

export interface CoreV1ApiPatchNamespaceRequest {
	name: string;
	body: unknown;
	pretty?: string;
	dryRun?: string;
	fieldManager?: string;
	fieldValidation?: string;
	force?: boolean;
}

export interface CoreV1ApiPatchNodeRequest {
	name: string;
	body: unknown;
	pretty?: string;
	dryRun?: string;
	fieldManager?: string;
	fieldValidation?: string;
	force?: boolean;
}

export interface CoreV1ApiPatchNodeStatusRequest {
	name: string;
	body: unknown;
	pretty?: string;
	dryRun?: string;
	fieldManager?: string;
	fieldValidation?: string;
	force?: boolean;
}

export interface CoreV1ApiReplaceNamespaceRequest {
	name: string;
	body: V1Namespace;
	pretty?: string;
	dryRun?: string;
	fieldManager?: string;
	fieldValidation?: string;
}

export interface CoreV1ApiReplaceNodeRequest {
	name: string;
	body: V1Node;
	pretty?: string;
	dryRun?: string;
	fieldManager?: string;
	fieldValidation?: string;
}

export interface CoreV1ApiReplaceNodeStatusRequest {
	name: string;
	body: V1Node;
	pretty?: string;
	dryRun?: string;
	fieldManager?: string;
	fieldValidation?: string;
}

export interface CoreV1ApiDeleteNodeRequest {
	name: string;
	pretty?: string;
	dryRun?: string;
	gracePeriodSeconds?: number;
	ignoreStoreReadErrorWithClusterBreakingPotential?: boolean;
	orphanDependents?: boolean;
	propagationPolicy?: string;
	body?: V1DeleteOptions;
}

export interface CoreV1ApiListNodeRequest {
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

export interface CoreV1ApiDeleteNamespaceRequest {
	name: string;
	pretty?: string;
	dryRun?: string;
	gracePeriodSeconds?: number;
	ignoreStoreReadErrorWithClusterBreakingPotential?: boolean;
	orphanDependents?: boolean;
	propagationPolicy?: string;
	body?: V1DeleteOptions;
}

export interface CoreV1ApiReadNamespaceRequest {
	name: string;
	pretty?: string;
}

interface CoreListRequest {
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

interface CoreDeleteRequest {
	pretty?: string;
	dryRun?: string;
	gracePeriodSeconds?: number;
	ignoreStoreReadErrorWithClusterBreakingPotential?: boolean;
	orphanDependents?: boolean;
	propagationPolicy?: string;
	body?: V1DeleteOptions;
}

interface CoreWriteRequest {
	pretty?: string;
	dryRun?: string;
	fieldManager?: string;
	fieldValidation?: string;
}

interface CorePatchRequest extends CoreWriteRequest {
	force?: boolean;
}

export interface CoreV1ApiCreateNamespacedConfigMapRequest extends CoreWriteRequest {
	namespace: string;
	body: V1ConfigMap;
}
export interface CoreV1ApiDeleteCollectionNamespacedConfigMapRequest
	extends CoreListRequest, CoreDeleteRequest {
	namespace: string;
}
export interface CoreV1ApiDeleteNamespacedConfigMapRequest extends CoreDeleteRequest {
	name: string;
	namespace: string;
}
export interface CoreV1ApiListConfigMapForAllNamespacesRequest extends CoreListRequest {}
export interface CoreV1ApiListNamespacedConfigMapRequest extends CoreListRequest {
	namespace: string;
}
export interface CoreV1ApiPatchNamespacedConfigMapRequest extends CorePatchRequest {
	name: string;
	namespace: string;
	body: unknown;
}
export interface CoreV1ApiReadNamespacedConfigMapRequest {
	name: string;
	namespace: string;
	pretty?: string;
}
export interface CoreV1ApiReplaceNamespacedConfigMapRequest extends CoreWriteRequest {
	name: string;
	namespace: string;
	body: V1ConfigMap;
}

export interface CoreV1ApiCreateNamespacedSecretRequest extends CoreWriteRequest {
	namespace: string;
	body: V1Secret;
}
export interface CoreV1ApiDeleteCollectionNamespacedSecretRequest
	extends CoreListRequest, CoreDeleteRequest {
	namespace: string;
}
export interface CoreV1ApiDeleteNamespacedSecretRequest extends CoreDeleteRequest {
	name: string;
	namespace: string;
}
export interface CoreV1ApiListSecretForAllNamespacesRequest extends CoreListRequest {}
export interface CoreV1ApiListNamespacedSecretRequest extends CoreListRequest {
	namespace: string;
}
export interface CoreV1ApiPatchNamespacedSecretRequest extends CorePatchRequest {
	name: string;
	namespace: string;
	body: unknown;
}
export interface CoreV1ApiReadNamespacedSecretRequest {
	name: string;
	namespace: string;
	pretty?: string;
}
export interface CoreV1ApiReplaceNamespacedSecretRequest extends CoreWriteRequest {
	name: string;
	namespace: string;
	body: V1Secret;
}

export interface CoreV1ApiCreatePersistentVolumeRequest extends CoreWriteRequest {
	body: V1PersistentVolume;
}
export interface CoreV1ApiDeleteCollectionPersistentVolumeRequest
	extends CoreListRequest, CoreDeleteRequest {}
export interface CoreV1ApiDeletePersistentVolumeRequest extends CoreDeleteRequest {
	name: string;
}
export interface CoreV1ApiListPersistentVolumeRequest extends CoreListRequest {}
export interface CoreV1ApiPatchPersistentVolumeRequest extends CorePatchRequest {
	name: string;
	body: unknown;
}
export interface CoreV1ApiPatchPersistentVolumeStatusRequest extends CorePatchRequest {
	name: string;
	body: unknown;
}
export interface CoreV1ApiReadPersistentVolumeRequest {
	name: string;
	pretty?: string;
}
export interface CoreV1ApiReadPersistentVolumeStatusRequest {
	name: string;
	pretty?: string;
}
export interface CoreV1ApiReplacePersistentVolumeRequest extends CoreWriteRequest {
	name: string;
	body: V1PersistentVolume;
}
export interface CoreV1ApiReplacePersistentVolumeStatusRequest extends CoreWriteRequest {
	name: string;
	body: V1PersistentVolume;
}

export interface CoreV1ApiCreateNamespacedPersistentVolumeClaimRequest extends CoreWriteRequest {
	namespace: string;
	body: V1PersistentVolumeClaim;
}
export interface CoreV1ApiDeleteCollectionNamespacedPersistentVolumeClaimRequest
	extends CoreListRequest, CoreDeleteRequest {
	namespace: string;
}
export interface CoreV1ApiDeleteNamespacedPersistentVolumeClaimRequest extends CoreDeleteRequest {
	name: string;
	namespace: string;
}
export interface CoreV1ApiListPersistentVolumeClaimForAllNamespacesRequest extends CoreListRequest {}
export interface CoreV1ApiListNamespacedPersistentVolumeClaimRequest extends CoreListRequest {
	namespace: string;
}
export interface CoreV1ApiPatchNamespacedPersistentVolumeClaimRequest extends CorePatchRequest {
	name: string;
	namespace: string;
	body: unknown;
}
export interface CoreV1ApiPatchNamespacedPersistentVolumeClaimStatusRequest extends CorePatchRequest {
	name: string;
	namespace: string;
	body: unknown;
}
export interface CoreV1ApiReadNamespacedPersistentVolumeClaimRequest {
	name: string;
	namespace: string;
	pretty?: string;
}
export interface CoreV1ApiReadNamespacedPersistentVolumeClaimStatusRequest {
	name: string;
	namespace: string;
	pretty?: string;
}
export interface CoreV1ApiReplaceNamespacedPersistentVolumeClaimRequest extends CoreWriteRequest {
	name: string;
	namespace: string;
	body: V1PersistentVolumeClaim;
}
export interface CoreV1ApiReplaceNamespacedPersistentVolumeClaimStatusRequest extends CoreWriteRequest {
	name: string;
	namespace: string;
	body: V1PersistentVolumeClaim;
}

export interface CoreV1Api {
	createNamespacedEvent(request: CoreV1ApiCreateNamespacedEventRequest): Promise<CoreV1Event>;
	createNamespace(request: CoreV1ApiCreateNamespaceRequest): Promise<V1Namespace>;
	createNode(request: CoreV1ApiCreateNodeRequest): Promise<V1Node>;
	createNamespacedPodBinding(
		request: CoreV1ApiCreateNamespacedPodBindingRequest,
	): Promise<V1Binding>;
	createNamespacedPod(request: CoreV1ApiCreateNamespacedPodRequest): Promise<V1Pod>;
	createNamespacedService(request: CoreV1ApiCreateNamespacedServiceRequest): Promise<V1Service>;
	deleteNamespacedEvent(request: CoreV1ApiDeleteNamespacedEventRequest): Promise<V1Status>;
	createNamespacedPodEviction(
		request: CoreV1ApiCreateNamespacedPodEvictionRequest,
	): Promise<V1Eviction>;
	deleteNamespacedPod(request: CoreV1ApiDeleteNamespacedPodRequest): Promise<V1Pod>;
	deleteNamespacedService(request: CoreV1ApiDeleteNamespacedServiceRequest): Promise<V1Service>;
	deleteNamespace(request: CoreV1ApiDeleteNamespaceRequest): Promise<V1Status>;
	deleteNode(request: CoreV1ApiDeleteNodeRequest): Promise<V1Status>;
	listEventForAllNamespaces(
		request?: CoreV1ApiListEventForAllNamespacesRequest,
	): Promise<CoreV1EventList>;
	listNamespace(request?: CoreV1ApiListNamespaceRequest): Promise<V1NamespaceList>;
	listNode(request?: CoreV1ApiListNodeRequest): Promise<V1NodeList>;
	listNamespacedEvent(request: CoreV1ApiListNamespacedEventRequest): Promise<CoreV1EventList>;
	listNamespacedPod(request: CoreV1ApiListNamespacedPodRequest): Promise<V1PodList>;
	listNamespacedService(request: CoreV1ApiListNamespacedServiceRequest): Promise<V1ServiceList>;
	listPodForAllNamespaces(request?: CoreV1ApiListPodForAllNamespacesRequest): Promise<V1PodList>;
	listServiceForAllNamespaces(
		request?: CoreV1ApiListServiceForAllNamespacesRequest,
	): Promise<V1ServiceList>;
	readNamespacedEvent(request: CoreV1ApiReadNamespacedEventRequest): Promise<CoreV1Event>;
	readNamespacedPod(request: CoreV1ApiReadNamespacedPodRequest): Promise<V1Pod>;
	readNamespacedService(request: CoreV1ApiReadNamespacedServiceRequest): Promise<V1Service>;
	readNamespace(request: CoreV1ApiReadNamespaceRequest): Promise<V1Namespace>;
	readNode(request: CoreV1ApiReadNodeRequest): Promise<V1Node>;
	readNodeStatus(request: CoreV1ApiReadNodeStatusRequest): Promise<V1Node>;
	patchNamespace(request: CoreV1ApiPatchNamespaceRequest, options?: unknown): Promise<V1Namespace>;
	patchNode(request: CoreV1ApiPatchNodeRequest, options?: unknown): Promise<V1Node>;
	patchNodeStatus(request: CoreV1ApiPatchNodeStatusRequest, options?: unknown): Promise<V1Node>;
	patchNamespacedPod(
		request: CoreV1ApiPatchNamespacedPodRequest,
		options?: unknown,
	): Promise<V1Pod>;
	patchNamespacedPodStatus(
		request: CoreV1ApiPatchNamespacedPodStatusRequest,
		options?: unknown,
	): Promise<V1Pod>;
	patchNamespacedService(
		request: CoreV1ApiPatchNamespacedServiceRequest,
		options?: unknown,
	): Promise<V1Service>;
	replaceNamespacedEvent(request: CoreV1ApiReplaceNamespacedEventRequest): Promise<CoreV1Event>;
	replaceNamespacedPod(request: CoreV1ApiReplaceNamespacedPodRequest): Promise<V1Pod>;
	replaceNamespacedPodStatus(request: CoreV1ApiReplaceNamespacedPodStatusRequest): Promise<V1Pod>;
	replaceNamespacedService(request: CoreV1ApiReplaceNamespacedServiceRequest): Promise<V1Service>;
	replaceNamespace(request: CoreV1ApiReplaceNamespaceRequest): Promise<V1Namespace>;
	replaceNode(request: CoreV1ApiReplaceNodeRequest): Promise<V1Node>;
	replaceNodeStatus(request: CoreV1ApiReplaceNodeStatusRequest): Promise<V1Node>;

	createNamespacedConfigMap(
		request: CoreV1ApiCreateNamespacedConfigMapRequest,
		options?: unknown,
	): Promise<V1ConfigMap>;
	deleteCollectionNamespacedConfigMap(
		request: CoreV1ApiDeleteCollectionNamespacedConfigMapRequest,
		options?: unknown,
	): Promise<V1Status>;
	deleteNamespacedConfigMap(
		request: CoreV1ApiDeleteNamespacedConfigMapRequest,
		options?: unknown,
	): Promise<V1Status>;
	listConfigMapForAllNamespaces(
		request?: CoreV1ApiListConfigMapForAllNamespacesRequest,
		options?: unknown,
	): Promise<V1ConfigMapList>;
	listNamespacedConfigMap(
		request: CoreV1ApiListNamespacedConfigMapRequest,
		options?: unknown,
	): Promise<V1ConfigMapList>;
	patchNamespacedConfigMap(
		request: CoreV1ApiPatchNamespacedConfigMapRequest,
		options?: unknown,
	): Promise<V1ConfigMap>;
	readNamespacedConfigMap(
		request: CoreV1ApiReadNamespacedConfigMapRequest,
		options?: unknown,
	): Promise<V1ConfigMap>;
	replaceNamespacedConfigMap(
		request: CoreV1ApiReplaceNamespacedConfigMapRequest,
		options?: unknown,
	): Promise<V1ConfigMap>;

	createNamespacedSecret(
		request: CoreV1ApiCreateNamespacedSecretRequest,
		options?: unknown,
	): Promise<V1Secret>;
	deleteCollectionNamespacedSecret(
		request: CoreV1ApiDeleteCollectionNamespacedSecretRequest,
		options?: unknown,
	): Promise<V1Status>;
	deleteNamespacedSecret(
		request: CoreV1ApiDeleteNamespacedSecretRequest,
		options?: unknown,
	): Promise<V1Status>;
	listNamespacedSecret(
		request: CoreV1ApiListNamespacedSecretRequest,
		options?: unknown,
	): Promise<V1SecretList>;
	listSecretForAllNamespaces(
		request?: CoreV1ApiListSecretForAllNamespacesRequest,
		options?: unknown,
	): Promise<V1SecretList>;
	patchNamespacedSecret(
		request: CoreV1ApiPatchNamespacedSecretRequest,
		options?: unknown,
	): Promise<V1Secret>;
	readNamespacedSecret(
		request: CoreV1ApiReadNamespacedSecretRequest,
		options?: unknown,
	): Promise<V1Secret>;
	replaceNamespacedSecret(
		request: CoreV1ApiReplaceNamespacedSecretRequest,
		options?: unknown,
	): Promise<V1Secret>;

	createPersistentVolume(
		request: CoreV1ApiCreatePersistentVolumeRequest,
		options?: unknown,
	): Promise<V1PersistentVolume>;
	deleteCollectionPersistentVolume(
		request?: CoreV1ApiDeleteCollectionPersistentVolumeRequest,
		options?: unknown,
	): Promise<V1Status>;
	deletePersistentVolume(
		request: CoreV1ApiDeletePersistentVolumeRequest,
		options?: unknown,
	): Promise<V1PersistentVolume>;
	listPersistentVolume(
		request?: CoreV1ApiListPersistentVolumeRequest,
		options?: unknown,
	): Promise<V1PersistentVolumeList>;
	patchPersistentVolume(
		request: CoreV1ApiPatchPersistentVolumeRequest,
		options?: unknown,
	): Promise<V1PersistentVolume>;
	patchPersistentVolumeStatus(
		request: CoreV1ApiPatchPersistentVolumeStatusRequest,
		options?: unknown,
	): Promise<V1PersistentVolume>;
	readPersistentVolume(
		request: CoreV1ApiReadPersistentVolumeRequest,
		options?: unknown,
	): Promise<V1PersistentVolume>;
	readPersistentVolumeStatus(
		request: CoreV1ApiReadPersistentVolumeStatusRequest,
		options?: unknown,
	): Promise<V1PersistentVolume>;
	replacePersistentVolume(
		request: CoreV1ApiReplacePersistentVolumeRequest,
		options?: unknown,
	): Promise<V1PersistentVolume>;
	replacePersistentVolumeStatus(
		request: CoreV1ApiReplacePersistentVolumeStatusRequest,
		options?: unknown,
	): Promise<V1PersistentVolume>;

	createNamespacedPersistentVolumeClaim(
		request: CoreV1ApiCreateNamespacedPersistentVolumeClaimRequest,
		options?: unknown,
	): Promise<V1PersistentVolumeClaim>;
	deleteCollectionNamespacedPersistentVolumeClaim(
		request: CoreV1ApiDeleteCollectionNamespacedPersistentVolumeClaimRequest,
		options?: unknown,
	): Promise<V1Status>;
	deleteNamespacedPersistentVolumeClaim(
		request: CoreV1ApiDeleteNamespacedPersistentVolumeClaimRequest,
		options?: unknown,
	): Promise<V1PersistentVolumeClaim>;
	listNamespacedPersistentVolumeClaim(
		request: CoreV1ApiListNamespacedPersistentVolumeClaimRequest,
		options?: unknown,
	): Promise<V1PersistentVolumeClaimList>;
	listPersistentVolumeClaimForAllNamespaces(
		request?: CoreV1ApiListPersistentVolumeClaimForAllNamespacesRequest,
		options?: unknown,
	): Promise<V1PersistentVolumeClaimList>;
	patchNamespacedPersistentVolumeClaim(
		request: CoreV1ApiPatchNamespacedPersistentVolumeClaimRequest,
		options?: unknown,
	): Promise<V1PersistentVolumeClaim>;
	patchNamespacedPersistentVolumeClaimStatus(
		request: CoreV1ApiPatchNamespacedPersistentVolumeClaimStatusRequest,
		options?: unknown,
	): Promise<V1PersistentVolumeClaim>;
	readNamespacedPersistentVolumeClaim(
		request: CoreV1ApiReadNamespacedPersistentVolumeClaimRequest,
		options?: unknown,
	): Promise<V1PersistentVolumeClaim>;
	readNamespacedPersistentVolumeClaimStatus(
		request: CoreV1ApiReadNamespacedPersistentVolumeClaimStatusRequest,
		options?: unknown,
	): Promise<V1PersistentVolumeClaim>;
	replaceNamespacedPersistentVolumeClaim(
		request: CoreV1ApiReplaceNamespacedPersistentVolumeClaimRequest,
		options?: unknown,
	): Promise<V1PersistentVolumeClaim>;
	replaceNamespacedPersistentVolumeClaimStatus(
		request: CoreV1ApiReplaceNamespacedPersistentVolumeClaimStatusRequest,
		options?: unknown,
	): Promise<V1PersistentVolumeClaim>;
}
