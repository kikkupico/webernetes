/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1StatefulSet } from "../../client/index.js";
import { labelSelectorAsSelector } from "../../apimachinery/pkg/apis/meta/v1/helpers.js";
import { Set as LabelSet } from "../../apimachinery/pkg/labels/labels.js";
import { Invalid } from "../../client/errors.js";
import { deepEqual } from "../../deep-equal.js";
import type * as context from "../../go/context.js";
import { Etcd } from "../etcd.js";
import { formatLabelSelector, formatStringMap } from "./helpers.js";
import { Store } from "./store.js";

export class StatefulSetStore extends Store<V1StatefulSet> {
	constructor(ctx: context.Context, etcd: Etcd) {
		super(ctx, etcd, {
			apiVersion: "apps/v1",
			defaultQualifiedResource: "statefulsets",
			kind: "StatefulSet",
			singularQualifiedResource: "statefulset.apps",
			namespaced: true,
		});
	}

	protected override async prepareCreate(statefulSet: V1StatefulSet): Promise<void> {
		defaultStatefulSet(statefulSet);
		statefulSet.status ??= { replicas: 0 };
		statefulSet.status.replicas ??= 0;
	}

	protected override async prepareUpdate(
		statefulSet: V1StatefulSet,
		existing: V1StatefulSet,
	): Promise<void> {
		defaultStatefulSet(statefulSet);
		statefulSet.status ??= existing.status ?? { replicas: 0 };
		statefulSet.status.replicas ??= 0;
	}

	protected override async validateCreate(statefulSet: V1StatefulSet): Promise<void> {
		validateStatefulSet(statefulSet);
	}

	protected override async validateUpdate(
		statefulSet: V1StatefulSet,
		existing: V1StatefulSet,
	): Promise<void> {
		validateStatefulSet(statefulSet);
		const name = statefulSet.metadata?.name ?? "";
		const immutableNew = {
			selector: statefulSet.spec?.selector,
			serviceName: statefulSet.spec?.serviceName ?? "",
			podManagementPolicy: statefulSet.spec?.podManagementPolicy ?? "OrderedReady",
			volumeClaimTemplates: statefulSet.spec?.volumeClaimTemplates ?? [],
		};
		const immutableOld = {
			selector: existing.spec?.selector,
			serviceName: existing.spec?.serviceName ?? "",
			podManagementPolicy: existing.spec?.podManagementPolicy ?? "OrderedReady",
			volumeClaimTemplates: existing.spec?.volumeClaimTemplates ?? [],
		};
		if (!deepEqual(immutableNew, immutableOld)) {
			throw new Invalid(
				`StatefulSet.apps "${name}" is invalid: spec: Forbidden: updates to statefulset spec for fields other than 'replicas', 'ordinals', 'template', 'updateStrategy', 'persistentVolumeClaimRetentionPolicy' and 'minReadySeconds' are forbidden`,
			);
		}
	}
}

function defaultStatefulSet(statefulSet: V1StatefulSet): void {
	statefulSet.spec ??= {
		selector: {},
		template: {},
	};
	statefulSet.spec.podManagementPolicy ??= "OrderedReady";
	statefulSet.spec.updateStrategy ??= {};
	statefulSet.spec.updateStrategy.type ??= "RollingUpdate";
	if (statefulSet.spec.updateStrategy.type === "RollingUpdate") {
		statefulSet.spec.updateStrategy.rollingUpdate ??= {};
		statefulSet.spec.updateStrategy.rollingUpdate.partition ??= 0;
	}
	statefulSet.spec.replicas ??= 1;
	statefulSet.spec.revisionHistoryLimit ??= 10;
	statefulSet.spec.persistentVolumeClaimRetentionPolicy ??= {};
	statefulSet.spec.persistentVolumeClaimRetentionPolicy.whenDeleted ??= "Retain";
	statefulSet.spec.persistentVolumeClaimRetentionPolicy.whenScaled ??= "Retain";
	for (const pvc of statefulSet.spec.volumeClaimTemplates ?? []) {
		pvc.spec ??= {};
		pvc.spec.volumeMode ??= "Filesystem";
	}
}

function validateStatefulSet(statefulSet: V1StatefulSet): void {
	const name = statefulSet.metadata?.name ?? "";
	const spec = statefulSet.spec;
	if (!spec) {
		throw new Invalid(`StatefulSet.apps "${name}" is invalid: spec: Required value`);
	}
	const [selector, selectorErr] = labelSelectorAsSelector(spec.selector);
	if (!spec.selector || selector?.empty()) {
		throw new Invalid(`StatefulSet.apps "${name}" is invalid: spec.selector: Required value`);
	}
	if (selectorErr) {
		throw new Invalid(
			`StatefulSet.apps "${name}" is invalid: spec.selector: Invalid value: ${formatLabelSelector(spec.selector)}: ${selectorErr.message}`,
		);
	}
	if (!selector?.matches(new LabelSet(spec.template?.metadata?.labels))) {
		throw new Invalid(
			`StatefulSet.apps "${name}" is invalid: spec.template.metadata.labels: Invalid value: ${formatStringMap(spec.template?.metadata?.labels)}: \`selector\` does not match template \`labels\``,
		);
	}
	if ((spec.replicas ?? 0) < 0) {
		throw new Invalid(
			`StatefulSet.apps "${name}" is invalid: spec.replicas: Invalid value: ${spec.replicas}: must be greater than or equal to 0`,
		);
	}
	if ((spec.minReadySeconds ?? 0) < 0) {
		throw new Invalid(
			`StatefulSet.apps "${name}" is invalid: spec.minReadySeconds: Invalid value: ${spec.minReadySeconds}: must be greater than or equal to 0`,
		);
	}
}
