import { existsSync, readdirSync, readFileSync, realpathSync, unlinkSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { type Launch, link, selfLaunch, start } from "./cli.ts";
import { BrijError, git, pidAlive, readText } from "./hero.ts";
import { capeSources, holderFile, readHolder, tokenFile } from "./server.ts";

// brij:restart: stops the hero's brij and the katy:rpc processes it started, then starts it again on the same port and
// token, on the same checkout or another, and waits until its rpc serves. It finds brij's pid in brij's own record
// (`serve.json`), never by name, and the rpc by the `KATY_APP_PID` brij gives it (every layer of a launcher inherits it).

/** What restart asks of the machine's processes: a seam, so a test can run it on a table of its own. */
export type Procs = {
	list(): number[];
	alive(pid: number): boolean;
	/** The process's command line, or null when it can't be read. */
	cmdline(pid: number): string | null;
	cwd(pid: number): string | null;
	/** One variable of the process's environment, null when unset or unreadable. */
	env(pid: number, key: string): string | null;
	signal(pid: number, signal: NodeJS.Signals): void;
};

/** The process table of Linux's `/proc`; elsewhere restart can't tell whose a process is, so it refuses (`unsupported`). */
export const procfs: Procs = {
	list: () => {
		try {
			return readdirSync("/proc").filter((n) => /^\d+$/.test(n)).map(Number);
		} catch {
			throw new BrijError("brij: restart reads /proc to tell brij's processes from others, and this system has none", "unsupported", 501);
		}
	},
	alive: pidAlive,
	cmdline: (pid) => {
		try {
			return readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").join(" ").trim();
		} catch {
			return null;
		}
	},
	cwd: (pid) => {
		try {
			return realpathSync(`/proc/${pid}/cwd`);
		} catch {
			return null;
		}
	},
	env: (pid, key) => {
		try {
			const line = readFileSync(`/proc/${pid}/environ`, "utf8").split("\0").find((l) => l.startsWith(`${key}=`));
			return line === undefined ? null : line.slice(key.length + 1);
		} catch {
			return null;
		}
	},
	signal: (pid, signal) => {
		try {
			process.kill(pid, signal);
		} catch {}
	},
};

const real = (p: string): string => {
	try {
		return realpathSync(p);
	} catch {
		return resolve(p);
	}
};

/** Whether `pid` is a brij of this hero: its command line runs brij's serve, and its working directory is the hero's. */
export function isHeroBrij(procs: Procs, pid: number, main: string): boolean {
	const cmd = procs.cmdline(pid) ?? "";
	return /\bbrij:serve\b|serve-main\.ts/.test(cmd) && procs.cwd(pid) === real(main);
}

/** The katy:rpc processes brij `appPid` started in this hero (and what they started): marked with its pid and the hero. */
export function rpcOf(procs: Procs, appPid: number, main: string): number[] {
	return procs.list().filter((p) => p !== appPid && p !== process.pid && procs.env(p, "KATY_APP_PID") === String(appPid) && real(procs.env(p, "NOSEDIVE_HERO") ?? "") === real(main));
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitGone(procs: Procs, pids: number[], ms: number): Promise<number[]> {
	const end = Date.now() + ms;
	let left = pids.filter((p) => procs.alive(p));
	while (left.length && Date.now() < end) {
		await sleep(100);
		left = left.filter((p) => procs.alive(p));
	}
	return left;
}

/** Whether `dir` is a checkout of brij's repo that can serve. */
function checkoutOf(dir: string): string {
	const d = real(isAbsolute(dir) ? dir : resolve(dir));
	let name: unknown;
	try {
		name = JSON.parse(readFileSync(join(d, "package.json"), "utf8")).name;
	} catch {}
	if (name !== "nosedive-brij" || !existsSync(join(d, "lib", "brij", "serve-main.ts"))) throw new BrijError(`brij: ${dir} is not a checkout of brij's repo (no nosedive-brij package with lib/brij/serve-main.ts)`, "not-brij", 400);
	return d;
}

/** What starts brij on `checkout`: that checkout's `serve-main.ts`, or with none (null) this nosedive's own build of the cape. */
function launchOn(checkout: string | null, port?: number): Launch {
	if (checkout === null) return selfLaunch(port);
	return { command: process.execPath, args: [join(checkout, "lib", "brij", "serve-main.ts"), ...(port === undefined ? [] : ["--port", String(port)])] };
}

/** brij's own `/api/state` (behind the token): its presence and whether its katy:rpc serves; null when it doesn't answer. */
export type State = { presence: string | null; rpc: string | null };
export async function readState(main: string, port: number): Promise<State | null> {
	try {
		const token = readText(tokenFile(main))?.trim() ?? "";
		const res = await fetch(`http://localhost:${port}/api/state`, { headers: { "x-brij-token": token }, signal: AbortSignal.timeout(3000) });
		if (!res.ok) return null;
		const b = ((await res.json()) as { brij?: { presence?: { presence?: string } | null; conversation?: { state?: string } } }).brij;
		return { presence: b?.presence?.presence ?? null, rpc: b?.conversation?.state ?? null };
	} catch {
		return null;
	}
}

export type RestartOpts = { checkout?: string; port?: number; timeoutSeconds?: number; dryRun?: boolean; graceMs?: number; procs?: Procs; state?: (port: number) => Promise<State | null>; launch?: (checkout: string | null, port?: number) => Launch };

export async function restart(main: string, opts: RestartOpts = {}): Promise<Record<string, unknown>> {
	const procs = opts.procs ?? procfs;
	const timeoutMs = (opts.timeoutSeconds ?? 60) * 1000;
	const state = opts.state ?? ((port: number) => readState(main, port));
	const launchFor = opts.launch ?? launchOn;
	const held = readHolder(main);
	const running = held !== null && procs.alive(held.pid);

	let heldCheckout: string | null = null;
	try {
		heldCheckout = held?.checkout ? checkoutOf(held.checkout) : null;
	} catch {}
	const target = opts.checkout !== undefined ? checkoutOf(opts.checkout) : heldCheckout;
	const port = opts.port ?? held?.port;

	if (running && !isHeroBrij(procs, held.pid, main)) throw new BrijError(`brij: pid ${held.pid} in brij's record is not a brij of this hero (its command line or working directory isn't), so it is left alone; fix or remove ${holderFile(main)} by hand`, "not-brij", 409);
	if (running && (await state(held.port))?.presence === "stop") throw new BrijError("brij: the pilot's presence is stop, which holds back every restart; it waits for the pilot to lift it", "stopped", 409);

	// What goes: brij and what it started; a dead brij's record is stale, but the rpc it left behind (a brij that was killed) still holds katy's slot.
	const previous = held ? { pid: held.pid, port: held.port, checkout: held.checkout ?? null, ...(running ? {} : { stale: true }) } : null;
	const doomed = held ? [...(running ? [held.pid] : []), ...rpcOf(procs, held.pid, main)] : [];
	// A built cape has no checkout of its own to name: its source's is the one reported.
	const shown = target ?? capeSources(main).find((d) => existsSync(d)) ?? null;
	const dirty = shown !== null && git(shown, "status", "--porcelain").out !== "";
	const where = { checkout: target, branch: shown && (git(shown, "rev-parse", "--abbrev-ref", "HEAD").out || null), sha: shown && (git(shown, "rev-parse", "HEAD").out || null), ...(dirty ? { dirty: true } : {}) };
	if (opts.dryRun) return { dryRun: true, previous, wouldStop: doomed, port: port ?? null, ...where };

	const stopped: number[] = [];
	if (held) {
		if (running) {
			procs.signal(held.pid, "SIGTERM");
			// brij waits for its rpc (8 s grace, then its group): one that can't act on that (stopped, say) holds brij up, so after `graceMs` (12 s) it is killed.
			if ((await waitGone(procs, [held.pid], opts.graceMs ?? 12_000)).length) for (const p of rpcOf(procs, held.pid, main)) procs.signal(p, "SIGKILL");
			if ((await waitGone(procs, [held.pid], 10_000)).length) throw new BrijError(`brij: pid ${held.pid} is still running after SIGTERM; nothing else was stopped or started`, "still-running", 500);
			stopped.push(held.pid);
		}
		// An older brij doesn't stop its rpc's group, and a killed one can't: whatever carries its mark goes now, SIGKILL after a grace.
		const rest = rpcOf(procs, held.pid, main);
		for (const p of rest) procs.signal(p, "SIGTERM");
		for (const p of await waitGone(procs, rest, 8000)) procs.signal(p, "SIGKILL");
		const stuck = await waitGone(procs, rest, 3000);
		if (stuck.length) throw new BrijError(`brij: katy:rpc pid ${stuck.join(", ")} would not stop; brij was not started`, "still-running", 500);
		stopped.push(...new Set([...doomed.filter((p) => p !== held.pid), ...rest]));
		if (readHolder(main)?.pid === held.pid) {
			try {
				unlinkSync(holderFile(main));
			} catch {}
		}
	}

	let started: Record<string, unknown>;
	try {
		started = await start(main, { port, launch: launchFor(target, port), timeoutMs });
	} catch (e) {
		// It stays down no longer than it must: the checkout it ran on starts again, when that is not the one that failed.
		const was = heldCheckout ?? "its cape build";
		const back = previous && heldCheckout !== target ? await start(main, { port, launch: launchFor(heldCheckout, port), timeoutMs }).then(() => `brij runs again on ${was}`, () => `it could not start again on ${was} either`) : "brij is not running";
		throw new BrijError(`${(e as Error).message}; ${back}. Previous: ${JSON.stringify(previous)}`, (e as BrijError).code ?? "failed", 500);
	}

	// Its rpc serves once brij says so; a hero without the katy cape never will.
	const newPort = Number(started.port);
	const end = Date.now() + timeoutMs;
	let rpc: string | null = null;
	while (Date.now() < end) {
		rpc = (await state(newPort))?.rpc ?? null;
		if (rpc === "ready" || rpc === "missing") break;
		await sleep(250);
	}
	if (rpc !== "ready") throw new BrijError(`brij: it runs again (pid ${started.pid}, port ${newPort}) but its katy:rpc is ${rpc ?? "not answering"}${rpc === "missing" ? " (the hero has no katy cape)" : ` after ${Math.round(timeoutMs / 1000)} s`}`, "not-connected", 500);
	return { url: link(main, newPort), port: newPort, pid: started.pid, previous, stopped, ...where, connected: true };
}

