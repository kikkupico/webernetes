import { Cluster } from "./cluster.js";
import type { ClusterNetwork } from "./cni/index.js";
import {
	InProcessRuntimeService,
	VirtualFileSystem,
	type DnsConfig,
	type ImageManagerService,
	type RuntimeDiagnostics,
	type RuntimeService,
} from "./cri/index.js";
import { EventRecorderImpl } from "./events.js";
import { Kubelet, newMainKubelet, NoopPodStartupSLIObserver } from "./kubelet/index.js";
import type { Runtime as KubeletRuntime } from "./kubelet/container/index.js";
import type { NodeCapacity } from "./kubelet/nodestatus/index.js";
import type { KubeletConfiguration } from "./kubelet/apis/config/index.js";
import * as context from "../go/context.js";
import type { V1Node } from "../client/index.js";

export interface ServerOptions {
	name: string;
	podCIDR: string;
	ipAddresses: string[];
	kubeletConfiguration: KubeletConfiguration;
	dnsConfig: DnsConfig;
	/** The node's disk. Pass the old server's when a node restarts, so what was on it is still there. */
	hostFs?: VirtualFileSystem;
	/** What the machine has. Resources left out get the simulator's default. */
	capacity?: NodeCapacity;
}

/** A small machine, with Kubernetes' own default of 110 pods. */
const DEFAULT_NODE_CAPACITY: NodeCapacity = {
	cpu: "4",
	memory: "8Gi",
	"ephemeral-storage": "40Gi",
	pods: "110",
};

export class Server {
	name: string;
	podCIDR: string;
	ipAddresses: string[];
	dnsConfig: DnsConfig;
	capacity: NodeCapacity;
	cluster: Cluster;
	node: V1Node;
	kubelet: Kubelet;
	hostFs: VirtualFileSystem;
	runtime: InProcessRuntimeService;
	runtimeService: RuntimeService;
	imageService: ImageManagerService;
	containerRuntime!: KubeletRuntime;
	runtimeDiagnostics: RuntimeDiagnostics;
	network: ClusterNetwork;
	private ctx: context.Context | undefined;
	private cancelContext: context.CancelFunc | undefined;
	private closePromise: Promise<void> | undefined;

	public constructor(cluster: Cluster, options: ServerOptions) {
		this.name = options.name;
		this.podCIDR = options.podCIDR;
		this.ipAddresses = [...options.ipAddresses];
		this.dnsConfig = {
			servers: [...options.dnsConfig.servers],
			searches: [...options.dnsConfig.searches],
			options: [...options.dnsConfig.options],
		};
		this.capacity = { ...DEFAULT_NODE_CAPACITY, ...options.capacity };
		this.cluster = cluster;
		const now = cluster.clock.now();
		this.node = {
			metadata: {
				name: this.name,
				labels: {
					"kubernetes.io/hostname": this.name,
				},
			},
			spec: {
				podCIDR: this.podCIDR,
			},
			status: {
				capacity: { ...this.capacity },
				allocatable: { ...this.capacity },
				addresses: [
					...this.ipAddresses.map((address) => ({ type: "InternalIP", address })),
					{ type: "Hostname", address: this.name },
				],
				// TODO(samwho): Implement proper node readiness reporting.
				conditions: [
					{
						type: "Ready",
						status: "True",
						reason: "KubeletReady",
						message: "kubelet is posting ready status",
						lastHeartbeatTime: now,
						lastTransitionTime: now,
					},
				],
			},
		};
		this.hostFs = options.hostFs ?? new VirtualFileSystem();
		this.runtime = new InProcessRuntimeService({
			ctx: cluster.ctx,
			kubeConfig: cluster.kubeConfig,
			network: cluster.network,
			podCIDR: this.podCIDR,
			imageRegistry: cluster.imageRegistry,
			idPrefix: `${this.name}-`,
			hostFs: this.hostFs,
		});
		this.runtimeService = this.runtime;
		this.imageService = this.runtime;
		this.runtimeDiagnostics = this.runtime;
		this.network = cluster.network;
		this.kubelet = newMainKubelet(
			cluster.ctx,
			options.kubeletConfiguration,
			{
				kubeClient: cluster.api,
				recorder: new EventRecorderImpl({
					ctx: cluster.ctx,
					api: cluster.api.corev1,
					component: "kubelet",
					host: this.name,
				}),
				podStartupLatencyTracker: new NoopPodStartupSLIObserver(),
				remoteRuntimeService: this.runtimeService,
				remoteImageService: this.imageService,
				network: this.network,
				node: this.node,
				capacity: this.capacity,
				hostDNSConfig: this.dnsConfig,
				hostFs: this.hostFs,
				pvVolumes: cluster.pvVolumes,
				enforceVolumeAttachments: true,
			},
			this.name,
			this.name,
			this.ipAddresses,
		);
		this.kubelet.runtimeState.setNetworkState(undefined);
		this.containerRuntime = this.kubelet.containerRuntime;
	}

	async boot(ctx: context.Context) {
		[this.ctx, this.cancelContext] = context.withCancel(ctx);
		await this.kubelet.run();
		this.kubelet.startGarbageCollection(this.ctx);
	}

	close(): Promise<void> {
		if (!this.closePromise) {
			this.cancelContext?.();
			this.closePromise = (async () => {
				await this.kubelet.close();
				await this.runtime.close();
			})();
		}
		return this.closePromise;
	}
}
