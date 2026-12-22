/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1ListMeta } from "./V1ListMeta.js";
import type { V1PodDisruptionBudget } from "./V1PodDisruptionBudget.js";

export interface V1PodDisruptionBudgetList {
	apiVersion?: string;
	items: Array<V1PodDisruptionBudget>;
	kind?: string;
	metadata?: V1ListMeta;
}
