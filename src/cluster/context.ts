import type { Cluster } from "./cluster.js";
import * as context from "../go/context.js";

const key = Symbol("cluster");

export function withCluster(ctx: context.Context, cluster: Cluster): context.Context {
	return context.withValue(ctx, key, cluster);
}

/** The cluster a context belongs to, if it belongs to one: a store can be used without. */
export function findCluster(ctx: context.Context): Cluster | undefined {
	return ctx.value(key) as Cluster | undefined;
}

export function getCluster(ctx: context.Context): Cluster {
	const cluster = ctx.value(key);
	if (cluster === undefined) {
		throw new Error("context has no cluster");
	}
	return cluster as Cluster;
}
