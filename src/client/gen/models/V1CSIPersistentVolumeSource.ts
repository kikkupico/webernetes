/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1SecretReference } from "./V1SecretReference.js";

export interface V1CSIPersistentVolumeSource {
	controllerExpandSecretRef?: V1SecretReference;
	controllerPublishSecretRef?: V1SecretReference;
	driver: string;
	fsType?: string;
	nodeExpandSecretRef?: V1SecretReference;
	nodePublishSecretRef?: V1SecretReference;
	nodeStageSecretRef?: V1SecretReference;
	readOnly?: boolean;
	volumeAttributes?: {
		[key: string]: string;
	};
	volumeHandle: string;
}
