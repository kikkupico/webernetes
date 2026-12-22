/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1ListMeta } from "./V1ListMeta.js";
import type { V1DaemonSet } from "./V1DaemonSet.js";

export interface V1DaemonSetList {
	apiVersion?: string;
	items: Array<V1DaemonSet>;
	kind?: string;
	metadata?: V1ListMeta;
}
