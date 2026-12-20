/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1ObjectMeta } from "./V1ObjectMeta.js";
import type { V1TopologySelectorTerm } from "./V1TopologySelectorTerm.js";

export interface V1StorageClass {
	allowVolumeExpansion?: boolean;
	allowedTopologies?: Array<V1TopologySelectorTerm>;
	apiVersion?: string;
	kind?: string;
	metadata?: V1ObjectMeta;
	mountOptions?: Array<string>;
	parameters?: {
		[key: string]: string;
	};
	provisioner: string;
	reclaimPolicy?: string;
	volumeBindingMode?: string;
}
