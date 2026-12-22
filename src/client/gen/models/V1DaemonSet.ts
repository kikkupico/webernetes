/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1ObjectMeta } from "./V1ObjectMeta.js";
import type { V1DaemonSetSpec } from "./V1DaemonSetSpec.js";
import type { V1DaemonSetStatus } from "./V1DaemonSetStatus.js";

export interface V1DaemonSet {
	apiVersion?: string;
	kind?: string;
	metadata?: V1ObjectMeta;
	spec?: V1DaemonSetSpec;
	status?: V1DaemonSetStatus;
}
