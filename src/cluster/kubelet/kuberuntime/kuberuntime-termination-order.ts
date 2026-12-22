/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import type { V1Pod } from "../../../client/index.js";
import { getClock } from "../../../clock-context.js";
import { Channel, select } from "../../../go/channel.js";
import type * as context from "../../../go/context.js";
import * as time from "../../../go/time.js";
import { isRestartableInitContainer } from "../../api/v1/pod/util.js";

/**
 * The order in which a pod's containers stop: sidecars after every regular
 * container, and among themselves in reverse of the order they started in.
 */
// Models kubernetes/pkg/kubelet/kuberuntime/kuberuntime_termination_order.go terminationOrdering.
export class TerminationOrdering {
	/** Closed once the container has terminated. */
	private readonly terminated = new Map<string, Channel<void>>();
	/** What a container waits for before it is told to stop. */
	private readonly prereqs = new Map<string, Channel<void>[]>();

	// Models kubernetes/pkg/kubelet/kuberuntime/kuberuntime_termination_order.go newTerminationOrdering.
	constructor(pod: V1Pod, runningContainerNames: readonly string[]) {
		const running = new Set(runningContainerNames);
		const track = (name: string): Channel<void> => {
			const channel = new Channel<void>();
			this.terminated.set(name, channel);
			// nothing waits for a container that is not running
			if (!running.has(name)) {
				channel.close();
			}
			return channel;
		};
		const mainContainers = (pod.spec?.containers ?? []).map((c) => track(c.name));
		let laterSidecar: Channel<void> | undefined;
		for (const container of (pod.spec?.initContainers ?? []).toReversed()) {
			const channel = track(container.name);
			if (isRestartableInitContainer(container)) {
				this.prereqs.set(
					container.name,
					laterSidecar ? [...mainContainers, laterSidecar] : mainContainers,
				);
				laterSidecar = channel;
			}
		}
	}

	/** Waits for the container's turn, at most the grace period, and returns the seconds it took. */
	// Models kubernetes/pkg/kubelet/kuberuntime/kuberuntime_termination_order.go waitForTurn.
	async waitForTurn(ctx: context.Context, name: string, gracePeriod: number): Promise<number> {
		if (gracePeriod <= 0) {
			return 0;
		}
		const clock = getClock(ctx);
		const start = clock.nowMs();
		const remainingGrace = time.after(ctx, gracePeriod * 1000);
		for (const prereq of this.prereqs.get(name) ?? []) {
			const selected = await select()
				.case(prereq, () => "terminated" as const)
				.case(remainingGrace, () => "timeout" as const)
				.case(ctx.done(), () => "timeout" as const);
			if (selected === "timeout") {
				return gracePeriod;
			}
		}
		return (clock.nowMs() - start) / 1000;
	}

	// Models kubernetes/pkg/kubelet/kuberuntime/kuberuntime_termination_order.go containerTerminated.
	containerTerminated(name: string): void {
		const channel = this.terminated.get(name);
		if (channel && !this.done.has(name)) {
			this.done.add(name);
			channel.close();
		}
	}
	private readonly done = new Set<string>();
}
