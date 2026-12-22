/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1IngressClass } from "../../client/index.js";
import { Invalid } from "../../client/errors.js";
import { deepEqual } from "../../deep-equal.js";
import type * as context from "../../go/context.js";
import { Etcd } from "../etcd.js";
import { SUBDOMAIN_MESSAGE, SUBDOMAIN_REGEXP } from "./ingress.js";
import { Store } from "./store.js";

const HTTP_PATH = /^[A-Za-z0-9/\-._~%!$&'()*+,;=:]+$/;

export class IngressClassStore extends Store<V1IngressClass> {
	constructor(ctx: context.Context, etcd: Etcd) {
		super(ctx, etcd, {
			apiVersion: "networking.k8s.io/v1",
			defaultQualifiedResource: "networking.k8s.io/ingressclasses",
			kind: "IngressClass",
			singularQualifiedResource: "ingressclass.networking.k8s.io",
			namespaced: false,
		});
	}

	// Models kubernetes/pkg/registry/networking/ingressclass/strategy.go PrepareForCreate.
	protected override async prepareCreate(ingressClass: V1IngressClass): Promise<void> {
		ingressClass.metadata ??= {};
		ingressClass.metadata.generation = 1;
	}

	// Models kubernetes/pkg/registry/networking/ingressclass/strategy.go PrepareForUpdate.
	protected override async prepareUpdate(
		ingressClass: V1IngressClass,
		existing: V1IngressClass,
	): Promise<void> {
		ingressClass.metadata ??= {};
		const generation = existing.metadata?.generation ?? 1;
		ingressClass.metadata.generation = deepEqual(ingressClass.spec, existing.spec)
			? generation
			: generation + 1;
	}

	protected override async validateCreate(ingressClass: V1IngressClass): Promise<void> {
		validateIngressClass(ingressClass);
	}

	protected override async validateUpdate(
		ingressClass: V1IngressClass,
		existing: V1IngressClass,
	): Promise<void> {
		validateIngressClass(ingressClass);
		const controller = ingressClass.spec?.controller ?? "";
		if (controller !== (existing.spec?.controller ?? "")) {
			throw invalid(ingressClass, `Invalid value: "${controller}": field is immutable`);
		}
	}
}

// Models kubernetes/pkg/apis/networking/validation/validation.go validateIngressClassSpec.
function validateIngressClass(ingressClass: V1IngressClass): void {
	const controller = ingressClass.spec?.controller ?? "";
	if (!controller) {
		throw invalid(ingressClass, "Required value");
	}
	if (controller.length > 250) {
		throw invalid(ingressClass, "Too long: may not be more than 250 bytes");
	}
	// Models apimachinery/pkg/util/validation/validation.go IsDomainPrefixedPath.
	const slash = controller.indexOf("/");
	const domain = controller.slice(0, Math.max(slash, 0));
	const path = controller.slice(slash + 1);
	if (!domain || !path) {
		throw invalid(
			ingressClass,
			`Invalid value: "${controller}": must be a domain-prefixed path (such as "acme.io/foo")`,
		);
	}
	if (!SUBDOMAIN_REGEXP.test(domain)) {
		throw invalid(ingressClass, `Invalid value: "${domain}": ${SUBDOMAIN_MESSAGE}`);
	}
	if (!HTTP_PATH.test(path)) {
		throw invalid(
			ingressClass,
			`Invalid value: "${path}": Invalid path (regex used for validation is '[A-Za-z0-9/\\-._~%!$&'()*+,;=:]+')`,
		);
	}
}

function invalid(ingressClass: V1IngressClass, detail: string): Invalid {
	return new Invalid(
		`IngressClass.networking.k8s.io "${ingressClass.metadata?.name ?? ""}" is invalid: spec.controller: ${detail}`,
	);
}
