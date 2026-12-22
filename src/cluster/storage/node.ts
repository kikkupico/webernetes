import { V1Node } from "../../client/index.js";
import type * as context from "../../go/context.js";
import { Etcd } from "../etcd.js";
import { Store } from "./store.js";

export class NodeStore extends Store<V1Node> {
	public constructor(ctx: context.Context, etcd: Etcd) {
		super(ctx, etcd, {
			apiVersion: "v1",
			defaultQualifiedResource: "nodes",
			kind: "Node",
			singularQualifiedResource: "node",
			namespaced: false,
		});
	}

	protected override async prepareCreate(node: V1Node): Promise<void> {
		// Models kubernetes/plugin/pkg/admission/nodetaint/admission.go: the node lifecycle
		// controller takes the taint off when it sees that the node is ready.
		const taint = { key: "node.kubernetes.io/not-ready", effect: "NoSchedule" };
		const taints = node.spec?.taints ?? [];
		if (!taints.some((t) => t.key === taint.key && t.effect === taint.effect)) {
			node.spec = { ...node.spec, taints: [...taints, taint] };
		}
	}

	protected async validateCreate(node: V1Node): Promise<void> {
		if (!node.metadata?.name) {
			throw new Error("Node name is required");
		}
	}
}
