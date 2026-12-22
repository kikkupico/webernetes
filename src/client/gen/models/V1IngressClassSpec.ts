/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1IngressClassParametersReference } from "./V1IngressClassParametersReference.js";

export interface V1IngressClassSpec {
	controller?: string;
	parameters?: V1IngressClassParametersReference;
}
