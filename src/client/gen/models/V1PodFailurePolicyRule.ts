/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1PodFailurePolicyOnExitCodesRequirement } from "./V1PodFailurePolicyOnExitCodesRequirement.js";
import type { V1PodFailurePolicyOnPodConditionsPattern } from "./V1PodFailurePolicyOnPodConditionsPattern.js";

export interface V1PodFailurePolicyRule {
	action: string;
	onExitCodes?: V1PodFailurePolicyOnExitCodesRequirement;
	onPodConditions?: Array<V1PodFailurePolicyOnPodConditionsPattern>;
}
