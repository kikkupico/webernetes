/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1NodeSelector } from "./V1NodeSelector.js";

export interface V1VolumeNodeAffinity {
	required?: V1NodeSelector;
}
