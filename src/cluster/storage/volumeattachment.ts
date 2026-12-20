/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1VolumeAttachment } from "../../client/index.js";
import { Invalid } from "../../client/errors.js";
import { deepEqual } from "../../deep-equal.js";
import type * as context from "../../go/context.js";
import { Etcd } from "../etcd.js";
import { Store } from "./store.js";

export class VolumeAttachmentStore extends Store<V1VolumeAttachment> {
	constructor(ctx: context.Context, etcd: Etcd) {
		super(ctx, etcd, {
			apiVersion: "storage.k8s.io/v1",
			defaultQualifiedResource: "storage.k8s.io/volumeattachments",
			kind: "VolumeAttachment",
			singularQualifiedResource: "volumeattachment.storage.k8s.io",
			namespaced: false,
		});
	}

	protected override async prepareCreate(va: V1VolumeAttachment): Promise<void> {
		va.status ??= { attached: false };
	}

	protected override async prepareUpdate(
		va: V1VolumeAttachment,
		existing: V1VolumeAttachment,
	): Promise<void> {
		va.status ??= existing.status ?? { attached: false };
	}

	protected override async validateCreate(va: V1VolumeAttachment): Promise<void> {
		validateVolumeAttachment(va);
	}

	protected override async validateUpdate(
		va: V1VolumeAttachment,
		existing: V1VolumeAttachment,
	): Promise<void> {
		validateVolumeAttachment(va);
		const name = va.metadata?.name ?? "";
		if (!deepEqual(va.spec, existing.spec)) {
			throw new Invalid(
				`VolumeAttachment.storage.k8s.io "${name}" is invalid: spec: Invalid value: field is immutable`,
			);
		}
	}
}

function validateVolumeAttachment(va: V1VolumeAttachment): void {
	const name = va.metadata?.name ?? "";
	if (!va.spec) {
		throw new Invalid(`VolumeAttachment.storage.k8s.io "${name}" is invalid: spec: Required value`);
	}
	if (!va.spec.attacher) {
		throw new Invalid(
			`VolumeAttachment.storage.k8s.io "${name}" is invalid: spec.attacher: Required value`,
		);
	}
	if (!va.spec.nodeName) {
		throw new Invalid(
			`VolumeAttachment.storage.k8s.io "${name}" is invalid: spec.nodeName: Required value`,
		);
	}
	const hasPv = Boolean(va.spec.source?.persistentVolumeName);
	const hasInline = Boolean(va.spec.source?.inlineVolumeSpec);
	if (!hasPv && !hasInline) {
		throw new Invalid(
			`VolumeAttachment.storage.k8s.io "${name}" is invalid: spec.source: Invalid value: must specify exactly one of persistentVolumeName and inlineVolumeSpec`,
		);
	}
	if (hasPv && hasInline) {
		throw new Invalid(
			`VolumeAttachment.storage.k8s.io "${name}" is invalid: spec.source: Invalid value: must specify exactly one of persistentVolumeName and inlineVolumeSpec`,
		);
	}
}
