/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1IngressServiceBackend } from "./V1IngressServiceBackend.js";
import type { V1TypedLocalObjectReference } from "./V1TypedLocalObjectReference.js";

export interface V1IngressBackend {
	resource?: V1TypedLocalObjectReference;
	service?: V1IngressServiceBackend;
}
