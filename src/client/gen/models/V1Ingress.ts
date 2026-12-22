/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1IngressSpec } from "./V1IngressSpec.js";
import type { V1IngressStatus } from "./V1IngressStatus.js";
import type { V1ObjectMeta } from "./V1ObjectMeta.js";

export interface V1Ingress {
	apiVersion?: string;
	kind?: string;
	metadata?: V1ObjectMeta;
	spec?: V1IngressSpec;
	status?: V1IngressStatus;
}
