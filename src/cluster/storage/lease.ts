/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1Lease } from "../../client/index.js";
import { Invalid } from "../../client/errors.js";
import type * as context from "../../go/context.js";
import { Etcd } from "../etcd.js";
import { Store } from "./store.js";

export class LeaseStore extends Store<V1Lease> {
	constructor(ctx: context.Context, etcd: Etcd) {
		super(ctx, etcd, {
			apiVersion: "coordination.k8s.io/v1",
			defaultQualifiedResource: "coordination.k8s.io/leases",
			kind: "Lease",
			singularQualifiedResource: "lease.coordination.k8s.io",
			namespaced: true,
		});
	}

	protected override async validateCreate(lease: V1Lease): Promise<void> {
		validateLease(lease);
	}

	protected override async validateUpdate(lease: V1Lease): Promise<void> {
		validateLease(lease);
	}
}

// Models kubernetes/pkg/apis/coordination/validation/validation.go ValidateLeaseSpec.
function validateLease(lease: V1Lease): void {
	const { leaseDurationSeconds, leaseTransitions } = lease.spec ?? {};
	const errors: string[] = [];
	if (leaseDurationSeconds !== undefined && leaseDurationSeconds <= 0) {
		errors.push(
			`spec.leaseDurationSeconds: Invalid value: ${leaseDurationSeconds}: must be greater than 0`,
		);
	}
	if (leaseTransitions !== undefined && leaseTransitions < 0) {
		errors.push(
			`spec.leaseTransitions: Invalid value: ${leaseTransitions}: must be greater than or equal to 0`,
		);
	}
	if (errors.length > 0) {
		const detail = errors.length === 1 ? errors[0] : `[${errors.join(", ")}]`;
		throw new Invalid(
			`Lease.coordination.k8s.io "${lease.metadata?.name ?? ""}" is invalid: ${detail}`,
		);
	}
}
