import { EventEmitter } from "events";

import { Clock } from "../clock.js";
import * as context from "../go/context.js";
import { Etcd } from "./etcd.js";
import * as k8s from "../client/index.js";
import type { KubeList } from "../client/types.js";
import { Server } from "./server.js";
import * as http from "./cni/http.js";
import { ClusterNetwork } from "./cni/index.js";
import { ImageRegistry, type ExecResult, type ImageConstructor, type VfsDir } from "./cri/index.js";
import { CoreDNS } from "./images/coredns.js";
import { BusyBoxImage } from "./images/busybox.js";
import { HelloWorldImage } from "./images/hello-world.js";
import { HttpEchoImage } from "./images/http-echo.js";
import { AgnhostImage } from "./images/agnhost.js";
import { DeploymentController } from "./images/deployment-controller.js";
import { EndpointSliceController } from "./images/endpointslice-controller.js";
import { GarbageCollector } from "./images/garbage-collector.js";
import * as time from "../go/time.js";
import { isNodeReady } from "../util/node/node.js";
import { hasTaintKey, taintNodeNotReady } from "../util/taints/taints.js";
import { NodeLifecycleController } from "./images/node-lifecycle-controller.js";
import { PodGarbageCollector } from "./images/pod-garbage-collector.js";
import { TaintEvictionController } from "./images/taint-eviction-controller.js";
import { NamespaceController } from "./images/namespace-controller.js";
import { PauseImage, PauseImage39 } from "./images/pause.js";
import { KubeProxy } from "./images/proxy.js";
import { ReplicaSetController } from "./images/replicaset-controller.js";
import { Scheduler } from "./images/scheduler.js";
import { PVController } from "./images/pv-controller.js";
import { AttachDetachController } from "./images/attach-detach-controller.js";
import { DaemonSetController } from "./images/daemonset-controller.js";
import { DisruptionController } from "./images/disruption-controller.js";
import { JobController } from "./images/job-controller.js";
import { TTLAfterFinishedController } from "./images/ttl-after-finished-controller.js";
import { StatefulSetController } from "./images/statefulset-controller.js";
import { type NodePortRange, ServiceStore } from "./storage/index.js";
import { applyResources, type ClusterApplyResource, type ClusterApplyResult } from "./apply.js";
import type { KubeletConfiguration } from "./kubelet/apis/config/index.js";
import type { NodeCapacity } from "./kubelet/nodestatus/index.js";
import { buildPodFullName } from "./kubelet/container/index.js";
import { withClock } from "../clock-context.js";
import { MathRNG, type RNG, Xoshiro128StarStar } from "../rng.js";
import { withRng } from "../rng-context.js";
import { type LatencyProvider, withLatencyProvider } from "../latency.js";
import { withCluster } from "./context.js";
import type {
	NetworkHop,
	NetworkRequestEvent,
	NetworkResponseEvent,
	PreNetworkRequestEvent,
	PreNetworkResponseEvent,
} from "./cni/network.js";

const DEFAULT_NODE_PORT_RANGE: NodePortRange = {
	from: 30000,
	to: 32767,
};
const DEFAULT_NODE_COUNT = 3;
let nextClusterId = 1;

export type ClusterInformerEventType = "add" | "update" | "delete";

export interface ClusterInformerOptions {
	namespace?: string;
	labelSelector?: string;
	fieldSelector?: string;
	onError?: (error: unknown) => void;
}

export type ClusterInformerCallback<T> = (type: ClusterInformerEventType, object: T) => void;

export interface ClusterInformerResources {
	deployments: k8s.V1Deployment;
	pods: k8s.V1Pod;
	replicasets: k8s.V1ReplicaSet;
	daemonsets: k8s.V1DaemonSet;
	statefulsets: k8s.V1StatefulSet;
	controllerrevisions: k8s.V1ControllerRevision;
	services: k8s.V1Service;
	configmaps: k8s.V1ConfigMap;
	secrets: k8s.V1Secret;
	persistentvolumes: k8s.V1PersistentVolume;
	persistentvolumeclaims: k8s.V1PersistentVolumeClaim;
	storageclasses: k8s.V1StorageClass;
	volumeattachments: k8s.V1VolumeAttachment;
	namespaces: k8s.V1Namespace;
	nodes: k8s.V1Node;
	events: k8s.CoreV1Event;
	endpointslices: k8s.V1EndpointSlice;
	ingresses: k8s.V1Ingress;
	ingressclasses: k8s.V1IngressClass;
	jobs: k8s.V1Job;
	poddisruptionbudgets: k8s.V1PodDisruptionBudget;
	leases: k8s.V1Lease;
}

export type ClusterInformerResource = keyof ClusterInformerResources;

export interface ClusterOptions {
	/**
	 * Seed for deterministic simulation randomness. When omitted, the cluster
	 * uses Math.random().
	 */
	seed?: number;
	/**
	 * CIDR used by the service store when allocating Service clusterIP values.
	 * Defaults to the simulator's Kubernetes service CIDR.
	 */
	serviceCIDR?: string;
	/**
	 * Inclusive port range used by the service store when allocating or validating
	 * NodePort Service ports. Defaults to Kubernetes' standard 30000-32767 range.
	 */
	nodePortRange?: NodePortRange;
	/**
	 * Latency hooks stored on the cluster context and consulted by simulated
	 * network requests, responses, and container termination.
	 */
	latencyProvider?: LatencyProvider;
	/**
	 * Number of initial Server/Node instances to create when the cluster is
	 * constructed. Defaults to 3.
	 */
	nodes?: number;
	/**
	 * Settings applied to each simulated kubelet. Unspecified settings retain
	 * the simulator defaults.
	 */
	kubeletConfiguration?: Partial<KubeletConfiguration>;
	/**
	 * What each node's machine has, by resource name. Defaults to 4 CPUs, 8Gi of
	 * memory, 40Gi of ephemeral storage and 110 pods; a resource given here
	 * replaces or adds to those.
	 */
	nodeCapacity?: NodeCapacity;
	/**
	 * How long the attach-detach controller waits for a node that is not Ready to
	 * unmount a volume before it detaches the volume anyway. Defaults to
	 * Kubernetes' 6 minutes.
	 */
	maxWaitForVolumeUnmountMs?: number;
	/**
	 * How long a pod stays on a node that is not ready or cannot be reached before it
	 * is evicted, unless its own tolerations say otherwise. Whole seconds. Defaults to
	 * Kubernetes' 5 minutes.
	 */
	defaultTolerationSeconds?: number;
	/**
	 * When the controllers that look after nodes notice things. Unspecified settings
	 * retain Kubernetes' defaults. The kubelets' own timing, such as how often they
	 * renew their Leases, is in kubeletConfiguration.
	 */
	nodeControllerConfiguration?: Partial<NodeControllerConfiguration>;
}

/** The kube-controller-manager settings that are about nodes and the pods on them. */
export interface NodeControllerConfiguration {
	/** How often the node lifecycle controller looks at every node (--node-monitor-period, 5s). */
	nodeMonitorPeriodMs: number;
	/** How long a node may be silent before it is marked Unknown (--node-monitor-grace-period, 50s). */
	nodeMonitorGracePeriodMs: number;
	/** The same for a node that has not reported yet (--node-startup-grace-period, 60s). */
	nodeStartupGracePeriodMs: number;
	/** How many failed nodes a second have their pods evicted (--node-eviction-rate, 0.1). */
	nodeEvictionRate: number;
	/** How often the pod garbage collector runs (20s). */
	podGCPeriodMs: number;
	/** How long a node must be missing before the pods bound to it are deleted (40s). */
	podGCQuarantineMs: number;
}

const DEFAULT_NODE_CONTROLLER_CONFIGURATION: NodeControllerConfiguration = {
	nodeMonitorPeriodMs: 5 * 1000,
	nodeMonitorGracePeriodMs: 50 * 1000,
	nodeStartupGracePeriodMs: 60 * 1000,
	nodeEvictionRate: 0.1,
	podGCPeriodMs: 20 * 1000,
	podGCQuarantineMs: 40 * 1000,
};

export type {
	NetworkHop,
	NetworkRequestEvent,
	NetworkResponseEvent,
	PreNetworkRequestEvent,
	PreNetworkResponseEvent,
};

type EventEmitterListener = Parameters<EventEmitter["on"]>[1];
type ClusterLifecycleEvent = "pause" | "resume";

export class KubeClient implements k8s.KubeClient {
	readonly appsv1: k8s.KubeClient["appsv1"];
	readonly batchv1: k8s.KubeClient["batchv1"];
	readonly policyv1: k8s.KubeClient["policyv1"];
	readonly coordinationv1: k8s.KubeClient["coordinationv1"];
	readonly corev1: k8s.KubeClient["corev1"];
	readonly discoveryv1: k8s.KubeClient["discoveryv1"];
	readonly networkingv1: k8s.KubeClient["networkingv1"];
	readonly storagev1: k8s.KubeClient["storagev1"];
	constructor(readonly kubeConfig: k8s.KubeConfig) {
		this.appsv1 = this.kubeConfig.makeApiClient(k8s.AppsV1Api);
		this.batchv1 = this.kubeConfig.makeApiClient(k8s.BatchV1Api);
		this.policyv1 = this.kubeConfig.makeApiClient(k8s.PolicyV1Api);
		this.coordinationv1 = this.kubeConfig.makeApiClient(k8s.CoordinationV1Api);
		this.corev1 = this.kubeConfig.makeApiClient(k8s.CoreV1Api);
		this.discoveryv1 = this.kubeConfig.makeApiClient(k8s.DiscoveryV1Api);
		this.networkingv1 = this.kubeConfig.makeApiClient(k8s.NetworkingV1Api);
		this.storagev1 = this.kubeConfig.makeApiClient(k8s.StorageV1Api);
	}
}

export class Cluster extends EventEmitter {
	readonly id: string;
	readonly clock: Clock;
	readonly rng: RNG;
	readonly etcd: Etcd;
	readonly kubeConfig: k8s.KubeConfig;
	readonly api: KubeClient;
	readonly servers: Server[];
	readonly pvVolumes = new Map<string, VfsDir>();
	readonly network: ClusterNetwork;
	readonly imageRegistry: ImageRegistry;
	readonly serviceCIDR: string | undefined;
	readonly nodePortRange: NodePortRange;
	readonly maxWaitForVolumeUnmountMs: number;
	readonly defaultTolerationSeconds: number;
	readonly nodeControllerConfiguration: NodeControllerConfiguration;
	readonly dnsServiceIp = "10.96.0.10";
	readonly ctx: context.Context;
	private readonly cancelContext: context.CancelFunc;
	private closePromise: Promise<void> | undefined;

	public constructor(options: ClusterOptions = {}) {
		super();
		this.id = `w8s-cluster-${nextClusterId++}`;
		this.clock = new Clock();
		this.rng = options.seed === undefined ? new MathRNG() : new Xoshiro128StarStar(options.seed);
		const [ctx, cancelContext] = context.withCancel(context.background());
		this.ctx = withCluster(
			withLatencyProvider(withRng(withClock(ctx, this.clock), this.rng), options.latencyProvider),
			this,
		);
		this.cancelContext = cancelContext;
		this.etcd = new Etcd(this.ctx);
		this.serviceCIDR = options.serviceCIDR;
		this.nodePortRange = options.nodePortRange ?? DEFAULT_NODE_PORT_RANGE;
		this.defaultTolerationSeconds = options.defaultTolerationSeconds ?? 300;
		this.nodeControllerConfiguration = {
			...DEFAULT_NODE_CONTROLLER_CONFIGURATION,
			...options.nodeControllerConfiguration,
		};
		this.maxWaitForVolumeUnmountMs = options.maxWaitForVolumeUnmountMs ?? 6 * 60 * 1000;
		this.kubeConfig = new k8s.KubeConfig({
			ctx: this.ctx,
			etcd: this.etcd,
			serviceCIDR: this.serviceCIDR,
			nodePortRange: this.nodePortRange,
			exec: (namespace, podName, containerName, argv) =>
				this.exec(namespace, podName, containerName, argv),
		});
		this.api = new KubeClient(this.kubeConfig);
		this.network = new ClusterNetwork({ clusterDNS: [this.dnsServiceIp] });
		this.network.on("request", (event) => this.emit("request", event));
		this.network.on("response", (event) => this.emit("response", event));

		this.imageRegistry = new ImageRegistry();
		this.imageRegistry.register(PauseImage);
		this.imageRegistry.register(PauseImage39);
		this.imageRegistry.register(BusyBoxImage);
		this.imageRegistry.register(HelloWorldImage);
		this.imageRegistry.register(HttpEchoImage);
		this.imageRegistry.register(AgnhostImage);

		const kubeletConfiguration: KubeletConfiguration = {
			syncFrequencyMs: 60 * 1000,
			clusterDNS: [this.dnsServiceIp],
			registryPullQPS: 5,
			registryBurst: 10,
			serializeImagePulls: true,
			maxParallelImagePulls: undefined,
			minimumGCAgeMs: 0,
			maxPerPodContainerCount: 1,
			maxContainerCount: -1,
			nodeStatusMaxImages: 50,
			nodeStatusUpdateFrequencyMs:
				options.kubeletConfiguration?.nodeStatusUpdateFrequencyMs ?? 10 * 1000,
			nodeStatusReportFrequencyMs:
				options.kubeletConfiguration?.nodeStatusReportFrequencyMs ?? 5 * 60 * 1000,
			nodeLeaseDurationSeconds: options.kubeletConfiguration?.nodeLeaseDurationSeconds ?? 40,
			clusterDomain: "cluster.local",
			crashLoopBackOff: options.kubeletConfiguration?.crashLoopBackOff ?? {},
			syncOnAnnotationOnlyChanges:
				options.kubeletConfiguration?.syncOnAnnotationOnlyChanges ?? true,
			manuallyTriggerReadinessProbeOnPodReconcile:
				options.kubeletConfiguration?.manuallyTriggerReadinessProbeOnPodReconcile ?? true,
			probeInitialDelayOnKubeletRestartMs:
				options.kubeletConfiguration?.probeInitialDelayOnKubeletRestartMs,
		};
		const serverDNSConfig = {
			servers: [this.dnsServiceIp],
			searches: [],
			options: [],
		};
		const nodes = options.nodes ?? DEFAULT_NODE_COUNT;
		if (!Number.isInteger(nodes) || nodes < 1) {
			throw new RangeError("Cluster nodes must be a positive integer");
		}

		this.servers = Array.from({ length: nodes }, (_, index) => {
			const nodeNumber = index + 1;
			return new Server(this, {
				name: `node-${nodeNumber}`,
				podCIDR: `10.${Math.floor(index / 256)}.${index % 256}.0/24`,
				ipAddresses: [`192.168.${Math.floor(index / 254) + 1}.${(index % 254) + 1}`],
				kubeletConfiguration,
				dnsConfig: serverDNSConfig,
				capacity: options.nodeCapacity,
			});
		});

		this.imageRegistry.register(Scheduler);
		this.imageRegistry.register(KubeProxy);
		this.imageRegistry.register(DeploymentController);
		this.imageRegistry.register(EndpointSliceController);
		this.imageRegistry.register(GarbageCollector);
		this.imageRegistry.register(NamespaceController);
		this.imageRegistry.register(ReplicaSetController);
		this.imageRegistry.register(PVController);
		this.imageRegistry.register(AttachDetachController);
		this.imageRegistry.register(DaemonSetController);
		this.imageRegistry.register(DisruptionController);
		this.imageRegistry.register(JobController);
		this.imageRegistry.register(TTLAfterFinishedController);
		this.imageRegistry.register(StatefulSetController);
		this.imageRegistry.register(NodeLifecycleController);
		this.imageRegistry.register(TaintEvictionController);
		this.imageRegistry.register(PodGarbageCollector);
		this.imageRegistry.register(CoreDNS);
	}

	public async init() {
		// This sets up some key spaces in this.etcd for allocating IP ranges and
		// node port ranges for services. It's quite hacky and inelegant and I would
		// like to find a better way in future.
		await ServiceStore.initialize(this.ctx, this.etcd, {
			serviceCIDR: this.serviceCIDR,
			nodePortRange: this.nodePortRange,
		});

		// The default namespace should exist by default (ha).
		await this.api.corev1.createNamespace({
			body: { metadata: { name: "default" } },
		});

		// Create a kube-system namespace for control plane pods.
		await this.api.corev1.createNamespace({
			body: { metadata: { name: "kube-system" } },
		});

		// The namespace that kubelets renew their nodes' Leases in.
		await this.api.corev1.createNamespace({
			body: { metadata: { name: "kube-node-lease" } },
		});

		// Create Nodes for the initial servers.
		for (const server of this.servers) {
			await server.register(this.ctx);
		}

		for (const server of this.servers) {
			await server.boot(this.ctx);
		}

		await this.createControlPlanePod("kube-scheduler", "webernetes/kube-scheduler:latest");
		await this.createControlPlanePod(
			"namespace-controller",
			"webernetes/namespace-controller:latest",
		);
		await this.createControlPlanePod(
			"deployment-controller",
			"webernetes/deployment-controller:latest",
		);
		await this.createControlPlanePod(
			"replicaset-controller",
			"webernetes/replicaset-controller:latest",
		);
		await this.createControlPlanePod("garbage-collector", "webernetes/garbage-collector:latest");
		await this.createControlPlanePod(
			"endpointslice-controller",
			"webernetes/endpointslice-controller:latest",
		);
		await this.createControlPlanePod("pv-controller", "webernetes/pv-controller:latest");
		await this.createControlPlanePod(
			"attach-detach-controller",
			"webernetes/attach-detach-controller:latest",
		);
		await this.createControlPlanePod(
			"daemonset-controller",
			"webernetes/daemonset-controller:latest",
		);
		await this.createControlPlanePod(
			"disruption-controller",
			"webernetes/disruption-controller:latest",
		);
		await this.createControlPlanePod("job-controller", "webernetes/job-controller:latest");
		await this.createControlPlanePod(
			"ttl-after-finished-controller",
			"webernetes/ttl-after-finished-controller:latest",
		);
		await this.createControlPlanePod(
			"statefulset-controller",
			"webernetes/statefulset-controller:latest",
		);
		await this.createControlPlanePod(
			"node-lifecycle-controller",
			"webernetes/node-lifecycle-controller:latest",
		);
		await this.createControlPlanePod(
			"taint-eviction-controller",
			"webernetes/taint-eviction-controller:latest",
		);
		await this.createControlPlanePod(
			"pod-garbage-collector",
			"webernetes/pod-garbage-collector:latest",
		);
		await this.createControlPlanePod("kube-proxy", "webernetes/kube-proxy:latest");
		// kube-dns requires a ClusterIP to be set so we have an IP we can use in
		// each pod's DNS config.
		await this.api.corev1.createNamespacedService({
			namespace: "kube-system",
			body: {
				metadata: {
					name: "kube-dns",
					namespace: "kube-system",
					labels: {
						"k8s-app": "kube-dns",
					},
				},
				spec: {
					type: "ClusterIP",
					clusterIP: this.dnsServiceIp,
					selector: {
						"k8s-app": "kube-dns",
					},
					ports: [{ name: "dns", port: 53, targetPort: 53, protocol: "UDP" }],
				},
			},
		});
		await this.createControlPlanePod(
			"coredns",
			"webernetes/coredns:latest",
			{
				"k8s-app": "kube-dns",
			},
			[{ containerPort: 53 }],
		);
		await this.waitForNodes();
	}

	/** Until every server's Node is ready and has been cleared for pods. */
	private async waitForNodes(): Promise<void> {
		while (!this.ctx.err()) {
			const { items } = await this.api.corev1.listNode();
			if (items.every((node) => isNodeReady(node) && !hasTaintKey(node, taintNodeNotReady))) {
				return;
			}
			await time.after(this.ctx, 10).receive();
		}
	}

	public async fetch(target: http.FetchInput, init: http.FetchInit = {}): Promise<http.Response> {
		return await this.network.fetch(this.ctx, this.servers[0].node, target, init);
	}

	public pause(): void {
		this.clock.pause();
		this.emit("pause");
	}

	public resume(): void {
		this.clock.resume();
		this.emit("resume");
	}

	public isPaused(): boolean {
		return this.clock.isPaused();
	}

	public override addListener(
		event: "request",
		handler: (event: NetworkRequestEvent) => void,
	): this;
	public override addListener(
		event: "response",
		handler: (event: NetworkResponseEvent) => void,
	): this;
	public override addListener(event: ClusterLifecycleEvent, handler: () => void): this;
	public override addListener(eventName: string | symbol, listener: EventEmitterListener): this;
	public override addListener(eventName: string | symbol, listener: EventEmitterListener): this {
		return super.addListener(eventName, listener);
	}

	public override on(event: "request", handler: (event: NetworkRequestEvent) => void): this;
	public override on(event: "response", handler: (event: NetworkResponseEvent) => void): this;
	public override on(event: ClusterLifecycleEvent, handler: () => void): this;
	public override on(eventName: string | symbol, listener: EventEmitterListener): this;
	public override on(eventName: string | symbol, listener: EventEmitterListener): this {
		return super.on(eventName, listener);
	}

	public override once(event: "request", handler: (event: NetworkRequestEvent) => void): this;
	public override once(event: "response", handler: (event: NetworkResponseEvent) => void): this;
	public override once(event: ClusterLifecycleEvent, handler: () => void): this;
	public override once(eventName: string | symbol, listener: EventEmitterListener): this;
	public override once(eventName: string | symbol, listener: EventEmitterListener): this {
		return super.once(eventName, listener);
	}

	public override off(event: "request", handler: (event: NetworkRequestEvent) => void): this;
	public override off(event: "response", handler: (event: NetworkResponseEvent) => void): this;
	public override off(event: ClusterLifecycleEvent, handler: () => void): this;
	public override off(eventName: string | symbol, listener: EventEmitterListener): this;
	public override off(eventName: string | symbol, listener: EventEmitterListener): this {
		return super.off(eventName, listener);
	}

	public override removeListener(
		event: "request",
		handler: (event: NetworkRequestEvent) => void,
	): this;
	public override removeListener(
		event: "response",
		handler: (event: NetworkResponseEvent) => void,
	): this;
	public override removeListener(event: ClusterLifecycleEvent, handler: () => void): this;
	public override removeListener(eventName: string | symbol, listener: EventEmitterListener): this;
	public override removeListener(eventName: string | symbol, listener: EventEmitterListener): this {
		return super.removeListener(eventName, listener);
	}

	public registerImage(image: ImageConstructor): void {
		this.imageRegistry.register(image);
	}

	/**
	 * Creates an informer for a resource collection by listing current objects and
	 * then watching future changes.
	 *
	 * Existing objects are delivered as `"add"` events, then later updates and
	 * deletes are delivered as `"update"` and `"delete"`. This is the convenient
	 * API for UI state and local caches because callers do not need to combine an
	 * initial list with a lower-level watch stream themselves.
	 *
	 * @example
	 * const informer = cluster.informer("nodes", (type, node) => {
	 *   console.log(type, node.metadata?.name);
	 * });
	 *
	 * await informer.stop();
	 */
	public informer<TResource extends ClusterInformerResource>(
		resource: TResource,
		callback: ClusterInformerCallback<ClusterInformerResources[TResource]>,
		options: ClusterInformerOptions = {},
	): k8s.Informer<ClusterInformerResources[TResource]> {
		const informer = k8s.makeInformer<ClusterInformerResources[TResource]>(
			this.kubeConfig,
			clusterResourcePath(resource, options.namespace),
			() => clusterListResource(this, resource, options),
			options.labelSelector,
			options.fieldSelector,
		);
		const typedCallback = callback as ClusterInformerCallback<ClusterInformerResources[TResource]>;
		informer.on("add", (object) => typedCallback("add", object));
		informer.on("update", (object) => typedCallback("update", object));
		informer.on("delete", (object) => typedCallback("delete", object));
		informer.on("error", (error) => options.onError?.(error));
		void informer.start().catch((error: unknown) => {
			options.onError?.(error);
		});
		return informer;
	}

	public async exec(
		namespace: string,
		podName: string,
		containerName: string | undefined,
		argv: string[],
	): Promise<ExecResult> {
		const pod = await this.api.corev1.readNamespacedPod({ namespace, name: podName });
		const nodeName = pod.spec?.nodeName;
		if (!nodeName) {
			throw new Error(`pod ${namespace}/${podName} is not scheduled`);
		}
		const server = this.servers.find((candidate) => candidate.name === nodeName);
		if (!server) {
			throw new Error(`node ${nodeName} not found`);
		}

		const podFullName = buildPodFullName(podName, namespace);
		const resolvedContainerName =
			containerName ??
			((pod.spec?.containers?.length ?? 0) === 1 ? pod.spec?.containers?.[0]?.name : undefined);
		if (!resolvedContainerName) {
			throw new Error(`container name is required for pod ${namespace}/${podName}`);
		}

		const [container, findErr] = await server.kubelet.findContainer(
			this.ctx,
			podFullName,
			pod.metadata?.uid ?? "",
			resolvedContainerName,
		);
		if (findErr) {
			throw findErr;
		}
		if (!container) {
			throw new Error(`container not found (${JSON.stringify(resolvedContainerName)})`);
		}
		if (!server.kubelet.runtimeService) {
			throw new Error("remote runtime service is not configured");
		}
		const [response, err] = await server.kubelet.runtimeService.execSync(
			this.ctx,
			container.id.id,
			argv,
		);
		if (err) {
			throw err;
		}
		if (!response) {
			throw new Error("execSync returned no response");
		}
		return response;
	}

	// Mimics kubectl's client-side apply for object literals. This intentionally
	// leaves out less common flags such as --overwrite, --field-manager,
	// --server-side, and alpha --prune support until tests or callers need them.
	public async apply<const T extends readonly ClusterApplyResource[]>(
		resources: T,
	): Promise<ClusterApplyResult<T>> {
		return await applyResources(this, resources);
	}

	public close(): Promise<void> {
		if (!this.closePromise) {
			this.cancelContext();
			this.closePromise = (async () => {
				await Promise.all(this.servers.map((server) => server.close()));
				this.etcd.close();
				this.clock.clear();
			})();
		}
		return this.closePromise;
	}

	private async createControlPlanePod(
		name: string,
		image: string,
		labels: Record<string, string> = {},
		ports: k8s.V1ContainerPort[] = [],
	): Promise<void> {
		await this.api.corev1.createNamespacedPod({
			namespace: "kube-system",
			body: {
				metadata: {
					name,
					namespace: "kube-system",
					labels: {
						component: name,
						tier: "control-plane",
						...labels,
					},
				},
				spec: {
					// For now, all control plane pods are scheduled to the first server.
					// This is a fairly arbitrary choice.
					nodeName: this.servers[0].name,
					containers: [{ name, image, ports }],
					// As a static pod has: it stays whatever happens to its node.
					tolerations: [{ operator: "Exists", effect: "NoExecute" }],
				},
			},
		});
	}
}

// TODO(samwho): this is gross, find a better way
function clusterResourcePath(resource: ClusterInformerResource, namespace?: string): string {
	const encodedNamespace = namespace ? encodeURIComponent(namespace) : undefined;
	if (resource === "endpointslices") {
		return encodedNamespace
			? `/apis/discovery.k8s.io/v1/namespaces/${encodedNamespace}/endpointslices`
			: "/apis/discovery.k8s.io/v1/endpointslices";
	}
	if (resource === "ingresses") {
		return encodedNamespace
			? `/apis/networking.k8s.io/v1/namespaces/${encodedNamespace}/ingresses`
			: "/apis/networking.k8s.io/v1/ingresses";
	}
	if (resource === "jobs") {
		return encodedNamespace
			? `/apis/batch/v1/namespaces/${encodedNamespace}/jobs`
			: "/apis/batch/v1/jobs";
	}
	if (resource === "poddisruptionbudgets") {
		return encodedNamespace
			? `/apis/policy/v1/namespaces/${encodedNamespace}/poddisruptionbudgets`
			: "/apis/policy/v1/poddisruptionbudgets";
	}
	if (resource === "leases") {
		return encodedNamespace
			? `/apis/coordination.k8s.io/v1/namespaces/${encodedNamespace}/leases`
			: "/apis/coordination.k8s.io/v1/leases";
	}
	if (resource === "ingressclasses") {
		return "/apis/networking.k8s.io/v1/ingressclasses";
	}
	if (resource === "storageclasses" || resource === "volumeattachments") {
		return `/apis/storage.k8s.io/v1/${resource}`;
	}
	if (
		resource === "deployments" ||
		resource === "replicasets" ||
		resource === "daemonsets" ||
		resource === "statefulsets" ||
		resource === "controllerrevisions"
	) {
		return encodedNamespace
			? `/apis/apps/v1/namespaces/${encodedNamespace}/${resource}`
			: `/apis/apps/v1/${resource}`;
	}
	if (
		encodedNamespace &&
		(resource === "pods" ||
			resource === "services" ||
			resource === "events" ||
			resource === "configmaps" ||
			resource === "secrets" ||
			resource === "persistentvolumeclaims")
	) {
		return `/api/v1/namespaces/${encodedNamespace}/${resource}`;
	}
	return `/api/v1/${resource}`;
}

// TODO(samwho): this is gross, find a better way
async function clusterListResource<TResource extends ClusterInformerResource>(
	cluster: Cluster,
	resource: TResource,
	options: ClusterInformerOptions,
): Promise<KubeList<ClusterInformerResources[TResource]>> {
	const listOptions = {
		labelSelector: options.labelSelector,
		fieldSelector: options.fieldSelector,
	};
	let list: KubeList<k8s.KubernetesObject>;
	switch (resource) {
		case "deployments":
			list = options.namespace
				? await cluster.api.appsv1.listNamespacedDeployment({
						namespace: options.namespace,
						...listOptions,
					})
				: await cluster.api.appsv1.listDeploymentForAllNamespaces(listOptions);
			break;
		case "pods":
			list = options.namespace
				? await cluster.api.corev1.listNamespacedPod({
						namespace: options.namespace,
						...listOptions,
					})
				: await cluster.api.corev1.listPodForAllNamespaces(listOptions);
			break;
		case "services":
			list = options.namespace
				? await cluster.api.corev1.listNamespacedService({
						namespace: options.namespace,
						...listOptions,
					})
				: await cluster.api.corev1.listServiceForAllNamespaces(listOptions);
			break;
		case "namespaces":
			list = await cluster.api.corev1.listNamespace(listOptions);
			break;
		case "nodes":
			list = await cluster.api.corev1.listNode(listOptions);
			break;
		case "events":
			list = options.namespace
				? await cluster.api.corev1.listNamespacedEvent({
						namespace: options.namespace,
						...listOptions,
					})
				: await cluster.api.corev1.listEventForAllNamespaces(listOptions);
			break;
		case "endpointslices":
			list = options.namespace
				? await cluster.api.discoveryv1.listNamespacedEndpointSlice({
						namespace: options.namespace,
						...listOptions,
					})
				: await cluster.api.discoveryv1.listEndpointSliceForAllNamespaces(listOptions);
			break;
		case "replicasets":
			list = options.namespace
				? await cluster.api.appsv1.listNamespacedReplicaSet({
						namespace: options.namespace,
						...listOptions,
					})
				: await cluster.api.appsv1.listReplicaSetForAllNamespaces(listOptions);
			break;
		case "daemonsets":
			list = options.namespace
				? await cluster.api.appsv1.listNamespacedDaemonSet({
						namespace: options.namespace,
						...listOptions,
					})
				: await cluster.api.appsv1.listDaemonSetForAllNamespaces(listOptions);
			break;
		case "statefulsets":
			list = options.namespace
				? await cluster.api.appsv1.listNamespacedStatefulSet({
						namespace: options.namespace,
						...listOptions,
					})
				: await cluster.api.appsv1.listStatefulSetForAllNamespaces(listOptions);
			break;
		case "controllerrevisions":
			list = options.namespace
				? await cluster.api.appsv1.listNamespacedControllerRevision({
						namespace: options.namespace,
						...listOptions,
					})
				: await cluster.api.appsv1.listControllerRevisionForAllNamespaces(listOptions);
			break;
		case "configmaps":
			list = options.namespace
				? await cluster.api.corev1.listNamespacedConfigMap({
						namespace: options.namespace,
						...listOptions,
					})
				: await cluster.api.corev1.listConfigMapForAllNamespaces(listOptions);
			break;
		case "secrets":
			list = options.namespace
				? await cluster.api.corev1.listNamespacedSecret({
						namespace: options.namespace,
						...listOptions,
					})
				: await cluster.api.corev1.listSecretForAllNamespaces(listOptions);
			break;
		case "persistentvolumes":
			list = await cluster.api.corev1.listPersistentVolume(listOptions);
			break;
		case "persistentvolumeclaims":
			list = options.namespace
				? await cluster.api.corev1.listNamespacedPersistentVolumeClaim({
						namespace: options.namespace,
						...listOptions,
					})
				: await cluster.api.corev1.listPersistentVolumeClaimForAllNamespaces(listOptions);
			break;
		case "ingresses":
			list = options.namespace
				? await cluster.api.networkingv1.listNamespacedIngress({
						namespace: options.namespace,
						...listOptions,
					})
				: await cluster.api.networkingv1.listIngressForAllNamespaces(listOptions);
			break;
		case "jobs":
			list = options.namespace
				? await cluster.api.batchv1.listNamespacedJob({
						namespace: options.namespace,
						...listOptions,
					})
				: await cluster.api.batchv1.listJobForAllNamespaces(listOptions);
			break;
		case "poddisruptionbudgets":
			list = options.namespace
				? await cluster.api.policyv1.listNamespacedPodDisruptionBudget({
						namespace: options.namespace,
						...listOptions,
					})
				: await cluster.api.policyv1.listPodDisruptionBudgetForAllNamespaces(listOptions);
			break;
		case "leases":
			list = options.namespace
				? await cluster.api.coordinationv1.listNamespacedLease({
						namespace: options.namespace,
						...listOptions,
					})
				: await cluster.api.coordinationv1.listLeaseForAllNamespaces(listOptions);
			break;
		case "ingressclasses":
			list = await cluster.api.networkingv1.listIngressClass(listOptions);
			break;
		case "storageclasses":
			list = await cluster.api.storagev1.listStorageClass(listOptions);
			break;
		case "volumeattachments":
			list = await cluster.api.storagev1.listVolumeAttachment(listOptions);
			break;
	}
	return list as KubeList<ClusterInformerResources[TResource]>;
}
