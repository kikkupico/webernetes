/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import { type Quantity, parseQuantity } from "../../apimachinery/pkg/api/resource/quantity.js";
import type { V1Container, V1Pod } from "../../client/index.js";

export type ResourceList = Map<string, Quantity>;

/** Reads the strings the API holds; the API server has let through nothing that does not parse. */
export function toResourceList(list: { [key: string]: string } | undefined): ResourceList {
	const result: ResourceList = new Map();
	for (const [name, str] of Object.entries(list ?? {})) {
		const [quantity] = parseQuantity(str);
		if (quantity) {
			result.set(name, quantity);
		}
	}
	return result;
}

// Models staging/src/k8s.io/component-helpers/resource/helpers.go addResourceList.
export function addResourceList(list: ResourceList, newList: ResourceList): void {
	for (const [name, quantity] of newList) {
		list.set(name, list.get(name)?.add(quantity) ?? quantity);
	}
}

// Models staging/src/k8s.io/component-helpers/resource/helpers.go maxResourceList.
function maxResourceList(list: ResourceList, newList: ResourceList): void {
	for (const [name, quantity] of newList) {
		const current = list.get(name);
		if (!current || quantity.cmp(current) > 0) {
			list.set(name, quantity);
		}
	}
}

// Models staging/src/k8s.io/component-helpers/resource/helpers.go IsSupportedPodLevelResource.
export function isSupportedPodLevelResource(name: string): boolean {
	return name === "cpu" || name === "memory" || name.startsWith("hugepages-");
}

// Models staging/src/k8s.io/component-helpers/resource/helpers.go PodRequests.
export function podRequests(pod: V1Pod): ResourceList {
	const requests = aggregateContainerRequests(pod);
	for (const [name, quantity] of toResourceList(pod.spec?.resources?.requests)) {
		if (isSupportedPodLevelResource(name)) {
			requests.set(name, quantity);
		}
	}
	addResourceList(requests, toResourceList(pod.spec?.overhead));
	return requests;
}

/**
 * What the containers ask for together. Init containers run one at a time before
 * the rest, so of theirs only the largest counts; a sidecar, an init container
 * with restartPolicy Always, keeps running and is added to all that come after it.
 */
// Models staging/src/k8s.io/component-helpers/resource/helpers.go AggregateContainerRequests.
export function aggregateContainerRequests(pod: V1Pod): ResourceList {
	const requests: ResourceList = new Map();
	const requestsOf = (container: V1Container) => toResourceList(container.resources?.requests);
	for (const container of pod.spec?.containers ?? []) {
		addResourceList(requests, requestsOf(container));
	}
	const sidecars: ResourceList = new Map();
	const initContainers: ResourceList = new Map();
	for (const container of pod.spec?.initContainers ?? []) {
		if (container.restartPolicy === "Always") {
			addResourceList(requests, requestsOf(container));
			addResourceList(sidecars, requestsOf(container));
			maxResourceList(initContainers, sidecars);
			continue;
		}
		const needed = requestsOf(container);
		addResourceList(needed, sidecars);
		maxResourceList(initContainers, needed);
	}
	maxResourceList(requests, initContainers);
	return requests;
}
