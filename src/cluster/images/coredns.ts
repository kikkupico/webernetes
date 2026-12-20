import * as k8s from "../../client/index.js";
import type { DnsRequest, DnsResponse } from "../cni/index.js";
import type { ProcessContext } from "../cri/index.js";
import { BaseImage } from "./base.js";

const SERVICE_TTL_SECONDS = 30;
const SERVICE_NAME_LABEL = "kubernetes.io/service-name";

export class CoreDNS extends BaseImage {
	static readonly imageName = "webernetes/coredns";
	static readonly imageVersion = "1.0";

	readonly defaultCommand = ["coredns"];
	private serviceInformer: k8s.Informer<k8s.V1Service> | undefined;
	private sliceInformer: k8s.Informer<k8s.V1EndpointSlice> | undefined;
	private readonly services = new Map<string, k8s.V1Service>();
	private readonly slices = new Map<string, k8s.V1EndpointSlice>();

	override async exec(ctx: ProcessContext, argv: readonly string[]): Promise<number> {
		if (argv[0] !== "coredns") {
			return await super.exec(ctx, argv);
		}
		await this.startInformer(ctx);
		ctx.listenDns(53, async (request) => this.resolve(request));
		try {
			return await ctx.waitUntilKilled();
		} finally {
			await this.close();
		}
	}

	private async close(): Promise<void> {
		await this.serviceInformer?.stop();
		await this.sliceInformer?.stop();
	}

	private async startInformer(ctx: ProcessContext): Promise<void> {
		this.serviceInformer = k8s.makeInformer(
			ctx.kubeConfig,
			"/api/v1/services",
			async () => await ctx.api.corev1.listServiceForAllNamespaces(),
		);
		this.serviceInformer.on("add", (service) => this.upsertService(service));
		this.serviceInformer.on("update", (service) => this.upsertService(service));
		this.serviceInformer.on("delete", (service) => this.deleteService(service));

		this.sliceInformer = k8s.makeInformer(
			ctx.kubeConfig,
			"/apis/discovery.k8s.io/v1/endpointslices",
			async () => await ctx.api.discoveryv1.listEndpointSliceForAllNamespaces(),
		);
		this.sliceInformer.on("add", (slice) => this.slices.set(sliceKey(slice), slice));
		this.sliceInformer.on("update", (slice) => this.slices.set(sliceKey(slice), slice));
		this.sliceInformer.on("delete", (slice) => this.slices.delete(sliceKey(slice)));

		await this.serviceInformer.start();
		await this.sliceInformer.start();
	}

	private upsertService(service: k8s.V1Service): void {
		this.services.set(serviceKey(service), service);
	}

	private deleteService(service: k8s.V1Service): void {
		this.services.delete(serviceKey(service));
	}

	private resolve(request: DnsRequest): DnsResponse {
		if (request.type !== "A") {
			return { rcode: "NXDOMAIN", answers: [] };
		}
		const parsed = parseServiceDnsName(request.name);
		if (!parsed) {
			return { rcode: "NXDOMAIN", answers: [] };
		}
		const service = this.services.get(namespacedNameKey(parsed.namespace, parsed.serviceName));
		const clusterIp = service?.spec?.clusterIP;
		if (!clusterIp) {
			return { rcode: "NXDOMAIN", answers: [] };
		}
		if (clusterIp === "None") {
			return this.resolveHeadless(
				request.name,
				parsed.namespace,
				parsed.serviceName,
				parsed.podHostname,
			);
		}
		if (parsed.podHostname !== undefined) {
			return { rcode: "NXDOMAIN", answers: [] };
		}
		return {
			rcode: "NOERROR",
			answers: [
				{
					type: "A",
					name: request.name,
					address: clusterIp,
					ttl: SERVICE_TTL_SECONDS,
				},
			],
		};
	}

	private resolveHeadless(
		queryName: string,
		namespace: string,
		serviceName: string,
		podHostname?: string,
	): DnsResponse {
		const addresses: string[] = [];
		for (const slice of this.slices.values()) {
			if ((slice.metadata?.namespace ?? "default") !== namespace) {
				continue;
			}
			if (slice.metadata?.labels?.[SERVICE_NAME_LABEL] !== serviceName) {
				continue;
			}
			for (const ep of slice.endpoints ?? []) {
				if (ep.conditions?.ready === false) {
					continue;
				}
				if (podHostname !== undefined) {
					const epHost = ep.hostname ?? ep.targetRef?.name;
					if (epHost !== podHostname) {
						continue;
					}
				}
				for (const addr of ep.addresses) {
					if (!addresses.includes(addr)) {
						addresses.push(addr);
					}
				}
			}
		}
		if (addresses.length === 0) {
			return { rcode: "NXDOMAIN", answers: [] };
		}
		return {
			rcode: "NOERROR",
			answers: addresses.map((address) => ({
				type: "A" as const,
				name: queryName,
				address,
				ttl: SERVICE_TTL_SECONDS,
			})),
		};
	}
}

function parseServiceDnsName(
	value: string,
): { namespace: string; serviceName: string; podHostname?: string } | undefined {
	const name = value.endsWith(".") ? value.slice(0, -1) : value;
	const parts = name.split(".");
	if (parts.length === 5 && parts[2] === "svc" && parts[3] === "cluster" && parts[4] === "local") {
		return {
			serviceName: parts[0] ?? "",
			namespace: parts[1] ?? "",
		};
	}
	if (parts.length === 6 && parts[3] === "svc" && parts[4] === "cluster" && parts[5] === "local") {
		return {
			podHostname: parts[0] ?? "",
			serviceName: parts[1] ?? "",
			namespace: parts[2] ?? "",
		};
	}
	return undefined;
}

function serviceKey(service: k8s.V1Service): string {
	return namespacedNameKey(service.metadata?.namespace ?? "default", service.metadata?.name ?? "");
}

function sliceKey(slice: k8s.V1EndpointSlice): string {
	return namespacedNameKey(slice.metadata?.namespace ?? "default", slice.metadata?.name ?? "");
}

function namespacedNameKey(namespace: string, name: string): string {
	return `${namespace}/${name}`;
}
