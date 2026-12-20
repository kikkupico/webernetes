/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1ControllerRevision } from "../../client/index.js";
import { Invalid } from "../../client/errors.js";
import { deepEqual } from "../../deep-equal.js";
import type * as context from "../../go/context.js";
import { Etcd } from "../etcd.js";
import { Store } from "./store.js";

export class ControllerRevisionStore extends Store<V1ControllerRevision> {
	constructor(ctx: context.Context, etcd: Etcd) {
		super(ctx, etcd, {
			apiVersion: "apps/v1",
			defaultQualifiedResource: "controllerrevisions",
			kind: "ControllerRevision",
			singularQualifiedResource: "controllerrevision.apps",
			namespaced: true,
		});
	}

	protected override async validateCreate(rev: V1ControllerRevision): Promise<void> {
		validateControllerRevision(rev);
	}

	protected override async validateUpdate(
		rev: V1ControllerRevision,
		existing: V1ControllerRevision,
	): Promise<void> {
		validateControllerRevision(rev);
		const name = rev.metadata?.name ?? "";
		if (!deepEqual(rev.data, existing.data)) {
			throw new Invalid(
				`ControllerRevision.apps "${name}" is invalid: data: Invalid value: field is immutable`,
			);
		}
	}
}

function validateControllerRevision(rev: V1ControllerRevision): void {
	const name = rev.metadata?.name ?? "";
	if (rev.revision < 0) {
		throw new Invalid(
			`ControllerRevision.apps "${name}" is invalid: revision: Invalid value: ${rev.revision}: must be greater than or equal to 0`,
		);
	}
}
