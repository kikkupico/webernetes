/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import { Buffer } from "buffer";
import type { V1Secret } from "../../client/index.js";
import { Invalid } from "../../client/errors.js";
import { deepEqual } from "../../deep-equal.js";
import type * as context from "../../go/context.js";
import { Etcd } from "../etcd.js";
import { Store } from "./store.js";

const SECRET_KEY_RE = /^[-._a-zA-Z0-9]+$/;

export class SecretStore extends Store<V1Secret> {
	constructor(ctx: context.Context, etcd: Etcd) {
		super(ctx, etcd, {
			apiVersion: "v1",
			defaultQualifiedResource: "secrets",
			kind: "Secret",
			singularQualifiedResource: "secret",
			namespaced: true,
		});
	}

	protected override async prepareCreate(secret: V1Secret): Promise<void> {
		prepareSecret(secret);
	}

	protected override async prepareUpdate(secret: V1Secret, existing: V1Secret): Promise<void> {
		if (!secret.type) {
			secret.type = existing.type ?? "Opaque";
		}
		prepareSecret(secret);
	}

	protected override async validateCreate(secret: V1Secret): Promise<void> {
		validateSecret(secret);
	}

	protected override async validateUpdate(secret: V1Secret, existing: V1Secret): Promise<void> {
		validateSecret(secret);
		const name = secret.metadata?.name ?? "";
		if ((secret.type ?? "Opaque") !== (existing.type ?? "Opaque")) {
			throw new Invalid(
				`Secret "${name}" is invalid: type: Invalid value: "${secret.type}": field is immutable`,
			);
		}
		if (existing.immutable === true) {
			if (secret.immutable !== true) {
				throw new Invalid(
					`Secret "${name}" is invalid: immutable: Forbidden: field is immutable when \`immutable\` is set`,
				);
			}
			if (!deepEqual(secret.data ?? {}, existing.data ?? {})) {
				throw new Invalid(
					`Secret "${name}" is invalid: data: Forbidden: field is immutable when \`immutable\` is set`,
				);
			}
		}
	}
}

function prepareSecret(secret: V1Secret): void {
	if (!secret.type) {
		secret.type = "Opaque";
	}
	if (secret.stringData && Object.keys(secret.stringData).length > 0) {
		secret.data ??= {};
		for (const [key, value] of Object.entries(secret.stringData)) {
			secret.data[key] = Buffer.from(value, "utf8").toString("base64");
		}
	}
	delete secret.stringData;
}

function validateSecret(secret: V1Secret): void {
	const name = secret.metadata?.name ?? "";
	for (const key of Object.keys(secret.data ?? {})) {
		if (!SECRET_KEY_RE.test(key)) {
			throw new Invalid(
				`Secret "${name}" is invalid: data[${key}]: Invalid value: "${key}": a valid config key must consist of alphanumeric characters, '-', '_' or '.'`,
			);
		}
	}
}
