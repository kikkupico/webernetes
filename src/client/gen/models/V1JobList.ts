/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1Job } from "./V1Job.js";
import type { V1ListMeta } from "./V1ListMeta.js";

export interface V1JobList {
	apiVersion?: string;
	items: Array<V1Job>;
	kind?: string;
	metadata?: V1ListMeta;
}
