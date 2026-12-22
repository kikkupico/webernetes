/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1IngressBackend } from "./V1IngressBackend.js";

export interface V1HTTPIngressPath {
	backend: V1IngressBackend;
	path?: string;
	pathType: string;
}
