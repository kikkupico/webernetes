/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1RollingUpdateDaemonSet } from "./V1RollingUpdateDaemonSet.js";

export interface V1DaemonSetUpdateStrategy {
	rollingUpdate?: V1RollingUpdateDaemonSet;
	type?: string;
}
