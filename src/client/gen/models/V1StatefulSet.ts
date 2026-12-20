/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1ObjectMeta } from "./V1ObjectMeta.js";
import type { V1StatefulSetSpec } from "./V1StatefulSetSpec.js";
import type { V1StatefulSetStatus } from "./V1StatefulSetStatus.js";

export interface V1StatefulSet {
	apiVersion?: string;
	kind?: string;
	metadata?: V1ObjectMeta;
	spec?: V1StatefulSetSpec;
	status?: V1StatefulSetStatus;
}
