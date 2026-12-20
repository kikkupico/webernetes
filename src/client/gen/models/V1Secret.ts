/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1ObjectMeta } from "./V1ObjectMeta.js";

export interface V1Secret {
	apiVersion?: string;
	data?: {
		[key: string]: string;
	};
	immutable?: boolean;
	kind?: string;
	metadata?: V1ObjectMeta;
	stringData?: {
		[key: string]: string;
	};
	type?: string;
}
