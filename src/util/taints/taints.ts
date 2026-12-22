/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1Node, V1Taint, V1Toleration } from "../../client/index.js";

// Models kubernetes/staging/src/k8s.io/api/core/v1/well_known_taints.go.
export const taintNodeNotReady = "node.kubernetes.io/not-ready";
export const taintNodeUnreachable = "node.kubernetes.io/unreachable";
export const taintNodeUnschedulable = "node.kubernetes.io/unschedulable";
export const taintNodeMemoryPressure = "node.kubernetes.io/memory-pressure";
export const taintNodeDiskPressure = "node.kubernetes.io/disk-pressure";
export const taintNodePIDPressure = "node.kubernetes.io/pid-pressure";
export const taintNodeNetworkUnavailable = "node.kubernetes.io/network-unavailable";
export const taintNodeOutOfService = "node.kubernetes.io/out-of-service";

// Models staging/src/k8s.io/api/core/v1/taint.go Taint.MatchTaint.
export function matchTaint(a: V1Taint, b: V1Taint): boolean {
	return a.key === b.key && a.effect === b.effect;
}

// Models staging/src/k8s.io/api/core/v1/toleration.go Toleration.ToleratesTaint.
export function toleratesTaint(toleration: V1Toleration, taint: V1Taint): boolean {
	if (toleration.effect && toleration.effect !== taint.effect) {
		return false;
	}
	if (toleration.key && toleration.key !== taint.key) {
		return false;
	}
	switch (toleration.operator ?? "") {
		case "":
		case "Equal":
			return (toleration.value ?? "") === (taint.value ?? "");
		case "Exists":
			return true;
		default:
			return false;
	}
}

// Models kubernetes/pkg/util/taints/taints.go TaintKeyExists.
export function hasTaintKey(node: V1Node, key: string): boolean {
	return (node.spec?.taints ?? []).some((taint) => taint.key === key);
}
