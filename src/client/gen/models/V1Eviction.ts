/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1DeleteOptions } from "./V1DeleteOptions.js";
import type { V1ObjectMeta } from "./V1ObjectMeta.js";

export interface V1Eviction {
	apiVersion?: string;
	deleteOptions?: V1DeleteOptions;
	kind?: string;
	metadata?: V1ObjectMeta;
}
