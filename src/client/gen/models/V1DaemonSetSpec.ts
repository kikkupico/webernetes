/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1LabelSelector } from "./V1LabelSelector.js";
import type { V1PodTemplateSpec } from "./V1PodTemplateSpec.js";
import type { V1DaemonSetUpdateStrategy } from "./V1DaemonSetUpdateStrategy.js";

export interface V1DaemonSetSpec {
	minReadySeconds?: number;
	revisionHistoryLimit?: number;
	selector: V1LabelSelector;
	template: V1PodTemplateSpec;
	updateStrategy?: V1DaemonSetUpdateStrategy;
}
