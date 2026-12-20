/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1ListMeta } from "./V1ListMeta.js";
import type { V1Secret } from "./V1Secret.js";

export interface V1SecretList {
	apiVersion?: string;
	items: Array<V1Secret>;
	kind?: string;
	metadata?: V1ListMeta;
}
