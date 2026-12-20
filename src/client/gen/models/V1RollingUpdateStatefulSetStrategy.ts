/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { IntOrString } from "../../types.js";

export interface V1RollingUpdateStatefulSetStrategy {
	maxUnavailable?: IntOrString;
	partition?: number;
}
