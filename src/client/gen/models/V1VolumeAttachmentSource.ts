/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1PersistentVolumeSpec } from "./V1PersistentVolumeSpec.js";

export interface V1VolumeAttachmentSource {
	inlineVolumeSpec?: V1PersistentVolumeSpec;
	persistentVolumeName?: string;
}
