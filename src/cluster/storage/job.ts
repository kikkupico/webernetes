/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1Job, V1JobSpec } from "../../client/index.js";
import { labelSelectorAsSelector } from "../../apimachinery/pkg/apis/meta/v1/helpers.js";
import { Set as LabelSet } from "../../apimachinery/pkg/labels/labels.js";
import { Invalid } from "../../client/errors.js";
import { deepEqual } from "../../deep-equal.js";
import type * as context from "../../go/context.js";
import { Etcd } from "../etcd.js";
import { formatLabelSelector, formatStringMap } from "./helpers.js";
import { Store } from "./store.js";

// Models staging/src/k8s.io/api/batch/v1/types.go.
export const CONTROLLER_UID_LABEL = "batch.kubernetes.io/controller-uid";
export const JOB_NAME_LABEL = "batch.kubernetes.io/job-name";

/** Accepting these and then not acting on them would be worse than refusing them. */
const NOT_SUPPORTED = [
	"backoffLimitPerIndex",
	"managedBy",
	"maxFailedIndexes",
	"podFailurePolicy",
	"successPolicy",
] as const satisfies ReadonlyArray<keyof V1JobSpec>;

export class JobStore extends Store<V1Job> {
	constructor(ctx: context.Context, etcd: Etcd) {
		super(ctx, etcd, {
			apiVersion: "batch/v1",
			defaultQualifiedResource: "jobs.batch",
			kind: "Job",
			singularQualifiedResource: "job.batch",
			namespaced: true,
		});
	}

	// Models kubernetes/pkg/registry/batch/job/strategy.go PrepareForCreate.
	protected override async prepareCreate(job: V1Job): Promise<void> {
		defaultJob(job);
		generateSelector(job);
		job.metadata ??= {};
		job.metadata.generation = 1;
		job.status = {};
	}

	// Models kubernetes/pkg/registry/batch/job/strategy.go PrepareForUpdate.
	protected override async prepareUpdate(job: V1Job, existing: V1Job): Promise<void> {
		defaultJob(job);
		job.metadata ??= {};
		const generation = existing.metadata?.generation ?? 1;
		job.metadata.generation = deepEqual(job.spec, existing.spec) ? generation : generation + 1;
	}

	protected override async validateCreate(job: V1Job): Promise<void> {
		throwIfAny(job, jobProblems(job));
	}

	// Models kubernetes/pkg/apis/batch/validation/validation.go ValidateJobSpecUpdate.
	protected override async validateUpdate(job: V1Job, existing: V1Job): Promise<void> {
		const problems = jobProblems(job);
		const [spec, old] = [job.spec, existing.spec];
		const immutable = (path: string, value: unknown) =>
			problems.push(`spec.${path}: Invalid value: ${JSON.stringify(value)}: field is immutable`);
		// An Indexed Job may be made larger or smaller, if completions and parallelism stay the same.
		const isElastic =
			spec?.completionMode === "Indexed" &&
			spec.completions !== undefined &&
			spec.completions === spec.parallelism;
		if (spec?.completions !== old?.completions && !isElastic) {
			immutable("completions", spec?.completions ?? null);
		}
		if (!deepEqual(spec?.selector, old?.selector)) {
			immutable("selector", spec?.selector);
		}
		if (!deepEqual(spec?.template, old?.template)) {
			immutable("template", spec?.template);
		}
		if (spec?.completionMode !== old?.completionMode) {
			immutable("completionMode", spec?.completionMode);
		}
		throwIfAny(job, problems);
	}
}

// Models kubernetes/pkg/apis/batch/v1/defaults.go SetDefaults_Job.
function defaultJob(job: V1Job): void {
	job.spec ??= { template: {} };
	const spec = job.spec;
	if (spec.completions === undefined && spec.parallelism === undefined) {
		spec.completions = 1;
	}
	spec.parallelism ??= 1;
	spec.backoffLimit ??= 6;
	spec.completionMode ??= "NonIndexed";
	spec.suspend ??= false;
	spec.manualSelector ??= false;
	spec.podReplacementPolicy ??= "TerminatingOrFailed";
}

// Models kubernetes/pkg/registry/batch/job/strategy.go generateSelector: a selector that
// can only match this Job's own pods.
function generateSelector(job: V1Job): void {
	const spec = job.spec;
	if (!spec || spec.manualSelector) {
		return;
	}
	const uid = job.metadata?.uid ?? "";
	const name = job.metadata?.name ?? "";
	spec.template.metadata = {
		...spec.template.metadata,
		labels: {
			"controller-uid": uid,
			"job-name": name,
			[CONTROLLER_UID_LABEL]: uid,
			[JOB_NAME_LABEL]: name,
			...spec.template.metadata?.labels,
		},
	};
	spec.selector = {
		...spec.selector,
		matchLabels: { ...spec.selector?.matchLabels, [CONTROLLER_UID_LABEL]: uid },
	};
	if (Object.keys(job.metadata?.labels ?? {}).length === 0) {
		job.metadata = { ...job.metadata, labels: { ...spec.template.metadata.labels } };
	}
}

function throwIfAny(job: V1Job, problems: readonly string[]): void {
	if (problems.length > 0) {
		const list = problems.length === 1 ? problems[0] : `[${problems.join(", ")}]`;
		throw new Invalid(`Job.batch "${job.metadata?.name ?? ""}" is invalid: ${list}`);
	}
}

// Models kubernetes/pkg/apis/batch/validation/validation.go ValidateJob and validateJobSpec.
function jobProblems(job: V1Job): string[] {
	const problems: string[] = [];
	const spec = job.spec;
	if (!spec) {
		return ["spec: Required value"];
	}
	const [selector, selectorErr] = labelSelectorAsSelector(spec.selector);
	const labels = spec.template.metadata?.labels;
	const expected = { matchLabels: { [CONTROLLER_UID_LABEL]: job.metadata?.uid ?? "" } };
	if (!spec.selector) {
		problems.push("spec.selector: Required value");
	} else if (selectorErr || (!spec.manualSelector && !deepEqual(spec.selector, expected))) {
		problems.push(
			`spec.selector: Invalid value: ${formatLabelSelector(spec.selector)}: ${selectorErr?.message ?? "`selector` not auto-generated"}`,
		);
	}
	for (const field of [
		"parallelism",
		"completions",
		"activeDeadlineSeconds",
		"backoffLimit",
		"ttlSecondsAfterFinished",
	] as const) {
		const value = spec[field];
		if (value !== undefined && value < 0) {
			problems.push(`spec.${field}: Invalid value: ${value}: must be greater than or equal to 0`);
		}
	}
	if (spec.completionMode !== "NonIndexed" && spec.completionMode !== "Indexed") {
		problems.push(
			`spec.completionMode: Unsupported value: "${spec.completionMode}": supported values: "NonIndexed", "Indexed"`,
		);
	}
	if (spec.completionMode === "Indexed" && spec.completions === undefined) {
		problems.push("spec.completions: Required value: when completion mode is Indexed");
	}
	if (selector && !selector.matches(new LabelSet(labels))) {
		problems.push(
			`spec.template.metadata.labels: Invalid value: ${formatStringMap(labels)}: \`selector\` does not match template \`labels\``,
		);
	}
	const restartPolicy = spec.template.spec?.restartPolicy ?? "Always";
	if (restartPolicy === "Always") {
		problems.push(
			'spec.template.spec.restartPolicy: Required value: valid values: "OnFailure", "Never"',
		);
	}
	for (const field of NOT_SUPPORTED) {
		if (spec[field] !== undefined) {
			problems.push(`spec.${field}: Forbidden: not supported by webernetes`);
		}
	}
	return problems;
}
