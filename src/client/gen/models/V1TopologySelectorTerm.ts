/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1TopologySelectorLabelRequirement } from "./V1TopologySelectorLabelRequirement.js";

export interface V1TopologySelectorTerm {
	matchLabelExpressions?: Array<V1TopologySelectorLabelRequirement>;
}
