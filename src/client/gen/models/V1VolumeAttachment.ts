/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1ObjectMeta } from "./V1ObjectMeta.js";
import type { V1VolumeAttachmentSpec } from "./V1VolumeAttachmentSpec.js";
import type { V1VolumeAttachmentStatus } from "./V1VolumeAttachmentStatus.js";

export interface V1VolumeAttachment {
	apiVersion?: string;
	kind?: string;
	metadata?: V1ObjectMeta;
	spec: V1VolumeAttachmentSpec;
	status?: V1VolumeAttachmentStatus;
}
