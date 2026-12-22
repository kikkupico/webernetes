/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1IngressClassSpec } from "./V1IngressClassSpec.js";
import type { V1ObjectMeta } from "./V1ObjectMeta.js";

export interface V1IngressClass {
	apiVersion?: string;
	kind?: string;
	metadata?: V1ObjectMeta;
	spec?: V1IngressClassSpec;
}
