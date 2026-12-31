import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";

/** A failure brij reports as JSON: a stable `code` for programs, and an HTTP-like `status`. */
export class BrijError extends Error {
	readonly code: string;
	readonly status: number;
	/** What katy says about a refusal besides its message (where a secret is, never its value). */
	details?: Record<string, unknown>;
	constructor(message: string, code: string, status = 400) {
		super(message);
		this.code = code;
		this.status = status;
	}
}

export function git(cwd: string, ...args: string[]): { ok: boolean; out: string } {
	const res = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8", windowsHide: true });
	return { ok: res.status === 0, out: (res.stdout ?? "").trim() };
}

/** The main checkout of the repo `cwd` is in, so brij started from any worktree serves the one hero. */
export function mainCheckout(cwd: string): string {
	const common = git(cwd, "rev-parse", "--path-format=absolute", "--git-common-dir");
	if (!common.ok) throw new BrijError(`brij: ${cwd} is not in a git checkout. Run brij from the hero's checkout (or set NOSEDIVE_HERO).`, "no-hero");
	const dir = isAbsolute(common.out) ? common.out : resolve(cwd, common.out);
	if (basename(dir) === ".git") return dirname(dir);
	const top = git(cwd, "rev-parse", "--show-toplevel");
	return top.ok ? top.out : cwd;
}

/** The hero brij serves: `NOSEDIVE_HERO` when it names a directory, else `cwd`; its main checkout, which must be seeded. */
export function heroDir(cwd: string, env: NodeJS.ProcessEnv = process.env): string {
	const start = env.NOSEDIVE_HERO && isAbsolute(env.NOSEDIVE_HERO) && existsSync(env.NOSEDIVE_HERO) ? env.NOSEDIVE_HERO : cwd;
	const main = mainCheckout(start);
	if (!existsSync(join(main, ".nosedive", "config.yaml"))) throw new BrijError(`brij: ${main} is not seeded with nosedive (no .nosedive/config.yaml).`, "no-hero");
	return main;
}

export const readText = (file: string): string | null => {
	try {
		return readFileSync(file, "utf8");
	} catch {
		return null;
	}
};

/**
 * When a process started, as Linux counts it: field 22 of `/proc/<pid>/stat` (clock ticks after boot), which no clock
 * step moves; null where there is no /proc.
 */
export function startTicks(pid: number | "self"): number | null {
	try {
		const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
		// After the parenthesised name, which may hold spaces: field 3 is the first.
		const ticks = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19]);
		return Number.isInteger(ticks) ? ticks : null;
	} catch {
		return null;
	}
}

/** Whether a process is alive. */
export function pidAlive(pid: number): boolean {
	if (!Number.isInteger(pid) || pid <= 0) return false;
	try {
		process.kill(pid, 0);
		return true;
	} catch (e) {
		return (e as NodeJS.ErrnoException).code === "EPERM";
	}
}

/** Brij's own folder in the hero: `.nosedive/local/brij/` (gitignored), holding its token, `serve.json` and UI state only. */
export const brijDir = (main: string) => join(main, ".nosedive", "local", "brij");
