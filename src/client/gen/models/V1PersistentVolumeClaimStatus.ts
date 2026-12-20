/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1ModifyVolumeStatus } from "./V1ModifyVolumeStatus.js";
import type { V1PersistentVolumeClaimCondition } from "./V1PersistentVolumeClaimCondition.js";

export interface V1PersistentVolumeClaimStatus {
	accessModes?: Array<string>;
	allocatedResourceStatuses?: {
		[key: string]: string;
	};
	allocatedResources?: {
		[key: string]: string;
	};
	capacity?: {
		[key: string]: string;
	};
	conditions?: Array<V1PersistentVolumeClaimCondition>;
	currentVolumeAttributesClassName?: string;
	modifyVolumeStatus?: V1ModifyVolumeStatus;
	phase?: string;
}
