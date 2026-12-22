/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1Node, V1Pod } from "../../../../client/index.js";
import {
	type ResourceList,
	addResourceList,
	podRequests,
	toResourceList,
} from "../../../../component-helpers/resource/helpers.js";

// Models kubernetes/pkg/scheduler/framework/plugins/noderesources/fit.go InsufficientResource.
export interface InsufficientResource {
	resourceName: string;
	reason: string;
	requested: number;
	used: number;
	capacity: number;
}

// The scheduler counts CPU in thousandths and everything else in whole units.
function amount(list: ResourceList, name: string): number {
	const quantity = list.get(name);
	return (name === "cpu" ? quantity?.milliValue() : quantity?.value()) ?? 0;
}

// Upstream looks at these three first, then at the rest.
const nativeResources = ["cpu", "memory", "ephemeral-storage"];

/**
 * What the node is short of for this pod, given the pods already on it. It goes
 * by what pods request, never by what they use, and against what the node
 * reports as allocatable.
 */
// Models kubernetes/pkg/scheduler/framework/plugins/noderesources/fit.go Fits.
export function fits(
	pod: V1Pod,
	node: V1Node,
	podsOnNode: readonly V1Pod[],
): InsufficientResource[] {
	const insufficient: InsufficientResource[] = [];
	const allocatable = toResourceList(node.status?.allocatable);
	const allowedPods = amount(allocatable, "pods");
	if (podsOnNode.length + 1 > allowedPods) {
		insufficient.push({
			resourceName: "pods",
			reason: "Too many pods",
			requested: 1,
			used: podsOnNode.length,
			capacity: allowedPods,
		});
	}
	const requests = podRequests(pod);
	const names = new Set([...nativeResources, ...requests.keys()]);
	const wanted = [...names].filter((name) => amount(requests, name) > 0);
	if (wanted.length === 0) {
		return insufficient;
	}
	const requestedOnNode: ResourceList = new Map();
	for (const other of podsOnNode) {
		addResourceList(requestedOnNode, podRequests(other));
	}
	for (const resourceName of wanted) {
		const requested = amount(requests, resourceName);
		const used = amount(requestedOnNode, resourceName);
		const capacity = amount(allocatable, resourceName);
		if (requested > capacity - used) {
			insufficient.push({
				resourceName,
				reason: `Insufficient ${resourceName}`,
				requested,
				used,
				capacity,
			});
		}
	}
	return insufficient;
}
