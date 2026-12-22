import { expect, it } from "vitest";
import type { V1JobSpec } from "../../client/index.js";
import { apiStatusMessage } from "../../test/harnesses/helpers.js";
import { Cluster } from "../cluster.js";

const unsupported: Array<Partial<V1JobSpec>> = [
	{ podFailurePolicy: { rules: [] } },
	{ successPolicy: { rules: [] } },
	{ backoffLimitPerIndex: 1 },
	{ maxFailedIndexes: 1 },
	{ managedBy: "example.com/other" },
];

it.each(unsupported)("should refuse %j rather than ignore it", async (spec) => {
	const cluster = new Cluster();
	try {
		await cluster.init();
		const creation = cluster.api.batchv1.createNamespacedJob({
			namespace: "default",
			body: {
				metadata: { name: "job" },
				spec: {
					template: {
						spec: { restartPolicy: "Never", containers: [{ name: "a", image: "busybox:1.36" }] },
					},
					...spec,
				},
			},
		});
		expect(await creation.then(() => undefined, apiStatusMessage)).toBe(
			`Job.batch "job" is invalid: spec.${Object.keys(spec)[0]}: Forbidden: not supported by webernetes`,
		);
	} finally {
		await cluster.close();
	}
});
