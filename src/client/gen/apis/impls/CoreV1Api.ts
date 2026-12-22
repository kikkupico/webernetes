import { getClock } from "../../../../clock-context.js";
import { retryConflicts } from "../../../../retry.js";
import { strategicMergePatch } from "../../../../apimachinery/pkg/util/strategicpatch/patch.js";
import {
	ConfigMapStore,
	EventStore,
	NamespaceStore,
	NodeStore,
	PersistentVolumeClaimStore,
	PersistentVolumeStore,
	PodDisruptionBudgetStore,
	PodStore,
	SecretStore,
	ServiceStore,
} from "../../../../cluster/storage/index.js";
import type { NodePortRange } from "../../../../cluster/storage/index.js";
import type { Etcd } from "../../../../cluster/etcd.js";
import type * as context from "../../../../go/context.js";
import { Store } from "../../../../cluster/storage/store.js";
import { BadRequest, Invalid, NotFound, UnsupportedMediaType } from "../../../errors.js";
import { filterByFields, parseFieldSelector } from "../../../fields.js";
import { filterByLabels, parseLabelSelector } from "../../../labels.js";
import { PatchStrategy } from "../../../patch.js";
import {
	CoreV1EventList,
	V1Binding,
	V1ConfigMap,
	V1ConfigMapList,
	V1Namespace,
	V1NamespaceList,
	V1NodeList,
	V1PersistentVolume,
	V1PersistentVolumeClaim,
	V1PersistentVolumeClaimList,
	V1PersistentVolumeList,
	V1Eviction,
	V1PodList,
	V1Secret,
	V1SecretList,
	V1ServiceList,
	V1Status,
} from "../../models/index.js";
import type { CoreV1Event } from "../../models/CoreV1Event.js";
import type { V1Node } from "../../models/V1Node.js";
import type { V1Pod } from "../../models/V1Pod.js";
import type { V1Service } from "../../models/V1Service.js";
import type {
	CoreV1ApiCreateNamespacedEventRequest,
	CoreV1ApiCreateNamespacedPodBindingRequest,
	CoreV1ApiCreateNamespacedPodRequest,
	CoreV1ApiCreateNamespacedServiceRequest,
	CoreV1ApiCreateNamespaceRequest,
	CoreV1ApiCreateNodeRequest,
	CoreV1ApiDeleteNamespacedEventRequest,
	CoreV1ApiDeleteNamespacedPodRequest,
	CoreV1ApiDeleteNamespacedServiceRequest,
	CoreV1ApiDeleteNamespaceRequest,
	CoreV1ApiDeleteNodeRequest,
	CoreV1Api as CoreV1ApiInterface,
	CoreV1ApiListEventForAllNamespacesRequest,
	CoreV1ApiListNodeRequest,
	CoreV1ApiListNamespacedEventRequest,
	CoreV1ApiListPodForAllNamespacesRequest,
	CoreV1ApiListNamespacedPodRequest,
	CoreV1ApiListNamespacedServiceRequest,
	CoreV1ApiListNamespaceRequest,
	CoreV1ApiListServiceForAllNamespacesRequest,
	CoreV1ApiPatchNamespaceRequest,
	CoreV1ApiPatchNamespacedPodRequest,
	CoreV1ApiPatchNamespacedPodStatusRequest,
	CoreV1ApiPatchNamespacedServiceRequest,
	CoreV1ApiPatchNodeRequest,
	CoreV1ApiPatchNodeStatusRequest,
	CoreV1ApiReadNamespacedEventRequest,
	CoreV1ApiReadNamespacedPodRequest,
	CoreV1ApiReadNamespacedServiceRequest,
	CoreV1ApiReadNamespaceRequest,
	CoreV1ApiReadNodeRequest,
	CoreV1ApiReadNodeStatusRequest,
	CoreV1ApiReplaceNamespacedEventRequest,
	CoreV1ApiReplaceNamespacedPodRequest,
	CoreV1ApiReplaceNamespacedPodStatusRequest,
	CoreV1ApiReplaceNamespacedServiceRequest,
	CoreV1ApiReplaceNamespaceRequest,
	CoreV1ApiReplaceNodeRequest,
	CoreV1ApiReplaceNodeStatusRequest,
	CoreV1ApiCreateNamespacedConfigMapRequest,
	CoreV1ApiDeleteCollectionNamespacedConfigMapRequest,
	CoreV1ApiDeleteNamespacedConfigMapRequest,
	CoreV1ApiListConfigMapForAllNamespacesRequest,
	CoreV1ApiListNamespacedConfigMapRequest,
	CoreV1ApiPatchNamespacedConfigMapRequest,
	CoreV1ApiReadNamespacedConfigMapRequest,
	CoreV1ApiReplaceNamespacedConfigMapRequest,
	CoreV1ApiCreateNamespacedSecretRequest,
	CoreV1ApiDeleteCollectionNamespacedSecretRequest,
	CoreV1ApiDeleteNamespacedSecretRequest,
	CoreV1ApiListNamespacedSecretRequest,
	CoreV1ApiListSecretForAllNamespacesRequest,
	CoreV1ApiPatchNamespacedSecretRequest,
	CoreV1ApiReadNamespacedSecretRequest,
	CoreV1ApiReplaceNamespacedSecretRequest,
	CoreV1ApiCreateNamespacedPodEvictionRequest,
	CoreV1ApiCreatePersistentVolumeRequest,
	CoreV1ApiDeleteCollectionPersistentVolumeRequest,
	CoreV1ApiDeletePersistentVolumeRequest,
	CoreV1ApiListPersistentVolumeRequest,
	CoreV1ApiPatchPersistentVolumeRequest,
	CoreV1ApiPatchPersistentVolumeStatusRequest,
	CoreV1ApiReadPersistentVolumeRequest,
	CoreV1ApiReadPersistentVolumeStatusRequest,
	CoreV1ApiReplacePersistentVolumeRequest,
	CoreV1ApiReplacePersistentVolumeStatusRequest,
	CoreV1ApiCreateNamespacedPersistentVolumeClaimRequest,
	CoreV1ApiDeleteCollectionNamespacedPersistentVolumeClaimRequest,
	CoreV1ApiDeleteNamespacedPersistentVolumeClaimRequest,
	CoreV1ApiListNamespacedPersistentVolumeClaimRequest,
	CoreV1ApiListPersistentVolumeClaimForAllNamespacesRequest,
	CoreV1ApiPatchNamespacedPersistentVolumeClaimRequest,
	CoreV1ApiPatchNamespacedPersistentVolumeClaimStatusRequest,
	CoreV1ApiReadNamespacedPersistentVolumeClaimRequest,
	CoreV1ApiReadNamespacedPersistentVolumeClaimStatusRequest,
	CoreV1ApiReplaceNamespacedPersistentVolumeClaimRequest,
	CoreV1ApiReplaceNamespacedPersistentVolumeClaimStatusRequest,
} from "../types/CoreV1Api.js";
import { rethrowApiErrors } from "./errors.js";
import { listResourceVersionOptions, validateDeletePreconditions } from "./resource-version.js";
import { deleteResource } from "./delete.js";
import { evictPod } from "./eviction.js";

export interface CoreV1ApiOptions {
	ctx: context.Context;
	etcd: Etcd;
	serviceCIDR?: string;
	nodePortRange: NodePortRange;
}

export class CoreV1Api implements CoreV1ApiInterface {
	private readonly ctx: context.Context;
	private readonly namespaces: Store<V1Namespace>;
	private readonly nodes: Store<V1Node>;
	private readonly events: Store<CoreV1Event>;
	private readonly pods: PodStore;
	private readonly podDisruptionBudgets: PodDisruptionBudgetStore;
	private readonly services: Store<V1Service>;
	private readonly configMaps: Store<V1ConfigMap>;
	private readonly secrets: Store<V1Secret>;
	private readonly persistentVolumes: Store<V1PersistentVolume>;
	private readonly persistentVolumeClaims: Store<V1PersistentVolumeClaim>;

	public constructor(options: CoreV1ApiOptions) {
		this.ctx = options.ctx;
		this.namespaces = new NamespaceStore(this.ctx, options.etcd);
		this.nodes = new NodeStore(this.ctx, options.etcd);
		this.events = new EventStore(this.ctx, options.etcd);
		this.pods = new PodStore(this.ctx, options.etcd);
		this.podDisruptionBudgets = new PodDisruptionBudgetStore(this.ctx, options.etcd);
		this.services = new ServiceStore(this.ctx, options.etcd, {
			serviceCIDR: options.serviceCIDR,
			nodePortRange: options.nodePortRange,
		});
		this.configMaps = new ConfigMapStore(this.ctx, options.etcd);
		this.secrets = new SecretStore(this.ctx, options.etcd);
		this.persistentVolumes = new PersistentVolumeStore(this.ctx, options.etcd);
		this.persistentVolumeClaims = new PersistentVolumeClaimStore(this.ctx, options.etcd);
	}

	public async createNamespacedEvent(
		param: CoreV1ApiCreateNamespacedEventRequest,
		_options?: unknown,
	): Promise<CoreV1Event> {
		return await rethrowApiErrors(async () => {
			param.body.metadata ??= {};
			param.body.metadata.namespace ??= param.namespace;
			return await this.events.create(param.body);
		});
	}

	async createNamespace(request: CoreV1ApiCreateNamespaceRequest): Promise<V1Namespace> {
		return await rethrowApiErrors(async () => {
			return await this.namespaces.create(request.body);
		});
	}

	async deleteNamespace(request: CoreV1ApiDeleteNamespaceRequest): Promise<V1Status> {
		return await rethrowApiErrors(async () => {
			await retryConflicts(this.ctx, async () => {
				const namespace = await this.namespaces.get(request.name);
				if (!namespace) {
					throw new NotFound(`namespaces "${request.name}" not found`);
				}
				validateDeletePreconditions("Namespace", request.name, request.body, namespace);

				const finalizers = namespace.spec?.finalizers ?? [];
				if (namespace.metadata?.deletionTimestamp && finalizers.length === 0) {
					await this.namespaces.delete(request.name);
					return;
				}

				if (!namespace.metadata?.deletionTimestamp) {
					namespace.metadata ??= {};
					namespace.metadata.deletionTimestamp = getClock(this.ctx).now();
					namespace.status ??= {};
					namespace.status.phase = "Terminating";
					await this.namespaces.update(request.name, namespace, { skipValidateUpdate: true });
				}
			});
			return {
				status: "Success",
			};
		});
	}

	public async readNamespace(request: CoreV1ApiReadNamespaceRequest): Promise<V1Namespace> {
		return await rethrowApiErrors(async () => {
			const namespace = await this.namespaces.get(request.name);
			if (!namespace) {
				throw new NotFound(`Namespace "${request.name}" not found`);
			}
			return namespace;
		});
	}

	public async readNode(request: CoreV1ApiReadNodeRequest): Promise<V1Node> {
		return await rethrowApiErrors(async () => {
			const node = await this.nodes.get(request.name);
			if (!node) {
				throw new NotFound(`Node "${request.name}" not found`);
			}

			return node;
		});
	}

	public async listNamespacedPod(request: CoreV1ApiListNamespacedPodRequest): Promise<V1PodList> {
		return await rethrowApiErrors(async () => {
			const selector = parseLabelSelector(request.labelSelector);
			const fieldSelector = parseFieldSelector(request.fieldSelector);
			const list = await this.pods.listWithResourceVersion(request.namespace, {
				...listResourceVersionOptions(request),
			});
			return {
				metadata: {
					resourceVersion: list.resourceVersion,
				},
				items: filterByFields(filterByLabels(list.items, selector), fieldSelector),
			};
		});
	}

	public async listNamespacedEvent(
		request: CoreV1ApiListNamespacedEventRequest,
	): Promise<CoreV1EventList> {
		return await rethrowApiErrors(async () => {
			const selector = parseLabelSelector(request.labelSelector);
			const fieldSelector = parseFieldSelector(request.fieldSelector);
			const list = await this.events.listWithResourceVersion(
				request.namespace,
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

	public async listNamespacedService(
		request: CoreV1ApiListNamespacedServiceRequest,
	): Promise<V1ServiceList> {
		return await rethrowApiErrors(async () => {
			const selector = parseLabelSelector(request.labelSelector);
			const fieldSelector = parseFieldSelector(request.fieldSelector);
			const list = await this.services.listWithResourceVersion(
				request.namespace,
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

	public async listPodForAllNamespaces(
		request: CoreV1ApiListPodForAllNamespacesRequest = {},
	): Promise<V1PodList> {
		return await rethrowApiErrors(async () => {
			const selector = parseLabelSelector(request.labelSelector);
			const fieldSelector = parseFieldSelector(request.fieldSelector);
			const list = await this.pods.listWithResourceVersion(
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

	public async listEventForAllNamespaces(
		request: CoreV1ApiListEventForAllNamespacesRequest = {},
	): Promise<CoreV1EventList> {
		return await rethrowApiErrors(async () => {
			const selector = parseLabelSelector(request.labelSelector);
			const fieldSelector = parseFieldSelector(request.fieldSelector);
			const list = await this.events.listWithResourceVersion(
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

	public async listServiceForAllNamespaces(
		request: CoreV1ApiListServiceForAllNamespacesRequest = {},
	): Promise<V1ServiceList> {
		return await rethrowApiErrors(async () => {
			const selector = parseLabelSelector(request.labelSelector);
			const fieldSelector = parseFieldSelector(request.fieldSelector);
			const list = await this.services.listWithResourceVersion(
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

	public async listNamespace(
		request: CoreV1ApiListNamespaceRequest = {},
	): Promise<V1NamespaceList> {
		return await rethrowApiErrors(async () => {
			const selector = parseLabelSelector(request.labelSelector);
			const fieldSelector = parseFieldSelector(request.fieldSelector);
			const list = await this.namespaces.listWithResourceVersion(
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

	public async listNode(request: CoreV1ApiListNodeRequest = {}): Promise<V1NodeList> {
		return await rethrowApiErrors(async () => {
			const selector = parseLabelSelector(request.labelSelector);
			const fieldSelector = parseFieldSelector(request.fieldSelector);
			const list = await this.nodes.listWithResourceVersion(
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

	public async createNode(request: CoreV1ApiCreateNodeRequest): Promise<V1Node> {
		return await rethrowApiErrors(async () => {
			return await this.nodes.create(request.body);
		});
	}

	public async deleteNode(request: CoreV1ApiDeleteNodeRequest): Promise<V1Status> {
		return await rethrowApiErrors(async () => {
			const node = await this.nodes.get(request.name);
			if (!node) {
				throw new NotFound(`Node "${request.name}" not found`);
			}
			validateDeletePreconditions("Node", request.name, request.body, node);

			await this.nodes.delete(request.name);
			return {
				status: "Success",
			};
		});
	}

	public async createNamespacedPod(
		param: CoreV1ApiCreateNamespacedPodRequest,
		_options?: unknown,
	): Promise<V1Pod> {
		return await rethrowApiErrors(async () => {
			param.body.metadata ??= {};
			param.body.metadata.namespace ??= param.namespace;
			return await this.pods.create(param.body);
		});
	}

	public async createNamespacedPodBinding(
		request: CoreV1ApiCreateNamespacedPodBindingRequest,
		_options?: unknown,
	): Promise<V1Binding> {
		return await rethrowApiErrors(async () => {
			request.body.apiVersion ??= "v1";
			request.body.kind ??= "Binding";
			request.body.metadata ??= {};
			request.body.metadata.name ??= request.name;
			request.body.metadata.namespace ??= request.namespace;
			await this.pods.bind(request.name, request.namespace, request.body);
			return request.body;
		});
	}

	public async createNamespacedService(
		param: CoreV1ApiCreateNamespacedServiceRequest,
		_options?: unknown,
	): Promise<V1Service> {
		return await rethrowApiErrors(async () => {
			param.body.metadata ??= {};
			param.body.metadata.namespace ??= param.namespace;
			return await this.services.create(param.body);
		});
	}

	public async readNamespacedPod(request: CoreV1ApiReadNamespacedPodRequest): Promise<V1Pod> {
		return await rethrowApiErrors(async () => {
			const pod = await this.pods.get(request.name, request.namespace);
			if (!pod) {
				throw new NotFound(`Pod "${request.name}" not found`);
			}

			return pod;
		});
	}

	public async readNamespacedEvent(
		request: CoreV1ApiReadNamespacedEventRequest,
	): Promise<CoreV1Event> {
		return await rethrowApiErrors(async () => {
			const event = await this.events.get(request.name, request.namespace);
			if (!event) {
				throw new NotFound(`Event "${request.name}" not found`);
			}

			return event;
		});
	}

	public async readNamespacedService(
		request: CoreV1ApiReadNamespacedServiceRequest,
	): Promise<V1Service> {
		return await rethrowApiErrors(async () => {
			const service = await this.services.get(request.name, request.namespace);
			if (!service) {
				throw new NotFound(`Service "${request.name}" not found`);
			}

			return service;
		});
	}

	public async createNamespacedPodEviction(
		request: CoreV1ApiCreateNamespacedPodEvictionRequest,
	): Promise<V1Eviction> {
		return await rethrowApiErrors(async () => {
			await evictPod(
				this.ctx,
				{ pods: this.pods, podDisruptionBudgets: this.podDisruptionBudgets },
				request,
				async (body) =>
					await this.deleteNamespacedPod({
						name: request.name,
						namespace: request.namespace,
						body,
					}),
			);
			return request.body;
		});
	}

	public async deleteNamespacedPod(request: CoreV1ApiDeleteNamespacedPodRequest): Promise<V1Pod> {
		return await rethrowApiErrors(async () => {
			const pod = await this.pods.get(request.name, request.namespace);
			return await retryConflicts(
				this.ctx,
				async () =>
					await deleteResource(
						this.ctx,
						this.pods,
						"Pod",
						request.name,
						request.namespace,
						request,
						{
							defaultGracePeriodSeconds: podDeletionGracePeriodSeconds(request, pod),
						},
					),
			);
		});
	}

	public async deleteNamespacedService(
		request: CoreV1ApiDeleteNamespacedServiceRequest,
	): Promise<V1Service> {
		return await rethrowApiErrors(async () => {
			return await deleteResource(
				this.ctx,
				this.services,
				"Service",
				request.name,
				request.namespace,
				request,
			);
		});
	}

	public async deleteNamespacedEvent(
		request: CoreV1ApiDeleteNamespacedEventRequest,
	): Promise<V1Status> {
		return await rethrowApiErrors(async () => {
			const event = await this.events.get(request.name, request.namespace);
			if (!event) {
				throw new NotFound(`Event "${request.name}" not found`);
			}
			validateDeletePreconditions("Event", request.name, request.body, event);

			await this.events.delete(request.name, request.namespace);
			return {
				status: "Success",
			};
		});
	}

	public async replaceNamespacedPod(request: CoreV1ApiReplaceNamespacedPodRequest): Promise<V1Pod> {
		return await rethrowApiErrors(async () => {
			const replace = async () => {
				request.body.metadata ??= {};
				request.body.metadata.name = request.name;
				request.body.metadata.namespace ??= request.namespace;
				return await this.pods.update(request.name, request.body);
			};

			if (request.body.metadata?.resourceVersion) {
				return await replace();
			}

			return await retryConflicts(this.ctx, replace);
		});
	}

	public async patchNamespacedPod(
		request: CoreV1ApiPatchNamespacedPodRequest,
		options?: unknown,
	): Promise<V1Pod> {
		return await rethrowApiErrors(async () => {
			const patchStrategy = validatePodPatchContentType(options);
			return await retryConflicts(this.ctx, async () => {
				const pod = await this.pods.get(request.name, request.namespace);
				if (!pod) {
					throw new NotFound(`Pod "${request.name}" not found`);
				}
				validatePatchName(request.body, request.name);
				validatePatchUid(request.body, request.name, pod.metadata?.uid);

				const patched =
					patchStrategy === PatchStrategy.StrategicMergePatch
						? strategicMergePatch(pod, request.body)
						: mergePatch(pod, request.body);
				patched.metadata ??= {};
				patched.metadata.name = request.name;
				patched.metadata.namespace ??= request.namespace;
				return await this.pods.update(request.name, patched);
			});
		});
	}

	public async patchNamespacedPodStatus(
		request: CoreV1ApiPatchNamespacedPodStatusRequest,
		options?: unknown,
	): Promise<V1Pod> {
		return await rethrowApiErrors(async () => {
			validateMergePatchContentType(options);
			return await retryConflicts(this.ctx, async () => {
				const pod = await this.pods.get(request.name, request.namespace);
				if (!pod) {
					throw new NotFound(`Pod "${request.name}" not found`);
				}
				validatePatchName(request.body, request.name);
				validatePatchUid(request.body, request.name, pod.metadata?.uid);

				const patched = mergePatch(pod, request.body);
				patched.metadata ??= {};
				patched.metadata.name = request.name;
				patched.metadata.namespace ??= request.namespace;
				return await this.pods.update(request.name, patched);
			});
		});
	}

	public async replaceNamespacedEvent(
		request: CoreV1ApiReplaceNamespacedEventRequest,
	): Promise<CoreV1Event> {
		return await rethrowApiErrors(async () => {
			request.body.metadata ??= {};
			request.body.metadata.name = request.name;
			request.body.metadata.namespace ??= request.namespace;
			return await this.events.update(request.name, request.body);
		});
	}

	public async replaceNamespacedPodStatus(
		request: CoreV1ApiReplaceNamespacedPodStatusRequest,
	): Promise<V1Pod> {
		return await rethrowApiErrors(async () => {
			const pod = await this.pods.get(request.name, request.namespace);
			if (!pod) {
				throw new NotFound(`Pod "${request.name}" not found`);
			}

			pod.status = request.body.status;
			return await this.pods.update(request.name, pod);
		});
	}

	public async replaceNamespacedService(
		request: CoreV1ApiReplaceNamespacedServiceRequest,
	): Promise<V1Service> {
		return await rethrowApiErrors(async () => {
			request.body.metadata ??= {};
			request.body.metadata.name = request.name;
			request.body.metadata.namespace ??= request.namespace;
			return await this.services.update(request.name, request.body);
		});
	}

	public async patchNamespacedService(
		request: CoreV1ApiPatchNamespacedServiceRequest,
		options?: unknown,
	): Promise<V1Service> {
		return await rethrowApiErrors(async () => {
			validateMergePatchContentType(options);
			return await retryConflicts(this.ctx, async () => {
				const service = await this.services.get(request.name, request.namespace);
				if (!service) {
					throw new NotFound(`Service "${request.name}" not found`);
				}
				validatePatchName(request.body, request.name);

				const patched = mergePatch(service, request.body);
				patched.metadata ??= {};
				patched.metadata.name = request.name;
				patched.metadata.namespace ??= request.namespace;
				return await this.services.update(request.name, patched);
			});
		});
	}

	public async replaceNamespace(request: CoreV1ApiReplaceNamespaceRequest): Promise<V1Namespace> {
		return await rethrowApiErrors(async () => {
			request.body.metadata ??= {};
			request.body.metadata.name = request.name;
			return await this.namespaces.update(request.name, request.body);
		});
	}

	public async patchNamespace(
		request: CoreV1ApiPatchNamespaceRequest,
		options?: unknown,
	): Promise<V1Namespace> {
		return await rethrowApiErrors(async () => {
			validateMergePatchContentType(options);
			return await retryConflicts(this.ctx, async () => {
				const namespace = await this.namespaces.get(request.name);
				if (!namespace) {
					throw new NotFound(`Namespace "${request.name}" not found`);
				}
				validatePatchName(request.body, request.name);

				const patched = mergePatch(namespace, request.body);
				patched.metadata ??= {};
				patched.metadata.name = request.name;
				return await this.namespaces.update(request.name, patched);
			});
		});
	}

	public async replaceNode(request: CoreV1ApiReplaceNodeRequest): Promise<V1Node> {
		return await this.replaceNodeKeeping(request, (current, body) => {
			body.status = current.status;
		});
	}

	public async replaceNodeStatus(request: CoreV1ApiReplaceNodeStatusRequest): Promise<V1Node> {
		return await this.replaceNodeKeeping(request, keepNodeSpec);
	}

	public async readNodeStatus(request: CoreV1ApiReadNodeStatusRequest): Promise<V1Node> {
		return await this.readNode(request);
	}

	public async patchNode(request: CoreV1ApiPatchNodeRequest, options?: unknown): Promise<V1Node> {
		return await this.patchNodeKeeping(request, options, (current, body) => {
			body.status = current.status;
		});
	}

	public async patchNodeStatus(
		request: CoreV1ApiPatchNodeStatusRequest,
		options?: unknown,
	): Promise<V1Node> {
		return await this.patchNodeKeeping(request, options, keepNodeSpec);
	}

	private async replaceNodeKeeping(
		request: CoreV1ApiReplaceNodeRequest,
		keep: (current: V1Node, body: V1Node) => void,
	): Promise<V1Node> {
		return await rethrowApiErrors(async () => {
			const replace = async () => {
				const current = await this.readNode(request);
				const body = deepClone(request.body);
				body.metadata ??= {};
				body.metadata.name = request.name;
				keep(current, body);
				return await this.nodes.update(request.name, body);
			};
			if (request.body.metadata?.resourceVersion) {
				return await replace();
			}
			return await retryConflicts(this.ctx, replace);
		});
	}

	private async patchNodeKeeping(
		request: CoreV1ApiPatchNodeRequest,
		options: unknown,
		keep: (current: V1Node, body: V1Node) => void,
	): Promise<V1Node> {
		return await rethrowApiErrors(async () => {
			validateMergePatchContentType(options);
			return await retryConflicts(this.ctx, async () => {
				const node = await this.readNode(request);
				validatePatchName(request.body, request.name);

				const patched = mergePatch(node, request.body);
				patched.metadata ??= {};
				patched.metadata.name = request.name;
				keep(node, patched);
				return await this.nodes.update(request.name, patched);
			});
		});
	}

	public async createNamespacedConfigMap(
		request: CoreV1ApiCreateNamespacedConfigMapRequest,
	): Promise<V1ConfigMap> {
		return await rethrowApiErrors(async () => {
			request.body.metadata ??= {};
			request.body.metadata.namespace ??= request.namespace;
			return await this.configMaps.create(request.body);
		});
	}

	public async deleteCollectionNamespacedConfigMap(
		request: CoreV1ApiDeleteCollectionNamespacedConfigMapRequest,
	): Promise<V1Status> {
		return await rethrowApiErrors(async () => {
			const list = await this.listResources(this.configMaps, request.namespace, request);
			for (const item of list.items) {
				const name = item.metadata?.name;
				if (name) {
					await deleteResource(
						this.ctx,
						this.configMaps,
						"ConfigMap",
						name,
						request.namespace,
						request,
					);
				}
			}
			return { status: "Success" };
		});
	}

	public async deleteNamespacedConfigMap(
		request: CoreV1ApiDeleteNamespacedConfigMapRequest,
	): Promise<V1Status> {
		return await rethrowApiErrors(async () => {
			await deleteResource(
				this.ctx,
				this.configMaps,
				"ConfigMap",
				request.name,
				request.namespace,
				request,
			);
			return { status: "Success" };
		});
	}

	public async listConfigMapForAllNamespaces(
		request: CoreV1ApiListConfigMapForAllNamespacesRequest = {},
	): Promise<V1ConfigMapList> {
		return await this.listResources(this.configMaps, undefined, request);
	}

	public async listNamespacedConfigMap(
		request: CoreV1ApiListNamespacedConfigMapRequest,
	): Promise<V1ConfigMapList> {
		return await this.listResources(this.configMaps, request.namespace, request);
	}

	public async patchNamespacedConfigMap(
		request: CoreV1ApiPatchNamespacedConfigMapRequest,
		options?: unknown,
	): Promise<V1ConfigMap> {
		return await this.patchNamespacedResource(this.configMaps, "ConfigMap", request, options);
	}

	public async readNamespacedConfigMap(
		request: CoreV1ApiReadNamespacedConfigMapRequest,
	): Promise<V1ConfigMap> {
		return await rethrowApiErrors(async () => {
			const item = await this.configMaps.get(request.name, request.namespace);
			if (!item) {
				throw new NotFound(`configmaps "${request.name}" not found`);
			}
			return item;
		});
	}

	public async replaceNamespacedConfigMap(
		request: CoreV1ApiReplaceNamespacedConfigMapRequest,
	): Promise<V1ConfigMap> {
		return await this.replaceNamespacedResource(this.configMaps, request);
	}

	public async createNamespacedSecret(
		request: CoreV1ApiCreateNamespacedSecretRequest,
	): Promise<V1Secret> {
		return await rethrowApiErrors(async () => {
			request.body.metadata ??= {};
			request.body.metadata.namespace ??= request.namespace;
			return await this.secrets.create(request.body);
		});
	}

	public async deleteCollectionNamespacedSecret(
		request: CoreV1ApiDeleteCollectionNamespacedSecretRequest,
	): Promise<V1Status> {
		return await rethrowApiErrors(async () => {
			const list = await this.listResources(this.secrets, request.namespace, request);
			for (const item of list.items) {
				const name = item.metadata?.name;
				if (name) {
					await deleteResource(this.ctx, this.secrets, "Secret", name, request.namespace, request);
				}
			}
			return { status: "Success" };
		});
	}

	public async deleteNamespacedSecret(
		request: CoreV1ApiDeleteNamespacedSecretRequest,
	): Promise<V1Status> {
		return await rethrowApiErrors(async () => {
			await deleteResource(
				this.ctx,
				this.secrets,
				"Secret",
				request.name,
				request.namespace,
				request,
			);
			return { status: "Success" };
		});
	}

	public async listNamespacedSecret(
		request: CoreV1ApiListNamespacedSecretRequest,
	): Promise<V1SecretList> {
		return await this.listResources(this.secrets, request.namespace, request);
	}

	public async listSecretForAllNamespaces(
		request: CoreV1ApiListSecretForAllNamespacesRequest = {},
	): Promise<V1SecretList> {
		return await this.listResources(this.secrets, undefined, request);
	}

	public async patchNamespacedSecret(
		request: CoreV1ApiPatchNamespacedSecretRequest,
		options?: unknown,
	): Promise<V1Secret> {
		return await this.patchNamespacedResource(this.secrets, "Secret", request, options);
	}

	public async readNamespacedSecret(
		request: CoreV1ApiReadNamespacedSecretRequest,
	): Promise<V1Secret> {
		return await rethrowApiErrors(async () => {
			const item = await this.secrets.get(request.name, request.namespace);
			if (!item) {
				throw new NotFound(`secrets "${request.name}" not found`);
			}
			return item;
		});
	}

	public async replaceNamespacedSecret(
		request: CoreV1ApiReplaceNamespacedSecretRequest,
	): Promise<V1Secret> {
		return await this.replaceNamespacedResource(this.secrets, request);
	}

	public async createPersistentVolume(
		request: CoreV1ApiCreatePersistentVolumeRequest,
	): Promise<V1PersistentVolume> {
		return await rethrowApiErrors(async () => await this.persistentVolumes.create(request.body));
	}

	public async deleteCollectionPersistentVolume(
		request: CoreV1ApiDeleteCollectionPersistentVolumeRequest = {},
	): Promise<V1Status> {
		return await rethrowApiErrors(async () => {
			const list = await this.listResources(this.persistentVolumes, undefined, request);
			for (const item of list.items) {
				const name = item.metadata?.name;
				if (name) {
					await deleteResource(
						this.ctx,
						this.persistentVolumes,
						"PersistentVolume",
						name,
						undefined,
						request,
					);
				}
			}
			return { status: "Success" };
		});
	}

	public async deletePersistentVolume(
		request: CoreV1ApiDeletePersistentVolumeRequest,
	): Promise<V1PersistentVolume> {
		return await rethrowApiErrors(
			async () =>
				await deleteResource(
					this.ctx,
					this.persistentVolumes,
					"PersistentVolume",
					request.name,
					undefined,
					request,
				),
		);
	}

	public async listPersistentVolume(
		request: CoreV1ApiListPersistentVolumeRequest = {},
	): Promise<V1PersistentVolumeList> {
		return await this.listResources(this.persistentVolumes, undefined, request);
	}

	public async patchPersistentVolume(
		request: CoreV1ApiPatchPersistentVolumeRequest,
		options?: unknown,
	): Promise<V1PersistentVolume> {
		return await rethrowApiErrors(async () => {
			const patchStrategy = validatePodPatchContentType(options);
			return await retryConflicts(this.ctx, async () => {
				const current = await this.persistentVolumes.get(request.name);
				if (!current) {
					throw new NotFound(`persistentvolumes "${request.name}" not found`);
				}
				validatePatchName(request.body, request.name);
				const patched =
					patchStrategy === PatchStrategy.StrategicMergePatch
						? strategicMergePatch(current, request.body)
						: mergePatch(current, request.body);
				patched.metadata ??= {};
				patched.metadata.name = request.name;
				return await this.persistentVolumes.update(request.name, patched);
			});
		});
	}

	public async patchPersistentVolumeStatus(
		request: CoreV1ApiPatchPersistentVolumeStatusRequest,
		options?: unknown,
	): Promise<V1PersistentVolume> {
		return await rethrowApiErrors(async () => {
			validatePodPatchContentType(options);
			return await retryConflicts(this.ctx, async () => {
				const current = await this.persistentVolumes.get(request.name);
				if (!current) {
					throw new NotFound(`persistentvolumes "${request.name}" not found`);
				}
				validatePatchName(request.body, request.name);
				const patched = mergePatch(current, request.body);
				current.status = patched.status;
				return await this.persistentVolumes.update(request.name, current, {
					skipValidateUpdate: true,
				});
			});
		});
	}

	public async readPersistentVolume(
		request: CoreV1ApiReadPersistentVolumeRequest,
	): Promise<V1PersistentVolume> {
		return await rethrowApiErrors(async () => {
			const item = await this.persistentVolumes.get(request.name);
			if (!item) {
				throw new NotFound(`persistentvolumes "${request.name}" not found`);
			}
			return item;
		});
	}

	public async readPersistentVolumeStatus(
		request: CoreV1ApiReadPersistentVolumeStatusRequest,
	): Promise<V1PersistentVolume> {
		return await this.readPersistentVolume(request);
	}

	public async replacePersistentVolume(
		request: CoreV1ApiReplacePersistentVolumeRequest,
	): Promise<V1PersistentVolume> {
		return await rethrowApiErrors(async () => {
			const replace = async () => {
				request.body.metadata ??= {};
				request.body.metadata.name = request.name;
				return await this.persistentVolumes.update(request.name, request.body);
			};
			if (request.body.metadata?.resourceVersion) {
				return await replace();
			}
			return await retryConflicts(this.ctx, replace);
		});
	}

	public async replacePersistentVolumeStatus(
		request: CoreV1ApiReplacePersistentVolumeStatusRequest,
	): Promise<V1PersistentVolume> {
		return await rethrowApiErrors(async () => {
			const current = await this.persistentVolumes.get(request.name);
			if (!current) {
				throw new NotFound(`persistentvolumes "${request.name}" not found`);
			}
			current.status = request.body.status;
			return await this.persistentVolumes.update(request.name, current, {
				skipValidateUpdate: true,
			});
		});
	}

	public async createNamespacedPersistentVolumeClaim(
		request: CoreV1ApiCreateNamespacedPersistentVolumeClaimRequest,
	): Promise<V1PersistentVolumeClaim> {
		return await rethrowApiErrors(async () => {
			request.body.metadata ??= {};
			request.body.metadata.namespace ??= request.namespace;
			return await this.persistentVolumeClaims.create(request.body);
		});
	}

	public async deleteCollectionNamespacedPersistentVolumeClaim(
		request: CoreV1ApiDeleteCollectionNamespacedPersistentVolumeClaimRequest,
	): Promise<V1Status> {
		return await rethrowApiErrors(async () => {
			const list = await this.listResources(
				this.persistentVolumeClaims,
				request.namespace,
				request,
			);
			for (const item of list.items) {
				const name = item.metadata?.name;
				if (name) {
					await deleteResource(
						this.ctx,
						this.persistentVolumeClaims,
						"PersistentVolumeClaim",
						name,
						request.namespace,
						request,
					);
				}
			}
			return { status: "Success" };
		});
	}

	public async deleteNamespacedPersistentVolumeClaim(
		request: CoreV1ApiDeleteNamespacedPersistentVolumeClaimRequest,
	): Promise<V1PersistentVolumeClaim> {
		return await rethrowApiErrors(
			async () =>
				await deleteResource(
					this.ctx,
					this.persistentVolumeClaims,
					"PersistentVolumeClaim",
					request.name,
					request.namespace,
					request,
				),
		);
	}

	public async listNamespacedPersistentVolumeClaim(
		request: CoreV1ApiListNamespacedPersistentVolumeClaimRequest,
	): Promise<V1PersistentVolumeClaimList> {
		return await this.listResources(this.persistentVolumeClaims, request.namespace, request);
	}

	public async listPersistentVolumeClaimForAllNamespaces(
		request: CoreV1ApiListPersistentVolumeClaimForAllNamespacesRequest = {},
	): Promise<V1PersistentVolumeClaimList> {
		return await this.listResources(this.persistentVolumeClaims, undefined, request);
	}

	public async patchNamespacedPersistentVolumeClaim(
		request: CoreV1ApiPatchNamespacedPersistentVolumeClaimRequest,
		options?: unknown,
	): Promise<V1PersistentVolumeClaim> {
		return await this.patchNamespacedResource(
			this.persistentVolumeClaims,
			"PersistentVolumeClaim",
			request,
			options,
		);
	}

	public async patchNamespacedPersistentVolumeClaimStatus(
		request: CoreV1ApiPatchNamespacedPersistentVolumeClaimStatusRequest,
		options?: unknown,
	): Promise<V1PersistentVolumeClaim> {
		return await rethrowApiErrors(async () => {
			validatePodPatchContentType(options);
			return await retryConflicts(this.ctx, async () => {
				const current = await this.persistentVolumeClaims.get(request.name, request.namespace);
				if (!current) {
					throw new NotFound(`persistentvolumeclaims "${request.name}" not found`);
				}
				validatePatchName(request.body, request.name);
				const patched = mergePatch(current, request.body);
				current.status = patched.status;
				return await this.persistentVolumeClaims.update(request.name, current, {
					skipValidateUpdate: true,
				});
			});
		});
	}

	public async readNamespacedPersistentVolumeClaim(
		request: CoreV1ApiReadNamespacedPersistentVolumeClaimRequest,
	): Promise<V1PersistentVolumeClaim> {
		return await rethrowApiErrors(async () => {
			const item = await this.persistentVolumeClaims.get(request.name, request.namespace);
			if (!item) {
				throw new NotFound(`persistentvolumeclaims "${request.name}" not found`);
			}
			return item;
		});
	}

	public async readNamespacedPersistentVolumeClaimStatus(
		request: CoreV1ApiReadNamespacedPersistentVolumeClaimStatusRequest,
	): Promise<V1PersistentVolumeClaim> {
		return await this.readNamespacedPersistentVolumeClaim(request);
	}

	public async replaceNamespacedPersistentVolumeClaim(
		request: CoreV1ApiReplaceNamespacedPersistentVolumeClaimRequest,
	): Promise<V1PersistentVolumeClaim> {
		return await this.replaceNamespacedResource(this.persistentVolumeClaims, request);
	}

	public async replaceNamespacedPersistentVolumeClaimStatus(
		request: CoreV1ApiReplaceNamespacedPersistentVolumeClaimStatusRequest,
	): Promise<V1PersistentVolumeClaim> {
		return await rethrowApiErrors(async () => {
			const current = await this.persistentVolumeClaims.get(request.name, request.namespace);
			if (!current) {
				throw new NotFound(`persistentvolumeclaims "${request.name}" not found`);
			}
			current.status = request.body.status;
			return await this.persistentVolumeClaims.update(request.name, current, {
				skipValidateUpdate: true,
			});
		});
	}

	private async listResources<
		T extends V1ConfigMap | V1Secret | V1PersistentVolume | V1PersistentVolumeClaim,
	>(
		store: Store<T>,
		namespace: string | undefined,
		request: {
			_continue?: string;
			fieldSelector?: string;
			labelSelector?: string;
			resourceVersion?: string;
			resourceVersionMatch?: string;
		},
	): Promise<{ metadata: { resourceVersion: string }; items: T[] }> {
		return await rethrowApiErrors(async () => {
			const selector = parseLabelSelector(request.labelSelector);
			const fieldSelector = parseFieldSelector(request.fieldSelector);
			const list = await store.listWithResourceVersion(
				namespace,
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

	private async replaceNamespacedResource<
		T extends V1ConfigMap | V1Secret | V1PersistentVolumeClaim,
	>(store: Store<T>, request: { name: string; namespace: string; body: T }): Promise<T> {
		return await rethrowApiErrors(async () => {
			const replace = async () => {
				request.body.metadata ??= {};
				request.body.metadata.name = request.name;
				request.body.metadata.namespace ??= request.namespace;
				return await store.update(request.name, request.body);
			};
			if (request.body.metadata?.resourceVersion) {
				return await replace();
			}
			return await retryConflicts(this.ctx, replace);
		});
	}

	private async patchNamespacedResource<T extends V1ConfigMap | V1Secret | V1PersistentVolumeClaim>(
		store: Store<T>,
		kind: string,
		request: { name: string; namespace: string; body: unknown },
		options?: unknown,
	): Promise<T> {
		return await rethrowApiErrors(async () => {
			const patchStrategy = validatePodPatchContentType(options);
			return await retryConflicts(this.ctx, async () => {
				const current = await store.get(request.name, request.namespace);
				if (!current) {
					throw new NotFound(`${kind.toLowerCase()}s "${request.name}" not found`);
				}
				validatePatchName(request.body, request.name);
				const patched =
					patchStrategy === PatchStrategy.StrategicMergePatch
						? strategicMergePatch(current, request.body)
						: mergePatch(current, request.body);
				patched.metadata ??= {};
				patched.metadata.name = request.name;
				patched.metadata.namespace ??= request.namespace;
				return await store.update(request.name, patched);
			});
		});
	}
}
import { deepClone } from "../../../../deep-clone.js";

type PatchObject = { [key: string]: PatchValue };
type PatchValue = PatchObject | PatchValue[] | string | number | boolean | null;

function validateMergePatchContentType(options: unknown): void {
	const contentType = getContentType(options);
	if (contentType !== PatchStrategy.MergePatch) {
		throw new UnsupportedMediaType(`Unsupported Media Type: ${contentType ?? ""}`);
	}
}

function validatePodPatchContentType(options: unknown): PatchStrategy {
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

function validatePatchUid(patch: unknown, name: string, uid: string | undefined): void {
	if (!isPatchObject(patch) || !isPatchObject(patch.metadata)) {
		return;
	}
	const patchedUid = patch.metadata.uid;
	if (patchedUid !== undefined && patchedUid !== uid) {
		throw new Invalid(
			`Pod "${name}" is invalid: metadata.uid: Invalid value: "${patchedUid}": field is immutable`,
		);
	}
}

function mergePatch<T extends object>(target: T, patch: unknown): T {
	if (!isPatchObject(patch)) {
		// The real generated client defaults patch requests to JSON Patch when the
		// caller does not set a content type. The simulator currently implements
		// merge patch only; add JSON Patch here if shared tests or user code need it.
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

function podDeletionGracePeriodSeconds(
	request: CoreV1ApiDeleteNamespacedPodRequest,
	pod: V1Pod | undefined,
): number {
	// Models pkg/registry/core/pod/strategy.go CheckGracefulDelete: no kubelet has
	// the pod, or nothing in it runs any more, so there is nothing to wait for.
	if (pod && (!pod.spec?.nodeName || ["Failed", "Succeeded"].includes(pod.status?.phase ?? ""))) {
		return 0;
	}
	return (
		request.gracePeriodSeconds ??
		request.body?.gracePeriodSeconds ??
		pod?.spec?.terminationGracePeriodSeconds ??
		30
	);
}

/** A write to the status subresource changes nothing else. */
function keepNodeSpec(current: V1Node, body: V1Node): void {
	body.spec = current.spec;
}
