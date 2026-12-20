/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1SecretReference } from "./V1SecretReference.js";

export interface V1CephFSPersistentVolumeSource {
	monitors: Array<string>;
	path?: string;
	readOnly?: boolean;
	secretFile?: string;
	secretRef?: V1SecretReference;
	user?: string;
}
