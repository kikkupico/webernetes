/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1IngressPortStatus } from "./V1IngressPortStatus.js";

export interface V1IngressLoadBalancerIngress {
	hostname?: string;
	ip?: string;
	ports?: Array<V1IngressPortStatus>;
}
