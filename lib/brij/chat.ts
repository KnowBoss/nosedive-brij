import type { IncomingMessage, ServerResponse } from "node:http";
import { BrijError } from "./hero.ts";
import { type Katy, type KatyLink } from "./katy.ts";
import { type Pilot, pilotCommands } from "./pilot.ts";
import { type ChatView, chatView } from "./view.ts";

// brij's chat: the page's endpoints, each one katy command over brij's katy:rpc (katy-owns-the-conversation). brij keeps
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

/** The conversation as brij last read it from katy, kept current on katy's `changed` events. */
export function chatFeed(deps: ChatDeps) {
	let view: ChatView = { messages: [], threads: {}, lastAck: null };
	let json = "";
	let running = false;
	let again = false;
	let timer: NodeJS.Timeout | null = null;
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
					const result = await deps.katy.call("thread", { limit: 5000 });
					const next = chatView(result as never);
					const text = JSON.stringify(next);
					if (text !== json) {
						json = text;
						view = next;
						deps.send("messages", view);
					}
				} catch (e) {
					deps.err(`brij: couldn't read katy's conversation: ${(e as Error).message}`);
				}
			} while (again);
		} finally {
			running = false;
		}
	};
	/** Reads the conversation again soon (a burst of `changed` events is one read). */
	const refresh = () => {
		if (timer) return;
		timer = setTimeout(() => {
			timer = null;
			void read();
		}, 30);
	};
	return { view: () => view, json: () => json, refresh, read, stop: () => timer && clearTimeout(timer) };
}
export type ChatFeed = ReturnType<typeof chatFeed>;

/** What the page shows of katy: its presence, and the rpc's state (a missing katy cape is not a missing session). */
export function katyView(link: KatyLink) {
	const p = link.presence;
	const presence = !p ? null : p.state === "disconnected" ? { state: "disconnected" as const, name: "katy" } : { state: p.state, name: "katy", session: p.session, harness: p.harness, host: p.host, since: p.connectedAt, mode: p.mode };
	return {
		katy: link.state === "ready" ? presence : null,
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
	return json(res, typeof b.status === "number" && b.status >= 400 && b.status < 600 ? b.status : 500, { error: b.message ?? String(e), code: b.code ?? "failed" });
}

/**
 * The chat's endpoints; answers whether it handled the request. `b` is its JSON body. Each write goes to katy with the
 * pilot (`--pilot`, `--device`, `--via brij`) and a key.
 */
export async function chatRoute(deps: ChatDeps & { feed: ChatFeed; json: Json }, path: string, b: Record<string, unknown>, res: ServerResponse): Promise<boolean> {
	const { katy, pilot, feed, json } = deps;
	const who = { pilot: pilot.user, device: pilot.device, via: "brij" };
	const run = async (method: string, params: Record<string, unknown>, answer: (r: Record<string, any>) => unknown) => {
		try {
			const r = await katy.call(method, params);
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
		if (!text && !images.length) return (json(res, 400, { error: "a message needs text or an image" }), true);
		// A command, `/katy:<name>` alone: the pilot invoking it; its instruction goes with it.
		const qa = /^\/katy:(\S*)$/.exec(text);
		let command: { name: string; instruction: string } | undefined;
		if (qa) {
			const mine = pilotCommands(pilot);
			command = mine.find((x) => x.name === qa[1]);
			if (!command) return (json(res, 400, { error: `no command /katy:${qa[1]}: your pilot doc's katy.commands has ${mine.map((x) => x.name).join(", ") || "none"}` }), true);
		}
		const params: Record<string, unknown> = { text: text || "(an image)", ...who, ...(given(b.thread) ? { thread: str(b.thread, 80) } : {}), ...(images.length ? { images } : {}), ...(command ? { command: command.name, instruction: command.instruction } : {}) };
		const key = keyOf(b.idem);
		if (key) params.key = key;
		return run("tell", params, (r) => ({ id: r.id, thread: r.thread ?? r.id, state: "queued", ...(r.duplicate ? { duplicate: true } : {}) }));
	}
	if (path === "/api/retract" || path === "/api/undo") {
		// Retract (or the bridge's Undo): until katy heard it. Not yet handed to katy, katy never sees it; handed over, katy's
		// next wait gets a retract. Heard: too late (katy's code `read`).
		const id = str(b.id, 80);
		const m = feed.view().messages.find((x) => x.id === id && x.from === "pilot");
		try {
			const r = await katy.call("withdraw", { id });
			feed.refresh();
			deps.wrote?.();
			if (path === "/api/undo") return (json(res, 200, { id, thread: m?.thread ?? id, text: m?.text ?? "", images: m?.images ?? [], undone: true }), true);
			return (json(res, 200, { id, state: "retracted", retracted: Boolean(r.retracted) }), true);
		} catch (e) {
			if ((e as BrijError).code === "read") return (json(res, 409, { error: "katy already heard it: too late to retract; send a correction instead", state: m?.state ?? "heard" }), true);
			return (refused(res, json, e), true);
		}
	}
	return false;
}
