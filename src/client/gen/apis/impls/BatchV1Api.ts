import { retryConflicts } from "../../../../retry.js";
import { strategicMergePatch } from "../../../../apimachinery/pkg/util/strategicpatch/patch.js";
import { deepClone } from "../../../../deep-clone.js";
import type { Etcd } from "../../../../cluster/etcd.js";
import { JobStore, Store } from "../../../../cluster/storage/index.js";
import type * as context from "../../../../go/context.js";
import { BadRequest, NotFound, UnsupportedMediaType } from "../../../errors.js";
import { filterByFields, parseFieldSelector } from "../../../fields.js";
import { filterByLabels, parseLabelSelector } from "../../../labels.js";
import { PatchStrategy } from "../../../patch.js";
import type { V1Job, V1JobList, V1Status } from "../../models/index.js";
import type {
	BatchV1Api as BatchV1ApiInterface,
	BatchV1ApiCreateNamespacedJobRequest,
	BatchV1ApiDeleteCollectionNamespacedJobRequest,
	BatchV1ApiDeleteNamespacedJobRequest,
	BatchV1ApiListJobForAllNamespacesRequest,
	BatchV1ApiListNamespacedJobRequest,
	BatchV1ApiPatchNamespacedJobRequest,
	BatchV1ApiPatchNamespacedJobStatusRequest,
	BatchV1ApiReadNamespacedJobRequest,
	BatchV1ApiReadNamespacedJobStatusRequest,
	BatchV1ApiReplaceNamespacedJobRequest,
	BatchV1ApiReplaceNamespacedJobStatusRequest,
} from "../types/BatchV1Api.js";
import { deleteResource } from "./delete.js";
import { rethrowApiErrors } from "./errors.js";
import { listResourceVersionOptions } from "./resource-version.js";

const JOBS = "jobs.batch";

// Models kubernetes/pkg/registry/batch/job/strategy.go DefaultGarbageCollectionPolicy: for
// compatibility, a Job's pods stay when it is deleted without a policy. kubectl sets one.
const ORPHAN = { defaultPropagationPolicy: "Orphan" } as const;

export interface BatchV1ApiOptions {
	ctx: context.Context;
	etcd: Etcd;
}

export class BatchV1Api implements BatchV1ApiInterface {
	private readonly ctx: context.Context;
	private readonly jobs: Store<V1Job>;

	public constructor(options: BatchV1ApiOptions) {
		this.ctx = options.ctx;
		this.jobs = new JobStore(this.ctx, options.etcd);
	}

	public async createNamespacedJob(request: BatchV1ApiCreateNamespacedJobRequest): Promise<V1Job> {
		return await rethrowApiErrors(async () => {
			const body = deepClone(request.body);
			body.metadata ??= {};
			body.metadata.namespace = request.namespace;
			return await this.jobs.create(body);
		});
	}

	public async deleteCollectionNamespacedJob(
		request: BatchV1ApiDeleteCollectionNamespacedJobRequest,
	): Promise<V1Status> {
		return await rethrowApiErrors(async () => {
			const list = await this.list(this.jobs, request.namespace, request);
			for (const item of list.items) {
				const name = item.metadata?.name;
				if (name) {
					await deleteResource(this.ctx, this.jobs, JOBS, name, request.namespace, request, ORPHAN);
				}
			}
			return { status: "Success" };
		});
	}

	public async deleteNamespacedJob(
		request: BatchV1ApiDeleteNamespacedJobRequest,
	): Promise<V1Status> {
		return await rethrowApiErrors(async () => {
			await deleteResource(
				this.ctx,
				this.jobs,
				JOBS,
				request.name,
				request.namespace,
				request,
				ORPHAN,
			);
			return { status: "Success" };
		});
	}

	public async listNamespacedJob(request: BatchV1ApiListNamespacedJobRequest): Promise<V1JobList> {
		return await this.list(this.jobs, request.namespace, request);
	}

	public async listJobForAllNamespaces(
		request: BatchV1ApiListJobForAllNamespacesRequest = {},
	): Promise<V1JobList> {
		return await this.list(this.jobs, undefined, request);
	}

	public async patchNamespacedJob(
		request: BatchV1ApiPatchNamespacedJobRequest,
		options?: unknown,
	): Promise<V1Job> {
		return await this.patchResource(this.jobs, JOBS, request.namespace, request, options);
	}

	public async readNamespacedJob(request: BatchV1ApiReadNamespacedJobRequest): Promise<V1Job> {
		return await rethrowApiErrors(
			async () => await this.read(this.jobs, JOBS, request.name, request.namespace),
		);
	}

	public async replaceNamespacedJob(
		request: BatchV1ApiReplaceNamespacedJobRequest,
	): Promise<V1Job> {
		return await this.replaceResource(this.jobs, JOBS, request.namespace, request);
	}

	public async patchNamespacedJobStatus(
		request: BatchV1ApiPatchNamespacedJobStatusRequest,
		options?: unknown,
	): Promise<V1Job> {
		return await this.patchResource(this.jobs, JOBS, request.namespace, request, options, true);
	}

	public async readNamespacedJobStatus(
		request: BatchV1ApiReadNamespacedJobStatusRequest,
	): Promise<V1Job> {
		return await this.readNamespacedJob(request);
	}

	public async replaceNamespacedJobStatus(
		request: BatchV1ApiReplaceNamespacedJobStatusRequest,
	): Promise<V1Job> {
		return await this.replaceResource(this.jobs, JOBS, request.namespace, request, true);
	}

	private async read(
		store: Store<V1Job>,
		resource: string,
		name: string,
		namespace: string | undefined,
	): Promise<V1Job> {
		const item = await store.get(name, namespace);
		if (!item) {
			throw new NotFound(`${resource} "${name}" not found`);
		}
		return item;
	}

	private async list(
		store: Store<V1Job>,
		namespace: string | undefined,
		request: ListRequest,
	): Promise<{ metadata: { resourceVersion: string }; items: V1Job[] }> {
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
		store: Store<V1Job>,
		resource: string,
		namespace: string | undefined,
		request: { name: string; body: V1Job },
		statusOnly = false,
	): Promise<V1Job> {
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
		store: Store<V1Job>,
		resource: string,
		namespace: string | undefined,
		request: { name: string; body: unknown },
		options?: unknown,
		statusOnly = false,
	): Promise<V1Job> {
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

/** The object and its status are written apart: each keeps what the other has. */
async function updatePart(
	store: Store<V1Job>,
	current: V1Job,
	next: V1Job,
	statusOnly: boolean,
): Promise<V1Job> {
	const name = current.metadata?.name ?? "";
	if (!statusOnly) {
		return await store.update(name, { ...next, status: current.status });
	}
	const resourceVersion = next.metadata?.resourceVersion;
	return await store.update(
		name,
		{ ...current, metadata: { ...current.metadata, resourceVersion }, status: next.status },
		{ skipValidateUpdate: true },
	);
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
