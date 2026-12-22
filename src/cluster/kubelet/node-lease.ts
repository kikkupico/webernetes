/*!
 * SPDX-License-Identifier: Apache-2.0
 * Derived from Kubernetes, translated and modified for Webernetes.
 */
import { isNotFoundError } from "../../client/errors.js";
import type { KubeClient, V1Lease } from "../../client/index.js";
import { V1MicroTime } from "../../client/types.js";
import { getClock } from "../../clock-context.js";
import type * as context from "../../go/context.js";
import { untilWithContext } from "../../apimachinery/pkg/util/wait/backoff.js";

// Models kubernetes/staging/src/k8s.io/api/core/v1/types.go NamespaceNodeLease.
export const namespaceNodeLease = "kube-node-lease";
// Models kubernetes/pkg/kubelet/kubelet.go nodeLeaseRenewIntervalFraction.
const nodeLeaseRenewIntervalFraction = 0.25;
// Models k8s.io/component-helpers/apimachinery/lease/controller.go maxUpdateRetries.
const maxUpdateRetries = 5;

interface NodeLeaseOptions {
	kubeClient: KubeClient;
	nodeName: string;
	leaseDurationSeconds: number;
}

/**
 * Keeps the Lease that says the kubelet is alive. It is this node's heartbeat: a small
 * object, so that the Node itself need not be written each time.
 */
// Models k8s.io/component-helpers/apimachinery/lease/controller.go controller.Run.
export async function runNodeLeaseController(
	ctx: context.Context,
	options: NodeLeaseOptions,
): Promise<void> {
	await untilWithContext(
		ctx,
		async (ctx) => {
			for (let i = 0; i < maxUpdateRetries && !ctx.err(); i++) {
				try {
					await syncLease(ctx, options);
					return;
				} catch {
					// Upstream logs the error, and tries again now and at the next renewal.
				}
			}
		},
		options.leaseDurationSeconds * 1000 * nodeLeaseRenewIntervalFraction,
	);
}

async function syncLease(
	ctx: context.Context,
	{ kubeClient, nodeName: name, leaseDurationSeconds }: NodeLeaseOptions,
): Promise<void> {
	const namespace = namespaceNodeLease;
	const spec = {
		holderIdentity: name,
		leaseDurationSeconds,
		renewTime: new V1MicroTime(getClock(ctx).now()),
	};
	let lease: V1Lease;
	try {
		lease = await kubeClient.coordinationv1.readNamespacedLease({ name, namespace });
	} catch (error) {
		if (!isNotFoundError(error)) {
			throw error;
		}
		// Models kubernetes/pkg/kubelet/util/nodelease.go SetNodeOwnerFunc.
		const node = await kubeClient.corev1.readNode({ name });
		await kubeClient.coordinationv1.createNamespacedLease({
			namespace,
			body: {
				metadata: {
					name,
					namespace,
					ownerReferences: [
						{ apiVersion: "v1", kind: "Node", name, uid: node.metadata?.uid ?? "" },
					],
				},
				spec,
			},
		});
		return;
	}
	await kubeClient.coordinationv1.replaceNamespacedLease({
		name,
		namespace,
		body: { ...lease, spec: { ...lease.spec, ...spec } },
	});
}
