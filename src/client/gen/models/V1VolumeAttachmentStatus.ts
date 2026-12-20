/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1VolumeError } from "./V1VolumeError.js";

export interface V1VolumeAttachmentStatus {
	attachError?: V1VolumeError;
	attached: boolean;
	attachmentMetadata?: {
		[key: string]: string;
	};
	detachError?: V1VolumeError;
}
