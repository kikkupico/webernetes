/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1HTTPIngressRuleValue } from "./V1HTTPIngressRuleValue.js";

export interface V1IngressRule {
	host?: string;
	http?: V1HTTPIngressRuleValue;
}
