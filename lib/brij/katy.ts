import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { dirname, resolve, sep } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { SECRETS, supports } from "./chat.ts";
import { BrijError } from "./hero.ts";
import { heroKey } from "./hero-mode.ts";

// brij's one katy:rpc (katy owns the conversation, not brij): the conversation is katy's, and brij reads and writes
// it only through `katy:rpc --app brij --protocol 1`, katy-rpc 1.0.0's public contract (katy's README, "Apps: katy
// over JSON"). One process for brij's life: restarted with backoff when it dies, ended when brij stops (katy ends it
// too once brij is gone). Every write carries a `key`, so a resend after a restart stores nothing twice.
//
// The rpc runs in a process group of its own, and brij stops the whole group: a launcher (`npx -y nosedive@dev katy:rpc`
// is node, then `sh -c`, then katy's node) adds layers a plain kill of the child doesn't reach, and a katy:rpc left
// running holds brij's slot, so the next brij is refused (`rpc-running`). brij passes its pid as `KATY_APP_PID`, so a katy
// that knows it can tell its app is gone.
//
// Two ways to have no katy, told apart (brij works without katy):
// - no katy session: the rpc sends `ready` with `"katy":{"state":"disconnected"}` and serves everything; what the pilot
//   sends waits in katy's queue for the next katy;
// - no katy cape: `nosedive katy:rpc` fails before any `ready` (nosedive: "no cape katy ..."); brij can't show or keep the
//   conversation, and says how to wear katy.

/** The katy-rpc major brij is built for. */
export const PROTOCOL = "1";
/** The app name brij gives katy: one rpc per app per hero. */
export const APP = "brij";

/** What starts katy:rpc; brij appends `--app brij --protocol 1`. */
export type KatyLaunch = { command: string; args: string[]; shell?: boolean };

/** katy's connection as katy:rpc reports it (`ready`, `changed`). */
export type KatyPresence =
	| { state: "disconnected" }
	| { state: "listening" | "busy" | "stale"; session: string; harness: string; host: string; connectedAt: string; seenAt: string; mode: "chat" | "hook" };

/**
 * Where brij's rpc stands: `starting` (spawned, no `ready` yet, or restarting), `ready`, `missing` (the hero doesn't wear
 * the katy cape, or nosedive isn't there to run it), `refused` (katy refused brij: another major, or another brij's rpc).
 */
export type LinkState = "starting" | "ready" | "missing" | "refused";
/**
 * Stop's wind-down as katy reports it on the pilot's presence (katy-rpc 1.26.37): `winding-down` while subagents still
 * run to a safe point, then `safe` (Safe to switch posted); `thread` is katy's Winding down thread. None from an older katy.
 */
export type WindDown = { state: "winding-down" | "safe"; thread: string; reported: string[]; safeAt: string | null };
/**
 * Each presence's name and one-line meaning as katy words them (`labels` on the presence): Ship (here), Tidy (away) and
 * Rest (stop). None from a katy that sends no presence labels: the page falls back to its own names.
 */
export type PresenceLabels = Record<"here" | "away" | "stop", { name: string; meaning: string }>;
/**
 * The pilot's presence as katy holds it (katy-rpc 1.9.0), stored as here, away (afk) or stop and shown as Ship, Tidy and
 * Rest, with Rest's wind-down and katy's labels.
 */
export type PilotPresence = { presence: "here" | "away" | "stop"; since: string | null; by: string | null; from?: string | null; windDown?: WindDown; labels?: PresenceLabels };

/** Stop's wind-down from what katy sent, or undefined: anything not shaped as one (an older katy sends none). */
export function windDownOf(value: unknown): WindDown | undefined {
	if (!value || typeof value !== "object") return undefined;
	const v = value as Record<string, unknown>;
	if ((v.state !== "winding-down" && v.state !== "safe") || typeof v.thread !== "string" || !/^[A-Za-z0-9_.:-]{1,80}$/.test(v.thread)) return undefined;
	return { state: v.state, thread: v.thread, reported: Array.isArray(v.reported) ? v.reported.filter((n): n is string => typeof n === "string") : [], safeAt: typeof v.safeAt === "string" ? v.safeAt : null };
}

/** katy's labels for the three presences, or undefined: anything not shaped as them (a katy that sends no presence labels). */
export function labelsOf(value: unknown): PresenceLabels | undefined {
	if (!value || typeof value !== "object") return undefined;
	const out: Partial<PresenceLabels> = {};
	for (const key of ["here", "away", "stop"] as const) {
		const l = (value as Record<string, unknown>)[key] as Record<string, unknown> | undefined;
		if (!l || typeof l.name !== "string" || typeof l.meaning !== "string") return undefined;
		const name = l.name.trim().slice(0, 24);
		const meaning = l.meaning.trim().slice(0, 400);
		if (!name || !meaning) return undefined;
		out[key] = { name, meaning };
	}
	return out as PresenceLabels;
}

/** The pilot's presence from a `presence` event or answer (its wind-down and labels only when katy sent them). */
export function pilotOf(m: Record<string, any>): PilotPresence {
	const windDown = windDownOf(m.windDown);
	const labels = labelsOf(m.labels);
	return { presence: m.presence, since: m.since ?? null, by: m.by ?? null, from: m.from ?? null, ...(windDown ? { windDown } : {}), ...(labels ? { labels } : {}) };
}
export type KatyLink = { state: LinkState; why: string | null; presence: KatyPresence | null; version: string | null; hero: { id: string; name: string; title: string | null } | null; pilot?: PilotPresence | null };

/** Whether the rpc runs in its own process group (not on Windows, where there are none to signal). */
const GROUPED = process.platform !== "win32";

/** Signals the rpc's whole process group (the launcher's layers with it); just the child where there are no groups. */
export function signalRpc(proc: ChildProcess, signal: NodeJS.Signals = "SIGTERM"): void {
	if (proc.pid === undefined) return;
	// The group, even once its leader exited: a launcher's children may still run in it.
	if (GROUPED) {
		try {
			process.kill(-proc.pid, signal);
			return;
		} catch {
			// The group is gone already, or never formed: fall back to the child itself.
		}
	}
	try {
		proc.kill(signal);
	} catch {}
}

/**
 * How long brij waits for a refused rpc (`rpc-running`: the last brij's rpc still holds the slot) before it tries again:
 * 1, 2, 4, then every 5 s, so a slot freed a moment later is taken at once, not after the 30 s of a missing cape. Only
 * for `RPC_RUNNING_RETRY_MS`: past that, the slot is held for good (another brij's), and brij says refused and waits 30 s.
 */
export const RPC_RUNNING_RETRY_MS = 60_000;
/** How long brij gives a katy:rpc to finish what's in flight (a state save pushes) once its stdin ended: brij:stop waits 10 s. */
export const STOP_GRACE_MS = 8000;
export function refusedWait(code: string | null, attempt: number): number | null {
	return code === "rpc-running" ? Math.min(5000, 1000 * 2 ** Math.min(Math.max(attempt - 1, 0), 3)) : null;
}

/**
 * How long brij waits before each retry of a call katy refused as busy (its log lock held by another process: `busy`, 503):
 * 100 ms, then 250, 500, 1000 and 2000, each ±25% (`busyWait`), within `BUSY_BUDGET_MS`. The retry is the same call with
 * the same params, a write's key with them, so katy stores it once however many tries it took.
 */
export const BUSY_RETRY_MS = [100, 250, 500, 1000, 2000];
/**
 * How long a busy call is tried for, from its first try, each try's own time counted: katy may wait up to 10 s before it
 * refuses a writer, so a refusal that slow gets no retry. A retry whose wait would end past it isn't made.
 */
export const BUSY_BUDGET_MS = 4500;
/** One retry's wait: `ms` ±25%, so brijs (and pages) refused together don't all come back at once. */
export function busyWait(ms: number, random: () => number = Math.random): number {
	return Math.round(ms * (0.75 + random() * 0.5));
}
/** What brij says when katy stayed busy through its retries: nothing was written, and trying again soon works. */
export const BUSY_NOTE = "Katy is busy for a moment; nothing was sent, try again shortly.";
/** How many busy polls in a row brij takes quietly before it says so once: a lock held that long may be wedged. */
export const BUSY_TICKS_NOTED = 10;
/**
 * A poll's busy ticks: each skipped quietly (`busy()`), but the `BUSY_TICKS_NOTED`th in a row logs one line, once until a
 * tick goes through (`ok()`), so a wedged lock isn't silent forever.
 */
export function busyTicks(log: (line: string) => void, what: string) {
	let run = 0;
	return {
		busy: () => {
			if (++run === BUSY_TICKS_NOTED) log(`brij: katy has been busy for ${BUSY_TICKS_NOTED} ${what} in a row (its log lock held); brij keeps skipping them until it frees`);
		},
		ok: () => void (run = 0),
	};
}
/** Whether katy refused a call only because its log lock was held (`busy`, 503): worth a quiet retry. A 409 `busy` (an agent at work) is not. */
export function isBusy(e: unknown): boolean {
	const b = e as BrijError | undefined;
	return b?.code === "busy" && b.status === 503;
}

/** The katy commands that write the conversation: each gets a `key` (katy's idempotency key) when the caller gave none. */
export const WRITES = new Set(["tell", "send-draft", "answer", "withdraw", "close", "reopen", "delete", "seen", "close-request", "help-request", "thread-request", "unsettle", "find-work", "proposal-approve", "proposal-decline", "push-request", "close-iteration-request", "effort-switch", "hire", "fire", "approval", "approval-decide", "import", "presence", "park", "unpark", "thread-title"]);

/** This checkout (lib/brij/katy.ts is two folders down). */
const CAPE_DIR = dirname(dirname(dirname(fileURLToPath(import.meta.url))));

/**
 * How brij starts katy:rpc: `BRIJ_KATY_RPC` (a JSON list: command, then args) first; else, run inside nosedive (brij:serve
 * starts `brij:serve --foreground` with nosedive's own entry), that same nosedive; else `nosedive` on the PATH.
 */
export function defaultLaunch(env: NodeJS.ProcessEnv = process.env, argv: string[] = process.argv): KatyLaunch {
	if (env.BRIJ_KATY_RPC) {
		const list = JSON.parse(env.BRIJ_KATY_RPC) as unknown;
		if (!Array.isArray(list) || !list.length || !list.every((a) => typeof a === "string")) throw new BrijError("brij: BRIJ_KATY_RPC is a JSON list of strings: the command, then its args", "invalid");
		return { command: list[0] as string, args: list.slice(1) as string[] };
	}
	const entry = argv[1];
	if (entry && !resolve(entry).startsWith(CAPE_DIR + sep)) return { command: process.execPath, args: [...process.execArgv, entry, "katy:rpc"] };
	return { command: "nosedive", args: ["katy:rpc"], shell: process.platform === "win32" };
}

/** The link's `why` for a hero that doesn't wear the katy cape: no katy to wait on, so nothing of katy's is unknown. */
export const NO_KATY_CAPE = "this hero doesn't wear the katy cape: the conversation is katy's, so brij shows no chat until it does (nosedive pass --attach-cape katy)";

/** Why an rpc that ended before `ready` failed, from what it printed: a hero without the katy cape, or something else. */
export function whyNoReady(output: string, code: number | null, spawnError?: string): { state: LinkState; why: string } {
	if (spawnError) return { state: "missing", why: `brij can't run katy: ${spawnError}. brij needs nosedive and the katy cape for the chat` };
	if (/no cape katy|no (?:cape or )?action [`'"]?katy|unknown action [`'"]?katy:rpc|katy:rpc[`'"]? is no action/i.test(output)) {
		return { state: "missing", why: NO_KATY_CAPE };
	}
	const last = output.trim().split("\n").filter(Boolean).pop() ?? "";
	return { state: "missing", why: `katy:rpc ended (code ${code ?? "?"}) before it served${last ? `: ${last.slice(0, 300)}` : ""}` };
}

type Pending = { method: string; params: Record<string, unknown>; resolve: (v: Record<string, unknown>) => void; reject: (e: Error) => void; tries: number };

/**
 * brij's katy:rpc: started at once, restarted with backoff (1, 2, 4, 8, then every 15 s; 30 s while the cape is missing),
 * ended by `stop`. `call` waits for `ready` (up to `waitMs`) and resends a write once after a restart, with its key.
 */
/** katy-rpc 1.11.0's `effort-switch` event: how a switchover `effort-switch` started is going. */
export type SwitchEvent = { thread: string; to: string; from: string | null; state: "preparing" | "ready" | "failed"; branch?: string; error?: string; code?: string };

export function startKaty(main: string, opts: { launch?: KatyLaunch; onChange?: () => void; onApprovals?: (cards: Record<string, unknown>[], note?: string, review?: boolean) => void; closeGraceMs?: number; onLink?: (link: KatyLink) => void; onEffort?: (e: { effort: string | null; branch: string | null; via?: string }) => void; onSwitch?: (e: SwitchEvent) => void; err?: (line: string) => void; waitMs?: number; refusedRetryMs?: number; busyRetryMs?: number[]; busyBudgetMs?: number; random?: () => number; now?: () => number } = {}) {
	const launch = opts.launch ?? defaultLaunch();
	const err = opts.err ?? (() => {});
	const link: KatyLink = { state: "starting", why: null, presence: null, version: null, hero: null, pilot: null };
	let child: ChildProcess | null = null;
	// The token the running rpc's `ready` gave (a named rpc's, katy-rpc's "for the app's other processes"): what brij's
	// mounts pass as KATY_TOKEN, so their writes to katy count as brij's. Null while no rpc serves. Never logged or shown.
	let token: string | null = null;
	let stopped = false;
	let attempt = 0;
	// When the current run of rpc-running refusals began (null once an rpc served, or refused otherwise).
	let refusedSince: number | null = null;
	let timer: NodeJS.Timeout | null = null;
	let next = 0;
	const inflight = new Map<number, Pending>();
	const waiting: ((stopping?: Error) => void)[] = [];
	const setLink = (patch: Partial<KatyLink>) => {
		Object.assign(link, patch);
		opts.onLink?.({ ...link });
	};
	// Whether a page is open to show approval cards, as last said (`setShowing`): said again to every rpc that starts.
	let showing = false;
	const send = (id: number, p: Pending) => {
		let params = p.params;
		// The pilot's choice about a secret in their words is settled here, by the katy that is about to get them: when brij
		// took the request she may not have been up, or was another version. One that can't ask scrubs silently, as she
		// always did; but an answer already given (remove it, or send it as it is) is never dropped: nothing is sent.
		if (params.secrets !== undefined && !supports(link.version, ...SECRETS)) {
			if (params.secrets === "remove" || params.confirm !== undefined) {
				inflight.delete(id);
				return p.reject(new BrijError("Not sent: Katy changed while brij was asking, and this one can't do that.", "secret-unasked", 409));
			}
			const { secrets: _, ...rest } = params;
			params = rest;
		}
		child?.stdin?.write(`${JSON.stringify({ id, method: p.method, params })}\n`);
	};
	// Every rpc not closed yet: if brij exits with one still running (stop's grace cut short), its group is signalled then.
	const live = new Set<ChildProcess>();
	const onExit = () => {
		for (const proc of live) signalRpc(proc);
	};
	process.on("exit", onExit);

	const run = () => {
		timer = null;
		if (stopped) return;
		let output = "";
		let ready = false;
		let spawnError: string | undefined;
		let refusedCode: string | null = null;
		let retrying = false;
		const proc = spawn(launch.command, [...launch.args, "--app", APP, "--protocol", PROTOCOL], { cwd: main, env: { ...process.env, NOSEDIVE_HERO: main, KATY_APP_PID: String(process.pid) }, stdio: ["pipe", "pipe", "pipe"], windowsHide: true, shell: launch.shell ?? false, detached: GROUPED });
		child = proc;
		live.add(proc);
		proc.stdin!.on("error", () => {});
		proc.stderr!.on("data", (d) => {
			if (output.length < 8000) output += d;
		});
		createInterface({ input: proc.stdout! }).on("line", (line) => {
			let m: Record<string, any>;
			try {
				m = JSON.parse(line);
			} catch {
				if (output.length < 8000) output += `${line}\n`;
				return;
			}
			if (m.event === "ready") {
				ready = true;
				token = typeof m.token === "string" && m.token ? m.token : null;
				attempt = 0;
				refusedSince = null;
				setLink({ state: "ready", why: null, presence: m.katy ?? null, version: m.version ?? null, hero: m.hero ?? null, pilot: m.presence ? pilotOf(m.presence) : null });
				for (const [id, p] of inflight) {
					p.tries++;
					send(id, p);
				}
				for (const w of waiting.splice(0)) w();
				// katy-rpc 1.26.34: brij says whether a page is open to show approval cards (`hello` with `approvals`), so katy's
				// permission hook holds a harness prompt only while one is; katy then sends the cards as `approvals` events.
				if (opts.onApprovals) proc.stdin!.write(`${JSON.stringify({ id: ++next, method: "hello", params: { version: String(m.version ?? PROTOCOL), approvals: showing } })}\n`);
				opts.onChange?.();
			} else if (m.event === "approvals") {
				// katy-rpc 1.26.34: the pending approval cards changed; 1.28.12 adds the pilot's approval review setting.
				if (Array.isArray(m.approvals)) opts.onApprovals?.(m.approvals, typeof m.note === "string" ? m.note : undefined, typeof m.approvalReview === "boolean" ? m.approvalReview : undefined);
			} else if (m.event === "changed") {
				if (m.katy) setLink({ presence: m.katy });
				opts.onChange?.();
			} else if (m.event === "effort") {
				// katy-rpc 1.3.0: the main checkout's effort may have changed (a switch through katy, or HEAD moving).
				opts.onEffort?.({ effort: typeof m.effort === "string" ? m.effort : null, branch: typeof m.branch === "string" ? m.branch : null, via: m.via });
			} else if (m.event === "effort-switch") {
				// katy-rpc 1.11.0: the switchover an effort-switch started (preparing, then ready or failed).
				if (typeof m.thread === "string" && typeof m.to === "string" && ["preparing", "ready", "failed"].includes(m.state)) {
					// The hero by either name (`main` from a katy before katy-rpc 1.26.22), as brij keys it.
					opts.onSwitch?.({ thread: m.thread, to: heroKey(m.to), from: typeof m.from === "string" ? heroKey(m.from) : null, state: m.state, ...(typeof m.branch === "string" ? { branch: m.branch } : {}), ...(typeof m.error === "string" ? { error: m.error } : {}), ...(typeof m.code === "string" ? { code: m.code } : {}) });
				}
			} else if (m.event === "presence") {
				// katy-rpc 1.26.37: it comes too as Stop's wind-down moves (`windDown`).
				if (m.presence) setLink({ pilot: pilotOf(m) });
				opts.onChange?.();
			} else if (m.event === "refused") {
				refusedCode = typeof m.code === "string" ? m.code : null;
				// rpc-running: an earlier brij's rpc still holds the slot (it may be on its way out): brij tries again shortly,
				// for a minute; held that long, it is refused, and tried every 30 s like any refusal.
				if (refusedCode === "rpc-running") refusedSince ??= Date.now();
				else refusedSince = null;
				retrying = refusedCode === "rpc-running" && Date.now() - refusedSince! < (opts.refusedRetryMs ?? RPC_RUNNING_RETRY_MS);
				if (retrying) setLink({ state: "starting", why: `katy refused brij (${m.code}): ${m.error} brij tries again shortly.` });
				else setLink({ state: "refused", why: `katy refused brij (${m.code}): ${m.error}` });
			} else if (m.id !== undefined && !inflight.has(m.id) && m.ok && m.result?.approvals === false) {
				// katy-rpc 1.26.34: katy answered brij's `hello` saying no page shows cards: the ones it sent have ended, so
				// none stays to show again when a page opens (katy sends an empty list too; this holds with a katy that didn't).
				opts.onApprovals?.([]);
			} else if (m.id !== undefined && inflight.has(m.id)) {
				const p = inflight.get(m.id)!;
				inflight.delete(m.id);
				if (m.ok) p.resolve(m.result ?? {});
				else p.reject(Object.assign(new BrijError(String(m.error ?? "katy refused it"), String(m.code ?? "katy"), Number(m.status) || 409), m.details && typeof m.details === "object" ? { details: m.details } : {}));
			}
		});
		proc.on("error", (e) => {
			spawnError = e.message;
		});
		proc.on("close", (code) => {
			live.delete(proc);
			if (child === proc) {
				child = null;
				// Its token stopped counting with it.
				token = null;
			}
			if (stopped) {
				if (!live.size) process.off("exit", onExit);
				return;
			}
			if (!ready && refusedCode === null) {
				const why = whyNoReady(output, code, spawnError);
				setLink({ ...why, presence: null });
			} else if (ready) {
				setLink({ state: "starting", why: "katy:rpc stopped: starting it again" });
			}
			err(`brij: katy:rpc ended (code ${code})${ready ? "" : ` before it served: ${link.why}`}`);
			// Calls on their way: a write is sent again on the next rpc (its key makes that safe); a read fails.
			for (const [id, p] of inflight) {
				if (ready && WRITES.has(p.method) && p.tries < 2) continue; // resent, once, on the next ready
				inflight.delete(id);
				p.reject(new BrijError(`katy:rpc stopped during ${p.method}`, "katy-gone", 503));
			}
			attempt++;
			const wait = (retrying ? refusedWait(refusedCode, attempt) : null) ?? (link.state === "missing" || link.state === "refused" ? 30_000 : Math.min(15_000, 1000 * 2 ** Math.min(attempt - 1, 4)));
			timer = setTimeout(run, wait);
		});
	};

	const whenReady = (ms: number) =>
		new Promise<void>((ok, fail) => {
			if (stopped) return fail(new BrijError("brij is stopping", "stopping", 503));
			if (link.state === "ready" && child) return ok();
			if (link.state === "missing" || link.state === "refused") return fail(new BrijError(link.why ?? "katy isn't there", "no-katy", 503));
			const t = setTimeout(() => {
				const i = waiting.indexOf(go);
				if (i >= 0) waiting.splice(i, 1);
				fail(new BrijError(`katy:rpc isn't serving yet${link.why ? `: ${link.why}` : ""}`, "no-katy", 503));
			}, ms);
			const go = (stopping?: Error) => {
				clearTimeout(t);
				if (stopping) fail(stopping);
				else ok();
			};
			waiting.push(go);
		});

	const once = async (method: string, p: Record<string, unknown>): Promise<Record<string, any>> => {
		await whenReady(opts.waitMs ?? 10_000);
		return new Promise((resolve, reject) => {
			const id = ++next;
			const pending: Pending = { method, params: p, resolve, reject, tries: 1 };
			inflight.set(id, pending);
			send(id, pending);
		});
	};

	/**
	 * Calls one katy command; a write gets a key of its own unless `params.key` names one. Refused busy (katy's log lock
	 * held), it is tried again quietly after each of `BUSY_RETRY_MS` (jittered), with the same params and key, while
	 * `BUSY_BUDGET_MS` from the first try allows; then it fails `busy` (503) with `BUSY_NOTE`. With `retry: false` (a poll,
	 * which skips its tick instead) it fails so at once.
	 */
	const call = async (method: string, params: Record<string, unknown> = {}, how: { retry?: boolean } = {}): Promise<Record<string, any>> => {
		const p = WRITES.has(method) && params.key === undefined ? { ...params, key: `brij-${randomUUID()}` } : params;
		const waits = how.retry === false ? [] : (opts.busyRetryMs ?? BUSY_RETRY_MS);
		const budget = opts.busyBudgetMs ?? BUSY_BUDGET_MS;
		const now = opts.now ?? Date.now;
		// The budget runs from the first try, not from brij waiting for katy:rpc to serve.
		await whenReady(opts.waitMs ?? 10_000);
		const start = now();
		for (let i = 0; ; i++) {
			try {
				return await once(method, p);
			} catch (e) {
				if (!isBusy(e)) throw e;
				const wait = i < waits.length ? busyWait(waits[i]!, opts.random) : null;
				if (wait === null || now() - start + wait > budget) throw new BrijError(BUSY_NOTE, "busy", 503);
				await new Promise((ok) => setTimeout(ok, wait));
				if (stopped) throw new BrijError("brij is stopping", "stopping", 503);
			}
		}
	};

	/**
	 * Stops the rpc: stdin ends (katy finishes what's in flight, then exits), and its whole process group gets a SIGTERM
	 * after `graceMs` (8 s: what's in flight, a state save's push, finishes first) if it is still there (at once with 0). Resolves once it closed.
	 */
	const stop = (graceMs = STOP_GRACE_MS): Promise<void> => {
		stopped = true;
		token = null;
		if (timer) clearTimeout(timer);
		for (const [, p] of inflight) p.reject(new BrijError("brij is stopping", "stopping", 503));
		inflight.clear();
		for (const w of waiting.splice(0)) w(new BrijError("brij is stopping", "stopping", 503));
		child = null;
		const procs = [...live];
		if (!procs.length) process.off("exit", onExit);
		return Promise.all(
			procs.map(
				(proc) =>
					new Promise<void>((ok) => {
						proc.once("close", () => ok());
						proc.stdin?.end();
						if (graceMs <= 0) return signalRpc(proc);
						const kill = setTimeout(() => signalRpc(proc), graceMs);
						proc.once("close", () => clearTimeout(kill));
					}),
			),
		).then(() => undefined);
	};

	run();
	/** The pilot's presence as a write katy answered says it is, before its `presence` event comes (the switch follows at once). */
	const setPilot = (pilot: PilotPresence) => setLink({ pilot });
	/** Says (to katy-rpc 1.26.34 and later; an older katy ignores it) whether a page is open to show approval cards. */
	// The last page closing is said after a short grace (`closeGraceMs`), so a reload doesn't end the cards waiting on it.
	let closing: NodeJS.Timeout | undefined;
	const tell = (on: boolean) => {
		if (showing === on) return;
		showing = on;
		if (link.state === "ready" && child) child.stdin?.write(`${JSON.stringify({ id: ++next, method: "hello", params: { version: link.version ?? PROTOCOL, approvals: on } })}\n`);
	};
	const setShowing = (on: boolean) => {
		if (closing) clearTimeout(closing);
		closing = undefined;
		if (on) return tell(true);
		closing = setTimeout(() => tell(false), opts.closeGraceMs ?? 3000);
		closing.unref?.();
	};
	/** The running rpc's token, for the env of the nosedive brij runs for mounts only (`KATY_TOKEN`); null with no rpc serving. */
	const katyToken = () => (child ? token : null);
	return { link: () => ({ ...link }), call, stop, pid: () => child?.pid ?? null, setPilot, setShowing, token: katyToken };
}
export type Katy = ReturnType<typeof startKaty>;
