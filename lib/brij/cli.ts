import { spawn } from "node:child_process";
import { unlinkSync } from "node:fs";
import type { Args, Ctx } from "nosedive-core";
import { BrijError, heroDir, pidAlive, readText } from "./hero.ts";
import { restart } from "./restart.ts";
import { holderFile, readHolder, serve, tokenFile } from "./server.ts";

// brij's actions (decision brij-action-surface: split JSON actions, none of `nosedive bridge`'s flags kept): each prints
// one line of JSON, `{"ok":true,...}`, or `{"ok":false,"error","code","status"}` with exit code 1. `brij:serve` starts
// brij detached (decision brij-lifetime: it runs across agent sessions until `brij:stop` or a restart of the machine).

/** A failure already printed as JSON: nosedive only turns it into exit code 1. */
export class BrijFailed extends Error {}

export function failure(error: unknown): { ok: false; error: string; code: string; status: number } {
	const e = error as Partial<BrijError> & Error;
	return { ok: false, error: e?.message ?? String(error), code: typeof e?.code === "string" ? e.code : "failed", status: typeof e?.status === "number" ? e.status : 500 };
}

/** Runs one action and prints its answer as one line of JSON; a failure prints the failure line, then throws. */
export async function cli(run: () => Promise<Record<string, unknown>>, ctx: Ctx): Promise<void> {
	try {
		ctx.out(JSON.stringify({ ok: true, ...(await run()) }));
	} catch (error) {
		const failed = failure(error);
		ctx.out(JSON.stringify(failed));
		throw new BrijFailed(failed.error);
	}
}

const portOf = (args: Args): number | undefined => {
	const v = args.port;
	if (v === undefined || v === false) return undefined;
	if (typeof v !== "string" || !/^\d+$/.test(v) || Number(v) > 65535) throw new BrijError(`brij: --port takes a number, not ${String(v)}`, "invalid");
	return Number(v);
};

/** What a failed start said, for its error: the line naming the error (node ends with its own version line), else the last. */
export function errorLine(stderr: string): string {
	const lines = stderr.trim().split("\n").map((l) => l.trim()).filter(Boolean);
	const line = [...lines].reverse().find((l) => /^\w*(Error|Exception)\b|^error\b|^brij:/i.test(l)) ?? lines.filter((l) => !/^Node\.js v\d/.test(l)).pop();
	return line ? `: ${line}` : "";
}

/** Brij's link: its port and the hero's token, when there is one. */
export function link(main: string, port: number): string {
	const token = readText(tokenFile(main))?.trim();
	return `http://localhost:${port}/${token ? `?t=${token}` : ""}`;
}

/** What runs a detached brij: this nosedive again, as `brij:serve --foreground`, in the hero. */
export type Launch = { command: string; args: string[] };
export function selfLaunch(port?: number): Launch {
	return { command: process.execPath, args: [...process.execArgv, process.argv[1]!, "brij:serve", "--foreground", ...(port === undefined ? [] : ["--port", String(port)])] };
}

/**
 * Starts brij detached, unless one runs for the hero already (then it says so, with its link): spawns `launch` in its own
 * session, waits for the first JSON line it prints (its link, once it listens), and leaves it running.
 */
export async function start(main: string, opts: { port?: number; launch?: Launch; timeoutMs?: number } = {}): Promise<Record<string, unknown>> {
	const held = readHolder(main);
	if (held && pidAlive(held.pid)) return { running: true, started: false, url: link(main, held.port), port: held.port, pid: held.pid, since: held.since, version: held.version };
	const launch = opts.launch ?? selfLaunch(opts.port);
	const child = spawn(launch.command, launch.args, { cwd: main, env: { ...process.env, NOSEDIVE_HERO: main, BRIJ_DETACHED: "1" }, detached: true, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
	let stdout = "";
	let stderr = "";
	const ready = await new Promise<Record<string, unknown>>((done, fail) => {
		const timer = setTimeout(() => {
			child.kill();
			fail(new BrijError(`brij: it didn't start within ${Math.round((opts.timeoutMs ?? 30_000) / 1000)} s${errorLine(stderr)}`, "failed", 500));
		}, opts.timeoutMs ?? 30_000);
		child.stdout!.on("data", (d) => {
			stdout += d;
			for (const line of stdout.split("\n").slice(0, -1)) {
				let v: Record<string, unknown> | null = null;
				try {
					v = JSON.parse(line);
				} catch {
					continue;
				}
				if (!v || typeof v.ok !== "boolean") continue;
				clearTimeout(timer);
				if (v.ok) done(v);
				else fail(new BrijError(String(v.error ?? "brij didn't start"), String(v.code ?? "failed"), Number(v.status) || 500));
				return;
			}
		});
		child.stderr!.on("data", (d) => (stderr += d));
		child.on("error", (e) => {
			clearTimeout(timer);
			fail(new BrijError(`brij: can't start ${launch.command}: ${e.message}`, "failed", 500));
		});
		child.on("exit", (code) => {
			clearTimeout(timer);
			fail(new BrijError(`brij: it exited (code ${code}) before it served${errorLine(stderr)}`, "failed", 500));
		});
	});
	// It runs on alone: nothing of this process keeps it, or waits for it.
	child.stdout!.destroy();
	child.stderr!.destroy();
	child.removeAllListeners("exit");
	child.unref();
	const { ok: _ok, ...info } = ready;
	return { running: true, started: true, ...info };
}

/**
 * Runs brij in this process until it is stopped (SIGTERM, Ctrl+C, `brij:stop`): prints its link as one JSON line once it
 * listens. Started detached (`BRIJ_DETACHED`), it prints nothing more: whoever read that line is gone.
 */
export async function foreground(main: string, opts: { port?: number; out: (l: string) => void; err: (l: string) => void; detached?: boolean }): Promise<void> {
	let quiet = false;
	const served = await serve({ cwd: main, port: opts.port, out: (l) => !quiet && opts.out(l), err: (l) => !quiet && opts.err(l) });
	opts.out(JSON.stringify({ ok: true, url: served.url, port: served.port, pid: served.pid, since: served.since, version: served.version?.hash ?? null }));
	if (opts.detached) {
		quiet = true;
		process.stdout.on("error", () => {});
		process.stderr.on("error", () => {});
	}
	await served.done;
}

/** Stops the hero's brij, if one runs: SIGTERM, then waits for it to go (10 s). A stale record is removed. */
export async function stop(main: string, opts: { timeoutMs?: number } = {}): Promise<Record<string, unknown>> {
	const held = readHolder(main);
	if (!held || !pidAlive(held.pid)) {
		if (held) {
			try {
				unlinkSync(holderFile(main));
			} catch {}
		}
		return { stopped: false, running: false, ...(held ? { stale: held.pid } : {}), why: "brij isn't running for this hero" };
	}
	try {
		process.kill(held.pid, "SIGTERM");
	} catch (e) {
		throw new BrijError(`brij: can't stop pid ${held.pid}: ${(e as Error).message}`, "failed", 500);
	}
	const until = Date.now() + (opts.timeoutMs ?? 10_000);
	while (pidAlive(held.pid) && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
	if (pidAlive(held.pid)) throw new BrijError(`brij: pid ${held.pid} is still running ${Math.round((opts.timeoutMs ?? 10_000) / 1000)} s after SIGTERM`, "still-running", 500);
	return { stopped: true, running: false, pid: held.pid, port: held.port, since: held.since };
}

/** Whether brij runs for the hero: its pid, port, link, since and version. */
export function status(main: string): Record<string, unknown> {
	const held = readHolder(main);
	if (!held || !pidAlive(held.pid)) return { running: false, ...(held ? { stale: held.pid } : {}) };
	return { running: true, url: link(main, held.port), port: held.port, pid: held.pid, since: held.since, version: held.version };
}

export const serveAction = (args: Args, ctx: Ctx) => cli(async () => start(heroDir(ctx.cwd), { port: portOf(args) }), ctx);
export const stopAction = (_args: Args, ctx: Ctx) => cli(async () => stop(heroDir(ctx.cwd)), ctx);
export const restartAction = (args: Args, ctx: Ctx) =>
	cli(async () => {
		const seconds = args.timeout;
		if (seconds !== undefined && (typeof seconds !== "string" || !/^\d+$/.test(seconds) || Number(seconds) < 1)) throw new BrijError(`brij: --timeout takes whole seconds, not ${String(seconds)}`, "invalid");
		const checkout = args.checkout;
		if (checkout !== undefined && (typeof checkout !== "string" || !checkout)) throw new BrijError("brij: --checkout takes a directory", "invalid");
		return restart(heroDir(ctx.cwd), { checkout, port: portOf(args), timeoutSeconds: seconds === undefined ? undefined : Number(seconds), dryRun: args.dryRun === true });
	}, ctx);
export const statusAction = (_args: Args, ctx: Ctx) => cli(async () => status(heroDir(ctx.cwd)), ctx);
export async function foregroundAction(args: Args, ctx: Ctx): Promise<void> {
	let main: string;
	let port: number | undefined;
	try {
		main = heroDir(ctx.cwd);
		port = portOf(args);
	} catch (error) {
		const failed = failure(error);
		ctx.out(JSON.stringify(failed));
		throw new BrijFailed(failed.error);
	}
	try {
		await foreground(main, { port, out: ctx.out, err: ctx.err, detached: process.env.BRIJ_DETACHED === "1" });
	} catch (error) {
		const failed = failure(error);
		ctx.out(JSON.stringify(failed));
		throw new BrijFailed(failed.error);
	}
}
