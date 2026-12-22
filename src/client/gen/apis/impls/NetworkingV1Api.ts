import { retryConflicts } from "../../../../retry.js";
import { strategicMergePatch } from "../../../../apimachinery/pkg/util/strategicpatch/patch.js";
import { deepClone } from "../../../../deep-clone.js";
import type { Etcd } from "../../../../cluster/etcd.js";
import { IngressClassStore, IngressStore, Store } from "../../../../cluster/storage/index.js";
import type * as context from "../../../../go/context.js";
import { BadRequest, NotFound, UnsupportedMediaType } from "../../../errors.js";
import { filterByFields, parseFieldSelector } from "../../../fields.js";
import { filterByLabels, parseLabelSelector } from "../../../labels.js";
import { PatchStrategy } from "../../../patch.js";
import type {
	V1Ingress,
	V1IngressClass,
	V1IngressClassList,
	V1IngressList,
	V1Status,
} from "../../models/index.js";
import type {
	NetworkingV1Api as NetworkingV1ApiInterface,
	NetworkingV1ApiCreateIngressClassRequest,
	NetworkingV1ApiCreateNamespacedIngressRequest,
	NetworkingV1ApiDeleteCollectionIngressClassRequest,
	NetworkingV1ApiDeleteCollectionNamespacedIngressRequest,
	NetworkingV1ApiDeleteIngressClassRequest,
	NetworkingV1ApiDeleteNamespacedIngressRequest,
	NetworkingV1ApiListIngressClassRequest,
	NetworkingV1ApiListIngressForAllNamespacesRequest,
	NetworkingV1ApiListNamespacedIngressRequest,
	NetworkingV1ApiPatchIngressClassRequest,
	NetworkingV1ApiPatchNamespacedIngressRequest,
	NetworkingV1ApiPatchNamespacedIngressStatusRequest,
	NetworkingV1ApiReadIngressClassRequest,
	NetworkingV1ApiReadNamespacedIngressRequest,
	NetworkingV1ApiReadNamespacedIngressStatusRequest,
	NetworkingV1ApiReplaceIngressClassRequest,
	NetworkingV1ApiReplaceNamespacedIngressRequest,
	NetworkingV1ApiReplaceNamespacedIngressStatusRequest,
} from "../types/NetworkingV1Api.js";
import { deleteResource } from "./delete.js";
import { rethrowApiErrors } from "./errors.js";
import { listResourceVersionOptions } from "./resource-version.js";

const INGRESSES = "ingresses.networking.k8s.io";
const INGRESS_CLASSES = "ingressclasses.networking.k8s.io";
const DEFAULT_CLASS_ANNOTATION = "ingressclass.kubernetes.io/is-default-class";
/** The older way to name a class, from before ingressClassName. */
const CLASS_ANNOTATION = "kubernetes.io/ingress.class";

export interface NetworkingV1ApiOptions {
	ctx: context.Context;
	etcd: Etcd;
}

export class NetworkingV1Api implements NetworkingV1ApiInterface {
	private readonly ctx: context.Context;
	private readonly ingresses: Store<V1Ingress>;
	private readonly ingressClasses: Store<V1IngressClass>;

	public constructor(options: NetworkingV1ApiOptions) {
		this.ctx = options.ctx;
		this.ingresses = new IngressStore(this.ctx, options.etcd);
		this.ingressClasses = new IngressClassStore(this.ctx, options.etcd);
	}

	public async createIngressClass(
		request: NetworkingV1ApiCreateIngressClassRequest,
	): Promise<V1IngressClass> {
		return await rethrowApiErrors(async () => await this.ingressClasses.create(request.body));
	}

	public async deleteCollectionIngressClass(
		request: NetworkingV1ApiDeleteCollectionIngressClassRequest = {},
	): Promise<V1Status> {
		return await rethrowApiErrors(async () => {
			const list = await this.list(this.ingressClasses, undefined, request);
			for (const item of list.items) {
				const name = item.metadata?.name;
				if (name) {
					await deleteResource(
						this.ctx,
						this.ingressClasses,
						INGRESS_CLASSES,
						name,
						undefined,
						request,
					);
				}
			}
			return { status: "Success" };
		});
	}

	public async deleteIngressClass(
		request: NetworkingV1ApiDeleteIngressClassRequest,
	): Promise<V1Status> {
		return await rethrowApiErrors(async () => {
			await deleteResource(
				this.ctx,
				this.ingressClasses,
				INGRESS_CLASSES,
				request.name,
				undefined,
				request,
			);
			return { status: "Success" };
		});
	}

	public async listIngressClass(
		request: NetworkingV1ApiListIngressClassRequest = {},
	): Promise<V1IngressClassList> {
		return await this.list(this.ingressClasses, undefined, request);
	}

	public async patchIngressClass(
		request: NetworkingV1ApiPatchIngressClassRequest,
		options?: unknown,
	): Promise<V1IngressClass> {
		return await this.patchResource(
			this.ingressClasses,
			INGRESS_CLASSES,
			undefined,
			request,
			options,
		);
	}

	public async readIngressClass(
		request: NetworkingV1ApiReadIngressClassRequest,
	): Promise<V1IngressClass> {
		return await rethrowApiErrors(
			async () => await this.read(this.ingressClasses, INGRESS_CLASSES, request.name, undefined),
		);
	}

	public async replaceIngressClass(
		request: NetworkingV1ApiReplaceIngressClassRequest,
	): Promise<V1IngressClass> {
		return await this.replaceResource(this.ingressClasses, INGRESS_CLASSES, undefined, request);
	}

	public async createNamespacedIngress(
		request: NetworkingV1ApiCreateNamespacedIngressRequest,
	): Promise<V1Ingress> {
		return await rethrowApiErrors(async () => {
			const body = deepClone(request.body);
			body.metadata ??= {};
			body.metadata.namespace = request.namespace;
			await this.admitDefaultIngressClass(body);
			return await this.ingresses.create(body);
		});
	}

	public async deleteCollectionNamespacedIngress(
		request: NetworkingV1ApiDeleteCollectionNamespacedIngressRequest,
	): Promise<V1Status> {
		return await rethrowApiErrors(async () => {
			const list = await this.list(this.ingresses, request.namespace, request);
			for (const item of list.items) {
				const name = item.metadata?.name;
				if (name) {
					await deleteResource(
						this.ctx,
						this.ingresses,
						INGRESSES,
						name,
						request.namespace,
						request,
					);
				}
			}
			return { status: "Success" };
		});
	}

	public async deleteNamespacedIngress(
		request: NetworkingV1ApiDeleteNamespacedIngressRequest,
	): Promise<V1Status> {
		return await rethrowApiErrors(async () => {
			await deleteResource(
				this.ctx,
				this.ingresses,
				INGRESSES,
				request.name,
				request.namespace,
				request,
			);
			return { status: "Success" };
		});
	}

	public async listNamespacedIngress(
		request: NetworkingV1ApiListNamespacedIngressRequest,
	): Promise<V1IngressList> {
		return await this.list(this.ingresses, request.namespace, request);
	}

	public async listIngressForAllNamespaces(
		request: NetworkingV1ApiListIngressForAllNamespacesRequest = {},
	): Promise<V1IngressList> {
		return await this.list(this.ingresses, undefined, request);
	}

	public async patchNamespacedIngress(
		request: NetworkingV1ApiPatchNamespacedIngressRequest,
		options?: unknown,
	): Promise<V1Ingress> {
		return await this.patchResource(
			this.ingresses,
			INGRESSES,
			request.namespace,
			request,
			options,
			keepStatus,
		);
	}

	public async readNamespacedIngress(
		request: NetworkingV1ApiReadNamespacedIngressRequest,
	): Promise<V1Ingress> {
		return await rethrowApiErrors(
			async () => await this.read(this.ingresses, INGRESSES, request.name, request.namespace),
		);
	}

	public async replaceNamespacedIngress(
		request: NetworkingV1ApiReplaceNamespacedIngressRequest,
	): Promise<V1Ingress> {
		return await this.replaceResource(
			this.ingresses,
			INGRESSES,
			request.namespace,
			request,
			keepStatus,
		);
	}

	public async patchNamespacedIngressStatus(
		request: NetworkingV1ApiPatchNamespacedIngressStatusRequest,
		options?: unknown,
	): Promise<V1Ingress> {
		return await this.patchResource(
			this.ingresses,
			INGRESSES,
			request.namespace,
			request,
			options,
			keepSpec,
		);
	}

	public async readNamespacedIngressStatus(
		request: NetworkingV1ApiReadNamespacedIngressStatusRequest,
	): Promise<V1Ingress> {
		return await this.readNamespacedIngress(request);
	}

	public async replaceNamespacedIngressStatus(
		request: NetworkingV1ApiReplaceNamespacedIngressStatusRequest,
	): Promise<V1Ingress> {
		return await this.replaceResource(
			this.ingresses,
			INGRESSES,
			request.namespace,
			request,
			keepSpec,
		);
	}

	// Models kubernetes/plugin/pkg/admission/network/defaultingressclass/admission.go Admit.
	private async admitDefaultIngressClass(ingress: V1Ingress): Promise<void> {
		if (
			!ingress.spec ||
			ingress.spec.ingressClassName !== undefined ||
			ingress.metadata?.annotations?.[CLASS_ANNOTATION] !== undefined
		) {
			return;
		}
		const created = (item: V1IngressClass) =>
			new Date(item.metadata?.creationTimestamp ?? 0).getTime();
		const [newest] = (await this.ingressClasses.list())
			.filter((item) => item.metadata?.annotations?.[DEFAULT_CLASS_ANNOTATION] === "true")
			.sort(
				(a, b) =>
					created(b) - created(a) || (a.metadata?.name ?? "").localeCompare(b.metadata?.name ?? ""),
			);
		if (newest) {
			ingress.spec.ingressClassName = newest.metadata?.name;
		}
	}

	private async read<T extends V1Ingress | V1IngressClass>(
		store: Store<T>,
		resource: string,
		name: string,
		namespace: string | undefined,
	): Promise<T> {
		const item = await store.get(name, namespace);
		if (!item) {
			throw new NotFound(`${resource} "${name}" not found`);
		}
		return item;
	}

	private async list<T extends V1Ingress | V1IngressClass>(
		store: Store<T>,
		namespace: string | undefined,
		request: ListRequest,
	): Promise<{ metadata: { resourceVersion: string }; items: T[] }> {
		return await rethrowApiErrors(async () => {
			const selector = parseLabelSelector(request.labelSelector);
			const fieldSelector = parseFieldSelector(request.fieldSelector);
			const list = await store.listWithResourceVersion(
				namespace,
				listResourceVersionOptions(request),
			);
			return {
				metadata: { resourceVersion: list.resourceVersion },
				items: filterByFields(filterByLabels(list.items, selector), fieldSelector),
			};
		});
	}

	private async replaceResource<T extends V1Ingress | V1IngressClass>(
		store: Store<T>,
		resource: string,
		namespace: string | undefined,
		request: { name: string; body: T },
		keep?: (current: T, body: T) => void,
	): Promise<T> {
		return await rethrowApiErrors(async () => {
			validatePatchName(request.body, request.name);
			const replace = async () => {
				const current = await this.read(store, resource, request.name, namespace);
				const body = deepClone(request.body);
				body.metadata ??= {};
				body.metadata.name = request.name;
				body.metadata.namespace = namespace;
				keep?.(current, body);
				return await store.update(request.name, body);
			};
			if (request.body.metadata?.resourceVersion) {
				return await replace();
			}
			return await retryConflicts(this.ctx, replace);
		});
	}

	private async patchResource<T extends V1Ingress | V1IngressClass>(
		store: Store<T>,
		resource: string,
		namespace: string | undefined,
		request: { name: string; body: unknown },
		options?: unknown,
		keep?: (current: T, body: T) => void,
	): Promise<T> {
		return await rethrowApiErrors(async () => {
			const patchStrategy = validatePatchContentType(options);
			return await retryConflicts(this.ctx, async () => {
				const current = await this.read(store, resource, request.name, namespace);
				validatePatchName(request.body, request.name);
				const patched =
					patchStrategy === PatchStrategy.StrategicMergePatch
						? strategicMergePatch(current, request.body)
						: mergePatch(current, request.body);
				patched.metadata ??= {};
				patched.metadata.name = request.name;
				patched.metadata.namespace = namespace;
				keep?.(current, patched);
				return await store.update(request.name, patched);
			});
		});
	}
}

/** Status is only written through its subresource: a write to the Ingress leaves it as it was. */
function keepStatus(current: V1Ingress, body: V1Ingress): void {
	body.status = current.status;
}

/** A write to the status subresource changes nothing else. */
function keepSpec(current: V1Ingress, body: V1Ingress): void {
	body.spec = current.spec;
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

function validatePatchContentType(options: unknown): PatchStrategy {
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
