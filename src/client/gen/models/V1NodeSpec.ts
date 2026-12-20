/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import { V1Taint } from "./V1Taint.js";

export interface V1NodeSpec {
	externalID?: string;
	podCIDR?: string;
	podCIDRs?: Array<string>;
	providerID?: string;
	taints?: Array<V1Taint>;
	unschedulable?: boolean;
}
