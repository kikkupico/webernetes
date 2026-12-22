import type { Store, Storable } from "../../../../cluster/storage/index.js";

/** The object and its status are written apart: each keeps what the other has. */
export async function updatePart<T extends Storable & { status?: unknown }>(
	store: Store<T>,
	current: T,
	next: T,
	statusOnly: boolean,
): Promise<T> {
	const name = current.metadata?.name ?? "";
	if (!statusOnly) {
		return await store.update(name, { ...next, status: current.status });
	}
	const resourceVersion = next.metadata?.resourceVersion;
	return await store.update(
		name,
		{ ...current, metadata: { ...current.metadata, resourceVersion }, status: next.status },
		{ skipValidateUpdate: true },
	);
}
