import { defineConfig } from "vitest/config";

// Tests that add and remove nodes. All tests share one k3s, where that holds up Services
// and changes what the scheduler says, so these run when the others have finished.
const nodeTests = [
	"src/client/tests/daemonset.test.ts",
	"src/client/tests/node.test.ts",
	"src/client/tests/node-lifecycle.test.ts",
];

export default defineConfig({
	test: {
		environment: "node",
		globalSetup: ["src/test/harnesses/kubernetes-k3s-global-setup.ts"],
		passWithNoTests: true,
		testTimeout: 240_000,
		hookTimeout: 40_000,
		projects: [
			{
				extends: true,
				test: {
					name: "main",
					include: ["src/**/*.test.ts"],
					exclude: ["**/node_modules/**", ...nodeTests],
					sequence: { groupOrder: 0 },
				},
			},
			{
				extends: true,
				test: { name: "nodes", include: nodeTests, sequence: { groupOrder: 1 } },
			},
		],
	},
});
