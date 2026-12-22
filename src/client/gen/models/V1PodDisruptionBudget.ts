/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1ObjectMeta } from "./V1ObjectMeta.js";
import type { V1PodDisruptionBudgetSpec } from "./V1PodDisruptionBudgetSpec.js";
import type { V1PodDisruptionBudgetStatus } from "./V1PodDisruptionBudgetStatus.js";

export interface V1PodDisruptionBudget {
	apiVersion?: string;
	kind?: string;
	metadata?: V1ObjectMeta;
	spec?: V1PodDisruptionBudgetSpec;
	status?: V1PodDisruptionBudgetStatus;
}
