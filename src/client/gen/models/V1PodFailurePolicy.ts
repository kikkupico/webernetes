/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1PodFailurePolicyRule } from "./V1PodFailurePolicyRule.js";

export interface V1PodFailurePolicy {
	rules: Array<V1PodFailurePolicyRule>;
}
