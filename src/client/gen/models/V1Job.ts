/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1JobSpec } from "./V1JobSpec.js";
import type { V1JobStatus } from "./V1JobStatus.js";
import type { V1ObjectMeta } from "./V1ObjectMeta.js";

export interface V1Job {
	apiVersion?: string;
	kind?: string;
	metadata?: V1ObjectMeta;
	spec?: V1JobSpec;
	status?: V1JobStatus;
}
