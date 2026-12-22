/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import { getControllerOf } from "../../apimachinery/pkg/apis/meta/v1/controller_ref.js";
import { labelSelectorAsSelector } from "../../apimachinery/pkg/apis/meta/v1/helpers.js";
import { Set as LabelSet } from "../../apimachinery/pkg/labels/labels.js";
import { getScaledValueFromIntOrPercent } from "../../apimachinery/pkg/util/intstr/intstr.js";
import { isNotFoundError } from "../../client/errors.js";
import { setDisruptionAllowed } from "../../client/gen/apis/impls/eviction.js";
import * as k8s from "../../client/index.js";
import { getClock } from "../../clock-context.js";
import { deepClone } from "../../deep-clone.js";
import { deepEqual } from "../../deep-equal.js";
import { Channel, select } from "../../go/channel.js";
import * as time from "../../go/time.js";
import { isPodReady } from "../api/v1/pod/util.js";
import type { ProcessContext } from "../cri/index.js";
import { EventRecorderImpl } from "../events.js";
import { BaseImage } from "./base.js";

// Models kubernetes/pkg/controller/disruption/disruption.go DeletionTimeout: how long an
// evicted pod may take to be deleted before it is counted as staying after all.
const DELETION_TIMEOUT_MS = 2 * 60 * 1000;

/**
 * Models kubernetes/pkg/controller/disruption: works out how many of the pods of each
 * PodDisruptionBudget can be evicted now. It never stops an eviction itself; the API
 * server does, going by the number written here.
 */
export class DisruptionController extends BaseImage {
	static readonly imageName = "webernetes/disruption-controller";
	static readonly imageVersion = "1.0";

	readonly defaultCommand = ["disruption-controller"];

	private readonly trigger = new Channel<void>(1);
	private readonly nudge = () => {
		this.trigger.trySend(undefined);
	};

	override async exec(ctx: ProcessContext, argv: readonly string[]): Promise<number> {
		if (argv[0] !== "disruption-controller") {
			return await super.exec(ctx, argv);
		}
		const recorder = new EventRecorderImpl({
			ctx,
			api: ctx.api.corev1,
			component: "controllermanager",
			timestampFormat: "eventTime",
		});
		const budgets = k8s.makeInformer(
			ctx.kubeConfig,
			"/apis/policy/v1/poddisruptionbudgets",
			async () => await ctx.api.policyv1.listPodDisruptionBudgetForAllNamespaces(),
		);
		budgets.on("add", this.nudge);
		budgets.on("update", this.nudge);
		budgets.on("delete", this.nudge);
		const pods = k8s.makeInformer(
			ctx.kubeConfig,
			"/api/v1/pods",
			async () => await ctx.api.corev1.listPodForAllNamespaces(),
		);
		pods.on("add", this.nudge);
		pods.on("update", this.nudge);
		pods.on("delete", this.nudge);

		await budgets.start();
		await pods.start();
		this.nudge();
		const worker = this.work(ctx, recorder);
		try {
			return await ctx.waitUntilKilled();
		} finally {
			await budgets.stop();
			await pods.stop();
			this.trigger.close();
			await worker;
		}
	}

	private async work(ctx: ProcessContext, recorder: EventRecorderImpl): Promise<void> {
		while (true) {
			const shouldContinue = await select()
				.case(ctx.done(), () => false)
				.case(this.trigger, ({ ok }) => ok);
			if (!shouldContinue) {
				return;
			}
			try {
				const budgets = (await ctx.api.policyv1.listPodDisruptionBudgetForAllNamespaces()).items;
				if (budgets.length === 0) {
					continue;
				}
				const pods = (await ctx.api.corev1.listPodForAllNamespaces()).items;
				for (const budget of budgets) {
					await this.sync(ctx, budget, pods, recorder);
				}
			} catch {
				// A conflict, most often: an eviction wrote to the budget in the meantime.
				await time.after(ctx, 50).receive();
				this.nudge();
			}
		}
	}

	// Models kubernetes/pkg/controller/disruption/disruption.go trySync and updatePdbStatus.
	private async sync(
		ctx: ProcessContext,
		listed: k8s.V1PodDisruptionBudget,
		allPods: readonly k8s.V1Pod[],
		recorder: EventRecorderImpl,
	): Promise<void> {
		const budget = deepClone(listed);
		const namespace = budget.metadata?.namespace ?? "default";
		const now = getClock(ctx).now();
		const [selector] = labelSelectorAsSelector(budget.spec?.selector);
		const pods = allPods.filter(
			(pod) =>
				pod.metadata?.namespace === namespace &&
				selector?.matches(new LabelSet(pod.metadata?.labels)) === true,
		);
		if (pods.length === 0) {
			await recorder.event(budget, "Normal", "NoPods", "No matching pods found");
		}

		let expected: { expectedPods: number; desiredHealthy: number; unmanaged: boolean };
		try {
			expected = await expectedPodCount(ctx, budget, pods);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			await recorder.event(
				budget,
				"Warning",
				"CalculateExpectedPodCountFailed",
				`Failed to calculate the number of expected pods: ${message}`,
			);
			// Models failSafe: while the number isn't known, nothing may be evicted.
			budget.status = {
				currentHealthy: 0,
				desiredHealthy: 0,
				expectedPods: 0,
				...budget.status,
				disruptionsAllowed: 0,
			};
			setDisruptionAllowed(budget, now, "False", "SyncFailed", message);
			await this.writeStatus(ctx, listed, budget);
			return;
		}
		if (expected.unmanaged) {
			await recorder.event(
				budget,
				"Warning",
				"UnmanagedPods",
				`Pods selected by this PodDisruptionBudget (selector: ${goSelector(budget.spec?.selector)}) were found to be unmanaged. As a result, the status of the PDB cannot be calculated correctly, which may result in undefined behavior. To account for these pods please set ".spec.minAvailable" field of the PDB to an integer value.`,
			);
		}

		const disruptedPods = this.stillDisrupted(ctx, budget, pods, now);
		const currentHealthy = pods.filter(
			(pod) =>
				!pod.metadata?.deletionTimestamp &&
				!((pod.metadata?.name ?? "") in disruptedPods) &&
				isPodReady(pod),
		).length;
		const { desiredHealthy, expectedPods } = expected;
		const disruptionsAllowed = expectedPods > 0 ? Math.max(0, currentHealthy - desiredHealthy) : 0;
		budget.status = {
			observedGeneration: budget.metadata?.generation,
			...(Object.keys(disruptedPods).length > 0 ? { disruptedPods } : {}),
			disruptionsAllowed,
			currentHealthy,
			desiredHealthy,
			expectedPods,
			conditions: budget.status?.conditions,
		};
		const isAllowed = disruptionsAllowed > 0;
		setDisruptionAllowed(
			budget,
			now,
			isAllowed ? "True" : "False",
			isAllowed ? "SufficientPods" : "InsufficientPods",
		);
		await this.writeStatus(ctx, listed, budget);
	}

	// Models kubernetes/pkg/controller/disruption/disruption.go buildDisruptedPodMap: pods
	// the API server let go that the controller hasn't seen being deleted yet.
	private stillDisrupted(
		ctx: ProcessContext,
		budget: k8s.V1PodDisruptionBudget,
		pods: readonly k8s.V1Pod[],
		now: Date,
	): Record<string, Date> {
		const left: Record<string, Date> = {};
		for (const [name, at] of Object.entries(budget.status?.disruptedPods ?? {})) {
			const pod = pods.find((p) => p.metadata?.name === name);
			const remaining = at.getTime() + DELETION_TIMEOUT_MS - now.getTime();
			if (pod && !pod.metadata?.deletionTimestamp && remaining > 0) {
				left[name] = at;
				ctx.setTimeout(this.nudge, remaining);
			}
		}
		return left;
	}

	private async writeStatus(
		ctx: ProcessContext,
		listed: k8s.V1PodDisruptionBudget,
		budget: k8s.V1PodDisruptionBudget,
	): Promise<void> {
		if (deepEqual(listed.status, budget.status)) {
			return;
		}
		try {
			// With the resourceVersion it was worked out from, so that it cannot undo an eviction's count.
			await ctx.api.policyv1.replaceNamespacedPodDisruptionBudgetStatus({
				name: budget.metadata?.name ?? "",
				namespace: budget.metadata?.namespace ?? "default",
				body: budget,
			});
		} catch (error) {
			if (!isNotFoundError(error)) {
				throw error;
			}
		}
	}
}

// Models kubernetes/pkg/controller/disruption/disruption.go getExpectedPodCount.
async function expectedPodCount(
	ctx: ProcessContext,
	budget: k8s.V1PodDisruptionBudget,
	pods: readonly k8s.V1Pod[],
): Promise<{ expectedPods: number; desiredHealthy: number; unmanaged: boolean }> {
	const { maxUnavailable, minAvailable } = budget.spec ?? {};
	if (maxUnavailable === undefined && typeof minAvailable === "number") {
		return { expectedPods: pods.length, desiredHealthy: minAvailable, unmanaged: false };
	}
	if (maxUnavailable === undefined && minAvailable === undefined) {
		return { expectedPods: 0, desiredHealthy: 0, unmanaged: false };
	}
	const { scale, unmanaged } = await expectedScale(ctx, pods);
	const [amount, err] = getScaledValueFromIntOrPercent(maxUnavailable ?? minAvailable, scale, true);
	if (err) {
		throw err;
	}
	const desiredHealthy = maxUnavailable === undefined ? amount : Math.max(0, scale - amount);
	return { expectedPods: scale, desiredHealthy, unmanaged };
}

// Models kubernetes/pkg/controller/disruption/disruption.go getExpectedScale: what the
// pods' controllers were asked for, however many there are right now.
async function expectedScale(
	ctx: ProcessContext,
	pods: readonly k8s.V1Pod[],
): Promise<{ scale: number; unmanaged: boolean }> {
	const scales = new Map<string, number>();
	let unmanaged = false;
	for (const pod of pods) {
		const owner = getControllerOf(pod);
		if (!owner) {
			unmanaged = true;
			continue;
		}
		if (scales.has(owner.uid)) {
			continue;
		}
		const found = await controllerScale(ctx, owner, pod.metadata?.namespace ?? "default");
		if (!found) {
			throw new Error(`found no controllers for pod "${pod.metadata?.name}"`);
		}
		scales.set(owner.uid, found.replicas);
		// Two ReplicaSets of one Deployment are one controller.
		if (found.uid !== owner.uid) {
			scales.set(owner.uid, 0);
			scales.set(found.uid, found.replicas);
		}
	}
	return { scale: [...scales.values()].reduce((sum, n) => sum + n, 0), unmanaged };
}

async function controllerScale(
	ctx: ProcessContext,
	owner: k8s.V1OwnerReference,
	namespace: string,
): Promise<{ uid: string; replicas: number } | undefined> {
	const read = async (kind: string, name: string) => {
		switch (kind) {
			case "ReplicaSet":
				return await ctx.api.appsv1.readNamespacedReplicaSet({ name, namespace });
			case "Deployment":
				return await ctx.api.appsv1.readNamespacedDeployment({ name, namespace });
			case "StatefulSet":
				return await ctx.api.appsv1.readNamespacedStatefulSet({ name, namespace });
			default: {
				const group = owner.apiVersion.split("/")[0];
				throw new Error(`${kind.toLowerCase()}s.${group} does not implement the scale subresource`);
			}
		}
	};
	try {
		let controller = await read(owner.kind, owner.name);
		const above = getControllerOf(controller);
		if (above?.kind === "Deployment") {
			controller = await read(above.kind, above.name);
		}
		return { uid: controller.metadata?.uid ?? owner.uid, replicas: controller.spec?.replicas ?? 1 };
	} catch (error) {
		if (isNotFoundError(error)) {
			return undefined;
		}
		throw error;
	}
}

/** A label selector as Go prints it, which is how it ends up in the event. */
function goSelector(selector: k8s.V1LabelSelector | undefined): string {
	const labels = Object.entries(selector?.matchLabels ?? {})
		.sort(([a], [b]) => a.localeCompare(b))
		.map(([key, value]) => `${key}: ${value},`)
		.join("");
	const expressions = (selector?.matchExpressions ?? [])
		.map((e) => `{${e.key} ${e.operator} [${(e.values ?? []).join(" ")}]}`)
		.join(" ");
	return `&LabelSelector{MatchLabels:map[string]string{${labels}},MatchExpressions:[]LabelSelectorRequirement{${expressions}},}`;
}
