import { expect, it } from "vitest";
import { isNotFoundError } from "../client/errors.js";
import type { V1Ingress } from "../client/index.js";
import { both } from "../test/describe.js";
import { waitFor } from "../test/wait.js";
import { Cluster } from "./cluster.js";

const FAST_WAIT = { timeout: 8_000, interval: 50 };

const shop = {
	apiVersion: "networking.k8s.io/v1",
	kind: "Ingress",
	metadata: { name: "shop", namespace: "default" },
	spec: { defaultBackend: { service: { name: "web", port: { number: 80 } } } },
} as const;

both.describe("Ingress and IngressClass", () => {
	it("applies both, and tells informers about them", async () => {
		const cluster = new Cluster({ seed: 201 });
		await cluster.init();
		try {
			const seen: string[] = [];
			cluster.informer("ingresses", (type, o) => seen.push(`${type} ${o.metadata?.name}`), {
				namespace: "default",
			});
			cluster.informer("ingressclasses", (type, o) => seen.push(`${type} ${o.metadata?.name}`));
			await cluster.apply([
				{
					apiVersion: "networking.k8s.io/v1",
					kind: "IngressClass",
					metadata: { name: "example" },
					spec: { controller: "example.com/ingress-controller" },
				},
				shop,
			]);
			await cluster.apply([shop]);
			await cluster.api.networkingv1.deleteNamespacedIngress({
				name: "shop",
				namespace: "default",
			});
			await waitFor(() => {
				expect(seen).toContain("add example");
				expect(seen).toContain("add shop");
				expect(seen).toContain("delete shop");
			}, FAST_WAIT);
		} finally {
			await cluster.close();
		}
	});

	it("gives an Ingress without a class the default one, when it is created", async () => {
		const cluster = new Cluster({ seed: 202 });
		await cluster.init();
		try {
			const [before] = await cluster.apply([shop]);
			expect((before as V1Ingress).spec?.ingressClassName).toBeUndefined();
			await cluster.api.networkingv1.createIngressClass({
				body: {
					metadata: {
						name: "example",
						annotations: { "ingressclass.kubernetes.io/is-default-class": "true" },
					},
					spec: { controller: "example.com/ingress-controller" },
				},
			});
			const after = await cluster.api.networkingv1.createNamespacedIngress({
				namespace: "default",
				body: { metadata: { name: "later" }, spec: shop.spec },
			});
			expect(after.spec?.ingressClassName).toBe("example");
		} finally {
			await cluster.close();
		}
	});

	it("is garbage collected with its owner, and deleted with its namespace", async () => {
		const cluster = new Cluster({ seed: 203 });
		await cluster.init();
		const { corev1, networkingv1 } = cluster.api;
		const gone = async (name: string, namespace: string) =>
			await waitFor(async () => {
				const error = await networkingv1
					.readNamespacedIngress({ name, namespace })
					.catch((e: unknown) => e);
				expect(isNotFoundError(error)).toBe(true);
			}, FAST_WAIT);
		try {
			const owner = await corev1.createNamespacedConfigMap({
				namespace: "default",
				body: { metadata: { name: "owner" } },
			});
			await networkingv1.createNamespacedIngress({
				namespace: "default",
				body: {
					metadata: {
						name: "owned",
						ownerReferences: [
							{
								apiVersion: "v1",
								kind: "ConfigMap",
								name: "owner",
								uid: owner.metadata?.uid ?? "",
							},
						],
					},
					spec: shop.spec,
				},
			});
			await corev1.deleteNamespacedConfigMap({ name: "owner", namespace: "default" });
			await gone("owned", "default");

			await corev1.createNamespace({ body: { metadata: { name: "other" } } });
			await networkingv1.createNamespacedIngress({
				namespace: "other",
				body: { metadata: { name: "shop" }, spec: shop.spec },
			});
			await corev1.deleteNamespace({ name: "other" });
			await gone("shop", "other");
		} finally {
			await cluster.close();
		}
	});
});
