/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1ListMeta } from "./V1ListMeta.js";
import type { V1PersistentVolume } from "./V1PersistentVolume.js";

export interface V1PersistentVolumeList {
	apiVersion?: string;
	items: Array<V1PersistentVolume>;
	kind?: string;
	metadata?: V1ListMeta;
}
