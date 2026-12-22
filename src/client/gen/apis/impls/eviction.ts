/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import { labelSelectorAsSelector } from "../../../../apimachinery/pkg/apis/meta/v1/helpers.js";
import { Set as LabelSet } from "../../../../apimachinery/pkg/labels/labels.js";
import { getClock } from "../../../../clock-context.js";
import { isPodReady, updatePodCondition } from "../../../../cluster/api/v1/pod/util.js";
import type { Store } from "../../../../cluster/storage/index.js";
import type * as context from "../../../../go/context.js";
import { retryConflicts } from "../../../../retry.js";
import { BadRequest, NotFound, TooManyRequests } from "../../../errors.js";
import type {
	V1DeleteOptions,
	V1Eviction,
	V1Pod,
	V1PodDisruptionBudget,
} from "../../models/index.js";

export interface EvictionStores {
	pods: Store<V1Pod>;
	podDisruptionBudgets: Store<V1PodDisruptionBudget>;
}

export interface EvictionRequest {
	name: string;
	namespace: string;
	body: V1Eviction;
	dryRun?: string;
}

/**
 * Models kubernetes/pkg/registry/core/pod/storage/eviction.go Create: a delete that a
 * PodDisruptionBudget can refuse.
 */
export async function evictPod(
	ctx: context.Context,
	{ pods, podDisruptionBudgets }: EvictionStores,
	request: EvictionRequest,
	deletePod: (options: V1DeleteOptions) => Promise<unknown>,
): Promise<void> {
	const { name, namespace, body } = request;
	if (body.metadata?.name !== name) {
		throw new BadRequest("name in URL does not match name in Eviction object");
	}
	const pod = await pods.get(name, namespace);
	if (!pod) {
		throw new NotFound(`pods "${name}" not found`);
	}
	const isDryRun = request.dryRun === "All" || body.deleteOptions?.dryRun?.includes("All") === true;

	if (!canIgnoreBudget(pod)) {
		const budgets = (await podDisruptionBudgets.list(namespace)).filter((budget) =>
			covers(budget, pod),
		);
		if (budgets.length > 1) {
			throw new Error(
				"This pod has more than one PodDisruptionBudget, which the eviction subresource does not support.",
			);
		}
		const budgetName = budgets[0]?.metadata?.name;
		if (budgets[0] && budgetName && !canIgnoreForUnhealthy(budgets[0], pod)) {
			await retryConflicts(ctx, async () => {
				const latest = await podDisruptionBudgets.get(budgetName, namespace);
				if (latest) {
					takeOne(ctx, latest, name);
					if (!isDryRun) {
						await podDisruptionBudgets.update(budgetName, latest, { skipValidateUpdate: true });
					}
				}
			});
		}
	}
	if (isDryRun) {
		return;
	}

	await retryConflicts(ctx, async () => {
		const latest = await pods.get(name, namespace);
		if (!latest || latest.metadata?.uid !== pod.metadata?.uid) {
			return;
		}
		latest.status ??= {};
		const changed = updatePodCondition(ctx, latest.status, {
			type: "DisruptionTarget",
			status: "True",
			reason: "EvictionByEvictionAPI",
			message: "Eviction API: evicting",
		});
		if (changed) {
			await pods.update(name, latest, { skipValidateUpdate: true });
		}
	});
	await deletePod({
		...body.deleteOptions,
		preconditions: { uid: pod.metadata?.uid, ...body.deleteOptions?.preconditions },
	});
}

// Models kubernetes/pkg/registry/core/pod/storage/eviction.go canIgnorePDB: it isn't
// serving anyone, or it is already on its way out.
function canIgnoreBudget(pod: V1Pod): boolean {
	return (
		["Succeeded", "Failed", "Pending"].includes(pod.status?.phase ?? "") ||
		pod.metadata?.deletionTimestamp !== undefined
	);
}

function covers(budget: V1PodDisruptionBudget, pod: V1Pod): boolean {
	const [selector, err] = labelSelectorAsSelector(budget.spec?.selector);
	return !err && selector?.matches(new LabelSet(pod.metadata?.labels)) === true;
}

function canIgnoreForUnhealthy(budget: V1PodDisruptionBudget, pod: V1Pod): boolean {
	if (isPodReady(pod)) {
		return false;
	}
	const { currentHealthy = 0, desiredHealthy = 0 } = budget.status ?? {};
	return (
		budget.spec?.unhealthyPodEvictionPolicy === "AlwaysAllow" ||
		(currentHealthy >= desiredHealthy && desiredHealthy > 0)
	);
}

// Models kubernetes/pkg/registry/core/pod/storage/eviction.go checkAndDecrement. The API
// server counts down by itself, so that evictions that come faster than the disruption
// controller can count cannot all use the same allowance.
function takeOne(ctx: context.Context, budget: V1PodDisruptionBudget, podName: string): void {
	const name = budget.metadata?.name ?? "";
	const status = budget.status;
	if (!status || (status.observedGeneration ?? 0) < (budget.metadata?.generation ?? 0)) {
		throw overBudget(`The disruption budget ${name} is still being processed by the server.`);
	}
	if (status.disruptionsAllowed <= 0) {
		throw overBudget(
			`The disruption budget ${name} needs ${status.desiredHealthy} healthy pods and has ${status.currentHealthy} currently`,
		);
	}
	status.disruptionsAllowed--;
	const now = getClock(ctx).now();
	if (status.disruptionsAllowed === 0) {
		setDisruptionAllowed(budget, now, "False", "InsufficientPods");
	}
	status.disruptedPods = { ...status.disruptedPods, [podName]: now };
}

function overBudget(cause: string): TooManyRequests {
	return new TooManyRequests(
		"Cannot evict pod as it would violate the pod's disruption budget.",
		"DisruptionBudget",
		cause,
	);
}

// Models staging/src/k8s.io/component-helpers/apps/poddisruptionbudget/helpers.go.
export function setDisruptionAllowed(
	budget: V1PodDisruptionBudget,
	now: Date,
	value: "True" | "False",
	reason: "SufficientPods" | "InsufficientPods" | "SyncFailed",
	message = "",
): void {
	const status = budget.status;
	if (!status) {
		return;
	}
	const type = "DisruptionAllowed";
	const old = status.conditions?.find((c) => c.type === type);
	const condition = {
		type,
		status: value,
		observedGeneration: status.observedGeneration,
		lastTransitionTime: old?.status === value ? old.lastTransitionTime : now,
		reason,
		message,
	};
	status.conditions = [...(status.conditions ?? []).filter((c) => c.type !== type), condition];
}
