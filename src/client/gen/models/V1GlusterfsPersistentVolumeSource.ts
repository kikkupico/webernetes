/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
export interface V1GlusterfsPersistentVolumeSource {
	endpoints: string;
	endpointsNamespace?: string;
	path: string;
	readOnly?: boolean;
}
