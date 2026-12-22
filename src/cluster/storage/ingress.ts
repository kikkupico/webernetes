/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type {
	V1HTTPIngressPath,
	V1Ingress,
	V1IngressBackend,
	V1ServiceBackendPort,
} from "../../client/index.js";
import { Invalid } from "../../client/errors.js";
import { deepEqual } from "../../deep-equal.js";
import type * as context from "../../go/context.js";
import { isIPLiteral } from "../../net.js";
import { Etcd } from "../etcd.js";
import { Store } from "./store.js";

const SUPPORTED_PATH_TYPES = new Set(["Exact", "ImplementationSpecific", "Prefix"]);
const INVALID_PATH_SEQUENCES = ["//", "/./", "/../", "%2f", "%2F"];
const INVALID_PATH_SUFFIXES = ["/..", "/."];
const DNS1123_LABEL = "[a-z0-9]([-a-z0-9]*[a-z0-9])?";
const DNS1123_SUBDOMAIN = `${DNS1123_LABEL}(\\.${DNS1123_LABEL})*`;
const LABEL_REGEXP = new RegExp(`^${DNS1123_LABEL}$`);
export const SUBDOMAIN_REGEXP = new RegExp(`^${DNS1123_SUBDOMAIN}$`);
const WILDCARD_REGEXP = new RegExp(`^\\*\\.${DNS1123_SUBDOMAIN}$`);
const LABEL_MESSAGE =
	"a lowercase RFC 1123 label must consist of lower case alphanumeric characters or '-', and must start and end with an alphanumeric character (e.g. 'my-name',  or '123-abc', regex used for validation is '[a-z0-9]([-a-z0-9]*[a-z0-9])?')";
export const SUBDOMAIN_MESSAGE =
	"a lowercase RFC 1123 subdomain must consist of lower case alphanumeric characters, '-' or '.', and must start and end with an alphanumeric character (e.g. 'example.com', regex used for validation is '[a-z0-9]([-a-z0-9]*[a-z0-9])?(\\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)*')";
const WILDCARD_MESSAGE =
	"a wildcard DNS-1123 subdomain must start with '*.', followed by a valid DNS subdomain, which must consist of lower case alphanumeric characters, '-' or '.' and end with an alphanumeric character (e.g. '*.example.com', regex used for validation is '\\*\\.[a-z0-9]([-a-z0-9]*[a-z0-9])?(\\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)*')";

export class IngressStore extends Store<V1Ingress> {
	constructor(ctx: context.Context, etcd: Etcd) {
		super(ctx, etcd, {
			apiVersion: "networking.k8s.io/v1",
			defaultQualifiedResource: "networking.k8s.io/ingresses",
			kind: "Ingress",
			singularQualifiedResource: "ingress.networking.k8s.io",
			namespaced: true,
		});
	}

	// Models kubernetes/pkg/registry/networking/ingress/strategy.go PrepareForCreate.
	protected override async prepareCreate(ingress: V1Ingress): Promise<void> {
		ingress.metadata ??= {};
		ingress.metadata.generation = 1;
		ingress.status = { loadBalancer: {} };
	}

	// Models kubernetes/pkg/registry/networking/ingress/strategy.go PrepareForUpdate.
	protected override async prepareUpdate(ingress: V1Ingress, existing: V1Ingress): Promise<void> {
		ingress.metadata ??= {};
		const generation = existing.metadata?.generation ?? 1;
		ingress.metadata.generation = deepEqual(ingress.spec, existing.spec)
			? generation
			: generation + 1;
	}

	protected override async validateCreate(ingress: V1Ingress): Promise<void> {
		validateIngress(ingress);
	}

	protected override async validateUpdate(ingress: V1Ingress): Promise<void> {
		validateIngress(ingress);
	}
}

// Models kubernetes/pkg/apis/networking/validation/validation.go validateIngress.
function validateIngress(ingress: V1Ingress): void {
	const errors: string[] = [];
	const invalid: ReportInvalid = (field, detail) => errors.push(`${field}: ${detail}`);
	const spec = ingress.spec;
	if (!spec?.rules?.length && !spec?.defaultBackend) {
		invalid("spec", "Invalid value: null: either `defaultBackend` or `rules` must be specified");
	}
	if (spec?.defaultBackend) {
		validateBackend(spec.defaultBackend, "spec.defaultBackend", invalid);
	}
	for (const [i, rule] of (spec?.rules ?? []).entries()) {
		const field = `spec.rules[${i}]`;
		if (rule.host) {
			validateHost(rule.host, `${field}.host`, invalid);
		}
		if (!rule.http) {
			continue;
		}
		if (!rule.http.paths?.length) {
			invalid(`${field}.http.paths`, "Required value");
			continue;
		}
		for (const [j, path] of rule.http.paths.entries()) {
			validatePath(path, `${field}.http.paths[${j}]`, invalid);
		}
	}
	if (spec?.ingressClassName !== undefined && !SUBDOMAIN_REGEXP.test(spec.ingressClassName)) {
		invalid(
			"spec.ingressClassName",
			`Invalid value: "${spec.ingressClassName}": ${SUBDOMAIN_MESSAGE}`,
		);
	}
	if (errors.length > 0) {
		throw new Invalid(
			`Ingress.networking.k8s.io "${ingress.metadata?.name ?? ""}" is invalid: ${errors.length > 1 ? `[${errors.join(", ")}]` : errors[0]}`,
		);
	}
}

type ReportInvalid = (field: string, detail: string) => void;

function validateHost(host: string, field: string, invalid: ReportInvalid): void {
	if (isIPLiteral(host)) {
		invalid(field, `Invalid value: "${host}": must be a DNS name, not an IP address`);
		return;
	}
	if (host.includes("*")) {
		if (!WILDCARD_REGEXP.test(host)) {
			invalid(field, `Invalid value: "${host}": ${WILDCARD_MESSAGE}`);
		}
		return;
	}
	if (!SUBDOMAIN_REGEXP.test(host)) {
		invalid(field, `Invalid value: "${host}": ${SUBDOMAIN_MESSAGE}`);
	}
}

// Models kubernetes/pkg/apis/networking/validation/validation.go validateHTTPIngressPath.
function validatePath(path: V1HTTPIngressPath, field: string, invalid: ReportInvalid): void {
	if (!path.pathType) {
		invalid(`${field}.pathType`, "Required value: pathType must be specified");
		return;
	}
	if (!SUPPORTED_PATH_TYPES.has(path.pathType)) {
		invalid(
			`${field}.pathType`,
			`Unsupported value: "${path.pathType}": supported values: "Exact", "ImplementationSpecific", "Prefix"`,
		);
		validateBackend(path.backend, `${field}.backend`, invalid);
		return;
	}
	const value = path.path ?? "";
	if ((path.pathType !== "ImplementationSpecific" || value) && !value.startsWith("/")) {
		invalid(`${field}.path`, `Invalid value: "${value}": must be an absolute path`);
	}
	if (path.pathType !== "ImplementationSpecific") {
		for (const sequence of INVALID_PATH_SEQUENCES) {
			if (value.includes(sequence)) {
				invalid(`${field}.path`, `Invalid value: "${value}": must not contain '${sequence}'`);
			}
		}
		for (const suffix of INVALID_PATH_SUFFIXES) {
			if (value.endsWith(suffix)) {
				invalid(`${field}.path`, `Invalid value: "${value}": cannot end with '${suffix}'`);
			}
		}
	}
	validateBackend(path.backend, `${field}.backend`, invalid);
}

// Models kubernetes/pkg/apis/networking/validation/validation.go validateIngressBackend.
function validateBackend(
	backend: V1IngressBackend | undefined,
	field: string,
	invalid: ReportInvalid,
): void {
	if (backend?.resource && backend.service) {
		invalid(field, 'Invalid value: "": cannot set both resource and service backends');
		return;
	}
	if (backend?.resource) {
		return;
	}
	if (!backend?.service) {
		invalid(field, 'Invalid value: "": resource or service backend is required');
		return;
	}
	if (!backend.service.name) {
		invalid(`${field}.service.name`, "Required value");
	} else if (!LABEL_REGEXP.test(backend.service.name)) {
		invalid(`${field}.service.name`, `Invalid value: "${backend.service.name}": ${LABEL_MESSAGE}`);
	}
	validateBackendPort(backend.service.port, field, invalid);
}

function validateBackendPort(
	port: V1ServiceBackendPort | undefined,
	field: string,
	invalid: ReportInvalid,
): void {
	if (port?.name && port.number) {
		invalid(field, 'Invalid value: "": cannot set both port name & port number');
		return;
	}
	if (port?.name) {
		for (const message of portNameErrors(port.name)) {
			invalid(`${field}.service.port.name`, `Invalid value: "${port.name}": ${message}`);
		}
		return;
	}
	if (!port?.number) {
		invalid(field, "Required value: port name or number is required");
		return;
	}
	if (!Number.isInteger(port.number) || port.number < 1 || port.number > 65535) {
		invalid(
			`${field}.service.port.number`,
			`Invalid value: ${port.number}: must be between 1 and 65535, inclusive`,
		);
	}
}

// Models apimachinery/pkg/util/validation/validation.go IsValidPortName.
function portNameErrors(name: string): string[] {
	const errors: string[] = [];
	if (name.length > 15) {
		errors.push("must be no more than 15 characters");
	}
	if (!/^[-a-z0-9]+$/.test(name)) {
		errors.push("must contain only alpha-numeric characters (a-z, 0-9), and hyphens (-)");
	}
	if (!/[a-z]/.test(name)) {
		errors.push("must contain at least one letter (a-z)");
	}
	if (name.includes("--")) {
		errors.push("must not contain consecutive hyphens");
	}
	if (name.startsWith("-") || name.endsWith("-")) {
		errors.push("must not begin or end with a hyphen");
	}
	return errors;
}
