/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1ListMeta } from "./V1ListMeta.js";
import type { V1StorageClass } from "./V1StorageClass.js";

export interface V1StorageClassList {
	apiVersion?: string;
	items: Array<V1StorageClass>;
	kind?: string;
	metadata?: V1ListMeta;
}
