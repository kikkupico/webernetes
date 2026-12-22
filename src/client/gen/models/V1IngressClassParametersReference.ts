/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
export interface V1IngressClassParametersReference {
	apiGroup?: string;
	kind: string;
	name: string;
	namespace?: string;
	scope?: string;
}
