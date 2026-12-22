/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1JobCondition } from "./V1JobCondition.js";
import type { V1UncountedTerminatedPods } from "./V1UncountedTerminatedPods.js";

export interface V1JobStatus {
	active?: number;
	completedIndexes?: string;
	completionTime?: Date;
	conditions?: Array<V1JobCondition>;
	failed?: number;
	failedIndexes?: string;
	ready?: number;
	startTime?: Date;
	succeeded?: number;
	terminating?: number;
	uncountedTerminatedPods?: V1UncountedTerminatedPods;
}
