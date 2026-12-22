import { retryConflicts } from "../../../../retry.js";
import { strategicMergePatch } from "../../../../apimachinery/pkg/util/strategicpatch/patch.js";
import { deepClone } from "../../../../deep-clone.js";
import type { Etcd } from "../../../../cluster/etcd.js";
import { PodDisruptionBudgetStore, Store } from "../../../../cluster/storage/index.js";
import type * as context from "../../../../go/context.js";
import { BadRequest, NotFound, UnsupportedMediaType } from "../../../errors.js";
import { filterByFields, parseFieldSelector } from "../../../fields.js";
import { filterByLabels, parseLabelSelector } from "../../../labels.js";
import { PatchStrategy } from "../../../patch.js";
import type {
	V1PodDisruptionBudget,
	V1PodDisruptionBudgetList,
	V1Status,
} from "../../models/index.js";
import type {
	PolicyV1Api as PolicyV1ApiInterface,
	PolicyV1ApiCreateNamespacedPodDisruptionBudgetRequest,
	PolicyV1ApiDeleteCollectionNamespacedPodDisruptionBudgetRequest,
	PolicyV1ApiDeleteNamespacedPodDisruptionBudgetRequest,
	PolicyV1ApiListPodDisruptionBudgetForAllNamespacesRequest,
	PolicyV1ApiListNamespacedPodDisruptionBudgetRequest,
	PolicyV1ApiPatchNamespacedPodDisruptionBudgetRequest,
	PolicyV1ApiPatchNamespacedPodDisruptionBudgetStatusRequest,
	PolicyV1ApiReadNamespacedPodDisruptionBudgetRequest,
	PolicyV1ApiReadNamespacedPodDisruptionBudgetStatusRequest,
	PolicyV1ApiReplaceNamespacedPodDisruptionBudgetRequest,
	PolicyV1ApiReplaceNamespacedPodDisruptionBudgetStatusRequest,
} from "../types/PolicyV1Api.js";
import { deleteResource } from "./delete.js";
import { updatePart } from "./status.js";
import { rethrowApiErrors } from "./errors.js";
import { listResourceVersionOptions } from "./resource-version.js";

const PDBS = "poddisruptionbudgets.policy";

export interface PolicyV1ApiOptions {
	ctx: context.Context;
	etcd: Etcd;
}

export class PolicyV1Api implements PolicyV1ApiInterface {
	private readonly ctx: context.Context;
	private readonly podDisruptionBudgets: Store<V1PodDisruptionBudget>;

	public constructor(options: PolicyV1ApiOptions) {
		this.ctx = options.ctx;
		this.podDisruptionBudgets = new PodDisruptionBudgetStore(this.ctx, options.etcd);
	}

	public async createNamespacedPodDisruptionBudget(
		request: PolicyV1ApiCreateNamespacedPodDisruptionBudgetRequest,
	): Promise<V1PodDisruptionBudget> {
		return await rethrowApiErrors(async () => {
			const body = deepClone(request.body);
			body.metadata ??= {};
			body.metadata.namespace = request.namespace;
			return await this.podDisruptionBudgets.create(body);
		});
	}

	public async deleteCollectionNamespacedPodDisruptionBudget(
		request: PolicyV1ApiDeleteCollectionNamespacedPodDisruptionBudgetRequest,
	): Promise<V1Status> {
		return await rethrowApiErrors(async () => {
			const list = await this.list(this.podDisruptionBudgets, request.namespace, request);
			for (const item of list.items) {
				const name = item.metadata?.name;
				if (name) {
					await deleteResource(
						this.ctx,
						this.podDisruptionBudgets,
						PDBS,
						name,
						request.namespace,
						request,
					);
				}
			}
			return { status: "Success" };
		});
	}

	public async deleteNamespacedPodDisruptionBudget(
		request: PolicyV1ApiDeleteNamespacedPodDisruptionBudgetRequest,
	): Promise<V1Status> {
		return await rethrowApiErrors(async () => {
			await deleteResource(
				this.ctx,
				this.podDisruptionBudgets,
				PDBS,
				request.name,
				request.namespace,
				request,
			);
			return { status: "Success" };
		});
	}

	public async listNamespacedPodDisruptionBudget(
		request: PolicyV1ApiListNamespacedPodDisruptionBudgetRequest,
	): Promise<V1PodDisruptionBudgetList> {
		return await this.list(this.podDisruptionBudgets, request.namespace, request);
	}

	public async listPodDisruptionBudgetForAllNamespaces(
		request: PolicyV1ApiListPodDisruptionBudgetForAllNamespacesRequest = {},
	): Promise<V1PodDisruptionBudgetList> {
		return await this.list(this.podDisruptionBudgets, undefined, request);
	}

	public async patchNamespacedPodDisruptionBudget(
		request: PolicyV1ApiPatchNamespacedPodDisruptionBudgetRequest,
		options?: unknown,
	): Promise<V1PodDisruptionBudget> {
		return await this.patchResource(
			this.podDisruptionBudgets,
			PDBS,
			request.namespace,
			request,
			options,
		);
	}

	public async readNamespacedPodDisruptionBudget(
		request: PolicyV1ApiReadNamespacedPodDisruptionBudgetRequest,
	): Promise<V1PodDisruptionBudget> {
		return await rethrowApiErrors(
			async () => await this.read(this.podDisruptionBudgets, PDBS, request.name, request.namespace),
		);
	}

	public async replaceNamespacedPodDisruptionBudget(
		request: PolicyV1ApiReplaceNamespacedPodDisruptionBudgetRequest,
	): Promise<V1PodDisruptionBudget> {
		return await this.replaceResource(this.podDisruptionBudgets, PDBS, request.namespace, request);
	}

	public async patchNamespacedPodDisruptionBudgetStatus(
		request: PolicyV1ApiPatchNamespacedPodDisruptionBudgetStatusRequest,
		options?: unknown,
	): Promise<V1PodDisruptionBudget> {
		return await this.patchResource(
			this.podDisruptionBudgets,
			PDBS,
			request.namespace,
			request,
			options,
			true,
		);
	}

	public async readNamespacedPodDisruptionBudgetStatus(
		request: PolicyV1ApiReadNamespacedPodDisruptionBudgetStatusRequest,
	): Promise<V1PodDisruptionBudget> {
		return await this.readNamespacedPodDisruptionBudget(request);
	}

	public async replaceNamespacedPodDisruptionBudgetStatus(
		request: PolicyV1ApiReplaceNamespacedPodDisruptionBudgetStatusRequest,
	): Promise<V1PodDisruptionBudget> {
		return await this.replaceResource(
			this.podDisruptionBudgets,
			PDBS,
			request.namespace,
			request,
			true,
		);
	}

	private async read(
		store: Store<V1PodDisruptionBudget>,
		resource: string,
		name: string,
		namespace: string | undefined,
	): Promise<V1PodDisruptionBudget> {
		const item = await store.get(name, namespace);
		if (!item) {
			throw new NotFound(`${resource} "${name}" not found`);
		}
		return item;
	}

	private async list(
		store: Store<V1PodDisruptionBudget>,
		namespace: string | undefined,
		request: ListRequest,
	): Promise<{ metadata: { resourceVersion: string }; items: V1PodDisruptionBudget[] }> {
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
		store: Store<V1PodDisruptionBudget>,
		resource: string,
		namespace: string | undefined,
		request: { name: string; body: V1PodDisruptionBudget },
		statusOnly = false,
	): Promise<V1PodDisruptionBudget> {
		return await rethrowApiErrors(async () => {
			validatePatchName(request.body, request.name);
			const replace = async () => {
				const current = await this.read(store, resource, request.name, namespace);
				const body = deepClone(request.body);
				body.metadata ??= {};
				body.metadata.name = request.name;
				body.metadata.namespace = namespace;
				return await updatePart(store, current, body, statusOnly);
			};
			if (request.body.metadata?.resourceVersion) {
				return await replace();
			}
			return await retryConflicts(this.ctx, replace);
		});
	}

	private async patchResource(
		store: Store<V1PodDisruptionBudget>,
		resource: string,
		namespace: string | undefined,
		request: { name: string; body: unknown },
		options?: unknown,
		statusOnly = false,
	): Promise<V1PodDisruptionBudget> {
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
				return await updatePart(store, current, patched, statusOnly);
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
