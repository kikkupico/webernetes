/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1IngressLoadBalancerIngress } from "./V1IngressLoadBalancerIngress.js";

export interface V1IngressLoadBalancerStatus {
	ingress?: Array<V1IngressLoadBalancerIngress>;
}
