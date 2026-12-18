import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync, unlinkSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { type Launch, link, selfLaunch, start } from "./cli.ts";
import { BrijError, git, mainCheckout, pidAlive, readText, startTicks } from "./hero.ts";
import { defaultLaunch, whyNoReady } from "./katy.ts";
import { capeSources, holderFile, readHolder, tokenFile } from "./server.ts";

// brij:restart: stops the hero's brij and the katy:rpc processes it started, then starts it again on the same port and
// token, on the same checkout or another, and waits until its rpc serves. It finds brij's pid in brij's own record
// (`serve.json`), never by name, and the rpc by the `KATY_APP_PID` brij gives it (every layer of a launcher inherits it);
// a brij from before that mark (#43) is matched by its rpc's `katy:rpc --app brij` and the hero.

/** What restart asks of the machine's processes: a seam, so a test can run it on a table of its own. */
export type Procs = {
	list(): number[];
	alive(pid: number): boolean;
	/** The process's argv, or null when it can't be read. */
	argv(pid: number): string[] | null;
	/** When the process started, in clock ticks after boot (`/proc/<pid>/stat` field 22), or null when it can't be read. */
	ticks(pid: number): number | null;
	/** When the process started (ms since the epoch, from its ticks and the boot time), or null when it can't be read. */
	started(pid: number): number | null;
	cwd(pid: number): string | null;
	/** One variable of the process's environment, null when unset or unreadable. */
	env(pid: number, key: string): string | null;
	signal(pid: number, signal: NodeJS.Signals): void;
};

/** Linux's USER_HZ, what /proc counts start times in (100 on every architecture node runs on). */
const CLOCK_TICKS = 100;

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
	argv: (pid) => {
		try {
			return readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").filter(Boolean);
		} catch {
			return null;
		}
	},
	ticks: (pid) => startTicks(pid),
	started: (pid) => {
		try {
			const ticks = startTicks(pid);
			const boot = Number(/^btime (\d+)$/m.exec(readFileSync("/proc/stat", "utf8"))?.[1]);
			return ticks !== null && boot ? boot * 1000 + (ticks * 1000) / CLOCK_TICKS : null;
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

/** Whether `dir` (a process's cwd or NOSEDIVE_HERO) is in the hero whose main checkout is `main`. */
function inHero(dir: string | null, main: string): boolean {
	if (!dir) return false;
	try {
		return real(mainCheckout(dir)) === real(main);
	} catch {
		return false;
	}
}

/** How far a record with no `startTicks` (an older brij's) may be from when its pid started, by the wall clock. */
const LOOSE_START_MS = 10 * 60_000;

/**
 * Whether `pid` is the brij `held` records for this hero: node runs brij's serve (`brij:serve --foreground`, or a
 * `lib/brij/serve-main.ts`), its working directory or its `NOSEDIVE_HERO` is in the hero, and it is the process the
 * record names: the same start time (`startTicks`, exact), or for an older record, one within 10 minutes of its `since`.
 */
export function isHeroBrij(procs: Procs, held: { pid: number; since: string; startTicks?: number }, main: string): boolean {
	const argv = procs.argv(held.pid) ?? [];
	// node itself runs it (argv[0]), so another program quoting brij's words (a grep, an editor) is not taken for it.
	const serves = /(^|[\\/])node(\.exe)?$/.test(argv[0] ?? "") && argv.some((a, i) => (a === "brij:serve" && argv[i + 1] === "--foreground") || /(^|[\\/])lib[\\/]brij[\\/]serve-main\.ts$/.test(a));
	if (!serves || !(inHero(procs.cwd(held.pid), main) || inHero(procs.env(held.pid, "NOSEDIVE_HERO"), main))) return false;
	if (typeof held.startTicks === "number") return procs.ticks(held.pid) === held.startTicks;
	const started = procs.started(held.pid);
	const since = Date.parse(held.since);
	return started !== null && Number.isFinite(since) && Math.abs(started - since) <= LOOSE_START_MS;
}

/** Whether `argv` runs katy:rpc (`katy:rpc`, or katy's `rpc-main.ts`) for brij: `--app` then `brij` after it, as tokens. */
const brijRpcArgv = (argv: string[]) => {
	const at = argv.findIndex((a) => a === "katy:rpc" || /(^|[\\/])rpc-main\.ts$/.test(a));
	return at >= 0 && argv.some((a, i) => i > at && a === "--app" && argv[i + 1] === "brij");
};

/**
 * The katy:rpc processes brij `appPid` started in this hero (and what they started): marked with its pid and the hero;
 * or, unmarked (a brij from before #43), a `katy:rpc --app brij` of the hero.
 */
export function rpcOf(procs: Procs, appPid: number, main: string): number[] {
	return procs.list().filter((p) => {
		if (p === appPid || p === process.pid) return false;
		// brij sets NOSEDIVE_HERO for its rpc (before #43 too): none, or an environment restart can't read, is not ours.
		const hero = procs.env(p, "NOSEDIVE_HERO");
		if (hero === null || real(hero) !== real(main)) return false;
		const mark = procs.env(p, "KATY_APP_PID");
		if (mark !== null) return mark === String(appPid);
		return brijRpcArgv(procs.argv(p) ?? []);
	});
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

/** brij's own `/api/state` (behind the token): whether its katy:rpc serves; null when it doesn't answer. */
export type State = { rpc: string | null };
export async function readState(main: string, port: number): Promise<State | null> {
	try {
		const token = readText(tokenFile(main))?.trim() ?? "";
		const res = await fetch(`http://localhost:${port}/api/state`, { headers: { "x-brij-token": token }, signal: AbortSignal.timeout(3000) });
		if (!res.ok) return null;
		const b = ((await res.json()) as { brij?: { conversation?: { state?: string } } }).brij;
		return { rpc: b?.conversation?.state ?? null };
	} catch {
		return null;
	}
}

/**
 * The pilot's presence as katy holds it (`katy:presence`, over a katy:rpc of restart's own, not brij's): `none` when the
 * hero doesn't wear katy; it throws (`presence-unknown`) when katy can't say, so a restart never runs on a guess.
 */
export async function readPresence(main: string, timeoutMs = 30_000): Promise<string> {
	const fail = (why: string) => new BrijError(`brij: can't read the pilot's presence from katy (${why}), so brij is not restarted`, "presence-unknown", 503);
	const launch = defaultLaunch();
	const env: NodeJS.ProcessEnv = { ...process.env, NOSEDIVE_HERO: main };
	delete env.KATY_APP_PID;
	return new Promise((done, reject) => {
		let proc: ReturnType<typeof spawn>;
		try {
			proc = spawn(launch.command, launch.args, { cwd: main, env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true, shell: launch.shell ?? false });
		} catch (e) {
			return reject(fail((e as Error).message));
		}
		let out = "";
		let asked = false;
		let settled = false;
		const end = (e: Error | null, v?: string) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			proc.stdin?.end();
			if (e) {
				try {
					proc.kill();
				} catch {}
				reject(e);
			} else done(v!);
		};
		const timer = setTimeout(() => end(fail(`no answer within ${Math.round(timeoutMs / 1000)} s`)), timeoutMs);
		proc.on("error", (e) => end(fail(e.message)));
		proc.stderr!.on("data", (d) => (out += d));
		proc.stdout!.on("data", (d) => {
			out += d;
			for (const line of out.split("\n")) {
				let m: Record<string, any>;
				try {
					m = JSON.parse(line);
				} catch {
					continue;
				}
				if (m.event === "ready" && !asked) {
					asked = true;
					proc.stdin!.write(`${JSON.stringify({ id: 1, method: "presence", params: {} })}\n`);
				} else if (m.id === 1) {
					const p = m.result?.presence?.presence;
					return m.ok && typeof p === "string" ? end(null, p) : end(fail(m.error ?? "no presence in katy's answer"));
				}
			}
		});
		proc.on("close", (code) => {
			const why = whyNoReady(out, code);
			if (/doesn't wear the katy cape/.test(why.why)) return end(null, "none");
			end(fail(why.why));
		});
	});
}

/**
 * Why a restart in Rest is refused, and the ways out: only a running brij is held (#155), so the pilot can reach it to
 * lift Rest; a brij that is down always starts.
 */
export const REST_REFUSAL =
	"brij: the pilot's presence is Rest (stop), which holds back an agent's restart of a running brij. The pilot lifts Rest in brij (Ship or Tidy; `nosedive brij:status` prints its link), or asks for the restart themselves. A brij that is down starts in Rest: `nosedive brij:serve` or `nosedive brij:restart`";

/**
 * `pilot`: the pilot asked for this restart themselves (`--pilot`, which katy passes only on the pilot's own word, such
 * as "join brij" or "restart brij"); it passes in Rest. Without it, Rest holds back the restart of a running brij.
 */
export type RestartOpts = { checkout?: string; port?: number; timeoutSeconds?: number; dryRun?: boolean; pilot?: boolean; graceMs?: number; procs?: Procs; state?: (port: number) => Promise<State | null>; presence?: () => Promise<string>; launch?: (checkout: string | null, port?: number) => Launch };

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

	if (running && !isHeroBrij(procs, held, main)) throw new BrijError(`brij: pid ${held.pid} in brij's record is not a brij of this hero (its command line, working directory or start time isn't), so it is left alone. If it is this hero's brij, \`brij:stop\` stops it; then \`brij:serve\` starts brij again`, "not-brij", 409);
	// Rest holds back an agent's restart of a running brij, read from katy itself: a presence that can't be read refuses
	// (fails closed). A brij that is down always starts, since the pilot leaves Rest only in brij; the pilot's own ask passes.
	if (running && !opts.pilot && (await (opts.presence ?? (() => readPresence(main, timeoutMs)))()) === "stop") throw new BrijError(REST_REFUSAL, "stopped", 409);
	const asked = opts.pilot ? { pilot: true } : {};

	// What goes: brij and what it started; a dead brij's record is stale, but the rpc it left behind (a brij that was killed) still holds katy's slot.
	const previous = held ? { pid: held.pid, port: held.port, checkout: held.checkout ?? null, ...(running ? {} : { stale: true }) } : null;
	const doomed = held ? [...(running ? [held.pid] : []), ...rpcOf(procs, held.pid, main)] : [];
	// A built cape has no checkout of its own to name: its source's is the one reported, when that is a repo of its own
	// (a cape built from a folder of the hero would report the hero's branch, so it reports none).
	const source = target ?? capeSources(main).find((d) => existsSync(d)) ?? null;
	const shown = source !== null && real(git(source, "rev-parse", "--show-toplevel").out || "/nonexistent") === real(source) ? source : null;
	const dirty = shown !== null && git(shown, "status", "--porcelain").out !== "";
	const where = { checkout: target, branch: shown && (git(shown, "rev-parse", "--abbrev-ref", "HEAD").out || null), sha: shown && (git(shown, "rev-parse", "HEAD").out || null), ...(dirty ? { dirty: true } : {}) };
	if (opts.dryRun) return { dryRun: true, previous, wouldStop: doomed, port: port ?? null, ...where, ...asked };

	const stopped: number[] = [];
	if (held) {
		if (running) {
			// Reading the presence may have taken a while: the pid is signalled only if the record and the process are still that brij.
			const now = readHolder(main);
			if (procs.alive(held.pid) && (now?.pid !== held.pid || !isHeroBrij(procs, held, main))) throw new BrijError(`brij: pid ${held.pid} changed while restart read the presence (brij's record or the process is no longer the brij it was); nothing was signalled`, "changed", 409);
			procs.signal(held.pid, "SIGTERM");
			// brij waits for its rpc (8 s grace, then its group): one that can't act on that (stopped, say) holds brij up, so after `graceMs` (12 s) it is killed.
			const killed: number[] = [];
			if ((await waitGone(procs, [held.pid], opts.graceMs ?? 12_000)).length)
				for (const p of rpcOf(procs, held.pid, main)) {
					procs.signal(p, "SIGKILL");
					killed.push(p);
				}
			if ((await waitGone(procs, [held.pid], 10_000)).length) throw new BrijError(`brij: pid ${held.pid} is still running after SIGTERM${killed.length ? ` (its katy:rpc pid ${killed.join(", ")} got SIGKILL)` : ""}; brij was not started again`, "still-running", 500);
			stopped.push(held.pid);
		}
		// An older brij doesn't stop its rpc's group, and a killed one can't: whatever carries its mark goes now, SIGKILL after a grace.
		const rest = rpcOf(procs, held.pid, main);
		for (const p of rest) procs.signal(p, "SIGTERM");
		// Only what still carries the mark: a pid that ended and was reused meanwhile is someone else's.
		const left = await waitGone(procs, rest, 8000);
		const still = new Set(rpcOf(procs, held.pid, main));
		for (const p of left) if (still.has(p)) procs.signal(p, "SIGKILL");
		const stuck = (await waitGone(procs, left.filter((p) => still.has(p)), 3000)).filter((p) => rpcOf(procs, held.pid, main).includes(p));
		if (stuck.length) throw new BrijError(`brij: katy:rpc pid ${stuck.join(", ")} would not stop; brij was not started`, "still-running", 500);
		const reused = left.filter((p) => !still.has(p));
		stopped.push(...new Set([...doomed, ...rest].filter((p) => p !== held.pid && !reused.includes(p))));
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
	return { url: link(main, newPort), port: newPort, pid: started.pid, previous, stopped, ...where, connected: true, ...asked };
}

