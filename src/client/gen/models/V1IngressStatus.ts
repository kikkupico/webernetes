/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1IngressLoadBalancerStatus } from "./V1IngressLoadBalancerStatus.js";

export interface V1IngressStatus {
	loadBalancer?: V1IngressLoadBalancerStatus;
}
