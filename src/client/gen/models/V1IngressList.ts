/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1Ingress } from "./V1Ingress.js";
import type { V1ListMeta } from "./V1ListMeta.js";

export interface V1IngressList {
	apiVersion?: string;
	items: Array<V1Ingress>;
	kind?: string;
	metadata?: V1ListMeta;
}
