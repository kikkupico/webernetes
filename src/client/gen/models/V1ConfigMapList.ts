/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1ConfigMap } from "./V1ConfigMap.js";
import type { V1ListMeta } from "./V1ListMeta.js";

export interface V1ConfigMapList {
	apiVersion?: string;
	items: Array<V1ConfigMap>;
	kind?: string;
	metadata?: V1ListMeta;
}
