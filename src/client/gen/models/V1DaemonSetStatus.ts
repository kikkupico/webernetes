/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1DaemonSetCondition } from "./V1DaemonSetCondition.js";

export interface V1DaemonSetStatus {
	collisionCount?: number;
	conditions?: Array<V1DaemonSetCondition>;
	currentNumberScheduled: number;
	desiredNumberScheduled: number;
	numberAvailable?: number;
	numberMisscheduled: number;
	numberReady: number;
	numberUnavailable?: number;
	observedGeneration?: number;
	updatedNumberScheduled?: number;
}
