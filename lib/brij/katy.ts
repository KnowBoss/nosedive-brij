import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { dirname, resolve, sep } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { BrijError } from "./hero.ts";

// brij's one katy:rpc (katy-owns-the-conversation; decision brij-store-owner: katy-owns-conversation): the conversation is
// katy's, and brij reads and writes it only through `katy:rpc --app brij --protocol 1`, katy-rpc 1.0.0's public contract
// (katy's README, "Apps: katy over JSON"). One process for brij's life: restarted with backoff when it dies, ended when brij
// stops (katy ends it too once brij is gone). Every write carries a `key`, so a resend after a restart stores nothing twice.
//
// Two ways to have no katy, told apart (the brij memo, "Works without katy"):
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
/** The pilot's presence as katy holds it (katy-rpc 1.9.0): here, away (afk) or stop (the kill switch). */
/** `until`: when a timed away ends (katy-rpc 1.12.0); null when open-ended. */
export type PilotPresence = { presence: "here" | "away" | "stop"; since: string | null; by: string | null; from?: string | null; until?: string | null };
export type KatyLink = { state: LinkState; why: string | null; presence: KatyPresence | null; version: string | null; hero: { id: string; name: string; title: string | null } | null; pilot?: PilotPresence | null };

/** The katy commands that write the conversation: each gets a `key` (katy's idempotency key) when the caller gave none. */
export const WRITES = new Set(["tell", "answer", "withdraw", "close", "reopen", "delete", "seen", "close-request", "find-work", "proposal-approve", "proposal-decline", "push-request", "effort-switch", "hire", "fire", "approval", "import", "presence"]);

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

/** Why an rpc that ended before `ready` failed, from what it printed: a hero without the katy cape, or something else. */
export function whyNoReady(output: string, code: number | null, spawnError?: string): { state: LinkState; why: string } {
	if (spawnError) return { state: "missing", why: `brij can't run katy: ${spawnError}. brij needs nosedive and the katy cape for the chat` };
	if (/no cape katy|no (?:cape or )?action [`'"]?katy|unknown action [`'"]?katy:rpc|katy:rpc[`'"]? is no action/i.test(output)) {
		return { state: "missing", why: "this hero doesn't wear the katy cape: the conversation is katy's, so brij shows no chat until it does (nosedive pass --attach-cape katy)" };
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

export function startKaty(main: string, opts: { launch?: KatyLaunch; onChange?: () => void; onLink?: (link: KatyLink) => void; onEffort?: (e: { effort: string | null; branch: string | null; via?: string }) => void; onSwitch?: (e: SwitchEvent) => void; err?: (line: string) => void; waitMs?: number } = {}) {
	const launch = opts.launch ?? defaultLaunch();
	const err = opts.err ?? (() => {});
	const link: KatyLink = { state: "starting", why: null, presence: null, version: null, hero: null, pilot: null };
	let child: ChildProcess | null = null;
	let stopped = false;
	let attempt = 0;
	let timer: NodeJS.Timeout | null = null;
	let next = 0;
	const inflight = new Map<number, Pending>();
	const waiting: (() => void)[] = [];
	const setLink = (patch: Partial<KatyLink>) => {
		Object.assign(link, patch);
		opts.onLink?.({ ...link });
	};
	const send = (id: number, p: Pending) => child?.stdin?.write(`${JSON.stringify({ id, method: p.method, params: p.params })}\n`);

	const run = () => {
		timer = null;
		if (stopped) return;
		let output = "";
		let ready = false;
		let spawnError: string | undefined;
		const proc = spawn(launch.command, [...launch.args, "--app", APP, "--protocol", PROTOCOL], { cwd: main, env: { ...process.env, NOSEDIVE_HERO: main }, stdio: ["pipe", "pipe", "pipe"], windowsHide: true, shell: launch.shell ?? false });
		child = proc;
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
				attempt = 0;
				setLink({ state: "ready", why: null, presence: m.katy ?? null, version: m.version ?? null, hero: m.hero ?? null, pilot: m.presence ?? null });
				for (const [id, p] of inflight) {
					p.tries++;
					send(id, p);
				}
				for (const w of waiting.splice(0)) w();
				opts.onChange?.();
			} else if (m.event === "changed") {
				if (m.katy) setLink({ presence: m.katy });
				opts.onChange?.();
			} else if (m.event === "effort") {
				// katy-rpc 1.3.0: the main checkout's effort may have changed (a switch through katy, or HEAD moving).
				opts.onEffort?.({ effort: typeof m.effort === "string" ? m.effort : null, branch: typeof m.branch === "string" ? m.branch : null, via: m.via });
			} else if (m.event === "effort-switch") {
				// katy-rpc 1.11.0: the switchover an effort-switch started (preparing, then ready or failed).
				if (typeof m.thread === "string" && typeof m.to === "string" && ["preparing", "ready", "failed"].includes(m.state)) {
					opts.onSwitch?.({ thread: m.thread, to: m.to, from: typeof m.from === "string" ? m.from : null, state: m.state, ...(typeof m.branch === "string" ? { branch: m.branch } : {}), ...(typeof m.error === "string" ? { error: m.error } : {}), ...(typeof m.code === "string" ? { code: m.code } : {}) });
				}
			} else if (m.event === "presence") {
				if (m.presence) setLink({ pilot: { presence: m.presence, since: m.since ?? null, by: m.by ?? null, from: m.from ?? null, until: m.until ?? null } });
				opts.onChange?.();
			} else if (m.event === "refused") {
				setLink({ state: "refused", why: `katy refused brij (${m.code}): ${m.error}` });
			} else if (m.id !== undefined && inflight.has(m.id)) {
				const p = inflight.get(m.id)!;
				inflight.delete(m.id);
				if (m.ok) p.resolve(m.result ?? {});
				else p.reject(new BrijError(String(m.error ?? "katy refused it"), String(m.code ?? "katy"), Number(m.status) || 409));
			}
		});
		proc.on("error", (e) => {
			spawnError = e.message;
		});
		proc.on("close", (code) => {
			if (child === proc) child = null;
			if (stopped) return;
			if (!ready && link.state !== "refused") {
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
			const wait = link.state === "missing" || link.state === "refused" ? 30_000 : Math.min(15_000, 1000 * 2 ** Math.min(attempt - 1, 4));
			timer = setTimeout(run, wait);
		});
	};

	const whenReady = (ms: number) =>
		new Promise<void>((ok, fail) => {
			if (link.state === "ready" && child) return ok();
			if (link.state === "missing" || link.state === "refused") return fail(new BrijError(link.why ?? "katy isn't there", "no-katy", 503));
			const t = setTimeout(() => {
				const i = waiting.indexOf(go);
				if (i >= 0) waiting.splice(i, 1);
				fail(new BrijError(`katy:rpc isn't serving yet${link.why ? `: ${link.why}` : ""}`, "no-katy", 503));
			}, ms);
			const go = () => {
				clearTimeout(t);
				ok();
			};
			waiting.push(go);
		});

	/** Calls one katy command; a write gets a key of its own unless `params.key` names one. */
	const call = async (method: string, params: Record<string, unknown> = {}): Promise<Record<string, any>> => {
		await whenReady(opts.waitMs ?? 10_000);
		const p = WRITES.has(method) && params.key === undefined ? { ...params, key: `brij-${randomUUID()}` } : params;
		return new Promise((resolve, reject) => {
			const id = ++next;
			const pending: Pending = { method, params: p, resolve, reject, tries: 1 };
			inflight.set(id, pending);
			send(id, pending);
		});
	};

	const stop = () => {
		stopped = true;
		if (timer) clearTimeout(timer);
		for (const [, p] of inflight) p.reject(new BrijError("brij is stopping", "stopping", 503));
		inflight.clear();
		const proc = child;
		child = null;
		if (proc) {
			proc.stdin?.end();
			const kill = setTimeout(() => proc.kill(), 2000);
			kill.unref();
			proc.once("close", () => clearTimeout(kill));
		}
	};

	run();
	/** The pilot's presence as a write katy answered says it is, before its `presence` event comes (the switch follows at once). */
	const setPilot = (pilot: PilotPresence) => setLink({ pilot });
	return { link: () => ({ ...link }), call, stop, pid: () => child?.pid ?? null, setPilot };
}
export type Katy = ReturnType<typeof startKaty>;
