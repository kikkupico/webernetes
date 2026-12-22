import { expect, it } from "vitest";
import { kubernetes } from "../../test/harnesses/kubernetes.js";
import { apiErrorCode, apiStatusMessage } from "../../test/harnesses/helpers.js";
import type {
	V1HTTPIngressPath,
	V1Ingress,
	V1IngressServiceBackend,
	V1IngressSpec,
} from "../index.js";

kubernetes.describe("Ingresses", ({ k8s, networking, helpers }) => {
	const { getTestNamespace } = helpers;
	const mergePatchOptions = k8s.setHeaderOptions("Content-Type", k8s.PatchStrategy.MergePatch);

	const webPath: V1HTTPIngressPath = {
		path: "/",
		pathType: "Prefix",
		backend: { service: { name: "web", port: { number: 80 } } },
	};
	const create = async (name: string, spec: V1IngressSpec): Promise<V1Ingress> =>
		await networking.createNamespacedIngress({
			namespace: await getTestNamespace(),
			body: { metadata: { name }, spec },
		});
	const createError = async (spec: V1IngressSpec): Promise<unknown> =>
		await create("bad", spec).catch((e: unknown) => e);

	it("should store an Ingress whose class and Service don't exist", async () => {
		const ingress = await create("shop", {
			ingressClassName: "no-such-class",
			rules: [{ host: "shop.example.com", http: { paths: [webPath] } }],
		});
		expect(ingress.metadata?.generation).toBe(1);
		expect(ingress.spec?.ingressClassName).toBe("no-such-class");
		expect(ingress.spec?.rules?.[0]?.http?.paths).toEqual([webPath]);
		expect(ingress.status).toEqual({ loadBalancer: {} });
	});

	it("should report a missing Ingress", async () => {
		const error = await networking
			.readNamespacedIngress({ name: "missing", namespace: await getTestNamespace() })
			.catch((e: unknown) => e);
		expect(apiErrorCode(error)).toBe(404);
		expect(apiStatusMessage(error)).toBe('ingresses.networking.k8s.io "missing" not found');
	});

	it("should keep spec and status writes apart", async () => {
		const namespace = await getTestNamespace();
		await create("shop", { rules: [{ http: { paths: [webPath] } }] });
		const loadBalancer = { ingress: [{ ip: "192.0.2.1" }] };
		const withStatus = await networking.patchNamespacedIngressStatus(
			{
				name: "shop",
				namespace,
				body: { spec: { rules: null }, status: { loadBalancer } },
			},
			mergePatchOptions,
		);
		expect(withStatus.status).toEqual({ loadBalancer });
		expect(withStatus.spec?.rules).toHaveLength(1);
		expect(withStatus.metadata?.generation).toBe(1);

		const withHost = await networking.patchNamespacedIngress(
			{
				name: "shop",
				namespace,
				body: {
					spec: { rules: [{ host: "shop.example.com", http: { paths: [webPath] } }] },
					status: { loadBalancer: null },
				},
			},
			mergePatchOptions,
		);
		expect(withHost.spec?.rules?.[0]?.host).toBe("shop.example.com");
		expect(withHost.status).toEqual({ loadBalancer });
		expect(withHost.metadata?.generation).toBe(2);
	});

	it("should reject a rule without a pathType", async () => {
		const { pathType: _pathType, ...path } = webPath;
		const error = await createError({
			rules: [{ http: { paths: [path as V1HTTPIngressPath] } }],
		});
		expect(apiErrorCode(error)).toBe(422);
		expect(apiStatusMessage(error)).toBe(
			'Ingress.networking.k8s.io "bad" is invalid: spec.rules[0].http.paths[0].pathType: Required value: pathType must be specified',
		);
	});

	it("should reject a relative path", async () => {
		const error = await createError({
			rules: [{ http: { paths: [{ ...webPath, path: "api" }] } }],
		});
		expect(apiErrorCode(error)).toBe(422);
		expect(apiStatusMessage(error)).toBe(
			'Ingress.networking.k8s.io "bad" is invalid: spec.rules[0].http.paths[0].path: Invalid value: "api": must be an absolute path',
		);
	});

	it("should reject an IP address as a host", async () => {
		const error = await createError({
			rules: [{ host: "192.0.2.1", http: { paths: [webPath] } }],
		});
		expect(apiErrorCode(error)).toBe(422);
		expect(apiStatusMessage(error)).toBe(
			'Ingress.networking.k8s.io "bad" is invalid: spec.rules[0].host: Invalid value: "192.0.2.1": must be a DNS name, not an IP address',
		);
	});

	const pathField = "spec.rules[0].http.paths[0]";
	const withService = (service: V1IngressServiceBackend): V1IngressSpec => ({
		rules: [{ http: { paths: [{ ...webPath, backend: { service } }] } }],
	});
	const withPath = (path: string): V1IngressSpec => ({
		rules: [{ http: { paths: [{ ...webPath, path }] } }],
	});

	it.each<[what: string, spec: V1IngressSpec, message: string]>([
		[
			"neither rules nor a default backend",
			{},
			"spec: Invalid value: null: either `defaultBackend` or `rules` must be specified",
		],
		[
			"a rule without paths",
			{ rules: [{ http: { paths: [] } }] },
			"spec.rules[0].http.paths: Required value",
		],
		[
			"a path that isn't normalized",
			withPath("/a//b"),
			`${pathField}.path: Invalid value: "/a//b": must not contain '//'`,
		],
		[
			"a path that ends in dots",
			withPath("/a/.."),
			`${pathField}.path: Invalid value: "/a/..": cannot end with '/..'`,
		],
		[
			"a backend without a port",
			withService({ name: "web" }),
			`${pathField}.backend: Required value: port name or number is required`,
		],
		[
			"a backend with two ports",
			withService({ name: "web", port: { name: "http", number: 80 } }),
			`${pathField}.backend: Invalid value: "": cannot set both port name & port number`,
		],
		[
			"a Service name that isn't a DNS label",
			withService({ name: "Web_1", port: { number: 80 } }),
			`${pathField}.backend.service.name: Invalid value: "Web_1": a lowercase RFC 1123 label must consist of lower case alphanumeric characters or '-', and must start and end with an alphanumeric character (e.g. 'my-name',  or '123-abc', regex used for validation is '[a-z0-9]([-a-z0-9]*[a-z0-9])?')`,
		],
		[
			"a port name that can't be one",
			withService({ name: "web", port: { name: "Bad_Name" } }),
			`${pathField}.backend.service.port.name: Invalid value: "Bad_Name": must contain only alpha-numeric characters (a-z, 0-9), and hyphens (-)`,
		],
		[
			"several mistakes, all of them named",
			{ rules: [{ http: { paths: [{ path: "x", pathType: "Prefix", backend: {} }] } }] },
			`[${pathField}.path: Invalid value: "x": must be an absolute path, ${pathField}.backend: Invalid value: "": resource or service backend is required]`,
		],
	])("should reject %s", async (_what, spec, message) => {
		const error = await createError(spec);
		expect(apiErrorCode(error)).toBe(422);
		expect(apiStatusMessage(error)).toBe(`Ingress.networking.k8s.io "bad" is invalid: ${message}`);
	});

	it.each([
		["foo", '"foo": must be a domain-prefixed path (such as "acme.io/foo")'],
		[
			"example.com/a b",
			"\"a b\": Invalid path (regex used for validation is '[A-Za-z0-9/\\-._~%!$&'()*+,;=:]+')",
		],
	])("should reject an IngressClass for controller %j", async (controller, message) => {
		const error = await networking
			.createIngressClass({ body: { metadata: { name: "bad" }, spec: { controller } } })
			.catch((e: unknown) => e);
		expect(apiErrorCode(error)).toBe(422);
		expect(apiStatusMessage(error)).toBe(
			`IngressClass.networking.k8s.io "bad" is invalid: spec.controller: Invalid value: ${message}`,
		);
	});

	it("should not let an IngressClass change its controller", async () => {
		const name = `class-${await getTestNamespace()}`;
		await networking.createIngressClass({
			body: { metadata: { name }, spec: { controller: "example.com/one" } },
		});
		try {
			const error = await networking
				.patchIngressClass(
					{ name, body: { spec: { controller: "example.com/two" } } },
					mergePatchOptions,
				)
				.catch((e: unknown) => e);
			expect(apiErrorCode(error)).toBe(422);
			expect(apiStatusMessage(error)).toBe(
				`IngressClass.networking.k8s.io "${name}" is invalid: spec.controller: Invalid value: "example.com/two": field is immutable`,
			);
		} finally {
			await networking.deleteIngressClass({ name });
		}
	});
});
