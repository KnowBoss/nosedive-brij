import { randomBytes } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import { APPROVE_WAIT } from "./card-alerts.ts";
import { BrijError } from "./hero.ts";
import { HERO_SINCE, isHero } from "./hero-mode.ts";
import { busyTicks, isBusy, type Katy, type KatyLink, pilotOf } from "./katy.ts";
import { type Pilot, pilotCommands } from "./pilot.ts";
import { type ChatView, chatView } from "./view.ts";

// brij's chat: the page's endpoints, each one katy command over brij's katy:rpc (katy owns the conversation). brij keeps
// none of the conversation: katy's `changed` events rebuild the view (`chatView`) and brij pushes it to its pages as a
// `messages` event, as the team bridge did. The endpoints keep the bridge's paths and answers, so the page's client is
// the bridge's.

/** A request's raw body, refused past `limit` bytes. */
export function raw(req: IncomingMessage, limit: number): Promise<Buffer> {
	return new Promise((done, fail) => {
		const parts: Buffer[] = [];
		let size = 0;
		req.on("data", (d: Buffer) => {
			size += d.length;
			if (size > limit) {
				fail(new BrijError("too large", "too-large", 413));
				req.destroy();
				return;
			}
			parts.push(d);
		});
		req.on("end", () => done(Buffer.concat(parts)));
		req.on("error", fail);
	});
}

/** A request's JSON body (an object), refused past `limit` bytes or when it isn't JSON. */
export async function body(req: IncomingMessage, limit = 64 * 1024): Promise<Record<string, unknown>> {
	const text = (await raw(req, limit)).toString("utf8");
	let v: unknown;
	try {
		v = JSON.parse(text || "{}");
	} catch {
		throw new BrijError("not JSON", "invalid", 400);
	}
	return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

export const str = (v: unknown, max = 16_384) => (typeof v === "string" ? v.slice(0, max) : "");
const given = (v: unknown) => v !== undefined && v !== null && v !== "";

/** An idempotency key katy takes (1 to 128 of `A-Za-z0-9._:-`), from the page's own id for the item, prefixed. */
export function keyOf(v: unknown): string | undefined {
	const k = str(v, 100);
	return /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$/.test(k) ? `brij-${k}` : undefined;
}

export type ChatDeps = {
	katy: Katy;
	pilot: Pilot;
	/** Sends an event to every page. */
	send: (event: string, data: unknown) => void;
	err: (line: string) => void;
	/** brij wrote to katy's conversation: katy saves it to the state ref soon. */
	wrote?: () => void;
};

/**
 * How long brij waits after katy's `changed` before it reads the conversation: a burst of events (a sweep writes
 * several a second) is one read. Each read is a whole `thread` (megabytes on a busy hero), so a few events a burst
 * saved outweigh the delay, which is well under katy's own pace.
 */
export const FEED_DEBOUNCE_MS = 200;

/** The conversation as brij last read it from katy, kept current on katy's `changed` events. */
export function chatFeed(deps: ChatDeps) {
	let view: ChatView = { messages: [], threads: {}, lastAck: null, decisions: [], newByEffort: {} };
	let json = "";
	/** When katy's conversation was last read (an ISO time), null before the first read: how old `view` is once katy is gone. */
	let readAt: string | null = null;
	let running = false;
	let again = false;
	let timer: NodeJS.Timeout | null = null;
	const busy = busyTicks(deps.err, "conversation reads");
	const read = async () => {
		if (running) {
			again = true;
			return;
		}
		running = true;
		try {
			do {
				again = false;
				if (deps.katy.link().state !== "ready") break;
				try {
					// A poll: busy (katy's log lock held), it skips this tick at once, no retry; katy's next `changed` reads again.
					const result = await deps.katy.call("thread", { limit: 5000 }, { retry: false });
					busy.ok();
					readAt = new Date().toISOString();
					const next = chatView(result as never);
					const text = JSON.stringify(next);
					if (text !== json) {
						json = text;
						view = next;
						deps.send("messages", view);
					}
				} catch (e) {
					if (isBusy(e)) busy.busy();
					else deps.err(`brij: couldn't read katy's conversation: ${(e as Error).message}`);
				}
			} while (again);
		} finally {
			running = false;
		}
	};
	/** Reads the conversation again soon (a burst of `changed` events within FEED_DEBOUNCE_MS is one read). */
	const refresh = () => {
		if (timer) return;
		timer = setTimeout(() => {
			timer = null;
			void read();
		}, FEED_DEBOUNCE_MS);
	};
	/** The conversation as katy has it now (one `thread` call), for an endpoint deciding on it; pushed to pages if it moved. */
	const fresh = async (): Promise<ChatView> => {
		if (deps.katy.link().state !== "ready") return view;
		const next = chatView((await deps.katy.call("thread", { limit: 5000 })) as never);
		readAt = new Date().toISOString();
		const text = JSON.stringify(next);
		if (text !== json) {
			json = text;
			view = next;
			deps.send("messages", view);
		}
		return view;
	};
	return { view: () => view, json: () => json, readAt: () => readAt, refresh, read, fresh, stop: () => timer && clearTimeout(timer) };
}
export type ChatFeed = ReturnType<typeof chatFeed>;

/** What the page shows of katy: its presence, and the rpc's state (a missing katy cape is not a missing session). */
export function katyView(link: KatyLink) {
	const p = link.presence;
	const presence = !p ? null : p.state === "disconnected" ? { state: "disconnected" as const, name: "katy" } : { state: p.state, name: "katy", session: p.session, harness: p.harness, host: p.host, since: p.connectedAt, mode: p.mode };
	return {
		katy: link.state === "ready" ? presence : null,
		// The pilot's presence (katy-rpc 1.9.0): here, away or stop; null before katy is ready or when katy predates it.
		presence: link.state === "ready" && link.pilot ? link.pilot : null,
		// The name this katy takes for the hero mode (katy-rpc 1.26.22: hero; main before, or with the version unknown), for hints.
		heroName: toKaty("hero", link.version),
		// Whether this katy parks threads (katy-rpc 1.26.68): the page offers Park and Unpark only then.
		...(link.state === "ready" && supports(link.version, ...PARKING) ? { parking: true } : {}),
		// Whether this katy retitles threads (katy-rpc 1.27.6): the page offers Rename only then.
		...(link.state === "ready" && supports(link.version, ...RETITLE) ? { retitling: true } : {}),
		// Whether this katy keeps an unanswered card's ask as a Decide and stops its agent (katy-rpc 1.28.19,
		// nosedive-katy#305): a hook card's tooltip says so, instead of the terminal prompt.
		...(link.state === "ready" && supports(link.version, ...APPROVE_WAIT) ? { keepsExpired: true } : {}),
		conversation: {
			from: "katy",
			ready: link.state === "ready",
			state: link.state,
			why: link.state === "ready" ? null : link.why ?? "brij is starting katy:rpc, which serves the conversation",
		},
	};
}

type Json = (res: ServerResponse, code: number, data: unknown) => void;

/** katy's refusal as brij answers it: its message and code, and katy's status. */
function refused(res: ServerResponse, json: Json, e: unknown) {
	const b = e as BrijError;
	return json(res, typeof b.status === "number" && b.status >= 400 && b.status < 600 ? b.status : 500, { error: b.message ?? String(e), code: b.code ?? "failed", ...(b.code === "secret" && b.details ? { details: b.details } : {}) });
}

/**
 * What the page chose about a secret in the pilot's words, for katy (katy-rpc 1.31.0): `ask` first, then `remove`, or `ask`
 * with the `confirm` of katy's refusal. A caller that doesn't ask gets katy's own silent scrub; katy.ts settles it for an
 * older katy, once it knows which one it is writing to.
 */
function secretsOf(b: Record<string, unknown>): Record<string, string> {
	if (b.secrets !== "ask" && b.secrets !== "remove") return {};
	return { secrets: b.secrets, ...(b.secrets === "ask" && typeof b.confirm === "string" && /^[0-9a-f]{64}$/.test(b.confirm) ? { confirm: b.confirm } : {}) };
}

/**
 * The chat's endpoints; answers whether it handled the request. `b` is its JSON body. Each write goes to katy with the
 * pilot (`--pilot`, `--device`, `--via brij`) and a key.
 */
export async function chatRoute(deps: ChatDeps & { feed: ChatFeed; json: Json; pageOnly?: boolean }, path: string, b: Record<string, unknown>, res: ServerResponse): Promise<boolean> {
	const { katy, pilot, feed, json } = deps;
	const who = { pilot: pilot.user, device: pilot.device, via: "brij" };
	// The pilot acted in brij's page while away: they're back (by auto). Never out of stop; never for a token-only caller.
	// katy decides (its onlyFrom guard: away to here only), not brij's cached presence, so a switch in flight can't race it.
	const back = async () => {
		if (!deps.pageOnly || !supports(katy.link().version, 1, 13)) return;
		try {
			const r = await katy.call("presence", { presence: "here", auto: true, via: "brij" });
			const p = r.presence as Record<string, any> | undefined;
			if (p?.presence) katy.setPilot?.(pilotOf(p));
		} catch (e) {
			deps.err(`brij: couldn't bring the pilot back from away: ${(e as Error).message}`);
		}
	};
	const run = async (method: string, params: Record<string, unknown>, answer: (r: Record<string, any>) => unknown) => {
		try {
			const r = await katy.call(method, params);
			// Opening a thread (seen) is reading, not acting.
			if (method !== "seen") await back();
			feed.refresh();
			deps.wrote?.();
			json(res, 200, answer(r));
		} catch (e) {
			refused(res, json, e);
		}
		return true;
	};
	if (path === "/api/message") {
		// The pilot's message: a new thread, or the next in one (a closed thread reopens, katy's rule). With no katy session
		// it waits in katy's queue for the next katy.
		const text = str(b.text).trim();
		const images = Array.isArray(b.images) ? [...new Set(b.images.map((x) => String(x)))] : [];
		if (images.length > 8) return (json(res, 400, { error: "at most 8 images a message" }), true);
		if (!text && !images.length) return (json(res, 400, { error: "a message needs text or an image" }), true);
		// A command, `/katy:<name>` alone: the pilot invoking it; its instruction goes with it.
		const qa = /^\/katy:(\S*)$/.exec(text);
		let command: { name: string; instruction: string } | undefined;
		if (qa) {
			const mine = pilotCommands(pilot);
			command = mine.find((x) => x.name === qa[1]);
			if (!command) return (json(res, 400, { error: `no command /katy:${qa[1]}: your pilot doc's katy.commands has ${mine.map((x) => x.name).join(", ") || "none"}` }), true);
		}
		// A new thread goes under the picker's selected effort (`hero` for none, or an older page's `main`: sent as the katy
		// knows it); a reply stays in its thread's.
		const effort = !given(b.thread) && typeof b.effort === "string" && /^(hero|main|[a-z0-9][a-z0-9-]{0,39})$/.test(b.effort) ? toKaty(b.effort, katy.link().version) : undefined;
		const params: Record<string, unknown> = { text: text || "(an image)", ...who, ...(given(b.thread) ? { thread: str(b.thread, 80) } : {}), ...(effort ? { effort } : {}), ...(images.length ? { images } : {}), ...(command ? { command: command.name, instruction: command.instruction } : {}), ...secretsOf(b) };
		const key = keyOf(b.idem);
		if (key) params.key = key;
		return run("tell", params, (r) => ({ id: r.id, thread: r.thread ?? r.id, state: "queued", ...(r.duplicate ? { duplicate: true } : {}) }));
	}
	if (path === "/api/new-effort") {
		// Focus on something new: the pilot's words for a new effort, one tell with command
		// new-effort; Katy proposes, and creates and switches only on the pilot's yes. Page-only: the pilot's own word.
		if (!deps.pageOnly) return (json(res, 403, { error: "only brij's page can ask Katy for a new effort: reload it", reload: true }), true);
		const words = str(b.words, 500).trim();
		if (!words) return (json(res, 400, { error: "say in words what you want Katy to focus on", code: "invalid" }), true);
		const req = newEffortRequest(words, pilot.user, supports(katy.link().version, ...EFFORT_MATCH));
		const params: Record<string, unknown> = { text: req.text, ...who, effort: toKaty("hero", katy.link().version), command: "new-effort", instruction: req.instruction, ...secretsOf(b) };
		const key = keyOf(b.idem);
		if (key) params.key = key;
		return run("tell", params, (r) => ({ id: r.id, thread: r.thread ?? r.id, state: "queued" }));
	}
	if (path === "/api/sweep") {
		// Sweep: the pilot asks Katy to weigh in on the threads in view. One pilot message, a new thread,
		// with the structured command `sweep` whose instruction lists the threads and the protocol (katy-rpc 1.0.0's tell
		// --command/--instruction: no katy change). Page-only: the pilot's own word.
		if (!deps.pageOnly) return (json(res, 403, { error: "only brij's page can ask Katy to sweep: reload it", reload: true }), true);
		const view = feed.view();
		const ids = Array.isArray(b.threads) ? [...new Set(b.threads.map((x) => String(x).slice(0, 80)))] : [];
		// Parked threads (katy-rpc 1.26.68) go last, so a full Sweep's rows are the threads in play.
		const shown = ids.filter((id) => view.threads[id]).sort((x, y) => Number(Boolean(view.threads[x]!.parked || view.threads[x]!.draft)) - Number(Boolean(view.threads[y]!.parked || view.threads[y]!.draft)));
		const threads = shown.slice(0, SWEEP_MAX).map((id) => ({ id, title: view.threads[id]!.title ?? view.messages.find((m) => m.thread === id)?.text ?? id, state: view.threads[id]!.state, ...(view.threads[id]!.parked ? { parked: true } : {}), ...(view.threads[id]!.draft ? { draft: true } : {}) }));
		if (!threads.length) return (json(res, 400, { error: "no threads to sweep: the ones in view are gone; reload", code: "invalid" }), true);
		const scope = str(b.scope, 120).trim() || "the threads in view";
		const effort = typeof b.effort === "string" && /^(main|[a-z0-9][a-z0-9-]{0,39})$/.test(b.effort) ? b.effort : undefined;
		const req = sweepRequest(threads, scope, shown.length);
		const params: Record<string, unknown> = { text: req.text, ...who, ...(effort ? { effort } : {}), command: "sweep", instruction: req.instruction };
		const key = keyOf(b.idem);
		if (key) params.key = key;
		return run("tell", params, (r) => ({ id: r.id, thread: r.thread ?? r.id, threads: threads.length, state: "queued" }));
	}
	if (path === "/api/retract" || path === "/api/undo") {
		// Retract (or the bridge's Undo): until katy heard it. Not yet handed to katy, katy never sees it; handed over, katy's
		// next wait gets a retract. Heard: too late (katy's code `read`).
		const id = str(b.id, 80);
		const m = feed.view().messages.find((x) => x.id === id && x.from === "pilot");
		// A request (an effort switch, a push, find work) is katy's to run from the moment it is made, and an answered
		// message is past retracting: refused here, whatever a page that hasn't redrawn yet still offers.
		if (m && (m.request || m.findWork)) return (json(res, 409, { error: "katy has already started this request: it can't be retracted; say in its thread what you want instead", state: m.state, code: "started" }), true);
		if (m && (m.state === "heard" || m.state === "answered")) return (json(res, 409, { error: "katy already heard it: too late to retract; send a correction instead", state: m.state }), true);
		try {
			const r = await katy.call("withdraw", { id });
			await back();
			feed.refresh();
			deps.wrote?.();
			if (path === "/api/undo") return (json(res, 200, { id, thread: m?.thread ?? id, text: m?.text ?? "", images: m?.images ?? [], undone: true }), true);
			return (json(res, 200, { id, state: "retracted", retracted: Boolean(r.retracted) }), true);
		} catch (e) {
			if ((e as BrijError).code === "read") return (json(res, 409, { error: "katy already heard it: too late to retract; send a correction instead", state: m?.state ?? "heard" }), true);
			return (refused(res, json, e), true);
		}
	}
	// The pilot's own word (an option, seen, a close request, a proposal's verdict) comes only from brij's page: a same-origin
	// fetch carrying the approver key, so the token alone (a session's curl) can't speak as the pilot.
	if (path === "/api/active") {
		// The pilot is typing (a draft never reaches katy): katy's idle clock counts it, and while away it brings them back.
		if (!deps.pageOnly) return (json(res, 403, { error: "only brij's page reports your activity: reload it", reload: true }), true);
		if (!supports(katy.link().version, 1, 13)) return (json(res, 200, { active: false, why: "katy predates activity (katy-rpc 1.13.0)" }), true);
		try {
			const r = await katy.call("presence", { active: true, ...who });
			const p = r.presence as Record<string, any> | undefined;
			if (p?.presence) katy.setPilot?.(pilotOf(p));
			json(res, 200, { active: true, logged: Boolean(r.logged), presence: p?.presence ?? null });
		} catch (e) {
			refused(res, json, e);
		}
		return true;
	}
	if (path === "/api/presence") {
		const presence = str(b.presence, 10);
		if (!["here", "away", "stop"].includes(presence)) return (json(res, 400, { error: 'presence is "here", "away" or "stop"' }), true);
		if (!deps.pageOnly) return (json(res, 403, { error: "only brij's page can set your presence: reload it", reload: true }), true);
		try {
			const r = await katy.call("presence", { presence, ...who });
			const p = r.presence as Record<string, any> | undefined;
			if (p?.presence) katy.setPilot?.(pilotOf(p));
			deps.wrote?.();
			json(res, 200, { presence: p?.presence ?? presence, changed: Boolean(r.changed) });
		} catch (e) {
			refused(res, json, e);
		}
		return true;
	}
	const PAGE_ONLY: Record<string, string> = { "/api/send-draft": "send a draft to katy", "/api/close-request": "ask to close a thread", "/api/help-request": "ask katy for help", "/api/thread-request": "ask katy about a thread", "/api/unsettle": "undo a settled answer", "/api/seen": "mark a thread seen", "/api/choose": "pick an option", "/api/proposal": "approve a proposal", "/api/park": "park a thread", "/api/rename": "rename a thread" };
	if (PAGE_ONLY[path] && !deps.pageOnly) return (json(res, 403, { error: `only brij's page can ${PAGE_ONLY[path]}: reload it`, reload: true }), true);
	let view = feed.view();
	const thread = str(b.thread, 80);
	try {
		view = await feed.fresh();
	} catch (e) {
		return (refused(res, json, e), true);
	}
	const known = (t: string) => Boolean(view.threads[t]) || view.messages.some((m) => m.thread === t);
	if (path === "/api/send-draft") {
		if (!known(thread)) return (json(res, 404, { error: `no thread ${thread}` }), true);
		if (!view.threads[thread]?.draft) return (json(res, 409, { error: "that thread is not a draft", code: "not-draft" }), true);
		return run("send-draft", { thread, ...who }, (r) => ({ thread, draft: false, sentAt: r.sentAt ?? null, changed: Boolean(r.changed) }));
	}
	if (path === "/api/close-request") {
		// Close is a request, "close this if it's done", never a close itself: katy hears a close request; the thread is
		// checking until katy replies there or closes it. A second click while checking asks nothing more (katy's rule).
		if (!known(thread)) return (json(res, 404, { error: `no thread ${thread}` }), true);
		if (view.threads[thread]?.state === "resolved") return (json(res, 409, { error: "that thread is already closed", state: "resolved" }), true);
		return run("close-request", { thread, ...who }, (r) => ({ thread, checking: view.threads[thread]?.checking ?? r.at ?? new Date().toISOString(), ...(r.already ? { already: true } : {}) }));
	}
	if (path === "/api/help-request") {
		// Help (a button on messages that has katy explain the thing and recommend how to proceed safely): katy hears a
		// help request about one of the thread's messages (or the thread); the thread is asked: help until katy says
		// something in it. Asking again meanwhile asks nothing more.
		if (!supports(katy.link().version, 1, 18)) return (json(res, 409, { error: "this katy predates Help (katy-rpc 1.18.0): update the katy cape", code: "unsupported" }), true);
		if (!known(thread)) return (json(res, 404, { error: `no thread ${thread}` }), true);
		const message = given(b.message) ? str(b.message, 80) : "";
		return run("help-request", { thread, ...(message ? { message } : {}), ...who }, (r) => ({ id: r.id, thread, about: r.about ?? (message ? "message" : "thread"), ...(message ? { message } : {}), asked: "help", ...(r.already ? { already: true } : {}) }));
	}
	if (path === "/api/thread-request") {
		// The thread's quick actions (a picker where Close sat, to say in two clicks how katy should engage with the
		// thread): Where's this at?,
		// Explain / help, Go with your recommendation, Snooze, Wrap up (the close request) and Drop it.
		if (!supports(katy.link().version, 1, 18)) return (json(res, 409, { error: "this katy predates quick actions (katy-rpc 1.18.0): update the katy cape", code: "unsupported" }), true);
		if (!known(thread)) return (json(res, 404, { error: `no thread ${thread}` }), true);
		const kind = str(b.kind, 20);
		if (!["status", "help", "proceed", "snooze", "close", "drop"].includes(kind)) return (json(res, 400, { error: 'kind is one of "status", "help", "proceed", "snooze", "close", "drop"' }), true);
		if (view.threads[thread]?.state === "resolved" && kind !== "status" && kind !== "help") return (json(res, 409, { error: "that thread is already closed", state: "resolved" }), true);
		const extra = { ...(given(b.message) ? { message: str(b.message, 80) } : {}), ...(kind === "snooze" ? { until: str(b.until, 40) } : {}) };
		return run("thread-request", { thread, kind, ...extra, ...who }, (r) => ({ id: r.id, thread, kind, ...(r.until ? { until: r.until } : {}), ...(r.label ? { label: r.label } : {}), ...(r.already ? { already: true } : {}) }));
	}
	if (path === "/api/park") {
		// Park or Unpark (katy-rpc 1.26.68 `park` / `unpark`): an idea or spec kept for later, out of the sweep's way. Not a
		// snooze (no wake time); katy isn't asked anything, and unparks it on the pilot's next word there.
		if (!supports(katy.link().version, ...PARKING)) return (json(res, 409, { error: "this katy predates parked threads (katy-rpc 1.26.68): update the katy cape", code: "unsupported" }), true);
		if (!known(thread)) return (json(res, 404, { error: `no thread ${thread}` }), true);
		if (typeof b.parked !== "boolean") return (json(res, 400, { error: "parked is true (park) or false (unpark)", code: "invalid" }), true);
		const park = b.parked;
		if (park && view.threads[thread]?.state !== "open") return (json(res, 409, { error: "only an open thread can be parked", state: view.threads[thread]?.state ?? null }), true);
		return run(park ? "park" : "unpark", { thread, ...who }, (r) => ({ thread, parked: Boolean(r.parked), ...(typeof r.at === "string" ? { at: r.at } : {}), changed: Boolean(r.changed) }));
	}
	if (path === "/api/rename") {
		// Rename (katy-rpc 1.27.6 `thread-title`): the pilot retitles any thread, katy's too, open or closed, when its first
		// message made a poor title. katy isn't asked anything; it reads the new title with the thread.
		if (!supports(katy.link().version, ...RETITLE)) return (json(res, 409, { error: "this katy predates renaming threads (katy-rpc 1.27.6): update the katy cape", code: "unsupported" }), true);
		if (!known(thread)) return (json(res, 404, { error: `no thread ${thread}` }), true);
		if (view.threads[thread]?.state === "deleted") return (json(res, 409, { error: "that thread was deleted", state: "deleted" }), true);
		const title = typeof b.title === "string" ? b.title.replace(/\s+/g, " ").trim().slice(0, TITLE_MAX) : "";
		if (!title) return (json(res, 400, { error: "give the thread a title", code: "invalid" }), true);
		return run("thread-title", { thread, title, ...who, ...secretsOf({ secrets: b.secrets }) }, (r) => ({ thread, title: typeof r.title === "string" ? r.title : title, changed: Boolean(r.changed) }));
	}
	if (path === "/api/unsettle") {
		// Undo an answer katy settled from the pilot's typed word: the question's buttons are live again; katy hears it.
		if (!supports(katy.link().version, 1, 18)) return (json(res, 409, { error: "this katy predates settled answers (katy-rpc 1.18.0)", code: "unsupported" }), true);
		const question = str(b.options, 80);
		const o = view.messages.flatMap((m) => [...(m.options ? [m.options] : []), ...m.replies.flatMap((r) => (r.options ? [r.options] : []))]).find((x) => x.id === question);
		if (!o) return (json(res, 404, { error: `no options ${question}` }), true);
		if (o.state !== "chosen" || !o.settled) return (json(res, 409, { error: "only an answer katy settled from your message can be undone", state: o.state }), true);
		return run("unsettle", { question, ...who }, (r) => ({ id: r.id, options: question, state: "pending" }));
	}
	if (path === "/api/seen") {
		if (!known(thread)) return (json(res, 404, { error: `no thread ${thread}` }), true);
		if (!view.threads[thread]?.new) return (json(res, 200, { thread, new: null }), true);
		return run("seen", { thread, ...who }, () => ({ thread, new: null }));
	}
	if (path === "/api/choose") {
		// An option's button (a click instead of typing the word): katy's answer,
		// which katy hears with its label; the pick is recorded on the question.
		const question = str(b.options, 80);
		const option = str(b.choice, 80);
		const o = view.messages.flatMap((m) => [...(m.options ? [m.options] : []), ...m.replies.flatMap((r) => (r.options ? [r.options] : []))]).find((x) => x.id === question);
		if (!o) return (json(res, 404, { error: `no options ${question}` }), true);
		if (o.state !== "pending") return (json(res, 409, { error: o.state === "chosen" ? "already picked" : "expired: ask katy again", state: o.state }), true);
		if (!o.items.some((x) => x.key === option)) return (json(res, 400, { error: `no option ${option}` }), true);
		return run("answer", { question, option, ...who }, (r) => ({ id: r.id, thread: r.thread ?? null, state: "queued", choice: { reply: question, key: option }, label: r.label }));
	}
	if (path === "/api/proposal") {
		const id = str(b.id, 80);
		const decision = str(b.decision, 20);
		if (decision !== "approve" && decision !== "decline") return (json(res, 400, { error: 'decision is "approve" or "decline"' }), true);
		const m = view.messages.find((x) => x.proposal?.id === id || x.replies.some((r) => r.proposal?.id === id));
		const p = m?.proposal?.id === id ? m.proposal : m?.replies.find((r) => r.proposal?.id === id)?.proposal;
		if (!m || !p) return (json(res, 404, { error: `no proposal ${id}` }), true);
		if (p.state !== "pending") return (json(res, 409, { error: `already ${p.state}`, state: p.state }), true);
		return run(decision === "approve" ? "proposal-approve" : "proposal-decline", { thread: m.thread, ...who }, () => ({ id, state: decision === "approve" ? "approved" : "declined" }));
	}
	if (path === "/api/resolve" || path === "/api/reopen" || path === "/api/delete") {
		// Close anyway (after the page's 10 s Keep countdown), Reopen, and Delete (closed only: a tombstone; katy deletes the
		// thread's images).
		if (!known(thread)) return (json(res, 404, { error: `no thread ${thread}` }), true);
		const st = view.threads[thread]?.state ?? "open";
		if (path === "/api/resolve") {
			if (st === "resolved") return (json(res, 200, { thread, state: st }), true);
			return run("close", { thread, ...who }, () => ({ thread, state: "resolved" }));
		}
		if (path === "/api/reopen") {
			if (st !== "resolved") return (json(res, 200, { thread, state: st }), true);
			return run("reopen", { thread, ...who }, () => ({ thread, state: "open" }));
		}
		if (st !== "resolved") return (json(res, 409, { error: "close the thread before deleting it", state: st }), true);
		return run("delete", { thread, ...who }, (r) => ({ thread, state: "deleted", images: r.images ?? 0 }));
	}
	return false;
}

// ---- images: pasted or dropped into a box, kept machine-local in katy's images folder, which `katy:tell --images` names

/** Whether katy's rpc version is at least major.minor.patch (`1.13.0` for activity and auto-return; patch 0 if not given). */
export function supports(version: string | null | undefined, major: number, minor: number, patch = 0): boolean {
	const m = /^(\d+)\.(\d+)(?:\.(\d+))?/.exec(version ?? "");
	if (!m) return false;
	const [a, b, c] = [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)];
	return a !== major ? a > major : b !== minor ? b > minor : c >= patch;
}

/** katy's images folder in the hero (`.nosedive/local/katy/images/`): an app puts a message's images there first. */
export const imagesDir = (main: string) => join(main, ".nosedive", "local", "katy", "images");
export const IMAGE_TYPES: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" };
export const IMAGE_MAX = 10 * 1024 * 1024;
const IMAGE_NAME = /^[a-z0-9]{8,40}\.(png|jpg|gif|webp)$/;
const CONTENT_TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", gif: "image/gif", webp: "image/webp" };

/** Whether a file starts like the image type its name says (so an upload can't pass off anything else as one). */
export function looksLike(ext: string, data: Buffer): boolean {
	if (ext === "png") return data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
	if (ext === "jpg") return data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
	if (ext === "gif") return data.subarray(0, 4).toString("latin1") === "GIF8";
	if (ext === "webp") return data.subarray(0, 4).toString("latin1") === "RIFF" && data.subarray(8, 12).toString("latin1") === "WEBP";
	return false;
}

/** Removes images brij took that no message names and are older than `ageMs` (unsent attachments), returning how many. */
export function pruneImages(main: string, keep: Set<string>, ageMs = 24 * 3600_000): number {
	let n = 0;
	let names: string[] = [];
	try {
		names = readdirSync(imagesDir(main));
	} catch {
		return 0;
	}
	for (const name of names) {
		if (!IMAGE_NAME.test(name) || keep.has(name)) continue;
		try {
			if (Date.now() - statSync(join(imagesDir(main), name)).mtimeMs < ageMs) continue;
			unlinkSync(join(imagesDir(main), name));
			n++;
		} catch {}
	}
	return n;
}

/** `POST /api/image` (the raw bytes, with their type) and `GET /api/image/<name>`, behind the token; answers whether it handled it. */
export async function imageRoute(main: string, req: IncomingMessage, res: ServerResponse, url: URL, json: Json): Promise<boolean> {
	const get = req.method === "GET" ? url.pathname.match(/^\/api\/image\/([^/]+)$/) : null;
	if (get) {
		let name = "";
		try {
			name = decodeURIComponent(get[1]!);
		} catch {}
		let data: Buffer | null = null;
		if (IMAGE_NAME.test(name) || /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.(png|jpe?g|gif|webp)$/i.test(name)) {
			try {
				data = readFileSync(join(imagesDir(main), name));
			} catch {}
		}
		if (!data) {
			res.writeHead(404, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
			res.end("brij: that image isn't on this machine\n");
			return true;
		}
		const ext = name.split(".").pop()!.toLowerCase().replace("jpeg", "jpg");
		res.writeHead(200, { "content-type": CONTENT_TYPES[ext] ?? "application/octet-stream", "cache-control": "private, max-age=86400", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'" });
		res.end(data);
		return true;
	}
	if (req.method !== "POST" || url.pathname !== "/api/image") return false;
	const ext = IMAGE_TYPES[String(req.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase()];
	if (!ext) return (json(res, 415, { error: "attach a PNG, JPEG, GIF or WebP image" }), true);
	let data: Buffer;
	try {
		data = await raw(req, IMAGE_MAX);
	} catch {
		return (json(res, 413, { error: `images are capped at ${IMAGE_MAX / 1024 / 1024} MB` }), true);
	}
	if (!looksLike(ext, data)) return (json(res, 400, { error: `that isn't a ${ext} image` }), true);
	const name = `${Date.now().toString(36)}${randomBytes(6).toString("hex")}.${ext}`;
	mkdirSync(imagesDir(main), { recursive: true });
	writeFileSync(join(imagesDir(main), name), data, { mode: 0o600 });
	return (json(res, 200, { name, url: `/api/image/${name}`, bytes: data.length }), true);
}

/** At most this many threads in one Sweep (its instruction stays well under katy's 16 KB message cap). */
export const SWEEP_MAX = 60;
/** What a parked thread weighs toward Sweep's near and over marks (katy-rpc 1.26.68's design), an open one weighing 1. */
export const PARKED_SWEEP_WEIGHT = 0.1;
/** The group headers of Katy's Sweep proposal, in order: each header says what its icon means, so no legend is needed. */
export const SWEEP_GROUPS = ["✅ Close", "🔁 Keep: work running", "⏳ Keep: waiting on you", "💡 Keep: parked idea or spec"] as const;
const oneLine = (t: string, n: number) => {
	const g = t.replace(/\s+/g, " ").trim();
	return g.length > n ? `${g.slice(0, n - 1)}\u2026` : g;
};
/** A title as a markdown link's text: brackets, which would end the link early, become parentheses. */
const linkText = (t: string) => t.replace(/\[/g, "(").replace(/\]/g, ")");

/**
 * Sweep's message to Katy (ask Katy for their take on all open threads in view, in a new thread, with a chance for the
 * pilot to push back before Katy cleans house): the pilot's line, and the instruction Katy follows: propose keep or
 * close per thread, grouped by action under headers that say what each icon means (rows keep their numbers), ask
 * before closing, close only what the pilot agreed, each with its finding, then sum up. With more threads in view than
 * it sends (`total`, past SWEEP_MAX), both say it takes the first N of them.
 */
export function sweepRequest(all: { id: string; title: string; state?: string; parked?: boolean; draft?: boolean }[], scope: string, total = all.length): { text: string; instruction: string } {
	const n = all.length;
	const drafts = all.filter((t) => t.draft);
	const visible = all.filter((t) => !t.draft);
	// Parked threads (katy-rpc 1.26.68) are left out of the rows: one compact line closes the list. Only parked ones in
	// view: a sweep of parked threads, reviewed row by row.
	const inPlay = visible.filter((t) => !t.parked);
	const parkedOnly = !inPlay.length;
	const threads = parkedOnly ? visible : inPlay;
	const parked = parkedOnly ? [] : visible.filter((t) => t.parked);
	const first = total > n ? `first ${n} of ${total}` : "";
	// The count is the numbered rows'; parked ones are named apart.
	const rows = threads.length;
	const apart = `${parked.length ? `; ${parked.length} parked listed apart` : ""}${drafts.length ? `; ${drafts.length} ${drafts.length === 1 ? "draft" : "drafts"} listed apart` : ""}`;
	const text = rows ? `Sweep: review ${first ? `the ${first} threads` : rows === 1 ? "this thread" : `these ${rows} threads`} (${oneLine(scope, 80)}${apart}) and propose keep or close for each` : `Sweep: no threads to review (${oneLine(scope, 80)}${apart})`;
	const instruction = [
		"Sweep, from the pilot's Sweep button in brij. Nothing closes until the pilot agrees.",
		"1. In this thread, post one message proposing close or keep for each thread below, laid out so it reads at a glance:",
		`   - the rows grouped by action, in this order, each group headed by its header and count (e.g. \`${SWEEP_GROUPS[0]} (4)\`), leaving out empty groups: ${SWEEP_GROUPS.map((g) => `\`${g} (count)\``).join(", ")};`,
		"   - under its header, one thread per line, in every group (never several threads packed into one line): each row `N. [<title>](brij:thread/<id>): <one-line reason>`, keeping its number N and its thread id from the list below, the title a link brij opens the thread from (for a close, the reason is the finding you would close it with);",
		"   - last, the line `Close N, keep M.`",
		'2. Then, in this thread, katy:ask "Apply these closes?" with the options "Apply as proposed" (recommended) and "Hold off".',
		"3. If the pilot replies to flip a row or push back, take it, restate the grouped list in the same layout, and ask again.",
		"4. Only on Apply (or Go with your recommendation): for each thread agreed to close, say its one-line finding in that thread, then close it. Close nothing else; a kept thread stays as it is.",
		"5. Then post a summary in this thread: closed N, kept M, each by its title, linked the same way. On Hold off, close nothing and say so.",
		"Never close this Sweep thread while its question is pending; the pilot can reopen any closed thread.",
		...(parkedOnly && all.some((t) => t.parked) ? ["This is a sweep of parked threads (ideas or specs kept for later): review each row as above."] : []),
		...(parked.length ? ["The Parked line after the list names threads kept for later, each title already a thread link: leave them out of the rows, carry that line into your proposal as it is, and review them row by row only in a sweep of parked threads."] : []),
		...(drafts.length ? ["The Drafts line names messages the pilot has not sent: leave them out of every row and do not act on them."] : []),
		"",
		`Threads (${oneLine(scope, 80)}${first ? `, the ${first}: run Sweep again for the rest` : ""}):`,
		...threads.map((t, i) => `${i + 1}. ${t.id}${t.state === "resolved" ? " (closed)" : ""}: ${oneLine(t.title, 120)}`),
		// Each parked thread already a link (brij#185), so Katy carries the line as it is, with no lookup of its id.
		...(parked.length ? [`Parked (${parked.length}): ${parked.map((t) => `[${linkText(oneLine(t.title, 40))}](brij:thread/${t.id})`).join(", ")}`] : []),
		...(drafts.length ? [`Drafts (${drafts.length}): ${drafts.map((t) => `[${linkText(oneLine(t.title, 40))}](brij:thread/${t.id})`).join(", ")}`] : []),
	].join("\n");
	return { text, instruction };
}

/** katy-rpc 1.26.23: `efforts --match <words>` answers the effort roots whose name or gist match the pilot's words. */
export const EFFORT_MATCH: [number, number, number] = [1, 26, 23];

/** katy-rpc 1.26.68: the pilot parks a thread (out of the sweep's way) and unparks it; katy:thread marks it `parked`. */
export const PARKING: [number, number, number] = [1, 26, 68];

/** katy-rpc 1.27.6: the pilot retitles any thread (`thread-title`); katy:thread lists its new title. */
export const RETITLE: [number, number, number] = [1, 27, 6];
/** The katy-rpc that can ask the pilot about a secret in their words (`secrets`, `confirm`, the `secret` code). */
export const SECRETS: [number, number, number] = [1, 31, 0];
/** What comes before the pilot's words in a new effort's message. */
export const NEW_EFFORT = "Focus on something new: ";
/** The longest title katy keeps for a thread. */
export const TITLE_MAX = 120;

/**
 * Focus on something new (the pilot says in words what Katy should focus on, and Katy starts a new effort with the pilot as
 * lead): the pilot's line, and Katy's instruction: first look for an effort that already fits (`katy:efforts --match`
 * when katy has it, `match`, katy-rpc 1.26.23; else `katy:efforts`) and recommend focusing on it; otherwise propose a
 * name and branch, create with katy:effort --new (the pilot as lead) and switch only on their yes.
 */
export function newEffortRequest(words: string, pilot: string, match = false): { text: string; instruction: string } {
	const said = words.replace(/\s+/g, " ").trim();
	const text = `${NEW_EFFORT}${said}`;
	// The words go as one argument, quoted however katy's shell quotes (POSIX and PowerShell differ): brij quotes nothing.
	const look = match ? "katy:efforts --match <the pilot's words below, as one argument, quoted for your shell (POSIX and PowerShell quote differently)>; a match marked weak (one word of its gist) is only a mention, never the recommendation, and the retired ones are left out" : "katy:efforts, comparing each effort's name (and gist, if shown) with the pilot's words";
	const instruction = [
		"New effort, from the pilot's Focus on something new in brij. Nothing is created or switched until the pilot says yes.",
		`0. First check the efforts that exist, on every branch: ${look}. If one of the pilot's own fits, recommend it instead: in this thread, katy:ask "Focus on <name>?" with the options "Focus on <name>" (recommended, naming its branch and what it's for) and "Start a new effort"; on Focus on <name>, switch with KATY_SESSION=<session> katy:effort <name> and stop here. If an effort another pilot leads fits: name it and its lead, and ask whether to help on it or start a new one anyway; to help, switch with KATY_SESSION=<session> katy:effort <name>, which joins it as its helper (it stays its lead's), and stop here. Go on to 1 only when none fits or the pilot picks Start a new effort.`,
		`1. From the pilot's words, propose an effort: a name (lowercase kebab, 1 to 40 letters, digits and dashes) and its branch (nosedive/effort/<name>, unless the hero names branches otherwise), with one line on what it's for; the lead is ${pilot}.`,
		'2. In this thread, katy:ask "Start this effort?" with the options "Start it" (recommended) and "Not yet"; the pilot may reply with another name or scope: restate and ask again.',
		`3. Only on Start it: katy:effort --new <name> --branch <branch> --pilot ${pilot}, then ask again before focusing on it ("Focus on <name> now? Katy moves your main checkout to <branch>"), and switch only on that yes.`,
		"4. Say in this thread what you created and where the checkout is.",
		"",
		`The pilot's words: ${said}`,
	].join("\n");
	return { text, instruction };
}

/**
 * The name katy takes for `name`: the hero mode (`hero`, or a page's older `main`) as the katy of `version` knows it,
 * `hero` from katy-rpc 1.26.22 on and `main` before; an effort's name as given.
 */
export function toKaty<T extends string | null | undefined>(name: T, version: string | null | undefined): T {
	return (isHero(name) ? (supports(version, ...HERO_SINCE) ? "hero" : "main") : name) as T;
}
