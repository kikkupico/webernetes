/*!
 * SPDX-License-Identifier: Apache-2.0
 */
import { labelSelectorAsSelector } from "../../apimachinery/pkg/apis/meta/v1/helpers.js";
import { Set as LabelSet } from "../../apimachinery/pkg/labels/labels.js";
import type {
	V1Node,
	V1NodeSelectorRequirement,
	V1NodeSelectorTerm,
	V1PersistentVolume,
	V1PersistentVolumeClaim,
	V1StorageClass,
	V1TopologySelectorTerm,
	V1VolumeNodeAffinity,
} from "../../client/index.js";

export const SELECTED_NODE_ANNOTATION = "volume.kubernetes.io/selected-node";
export const BIND_COMPLETED_ANNOTATION = "pv.kubernetes.io/bind-completed";
export const BOUND_BY_CONTROLLER_ANNOTATION = "pv.kubernetes.io/bound-by-controller";
export const PROVISIONED_BY_ANNOTATION = "pv.kubernetes.io/provisioned-by";
export const STORAGE_PROVISIONER_ANNOTATION = "volume.kubernetes.io/storage-provisioner";
export const BETA_STORAGE_PROVISIONER_ANNOTATION = "volume.beta.kubernetes.io/storage-provisioner";
export const DEFAULT_SC_ANNOTATION = "storageclass.kubernetes.io/is-default-class";
export const BETA_DEFAULT_SC_ANNOTATION = "storageclass.beta.kubernetes.io/is-default-class";

const QUANTITY_MULTIPLIERS: Record<string, bigint> = {
	"": 1n,
	k: 1_000n,
	M: 1_000_000n,
	G: 1_000_000_000n,
	T: 1_000_000_000_000n,
	P: 1_000_000_000_000_000n,
	E: 1_000_000_000_000_000_000n,
	Ki: 1024n,
	Mi: 1024n ** 2n,
	Gi: 1024n ** 3n,
	Ti: 1024n ** 4n,
	Pi: 1024n ** 5n,
	Ei: 1024n ** 6n,
};

export function parseStorageQuantityBytes(raw: string | undefined): bigint {
	if (!raw) {
		return 0n;
	}
	const trimmed = raw.trim();
	const match = /^([0-9]+(?:\.[0-9]+)?)(Ki|Mi|Gi|Ti|Pi|Ei|m|k|M|G|T|P|E)?$/.exec(trimmed);
	if (!match) {
		return 0n;
	}
	const numStr = match[1] ?? "";
	const suffix = match[2] ?? "";
	if (suffix === "m") {
		return BigInt(Math.floor(Number(numStr) / 1000));
	}
	const mult = QUANTITY_MULTIPLIERS[suffix] ?? 1n;
	if (!numStr.includes(".")) {
		return BigInt(numStr) * mult;
	}
	const [whole, frac = ""] = numStr.split(".");
	const scale = 10n ** BigInt(frac.length);
	const scaledVal = BigInt(`${whole}${frac}`);
	return (scaledVal * mult) / scale;
}

export function effectiveNodeLabels(node: V1Node): Record<string, string> {
	const labels: Record<string, string> = { ...(node.metadata?.labels ?? {}) };
	if (node.metadata?.name && !labels["kubernetes.io/hostname"]) {
		labels["kubernetes.io/hostname"] = node.metadata.name;
	}
	return labels;
}

function matchesRequirement(
	value: string | undefined,
	hasKey: boolean,
	req: V1NodeSelectorRequirement,
): boolean {
	const values = req.values ?? [];
	switch (req.operator) {
		case "In":
			return hasKey && value !== undefined && values.includes(value);
		case "NotIn":
			return !hasKey || value === undefined || !values.includes(value);
		case "Exists":
			return hasKey;
		case "DoesNotExist":
			return !hasKey;
		case "Gt":
			return hasKey && Number(value) > Number(values[0]);
		case "Lt":
			return hasKey && Number(value) < Number(values[0]);
		default:
			return false;
	}
}

// Models component-helpers/scheduling/corev1/nodeaffinity: a term that asks for nothing matches nothing.
export function nodeMatchesNodeSelector(
	node: V1Node,
	terms: readonly V1NodeSelectorTerm[],
): boolean {
	return terms.some(
		(term) =>
			(term.matchExpressions?.length || term.matchFields?.length) &&
			nodeMatchesSelectorTerm(node, term),
	);
}

function nodeMatchesSelectorTerm(node: V1Node, term: V1NodeSelectorTerm): boolean {
	const labels = effectiveNodeLabels(node);
	for (const expr of term.matchExpressions ?? []) {
		const hasKey = Object.prototype.hasOwnProperty.call(labels, expr.key);
		if (!matchesRequirement(labels[expr.key], hasKey, expr)) {
			return false;
		}
	}
	for (const field of term.matchFields ?? []) {
		let fieldVal: string | undefined;
		if (field.key === "metadata.name") {
			fieldVal = node.metadata?.name;
		}
		if (!matchesRequirement(fieldVal, fieldVal !== undefined, field)) {
			return false;
		}
	}
	return true;
}

export function nodeMatchesVolumeNodeAffinity(
	node: V1Node,
	affinity: V1VolumeNodeAffinity | undefined,
): boolean {
	const terms = affinity?.required?.nodeSelectorTerms;
	if (!terms || terms.length === 0) {
		return true;
	}
	return terms.some((term) => nodeMatchesSelectorTerm(node, term));
}

export function nodeMatchesAllowedTopologies(
	node: V1Node,
	topologies: V1TopologySelectorTerm[] | undefined,
): boolean {
	if (!topologies || topologies.length === 0) {
		return true;
	}
	const labels = effectiveNodeLabels(node);
	return topologies.some((term) =>
		(term.matchLabelExpressions ?? []).every((expr) => {
			const val = labels[expr.key];
			return val !== undefined && expr.values.includes(val);
		}),
	);
}

export function findDefaultStorageClass(
	storageClasses: readonly V1StorageClass[],
): V1StorageClass | undefined {
	return storageClasses.find(
		(sc) =>
			!sc.metadata?.deletionTimestamp &&
			(sc.metadata?.annotations?.[DEFAULT_SC_ANNOTATION] === "true" ||
				sc.metadata?.annotations?.[BETA_DEFAULT_SC_ANNOTATION] === "true"),
	);
}

export function resolveClaimStorageClassName(
	pvc: V1PersistentVolumeClaim,
	storageClasses: readonly V1StorageClass[],
): string {
	if (pvc.spec?.storageClassName !== undefined) {
		return pvc.spec.storageClassName;
	}
	if (pvc.spec?.volumeName) {
		return "";
	}
	const def = findDefaultStorageClass(storageClasses);
	return def?.metadata?.name ?? "";
}

export function pvMatchesClaim(
	pv: V1PersistentVolume,
	pvc: V1PersistentVolumeClaim,
	effectiveStorageClassName: string,
	selectedNode?: V1Node,
): boolean {
	if (pv.metadata?.deletionTimestamp) {
		return false;
	}
	const pvcNs = pvc.metadata?.namespace ?? "default";
	const pvcName = pvc.metadata?.name ?? "";
	const claimRef = pv.spec?.claimRef;
	if (claimRef) {
		if (claimRef.namespace !== pvcNs || claimRef.name !== pvcName) {
			return false;
		}
		if (claimRef.uid && pvc.metadata?.uid && claimRef.uid !== pvc.metadata.uid) {
			return false;
		}
	} else if (pv.status?.phase !== "Available") {
		return false;
	}

	if (pvc.spec?.volumeName && pvc.spec.volumeName !== pv.metadata?.name) {
		return false;
	}

	const pvSc = pv.spec?.storageClassName ?? "";
	if (pvSc !== effectiveStorageClassName) {
		return false;
	}

	const pvMode = pv.spec?.volumeMode ?? "Filesystem";
	const pvcMode = pvc.spec?.volumeMode ?? "Filesystem";
	if (pvMode !== pvcMode) {
		return false;
	}

	const pvAccess = new Set(pv.spec?.accessModes ?? []);
	for (const reqMode of pvc.spec?.accessModes ?? []) {
		if (!pvAccess.has(reqMode)) {
			return false;
		}
	}

	const pvBytes = parseStorageQuantityBytes(pv.spec?.capacity?.["storage"]);
	const reqBytes = parseStorageQuantityBytes(pvc.spec?.resources?.requests?.["storage"]);
	if (pvBytes < reqBytes) {
		return false;
	}

	if (pvc.spec?.selector) {
		const [sel, err] = labelSelectorAsSelector(pvc.spec.selector);
		if (err || !sel || !sel.matches(new LabelSet(pv.metadata?.labels))) {
			return false;
		}
	}

	if (selectedNode && !nodeMatchesVolumeNodeAffinity(selectedNode, pv.spec?.nodeAffinity)) {
		return false;
	}

	return true;
}

export function selectSmallestMatchingPV(
	pvs: readonly V1PersistentVolume[],
	pvc: V1PersistentVolumeClaim,
	effectiveStorageClassName: string,
	selectedNode?: V1Node,
): V1PersistentVolume | undefined {
	const matching = pvs.filter((pv) =>
		pvMatchesClaim(pv, pvc, effectiveStorageClassName, selectedNode),
	);
	if (matching.length === 0) {
		return undefined;
	}
	matching.sort((a, b) => {
		// Pre-bound claimRef wins first.
		const aPrebound = a.spec?.claimRef?.name === pvc.metadata?.name ? 0 : 1;
		const bPrebound = b.spec?.claimRef?.name === pvc.metadata?.name ? 0 : 1;
		if (aPrebound !== bPrebound) {
			return aPrebound - bPrebound;
		}
		const aCap = parseStorageQuantityBytes(a.spec?.capacity?.["storage"]);
		const bCap = parseStorageQuantityBytes(b.spec?.capacity?.["storage"]);
		if (aCap < bCap) {
			return -1;
		}
		if (aCap > bCap) {
			return 1;
		}
		return (a.metadata?.name ?? "").localeCompare(b.metadata?.name ?? "");
	});
	return matching[0];
}
