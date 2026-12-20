/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1SecretReference } from "./V1SecretReference.js";

export interface V1ScaleIOPersistentVolumeSource {
	fsType?: string;
	gateway: string;
	protectionDomain?: string;
	readOnly?: boolean;
	secretRef: V1SecretReference;
	sslEnabled?: boolean;
	storageMode?: string;
	storagePool?: string;
	system: string;
	volumeName?: string;
}
