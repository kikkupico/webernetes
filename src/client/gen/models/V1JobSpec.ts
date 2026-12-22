/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1LabelSelector } from "./V1LabelSelector.js";
import type { V1PodFailurePolicy } from "./V1PodFailurePolicy.js";
import type { V1PodTemplateSpec } from "./V1PodTemplateSpec.js";
import type { V1SuccessPolicy } from "./V1SuccessPolicy.js";

export interface V1JobSpec {
	activeDeadlineSeconds?: number;
	backoffLimit?: number;
	backoffLimitPerIndex?: number;
	completionMode?: string;
	completions?: number;
	managedBy?: string;
	manualSelector?: boolean;
	maxFailedIndexes?: number;
	parallelism?: number;
	podFailurePolicy?: V1PodFailurePolicy;
	podReplacementPolicy?: string;
	selector?: V1LabelSelector;
	successPolicy?: V1SuccessPolicy;
	suspend?: boolean;
	template: V1PodTemplateSpec;
	ttlSecondsAfterFinished?: number;
}
