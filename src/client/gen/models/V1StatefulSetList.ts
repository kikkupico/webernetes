/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1ListMeta } from "./V1ListMeta.js";
import type { V1StatefulSet } from "./V1StatefulSet.js";

export interface V1StatefulSetList {
	apiVersion?: string;
	items: Array<V1StatefulSet>;
	kind?: string;
	metadata?: V1ListMeta;
}
