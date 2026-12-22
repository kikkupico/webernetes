/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1DaemonSet, V1DaemonSetSpec } from "../../client/index.js";
import { labelSelectorAsSelector } from "../../apimachinery/pkg/apis/meta/v1/helpers.js";
import { Set as LabelSet } from "../../apimachinery/pkg/labels/labels.js";
import { getScaledValueFromIntOrPercent } from "../../apimachinery/pkg/util/intstr/intstr.js";
import { Invalid } from "../../client/errors.js";
import type { IntOrString } from "../../client/types.js";
import { deepEqual } from "../../deep-equal.js";
import type * as context from "../../go/context.js";
import { Etcd } from "../etcd.js";
import { formatLabelSelector, formatStringMap } from "./helpers.js";
import { Store } from "./store.js";

// Models staging/src/k8s.io/api/apps/v1/types.go DeprecatedTemplateGeneration.
export const DEPRECATED_TEMPLATE_GENERATION = "deprecated.daemonset.template.generation";

export class DaemonSetStore extends Store<V1DaemonSet> {
	constructor(ctx: context.Context, etcd: Etcd) {
		super(ctx, etcd, {
			apiVersion: "apps/v1",
			defaultQualifiedResource: "daemonsets",
			kind: "DaemonSet",
			singularQualifiedResource: "daemonset.apps",
			namespaced: true,
		});
	}

	// Models kubernetes/pkg/registry/apps/daemonset/strategy.go PrepareForCreate.
	protected override async prepareCreate(daemonSet: V1DaemonSet): Promise<void> {
		defaultDaemonSet(daemonSet);
		daemonSet.metadata ??= {};
		daemonSet.metadata.generation = 1;
		setTemplateGeneration(daemonSet, 1);
		daemonSet.status = {
			currentNumberScheduled: 0,
			desiredNumberScheduled: 0,
			numberMisscheduled: 0,
			numberReady: 0,
		};
	}

	// Models kubernetes/pkg/registry/apps/daemonset/strategy.go PrepareForUpdate.
	protected override async prepareUpdate(
		daemonSet: V1DaemonSet,
		existing: V1DaemonSet,
	): Promise<void> {
		defaultDaemonSet(daemonSet);
		daemonSet.status ??= existing.status;
		daemonSet.metadata ??= {};
		const generation = existing.metadata?.generation ?? 1;
		const templateGeneration = Number(
			existing.metadata?.annotations?.[DEPRECATED_TEMPLATE_GENERATION] ?? 1,
		);
		const sameTemplate = deepEqual(daemonSet.spec?.template, existing.spec?.template);
		setTemplateGeneration(daemonSet, sameTemplate ? templateGeneration : templateGeneration + 1);
		daemonSet.metadata.generation = deepEqual(daemonSet.spec, existing.spec)
			? generation
			: generation + 1;
	}

	protected override async validateCreate(daemonSet: V1DaemonSet): Promise<void> {
		validateDaemonSet(daemonSet);
	}

	protected override async validateUpdate(
		daemonSet: V1DaemonSet,
		existing: V1DaemonSet,
	): Promise<void> {
		validateDaemonSet(daemonSet);
		if (!deepEqual(daemonSet.spec?.selector, existing.spec?.selector)) {
			throw new Invalid(
				`DaemonSet.apps "${daemonSet.metadata?.name}" is invalid: spec.selector: Invalid value: ${formatLabelSelector(daemonSet.spec?.selector)}: field is immutable`,
			);
		}
	}
}

function setTemplateGeneration(daemonSet: V1DaemonSet, generation: number): void {
	daemonSet.metadata ??= {};
	daemonSet.metadata.annotations = {
		...daemonSet.metadata.annotations,
		[DEPRECATED_TEMPLATE_GENERATION]: String(generation),
	};
}

// Models kubernetes/pkg/apis/apps/v1/defaults.go SetDefaults_DaemonSet.
function defaultDaemonSet(daemonSet: V1DaemonSet): void {
	daemonSet.spec ??= { selector: {}, template: {} };
	daemonSet.spec.updateStrategy ??= {};
	daemonSet.spec.updateStrategy.type ??= "RollingUpdate";
	if (daemonSet.spec.updateStrategy.type === "RollingUpdate") {
		daemonSet.spec.updateStrategy.rollingUpdate ??= {};
		daemonSet.spec.updateStrategy.rollingUpdate.maxUnavailable ??= 1;
		daemonSet.spec.updateStrategy.rollingUpdate.maxSurge ??= 0;
	}
	daemonSet.spec.revisionHistoryLimit ??= 10;
}

// Models kubernetes/pkg/apis/apps/validation/validation.go ValidateDaemonSetSpec.
function validateDaemonSet(daemonSet: V1DaemonSet): void {
	const invalid = (problem: string) =>
		new Invalid(`DaemonSet.apps "${daemonSet.metadata?.name ?? ""}" is invalid: ${problem}`);
	const spec = daemonSet.spec;
	if (!spec) {
		throw invalid("spec: Required value");
	}
	const [selector, selectorErr] = labelSelectorAsSelector(spec.selector);
	if (!spec.selector || selector?.empty()) {
		throw invalid("spec.selector: Required value");
	}
	if (selectorErr) {
		throw invalid(
			`spec.selector: Invalid value: ${formatLabelSelector(spec.selector)}: ${selectorErr.message}`,
		);
	}
	const labels = spec.template?.metadata?.labels;
	if (!selector?.matches(new LabelSet(labels))) {
		throw invalid(
			`spec.template.metadata.labels: Invalid value: ${formatStringMap(labels)}: \`selector\` does not match template \`labels\``,
		);
	}
	const restartPolicy = spec.template?.spec?.restartPolicy ?? "Always";
	if (restartPolicy !== "Always") {
		throw invalid(
			`spec.template.spec.restartPolicy: Unsupported value: "${restartPolicy}": supported values: "Always"`,
		);
	}
	if ((spec.minReadySeconds ?? 0) < 0) {
		throw invalid(
			`spec.minReadySeconds: Invalid value: ${spec.minReadySeconds}: must be greater than or equal to 0`,
		);
	}
	const problem = rollingUpdateProblem(spec);
	if (problem) {
		throw invalid(`spec.updateStrategy.rollingUpdate.${problem}`);
	}
}

// Models kubernetes/pkg/apis/apps/validation/validation.go ValidateRollingUpdateDaemonSet.
function rollingUpdateProblem(spec: V1DaemonSetSpec): string | undefined {
	const rollingUpdate = spec.updateStrategy?.rollingUpdate;
	if (!rollingUpdate) {
		return undefined;
	}
	const isSet = (value: IntOrString | undefined) =>
		getScaledValueFromIntOrPercent(value ?? 0, 100, true)[0] !== 0;
	const surges = isSet(rollingUpdate.maxSurge);
	if (isSet(rollingUpdate.maxUnavailable)) {
		return surges
			? `maxSurge: Invalid value: ${JSON.stringify(rollingUpdate.maxSurge)}: may not be set when maxUnavailable is non-zero`
			: undefined;
	}
	return surges ? undefined : "maxUnavailable: Required value: cannot be 0 when maxSurge is 0";
}
