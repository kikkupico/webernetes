import { KubeConfig } from "../config.js";
import { isNotFoundError } from "../errors.js";
import {
	AppsV1Api as AppsV1ApiImpl,
	CoreV1Api as CoreV1ApiImpl,
	DiscoveryV1Api as DiscoveryV1ApiImpl,
	BatchV1Api as BatchV1ApiImpl,
	PolicyV1Api as PolicyV1ApiImpl,
	CoordinationV1Api as CoordinationV1ApiImpl,
	NetworkingV1Api as NetworkingV1ApiImpl,
	StorageV1Api as StorageV1ApiImpl,
} from "../gen/apis/impls/index.js";
import type {
	AppsV1Api,
	CoreV1Api,
	DiscoveryV1Api,
	BatchV1Api,
	PolicyV1Api,
	CoordinationV1Api,
	NetworkingV1Api,
	StorageV1Api,
} from "../gen/apis/types/index.js";
import type {
	CoreV1Event,
	CoreV1EventList,
	V1Binding,
	V1ConfigMap,
	V1ConfigMapList,
	V1ControllerRevision,
	V1ControllerRevisionList,
	V1Deployment,
	V1DeploymentList,
	V1EndpointSlice,
	V1EndpointSliceList,
	V1Ingress,
	V1IngressClass,
	V1IngressClassList,
	V1IngressList,
	V1Job,
	V1PodDisruptionBudget,
	V1Lease,
	V1JobList,
	V1PodDisruptionBudgetList,
	V1LeaseList,
	V1Namespace,
	V1NamespaceList,
	V1Node,
	V1NodeList,
	V1PersistentVolume,
	V1PersistentVolumeClaim,
	V1PersistentVolumeClaimList,
	V1PersistentVolumeList,
	V1Pod,
	V1PodList,
	V1ReplicaSet,
	V1ReplicaSetList,
	V1Scale,
	V1Secret,
	V1SecretList,
	V1Service,
	V1ServiceList,
	V1DaemonSet,
	V1StatefulSet,
	V1DaemonSetList,
	V1StatefulSetList,
	V1Status,
	V1StorageClass,
	V1StorageClassList,
	V1VolumeAttachment,
	V1VolumeAttachmentList,
} from "../gen/models/index.js";
import type { KubeClient } from "../types.js";
import type { MaybePromise } from "../../promise.js";
import { Etcd } from "../../cluster/etcd.js";
import type * as context from "../../go/context.js";

export type ClientAction = {
	verb: string;
	resource: string;
	subresource?: string;
	request?: unknown;
};

export type ClientReaction<TObj = unknown, TErr = Error | undefined> = [
	handled: boolean,
	obj: TObj | undefined,
	err: TErr,
];

export type ClientReactor<TObj = unknown, TErr = Error | undefined> = (
	action: ClientAction,
) => MaybePromise<ClientReaction<TObj, TErr>>;

export type TestKubeClientObject =
	| CoreV1Event
	| V1ConfigMap
	| V1ControllerRevision
	| V1Deployment
	| V1EndpointSlice
	| V1Ingress
	| V1IngressClass
	| V1Job
	| V1PodDisruptionBudget
	| V1Lease
	| V1Namespace
	| V1Node
	| V1PersistentVolume
	| V1PersistentVolumeClaim
	| V1Pod
	| V1ReplicaSet
	| V1Secret
	| V1Service
	| V1DaemonSet
	| V1StatefulSet
	| V1StorageClass
	| V1VolumeAttachment;

type ClientReactionObjects = {
	create: {
		jobs: V1Job;
		poddisruptionbudgets: V1PodDisruptionBudget;
		leases: V1Lease;
		ingresses: V1Ingress;
		ingressclasses: V1IngressClass;
		events: CoreV1Event;
		deployments: V1Deployment;
		daemonsets: V1DaemonSet;
		statefulsets: V1StatefulSet;
		controllerrevisions: V1ControllerRevision;
		namespaces: V1Namespace;
		nodes: V1Node;
		pods: V1Pod | V1Binding;
		services: V1Service;
		configmaps: V1ConfigMap;
		secrets: V1Secret;
		persistentvolumes: V1PersistentVolume;
		persistentvolumeclaims: V1PersistentVolumeClaim;
		storageclasses: V1StorageClass;
		volumeattachments: V1VolumeAttachment;
		replicasets: V1ReplicaSet;
		endpointslices: V1EndpointSlice;
	};
	delete: {
		jobs: V1Status;
		poddisruptionbudgets: V1Status;
		leases: V1Status;
		ingresses: V1Status;
		ingressclasses: V1Status;
		events: V1Status;
		deployments: V1Status;
		daemonsets: V1Status;
		statefulsets: V1Status;
		controllerrevisions: V1Status;
		namespaces: V1Status;
		nodes: V1Status;
		pods: V1Pod;
		services: V1Service;
		configmaps: V1Status;
		secrets: V1Status;
		persistentvolumes: V1PersistentVolume | V1Status;
		persistentvolumeclaims: V1PersistentVolumeClaim | V1Status;
		storageclasses: V1StorageClass | V1Status;
		volumeattachments: V1VolumeAttachment | V1Status;
		replicasets: V1Status;
		endpointslices: V1Status;
	};
	get: {
		jobs: V1Job;
		poddisruptionbudgets: V1PodDisruptionBudget;
		leases: V1Lease;
		ingresses: V1Ingress;
		ingressclasses: V1IngressClass;
		events: CoreV1Event;
		deployments: V1Deployment | V1Scale;
		statefulsets: V1StatefulSet | V1Scale;
		controllerrevisions: V1ControllerRevision;
		namespaces: V1Namespace;
		nodes: V1Node;
		pods: V1Pod;
		services: V1Service;
		configmaps: V1ConfigMap;
		secrets: V1Secret;
		persistentvolumes: V1PersistentVolume;
		persistentvolumeclaims: V1PersistentVolumeClaim;
		storageclasses: V1StorageClass;
		volumeattachments: V1VolumeAttachment;
		replicasets: V1ReplicaSet | V1Scale;
		endpointslices: V1EndpointSlice;
	};
	list: {
		jobs: V1JobList;
		poddisruptionbudgets: V1PodDisruptionBudgetList;
		leases: V1LeaseList;
		ingresses: V1IngressList;
		ingressclasses: V1IngressClassList;
		events: CoreV1EventList;
		deployments: V1DeploymentList;
		daemonsets: V1DaemonSetList;
		statefulsets: V1StatefulSetList;
		controllerrevisions: V1ControllerRevisionList;
		namespaces: V1NamespaceList;
		nodes: V1NodeList;
		pods: V1PodList;
		services: V1ServiceList;
		configmaps: V1ConfigMapList;
		secrets: V1SecretList;
		persistentvolumes: V1PersistentVolumeList;
		persistentvolumeclaims: V1PersistentVolumeClaimList;
		storageclasses: V1StorageClassList;
		volumeattachments: V1VolumeAttachmentList;
		replicasets: V1ReplicaSetList;
		endpointslices: V1EndpointSliceList;
	};
	patch: {
		jobs: V1Job;
		poddisruptionbudgets: V1PodDisruptionBudget;
		leases: V1Lease;
		ingresses: V1Ingress;
		ingressclasses: V1IngressClass;
		namespaces: V1Namespace;
		deployments: V1Deployment | V1Scale;
		statefulsets: V1StatefulSet | V1Scale;
		controllerrevisions: V1ControllerRevision;
		nodes: V1Node;
		pods: V1Pod;
		services: V1Service;
		configmaps: V1ConfigMap;
		secrets: V1Secret;
		persistentvolumes: V1PersistentVolume;
		persistentvolumeclaims: V1PersistentVolumeClaim;
		storageclasses: V1StorageClass;
		volumeattachments: V1VolumeAttachment;
		replicasets: V1ReplicaSet | V1Scale;
	};
	update: {
		jobs: V1Job;
		poddisruptionbudgets: V1PodDisruptionBudget;
		leases: V1Lease;
		ingresses: V1Ingress;
		ingressclasses: V1IngressClass;
		events: CoreV1Event;
		deployments: V1Deployment | V1Scale;
		statefulsets: V1StatefulSet | V1Scale;
		controllerrevisions: V1ControllerRevision;
		namespaces: V1Namespace;
		nodes: V1Node;
		pods: V1Pod;
		services: V1Service;
		configmaps: V1ConfigMap;
		secrets: V1Secret;
		persistentvolumes: V1PersistentVolume;
		persistentvolumeclaims: V1PersistentVolumeClaim;
		storageclasses: V1StorageClass;
		volumeattachments: V1VolumeAttachment;
		replicasets: V1ReplicaSet | V1Scale;
		endpointslices: V1EndpointSlice;
	};
};

type ClientVerb = keyof ClientReactionObjects;

type ClientResourceForVerb<TVerb extends ClientVerb> = keyof ClientReactionObjects[TVerb] & string;

type ClientReactionObject<
	TVerb extends ClientVerb,
	TResource extends ClientResourceForVerb<TVerb>,
> = ClientReactionObjects[TVerb][TResource];

type ClientActionHandler = <T>(
	verb: string,
	resource: string,
	subresource: string | undefined,
	request: unknown,
	delegate: () => Promise<T>,
) => Promise<T>;

export class TestKubeClient implements KubeClient {
	readonly appsv1: AppsV1Api;
	readonly corev1: CoreV1Api;
	readonly discoveryv1: DiscoveryV1Api;
	readonly batchv1: BatchV1Api;
	readonly policyv1: PolicyV1Api;
	readonly coordinationv1: CoordinationV1Api;
	readonly networkingv1: NetworkingV1Api;
	readonly storagev1: StorageV1Api;
	private readonly actionList: ClientAction[] = [];
	private readonly reactors: {
		verb: string;
		resource: string;
		reactor: ClientReactor<unknown, unknown>;
	}[] = [];

	constructor(readonly kubeConfig: KubeConfig) {
		this.appsv1 = new RecordingAppsV1Api(
			kubeConfig.makeApiClient(AppsV1ApiImpl),
			this.handle.bind(this),
		);
		this.corev1 = new RecordingCoreV1Api(
			kubeConfig.makeApiClient(CoreV1ApiImpl),
			this.handle.bind(this),
		);
		this.discoveryv1 = new RecordingDiscoveryV1Api(
			kubeConfig.makeApiClient(DiscoveryV1ApiImpl),
			this.handle.bind(this),
		);
		this.batchv1 = new RecordingBatchV1Api(
			kubeConfig.makeApiClient(BatchV1ApiImpl),
			this.handle.bind(this),
		);
		this.policyv1 = new RecordingPolicyV1Api(
			kubeConfig.makeApiClient(PolicyV1ApiImpl),
			this.handle.bind(this),
		);
		this.coordinationv1 = new RecordingCoordinationV1Api(
			kubeConfig.makeApiClient(CoordinationV1ApiImpl),
			this.handle.bind(this),
		);
		this.networkingv1 = new RecordingNetworkingV1Api(
			kubeConfig.makeApiClient(NetworkingV1ApiImpl),
			this.handle.bind(this),
		);
		this.storagev1 = new RecordingStorageV1Api(
			kubeConfig.makeApiClient(StorageV1ApiImpl),
			this.handle.bind(this),
		);
	}

	addReactor<
		TVerb extends ClientVerb,
		TResource extends ClientResourceForVerb<TVerb>,
		TErr = Error | undefined,
	>(
		verb: TVerb,
		resource: TResource,
		reactor: ClientReactor<ClientReactionObject<TVerb, TResource>, TErr>,
	): void;
	addReactor(verb: string, resource: string, reactor: ClientReactor<unknown, unknown>): void;
	addReactor(verb: string, resource: string, reactor: ClientReactor<unknown, unknown>): void {
		this.reactors.push({ verb, resource, reactor });
	}

	actions(): ClientAction[] {
		return [...this.actionList];
	}

	clearActions(): void {
		this.actionList.length = 0;
	}

	private async handle<T>(
		verb: string,
		resource: string,
		subresource: string | undefined,
		request: unknown,
		delegate: () => Promise<T>,
	): Promise<T> {
		const action = { ...clientAction(verb, resource, subresource), request };
		this.actionList.push(action);

		for (const { verb: reactorVerb, resource: reactorResource, reactor } of this.reactors) {
			if (matchesReactor(reactorVerb, verb) && matchesReactor(reactorResource, resource)) {
				const [handled, obj, err] = await reactor(action);
				if (handled) {
					if (err !== undefined) {
						throw err;
					}
					return obj as T;
				}
			}
		}

		return await delegate();
	}
}

export async function newTestKubeClient(
	ctx: context.Context,
	objects: TestKubeClientObject[] = [],
): Promise<[TestKubeClient, KubeConfig]> {
	const kubeConfig = new KubeConfig({
		ctx,
		etcd: new Etcd(ctx),
		nodePortRange: { from: 30000, to: 32767 },
	});
	const client = new TestKubeClient(kubeConfig);
	await seedTestKubeClient(client, objects);
	client.clearActions();
	return [client, kubeConfig];
}

export async function seedTestKubeClient(
	client: TestKubeClient,
	objects: TestKubeClientObject[],
): Promise<void> {
	for (const object of objects) {
		if (object.kind === "Namespace") {
			await ensureNamespaceObject(client, object as V1Namespace);
		}
	}
	for (const object of objects) {
		if (object.kind === "Namespace") {
			continue;
		}
		const namespace = testObjectNamespace(object);
		if (namespace) {
			await ensureNamespace(client, namespace);
		}
		await createTestObject(client, object);
	}
}

async function ensureNamespace(client: TestKubeClient, namespace: string): Promise<void> {
	await ensureNamespaceObject(client, { metadata: { name: namespace } });
}

async function ensureNamespaceObject(
	client: TestKubeClient,
	namespace: V1Namespace,
): Promise<void> {
	const name = namespace.metadata?.name;
	if (!name) {
		throw new Error("namespace test object is missing metadata.name");
	}
	try {
		await client.corev1.readNamespace({ name });
	} catch (error) {
		if (!isNotFoundError(error)) {
			throw error;
		}
		await client.corev1.createNamespace({ body: deepClone(namespace) });
	}
}

async function createTestObject(
	client: TestKubeClient,
	object: TestKubeClientObject,
): Promise<void> {
	const apiVersion = testObjectApiVersion(object);
	const kind = object.kind;
	if (apiVersion === "apps/v1" && kind === "Deployment") {
		await client.appsv1.createNamespacedDeployment({
			namespace: namespacedTestObjectNamespace(object),
			body: deepClone(object as V1Deployment),
		});
		return;
	}
	if (apiVersion === "apps/v1" && kind === "ReplicaSet") {
		await client.appsv1.createNamespacedReplicaSet({
			namespace: namespacedTestObjectNamespace(object),
			body: deepClone(object as V1ReplicaSet),
		});
		return;
	}
	if (apiVersion === "v1" && kind === "Event") {
		await client.corev1.createNamespacedEvent({
			namespace: namespacedTestObjectNamespace(object),
			body: deepClone(object as CoreV1Event),
		});
		return;
	}
	if (apiVersion === "v1" && kind === "Node") {
		await client.corev1.createNode({
			body: deepClone(object as V1Node),
		});
		return;
	}
	if (apiVersion === "v1" && kind === "Pod") {
		await client.corev1.createNamespacedPod({
			namespace: namespacedTestObjectNamespace(object),
			body: deepClone(object as V1Pod),
		});
		return;
	}
	if (apiVersion === "v1" && kind === "Service") {
		await client.corev1.createNamespacedService({
			namespace: namespacedTestObjectNamespace(object),
			body: deepClone(object as V1Service),
		});
		return;
	}
	if (apiVersion === "discovery.k8s.io/v1" && kind === "EndpointSlice") {
		await client.discoveryv1.createNamespacedEndpointSlice({
			namespace: namespacedTestObjectNamespace(object),
			body: deepClone(object as V1EndpointSlice),
		});
		return;
	}
	if (apiVersion === "apps/v1" && kind === "DaemonSet") {
		await client.appsv1.createNamespacedDaemonSet({
			namespace: namespacedTestObjectNamespace(object),
			body: deepClone(object as V1DaemonSet),
		});
		return;
	}
	if (apiVersion === "apps/v1" && kind === "StatefulSet") {
		await client.appsv1.createNamespacedStatefulSet({
			namespace: namespacedTestObjectNamespace(object),
			body: deepClone(object as V1StatefulSet),
		});
		return;
	}
	if (apiVersion === "apps/v1" && kind === "ControllerRevision") {
		await client.appsv1.createNamespacedControllerRevision({
			namespace: namespacedTestObjectNamespace(object),
			body: deepClone(object as V1ControllerRevision),
		});
		return;
	}
	if (apiVersion === "v1" && kind === "ConfigMap") {
		await client.corev1.createNamespacedConfigMap({
			namespace: namespacedTestObjectNamespace(object),
			body: deepClone(object as V1ConfigMap),
		});
		return;
	}
	if (apiVersion === "v1" && kind === "Secret") {
		await client.corev1.createNamespacedSecret({
			namespace: namespacedTestObjectNamespace(object),
			body: deepClone(object as V1Secret),
		});
		return;
	}
	if (apiVersion === "v1" && kind === "PersistentVolume") {
		await client.corev1.createPersistentVolume({
			body: deepClone(object as V1PersistentVolume),
		});
		return;
	}
	if (apiVersion === "v1" && kind === "PersistentVolumeClaim") {
		await client.corev1.createNamespacedPersistentVolumeClaim({
			namespace: namespacedTestObjectNamespace(object),
			body: deepClone(object as V1PersistentVolumeClaim),
		});
		return;
	}
	if (apiVersion === "batch/v1" && kind === "Job") {
		await client.batchv1.createNamespacedJob({
			namespace: namespacedTestObjectNamespace(object),
			body: deepClone(object as V1Job),
		});
		return;
	}
	if (apiVersion === "policy/v1" && kind === "PodDisruptionBudget") {
		await client.policyv1.createNamespacedPodDisruptionBudget({
			namespace: namespacedTestObjectNamespace(object),
			body: deepClone(object as V1PodDisruptionBudget),
		});
		return;
	}
	if (apiVersion === "coordination.k8s.io/v1" && kind === "Lease") {
		await client.coordinationv1.createNamespacedLease({
			namespace: namespacedTestObjectNamespace(object),
			body: deepClone(object as V1Lease),
		});
		return;
	}
	if (apiVersion === "networking.k8s.io/v1" && kind === "Ingress") {
		await client.networkingv1.createNamespacedIngress({
			namespace: namespacedTestObjectNamespace(object),
			body: deepClone(object as V1Ingress),
		});
		return;
	}
	if (apiVersion === "networking.k8s.io/v1" && kind === "IngressClass") {
		await client.networkingv1.createIngressClass({
			body: deepClone(object as V1IngressClass),
		});
		return;
	}
	if (apiVersion === "storage.k8s.io/v1" && kind === "StorageClass") {
		await client.storagev1.createStorageClass({
			body: deepClone(object as V1StorageClass),
		});
		return;
	}
	if (apiVersion === "storage.k8s.io/v1" && kind === "VolumeAttachment") {
		await client.storagev1.createVolumeAttachment({
			body: deepClone(object as V1VolumeAttachment),
		});
		return;
	}
	throw new Error(`unsupported test object ${apiVersion ?? ""}/${kind ?? ""}`);
}

function testObjectApiVersion(object: TestKubeClientObject): string {
	if (!object.apiVersion) {
		throw new Error(`test object ${object.kind ?? ""} is missing apiVersion`);
	}
	return object.apiVersion;
}

function testObjectNamespace(object: TestKubeClientObject): string | undefined {
	switch (object.kind) {
		case "ConfigMap":
		case "ControllerRevision":
		case "Deployment":
		case "EndpointSlice":
		case "Event":
		case "Ingress":
		case "Job":
		case "PodDisruptionBudget":
		case "Lease":
		case "PersistentVolumeClaim":
		case "Pod":
		case "ReplicaSet":
		case "Secret":
		case "Service":
		case "DaemonSet":
			return object.metadata?.namespace ?? "default";
		case "StatefulSet":
			return object.metadata?.namespace ?? "default";
		case "IngressClass":
		case "Namespace":
		case "Node":
		case "PersistentVolume":
		case "StorageClass":
		case "VolumeAttachment":
			return undefined;
		default:
			throw new Error(`unsupported test object kind ${object.kind ?? ""}`);
	}
}

function namespacedTestObjectNamespace(object: TestKubeClientObject): string {
	return testObjectNamespace(object) ?? "default";
}

export function clientAction(verb: string, resource: string, subresource?: string): ClientAction {
	return subresource === undefined ? { verb, resource } : { verb, resource, subresource };
}
import { deepClone } from "../../deep-clone.js";

function matchesReactor(pattern: string, value: string): boolean {
	return pattern === "*" || pattern === value;
}

class RecordingAppsV1Api implements AppsV1Api {
	constructor(
		private readonly delegate: AppsV1Api,
		private readonly handle: ClientActionHandler,
	) {}

	createNamespacedDeployment: AppsV1Api["createNamespacedDeployment"] = async (request) => {
		return await this.handle("create", "deployments", undefined, request, async () => {
			return await this.delegate.createNamespacedDeployment(request);
		});
	};

	deleteCollectionNamespacedDeployment: AppsV1Api["deleteCollectionNamespacedDeployment"] = async (
		request,
	) => {
		return await this.handle("delete", "deployments", undefined, request, async () => {
			return await this.delegate.deleteCollectionNamespacedDeployment(request);
		});
	};

	deleteNamespacedDeployment: AppsV1Api["deleteNamespacedDeployment"] = async (request) => {
		return await this.handle("delete", "deployments", undefined, request, async () => {
			return await this.delegate.deleteNamespacedDeployment(request);
		});
	};

	listDeploymentForAllNamespaces: AppsV1Api["listDeploymentForAllNamespaces"] = async (request) => {
		return await this.handle("list", "deployments", undefined, request, async () => {
			return await this.delegate.listDeploymentForAllNamespaces(request);
		});
	};

	listNamespacedDeployment: AppsV1Api["listNamespacedDeployment"] = async (request) => {
		return await this.handle("list", "deployments", undefined, request, async () => {
			return await this.delegate.listNamespacedDeployment(request);
		});
	};

	patchNamespacedDeployment: AppsV1Api["patchNamespacedDeployment"] = async (request, options) => {
		return await this.handle("patch", "deployments", undefined, request, async () => {
			return await this.delegate.patchNamespacedDeployment(request, options);
		});
	};

	patchNamespacedDeploymentScale: AppsV1Api["patchNamespacedDeploymentScale"] = async (
		request,
		options,
	) => {
		return await this.handle("patch", "deployments", "scale", request, async () => {
			return await this.delegate.patchNamespacedDeploymentScale(request, options);
		});
	};

	patchNamespacedDeploymentStatus: AppsV1Api["patchNamespacedDeploymentStatus"] = async (
		request,
		options,
	) => {
		return await this.handle("patch", "deployments", "status", request, async () => {
			return await this.delegate.patchNamespacedDeploymentStatus(request, options);
		});
	};

	readNamespacedDeployment: AppsV1Api["readNamespacedDeployment"] = async (request) => {
		return await this.handle("get", "deployments", undefined, request, async () => {
			return await this.delegate.readNamespacedDeployment(request);
		});
	};

	readNamespacedDeploymentScale: AppsV1Api["readNamespacedDeploymentScale"] = async (request) => {
		return await this.handle("get", "deployments", "scale", request, async () => {
			return await this.delegate.readNamespacedDeploymentScale(request);
		});
	};

	readNamespacedDeploymentStatus: AppsV1Api["readNamespacedDeploymentStatus"] = async (request) => {
		return await this.handle("get", "deployments", "status", request, async () => {
			return await this.delegate.readNamespacedDeploymentStatus(request);
		});
	};

	replaceNamespacedDeployment: AppsV1Api["replaceNamespacedDeployment"] = async (request) => {
		return await this.handle("update", "deployments", undefined, request, async () => {
			return await this.delegate.replaceNamespacedDeployment(request);
		});
	};

	replaceNamespacedDeploymentScale: AppsV1Api["replaceNamespacedDeploymentScale"] = async (
		request,
	) => {
		return await this.handle("update", "deployments", "scale", request, async () => {
			return await this.delegate.replaceNamespacedDeploymentScale(request);
		});
	};

	replaceNamespacedDeploymentStatus: AppsV1Api["replaceNamespacedDeploymentStatus"] = async (
		request,
	) => {
		return await this.handle("update", "deployments", "status", request, async () => {
			return await this.delegate.replaceNamespacedDeploymentStatus(request);
		});
	};

	createNamespacedReplicaSet: AppsV1Api["createNamespacedReplicaSet"] = async (request) => {
		return await this.handle("create", "replicasets", undefined, request, async () => {
			return await this.delegate.createNamespacedReplicaSet(request);
		});
	};

	deleteCollectionNamespacedReplicaSet: AppsV1Api["deleteCollectionNamespacedReplicaSet"] = async (
		request,
	) => {
		return await this.handle("delete", "replicasets", undefined, request, async () => {
			return await this.delegate.deleteCollectionNamespacedReplicaSet(request);
		});
	};

	deleteNamespacedReplicaSet: AppsV1Api["deleteNamespacedReplicaSet"] = async (request) => {
		return await this.handle("delete", "replicasets", undefined, request, async () => {
			return await this.delegate.deleteNamespacedReplicaSet(request);
		});
	};

	listReplicaSetForAllNamespaces: AppsV1Api["listReplicaSetForAllNamespaces"] = async (request) => {
		return await this.handle("list", "replicasets", undefined, request, async () => {
			return await this.delegate.listReplicaSetForAllNamespaces(request);
		});
	};

	listNamespacedReplicaSet: AppsV1Api["listNamespacedReplicaSet"] = async (request) => {
		return await this.handle("list", "replicasets", undefined, request, async () => {
			return await this.delegate.listNamespacedReplicaSet(request);
		});
	};

	patchNamespacedReplicaSet: AppsV1Api["patchNamespacedReplicaSet"] = async (request, options) => {
		return await this.handle("patch", "replicasets", undefined, request, async () => {
			return await this.delegate.patchNamespacedReplicaSet(request, options);
		});
	};

	patchNamespacedReplicaSetScale: AppsV1Api["patchNamespacedReplicaSetScale"] = async (
		request,
		options,
	) => {
		return await this.handle("patch", "replicasets", "scale", request, async () => {
			return await this.delegate.patchNamespacedReplicaSetScale(request, options);
		});
	};

	patchNamespacedReplicaSetStatus: AppsV1Api["patchNamespacedReplicaSetStatus"] = async (
		request,
		options,
	) => {
		return await this.handle("patch", "replicasets", "status", request, async () => {
			return await this.delegate.patchNamespacedReplicaSetStatus(request, options);
		});
	};

	readNamespacedReplicaSet: AppsV1Api["readNamespacedReplicaSet"] = async (request) => {
		return await this.handle("get", "replicasets", undefined, request, async () => {
			return await this.delegate.readNamespacedReplicaSet(request);
		});
	};

	readNamespacedReplicaSetScale: AppsV1Api["readNamespacedReplicaSetScale"] = async (request) => {
		return await this.handle("get", "replicasets", "scale", request, async () => {
			return await this.delegate.readNamespacedReplicaSetScale(request);
		});
	};

	readNamespacedReplicaSetStatus: AppsV1Api["readNamespacedReplicaSetStatus"] = async (request) => {
		return await this.handle("get", "replicasets", "status", request, async () => {
			return await this.delegate.readNamespacedReplicaSetStatus(request);
		});
	};

	replaceNamespacedReplicaSet: AppsV1Api["replaceNamespacedReplicaSet"] = async (request) => {
		return await this.handle("update", "replicasets", undefined, request, async () => {
			return await this.delegate.replaceNamespacedReplicaSet(request);
		});
	};

	replaceNamespacedReplicaSetScale: AppsV1Api["replaceNamespacedReplicaSetScale"] = async (
		request,
	) => {
		return await this.handle("update", "replicasets", "scale", request, async () => {
			return await this.delegate.replaceNamespacedReplicaSetScale(request);
		});
	};

	replaceNamespacedReplicaSetStatus: AppsV1Api["replaceNamespacedReplicaSetStatus"] = async (
		request,
	) => {
		return await this.handle("update", "replicasets", "status", request, async () => {
			return await this.delegate.replaceNamespacedReplicaSetStatus(request);
		});
	};

	createNamespacedDaemonSet: AppsV1Api["createNamespacedDaemonSet"] = async (request) =>
		await this.handle(
			"create",
			"daemonsets",
			undefined,
			request,
			async () => await this.delegate.createNamespacedDaemonSet(request),
		);
	createNamespacedStatefulSet: AppsV1Api["createNamespacedStatefulSet"] = async (request) =>
		await this.handle(
			"create",
			"statefulsets",
			undefined,
			request,
			async () => await this.delegate.createNamespacedStatefulSet(request),
		);
	deleteCollectionNamespacedDaemonSet: AppsV1Api["deleteCollectionNamespacedDaemonSet"] = async (
		request,
	) =>
		await this.handle(
			"delete",
			"daemonsets",
			undefined,
			request,
			async () => await this.delegate.deleteCollectionNamespacedDaemonSet(request),
		);
	deleteCollectionNamespacedStatefulSet: AppsV1Api["deleteCollectionNamespacedStatefulSet"] =
		async (request) =>
			await this.handle(
				"delete",
				"statefulsets",
				undefined,
				request,
				async () => await this.delegate.deleteCollectionNamespacedStatefulSet(request),
			);
	deleteNamespacedDaemonSet: AppsV1Api["deleteNamespacedDaemonSet"] = async (request) =>
		await this.handle(
			"delete",
			"daemonsets",
			undefined,
			request,
			async () => await this.delegate.deleteNamespacedDaemonSet(request),
		);
	deleteNamespacedStatefulSet: AppsV1Api["deleteNamespacedStatefulSet"] = async (request) =>
		await this.handle(
			"delete",
			"statefulsets",
			undefined,
			request,
			async () => await this.delegate.deleteNamespacedStatefulSet(request),
		);
	listDaemonSetForAllNamespaces: AppsV1Api["listDaemonSetForAllNamespaces"] = async (request) =>
		await this.handle(
			"list",
			"daemonsets",
			undefined,
			request,
			async () => await this.delegate.listDaemonSetForAllNamespaces(request),
		);
	listStatefulSetForAllNamespaces: AppsV1Api["listStatefulSetForAllNamespaces"] = async (request) =>
		await this.handle(
			"list",
			"statefulsets",
			undefined,
			request,
			async () => await this.delegate.listStatefulSetForAllNamespaces(request),
		);
	listNamespacedDaemonSet: AppsV1Api["listNamespacedDaemonSet"] = async (request) =>
		await this.handle(
			"list",
			"daemonsets",
			undefined,
			request,
			async () => await this.delegate.listNamespacedDaemonSet(request),
		);
	listNamespacedStatefulSet: AppsV1Api["listNamespacedStatefulSet"] = async (request) =>
		await this.handle(
			"list",
			"statefulsets",
			undefined,
			request,
			async () => await this.delegate.listNamespacedStatefulSet(request),
		);
	patchNamespacedDaemonSet: AppsV1Api["patchNamespacedDaemonSet"] = async (request, options) =>
		await this.handle(
			"patch",
			"daemonsets",
			undefined,
			request,
			async () => await this.delegate.patchNamespacedDaemonSet(request, options),
		);
	patchNamespacedStatefulSet: AppsV1Api["patchNamespacedStatefulSet"] = async (request, options) =>
		await this.handle(
			"patch",
			"statefulsets",
			undefined,
			request,
			async () => await this.delegate.patchNamespacedStatefulSet(request, options),
		);
	patchNamespacedStatefulSetScale: AppsV1Api["patchNamespacedStatefulSetScale"] = async (
		request,
		options,
	) =>
		await this.handle(
			"patch",
			"statefulsets",
			"scale",
			request,
			async () => await this.delegate.patchNamespacedStatefulSetScale(request, options),
		);
	patchNamespacedDaemonSetStatus: AppsV1Api["patchNamespacedDaemonSetStatus"] = async (
		request,
		options,
	) =>
		await this.handle(
			"patch",
			"daemonsets",
			"status",
			request,
			async () => await this.delegate.patchNamespacedDaemonSetStatus(request, options),
		);
	patchNamespacedStatefulSetStatus: AppsV1Api["patchNamespacedStatefulSetStatus"] = async (
		request,
		options,
	) =>
		await this.handle(
			"patch",
			"statefulsets",
			"status",
			request,
			async () => await this.delegate.patchNamespacedStatefulSetStatus(request, options),
		);
	readNamespacedDaemonSet: AppsV1Api["readNamespacedDaemonSet"] = async (request) =>
		await this.handle(
			"get",
			"daemonsets",
			undefined,
			request,
			async () => await this.delegate.readNamespacedDaemonSet(request),
		);
	readNamespacedStatefulSet: AppsV1Api["readNamespacedStatefulSet"] = async (request) =>
		await this.handle(
			"get",
			"statefulsets",
			undefined,
			request,
			async () => await this.delegate.readNamespacedStatefulSet(request),
		);
	readNamespacedStatefulSetScale: AppsV1Api["readNamespacedStatefulSetScale"] = async (request) =>
		await this.handle(
			"get",
			"statefulsets",
			"scale",
			request,
			async () => await this.delegate.readNamespacedStatefulSetScale(request),
		);
	readNamespacedDaemonSetStatus: AppsV1Api["readNamespacedDaemonSetStatus"] = async (request) =>
		await this.handle(
			"get",
			"daemonsets",
			"status",
			request,
			async () => await this.delegate.readNamespacedDaemonSetStatus(request),
		);
	readNamespacedStatefulSetStatus: AppsV1Api["readNamespacedStatefulSetStatus"] = async (request) =>
		await this.handle(
			"get",
			"statefulsets",
			"status",
			request,
			async () => await this.delegate.readNamespacedStatefulSetStatus(request),
		);
	replaceNamespacedDaemonSet: AppsV1Api["replaceNamespacedDaemonSet"] = async (request) =>
		await this.handle(
			"update",
			"daemonsets",
			undefined,
			request,
			async () => await this.delegate.replaceNamespacedDaemonSet(request),
		);
	replaceNamespacedStatefulSet: AppsV1Api["replaceNamespacedStatefulSet"] = async (request) =>
		await this.handle(
			"update",
			"statefulsets",
			undefined,
			request,
			async () => await this.delegate.replaceNamespacedStatefulSet(request),
		);
	replaceNamespacedStatefulSetScale: AppsV1Api["replaceNamespacedStatefulSetScale"] = async (
		request,
	) =>
		await this.handle(
			"update",
			"statefulsets",
			"scale",
			request,
			async () => await this.delegate.replaceNamespacedStatefulSetScale(request),
		);
	replaceNamespacedDaemonSetStatus: AppsV1Api["replaceNamespacedDaemonSetStatus"] = async (
		request,
	) =>
		await this.handle(
			"update",
			"daemonsets",
			"status",
			request,
			async () => await this.delegate.replaceNamespacedDaemonSetStatus(request),
		);

	replaceNamespacedStatefulSetStatus: AppsV1Api["replaceNamespacedStatefulSetStatus"] = async (
		request,
	) =>
		await this.handle(
			"update",
			"statefulsets",
			"status",
			request,
			async () => await this.delegate.replaceNamespacedStatefulSetStatus(request),
		);

	createNamespacedControllerRevision: AppsV1Api["createNamespacedControllerRevision"] = async (
		request,
	) =>
		await this.handle(
			"create",
			"controllerrevisions",
			undefined,
			request,
			async () => await this.delegate.createNamespacedControllerRevision(request),
		);
	deleteCollectionNamespacedControllerRevision: AppsV1Api["deleteCollectionNamespacedControllerRevision"] =
		async (request) =>
			await this.handle(
				"delete",
				"controllerrevisions",
				undefined,
				request,
				async () => await this.delegate.deleteCollectionNamespacedControllerRevision(request),
			);
	deleteNamespacedControllerRevision: AppsV1Api["deleteNamespacedControllerRevision"] = async (
		request,
	) =>
		await this.handle(
			"delete",
			"controllerrevisions",
			undefined,
			request,
			async () => await this.delegate.deleteNamespacedControllerRevision(request),
		);
	listControllerRevisionForAllNamespaces: AppsV1Api["listControllerRevisionForAllNamespaces"] =
		async (request) =>
			await this.handle(
				"list",
				"controllerrevisions",
				undefined,
				request,
				async () => await this.delegate.listControllerRevisionForAllNamespaces(request),
			);
	listNamespacedControllerRevision: AppsV1Api["listNamespacedControllerRevision"] = async (
		request,
	) =>
		await this.handle(
			"list",
			"controllerrevisions",
			undefined,
			request,
			async () => await this.delegate.listNamespacedControllerRevision(request),
		);
	patchNamespacedControllerRevision: AppsV1Api["patchNamespacedControllerRevision"] = async (
		request,
		options,
	) =>
		await this.handle(
			"patch",
			"controllerrevisions",
			undefined,
			request,
			async () => await this.delegate.patchNamespacedControllerRevision(request, options),
		);
	readNamespacedControllerRevision: AppsV1Api["readNamespacedControllerRevision"] = async (
		request,
	) =>
		await this.handle(
			"get",
			"controllerrevisions",
			undefined,
			request,
			async () => await this.delegate.readNamespacedControllerRevision(request),
		);
	replaceNamespacedControllerRevision: AppsV1Api["replaceNamespacedControllerRevision"] = async (
		request,
	) =>
		await this.handle(
			"update",
			"controllerrevisions",
			undefined,
			request,
			async () => await this.delegate.replaceNamespacedControllerRevision(request),
		);
}

class RecordingCoreV1Api implements CoreV1Api {
	constructor(
		private readonly delegate: CoreV1Api,
		private readonly handle: ClientActionHandler,
	) {}

	createNamespacedEvent: CoreV1Api["createNamespacedEvent"] = async (request) => {
		return await this.handle("create", "events", undefined, request, async () => {
			return await this.delegate.createNamespacedEvent(request);
		});
	};

	createNamespace: CoreV1Api["createNamespace"] = async (request) => {
		return await this.handle("create", "namespaces", undefined, request, async () => {
			return await this.delegate.createNamespace(request);
		});
	};

	createNode: CoreV1Api["createNode"] = async (request) => {
		return await this.handle("create", "nodes", undefined, request, async () => {
			return await this.delegate.createNode(request);
		});
	};

	createNamespacedPodBinding: CoreV1Api["createNamespacedPodBinding"] = async (request) => {
		return await this.handle("create", "pods", "binding", request, async () => {
			return await this.delegate.createNamespacedPodBinding(request);
		});
	};

	createNamespacedPod: CoreV1Api["createNamespacedPod"] = async (request) => {
		return await this.handle("create", "pods", undefined, request, async () => {
			return await this.delegate.createNamespacedPod(request);
		});
	};

	createNamespacedService: CoreV1Api["createNamespacedService"] = async (request) => {
		return await this.handle("create", "services", undefined, request, async () => {
			return await this.delegate.createNamespacedService(request);
		});
	};

	deleteNamespacedEvent: CoreV1Api["deleteNamespacedEvent"] = async (request) => {
		return await this.handle("delete", "events", undefined, request, async () => {
			return await this.delegate.deleteNamespacedEvent(request);
		});
	};

	createNamespacedPodEviction: CoreV1Api["createNamespacedPodEviction"] = async (request) =>
		await this.delegate.createNamespacedPodEviction(request);

	deleteNamespacedPod: CoreV1Api["deleteNamespacedPod"] = async (request) => {
		return await this.handle("delete", "pods", undefined, request, async () => {
			return await this.delegate.deleteNamespacedPod(request);
		});
	};

	deleteNamespacedService: CoreV1Api["deleteNamespacedService"] = async (request) => {
		return await this.handle("delete", "services", undefined, request, async () => {
			return await this.delegate.deleteNamespacedService(request);
		});
	};

	deleteNamespace: CoreV1Api["deleteNamespace"] = async (request) => {
		return await this.handle("delete", "namespaces", undefined, request, async () => {
			return await this.delegate.deleteNamespace(request);
		});
	};

	deleteNode: CoreV1Api["deleteNode"] = async (request) => {
		return await this.handle("delete", "nodes", undefined, request, async () => {
			return await this.delegate.deleteNode(request);
		});
	};

	listEventForAllNamespaces: CoreV1Api["listEventForAllNamespaces"] = async (request) => {
		return await this.handle("list", "events", undefined, request, async () => {
			return await this.delegate.listEventForAllNamespaces(request);
		});
	};

	listNamespace: CoreV1Api["listNamespace"] = async (request) => {
		return await this.handle("list", "namespaces", undefined, request, async () => {
			return await this.delegate.listNamespace(request);
		});
	};

	listNode: CoreV1Api["listNode"] = async (request) => {
		return await this.handle("list", "nodes", undefined, request, async () => {
			return await this.delegate.listNode(request);
		});
	};

	listNamespacedEvent: CoreV1Api["listNamespacedEvent"] = async (request) => {
		return await this.handle("list", "events", undefined, request, async () => {
			return await this.delegate.listNamespacedEvent(request);
		});
	};

	listNamespacedPod: CoreV1Api["listNamespacedPod"] = async (request) => {
		return await this.handle("list", "pods", undefined, request, async () => {
			return await this.delegate.listNamespacedPod(request);
		});
	};

	listNamespacedService: CoreV1Api["listNamespacedService"] = async (request) => {
		return await this.handle("list", "services", undefined, request, async () => {
			return await this.delegate.listNamespacedService(request);
		});
	};

	listPodForAllNamespaces: CoreV1Api["listPodForAllNamespaces"] = async (request) => {
		return await this.handle("list", "pods", undefined, request, async () => {
			return await this.delegate.listPodForAllNamespaces(request);
		});
	};

	listServiceForAllNamespaces: CoreV1Api["listServiceForAllNamespaces"] = async (request) => {
		return await this.handle("list", "services", undefined, request, async () => {
			return await this.delegate.listServiceForAllNamespaces(request);
		});
	};

	readNamespacedEvent: CoreV1Api["readNamespacedEvent"] = async (request) => {
		return await this.handle("get", "events", undefined, request, async () => {
			return await this.delegate.readNamespacedEvent(request);
		});
	};

	readNamespacedPod: CoreV1Api["readNamespacedPod"] = async (request) => {
		return await this.handle("get", "pods", undefined, request, async () => {
			return await this.delegate.readNamespacedPod(request);
		});
	};

	readNamespacedService: CoreV1Api["readNamespacedService"] = async (request) => {
		return await this.handle("get", "services", undefined, request, async () => {
			return await this.delegate.readNamespacedService(request);
		});
	};

	readNamespace: CoreV1Api["readNamespace"] = async (request) => {
		return await this.handle("get", "namespaces", undefined, request, async () => {
			return await this.delegate.readNamespace(request);
		});
	};

	readNode: CoreV1Api["readNode"] = async (request) => {
		return await this.handle("get", "nodes", undefined, request, async () => {
			return await this.delegate.readNode(request);
		});
	};

	patchNamespace: CoreV1Api["patchNamespace"] = async (request, options) => {
		return await this.handle("patch", "namespaces", undefined, request, async () => {
			return await this.delegate.patchNamespace(request, options);
		});
	};

	patchNode: CoreV1Api["patchNode"] = async (request, options) => {
		return await this.handle("patch", "nodes", undefined, request, async () => {
			return await this.delegate.patchNode(request, options);
		});
	};

	patchNamespacedPod: CoreV1Api["patchNamespacedPod"] = async (request, options) => {
		return await this.handle("patch", "pods", undefined, request, async () => {
			return await this.delegate.patchNamespacedPod(request, options);
		});
	};

	patchNamespacedPodStatus: CoreV1Api["patchNamespacedPodStatus"] = async (request, options) => {
		return await this.handle("patch", "pods", "status", request, async () => {
			return await this.delegate.patchNamespacedPodStatus(request, options);
		});
	};

	patchNamespacedService: CoreV1Api["patchNamespacedService"] = async (request, options) => {
		return await this.handle("patch", "services", undefined, request, async () => {
			return await this.delegate.patchNamespacedService(request, options);
		});
	};

	replaceNamespacedEvent: CoreV1Api["replaceNamespacedEvent"] = async (request) => {
		return await this.handle("update", "events", undefined, request, async () => {
			return await this.delegate.replaceNamespacedEvent(request);
		});
	};

	replaceNamespacedPod: CoreV1Api["replaceNamespacedPod"] = async (request) => {
		return await this.handle("update", "pods", undefined, request, async () => {
			return await this.delegate.replaceNamespacedPod(request);
		});
	};

	replaceNamespacedPodStatus: CoreV1Api["replaceNamespacedPodStatus"] = async (request) => {
		return await this.handle("update", "pods", "status", request, async () => {
			return await this.delegate.replaceNamespacedPodStatus(request);
		});
	};

	replaceNamespacedService: CoreV1Api["replaceNamespacedService"] = async (request) => {
		return await this.handle("update", "services", undefined, request, async () => {
			return await this.delegate.replaceNamespacedService(request);
		});
	};

	replaceNamespace: CoreV1Api["replaceNamespace"] = async (request) => {
		return await this.handle("update", "namespaces", undefined, request, async () => {
			return await this.delegate.replaceNamespace(request);
		});
	};

	readNodeStatus: CoreV1Api["readNodeStatus"] = async (request) => {
		return await this.handle("get", "nodes", "status", request, async () => {
			return await this.delegate.readNodeStatus(request);
		});
	};

	patchNodeStatus: CoreV1Api["patchNodeStatus"] = async (request, options) => {
		return await this.handle("patch", "nodes", "status", request, async () => {
			return await this.delegate.patchNodeStatus(request, options);
		});
	};

	replaceNodeStatus: CoreV1Api["replaceNodeStatus"] = async (request) => {
		return await this.handle("update", "nodes", "status", request, async () => {
			return await this.delegate.replaceNodeStatus(request);
		});
	};

	replaceNode: CoreV1Api["replaceNode"] = async (request) => {
		return await this.handle("update", "nodes", undefined, request, async () => {
			return await this.delegate.replaceNode(request);
		});
	};

	createNamespacedConfigMap: CoreV1Api["createNamespacedConfigMap"] = async (request) =>
		await this.handle(
			"create",
			"configmaps",
			undefined,
			request,
			async () => await this.delegate.createNamespacedConfigMap(request),
		);
	deleteCollectionNamespacedConfigMap: CoreV1Api["deleteCollectionNamespacedConfigMap"] = async (
		request,
	) =>
		await this.handle(
			"delete",
			"configmaps",
			undefined,
			request,
			async () => await this.delegate.deleteCollectionNamespacedConfigMap(request),
		);
	deleteNamespacedConfigMap: CoreV1Api["deleteNamespacedConfigMap"] = async (request) =>
		await this.handle(
			"delete",
			"configmaps",
			undefined,
			request,
			async () => await this.delegate.deleteNamespacedConfigMap(request),
		);
	listConfigMapForAllNamespaces: CoreV1Api["listConfigMapForAllNamespaces"] = async (request) =>
		await this.handle(
			"list",
			"configmaps",
			undefined,
			request,
			async () => await this.delegate.listConfigMapForAllNamespaces(request),
		);
	listNamespacedConfigMap: CoreV1Api["listNamespacedConfigMap"] = async (request) =>
		await this.handle(
			"list",
			"configmaps",
			undefined,
			request,
			async () => await this.delegate.listNamespacedConfigMap(request),
		);
	patchNamespacedConfigMap: CoreV1Api["patchNamespacedConfigMap"] = async (request, options) =>
		await this.handle(
			"patch",
			"configmaps",
			undefined,
			request,
			async () => await this.delegate.patchNamespacedConfigMap(request, options),
		);
	readNamespacedConfigMap: CoreV1Api["readNamespacedConfigMap"] = async (request) =>
		await this.handle(
			"get",
			"configmaps",
			undefined,
			request,
			async () => await this.delegate.readNamespacedConfigMap(request),
		);
	replaceNamespacedConfigMap: CoreV1Api["replaceNamespacedConfigMap"] = async (request) =>
		await this.handle(
			"update",
			"configmaps",
			undefined,
			request,
			async () => await this.delegate.replaceNamespacedConfigMap(request),
		);

	createNamespacedSecret: CoreV1Api["createNamespacedSecret"] = async (request) =>
		await this.handle(
			"create",
			"secrets",
			undefined,
			request,
			async () => await this.delegate.createNamespacedSecret(request),
		);
	deleteCollectionNamespacedSecret: CoreV1Api["deleteCollectionNamespacedSecret"] = async (
		request,
	) =>
		await this.handle(
			"delete",
			"secrets",
			undefined,
			request,
			async () => await this.delegate.deleteCollectionNamespacedSecret(request),
		);
	deleteNamespacedSecret: CoreV1Api["deleteNamespacedSecret"] = async (request) =>
		await this.handle(
			"delete",
			"secrets",
			undefined,
			request,
			async () => await this.delegate.deleteNamespacedSecret(request),
		);
	listNamespacedSecret: CoreV1Api["listNamespacedSecret"] = async (request) =>
		await this.handle(
			"list",
			"secrets",
			undefined,
			request,
			async () => await this.delegate.listNamespacedSecret(request),
		);
	listSecretForAllNamespaces: CoreV1Api["listSecretForAllNamespaces"] = async (request) =>
		await this.handle(
			"list",
			"secrets",
			undefined,
			request,
			async () => await this.delegate.listSecretForAllNamespaces(request),
		);
	patchNamespacedSecret: CoreV1Api["patchNamespacedSecret"] = async (request, options) =>
		await this.handle(
			"patch",
			"secrets",
			undefined,
			request,
			async () => await this.delegate.patchNamespacedSecret(request, options),
		);
	readNamespacedSecret: CoreV1Api["readNamespacedSecret"] = async (request) =>
		await this.handle(
			"get",
			"secrets",
			undefined,
			request,
			async () => await this.delegate.readNamespacedSecret(request),
		);
	replaceNamespacedSecret: CoreV1Api["replaceNamespacedSecret"] = async (request) =>
		await this.handle(
			"update",
			"secrets",
			undefined,
			request,
			async () => await this.delegate.replaceNamespacedSecret(request),
		);

	createPersistentVolume: CoreV1Api["createPersistentVolume"] = async (request) =>
		await this.handle(
			"create",
			"persistentvolumes",
			undefined,
			request,
			async () => await this.delegate.createPersistentVolume(request),
		);
	deleteCollectionPersistentVolume: CoreV1Api["deleteCollectionPersistentVolume"] = async (
		request,
	) =>
		await this.handle(
			"delete",
			"persistentvolumes",
			undefined,
			request,
			async () => await this.delegate.deleteCollectionPersistentVolume(request),
		);
	deletePersistentVolume: CoreV1Api["deletePersistentVolume"] = async (request) =>
		await this.handle(
			"delete",
			"persistentvolumes",
			undefined,
			request,
			async () => await this.delegate.deletePersistentVolume(request),
		);
	listPersistentVolume: CoreV1Api["listPersistentVolume"] = async (request) =>
		await this.handle(
			"list",
			"persistentvolumes",
			undefined,
			request,
			async () => await this.delegate.listPersistentVolume(request),
		);
	patchPersistentVolume: CoreV1Api["patchPersistentVolume"] = async (request, options) =>
		await this.handle(
			"patch",
			"persistentvolumes",
			undefined,
			request,
			async () => await this.delegate.patchPersistentVolume(request, options),
		);
	patchPersistentVolumeStatus: CoreV1Api["patchPersistentVolumeStatus"] = async (
		request,
		options,
	) =>
		await this.handle(
			"patch",
			"persistentvolumes",
			"status",
			request,
			async () => await this.delegate.patchPersistentVolumeStatus(request, options),
		);
	readPersistentVolume: CoreV1Api["readPersistentVolume"] = async (request) =>
		await this.handle(
			"get",
			"persistentvolumes",
			undefined,
			request,
			async () => await this.delegate.readPersistentVolume(request),
		);
	readPersistentVolumeStatus: CoreV1Api["readPersistentVolumeStatus"] = async (request) =>
		await this.handle(
			"get",
			"persistentvolumes",
			"status",
			request,
			async () => await this.delegate.readPersistentVolumeStatus(request),
		);
	replacePersistentVolume: CoreV1Api["replacePersistentVolume"] = async (request) =>
		await this.handle(
			"update",
			"persistentvolumes",
			undefined,
			request,
			async () => await this.delegate.replacePersistentVolume(request),
		);
	replacePersistentVolumeStatus: CoreV1Api["replacePersistentVolumeStatus"] = async (request) =>
		await this.handle(
			"update",
			"persistentvolumes",
			"status",
			request,
			async () => await this.delegate.replacePersistentVolumeStatus(request),
		);

	createNamespacedPersistentVolumeClaim: CoreV1Api["createNamespacedPersistentVolumeClaim"] =
		async (request) =>
			await this.handle(
				"create",
				"persistentvolumeclaims",
				undefined,
				request,
				async () => await this.delegate.createNamespacedPersistentVolumeClaim(request),
			);
	deleteCollectionNamespacedPersistentVolumeClaim: CoreV1Api["deleteCollectionNamespacedPersistentVolumeClaim"] =
		async (request) =>
			await this.handle(
				"delete",
				"persistentvolumeclaims",
				undefined,
				request,
				async () => await this.delegate.deleteCollectionNamespacedPersistentVolumeClaim(request),
			);
	deleteNamespacedPersistentVolumeClaim: CoreV1Api["deleteNamespacedPersistentVolumeClaim"] =
		async (request) =>
			await this.handle(
				"delete",
				"persistentvolumeclaims",
				undefined,
				request,
				async () => await this.delegate.deleteNamespacedPersistentVolumeClaim(request),
			);
	listNamespacedPersistentVolumeClaim: CoreV1Api["listNamespacedPersistentVolumeClaim"] = async (
		request,
	) =>
		await this.handle(
			"list",
			"persistentvolumeclaims",
			undefined,
			request,
			async () => await this.delegate.listNamespacedPersistentVolumeClaim(request),
		);
	listPersistentVolumeClaimForAllNamespaces: CoreV1Api["listPersistentVolumeClaimForAllNamespaces"] =
		async (request) =>
			await this.handle(
				"list",
				"persistentvolumeclaims",
				undefined,
				request,
				async () => await this.delegate.listPersistentVolumeClaimForAllNamespaces(request),
			);
	patchNamespacedPersistentVolumeClaim: CoreV1Api["patchNamespacedPersistentVolumeClaim"] = async (
		request,
		options,
	) =>
		await this.handle(
			"patch",
			"persistentvolumeclaims",
			undefined,
			request,
			async () => await this.delegate.patchNamespacedPersistentVolumeClaim(request, options),
		);
	patchNamespacedPersistentVolumeClaimStatus: CoreV1Api["patchNamespacedPersistentVolumeClaimStatus"] =
		async (request, options) =>
			await this.handle(
				"patch",
				"persistentvolumeclaims",
				"status",
				request,
				async () =>
					await this.delegate.patchNamespacedPersistentVolumeClaimStatus(request, options),
			);
	readNamespacedPersistentVolumeClaim: CoreV1Api["readNamespacedPersistentVolumeClaim"] = async (
		request,
	) =>
		await this.handle(
			"get",
			"persistentvolumeclaims",
			undefined,
			request,
			async () => await this.delegate.readNamespacedPersistentVolumeClaim(request),
		);
	readNamespacedPersistentVolumeClaimStatus: CoreV1Api["readNamespacedPersistentVolumeClaimStatus"] =
		async (request) =>
			await this.handle(
				"get",
				"persistentvolumeclaims",
				"status",
				request,
				async () => await this.delegate.readNamespacedPersistentVolumeClaimStatus(request),
			);
	replaceNamespacedPersistentVolumeClaim: CoreV1Api["replaceNamespacedPersistentVolumeClaim"] =
		async (request) =>
			await this.handle(
				"update",
				"persistentvolumeclaims",
				undefined,
				request,
				async () => await this.delegate.replaceNamespacedPersistentVolumeClaim(request),
			);
	replaceNamespacedPersistentVolumeClaimStatus: CoreV1Api["replaceNamespacedPersistentVolumeClaimStatus"] =
		async (request) =>
			await this.handle(
				"update",
				"persistentvolumeclaims",
				"status",
				request,
				async () => await this.delegate.replaceNamespacedPersistentVolumeClaimStatus(request),
			);
}

class RecordingDiscoveryV1Api implements DiscoveryV1Api {
	constructor(
		private readonly delegate: DiscoveryV1Api,
		private readonly handle: ClientActionHandler,
	) {}

	createNamespacedEndpointSlice: DiscoveryV1Api["createNamespacedEndpointSlice"] = async (
		request,
	) => {
		return await this.handle("create", "endpointslices", undefined, request, async () => {
			return await this.delegate.createNamespacedEndpointSlice(request);
		});
	};

	deleteNamespacedEndpointSlice: DiscoveryV1Api["deleteNamespacedEndpointSlice"] = async (
		request,
	) => {
		return await this.handle("delete", "endpointslices", undefined, request, async () => {
			return await this.delegate.deleteNamespacedEndpointSlice(request);
		});
	};

	listEndpointSliceForAllNamespaces: DiscoveryV1Api["listEndpointSliceForAllNamespaces"] = async (
		request,
	) => {
		return await this.handle("list", "endpointslices", undefined, request, async () => {
			return await this.delegate.listEndpointSliceForAllNamespaces(request);
		});
	};

	listNamespacedEndpointSlice: DiscoveryV1Api["listNamespacedEndpointSlice"] = async (request) => {
		return await this.handle("list", "endpointslices", undefined, request, async () => {
			return await this.delegate.listNamespacedEndpointSlice(request);
		});
	};

	readNamespacedEndpointSlice: DiscoveryV1Api["readNamespacedEndpointSlice"] = async (request) => {
		return await this.handle("get", "endpointslices", undefined, request, async () => {
			return await this.delegate.readNamespacedEndpointSlice(request);
		});
	};

	replaceNamespacedEndpointSlice: DiscoveryV1Api["replaceNamespacedEndpointSlice"] = async (
		request,
	) => {
		return await this.handle("update", "endpointslices", undefined, request, async () => {
			return await this.delegate.replaceNamespacedEndpointSlice(request);
		});
	};
}

class RecordingBatchV1Api implements BatchV1Api {
	constructor(
		private readonly delegate: BatchV1Api,
		private readonly handle: ClientActionHandler,
	) {}

	createNamespacedJob: BatchV1Api["createNamespacedJob"] = async (request) =>
		await this.handle(
			"create",
			"jobs",
			undefined,
			request,
			async () => await this.delegate.createNamespacedJob(request),
		);

	deleteCollectionNamespacedJob: BatchV1Api["deleteCollectionNamespacedJob"] = async (request) =>
		await this.handle(
			"delete",
			"jobs",
			undefined,
			request,
			async () => await this.delegate.deleteCollectionNamespacedJob(request),
		);

	deleteNamespacedJob: BatchV1Api["deleteNamespacedJob"] = async (request) =>
		await this.handle(
			"delete",
			"jobs",
			undefined,
			request,
			async () => await this.delegate.deleteNamespacedJob(request),
		);

	listNamespacedJob: BatchV1Api["listNamespacedJob"] = async (request) =>
		await this.handle(
			"list",
			"jobs",
			undefined,
			request,
			async () => await this.delegate.listNamespacedJob(request),
		);

	listJobForAllNamespaces: BatchV1Api["listJobForAllNamespaces"] = async (request) =>
		await this.handle(
			"list",
			"jobs",
			undefined,
			request,
			async () => await this.delegate.listJobForAllNamespaces(request),
		);

	patchNamespacedJob: BatchV1Api["patchNamespacedJob"] = async (request, options) =>
		await this.handle(
			"patch",
			"jobs",
			undefined,
			request,
			async () => await this.delegate.patchNamespacedJob(request, options),
		);

	patchNamespacedJobStatus: BatchV1Api["patchNamespacedJobStatus"] = async (request, options) =>
		await this.handle(
			"patch",
			"jobs",
			"status",
			request,
			async () => await this.delegate.patchNamespacedJobStatus(request, options),
		);

	readNamespacedJob: BatchV1Api["readNamespacedJob"] = async (request) =>
		await this.handle(
			"get",
			"jobs",
			undefined,
			request,
			async () => await this.delegate.readNamespacedJob(request),
		);

	readNamespacedJobStatus: BatchV1Api["readNamespacedJobStatus"] = async (request) =>
		await this.handle(
			"get",
			"jobs",
			"status",
			request,
			async () => await this.delegate.readNamespacedJobStatus(request),
		);

	replaceNamespacedJob: BatchV1Api["replaceNamespacedJob"] = async (request) =>
		await this.handle(
			"update",
			"jobs",
			undefined,
			request,
			async () => await this.delegate.replaceNamespacedJob(request),
		);

	replaceNamespacedJobStatus: BatchV1Api["replaceNamespacedJobStatus"] = async (request) =>
		await this.handle(
			"update",
			"jobs",
			"status",
			request,
			async () => await this.delegate.replaceNamespacedJobStatus(request),
		);
}

class RecordingPolicyV1Api implements PolicyV1Api {
	constructor(
		private readonly delegate: PolicyV1Api,
		private readonly handle: ClientActionHandler,
	) {}

	createNamespacedPodDisruptionBudget: PolicyV1Api["createNamespacedPodDisruptionBudget"] = async (
		request,
	) =>
		await this.handle(
			"create",
			"poddisruptionbudgets",
			undefined,
			request,
			async () => await this.delegate.createNamespacedPodDisruptionBudget(request),
		);

	deleteCollectionNamespacedPodDisruptionBudget: PolicyV1Api["deleteCollectionNamespacedPodDisruptionBudget"] =
		async (request) =>
			await this.handle(
				"delete",
				"poddisruptionbudgets",
				undefined,
				request,
				async () => await this.delegate.deleteCollectionNamespacedPodDisruptionBudget(request),
			);

	deleteNamespacedPodDisruptionBudget: PolicyV1Api["deleteNamespacedPodDisruptionBudget"] = async (
		request,
	) =>
		await this.handle(
			"delete",
			"poddisruptionbudgets",
			undefined,
			request,
			async () => await this.delegate.deleteNamespacedPodDisruptionBudget(request),
		);

	listNamespacedPodDisruptionBudget: PolicyV1Api["listNamespacedPodDisruptionBudget"] = async (
		request,
	) =>
		await this.handle(
			"list",
			"poddisruptionbudgets",
			undefined,
			request,
			async () => await this.delegate.listNamespacedPodDisruptionBudget(request),
		);

	listPodDisruptionBudgetForAllNamespaces: PolicyV1Api["listPodDisruptionBudgetForAllNamespaces"] =
		async (request) =>
			await this.handle(
				"list",
				"poddisruptionbudgets",
				undefined,
				request,
				async () => await this.delegate.listPodDisruptionBudgetForAllNamespaces(request),
			);

	patchNamespacedPodDisruptionBudget: PolicyV1Api["patchNamespacedPodDisruptionBudget"] = async (
		request,
		options,
	) =>
		await this.handle(
			"patch",
			"poddisruptionbudgets",
			undefined,
			request,
			async () => await this.delegate.patchNamespacedPodDisruptionBudget(request, options),
		);

	patchNamespacedPodDisruptionBudgetStatus: PolicyV1Api["patchNamespacedPodDisruptionBudgetStatus"] =
		async (request, options) =>
			await this.handle(
				"patch",
				"poddisruptionbudgets",
				"status",
				request,
				async () => await this.delegate.patchNamespacedPodDisruptionBudgetStatus(request, options),
			);

	readNamespacedPodDisruptionBudget: PolicyV1Api["readNamespacedPodDisruptionBudget"] = async (
		request,
	) =>
		await this.handle(
			"get",
			"poddisruptionbudgets",
			undefined,
			request,
			async () => await this.delegate.readNamespacedPodDisruptionBudget(request),
		);

	readNamespacedPodDisruptionBudgetStatus: PolicyV1Api["readNamespacedPodDisruptionBudgetStatus"] =
		async (request) =>
			await this.handle(
				"get",
				"poddisruptionbudgets",
				"status",
				request,
				async () => await this.delegate.readNamespacedPodDisruptionBudgetStatus(request),
			);

	replaceNamespacedPodDisruptionBudget: PolicyV1Api["replaceNamespacedPodDisruptionBudget"] =
		async (request) =>
			await this.handle(
				"update",
				"poddisruptionbudgets",
				undefined,
				request,
				async () => await this.delegate.replaceNamespacedPodDisruptionBudget(request),
			);

	replaceNamespacedPodDisruptionBudgetStatus: PolicyV1Api["replaceNamespacedPodDisruptionBudgetStatus"] =
		async (request) =>
			await this.handle(
				"update",
				"poddisruptionbudgets",
				"status",
				request,
				async () => await this.delegate.replaceNamespacedPodDisruptionBudgetStatus(request),
			);
}

class RecordingCoordinationV1Api implements CoordinationV1Api {
	constructor(
		private readonly delegate: CoordinationV1Api,
		private readonly handle: ClientActionHandler,
	) {}

	createNamespacedLease: CoordinationV1Api["createNamespacedLease"] = async (request) =>
		await this.handle(
			"create",
			"leases",
			undefined,
			request,
			async () => await this.delegate.createNamespacedLease(request),
		);

	deleteCollectionNamespacedLease: CoordinationV1Api["deleteCollectionNamespacedLease"] = async (
		request,
	) =>
		await this.handle(
			"delete",
			"leases",
			undefined,
			request,
			async () => await this.delegate.deleteCollectionNamespacedLease(request),
		);

	deleteNamespacedLease: CoordinationV1Api["deleteNamespacedLease"] = async (request) =>
		await this.handle(
			"delete",
			"leases",
			undefined,
			request,
			async () => await this.delegate.deleteNamespacedLease(request),
		);

	listNamespacedLease: CoordinationV1Api["listNamespacedLease"] = async (request) =>
		await this.handle(
			"list",
			"leases",
			undefined,
			request,
			async () => await this.delegate.listNamespacedLease(request),
		);

	listLeaseForAllNamespaces: CoordinationV1Api["listLeaseForAllNamespaces"] = async (request) =>
		await this.handle(
			"list",
			"leases",
			undefined,
			request,
			async () => await this.delegate.listLeaseForAllNamespaces(request),
		);

	patchNamespacedLease: CoordinationV1Api["patchNamespacedLease"] = async (request, options) =>
		await this.handle(
			"patch",
			"leases",
			undefined,
			request,
			async () => await this.delegate.patchNamespacedLease(request, options),
		);

	readNamespacedLease: CoordinationV1Api["readNamespacedLease"] = async (request) =>
		await this.handle(
			"get",
			"leases",
			undefined,
			request,
			async () => await this.delegate.readNamespacedLease(request),
		);

	replaceNamespacedLease: CoordinationV1Api["replaceNamespacedLease"] = async (request) =>
		await this.handle(
			"update",
			"leases",
			undefined,
			request,
			async () => await this.delegate.replaceNamespacedLease(request),
		);
}

class RecordingNetworkingV1Api implements NetworkingV1Api {
	constructor(
		private readonly delegate: NetworkingV1Api,
		private readonly handle: ClientActionHandler,
	) {}

	createIngressClass: NetworkingV1Api["createIngressClass"] = async (request) =>
		await this.handle(
			"create",
			"ingressclasses",
			undefined,
			request,
			async () => await this.delegate.createIngressClass(request),
		);

	deleteCollectionIngressClass: NetworkingV1Api["deleteCollectionIngressClass"] = async (request) =>
		await this.handle(
			"delete",
			"ingressclasses",
			undefined,
			request,
			async () => await this.delegate.deleteCollectionIngressClass(request),
		);

	deleteIngressClass: NetworkingV1Api["deleteIngressClass"] = async (request) =>
		await this.handle(
			"delete",
			"ingressclasses",
			undefined,
			request,
			async () => await this.delegate.deleteIngressClass(request),
		);

	listIngressClass: NetworkingV1Api["listIngressClass"] = async (request) =>
		await this.handle(
			"list",
			"ingressclasses",
			undefined,
			request,
			async () => await this.delegate.listIngressClass(request),
		);

	patchIngressClass: NetworkingV1Api["patchIngressClass"] = async (request, options) =>
		await this.handle(
			"patch",
			"ingressclasses",
			undefined,
			request,
			async () => await this.delegate.patchIngressClass(request, options),
		);

	readIngressClass: NetworkingV1Api["readIngressClass"] = async (request) =>
		await this.handle(
			"get",
			"ingressclasses",
			undefined,
			request,
			async () => await this.delegate.readIngressClass(request),
		);

	replaceIngressClass: NetworkingV1Api["replaceIngressClass"] = async (request) =>
		await this.handle(
			"update",
			"ingressclasses",
			undefined,
			request,
			async () => await this.delegate.replaceIngressClass(request),
		);

	createNamespacedIngress: NetworkingV1Api["createNamespacedIngress"] = async (request) =>
		await this.handle(
			"create",
			"ingresses",
			undefined,
			request,
			async () => await this.delegate.createNamespacedIngress(request),
		);

	deleteCollectionNamespacedIngress: NetworkingV1Api["deleteCollectionNamespacedIngress"] = async (
		request,
	) =>
		await this.handle(
			"delete",
			"ingresses",
			undefined,
			request,
			async () => await this.delegate.deleteCollectionNamespacedIngress(request),
		);

	deleteNamespacedIngress: NetworkingV1Api["deleteNamespacedIngress"] = async (request) =>
		await this.handle(
			"delete",
			"ingresses",
			undefined,
			request,
			async () => await this.delegate.deleteNamespacedIngress(request),
		);

	listNamespacedIngress: NetworkingV1Api["listNamespacedIngress"] = async (request) =>
		await this.handle(
			"list",
			"ingresses",
			undefined,
			request,
			async () => await this.delegate.listNamespacedIngress(request),
		);

	listIngressForAllNamespaces: NetworkingV1Api["listIngressForAllNamespaces"] = async (request) =>
		await this.handle(
			"list",
			"ingresses",
			undefined,
			request,
			async () => await this.delegate.listIngressForAllNamespaces(request),
		);

	patchNamespacedIngress: NetworkingV1Api["patchNamespacedIngress"] = async (request, options) =>
		await this.handle(
			"patch",
			"ingresses",
			undefined,
			request,
			async () => await this.delegate.patchNamespacedIngress(request, options),
		);

	readNamespacedIngress: NetworkingV1Api["readNamespacedIngress"] = async (request) =>
		await this.handle(
			"get",
			"ingresses",
			undefined,
			request,
			async () => await this.delegate.readNamespacedIngress(request),
		);

	replaceNamespacedIngress: NetworkingV1Api["replaceNamespacedIngress"] = async (request) =>
		await this.handle(
			"update",
			"ingresses",
			undefined,
			request,
			async () => await this.delegate.replaceNamespacedIngress(request),
		);

	patchNamespacedIngressStatus: NetworkingV1Api["patchNamespacedIngressStatus"] = async (
		request,
		options,
	) =>
		await this.handle(
			"patch",
			"ingresses",
			"status",
			request,
			async () => await this.delegate.patchNamespacedIngressStatus(request, options),
		);

	readNamespacedIngressStatus: NetworkingV1Api["readNamespacedIngressStatus"] = async (request) =>
		await this.handle(
			"get",
			"ingresses",
			"status",
			request,
			async () => await this.delegate.readNamespacedIngressStatus(request),
		);

	replaceNamespacedIngressStatus: NetworkingV1Api["replaceNamespacedIngressStatus"] = async (
		request,
	) =>
		await this.handle(
			"update",
			"ingresses",
			"status",
			request,
			async () => await this.delegate.replaceNamespacedIngressStatus(request),
		);
}

class RecordingStorageV1Api implements StorageV1Api {
	constructor(
		private readonly delegate: StorageV1Api,
		private readonly handle: ClientActionHandler,
	) {}

	createStorageClass: StorageV1Api["createStorageClass"] = async (request) =>
		await this.handle(
			"create",
			"storageclasses",
			undefined,
			request,
			async () => await this.delegate.createStorageClass(request),
		);
	deleteCollectionStorageClass: StorageV1Api["deleteCollectionStorageClass"] = async (request) =>
		await this.handle(
			"delete",
			"storageclasses",
			undefined,
			request,
			async () => await this.delegate.deleteCollectionStorageClass(request),
		);
	deleteStorageClass: StorageV1Api["deleteStorageClass"] = async (request) =>
		await this.handle(
			"delete",
			"storageclasses",
			undefined,
			request,
			async () => await this.delegate.deleteStorageClass(request),
		);
	listStorageClass: StorageV1Api["listStorageClass"] = async (request) =>
		await this.handle(
			"list",
			"storageclasses",
			undefined,
			request,
			async () => await this.delegate.listStorageClass(request),
		);
	patchStorageClass: StorageV1Api["patchStorageClass"] = async (request, options) =>
		await this.handle(
			"patch",
			"storageclasses",
			undefined,
			request,
			async () => await this.delegate.patchStorageClass(request, options),
		);
	readStorageClass: StorageV1Api["readStorageClass"] = async (request) =>
		await this.handle(
			"get",
			"storageclasses",
			undefined,
			request,
			async () => await this.delegate.readStorageClass(request),
		);
	replaceStorageClass: StorageV1Api["replaceStorageClass"] = async (request) =>
		await this.handle(
			"update",
			"storageclasses",
			undefined,
			request,
			async () => await this.delegate.replaceStorageClass(request),
		);

	createVolumeAttachment: StorageV1Api["createVolumeAttachment"] = async (request) =>
		await this.handle(
			"create",
			"volumeattachments",
			undefined,
			request,
			async () => await this.delegate.createVolumeAttachment(request),
		);
	deleteCollectionVolumeAttachment: StorageV1Api["deleteCollectionVolumeAttachment"] = async (
		request,
	) =>
		await this.handle(
			"delete",
			"volumeattachments",
			undefined,
			request,
			async () => await this.delegate.deleteCollectionVolumeAttachment(request),
		);
	deleteVolumeAttachment: StorageV1Api["deleteVolumeAttachment"] = async (request) =>
		await this.handle(
			"delete",
			"volumeattachments",
			undefined,
			request,
			async () => await this.delegate.deleteVolumeAttachment(request),
		);
	listVolumeAttachment: StorageV1Api["listVolumeAttachment"] = async (request) =>
		await this.handle(
			"list",
			"volumeattachments",
			undefined,
			request,
			async () => await this.delegate.listVolumeAttachment(request),
		);
	patchVolumeAttachment: StorageV1Api["patchVolumeAttachment"] = async (request, options) =>
		await this.handle(
			"patch",
			"volumeattachments",
			undefined,
			request,
			async () => await this.delegate.patchVolumeAttachment(request, options),
		);
	patchVolumeAttachmentStatus: StorageV1Api["patchVolumeAttachmentStatus"] = async (
		request,
		options,
	) =>
		await this.handle(
			"patch",
			"volumeattachments",
			"status",
			request,
			async () => await this.delegate.patchVolumeAttachmentStatus(request, options),
		);
	readVolumeAttachment: StorageV1Api["readVolumeAttachment"] = async (request) =>
		await this.handle(
			"get",
			"volumeattachments",
			undefined,
			request,
			async () => await this.delegate.readVolumeAttachment(request),
		);
	readVolumeAttachmentStatus: StorageV1Api["readVolumeAttachmentStatus"] = async (request) =>
		await this.handle(
			"get",
			"volumeattachments",
			"status",
			request,
			async () => await this.delegate.readVolumeAttachmentStatus(request),
		);
	replaceVolumeAttachment: StorageV1Api["replaceVolumeAttachment"] = async (request) =>
		await this.handle(
			"update",
			"volumeattachments",
			undefined,
			request,
			async () => await this.delegate.replaceVolumeAttachment(request),
		);
	replaceVolumeAttachmentStatus: StorageV1Api["replaceVolumeAttachmentStatus"] = async (request) =>
		await this.handle(
			"update",
			"volumeattachments",
			"status",
			request,
			async () => await this.delegate.replaceVolumeAttachmentStatus(request),
		);
}
