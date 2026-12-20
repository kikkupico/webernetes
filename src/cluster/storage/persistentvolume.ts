/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1PersistentVolume } from "../../client/index.js";
import { Invalid } from "../../client/errors.js";
import type * as context from "../../go/context.js";
import { Etcd } from "../etcd.js";
import { Store } from "./store.js";

export const PV_PROTECTION_FINALIZER = "kubernetes.io/pv-protection";

const VALID_ACCESS_MODES = new Set([
	"ReadWriteOnce",
	"ReadOnlyMany",
	"ReadWriteMany",
	"ReadWriteOncePod",
]);
const VALID_RECLAIM_POLICIES = new Set(["Retain", "Delete", "Recycle"]);
const VALID_VOLUME_MODES = new Set(["Filesystem", "Block"]);

export class PersistentVolumeStore extends Store<V1PersistentVolume> {
	constructor(ctx: context.Context, etcd: Etcd) {
		super(ctx, etcd, {
			apiVersion: "v1",
			defaultQualifiedResource: "persistentvolumes",
			kind: "PersistentVolume",
			singularQualifiedResource: "persistentvolume",
			namespaced: false,
		});
	}

	protected override async prepareCreate(pv: V1PersistentVolume): Promise<void> {
		defaultPersistentVolume(pv);
		pv.metadata ??= {};
		pv.metadata.finalizers ??= [];
		if (!pv.metadata.finalizers.includes(PV_PROTECTION_FINALIZER)) {
			pv.metadata.finalizers.push(PV_PROTECTION_FINALIZER);
		}
		pv.status ??= { phase: "Available" };
		pv.status.phase ??= "Available";
	}

	protected override async prepareUpdate(
		pv: V1PersistentVolume,
		existing: V1PersistentVolume,
	): Promise<void> {
		defaultPersistentVolume(pv);
		pv.status ??= existing.status;
	}

	protected override async validateCreate(pv: V1PersistentVolume): Promise<void> {
		validatePersistentVolume(pv);
	}

	protected override async validateUpdate(
		pv: V1PersistentVolume,
		existing: V1PersistentVolume,
	): Promise<void> {
		validatePersistentVolume(pv);
		const name = pv.metadata?.name ?? "";
		if ((pv.spec?.volumeMode ?? "Filesystem") !== (existing.spec?.volumeMode ?? "Filesystem")) {
			throw new Invalid(
				`PersistentVolume "${name}" is invalid: spec.volumeMode: Invalid value: "${pv.spec?.volumeMode}": field is immutable`,
			);
		}
	}
}

function defaultPersistentVolume(pv: V1PersistentVolume): void {
	pv.spec ??= {};
	pv.spec.persistentVolumeReclaimPolicy ??= "Retain";
	pv.spec.volumeMode ??= "Filesystem";
}

function validatePersistentVolume(pv: V1PersistentVolume): void {
	const name = pv.metadata?.name ?? "";
	const spec = pv.spec;
	if (!spec) {
		throw new Invalid(`PersistentVolume "${name}" is invalid: spec: Required value`);
	}
	if (!spec.accessModes || spec.accessModes.length === 0) {
		throw new Invalid(
			`PersistentVolume "${name}" is invalid: spec.accessModes: Required value: at least 1 access mode is required`,
		);
	}
	for (const mode of spec.accessModes) {
		if (!VALID_ACCESS_MODES.has(mode)) {
			throw new Invalid(
				`PersistentVolume "${name}" is invalid: spec.accessModes: Unsupported value: "${mode}": supported values: "ReadOnlyMany", "ReadWriteMany", "ReadWriteOnce", "ReadWriteOncePod"`,
			);
		}
	}
	if (!spec.capacity || !spec.capacity["storage"]) {
		throw new Invalid(
			`PersistentVolume "${name}" is invalid: spec.capacity[storage]: Required value`,
		);
	}
	if (
		spec.persistentVolumeReclaimPolicy !== undefined &&
		!VALID_RECLAIM_POLICIES.has(spec.persistentVolumeReclaimPolicy)
	) {
		throw new Invalid(
			`PersistentVolume "${name}" is invalid: spec.persistentVolumeReclaimPolicy: Unsupported value: "${spec.persistentVolumeReclaimPolicy}": supported values: "Delete", "Recycle", "Retain"`,
		);
	}
	if (spec.volumeMode !== undefined && !VALID_VOLUME_MODES.has(spec.volumeMode)) {
		throw new Invalid(
			`PersistentVolume "${name}" is invalid: spec.volumeMode: Unsupported value: "${spec.volumeMode}": supported values: "Block", "Filesystem"`,
		);
	}
}
