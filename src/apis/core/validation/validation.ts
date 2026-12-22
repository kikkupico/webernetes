/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import { type Quantity } from "../../../apimachinery/pkg/api/resource/quantity.js";
import { isQualifiedName } from "../../../apimachinery/pkg/api/validate/content/kube.js";
import { nameIsDNSSubdomain } from "../../../apimachinery/pkg/api/validation/generic.js";
import {
	ErrorList,
	duplicate,
	forbidden,
	invalid,
	notSupported,
	required,
} from "../../../apimachinery/pkg/util/validation/field/errors.js";
import type { Path } from "../../../apimachinery/pkg/util/validation/field/path.js";
import type { V1Container, V1ResourceRequirements } from "../../../client/index.js";
import { toResourceList } from "../../../component-helpers/resource/helpers.js";
import {
	isExtendedResourceName,
	isIntegerResourceName,
	isNativeResource,
	isOvercommitAllowed,
	isStandardContainerResourceName,
	isStandardResourceName,
} from "../helper/resources.js";

// Models kubernetes/pkg/apis/core/validation/validation.go ValidatePodName.
export const validatePodName = nameIsDNSSubdomain;

// Models kubernetes/pkg/apis/core/validation/validation.go validateResourceName.
function validateResourceName(value: string, fldPath: Path): ErrorList {
	const allErrs = new ErrorList();
	for (const msg of isQualifiedName(value)) {
		allErrs.push(invalid(fldPath, value, msg));
	}
	if (allErrs.length > 0) {
		return allErrs;
	}
	if (!value.includes("/") && !isStandardResourceName(value)) {
		allErrs.push(invalid(fldPath, value, "must be a standard resource type or fully qualified"));
	}
	return allErrs;
}

// Models kubernetes/pkg/apis/core/validation/validation.go validateContainerResourceName.
function validateContainerResourceName(value: string, fldPath: Path): ErrorList {
	const allErrs = validateResourceName(value, fldPath);
	if (!value.includes("/")) {
		if (!isStandardContainerResourceName(value)) {
			allErrs.push(invalid(fldPath, value, "must be a standard resource for containers"));
		}
	} else if (!isNativeResource(value) && !isExtendedResourceName(value)) {
		allErrs.push(invalid(fldPath, value, "doesn't follow extended resource name standard"));
	}
	return allErrs;
}

// Models kubernetes/pkg/apis/core/validation/validation.go ValidateResourceQuantityValue.
function validateResourceQuantityValue(
	resource: string,
	value: Quantity,
	fldPath: Path,
): ErrorList {
	const allErrs = new ErrorList();
	if (value.sign() < 0) {
		allErrs.push(invalid(fldPath, value.toString(), "must be greater than or equal to 0"));
	}
	if (isIntegerResourceName(resource) && value.milliValue() % 1000 !== 0) {
		allErrs.push(invalid(fldPath, value.toString(), "must be an integer"));
	}
	return allErrs;
}

// Models kubernetes/pkg/apis/core/validation/validation.go ValidateContainerResourceRequirements.
// Resource claims and the rules for huge pages are not modelled.
export function validateContainerResourceRequirements(
	requirements: V1ResourceRequirements | undefined,
	fldPath: Path,
): ErrorList {
	const allErrs = new ErrorList();
	const limPath = fldPath.child("limits");
	const reqPath = fldPath.child("requests");
	const limits = toResourceList(requirements?.limits);
	for (const [resourceName, quantity] of limits) {
		const path = limPath.key(resourceName);
		allErrs.push(...validateContainerResourceName(resourceName, path));
		allErrs.push(...validateResourceQuantityValue(resourceName, quantity, path));
	}
	for (const [resourceName, quantity] of toResourceList(requirements?.requests)) {
		const path = reqPath.key(resourceName);
		allErrs.push(...validateContainerResourceName(resourceName, path));
		allErrs.push(...validateResourceQuantityValue(resourceName, quantity, path));

		const limit = limits.get(resourceName);
		if (limit) {
			if (quantity.cmp(limit) !== 0 && !isOvercommitAllowed(resourceName)) {
				allErrs.push(
					invalid(
						reqPath,
						quantity.toString(),
						`must be equal to ${resourceName} limit of ${limit.toString()}`,
					),
				);
			} else if (quantity.cmp(limit) > 0) {
				allErrs.push(
					invalid(
						reqPath,
						quantity.toString(),
						`must be less than or equal to ${resourceName} limit of ${limit.toString()}`,
					),
				);
			}
		} else if (!isOvercommitAllowed(resourceName)) {
			allErrs.push(required(limPath, "Limit must be set for non overcommitable resources"));
		}
	}
	return allErrs;
}

// Models kubernetes/pkg/apis/core/validation/validation.go validateInitContainers: what
// it says of init containers alone, beside what holds for every container.
export function validateInitContainers(
	initContainers: readonly V1Container[],
	regularContainers: readonly V1Container[],
	fldPath: Path,
): ErrorList {
	const allErrs = new ErrorList();
	const allNames = new Set(regularContainers.map((container) => container.name));
	for (const [i, container] of initContainers.entries()) {
		const idxPath = fldPath.index(i);
		if (allNames.has(container.name)) {
			allErrs.push(duplicate(idxPath.child("name"), container.name));
		}
		allNames.add(container.name);

		const { restartPolicy } = container;
		const supported = ["Always", "Never", "OnFailure"];
		if (restartPolicy !== undefined && !supported.includes(restartPolicy)) {
			allErrs.push(notSupported(idxPath.child("restartPolicy"), restartPolicy, supported));
			continue;
		}
		if (restartPolicy === "Always") {
			continue;
		}
		for (const field of ["lifecycle", "livenessProbe", "readinessProbe", "startupProbe"] as const) {
			if (container[field]) {
				allErrs.push(
					forbidden(
						idxPath.child(field),
						"may not be set for init containers without restartPolicy=Always",
					),
				);
			}
		}
	}
	return allErrs;
}
