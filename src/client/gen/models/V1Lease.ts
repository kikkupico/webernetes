/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1LeaseSpec } from "./V1LeaseSpec.js";
import type { V1ObjectMeta } from "./V1ObjectMeta.js";

export interface V1Lease {
	apiVersion?: string;
	kind?: string;
	metadata?: V1ObjectMeta;
	spec?: V1LeaseSpec;
}
