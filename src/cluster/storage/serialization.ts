const dateKeys = new Set([
	"creationTimestamp",
	"eventTime",
	"firstTimestamp",
	"lastTimestamp",
	"lastHeartbeatTime",
	"lastTransitionTime",
	"acquireTime",
	"renewTime",
	"timeAdded",
	"lastProbeTime",
	"startTime",
	"completionTime",
]);

export function parseStoredObject<T>(value: string): T {
	return JSON.parse(value, (key, parsed) => {
		if (dateKeys.has(key) && typeof parsed === "string") {
			return new Date(parsed);
		}
		// A container's state. By its parent's name, as a ConfigMap may well have a
		// key called startedAt.
		if ((key === "running" || key === "terminated") && parsed && typeof parsed === "object") {
			for (const time of ["startedAt", "finishedAt"]) {
				if (typeof parsed[time] === "string") {
					parsed[time] = new Date(parsed[time]);
				}
			}
		}
		return parsed;
	}) as T;
}
