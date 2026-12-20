/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1ObjectMeta } from "./V1ObjectMeta.js";
import type { V1PersistentVolumeSpec } from "./V1PersistentVolumeSpec.js";
import type { V1PersistentVolumeStatus } from "./V1PersistentVolumeStatus.js";

export interface V1PersistentVolume {
	apiVersion?: string;
	kind?: string;
	metadata?: V1ObjectMeta;
	spec?: V1PersistentVolumeSpec;
	status?: V1PersistentVolumeStatus;
}
