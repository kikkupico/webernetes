/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1ServiceBackendPort } from "./V1ServiceBackendPort.js";

export interface V1IngressServiceBackend {
	name: string;
	port?: V1ServiceBackendPort;
}
