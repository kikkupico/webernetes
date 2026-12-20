/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1SecretReference } from "./V1SecretReference.js";

export interface V1RBDPersistentVolumeSource {
	fsType?: string;
	image: string;
	keyring?: string;
	monitors: Array<string>;
	pool?: string;
	readOnly?: boolean;
	secretRef?: V1SecretReference;
	user?: string;
}
