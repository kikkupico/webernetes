/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import { isQualifiedName } from "../../../apimachinery/pkg/api/validate/content/kube.js";

// Models kubernetes/pkg/apis/core/helper/helpers.go standardContainerResources.
const standardContainerResources = new Set(["cpu", "memory", "ephemeral-storage"]);

// Models kubernetes/pkg/apis/core/helper/helpers.go integerResources.
const integerResources = new Set([
	"pods",
	"resourcequotas",
	"services",
	"replicationcontrollers",
	"secrets",
	"configmaps",
	"persistentvolumeclaims",
	"services.nodeports",
	"services.loadbalancers",
]);

// Models kubernetes/pkg/apis/core/helper/helpers.go standardResources.
const standardResources = new Set([
	...standardContainerResources,
	...integerResources,
	"requests.cpu",
	"requests.memory",
	"requests.ephemeral-storage",
	"limits.cpu",
	"limits.memory",
	"limits.ephemeral-storage",
	"storage",
	"requests.storage",
]);

// Models kubernetes/pkg/apis/core/helper/helpers.go IsHugePageResourceName.
function isHugePageResourceName(name: string): boolean {
	return name.startsWith("hugepages-");
}

// Models kubernetes/pkg/apis/core/helper/helpers.go IsStandardContainerResourceName.
export function isStandardContainerResourceName(name: string): boolean {
	return standardContainerResources.has(name) || isHugePageResourceName(name);
}

// Models kubernetes/pkg/apis/core/helper/helpers.go IsStandardResourceName.
export function isStandardResourceName(name: string): boolean {
	return standardResources.has(name) || isHugePageResourceName(name);
}

// Models kubernetes/pkg/apis/core/helper/helpers.go IsIntegerResourceName.
export function isIntegerResourceName(name: string): boolean {
	return integerResources.has(name) || isExtendedResourceName(name);
}

// Models kubernetes/pkg/apis/core/helper/helpers.go IsNativeResource.
export function isNativeResource(name: string): boolean {
	return !name.includes("/") || name.includes("kubernetes.io/");
}

// Models kubernetes/pkg/apis/core/helper/helpers.go IsOvercommitAllowed.
export function isOvercommitAllowed(name: string): boolean {
	return isNativeResource(name) && !isHugePageResourceName(name);
}

// Models kubernetes/pkg/apis/core/helper/helpers.go IsExtendedResourceName.
export function isExtendedResourceName(name: string): boolean {
	if (isNativeResource(name) || name.startsWith("requests.")) {
		return false;
	}
	// a quota can hold it too, as requests.<name>
	return isQualifiedName(`requests.${name}`).length === 0;
}
