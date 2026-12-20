/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1ObjectReference } from "./V1ObjectReference.js";

export interface V1StorageOSPersistentVolumeSource {
	fsType?: string;
	readOnly?: boolean;
	secretRef?: V1ObjectReference;
	volumeName?: string;
	volumeNamespace?: string;
}
