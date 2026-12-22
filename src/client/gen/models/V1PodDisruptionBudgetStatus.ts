/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1Condition } from "./V1Condition.js";

export interface V1PodDisruptionBudgetStatus {
	conditions?: Array<V1Condition>;
	currentHealthy: number;
	desiredHealthy: number;
	disruptedPods?: { [key: string]: Date };
	disruptionsAllowed: number;
	expectedPods: number;
	observedGeneration?: number;
}
