import type { ProcessContext } from "../cri/index.js";
import { BaseImage } from "./base.js";

// Models kubernetes/build/pause/linux/pause.c sigdown: told to stop, it exits with 0.
function exitWhenToldTo(ctx: ProcessContext, signal: "SIGTERM" | "SIGKILL"): void {
	if (signal === "SIGTERM") {
		ctx.setTimeout(() => ctx.exit(0), 0);
	}
}

export class PauseImage extends BaseImage {
	static readonly imageName = "registry.k8s.io/pause";
	static readonly imageVersion = "3.10";

	readonly defaultCommand = ["pause"];
	readonly signalHandler = exitWhenToldTo;
}

export class PauseImage39 extends BaseImage {
	static readonly imageName = "registry.k8s.io/pause";
	static readonly imageVersion = "3.9";

	readonly defaultCommand = ["pause"];
	readonly signalHandler = exitWhenToldTo;
}
