/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1PersistentVolumeClaim } from "../../client/index.js";
import { Invalid } from "../../client/errors.js";
import { deepEqual } from "../../deep-equal.js";
import type * as context from "../../go/context.js";
import { Etcd } from "../etcd.js";
import { Store } from "./store.js";

export const PVC_PROTECTION_FINALIZER = "kubernetes.io/pvc-protection";

const VALID_ACCESS_MODES = new Set([
	"ReadWriteOnce",
	"ReadOnlyMany",
	"ReadWriteMany",
	"ReadWriteOncePod",
]);
const VALID_VOLUME_MODES = new Set(["Filesystem", "Block"]);

export class PersistentVolumeClaimStore extends Store<V1PersistentVolumeClaim> {
	constructor(ctx: context.Context, etcd: Etcd) {
		super(ctx, etcd, {
			apiVersion: "v1",
			defaultQualifiedResource: "persistentvolumeclaims",
			kind: "PersistentVolumeClaim",
			singularQualifiedResource: "persistentvolumeclaim",
			namespaced: true,
		});
	}

	protected override async prepareCreate(pvc: V1PersistentVolumeClaim): Promise<void> {
		defaultPersistentVolumeClaim(pvc);
		pvc.metadata ??= {};
		pvc.metadata.finalizers ??= [];
		if (!pvc.metadata.finalizers.includes(PVC_PROTECTION_FINALIZER)) {
			pvc.metadata.finalizers.push(PVC_PROTECTION_FINALIZER);
		}
		pvc.status ??= { phase: "Pending" };
		pvc.status.phase ??= "Pending";
	}

	protected override async prepareUpdate(
		pvc: V1PersistentVolumeClaim,
		existing: V1PersistentVolumeClaim,
	): Promise<void> {
		defaultPersistentVolumeClaim(pvc);
		pvc.status ??= existing.status;
	}

	protected override async validateCreate(pvc: V1PersistentVolumeClaim): Promise<void> {
		validatePersistentVolumeClaim(pvc);
	}

	protected override async validateUpdate(
		pvc: V1PersistentVolumeClaim,
		existing: V1PersistentVolumeClaim,
	): Promise<void> {
		validatePersistentVolumeClaim(pvc);
		const name = pvc.metadata?.name ?? "";
		const oldSpec = existing.spec;
		const newSpec = pvc.spec;
		// Once bound (volumeName was already set), spec fields other than resources.requests are immutable.
		if (oldSpec?.volumeName) {
			const normalizedOld = {
				...oldSpec,
				resources: undefined,
				volumeAttributesClassName: undefined,
			};
			const normalizedNew = {
				...newSpec,
				resources: undefined,
				volumeAttributesClassName: undefined,
			};
			if (!deepEqual(normalizedOld, normalizedNew)) {
				throw new Invalid(
					`PersistentVolumeClaim "${name}" is invalid: spec: Forbidden: spec is immutable after creation except resources.requests and volumeAttributesClassName for bound claims`,
				);
			}
		} else {
			// While unbound, volumeName can be set for binding, and storageClassName can be defaulted if previously unset.
			const canDefaultStorageClass = oldSpec?.storageClassName === undefined;
			const normalizedOld = {
				...oldSpec,
				volumeName: undefined,
				storageClassName: canDefaultStorageClass ? undefined : oldSpec?.storageClassName,
				resources: undefined,
				volumeAttributesClassName: undefined,
			};
			const normalizedNew = {
				...newSpec,
				volumeName: undefined,
				storageClassName: canDefaultStorageClass ? undefined : newSpec?.storageClassName,
				resources: undefined,
				volumeAttributesClassName: undefined,
			};
			if (!deepEqual(normalizedOld, normalizedNew)) {
				throw new Invalid(
					`PersistentVolumeClaim "${name}" is invalid: spec: Forbidden: spec is immutable after creation except resources.requests and volumeAttributesClassName`,
				);
			}
		}
	}
}

function defaultPersistentVolumeClaim(pvc: V1PersistentVolumeClaim): void {
	pvc.spec ??= {};
	pvc.spec.volumeMode ??= "Filesystem";
}

function validatePersistentVolumeClaim(pvc: V1PersistentVolumeClaim): void {
	const name = pvc.metadata?.name ?? "";
	const spec = pvc.spec;
	if (!spec) {
		throw new Invalid(`PersistentVolumeClaim "${name}" is invalid: spec: Required value`);
	}
	if (!spec.accessModes || spec.accessModes.length === 0) {
		throw new Invalid(
			`PersistentVolumeClaim "${name}" is invalid: spec.accessModes: Required value: at least 1 access mode is required`,
		);
	}
	for (const mode of spec.accessModes) {
		if (!VALID_ACCESS_MODES.has(mode)) {
			throw new Invalid(
				`PersistentVolumeClaim "${name}" is invalid: spec.accessModes: Unsupported value: "${mode}": supported values: "ReadOnlyMany", "ReadWriteMany", "ReadWriteOnce", "ReadWriteOncePod"`,
			);
		}
	}
	if (!spec.resources?.requests?.["storage"]) {
		throw new Invalid(
			`PersistentVolumeClaim "${name}" is invalid: spec.resources[storage]: Required value`,
		);
	}
	if (spec.volumeMode !== undefined && !VALID_VOLUME_MODES.has(spec.volumeMode)) {
		throw new Invalid(
			`PersistentVolumeClaim "${name}" is invalid: spec.volumeMode: Unsupported value: "${spec.volumeMode}": supported values: "Block", "Filesystem"`,
		);
	}
}
