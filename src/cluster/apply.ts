import * as k8s from "../client/index.js";
import { isNotFoundError } from "../client/errors.js";
import { deepEqual } from "../deep-equal.js";
import { retryConflicts } from "../retry.js";
import type { KubernetesObject } from "../client/index.js";
import type { Cluster } from "./cluster.js";

const LAST_APPLIED_ANNOTATION = "kubectl.kubernetes.io/last-applied-configuration";
const MERGE_PATCH_OPTIONS = k8s.setHeaderOptions("Content-Type", k8s.PatchStrategy.MergePatch);

type CoreApplyResource<T, TKind extends string> = Omit<T, "apiVersion" | "kind"> & {
	apiVersion: "v1";
	kind: TKind;
};

type AppsApplyResource<T, TKind extends string> = Omit<T, "apiVersion" | "kind"> & {
	apiVersion: "apps/v1";
	kind: TKind;
};

type NetworkingApplyResource<T, TKind extends string> = Omit<T, "apiVersion" | "kind"> & {
	apiVersion: "networking.k8s.io/v1";
	kind: TKind;
};

type BatchApplyResource<T, TKind extends string> = Omit<T, "apiVersion" | "kind"> & {
	apiVersion: "batch/v1";
	kind: TKind;
};

type PolicyApplyResource<T, TKind extends string> = Omit<T, "apiVersion" | "kind"> & {
	apiVersion: "policy/v1";
	kind: TKind;
};

type StorageApplyResource<T, TKind extends string> = Omit<T, "apiVersion" | "kind"> & {
	apiVersion: "storage.k8s.io/v1";
	kind: TKind;
};

export type ClusterApplyResource =
	| AppsApplyResource<k8s.V1ControllerRevision, "ControllerRevision">
	| AppsApplyResource<k8s.V1Deployment, "Deployment">
	| AppsApplyResource<k8s.V1ReplicaSet, "ReplicaSet">
	| AppsApplyResource<k8s.V1DaemonSet, "DaemonSet">
	| AppsApplyResource<k8s.V1StatefulSet, "StatefulSet">
	| BatchApplyResource<k8s.V1Job, "Job">
	| PolicyApplyResource<k8s.V1PodDisruptionBudget, "PodDisruptionBudget">
	| CoreApplyResource<k8s.V1ConfigMap, "ConfigMap">
	| CoreApplyResource<k8s.V1Namespace, "Namespace">
	| CoreApplyResource<k8s.V1Node, "Node">
	| CoreApplyResource<k8s.V1PersistentVolume, "PersistentVolume">
	| CoreApplyResource<k8s.V1PersistentVolumeClaim, "PersistentVolumeClaim">
	| CoreApplyResource<k8s.V1Pod, "Pod">
	| CoreApplyResource<k8s.V1Secret, "Secret">
	| CoreApplyResource<k8s.V1Service, "Service">
	| NetworkingApplyResource<k8s.V1Ingress, "Ingress">
	| NetworkingApplyResource<k8s.V1IngressClass, "IngressClass">
	| StorageApplyResource<k8s.V1StorageClass, "StorageClass">
	| StorageApplyResource<k8s.V1VolumeAttachment, "VolumeAttachment">;
export type ClusterApplyResult<T extends readonly ClusterApplyResource[]> = {
	-readonly [K in keyof T]: T[K];
};
import { deepClone } from "../deep-clone.js";

export async function applyResources<const T extends readonly ClusterApplyResource[]>(
	cluster: Cluster,
	resources: T,
): Promise<ClusterApplyResult<T>> {
	const applied: ClusterApplyResource[] = [];
	for (const resource of resources) {
		applied.push((await applyResource(cluster, resource)) as ClusterApplyResource);
	}
	return applied as ClusterApplyResult<T>;
}

async function applyResource(
	cluster: Cluster,
	resource: KubernetesObject,
): Promise<KubernetesObject> {
	if (isNamespace(resource)) {
		return await applyNamespace(cluster, resource);
	}
	if (isDeployment(resource)) {
		return await applyDeployment(cluster, resource);
	}
	if (isReplicaSet(resource)) {
		return await applyReplicaSet(cluster, resource);
	}
	if (isNode(resource)) {
		return await applyNode(cluster, resource);
	}
	if (isPod(resource)) {
		return await applyPod(cluster, resource);
	}
	if (isService(resource)) {
		return await applyService(cluster, resource);
	}
	if (isConfigMap(resource)) {
		return await applyNamespacedResource(
			cluster,
			resource,
			(req) => cluster.api.corev1.readNamespacedConfigMap(req),
			(req, opts) => cluster.api.corev1.patchNamespacedConfigMap(req, opts),
			(req) => cluster.api.corev1.createNamespacedConfigMap(req),
		);
	}
	if (isSecret(resource)) {
		return await applyNamespacedResource(
			cluster,
			resource,
			(req) => cluster.api.corev1.readNamespacedSecret(req),
			(req, opts) => cluster.api.corev1.patchNamespacedSecret(req, opts),
			(req) => cluster.api.corev1.createNamespacedSecret(req),
		);
	}
	if (isPersistentVolume(resource)) {
		return await applyClusterResource(
			cluster,
			resource,
			(req) => cluster.api.corev1.readPersistentVolume(req),
			(req, opts) => cluster.api.corev1.patchPersistentVolume(req, opts),
			(req) => cluster.api.corev1.createPersistentVolume(req),
		);
	}
	if (isPersistentVolumeClaim(resource)) {
		return await applyNamespacedResource(
			cluster,
			resource,
			(req) => cluster.api.corev1.readNamespacedPersistentVolumeClaim(req),
			(req, opts) => cluster.api.corev1.patchNamespacedPersistentVolumeClaim(req, opts),
			(req) => cluster.api.corev1.createNamespacedPersistentVolumeClaim(req),
		);
	}
	if (isIngress(resource)) {
		return await applyNamespacedResource(
			cluster,
			resource,
			(req) => cluster.api.networkingv1.readNamespacedIngress(req),
			(req, opts) => cluster.api.networkingv1.patchNamespacedIngress(req, opts),
			(req) => cluster.api.networkingv1.createNamespacedIngress(req),
		);
	}
	if (isIngressClass(resource)) {
		return await applyClusterResource(
			cluster,
			resource,
			(req) => cluster.api.networkingv1.readIngressClass(req),
			(req, opts) => cluster.api.networkingv1.patchIngressClass(req, opts),
			(req) => cluster.api.networkingv1.createIngressClass(req),
		);
	}
	if (isStorageClass(resource)) {
		return await applyClusterResource(
			cluster,
			resource,
			(req) => cluster.api.storagev1.readStorageClass(req),
			(req, opts) => cluster.api.storagev1.patchStorageClass(req, opts),
			(req) => cluster.api.storagev1.createStorageClass(req),
		);
	}
	if (isVolumeAttachment(resource)) {
		return await applyClusterResource(
			cluster,
			resource,
			(req) => cluster.api.storagev1.readVolumeAttachment(req),
			(req, opts) => cluster.api.storagev1.patchVolumeAttachment(req, opts),
			(req) => cluster.api.storagev1.createVolumeAttachment(req),
		);
	}
	if (isDaemonSet(resource)) {
		return await applyNamespacedResource(
			cluster,
			resource,
			(req) => cluster.api.appsv1.readNamespacedDaemonSet(req),
			(req, opts) => cluster.api.appsv1.patchNamespacedDaemonSet(req, opts),
			(req) => cluster.api.appsv1.createNamespacedDaemonSet(req),
		);
	}
	if (isJob(resource)) {
		return await applyNamespacedResource(
			cluster,
			resource,
			(req) => cluster.api.batchv1.readNamespacedJob(req),
			(req, opts) => cluster.api.batchv1.patchNamespacedJob(req, opts),
			(req) => cluster.api.batchv1.createNamespacedJob(req),
		);
	}
	if (isPodDisruptionBudget(resource)) {
		return await applyNamespacedResource(
			cluster,
			resource,
			(req) => cluster.api.policyv1.readNamespacedPodDisruptionBudget(req),
			(req, opts) => cluster.api.policyv1.patchNamespacedPodDisruptionBudget(req, opts),
			(req) => cluster.api.policyv1.createNamespacedPodDisruptionBudget(req),
		);
	}
	if (isStatefulSet(resource)) {
		return await applyNamespacedResource(
			cluster,
			resource,
			(req) => cluster.api.appsv1.readNamespacedStatefulSet(req),
			(req, opts) => cluster.api.appsv1.patchNamespacedStatefulSet(req, opts),
			(req) => cluster.api.appsv1.createNamespacedStatefulSet(req),
		);
	}
	if (isControllerRevision(resource)) {
		return await applyNamespacedResource(
			cluster,
			resource,
			(req) => cluster.api.appsv1.readNamespacedControllerRevision(req),
			(req, opts) => cluster.api.appsv1.patchNamespacedControllerRevision(req, opts),
			(req) => cluster.api.appsv1.createNamespacedControllerRevision(req),
		);
	}
	throw new Error(`Unsupported apply resource ${resourceKey(resource)}`);
}

function isNamespace(resource: KubernetesObject): resource is k8s.V1Namespace {
	return resourceKey(resource) === "v1/Namespace";
}

function isNode(resource: KubernetesObject): resource is k8s.V1Node {
	return resourceKey(resource) === "v1/Node";
}

function isPod(resource: KubernetesObject): resource is k8s.V1Pod {
	return resourceKey(resource) === "v1/Pod";
}

function isService(resource: KubernetesObject): resource is k8s.V1Service {
	return resourceKey(resource) === "v1/Service";
}

function isDeployment(resource: KubernetesObject): resource is k8s.V1Deployment {
	return resourceKey(resource) === "apps/v1/Deployment";
}

function isReplicaSet(resource: KubernetesObject): resource is k8s.V1ReplicaSet {
	return resourceKey(resource) === "apps/v1/ReplicaSet";
}

function isDaemonSet(resource: KubernetesObject): resource is k8s.V1DaemonSet {
	return resourceKey(resource) === "apps/v1/DaemonSet";
}

function isJob(resource: KubernetesObject): resource is k8s.V1Job {
	return resourceKey(resource) === "batch/v1/Job";
}

function isPodDisruptionBudget(resource: KubernetesObject): resource is k8s.V1PodDisruptionBudget {
	return resourceKey(resource) === "policy/v1/PodDisruptionBudget";
}

function isStatefulSet(resource: KubernetesObject): resource is k8s.V1StatefulSet {
	return resourceKey(resource) === "apps/v1/StatefulSet";
}

function isControllerRevision(resource: KubernetesObject): resource is k8s.V1ControllerRevision {
	return resourceKey(resource) === "apps/v1/ControllerRevision";
}

function isConfigMap(resource: KubernetesObject): resource is k8s.V1ConfigMap {
	return resourceKey(resource) === "v1/ConfigMap";
}

function isSecret(resource: KubernetesObject): resource is k8s.V1Secret {
	return resourceKey(resource) === "v1/Secret";
}

function isPersistentVolume(resource: KubernetesObject): resource is k8s.V1PersistentVolume {
	return resourceKey(resource) === "v1/PersistentVolume";
}

function isPersistentVolumeClaim(
	resource: KubernetesObject,
): resource is k8s.V1PersistentVolumeClaim {
	return resourceKey(resource) === "v1/PersistentVolumeClaim";
}

function isIngress(resource: KubernetesObject): resource is k8s.V1Ingress {
	return resourceKey(resource) === "networking.k8s.io/v1/Ingress";
}

function isIngressClass(resource: KubernetesObject): resource is k8s.V1IngressClass {
	return resourceKey(resource) === "networking.k8s.io/v1/IngressClass";
}

function isStorageClass(resource: KubernetesObject): resource is k8s.V1StorageClass {
	return resourceKey(resource) === "storage.k8s.io/v1/StorageClass";
}

function isVolumeAttachment(resource: KubernetesObject): resource is k8s.V1VolumeAttachment {
	return resourceKey(resource) === "storage.k8s.io/v1/VolumeAttachment";
}

async function applyClusterResource<T extends KubernetesObject>(
	cluster: Cluster,
	resource: T,
	readFn: (req: { name: string }) => Promise<T>,
	patchFn: (req: { name: string; body: unknown }, options?: unknown) => Promise<T>,
	createFn: (req: { body: T }) => Promise<T>,
): Promise<T> {
	const desired = prepareDesiredResource(resource, false);
	const name = requiredName(desired);
	try {
		return await retryConflicts(cluster.ctx, async () => {
			const existing = await readFn({ name });
			return await patchFn(
				{
					name,
					body: createApplyPatch(existing, desired),
				},
				MERGE_PATCH_OPTIONS,
			);
		});
	} catch (error) {
		if (!isNotFoundError(error)) {
			throw error;
		}
		return await createFn({ body: withLastApplied(desired) });
	}
}

async function applyNamespacedResource<T extends KubernetesObject>(
	cluster: Cluster,
	resource: T,
	readFn: (req: { name: string; namespace: string }) => Promise<T>,
	patchFn: (
		req: { name: string; namespace: string; body: unknown },
		options?: unknown,
	) => Promise<T>,
	createFn: (req: { namespace: string; body: T }) => Promise<T>,
): Promise<T> {
	const desired = prepareDesiredResource(resource, true);
	const name = requiredName(desired);
	const namespace = requiredNamespace(desired);
	try {
		return await retryConflicts(cluster.ctx, async () => {
			const existing = await readFn({ name, namespace });
			return await patchFn(
				{
					name,
					namespace,
					body: createApplyPatch(existing, desired),
				},
				MERGE_PATCH_OPTIONS,
			);
		});
	} catch (error) {
		if (!isNotFoundError(error)) {
			throw error;
		}
		return await createFn({
			namespace,
			body: withLastApplied(desired),
		});
	}
}

async function applyNamespace(
	cluster: Cluster,
	resource: k8s.V1Namespace,
): Promise<k8s.V1Namespace> {
	const desired = prepareDesiredResource(resource, false);
	const name = requiredName(desired);
	try {
		return await retryConflicts(cluster.ctx, async () => {
			const existing = await cluster.api.corev1.readNamespace({ name });
			return await cluster.api.corev1.patchNamespace(
				{
					name,
					body: createApplyPatch(existing, desired),
				},
				MERGE_PATCH_OPTIONS,
			);
		});
	} catch (error) {
		if (!isNotFoundError(error)) {
			throw error;
		}
		return await cluster.api.corev1.createNamespace({ body: withLastApplied(desired) });
	}
}

async function applyNode(cluster: Cluster, resource: k8s.V1Node): Promise<k8s.V1Node> {
	const desired = prepareDesiredResource(resource, false);
	const name = requiredName(desired);
	try {
		return await retryConflicts(cluster.ctx, async () => {
			const existing = await cluster.api.corev1.readNode({ name });
			return await cluster.api.corev1.patchNode(
				{
					name,
					body: createApplyPatch(existing, desired),
				},
				MERGE_PATCH_OPTIONS,
			);
		});
	} catch (error) {
		if (!isNotFoundError(error)) {
			throw error;
		}
		return await cluster.api.corev1.createNode({ body: withLastApplied(desired) });
	}
}

async function applyPod(cluster: Cluster, resource: k8s.V1Pod): Promise<k8s.V1Pod> {
	const desired = prepareDesiredResource(resource, true);
	const name = requiredName(desired);
	const namespace = requiredNamespace(desired);
	try {
		return await retryConflicts(cluster.ctx, async () => {
			const existing = await cluster.api.corev1.readNamespacedPod({ name, namespace });
			return await cluster.api.corev1.patchNamespacedPod(
				{
					name,
					namespace,
					body: createApplyPatch(existing, desired),
				},
				MERGE_PATCH_OPTIONS,
			);
		});
	} catch (error) {
		if (!isNotFoundError(error)) {
			throw error;
		}
		return await cluster.api.corev1.createNamespacedPod({
			namespace,
			body: withLastApplied(desired),
		});
	}
}

async function applyService(cluster: Cluster, resource: k8s.V1Service): Promise<k8s.V1Service> {
	const desired = prepareDesiredResource(resource, true);
	const name = requiredName(desired);
	const namespace = requiredNamespace(desired);
	try {
		return await retryConflicts(cluster.ctx, async () => {
			const existing = await cluster.api.corev1.readNamespacedService({ name, namespace });
			return await cluster.api.corev1.patchNamespacedService(
				{
					name,
					namespace,
					body: createApplyPatch(existing, desired),
				},
				MERGE_PATCH_OPTIONS,
			);
		});
	} catch (error) {
		if (!isNotFoundError(error)) {
			throw error;
		}
		return await cluster.api.corev1.createNamespacedService({
			namespace,
			body: withLastApplied(desired),
		});
	}
}

async function applyDeployment(
	cluster: Cluster,
	resource: k8s.V1Deployment,
): Promise<k8s.V1Deployment> {
	const desired = prepareDesiredResource(resource, true);
	const name = requiredName(desired);
	const namespace = requiredNamespace(desired);
	try {
		return await retryConflicts(cluster.ctx, async () => {
			const existing = await cluster.api.appsv1.readNamespacedDeployment({ name, namespace });
			return await cluster.api.appsv1.patchNamespacedDeployment(
				{
					name,
					namespace,
					body: createApplyPatch(existing, desired),
				},
				MERGE_PATCH_OPTIONS,
			);
		});
	} catch (error) {
		if (!isNotFoundError(error)) {
			throw error;
		}
		return await cluster.api.appsv1.createNamespacedDeployment({
			namespace,
			body: withLastApplied(desired),
		});
	}
}

async function applyReplicaSet(
	cluster: Cluster,
	resource: k8s.V1ReplicaSet,
): Promise<k8s.V1ReplicaSet> {
	const desired = prepareDesiredResource(resource, true);
	const name = requiredName(desired);
	const namespace = requiredNamespace(desired);
	try {
		return await retryConflicts(cluster.ctx, async () => {
			const existing = await cluster.api.appsv1.readNamespacedReplicaSet({ name, namespace });
			return await cluster.api.appsv1.patchNamespacedReplicaSet(
				{
					name,
					namespace,
					body: createApplyPatch(existing, desired),
				},
				MERGE_PATCH_OPTIONS,
			);
		});
	} catch (error) {
		if (!isNotFoundError(error)) {
			throw error;
		}
		return await cluster.api.appsv1.createNamespacedReplicaSet({
			namespace,
			body: withLastApplied(desired),
		});
	}
}

type PlainObject = { [key: string]: PlainValue };
type PlainValue = PlainObject | PlainValue[] | string | number | boolean | null;

function resourceKey(resource: KubernetesObject): string {
	return `${resource.apiVersion ?? "v1"}/${resource.kind ?? ""}`;
}

function prepareDesiredResource<T extends KubernetesObject>(resource: T, namespaced: boolean): T {
	const desired = deepClone(resource);
	desired.apiVersion ??= "v1";
	desired.metadata ??= {};
	if (namespaced) {
		desired.metadata.namespace ??= "default";
	} else {
		delete desired.metadata.namespace;
	}
	delete (desired as KubernetesObject & { status?: unknown }).status;
	delete desired.metadata.resourceVersion;
	delete desired.metadata.uid;
	delete desired.metadata.creationTimestamp;
	delete desired.metadata.deletionGracePeriodSeconds;
	delete desired.metadata.deletionTimestamp;
	delete desired.metadata.generation;
	delete desired.metadata.managedFields;
	delete desired.metadata.selfLink;
	return desired;
}

function requiredName(resource: KubernetesObject): string {
	const name = resource.metadata?.name;
	if (!name) {
		throw new Error("resource name may not be empty");
	}
	return name;
}

function requiredNamespace(resource: KubernetesObject): string {
	const namespace = resource.metadata?.namespace;
	if (!namespace) {
		throw new Error(`${resourceKey(resource)} apply requires metadata.namespace`);
	}
	return namespace;
}

function createApplyPatch(existing: KubernetesObject, desired: KubernetesObject): PlainObject {
	const previous = previousLastApplied(existing);
	const patch = createThreeWayMergePatch(existing, previous ?? {}, desired);
	const metadata = ensurePlainObject(patch, "metadata");
	const annotations = ensurePlainObject(metadata, "annotations");
	annotations[LAST_APPLIED_ANNOTATION] = lastAppliedValue(desired);
	return patch;
}

function withLastApplied<T extends KubernetesObject>(resource: T): T {
	const annotated = deepClone(resource);
	annotated.metadata ??= {};
	annotated.metadata.annotations ??= {};
	annotated.metadata.annotations[LAST_APPLIED_ANNOTATION] = lastAppliedValue(resource);
	return annotated;
}

function previousLastApplied(resource: KubernetesObject): KubernetesObject | undefined {
	const encoded = resource.metadata?.annotations?.[LAST_APPLIED_ANNOTATION];
	if (!encoded) {
		return undefined;
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(encoded) as unknown;
	} catch {
		return undefined;
	}
	if (!isPlainObject(parsed)) {
		return undefined;
	}
	return parsed as KubernetesObject;
}

function lastAppliedValue(resource: KubernetesObject): string {
	const applied = deepClone(resource);
	const annotations = applied.metadata?.annotations;
	if (annotations) {
		delete annotations[LAST_APPLIED_ANNOTATION];
		if (Object.keys(annotations).length === 0 && applied.metadata) {
			delete applied.metadata.annotations;
		}
	}
	return JSON.stringify(applied);
}

function createThreeWayMergePatch(
	existing: unknown,
	previous: unknown,
	desired: unknown,
): PlainObject {
	const patch: PlainObject = {};
	const existingObject = isPlainObject(existing) ? existing : {};
	const previousObject = isPlainObject(previous) ? previous : {};
	const desiredObject = isPlainObject(desired) ? desired : {};
	const keys = new Set([...Object.keys(previousObject), ...Object.keys(desiredObject)]);

	for (const key of keys) {
		if (!(key in desiredObject)) {
			patch[key] = null;
			continue;
		}

		const desiredValue = desiredObject[key];
		if (desiredValue === undefined) {
			continue;
		}

		const previousValue = previousObject[key];
		const existingValue = existingObject[key];
		if (isPlainObject(desiredValue) && isPlainObject(previousValue)) {
			const childPatch = createThreeWayMergePatch(existingValue, previousValue, desiredValue);
			if (Object.keys(childPatch).length > 0) {
				patch[key] = childPatch;
			}
			continue;
		}

		if (!deepEqual(desiredValue, previousValue)) {
			patch[key] = deepClone(desiredValue);
		}
	}

	return patch;
}

function ensurePlainObject(parent: PlainObject, key: string): PlainObject {
	const current = parent[key];
	if (isPlainObject(current)) {
		return current;
	}
	const next: PlainObject = {};
	parent[key] = next;
	return next;
}

function isPlainObject(value: unknown): value is PlainObject {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
