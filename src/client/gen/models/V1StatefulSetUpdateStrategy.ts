/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1RollingUpdateStatefulSetStrategy } from "./V1RollingUpdateStatefulSetStrategy.js";

export interface V1StatefulSetUpdateStrategy {
	rollingUpdate?: V1RollingUpdateStatefulSetStrategy;
	type?: string;
}
