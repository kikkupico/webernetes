/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { IntOrString } from "../../types.js";
import type { V1LabelSelector } from "./V1LabelSelector.js";

export interface V1PodDisruptionBudgetSpec {
	maxUnavailable?: IntOrString;
	minAvailable?: IntOrString;
	selector?: V1LabelSelector;
	unhealthyPodEvictionPolicy?: string;
}
