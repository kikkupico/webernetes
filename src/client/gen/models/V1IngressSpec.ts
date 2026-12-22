/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1IngressBackend } from "./V1IngressBackend.js";
import type { V1IngressRule } from "./V1IngressRule.js";
import type { V1IngressTLS } from "./V1IngressTLS.js";

export interface V1IngressSpec {
	defaultBackend?: V1IngressBackend;
	ingressClassName?: string;
	rules?: Array<V1IngressRule>;
	tls?: Array<V1IngressTLS>;
}
