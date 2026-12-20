/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1ObjectMeta } from "./V1ObjectMeta.js";
import type { V1PersistentVolumeClaimSpec } from "./V1PersistentVolumeClaimSpec.js";
import type { V1PersistentVolumeClaimStatus } from "./V1PersistentVolumeClaimStatus.js";

export interface V1PersistentVolumeClaim {
	apiVersion?: string;
	kind?: string;
	metadata?: V1ObjectMeta;
	spec?: V1PersistentVolumeClaimSpec;
	status?: V1PersistentVolumeClaimStatus;
}
