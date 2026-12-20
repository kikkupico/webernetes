/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1ObjectMeta } from "./V1ObjectMeta.js";

export interface V1ControllerRevision {
	apiVersion?: string;
	data?: unknown;
	kind?: string;
	metadata?: V1ObjectMeta;
	revision: number;
}
