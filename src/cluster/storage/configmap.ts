/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import { Buffer } from "buffer";
import type { V1ConfigMap } from "../../client/index.js";
import { Invalid } from "../../client/errors.js";
import { deepEqual } from "../../deep-equal.js";
import type * as context from "../../go/context.js";
import { Etcd } from "../etcd.js";
import { Store } from "./store.js";

const CONFIG_KEY_RE = /^[-._a-zA-Z0-9]+$/;
const BASE64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

export class ConfigMapStore extends Store<V1ConfigMap> {
	constructor(ctx: context.Context, etcd: Etcd) {
		super(ctx, etcd, {
			apiVersion: "v1",
			defaultQualifiedResource: "configmaps",
			kind: "ConfigMap",
			singularQualifiedResource: "configmap",
			namespaced: true,
		});
	}

	protected override async validateCreate(cm: V1ConfigMap): Promise<void> {
		validateConfigMap(cm);
	}

	protected override async validateUpdate(cm: V1ConfigMap, existing: V1ConfigMap): Promise<void> {
		validateConfigMap(cm);
		const name = cm.metadata?.name ?? "";
		if (existing.immutable === true) {
			if (cm.immutable !== true) {
				throw new Invalid(
					`ConfigMap "${name}" is invalid: immutable: Forbidden: field is immutable when \`immutable\` is set`,
				);
			}
			if (!deepEqual(cm.data ?? {}, existing.data ?? {})) {
				throw new Invalid(
					`ConfigMap "${name}" is invalid: data: Forbidden: field is immutable when \`immutable\` is set`,
				);
			}
			if (!deepEqual(cm.binaryData ?? {}, existing.binaryData ?? {})) {
				throw new Invalid(
					`ConfigMap "${name}" is invalid: binaryData: Forbidden: field is immutable when \`immutable\` is set`,
				);
			}
		}
	}
}

function validateConfigMap(cm: V1ConfigMap): void {
	const name = cm.metadata?.name ?? "";
	const dataKeys = new Set<string>();
	for (const key of Object.keys(cm.data ?? {})) {
		if (!CONFIG_KEY_RE.test(key)) {
			throw new Invalid(
				`ConfigMap "${name}" is invalid: data[${key}]: Invalid value: "${key}": a valid config key must consist of alphanumeric characters, '-', '_' or '.'`,
			);
		}
		dataKeys.add(key);
	}
	for (const [key, value] of Object.entries(cm.binaryData ?? {})) {
		if (!CONFIG_KEY_RE.test(key)) {
			throw new Invalid(
				`ConfigMap "${name}" is invalid: binaryData[${key}]: Invalid value: "${key}": a valid config key must consist of alphanumeric characters, '-', '_' or '.'`,
			);
		}
		if (dataKeys.has(key)) {
			throw new Invalid(
				`ConfigMap "${name}" is invalid: binaryData[${key}]: Duplicate value: "${key}"`,
			);
		}
		const normalized = value.replace(/\s+/g, "");
		if (
			!BASE64_RE.test(normalized) ||
			Buffer.from(normalized, "base64").toString("base64") !== normalized
		) {
			throw new Invalid(
				`ConfigMap "${name}" is invalid: binaryData[${key}]: Invalid value: illegal base64 data`,
			);
		}
	}
}
