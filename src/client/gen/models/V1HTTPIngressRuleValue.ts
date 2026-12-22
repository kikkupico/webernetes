/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1HTTPIngressPath } from "./V1HTTPIngressPath.js";

export interface V1HTTPIngressRuleValue {
	paths: Array<V1HTTPIngressPath>;
}
