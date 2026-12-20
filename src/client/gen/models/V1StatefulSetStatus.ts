/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1StatefulSetCondition } from "./V1StatefulSetCondition.js";

export interface V1StatefulSetStatus {
	availableReplicas?: number;
	collisionCount?: number;
	conditions?: Array<V1StatefulSetCondition>;
	currentReplicas?: number;
	currentRevision?: string;
	observedGeneration?: number;
	readyReplicas?: number;
	replicas: number;
	updateRevision?: string;
	updatedReplicas?: number;
}
