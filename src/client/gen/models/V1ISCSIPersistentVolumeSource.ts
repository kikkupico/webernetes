/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1SecretReference } from "./V1SecretReference.js";

export interface V1ISCSIPersistentVolumeSource {
	chapAuthDiscovery?: boolean;
	chapAuthSession?: boolean;
	fsType?: string;
	initiatorName?: string;
	iqn: string;
	iscsiInterface?: string;
	lun: number;
	portals?: Array<string>;
	readOnly?: boolean;
	secretRef?: V1SecretReference;
	targetPortal: string;
}
