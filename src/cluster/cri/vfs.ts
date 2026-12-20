/*!
 * SPDX-License-Identifier: Apache-2.0
 */

export class ReadOnlyFileSystemError extends Error {
	readonly code = "EROFS";
	constructor(path: string) {
		super(`EROFS: read-only file system, '${path}'`);
		this.name = "ReadOnlyFileSystemError";
	}
}

export class FileSystemError extends Error {
	constructor(
		readonly code: "ENOENT" | "EEXIST" | "ENOTDIR" | "EISDIR" | "ENOTEMPTY",
		message: string,
	) {
		super(message);
		this.name = "FileSystemError";
	}
}

export interface VfsFile {
	kind: "file";
	content: string;
	mode: number;
}

export interface VfsDir {
	kind: "dir";
	entries: Map<string, VfsNode>;
	mode: number;
}

export type VfsNode = VfsFile | VfsDir;

export function createVfsDir(mode = 0o755): VfsDir {
	return { kind: "dir", entries: new Map(), mode };
}

export function createVfsFile(content = "", mode = 0o644): VfsFile {
	return { kind: "file", content, mode };
}

export function normalizeVfsPath(inputPath: string, workingDir = "/"): string {
	const raw = inputPath.startsWith("/") ? inputPath : `${workingDir}/${inputPath}`;
	const parts: string[] = [];
	for (const segment of raw.split("/")) {
		if (!segment || segment === ".") {
			continue;
		}
		if (segment === "..") {
			parts.pop();
			continue;
		}
		parts.push(segment);
	}
	return `/${parts.join("/")}`;
}

function splitSegments(normalizedPath: string): string[] {
	if (normalizedPath === "/") {
		return [];
	}
	return normalizedPath.slice(1).split("/").filter(Boolean);
}

/**
 * In-memory hierarchical virtual filesystem supporting shared directory/file
 * nodes across mounts (emptyDir, hostPath, ConfigMap, Secret, and PVs).
 */
export class VirtualFileSystem {
	readonly root: VfsDir;
	private readonly bindMounts = new Map<string, { node: VfsNode; readOnly: boolean }>();

	constructor(root: VfsDir = createVfsDir()) {
		this.root = root;
	}

	/**
	 * Bind-mounts an external `VfsNode` (e.g., a cluster-level PV directory or a
	 * container volume mount) at `targetPath`.
	 */
	bindMount(targetPath: string, node: VfsNode, readOnly = false): void {
		const norm = normalizeVfsPath(targetPath);
		this.bindMounts.set(norm, { node, readOnly });
	}

	unmount(targetPath: string): boolean {
		return this.bindMounts.delete(normalizeVfsPath(targetPath));
	}

	unmountPrefix(prefixPath: string): void {
		const norm = normalizeVfsPath(prefixPath);
		const prefix = norm === "/" ? "/" : `${norm}/`;
		for (const mountPath of [...this.bindMounts.keys()]) {
			if (mountPath === norm || mountPath.startsWith(prefix)) {
				this.bindMounts.delete(mountPath);
			}
		}
	}

	private resolveMount(normalizedPath: string): {
		rootNode: VfsNode;
		relSegments: string[];
		readOnly: boolean;
		isMountRoot: boolean;
	} {
		let bestMountPath: string | undefined;
		let bestMount: { node: VfsNode; readOnly: boolean } | undefined;
		for (const [mountPath, mount] of this.bindMounts) {
			if (
				normalizedPath === mountPath ||
				(mountPath === "/" && normalizedPath.startsWith("/")) ||
				(mountPath !== "/" && normalizedPath.startsWith(`${mountPath}/`))
			) {
				if (bestMountPath === undefined || mountPath.length > bestMountPath.length) {
					bestMountPath = mountPath;
					bestMount = mount;
				}
			}
		}
		if (bestMount && bestMountPath !== undefined) {
			const rest =
				normalizedPath === bestMountPath
					? ""
					: bestMountPath === "/"
						? normalizedPath
						: normalizedPath.slice(bestMountPath.length);
			return {
				rootNode: bestMount.node,
				relSegments: splitSegments(rest || "/"),
				readOnly: bestMount.readOnly,
				isMountRoot: normalizedPath === bestMountPath,
			};
		}
		return {
			rootNode: this.root,
			relSegments: splitSegments(normalizedPath),
			readOnly: false,
			isMountRoot: false,
		};
	}

	getNode(path: string, workingDir = "/"): VfsNode | undefined {
		const norm = normalizeVfsPath(path, workingDir);
		const { rootNode, relSegments } = this.resolveMount(norm);
		let current: VfsNode = rootNode;
		for (const seg of relSegments) {
			if (current.kind !== "dir") {
				return undefined;
			}
			const next = current.entries.get(seg);
			if (!next) {
				return undefined;
			}
			current = next;
		}
		return current;
	}

	exists(path: string, workingDir = "/"): boolean {
		return this.getNode(path, workingDir) !== undefined;
	}

	isFile(path: string, workingDir = "/"): boolean {
		return this.getNode(path, workingDir)?.kind === "file";
	}

	isDirectory(path: string, workingDir = "/"): boolean {
		return this.getNode(path, workingDir)?.kind === "dir";
	}

	read(path: string, workingDir = "/"): string | undefined {
		const node = this.getNode(path, workingDir);
		if (!node || node.kind !== "file") {
			return undefined;
		}
		return node.content;
	}

	write(path: string, contents = "", mode = 0o644, workingDir = "/"): void {
		const norm = normalizeVfsPath(path, workingDir);
		const { rootNode, relSegments, readOnly } = this.resolveMount(norm);
		if (readOnly) {
			throw new ReadOnlyFileSystemError(path);
		}
		if (relSegments.length === 0) {
			if (rootNode.kind === "file") {
				rootNode.content = contents;
				return;
			}
			throw new FileSystemError("EISDIR", `EISDIR: illegal operation on a directory, '${path}'`);
		}
		let current: VfsNode = rootNode;
		for (let i = 0; i < relSegments.length - 1; i++) {
			const seg = relSegments[i] ?? "";
			if (current.kind !== "dir") {
				throw new FileSystemError("ENOTDIR", `ENOTDIR: not a directory, '${path}'`);
			}
			let next = current.entries.get(seg);
			if (!next) {
				next = createVfsDir();
				current.entries.set(seg, next);
			} else if (next.kind !== "dir") {
				throw new FileSystemError("ENOTDIR", `ENOTDIR: not a directory, '${path}'`);
			}
			current = next;
		}
		if (current.kind !== "dir") {
			throw new FileSystemError("ENOTDIR", `ENOTDIR: not a directory, '${path}'`);
		}
		const leaf = relSegments[relSegments.length - 1] ?? "";
		const existing = current.entries.get(leaf);
		if (existing?.kind === "dir") {
			throw new FileSystemError("EISDIR", `EISDIR: illegal operation on a directory, '${path}'`);
		}
		if (existing?.kind === "file") {
			existing.content = contents;
		} else {
			current.entries.set(leaf, createVfsFile(contents, mode));
		}
	}

	append(path: string, contents: string, workingDir = "/"): void {
		const existing = this.read(path, workingDir) ?? "";
		this.write(path, existing + contents, 0o644, workingDir);
	}

	mkdir(path: string, recursive = true, mode = 0o755, workingDir = "/"): VfsDir {
		const norm = normalizeVfsPath(path, workingDir);
		const { rootNode, relSegments, readOnly } = this.resolveMount(norm);
		if (readOnly) {
			throw new ReadOnlyFileSystemError(path);
		}
		if (rootNode.kind !== "dir") {
			throw new FileSystemError("ENOTDIR", `ENOTDIR: not a directory, '${path}'`);
		}
		let current: VfsDir = rootNode;
		for (let i = 0; i < relSegments.length; i++) {
			const seg = relSegments[i] ?? "";
			const isLast = i === relSegments.length - 1;
			const next = current.entries.get(seg);
			if (!next) {
				if (!recursive && !isLast) {
					throw new FileSystemError("ENOENT", `ENOENT: no such file or directory, '${path}'`);
				}
				const created = createVfsDir(mode);
				current.entries.set(seg, created);
				current = created;
			} else if (next.kind === "dir") {
				if (!recursive && isLast) {
					throw new FileSystemError("EEXIST", `EEXIST: file already exists, '${path}'`);
				}
				current = next;
			} else {
				throw new FileSystemError("ENOTDIR", `ENOTDIR: not a directory, '${path}'`);
			}
		}
		return current;
	}

	readdir(path: string, workingDir = "/"): string[] | undefined {
		const norm = normalizeVfsPath(path, workingDir);
		const node = this.getNode(norm);
		if (!node || node.kind !== "dir") {
			return undefined;
		}
		const names = new Set<string>(node.entries.keys());
		// Also surface synthetic mount-point child entries under this directory.
		const prefix = norm === "/" ? "/" : `${norm}/`;
		for (const mountPath of this.bindMounts.keys()) {
			if (mountPath !== norm && mountPath.startsWith(prefix)) {
				const rest = mountPath.slice(prefix.length);
				const firstSeg = rest.split("/")[0];
				if (firstSeg) {
					names.add(firstSeg);
				}
			}
		}
		return [...names].sort();
	}

	delete(path: string, recursive = false, workingDir = "/"): boolean {
		const norm = normalizeVfsPath(path, workingDir);
		const { rootNode, relSegments, readOnly, isMountRoot } = this.resolveMount(norm);
		if (readOnly) {
			throw new ReadOnlyFileSystemError(path);
		}
		if (isMountRoot || relSegments.length === 0) {
			return false;
		}
		let current: VfsNode = rootNode;
		for (let i = 0; i < relSegments.length - 1; i++) {
			if (current.kind !== "dir") {
				return false;
			}
			const next = current.entries.get(relSegments[i] ?? "");
			if (!next) {
				return false;
			}
			current = next;
		}
		if (current.kind !== "dir") {
			return false;
		}
		const leaf = relSegments[relSegments.length - 1] ?? "";
		const target = current.entries.get(leaf);
		if (!target) {
			return false;
		}
		if (target.kind === "dir" && !recursive && target.entries.size > 0) {
			throw new FileSystemError("ENOTEMPTY", `ENOTEMPTY: directory not empty, '${path}'`);
		}
		if (target.kind === "dir") {
			this.unmountPrefix(norm);
		}
		return current.entries.delete(leaf);
	}
}
