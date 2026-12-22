/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1Node, V1Pod } from "../../../client/index.js";
import { fits } from "../../scheduler/plugins/noderesources/fit.js";

// Models kubernetes/pkg/kubelet/lifecycle/interfaces.go PodAdmitResult.
export interface PodAdmitResult {
	admit: boolean;
	reason: string;
	message: string;
}

/**
 * The kubelet's own check of a pod it is handed: the scheduler made it already
 * for the pods it bound, but a pod can name its node itself. Only the resource
 * part of upstream's general predicates is here: node affinity, host ports and
 * taints are not checked again.
 */
// Models kubernetes/pkg/kubelet/lifecycle/predicate.go predicateAdmitHandler.Admit.
export function admitPod(pod: V1Pod, node: V1Node, otherPods: readonly V1Pod[]): PodAdmitResult {
	const [short] = fits(pod, node, otherPods);
	if (!short) {
		return { admit: true, reason: "", message: "" };
	}
	return {
		admit: false,
		reason: `OutOf${short.resourceName}`,
		message: `Node didn't have enough resource: ${short.resourceName}, requested: ${short.requested}, used: ${short.used}, capacity: ${short.capacity}`,
	};
}
