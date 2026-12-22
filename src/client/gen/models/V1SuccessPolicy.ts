/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1SuccessPolicyRule } from "./V1SuccessPolicyRule.js";

export interface V1SuccessPolicy {
	rules: Array<V1SuccessPolicyRule>;
}
