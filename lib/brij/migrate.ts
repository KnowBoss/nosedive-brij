import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { brijDir, readText } from "./hero.ts";
import type { Katy } from "./katy.ts";

// The team bridge's chat, moved into katy's conversation once (goal brij-chat-moves-to-katy; the brij memo, "Chat state":
// "Migration: the first brij start reads team-nosedive's .nosedive/local/bridge-chat.json and the ref's bridge-chat.json
// (and its older chat/messages.json), merged by message, then katy's next save writes the conversation and drops the old
// paths, once"). brij reads the state ref's copies through `katy:state-file` and writes through `katy:import`: no
// state-ref code here. The bridge's ids become uuids derived from them, so two machines import the same events once.

/** The bridge's chat file, its images, and its old paths on the pilot's state ref (the newer first). */
export const bridgeChatFile = (main: string) => join(main, ".nosedive", "local", "bridge-chat.json");
export const bridgeImages = (main: string) => join(main, ".nosedive", "local", "bridge-images");
export const REF_PATHS = ["bridge-chat.json", "chat/messages.json"] as const;
/** What brij migrated, and when: `.nosedive/local/brij/migrated.json`. */
export const migratedFile = (main: string) => join(brijDir(main), "migrated.json");
/** katy's images folder, where a migrated message's images go. */
export const katyImages = (main: string) => join(main, ".nosedive", "local", "katy", "images");

type Options = { id: string; items: { key: string; label: string; hint?: string }[]; recommended: string | null; state: string; chosen: string | null; decidedAt: string | null };
type Reply = { at: string; text: string; proposal?: { id: string; state: string }; options?: Options };
export type BridgeMessage = {
	id: string;
	thread?: string;
	text: string;
	at: string;
	from: "pilot" | "session";
	state: string;
	retractedAt?: string | null;
	replies?: Reply[];
	choice?: { reply: string; key: string };
	command?: { name: string; instruction?: string };
	images?: string[];
};
export type BridgeThread = { state: string; updatedAt?: string; resolvedAt?: string | null; closedBy?: "pilot" | "session"; checking?: string | null; new?: string | null };
export type BridgeChat = { messages: BridgeMessage[]; lastAck: string | null; threads: Record<string, BridgeThread> };

/** A bridge chat file's content, or null when it isn't one. */
export function parseChat(text: string | null | undefined): BridgeChat | null {
	if (!text) return null;
	try {
		const v = JSON.parse(text) as Partial<BridgeChat>;
		if (!v || typeof v !== "object" || !Array.isArray(v.messages)) return null;
		const messages = v.messages.filter((m): m is BridgeMessage => Boolean(m) && typeof m.id === "string" && typeof m.at === "string");
		return { messages, lastAck: typeof v.lastAck === "string" ? v.lastAck : null, threads: v.threads && typeof v.threads === "object" ? v.threads : {} };
	} catch {
		return null;
	}
}

const STATES = ["held", "sent", "heard", "answered", "retracted"];
/**
 * Bridge chats as one, by the bridge's own rule (its state code's `mergeChat`): every message by id, the further-along
 * copy of each, in time order; each thread's state by its latest update; a deleted thread drops its messages.
 */
export function mergeChats(chats: (BridgeChat | null)[]): BridgeChat | null {
	const have = chats.filter((c): c is BridgeChat => Boolean(c));
	if (!have.length) return null;
	const rank = (m: BridgeMessage) => STATES.indexOf(m.state ?? "") * 1000 + (m.replies?.length ?? 0);
	const by = new Map<string, BridgeMessage>();
	const threads: Record<string, BridgeThread> = {};
	for (const c of have) {
		for (const m of c.messages) {
			const had = by.get(m.id);
			if (!had || rank(m) > rank(had)) by.set(m.id, m);
		}
		for (const [id, t] of Object.entries(c.threads)) if (!threads[id] || String(t.updatedAt ?? "") > String(threads[id]!.updatedAt ?? "")) threads[id] = t;
	}
	const threadOf = (m: BridgeMessage) => m.thread ?? m.id;
	const messages = [...by.values()].filter((m) => threads[threadOf(m)]?.state !== "deleted").sort((p, q) => String(p.at).localeCompare(String(q.at)));
	const lastAck = have.map((c) => c.lastAck).filter(Boolean).sort().at(-1) ?? null;
	return { messages, lastAck, threads };
}

/** brij's cape id: the namespace a bridge id is turned into a uuid in. */
const NAMESPACE = "01a25ba0-ea7a-710b-825b-db3b94cdf99a";
/** A uuid (version 5 style) derived from a bridge id: the same on every machine, so an import there adds nothing twice. */
export function bridgeUuid(name: string): string {
	const b = createHash("sha1").update(Buffer.from(NAMESPACE.replace(/-/g, ""), "hex")).update(`bridge:${name}`, "utf8").digest().subarray(0, 16);
	b[6] = (b[6]! & 15) | 80;
	b[8] = (b[8]! & 63) | 128;
	const h = b.toString("hex");
	return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;
const IMAGE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.(png|jpe?g|gif|webp)$/i;
const SESSION = "bridge";

/**
 * The bridge's chat as katy events: each pilot message (an option's pick as katy's `answer`), each of the session's notes
 * and replies (options as a `question`; each reply under a pilot message names it, `replyTo`, so it stays nested there), each closed or deleted
 * thread, each pending close request. `heard`: what the bridge's session had heard; the rest (messages it never heard,
 * close requests it never answered) wait for the next katy. `images`: the bridge's image files the messages name.
 */
export function bridgeToKaty(chat: BridgeChat, user: string): { events: Record<string, unknown>[]; heard: string[]; images: string[] } {
	const U = bridgeUuid;
	const events: Record<string, unknown>[] = [];
	const heard: string[] = [];
	const images = new Set<string>();
	const options = new Map<string, Options>();
	for (const m of chat.messages) for (const r of m.replies ?? []) if (r.options?.id) options.set(r.options.id, r.options);
	const answered = new Set<string>();
	const threadOf = (m: BridgeMessage) => m.thread ?? m.id;
	const inThread = (m: BridgeMessage) => (threadOf(m) !== m.id ? { thread: U(threadOf(m)) } : {});
	const optionId = (o: Options, key: string) => U(`${o.id}:${key}`);
	for (const m of chat.messages) {
		if (chat.threads[threadOf(m)]?.state === "deleted") continue;
		const id = U(m.id);
		const tid = U(threadOf(m));
		if (m.from === "pilot") {
			const o = m.choice ? options.get(m.choice.reply) : undefined;
			if (o && o.items.some((x) => x.key === m.choice!.key) && !answered.has(o.id)) {
				answered.add(o.id);
				events.push({ kind: "answer", id, at: m.at, question: U(o.id), option: optionId(o, m.choice!.key), user });
			} else {
				const pics = (m.images ?? []).filter((n) => IMAGE.test(n));
				for (const n of pics) images.add(n);
				const command = m.command && SLUG.test(m.command.name) ? { name: m.command.name, ...(m.command.instruction ? { instruction: m.command.instruction } : {}) } : undefined;
				events.push({ kind: "message", id, at: m.at, from: "pilot", text: m.text?.trim() ? m.text : "(an image)", user, ...inThread(m), ...(pics.length ? { images: pics } : {}), ...(command ? { command } : {}) });
				if (m.state === "retracted") events.push({ kind: "withdraw", id, at: m.retractedAt ?? m.at });
			}
			if (m.state === "heard" || m.state === "answered") heard.push(id);
		} else {
			events.push({ kind: "message", id, at: m.at, from: "katy", text: m.text?.trim() ? m.text : "(a note)", session: SESSION, ...inThread(m) });
		}
		// The bridge nested each reply under its message: katy's replyTo keeps it there (brij nests only what names its message).
		const under = m.from === "pilot" ? { replyTo: id } : {};
		(m.replies ?? []).forEach((r, i) => {
			if (r.options?.id && r.options.items?.length) {
				const o = r.options;
				const rec = o.recommended && o.items.some((x) => x.key === o.recommended) ? { recommended: optionId(o, o.recommended) } : {};
				events.push({ kind: "question", id: U(o.id), at: r.at, text: r.text?.trim() ? r.text : "Pick one", options: o.items.slice(0, 8).map((x) => ({ id: optionId(o, x.key), label: x.label, ...(x.hint ? { hint: x.hint } : {}) })), session: SESSION, thread: tid, ...under, ...rec });
				return;
			}
			// A decided proposal becomes a plain note: its Approve or Decline was the bridge's, and katy's own record of one is a request.
			const reply = { kind: "message", id: U(`${m.id}:r${i}`), at: r.at, from: "katy", text: r.text?.trim() ? r.text : "(a reply)", session: SESSION, thread: tid, ...under } as Record<string, unknown>;
			if (r.proposal && r.proposal.state === "pending") reply.proposal = true;
			events.push(reply);
		});
	}
	// Picks the bridge recorded on options with no pick message left (or none at all): the answer, heard.
	for (const o of options.values()) {
		if (o.state !== "chosen" || !o.chosen || answered.has(o.id) || !o.items.some((x) => x.key === o.chosen)) continue;
		answered.add(o.id);
		const id = U(`${o.id}:answer`);
		events.push({ kind: "answer", id, at: o.decidedAt ?? new Date(0).toISOString(), question: U(o.id), option: optionId(o, o.chosen), user });
		heard.push(id);
	}
	const has = new Set(chat.messages.map(threadOf));
	for (const [t, th] of Object.entries(chat.threads)) {
		const tid = U(t);
		const at = th.updatedAt ?? th.resolvedAt ?? th.checking ?? new Date(0).toISOString();
		if (th.state === "deleted") {
			const id = U(`${t}:deleted`);
			events.push({ kind: "thread", id, at, thread: tid, action: "deleted", by: "pilot", user, count: 0 });
			heard.push(id);
			continue;
		}
		if (!has.has(t)) continue;
		if (th.state === "resolved") {
			const id = U(`${t}:closed`);
			events.push({ kind: "thread", id, at: th.resolvedAt ?? at, thread: tid, action: "closed", by: th.closedBy === "session" ? "katy" : "pilot", ...(th.closedBy === "session" ? { session: SESSION } : { user }) });
			heard.push(id);
		} else if (th.checking) {
			// A close request the bridge's session never answered: katy's next wait gets it.
			events.push({ kind: "thread", id: U(`${t}:close-request:${th.checking}`), at: th.checking, thread: tid, action: "close-request", by: "pilot", user });
		}
		if (!th.new && chat.messages.some((m) => threadOf(m) === t && (m.replies ?? []).some((r) => r.options))) {
			events.push({ kind: "thread", id: U(`${t}:seen`), at, thread: tid, action: "seen", by: "pilot", user });
		}
	}
	events.sort((a, b) => String(a.at).localeCompare(String(b.at)));
	return { events, heard, images: [...images] };
}

export type Migrated = { bridge: "done" | "none"; at: string; added?: number; kept?: number; heard?: number; dropped?: string[]; from?: string[]; images?: number };

export function readMigrated(main: string): Migrated | null {
	try {
		const v = JSON.parse(readText(migratedFile(main)) ?? "") as Migrated;
		return v && (v.bridge === "done" || v.bridge === "none") ? v : null;
	} catch {
		return null;
	}
}

/**
 * Moves the team bridge's chat into katy's conversation, once per machine (`migrated.json` says it was): this machine's
 * `bridge-chat.json`, and the state ref's `bridge-chat.json` and `chat/messages.json` read through katy, merged by message;
 * the images it names copied into katy's images; imported through katy, its old ref paths named for katy's next save to
 * drop. A ref that can't be read now (offline) leaves it for the next start; the import adds nothing twice either way.
 */
export async function migrateBridgeChat(main: string, katy: Katy, user: string, err: (line: string) => void = () => {}): Promise<Migrated | null> {
	if (readMigrated(main)) return null;
	const from: string[] = [];
	const chats: (BridgeChat | null)[] = [];
	const local = parseChat(readText(bridgeChatFile(main)));
	if (local) {
		chats.push(local);
		from.push(".nosedive/local/bridge-chat.json");
	}
	let refRead = true;
	for (const path of REF_PATHS) {
		try {
			const file = await katy.call("state-file", { path });
			const chat = parseChat(file.text);
			if (chat) {
				chats.push(chat);
				from.push(`${file.ref}:${path}`);
			}
		} catch (e) {
			const code = (e as { code?: string }).code;
			// No pilot known: no state ref to read, now or later. Anything else (offline): try again next start.
			if (code !== "no-pilot") refRead = false;
			if (code !== "no-pilot") err(`brij: couldn't read the state ref's ${path} for the bridge chat's migration: ${(e as Error).message}`);
		}
	}
	const merged = mergeChats(chats);
	const at = new Date().toISOString();
	if (!merged) {
		if (!refRead) return null;
		const none: Migrated = { bridge: "none", at };
		writeMigrated(main, none);
		return none;
	}
	const { events, heard, images } = bridgeToKaty(merged, user);
	let copied = 0;
	for (const name of images) {
		const src = join(bridgeImages(main), name);
		const dst = join(katyImages(main), name);
		if (!existsSync(src) || existsSync(dst)) continue;
		try {
			mkdirSync(katyImages(main), { recursive: true });
			copyFileSync(src, dst);
			copied++;
		} catch {}
	}
	const result = await katy.call("import", { source: "bridge", events, heard, ...(refRead ? { drop: [...REF_PATHS] } : {}) });
	if (!refRead) return null;
	const done: Migrated = { bridge: "done", at, added: result.added, kept: result.kept, heard: result.heard, dropped: result.drop, from, images: copied };
	writeMigrated(main, done);
	err(`brij: moved the bridge chat into katy's conversation (${result.added} events from ${from.join(", ")})`);
	return done;
}

function writeMigrated(main: string, m: Migrated) {
	mkdirSync(brijDir(main), { recursive: true });
	writeFileSync(migratedFile(main), `${JSON.stringify(m, null, 2)}\n`);
}
