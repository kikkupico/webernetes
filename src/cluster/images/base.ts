import {
	FileSystemError,
	ReadOnlyFileSystemError,
	type ImageDefinition,
	type ProcessContext,
} from "../cri/index.js";

export abstract class BaseImage implements ImageDefinition {
	async exec(ctx: ProcessContext, argv: readonly string[]): Promise<number> {
		const command = argv[0];
		switch (command) {
			case undefined:
				return 0;
			case "cat":
				return this.cat(ctx, argv.slice(1));
			case "cp":
				return this.cp(ctx, argv.slice(1));
			case "echo":
				return this.echo(ctx, argv.slice(1));
			case "false":
				return 1;
			case "env":
				return this.env(ctx, argv.slice(1));
			case "ls":
				return this.ls(ctx, argv.slice(1));
			case "mkdir":
				return this.mkdir(ctx, argv.slice(1));
			case "printenv":
				return this.printenv(ctx, argv.slice(1));
			case "pause":
				return await ctx.waitUntilKilled();
			case "rm":
				return this.rm(ctx, argv.slice(1));
			case "sh":
				return await this.shell(ctx, argv.slice(1));
			case "sleep":
				return await this.sleep(ctx, argv.slice(1));
			case "test":
			case "[":
				return this.test(
					ctx,
					command === "["
						? argv.slice(1, argv[argv.length - 1] === "]" ? -1 : undefined)
						: argv.slice(1),
				);
			case "touch":
				return this.touch(ctx, argv.slice(1));
			case "true":
				return 0;
			default:
				ctx.writeStderr(`${command ?? ""}: not found\n`);
				return 127;
		}
	}

	protected splitShellWords(command: string): string[] {
		const words: string[] = [];
		let current = "";
		let quote: "'" | '"' | undefined;
		for (const character of command) {
			if (quote) {
				if (character === quote) {
					quote = undefined;
				} else {
					current += character;
				}
				continue;
			}
			if (character === "'" || character === '"') {
				quote = character;
				continue;
			}
			if (/\s/.test(character)) {
				if (current) {
					words.push(current);
					current = "";
				}
				continue;
			}
			current += character;
		}
		if (current) {
			words.push(current);
		}
		return words;
	}

	private cat(ctx: ProcessContext, argv: readonly string[]): number {
		if (argv.length === 0) {
			ctx.writeStderr("cat: missing operand\n");
			return 1;
		}
		let exitCode = 0;
		for (const path of argv) {
			if (ctx.fs.isDirectory(path)) {
				ctx.writeStderr(`cat: read error: Is a directory\n`);
				exitCode = 1;
				continue;
			}
			const contents = ctx.fs.read(path);
			if (contents === undefined) {
				ctx.writeStderr(`cat: can't open '${path}': No such file or directory\n`);
				exitCode = 1;
				continue;
			}
			ctx.writeStdout(contents);
		}
		return exitCode;
	}

	private cp(ctx: ProcessContext, argv: readonly string[]): number {
		const paths = argv.filter((a) => !a.startsWith("-"));
		const src = paths[0];
		const dst = paths[1];
		if (!src || !dst) {
			ctx.writeStderr("cp: missing file operand\n");
			return 1;
		}
		const contents = ctx.fs.read(src);
		if (contents === undefined) {
			ctx.writeStderr(`cp: can't stat '${src}': No such file or directory\n`);
			return 1;
		}
		try {
			const targetPath = ctx.fs.isDirectory(dst)
				? `${dst.replace(/\/+$/, "")}/${src.split("/").filter(Boolean).pop() ?? "file"}`
				: dst;
			ctx.fs.write(targetPath, contents);
			return 0;
		} catch (error) {
			return this.reportFsError(ctx, "cp", dst, error);
		}
	}

	private echo(ctx: ProcessContext, argv: readonly string[]): number {
		let newline = true;
		let args = argv;
		if (args[0] === "-n") {
			newline = false;
			args = args.slice(1);
		}
		ctx.writeStdout(`${args.join(" ")}${newline ? "\n" : ""}`);
		return 0;
	}

	private ls(ctx: ProcessContext, argv: readonly string[]): number {
		const paths = argv.filter((a) => !a.startsWith("-"));
		const target = paths[0] ?? "/";
		if (ctx.fs.isFile(target)) {
			ctx.writeStdout(`${target}\n`);
			return 0;
		}
		const entries = ctx.fs.readdir(target);
		if (entries === undefined) {
			ctx.writeStderr(`ls: ${target}: No such file or directory\n`);
			return 1;
		}
		for (const entry of entries) {
			ctx.writeStdout(`${entry}\n`);
		}
		return 0;
	}

	private mkdir(ctx: ProcessContext, argv: readonly string[]): number {
		let recursive = false;
		const paths: string[] = [];
		for (const arg of argv) {
			if (arg === "-p" || arg === "--parents") {
				recursive = true;
			} else if (!arg.startsWith("-")) {
				paths.push(arg);
			}
		}
		if (paths.length === 0) {
			ctx.writeStderr("mkdir: missing operand\n");
			return 1;
		}
		let exitCode = 0;
		for (const path of paths) {
			try {
				ctx.fs.mkdir(path, recursive);
			} catch (error) {
				exitCode = this.reportFsError(ctx, "mkdir", path, error);
			}
		}
		return exitCode;
	}

	private rm(ctx: ProcessContext, argv: readonly string[]): number {
		let force = false;
		let recursive = false;
		const paths: string[] = [];
		for (const arg of argv) {
			if (arg.startsWith("-") && arg.length > 1) {
				if (arg.includes("f")) {
					force = true;
				}
				if (arg.includes("r") || arg.includes("R")) {
					recursive = true;
				}
			} else {
				paths.push(arg);
			}
		}
		let exitCode = 0;
		for (const path of paths) {
			try {
				if (!ctx.fs.exists(path)) {
					if (!force) {
						ctx.writeStderr(`rm: can't remove '${path}': No such file or directory\n`);
						exitCode = 1;
					}
					continue;
				}
				if (ctx.fs.isDirectory(path) && !recursive) {
					ctx.writeStderr(`rm: '${path}' is a directory\n`);
					exitCode = 1;
					continue;
				}
				ctx.fs.delete(path, recursive);
			} catch (error) {
				exitCode = this.reportFsError(ctx, "rm", path, error);
			}
		}
		return exitCode;
	}

	private env(ctx: ProcessContext, argv: readonly string[]): number {
		if (argv.length > 0) {
			ctx.writeStderr("env: unsupported arguments\n");
			return 125;
		}
		this.writeEnvironment(ctx);
		return 0;
	}

	private printenv(ctx: ProcessContext, argv: readonly string[]): number {
		if (argv.length === 0) {
			this.writeEnvironment(ctx);
			return 0;
		}

		let missing = false;
		for (const name of argv) {
			const value = ctx.env.get(name);
			if (value === undefined) {
				missing = true;
				continue;
			}
			ctx.writeStdout(`${value}\n`);
		}
		return missing ? 1 : 0;
	}

	private writeEnvironment(ctx: ProcessContext): void {
		for (const [name, value] of ctx.env) {
			ctx.writeStdout(`${name}=${value}\n`);
		}
	}

	private async shell(ctx: ProcessContext, argv: readonly string[]): Promise<number> {
		if (argv[0] !== "-c" || argv[1] === undefined) {
			ctx.writeStderr("sh: unsupported arguments\n");
			return 2;
		}
		const expanded = expandShellVars(argv[1], ctx.env);
		const clauses = splitShellClauses(expanded);
		let lastExit = 0;
		for (const clause of clauses) {
			if (clause.op === "&&" && lastExit !== 0) {
				continue;
			}
			if (clause.op === "||" && lastExit === 0) {
				continue;
			}
			lastExit = await this.runShellSimpleCommand(ctx, clause.cmd);
		}
		return lastExit;
	}

	private async runShellSimpleCommand(ctx: ProcessContext, rawCmd: string): Promise<number> {
		const tokens = tokenizeShellSimple(rawCmd);
		if (tokens.length === 0) {
			return 0;
		}
		const argv: string[] = [];
		let redirectTarget: string | undefined;
		let redirectAppend = false;
		for (let i = 0; i < tokens.length; i++) {
			const tok = tokens[i] ?? "";
			if (tok === ">" || tok === ">>") {
				const target = tokens[i + 1];
				if (!target) {
					ctx.writeStderr("sh: syntax error near unexpected token `newline'\n");
					return 2;
				}
				redirectTarget = target;
				redirectAppend = tok === ">>";
				i++;
				continue;
			}
			argv.push(tok);
		}
		if (!redirectTarget) {
			return await this.exec(ctx, argv);
		}
		let capturedStdout = "";
		const proxyCtx = new Proxy(ctx, {
			get(target, prop, receiver) {
				if (prop === "writeStdout") {
					return (chunk: string) => {
						capturedStdout += chunk;
					};
				}
				const value = Reflect.get(target, prop, receiver);
				return typeof value === "function" ? value.bind(target) : value;
			},
		});
		const code = await this.exec(proxyCtx, argv);
		try {
			if (redirectAppend) {
				ctx.fs.append(redirectTarget, capturedStdout);
			} else {
				ctx.fs.write(redirectTarget, capturedStdout);
			}
		} catch (error) {
			return this.reportFsError(ctx, "sh", redirectTarget, error);
		}
		return code;
	}

	private async sleep(ctx: ProcessContext, argv: readonly string[]): Promise<number> {
		const seconds = Number(argv[0] ?? "0");
		if (!Number.isFinite(seconds)) {
			return 1;
		}
		await ctx.sleep(seconds * 1000);
		return 0;
	}

	private test(ctx: ProcessContext, argv: readonly string[]): number {
		let negated = false;
		let args = argv;
		if (args[0] === "!") {
			negated = true;
			args = args.slice(1);
		}
		const invert = (ok: boolean): number => ((negated ? !ok : ok) ? 0 : 1);
		const flag = args[0];
		const target = args[1];
		if (flag === "-f" && target) {
			return invert(ctx.fs.isFile(target));
		}
		if (flag === "-d" && target) {
			return invert(ctx.fs.isDirectory(target));
		}
		if (flag === "-e" && target) {
			return invert(ctx.fs.exists(target));
		}
		if (flag === "-s" && target) {
			const content = ctx.fs.read(target);
			return invert(content !== undefined && content.length > 0);
		}
		return 2;
	}

	private touch(ctx: ProcessContext, argv: readonly string[]): number {
		let exitCode = 0;
		for (const path of argv) {
			try {
				if (ctx.fs.isFile(path)) {
					const existing = ctx.fs.read(path) ?? "";
					ctx.fs.write(path, existing);
				} else {
					ctx.fs.write(path, "");
				}
			} catch (error) {
				exitCode = this.reportFsError(ctx, "touch", path, error);
			}
		}
		return exitCode;
	}

	private reportFsError(ctx: ProcessContext, cmd: string, path: string, error: unknown): number {
		if (error instanceof ReadOnlyFileSystemError) {
			ctx.writeStderr(`${cmd}: cannot modify '${path}': Read-only file system\n`);
			return 1;
		}
		if (error instanceof FileSystemError) {
			ctx.writeStderr(`${cmd}: '${path}': ${error.message}\n`);
			return 1;
		}
		ctx.writeStderr(
			`${cmd}: '${path}': ${error instanceof Error ? error.message : String(error)}\n`,
		);
		return 1;
	}
}

interface ShellClause {
	op: ";" | "&&" | "||";
	cmd: string;
}

function expandShellVars(input: string, env: ReadonlyMap<string, string>): string {
	let out = "";
	let quote: "'" | '"' | undefined;
	for (let i = 0; i < input.length; i++) {
		const ch = input[i] ?? "";
		if (quote === "'") {
			if (ch === "'") {
				quote = undefined;
			}
			out += ch;
			continue;
		}
		if (ch === "'" && !quote) {
			quote = "'";
			out += ch;
			continue;
		}
		if (ch === '"') {
			quote = quote === '"' ? undefined : '"';
			out += ch;
			continue;
		}
		if (ch === "$") {
			if (input[i + 1] === "{") {
				const close = input.indexOf("}", i + 2);
				if (close !== -1) {
					const name = input.slice(i + 2, close);
					out += env.get(name) ?? "";
					i = close;
					continue;
				}
			}
			const match = /^[A-Za-z_][A-Za-z0-9_]*/.exec(input.slice(i + 1));
			if (match) {
				out += env.get(match[0]) ?? "";
				i += match[0].length;
				continue;
			}
		}
		out += ch;
	}
	return out;
}

function splitShellClauses(command: string): ShellClause[] {
	const clauses: ShellClause[] = [];
	let current = "";
	let nextOp: ";" | "&&" | "||" = ";";
	let quote: "'" | '"' | undefined;
	for (let i = 0; i < command.length; i++) {
		const ch = command[i] ?? "";
		if (quote) {
			if (ch === quote) {
				quote = undefined;
			}
			current += ch;
			continue;
		}
		if (ch === "'" || ch === '"') {
			quote = ch;
			current += ch;
			continue;
		}
		if (ch === "&" && command[i + 1] === "&") {
			if (current.trim()) {
				clauses.push({ op: nextOp, cmd: current.trim() });
			}
			current = "";
			nextOp = "&&";
			i++;
			continue;
		}
		if (ch === "|" && command[i + 1] === "|") {
			if (current.trim()) {
				clauses.push({ op: nextOp, cmd: current.trim() });
			}
			current = "";
			nextOp = "||";
			i++;
			continue;
		}
		if (ch === ";" || ch === "\n") {
			if (current.trim()) {
				clauses.push({ op: nextOp, cmd: current.trim() });
			}
			current = "";
			nextOp = ";";
			continue;
		}
		current += ch;
	}
	if (current.trim()) {
		clauses.push({ op: nextOp, cmd: current.trim() });
	}
	return clauses;
}

function tokenizeShellSimple(command: string): string[] {
	const tokens: string[] = [];
	let current = "";
	let quote: "'" | '"' | undefined;
	for (let i = 0; i < command.length; i++) {
		const ch = command[i] ?? "";
		if (quote) {
			if (ch === quote) {
				quote = undefined;
			} else {
				current += ch;
			}
			continue;
		}
		if (ch === "'" || ch === '"') {
			quote = ch;
			continue;
		}
		if (ch === ">") {
			if (current) {
				tokens.push(current);
				current = "";
			}
			if (command[i + 1] === ">") {
				tokens.push(">>");
				i++;
			} else {
				tokens.push(">");
			}
			continue;
		}
		if (/\s/.test(ch)) {
			if (current) {
				tokens.push(current);
				current = "";
			}
			continue;
		}
		current += ch;
	}
	if (current) {
		tokens.push(current);
	}
	return tokens;
}
