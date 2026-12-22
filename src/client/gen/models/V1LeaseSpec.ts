/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1MicroTime } from "../../types.js";

export interface V1LeaseSpec {
	acquireTime?: V1MicroTime;
	holderIdentity?: string;
	leaseDurationSeconds?: number;
	leaseTransitions?: number;
	preferredHolder?: string;
	renewTime?: V1MicroTime;
	strategy?: string;
}
