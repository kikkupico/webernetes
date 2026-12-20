/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1StorageClass } from "../../client/index.js";
import { Invalid } from "../../client/errors.js";
import { deepEqual } from "../../deep-equal.js";
import type * as context from "../../go/context.js";
import { Etcd } from "../etcd.js";
import { Store } from "./store.js";

const VALID_RECLAIM_POLICIES = new Set(["Retain", "Delete", "Recycle"]);
const VALID_BINDING_MODES = new Set(["Immediate", "WaitForFirstConsumer"]);

export class StorageClassStore extends Store<V1StorageClass> {
	constructor(ctx: context.Context, etcd: Etcd) {
		super(ctx, etcd, {
			apiVersion: "storage.k8s.io/v1",
			defaultQualifiedResource: "storage.k8s.io/storageclasses",
			kind: "StorageClass",
			singularQualifiedResource: "storageclass.storage.k8s.io",
			namespaced: false,
		});
	}

	protected override async prepareCreate(sc: V1StorageClass): Promise<void> {
		defaultStorageClass(sc);
	}

	protected override async prepareUpdate(sc: V1StorageClass): Promise<void> {
		defaultStorageClass(sc);
	}

	protected override async validateCreate(sc: V1StorageClass): Promise<void> {
		validateStorageClass(sc);
	}

	protected override async validateUpdate(
		sc: V1StorageClass,
		existing: V1StorageClass,
	): Promise<void> {
		validateStorageClass(sc);
		const name = sc.metadata?.name ?? "";
		if (sc.provisioner !== existing.provisioner) {
			throw new Invalid(
				`StorageClass.storage.k8s.io "${name}" is invalid: provisioner: Forbidden: updates to provisioner are forbidden.`,
			);
		}
		if (!deepEqual(sc.parameters ?? {}, existing.parameters ?? {})) {
			throw new Invalid(
				`StorageClass.storage.k8s.io "${name}" is invalid: parameters: Forbidden: updates to parameters are forbidden.`,
			);
		}
		if ((sc.reclaimPolicy ?? "Delete") !== (existing.reclaimPolicy ?? "Delete")) {
			throw new Invalid(
				`StorageClass.storage.k8s.io "${name}" is invalid: reclaimPolicy: Forbidden: updates to reclaimPolicy are forbidden.`,
			);
		}
		if ((sc.volumeBindingMode ?? "Immediate") !== (existing.volumeBindingMode ?? "Immediate")) {
			throw new Invalid(
				`StorageClass.storage.k8s.io "${name}" is invalid: volumeBindingMode: Forbidden: updates to volumeBindingMode are forbidden.`,
			);
		}
	}
}

function defaultStorageClass(sc: V1StorageClass): void {
	sc.reclaimPolicy ??= "Delete";
	sc.volumeBindingMode ??= "Immediate";
}

function validateStorageClass(sc: V1StorageClass): void {
	const name = sc.metadata?.name ?? "";
	if (!sc.provisioner) {
		throw new Invalid(
			`StorageClass.storage.k8s.io "${name}" is invalid: provisioner: Required value`,
		);
	}
	if (sc.reclaimPolicy !== undefined && !VALID_RECLAIM_POLICIES.has(sc.reclaimPolicy)) {
		throw new Invalid(
			`StorageClass.storage.k8s.io "${name}" is invalid: reclaimPolicy: Unsupported value: "${sc.reclaimPolicy}": supported values: "Delete", "Recycle", "Retain"`,
		);
	}
	if (sc.volumeBindingMode !== undefined && !VALID_BINDING_MODES.has(sc.volumeBindingMode)) {
		throw new Invalid(
			`StorageClass.storage.k8s.io "${name}" is invalid: volumeBindingMode: Unsupported value: "${sc.volumeBindingMode}": supported values: "Immediate", "WaitForFirstConsumer"`,
		);
	}
}
