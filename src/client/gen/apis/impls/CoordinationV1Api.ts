import { retryConflicts } from "../../../../retry.js";
import { strategicMergePatch } from "../../../../apimachinery/pkg/util/strategicpatch/patch.js";
import { deepClone } from "../../../../deep-clone.js";
import type { Etcd } from "../../../../cluster/etcd.js";
import { LeaseStore, Store } from "../../../../cluster/storage/index.js";
import type * as context from "../../../../go/context.js";
import { BadRequest, NotFound, UnsupportedMediaType } from "../../../errors.js";
import { filterByFields, parseFieldSelector } from "../../../fields.js";
import { filterByLabels, parseLabelSelector } from "../../../labels.js";
import { PatchStrategy } from "../../../patch.js";
import type { V1Lease, V1LeaseList, V1Status } from "../../models/index.js";
import type {
	CoordinationV1Api as CoordinationV1ApiInterface,
	CoordinationV1ApiCreateNamespacedLeaseRequest,
	CoordinationV1ApiDeleteCollectionNamespacedLeaseRequest,
	CoordinationV1ApiDeleteNamespacedLeaseRequest,
	CoordinationV1ApiListLeaseForAllNamespacesRequest,
	CoordinationV1ApiListNamespacedLeaseRequest,
	CoordinationV1ApiPatchNamespacedLeaseRequest,
	CoordinationV1ApiReadNamespacedLeaseRequest,
	CoordinationV1ApiReplaceNamespacedLeaseRequest,
} from "../types/CoordinationV1Api.js";
import { deleteResource } from "./delete.js";
import { rethrowApiErrors } from "./errors.js";
import { listResourceVersionOptions } from "./resource-version.js";

const LEASES = "leases.coordination.k8s.io";

export interface CoordinationV1ApiOptions {
	ctx: context.Context;
	etcd: Etcd;
}

export class CoordinationV1Api implements CoordinationV1ApiInterface {
	private readonly ctx: context.Context;
	private readonly leases: Store<V1Lease>;

	public constructor(options: CoordinationV1ApiOptions) {
		this.ctx = options.ctx;
		this.leases = new LeaseStore(this.ctx, options.etcd);
	}

	public async createNamespacedLease(
		request: CoordinationV1ApiCreateNamespacedLeaseRequest,
	): Promise<V1Lease> {
		return await rethrowApiErrors(async () => {
			const body = deepClone(request.body);
			body.metadata ??= {};
			body.metadata.namespace = request.namespace;
			return await this.leases.create(body);
		});
	}

	public async deleteCollectionNamespacedLease(
		request: CoordinationV1ApiDeleteCollectionNamespacedLeaseRequest,
	): Promise<V1Status> {
		return await rethrowApiErrors(async () => {
			const list = await this.list(this.leases, request.namespace, request);
			for (const item of list.items) {
				const name = item.metadata?.name;
				if (name) {
					await deleteResource(this.ctx, this.leases, LEASES, name, request.namespace, request);
				}
			}
			return { status: "Success" };
		});
	}

	public async deleteNamespacedLease(
		request: CoordinationV1ApiDeleteNamespacedLeaseRequest,
	): Promise<V1Status> {
		return await rethrowApiErrors(async () => {
			await deleteResource(this.ctx, this.leases, LEASES, request.name, request.namespace, request);
			return { status: "Success" };
		});
	}

	public async listNamespacedLease(
		request: CoordinationV1ApiListNamespacedLeaseRequest,
	): Promise<V1LeaseList> {
		return await this.list(this.leases, request.namespace, request);
	}

	public async listLeaseForAllNamespaces(
		request: CoordinationV1ApiListLeaseForAllNamespacesRequest = {},
	): Promise<V1LeaseList> {
		return await this.list(this.leases, undefined, request);
	}

	public async patchNamespacedLease(
		request: CoordinationV1ApiPatchNamespacedLeaseRequest,
		options?: unknown,
	): Promise<V1Lease> {
		return await this.patchResource(this.leases, LEASES, request.namespace, request, options);
	}

	public async readNamespacedLease(
		request: CoordinationV1ApiReadNamespacedLeaseRequest,
	): Promise<V1Lease> {
		return await rethrowApiErrors(
			async () => await this.read(this.leases, LEASES, request.name, request.namespace),
		);
	}

	public async replaceNamespacedLease(
		request: CoordinationV1ApiReplaceNamespacedLeaseRequest,
	): Promise<V1Lease> {
		return await this.replaceResource(this.leases, LEASES, request.namespace, request);
	}

	private async read(
		store: Store<V1Lease>,
		resource: string,
		name: string,
		namespace: string | undefined,
	): Promise<V1Lease> {
		const item = await store.get(name, namespace);
		if (!item) {
			throw new NotFound(`${resource} "${name}" not found`);
		}
		return item;
	}

	private async list(
		store: Store<V1Lease>,
		namespace: string | undefined,
		request: ListRequest,
	): Promise<{ metadata: { resourceVersion: string }; items: V1Lease[] }> {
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

	private async replaceResource(
		store: Store<V1Lease>,
		resource: string,
		namespace: string | undefined,
		request: { name: string; body: V1Lease },
	): Promise<V1Lease> {
		return await rethrowApiErrors(async () => {
			validatePatchName(request.body, request.name);
			const replace = async () => {
				await this.read(store, resource, request.name, namespace);
				const body = deepClone(request.body);
				body.metadata ??= {};
				body.metadata.name = request.name;
				body.metadata.namespace = namespace;
				return await store.update(request.name, body);
			};
			if (request.body.metadata?.resourceVersion) {
				return await replace();
			}
			return await retryConflicts(this.ctx, replace);
		});
	}

	private async patchResource(
		store: Store<V1Lease>,
		resource: string,
		namespace: string | undefined,
		request: { name: string; body: unknown },
		options?: unknown,
	): Promise<V1Lease> {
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
				return await store.update(request.name, patched);
			});
		});
	}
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
