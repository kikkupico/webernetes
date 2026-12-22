/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1IngressClass } from "./V1IngressClass.js";
import type { V1ListMeta } from "./V1ListMeta.js";

export interface V1IngressClassList {
	apiVersion?: string;
	items: Array<V1IngressClass>;
	kind?: string;
	metadata?: V1ListMeta;
}
