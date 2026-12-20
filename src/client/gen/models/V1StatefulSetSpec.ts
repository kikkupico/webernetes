/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1LabelSelector } from "./V1LabelSelector.js";
import type { V1PersistentVolumeClaim } from "./V1PersistentVolumeClaim.js";
import type { V1PodTemplateSpec } from "./V1PodTemplateSpec.js";
import type { V1StatefulSetOrdinals } from "./V1StatefulSetOrdinals.js";
import type { V1StatefulSetPersistentVolumeClaimRetentionPolicy } from "./V1StatefulSetPersistentVolumeClaimRetentionPolicy.js";
import type { V1StatefulSetUpdateStrategy } from "./V1StatefulSetUpdateStrategy.js";

export interface V1StatefulSetSpec {
	minReadySeconds?: number;
	ordinals?: V1StatefulSetOrdinals;
	persistentVolumeClaimRetentionPolicy?: V1StatefulSetPersistentVolumeClaimRetentionPolicy;
	podManagementPolicy?: string;
	replicas?: number;
	revisionHistoryLimit?: number;
	selector: V1LabelSelector;
	serviceName?: string;
	template: V1PodTemplateSpec;
	updateStrategy?: V1StatefulSetUpdateStrategy;
	volumeClaimTemplates?: Array<V1PersistentVolumeClaim>;
}
