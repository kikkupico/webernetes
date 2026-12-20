/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1ListMeta } from "./V1ListMeta.js";
import type { V1PersistentVolumeClaim } from "./V1PersistentVolumeClaim.js";

export interface V1PersistentVolumeClaimList {
	apiVersion?: string;
	items: Array<V1PersistentVolumeClaim>;
	kind?: string;
	metadata?: V1ListMeta;
}
