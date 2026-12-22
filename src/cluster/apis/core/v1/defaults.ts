/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import { parseQuantity } from "../../../../apimachinery/pkg/api/resource/quantity.js";
import { BadRequest } from "../../../../client/errors.js";
import type { V1Pod } from "../../../../client/index.js";
import {
	aggregateContainerRequests,
	isSupportedPodLevelResource,
} from "../../../../component-helpers/resource/helpers.js";

/**
 * Reads the quantities as the API server does when it decodes a pod, and leaves
 * them in canonical form: "1000m" CPUs become "1".
 */
// Models kubernetes/pkg/apis/core/v1/defaults.go SetDefaults_ResourceList.
function setDefaultsResourceList(list: { [key: string]: string } | undefined): void {
	for (const [name, str] of Object.entries(list ?? {})) {
		const [quantity, err] = parseQuantity(String(str).trim());
		if (err) {
			throw new BadRequest(`Pod in version "v1" cannot be handled as a Pod: ${err.message}`);
		}
		if (list) {
			list[name] = quantity.roundUpToMilli().toString();
		}
	}
}

// Models the resource part of kubernetes/pkg/apis/core/v1/defaults.go SetDefaults_Pod:
// a container with a limit and no request asks for as much as the limit.
export function setDefaultsPodResources(pod: V1Pod): void {
	const containers = [...(pod.spec?.containers ?? []), ...(pod.spec?.initContainers ?? [])];
	for (const { resources } of [...containers, { resources: pod.spec?.resources }]) {
		setDefaultsResourceList(resources?.limits);
		setDefaultsResourceList(resources?.requests);
	}
	setDefaultsResourceList(pod.spec?.overhead);
	for (const { resources } of containers) {
		if (resources?.limits) {
			resources.requests = { ...resources.limits, ...resources.requests };
		}
	}
	defaultPodRequests(pod);
}

// Models kubernetes/pkg/apis/core/v1/defaults.go defaultPodRequests.
function defaultPodRequests(pod: V1Pod): void {
	const resources = pod.spec?.resources;
	if (!resources?.limits || Object.keys(resources.limits).length === 0) {
		return;
	}
	const requests = { ...resources.requests };
	for (const [name, quantity] of aggregateContainerRequests(pod)) {
		if (isSupportedPodLevelResource(name)) {
			requests[name] ??= quantity.toString();
		}
	}
	for (const [name, limit] of Object.entries(resources.limits)) {
		if (isSupportedPodLevelResource(name)) {
			requests[name] ??= limit;
		}
	}
	resources.requests = requests;
}
