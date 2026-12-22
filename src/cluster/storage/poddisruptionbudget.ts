/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { IntOrString, V1PodDisruptionBudget } from "../../client/index.js";
import { labelSelectorAsSelector } from "../../apimachinery/pkg/apis/meta/v1/helpers.js";
import { Invalid } from "../../client/errors.js";
import { deepEqual } from "../../deep-equal.js";
import type * as context from "../../go/context.js";
import { Etcd } from "../etcd.js";
import { formatLabelSelector } from "./helpers.js";
import { Store } from "./store.js";

export class PodDisruptionBudgetStore extends Store<V1PodDisruptionBudget> {
	constructor(ctx: context.Context, etcd: Etcd) {
		super(ctx, etcd, {
			apiVersion: "policy/v1",
			defaultQualifiedResource: "poddisruptionbudgets.policy",
			kind: "PodDisruptionBudget",
			singularQualifiedResource: "poddisruptionbudget.policy",
			namespaced: true,
		});
	}

	// Models kubernetes/pkg/registry/policy/poddisruptionbudget/strategy.go PrepareForCreate.
	protected override async prepareCreate(budget: V1PodDisruptionBudget): Promise<void> {
		budget.metadata ??= {};
		budget.metadata.generation = 1;
		budget.status = {
			currentHealthy: 0,
			desiredHealthy: 0,
			disruptionsAllowed: 0,
			expectedPods: 0,
		};
	}

	// Models kubernetes/pkg/registry/policy/poddisruptionbudget/strategy.go PrepareForUpdate.
	protected override async prepareUpdate(
		budget: V1PodDisruptionBudget,
		existing: V1PodDisruptionBudget,
	): Promise<void> {
		budget.metadata ??= {};
		const generation = existing.metadata?.generation ?? 1;
		budget.metadata.generation = deepEqual(budget.spec, existing.spec)
			? generation
			: generation + 1;
	}

	protected override async validateCreate(budget: V1PodDisruptionBudget): Promise<void> {
		validateBudget(budget);
	}

	protected override async validateUpdate(budget: V1PodDisruptionBudget): Promise<void> {
		validateBudget(budget);
	}
}

// Models kubernetes/pkg/apis/policy/validation/validation.go ValidatePodDisruptionBudgetSpec.
function validateBudget(budget: V1PodDisruptionBudget): void {
	const problems: string[] = [];
	const spec = budget.spec ?? {};
	if (spec.minAvailable !== undefined && spec.maxUnavailable !== undefined) {
		problems.push(
			`spec: Invalid value: ${JSON.stringify(spec)}: minAvailable and maxUnavailable cannot be both set`,
		);
	}
	for (const field of ["minAvailable", "maxUnavailable"] as const) {
		const value = spec[field];
		const problem = value === undefined ? undefined : amountProblem(value);
		if (problem) {
			problems.push(`spec.${field}: Invalid value: ${JSON.stringify(value)}: ${problem}`);
		}
	}
	const [, selectorErr] = labelSelectorAsSelector(spec.selector);
	if (spec.selector && selectorErr) {
		problems.push(
			`spec.selector: Invalid value: ${formatLabelSelector(spec.selector)}: ${selectorErr.message}`,
		);
	}
	const policy = spec.unhealthyPodEvictionPolicy;
	if (policy !== undefined && policy !== "AlwaysAllow" && policy !== "IfHealthyBudget") {
		problems.push(
			`spec.unhealthyPodEvictionPolicy: Unsupported value: "${policy}": supported values: "AlwaysAllow", "IfHealthyBudget"`,
		);
	}
	if (problems.length > 0) {
		const list = problems.length === 1 ? problems[0] : `[${problems.join(", ")}]`;
		throw new Invalid(
			`PodDisruptionBudget.policy "${budget.metadata?.name ?? ""}" is invalid: ${list}`,
		);
	}
}

// Models kubernetes/pkg/apis/apps/validation/validation.go ValidatePositiveIntOrPercent and
// IsNotMoreThan100Percent.
function amountProblem(value: IntOrString): string | undefined {
	if (typeof value === "number") {
		return value < 0 ? "must be greater than or equal to 0" : undefined;
	}
	if (!/^[0-9]+%$/.test(value)) {
		return "a valid percent string must be a numeric string followed by an ending '%' (e.g. '1%',  or '93%', regex used for validation is '[0-9]+%')";
	}
	return Number(value.slice(0, -1)) > 100 ? "must not be greater than 100%" : undefined;
}
