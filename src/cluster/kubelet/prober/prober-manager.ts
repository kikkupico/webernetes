/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1Container, V1ContainerStatus, V1Pod, V1PodStatus } from "../../../client/index.js";
import type { EventRecorder } from "../../../client-go/tools/record/event.js";
import { getClock } from "../../../clock-context.js";
import { KeyFnMap } from "../../../collections.js";
import type { Context } from "../../../go/context.js";
import { isRestartableInitContainer } from "../../api/v1/pod/util.js";
import type { ClusterNetwork } from "../../cni/index.js";
import { parseContainerID, type CommandRunner } from "../container/index.js";
import type { StatusManager } from "../status/index.js";
import { Prober } from "./prober.js";
import { ProbeWorker } from "./worker.js";
import { ResultsManager, type ProbeType } from "./results/index.js";

// Models kubernetes/pkg/kubelet/prober/prober_manager.go Manager.
export interface ProbeManager {
	addPod(ctx: Context, pod: V1Pod): void;
	stopLivenessAndStartup(pod: V1Pod): void;
	removePod(pod: V1Pod): void;
	cleanupPods(desiredPods: Set<string>): void;
	updatePodStatus(ctx: Context, pod: V1Pod, podStatus: V1PodStatus): void;
}

interface ProbeKey {
	podUid: string;
	containerName: string;
	probeType: ProbeType;
}

export class ProbeManagerImpl implements ProbeManager {
	readonly livenessManager: ResultsManager;
	readonly readinessManager: ResultsManager;
	readonly startupManager: ResultsManager;
	readonly prober: Prober;
	readonly statusManager: StatusManager;
	readonly workers = new KeyFnMap<ProbeKey, ProbeWorker>(probeKeyString);
	// Go starts probe workers as goroutines and does not retain join handles.
	// This simulator keeps the returned promises so close() can stop workers
	// through their stop channel and then wait for their async cleanup to finish
	// before the cluster clock and runtime are torn down.
	private readonly workerRuns = new Map<ProbeWorker, Promise<void>>();
	readonly startedAt: Date;

	constructor(
		ctx: Context,
		statusManager: StatusManager,
		livenessManager: ResultsManager,
		readinessManager: ResultsManager,
		startupManager: ResultsManager,
		runner: CommandRunner | undefined,
		recorder: EventRecorder | undefined,
		network: ClusterNetwork,
		readonly manuallyTriggerReadinessProbeOnPodReconcile = true,
		readonly probeInitialDelayOnKubeletRestartMs: number | undefined = undefined,
	) {
		this.livenessManager = livenessManager;
		this.readinessManager = readinessManager;
		this.startupManager = startupManager;
		this.prober = new Prober(ctx, runner, network, recorder);
		this.statusManager = statusManager;
		this.startedAt = getClock(ctx).now();
	}

	// Models kubernetes/pkg/kubelet/prober/prober_manager.go AddPod.
	addPod(ctx: Context, pod: V1Pod): void {
		const key = {
			podUid: pod.metadata?.uid ?? "",
			// Upstream only sets podUid here. We're setting these other two
			// because they're required fields and these are the Go zero values
			// for them, they both get overwritten later.
			containerName: "",
			probeType: "startup" as ProbeType,
		};
		for (const c of probedContainers(pod)) {
			key.containerName = c.name;

			if (c.startupProbe) {
				key.probeType = "startup";
				if (this.workers.has(key)) {
					return;
				}
				const w = new ProbeWorker(this, "startup", pod, c);
				this.workers.set(key, w);
				const run = w.run(ctx).finally(() => {
					this.workerRuns.delete(w);
				});
				this.workerRuns.set(w, run);
			}

			if (c.readinessProbe) {
				key.probeType = "readiness";
				if (this.workers.has(key)) {
					return;
				}
				const w = new ProbeWorker(this, "readiness", pod, c);
				this.workers.set(key, w);
				const run = w.run(ctx).finally(() => {
					this.workerRuns.delete(w);
				});
				this.workerRuns.set(w, run);
			}

			if (c.livenessProbe) {
				key.probeType = "liveness";
				if (this.workers.has(key)) {
					return;
				}
				const w = new ProbeWorker(this, "liveness", pod, c);
				this.workers.set(key, w);
				const run = w.run(ctx).finally(() => {
					this.workerRuns.delete(w);
				});
				this.workerRuns.set(w, run);
			}
		}
	}

	// Models kubernetes/pkg/kubelet/prober/prober_manager.go StopLivenessAndStartup.
	stopLivenessAndStartup(pod: V1Pod): void {
		const key = {
			podUid: pod.metadata?.uid ?? "",
			// Upstream only sets podUid here. We're setting these other two
			// because they're required fields and these are the Go zero values
			// for them, they both get overwritten later.
			containerName: "",
			probeType: "liveness" as ProbeType,
		};
		for (const container of probedContainers(pod)) {
			key.containerName = container.name;
			for (const probeType of ["liveness", "startup"] as const) {
				key.probeType = probeType;
				const worker = this.workers.get(key);
				if (worker) {
					worker.stop();
				}
			}
		}
	}

	// Models kubernetes/pkg/kubelet/prober/prober_manager.go RemovePod.
	removePod(pod: V1Pod): void {
		const key = {
			podUid: pod.metadata?.uid ?? "",
			// Upstream only sets podUid here. We're setting these other two
			// because they're required fields and these are the Go zero values
			// for them, they both get overwritten later.
			containerName: "",
			probeType: "readiness" as ProbeType,
		};
		for (const container of probedContainers(pod)) {
			key.containerName = container.name;
			for (const probeType of ["readiness", "liveness", "startup"] as const) {
				key.probeType = probeType;
				const worker = this.workers.get(key);
				if (worker) {
					worker.stop();
				}
			}
		}
	}

	// Models kubernetes/pkg/kubelet/prober/prober_manager.go CleanupPods.
	cleanupPods(desiredPods: Set<string>): void {
		for (const [key, worker] of this.workers) {
			if (!desiredPods.has(key.podUid)) {
				worker.stop();
			}
		}
	}

	// Models kubernetes/pkg/kubelet/prober/prober_manager.go UpdatePodStatus.
	updatePodStatus(_ctx: Context, pod: V1Pod, podStatus: V1PodStatus): void {
		for (const c of podStatus.containerStatuses ?? []) {
			const started = this.isContainerStarted(pod, c);
			// Upstream writes through podStatus.ContainerStatuses[i] because Go
			// range variables are copies. TypeScript iterates object references
			// here, so mutating c updates the status entry in the array.
			c.started = started;
			this.updateContainerReady(
				pod,
				c,
				pod.spec?.containers.find((container) => container.name === c.name),
			);
		}
		for (const c of podStatus.initContainerStatuses ?? []) {
			c.started = this.isContainerStarted(pod, c);
			const initContainer = pod.spec?.initContainers?.find(({ name }) => name === c.name);
			if (!initContainer) {
				continue;
			}
			if (isRestartableInitContainer(initContainer)) {
				this.updateContainerReady(pod, c, initContainer);
			} else if (c.state?.terminated?.exitCode === 0) {
				c.ready = true;
			}
		}
	}

	/** The part of UpdatePodStatus that upstream has twice, for containers and for sidecars. */
	private updateContainerReady(
		pod: V1Pod,
		c: V1ContainerStatus,
		containerSpec: V1Container | undefined,
	): void {
		if (!c.started) {
			return;
		}

		let ready: boolean;
		if (!c.state?.running) {
			ready = false;
		} else if (this.readinessManager.get(parseContainerID(c.containerID)) === "success") {
			ready = true;
		} else {
			const w = this.getWorker(pod.metadata?.uid ?? "", c.name, "readiness");
			const exists = w !== undefined;
			ready = !exists;
			// Webernetes can disable this upstream behavior so reconciliation does
			// not change the configured readiness-probe cadence.
			if (exists && this.manuallyTriggerReadinessProbeOnPodReconcile) {
				w.triggerManualRun();
			}

			if (containerSpec) {
				ready = this.setReadyStateOnKubeletRestart(ready, pod, c, containerSpec);
			}
		}
		c.ready = ready;
	}

	// Models kubernetes/pkg/kubelet/prober/prober_manager.go removeWorker.
	removeWorker(podUid: string, containerName: string, probeType: ProbeType): void {
		this.workers.delete({ podUid, containerName, probeType });
	}

	// Models kubernetes/pkg/kubelet/prober/prober_manager.go workerCount.
	workerCount(): number {
		return this.workers.size;
	}

	// Upstream has no prober manager Close method. This simulator adds one so
	// tests and callers can fully tear down clusters when they are done with
	// them.
	async close(): Promise<void> {
		for (const worker of this.workers.values()) {
			worker.stop();
		}
		await Promise.all(this.workerRuns.values());
	}

	// Models kubernetes/pkg/kubelet/prober/prober_manager.go isContainerStarted.
	private isContainerStarted(pod: V1Pod, containerStatus: V1ContainerStatus): boolean {
		if (!containerStatus.state?.running) {
			return false;
		}

		const result = this.startupManager.get(parseContainerID(containerStatus.containerID));
		if (result !== undefined) {
			return result === "success";
		}

		if (containerStatus.started === true) {
			return true;
		}

		if (this.getWorker(pod.metadata?.uid ?? "", containerStatus.name, "startup")) {
			return false;
		}

		return true;
	}

	// Models kubernetes/pkg/kubelet/prober/prober_manager.go setReadyStateOnKubeletRestart.
	private setReadyStateOnKubeletRestart(
		ready: boolean,
		pod: V1Pod,
		containerStatus: V1ContainerStatus,
		containerSpec: V1Container,
	): boolean {
		const containerStartTime = containerStatus.state?.running?.startedAt;

		if (
			containerStartTime !== undefined &&
			containerStartTime < kubeletRestartGracePeriod(this.startedAt)
		) {
			if (!ready) {
				const containerId = parseContainerID(containerStatus.containerID);
				if (!this.readinessManager.get(containerId)) {
					ready = true;
				}
			}
			if (containerSpec.readinessProbe) {
				let podIsReady = false;
				for (const c of pod.status?.conditions ?? []) {
					if (c.type === "Ready" && c.status === "True") {
						podIsReady = true;
						break;
					}
				}
				if (!podIsReady) {
					ready = false;
				}
			}
		}
		return ready;
	}

	getWorker(podUid: string, containerName: string, probeType: ProbeType): ProbeWorker | undefined {
		return this.workers.get({ podUid, containerName, probeType });
	}
}

// Models kubernetes/pkg/kubelet/prober/prober_manager.go getRestartableInitContainers.
function probedContainers(pod: V1Pod): V1Container[] {
	return [
		...(pod.spec?.containers ?? []),
		...(pod.spec?.initContainers ?? []).filter(isRestartableInitContainer),
	];
}

function probeKeyString(key: ProbeKey): string {
	return `${key.podUid}:${key.containerName}:${key.probeType}`;
}

// Models kubernetes/pkg/kubelet/prober/prober_manager.go probeType.String.
export function probeTypeString(probeType: ProbeType): string {
	switch (probeType) {
		case "readiness":
			return "Readiness";
		case "liveness":
			return "Liveness";
		case "startup":
			return "Startup";
	}
}

// Models kubernetes/pkg/kubelet/prober/prober_manager.go kubeletRestartGracePeriod.
// Exported only because worker.ts is a separate TypeScript module; upstream files share a Go package.
export function kubeletRestartGracePeriod(start: Date): Date {
	return new Date(start.getTime() - 10_000);
}
