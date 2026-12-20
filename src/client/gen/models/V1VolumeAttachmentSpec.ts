/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1VolumeAttachmentSource } from "./V1VolumeAttachmentSource.js";

export interface V1VolumeAttachmentSpec {
	attacher: string;
	nodeName: string;
	source: V1VolumeAttachmentSource;
}
