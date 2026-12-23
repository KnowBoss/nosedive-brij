// The chat as brij's page shows it, built from katy's conversation (`katy:thread`: katy's presence, threads and items).
// The page keeps the earlier bridge's shape: messages grouped by thread, each pilot
// message with its replies, a reply's options and proposal, and each thread's state. brij stores none of it: every
// `changed` event from katy:rpc rebuilds it (katy owns the conversation).

import { heroKey, HERO, isHero, OLD_HERO } from "./hero-mode.ts";

/** katy's item shapes, as `katy:thread` returns them (katy-rpc 1.0.0). */
export type KatyItem = { kind: string; id?: string; at: string; [key: string]: any };
export type KatyThread = { id: string; title?: string; state: "open" | "resolved" | "deleted"; checking: boolean; asked?: string | null; snoozed?: string | null; new: boolean; at: string; updatedAt: string; effort?: string | null; feat?: unknown; parked?: unknown; parkedAt?: unknown; parkedBy?: unknown; draft?: unknown; draftAt?: unknown; sentAt?: unknown };
/** A thread's feat as the page shows it: the doc's id and name (its id when katy knows no name). */
export type ThreadFeat = { id: string; name: string };
const QUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * katy-rpc 1.26.15's `feat` on a thread, `{ id, name }` or null, as the page shows it; null for anything else (no feat, an
 * older katy that sends none, or one that sent the bare id string).
 */
export function threadFeat(raw: unknown): ThreadFeat | null {
	if (!raw || typeof raw !== "object") return null;
	const { id, name } = raw as { id?: unknown; name?: unknown };
	if (typeof id !== "string" || !QUID.test(id)) return null;
	return { id: id.toLowerCase(), name: typeof name === "string" && name.trim() ? name.trim().slice(0, 200) : id.toLowerCase() };
}
/** katy-rpc 1.3.0 adds each thread's `effort` (null: the hero) and `newByEffort` (New threads per effort, `main` for untagged; `hero` from katy-rpc 1.26.22). */
export type KatyThreadResult = { katy?: unknown; threads: KatyThread[]; items: KatyItem[]; newByEffort?: Record<string, number> };

export type Option = { key: string; label: string; hint?: string };
/**
 * `settled`: katy took the pick from the pilot's typed word (katy-rpc 1.18.0 `settle`): the answer, and the pilot's message
 * it came from, which the page links; the pilot can undo it. `expired`: katy's idle timer spent its buttons. A newer
 * question never spends an older one: each stays live until katy settles it (brij#101).
 */
export type Options = { id: string; items: Option[]; recommended: string | null; state: "pending" | "chosen" | "expired"; chosen: string | null; decidedAt: string | null; settled?: { answer: string; message: string; via: string } };
export type Proposal = { id: string; state: "pending" | "approved" | "declined" | "superseded"; decidedAt: string | null };
/** What katy's message asks of the pilot (katy-rpc 1.9.0 `attention`, set by `--kind`): a decision, a look, or nothing. */
export type Kind = "decide" | "look" | "fyi";
/**
 * A Decide the pilot has answered, by the same rule that takes it out of `decisions`: the option picked, or null for a
 * plain Decide katy settled by speaking in its thread after the pilot's word there (brij#44, brij#119).
 */
export type Answered = { choice: string | null };
export type Reply = { id: string; at: string; text: string; proposal?: Proposal; options?: Options; kind?: Kind; answered?: Answered };
/**
 * An open Decide: katy's question not answered yet, or a message of kind decide in its open thread that katy hasn't
 * settled: a plain Decide (no buttons) waits until katy speaks in the thread after a word of the pilot's (brij#119).
 */
export type Decision = { id: string; thread: string; at: string; text: string; title?: string };
/**
 * A pilot message's state: `queued` (in katy's queue, no katy has it yet: "waiting for katy" with none connected), `sent`
 * (a katy wait handed it over), `heard` (katy acked it), `answered` (katy replied to it), `retracted` (taken back: before
 * katy had it, or after, katy hearing a retract). katy's own messages are `heard`.
 */
export type State = "queued" | "sent" | "heard" | "answered" | "retracted";
export type Message = {
	id: string;
	thread: string;
	text: string;
	at: string;
	from: "pilot" | "session";
	state: State;
	heardAt: null;
	replies: Reply[];
	title?: string;
	images?: string[];
	command?: { name: string; instruction?: string };
	/** The pilot's pick of a question's option: the question's id and the option's id; its text is the label. */
	choice?: { reply: string; key: string };
	findWork?: { agent: string; agents?: string[]; category: string; effort?: string | null };
	/** A request besides find work (push, an effort switch, help): its action. */
	request?: string;
	/** The pilot's Help (katy-rpc 1.18.0): what it asked katy to explain, a message of the thread or the thread. */
	help?: { about: string; message: string | null };
	/** A snooze's end (katy-rpc 1.18.0), an ISO time the page shows in the pilot's clock. */
	snooze?: string;
	/**
	 * An effort switch's request: its target and how katy's switchover went, from katy's `effort` items in its thread
	 * (preparing until katy's outcome says ready or failed; `branch`: where the checkout is then).
	 */
	switch?: SwitchView;
	/** katy's question or proposal that starts a thread of its own (nothing of the pilot's to hang it under). */
	options?: Options;
	proposal?: Proposal;
	kind?: Kind;
	answered?: Answered;
};
export type SwitchView = { to: string; state: "preparing" | "ready" | "failed"; branch?: string; error?: string; code?: string };
export type ThreadView = {
	state: "open" | "resolved" | "deleted";
	updatedAt: string;
	resolvedAt: string | null;
	/** Who closed it last: katy ("session", which a watching page counts down) or the pilot. */
	closedBy?: "pilot" | "session";
	checking: string | null;
	/**
	 * What the pilot asked katy there that katy hasn't answered yet (katy-rpc 1.18.0): help, status, proceed or drop; and
	 * until when the pilot snoozed it (an ISO time).
	 */
	asked: string | null;
	snoozed: string | null;
	new: string | null;
	title?: string;
	/** The effort the thread belongs to (katy-rpc 1.3.0), null for the hero (no effort): the picker's selected effort filters by it. */
	effort: string | null;
	/** The feat the thread is about (katy-rpc 1.26.15), shown under an expanded thread's title; absent when it has none. */
	feat?: ThreadFeat;
	/**
	 * Parked (katy-rpc 1.26.68 `parked: true`, `parkedAt`, `parkedBy`): an idea or spec kept for later, out of the sweep's
	 * way, listed in its own group under the open threads; when and by whom, as far as katy says. Absent when not parked,
	 * and always from an older katy, which sends no `parked`.
	 */
	parked?: { at: string | null; by: "pilot" | "katy" | null };
	/** An app-authored thread the pilot has not sent to katy yet. */
	draft?: true;
};
export type ChatView = { messages: Message[]; threads: Record<string, ThreadView>; lastAck: null; decisions: Decision[]; newByEffort: Record<string, number> };

const STATES: Record<string, State> = { queued: "queued", delivered: "sent", heard: "heard", answered: "answered", retracted: "retracted", withdrawn: "retracted" };
const pilotState = (status: unknown): State => STATES[String(status)] ?? "sent";

/** katy's conversation as the page shows it. */
export function chatView(result: KatyThreadResult): ChatView {
	const messages: Message[] = [];
	const byId = new Map<string, Message>();
	const optionsById = new Map<string, Options>();
	const proposals = new Map<string, Proposal[]>();
	const closed = new Map<string, { by: "pilot" | "session"; at: string }>();
	// Each thread's effort-switch request, settled by katy's word in it.
	const switches = new Map<string, Message>();
	const add = (m: Message) => {
		messages.push(m);
		byId.set(m.id, m);
	};
	const pilotMessage = (item: KatyItem, extra: Partial<Message> & { text: string }): Message => ({
		id: item.id!,
		thread: item.thread ?? item.id!,
		at: item.at,
		from: "pilot",
		state: pilotState(item.status),
		heardAt: null,
		replies: [],
		...extra,
	});
	/**
	 * katy's message, question or proposal: a reply under the message its `replyTo` names, else a card of its own at thread
	 * level. Never under the thread's latest pilot message by default: katy may have written it before reading that message
	 * and an answer would show under the wrong message.
	 */
	const fromKaty = (item: KatyItem, reply: Reply) => {
		const thread = item.thread ?? item.id!;
		const target = item.replyTo ? byId.get(item.replyTo) : undefined;
		// katy's word in a switch request's thread: katy has started it (no Retract, no "not heard yet").
		const switched = target?.switch ? target : switches.get(thread);
		if (switched && (switched.state === "queued" || switched.state === "sent")) switched.state = "heard";
		if (target) target.replies.push(reply);
		else add({ id: item.id!, thread, text: reply.text, at: item.at, from: "session", state: "heard", heardAt: null, replies: [], ...(reply.options ? { options: reply.options } : {}), ...(reply.proposal ? { proposal: reply.proposal } : {}), ...(item.title ? { title: item.title } : {}), ...(reply.kind ? { kind: reply.kind } : {}) });
	};
	/**
	 * katy's Decides as they come, each with its place in katy's log: a question is settled by its answer; a plain Decide
	 * (no buttons) by katy's word in its thread after a word of the pilot's there, never by the pilot's word alone, which
	 * may not answer it (brij#119). katy's word that still waits on the pilot is a Decide of its own.
	 */
	const decides: (Decision & { options?: Options; i: number })[] = [];
	/** Each thread's words in log order, the pilot's (a message, a pick) and katy's (a message, a question). */
	const words = new Map<string, { i: number; from: "pilot" | "katy" }[]>();
	const word = (thread: string, i: number, from: "pilot" | "katy") => words.set(thread, [...(words.get(thread) ?? []), { i, from }]);
	const kindOf = (v: unknown): Kind | undefined => (v === "decide" || v === "look" || v === "fyi" ? v : undefined);

	for (const [i, item] of (result.items ?? []).entries()) {
		if ((item.kind === "message" && item.from === "pilot") || (item.kind === "answer" && !item.from)) word(item.thread ?? item.question ?? item.id!, i, "pilot");
		else if ((item.kind === "message" && item.from === "katy") || item.kind === "question") word(item.thread ?? item.id!, i, "katy");
		if (item.kind === "message" && item.from === "pilot") {
			add(pilotMessage(item, { text: item.text, ...(item.images?.length ? { images: item.images } : {}), ...(item.command ? { command: item.command } : {}) }));
		} else if (item.kind === "message" && item.from === "katy") {
			const kind = kindOf(item.attention);
			const reply: Reply = { id: item.id!, at: item.at, text: item.text, ...(kind ? { kind } : {}) };
			if (kind === "decide") decides.push({ id: item.id!, thread: item.thread ?? item.id!, at: item.at, text: item.text, ...(item.title ? { title: item.title } : {}), i });
			if (item.proposal) {
				const thread = item.thread ?? item.id!;
				const list = proposals.get(thread) ?? [];
				// A newer proposal in the thread replaces a pending one (the bridge's rule).
				for (const p of list) if (p.state === "pending") p.state = "superseded";
				reply.proposal = { id: item.id!, state: "pending", decidedAt: null };
				list.push(reply.proposal);
				proposals.set(thread, list);
			}
			fromKaty(item, reply);
		} else if (item.kind === "question") {
			const thread = item.thread ?? item.id!;
			// A newer question leaves older open ones live: katy holds each open until it is answered or expires (brij#101).
			const options: Options = {
				id: item.id!,
				items: (item.options ?? []).map((o: { id: string; label: string; hint?: string }) => ({ key: o.id, label: o.label, ...(o.hint ? { hint: o.hint } : {}) })),
				recommended: item.recommended ?? null,
				// The idle timer settled its warning (katy-rpc 1.11.0 `expired`): its buttons are spent.
				state: item.answer ? "chosen" : item.expired ? "expired" : "pending",
				chosen: item.answer ?? null,
				decidedAt: item.answeredAt ?? null,
			};
			optionsById.set(options.id, options);
			// A question is a Decide unless katy said otherwise.
			const kind = kindOf(item.attention) ?? "decide";
			if (kind === "decide") decides.push({ id: item.id!, thread, at: item.at, text: item.text, options, i });
			fromKaty(item, { id: item.id!, at: item.at, text: item.text, options, kind });
		} else if (item.kind === "answer" && item.from) {
			// katy settled it from the pilot's message: the buttons read picked, by that message; no bubble of its own.
			const o = optionsById.get(item.question);
			if (o && !item.undone) o.settled = { answer: item.id!, message: String(item.from), via: String(item.via ?? "text") };
		} else if (item.kind === "answer") {
			add(pilotMessage(item, { thread: item.thread ?? item.question, text: item.label, choice: { reply: item.question, key: item.option } }));
		} else if (item.kind === "request") {
			const data = (item.data ?? {}) as Record<string, string>;
			const thread = item.thread ?? item.id!;
			if (data.action === "find-work-approve" || data.action === "find-work-decline") {
				const p = [...(proposals.get(thread) ?? [])].reverse().find((x) => x.state === "pending");
				if (p) {
					p.state = data.action === "find-work-approve" ? "approved" : "declined";
					p.decidedAt = item.at;
				}
			} else if (data.action === "find-work") {
				// katy-rpc 1.26.11's idle-slots form carries `agents`, the names comma-joined, in place of `agent` (brij#61).
				const agents = data.agents ? data.agents.split(",").filter(Boolean) : null;
				const who = agents ? `${agents.length} idle ${agents.length === 1 ? "agent" : "agents"}` : data.agent;
				add(pilotMessage(item, { text: item.title ?? `Find work for ${who}: ${data.category}`, findWork: { agent: data.agent ?? agents?.[0] ?? "", ...(agents ? { agents } : {}), category: data.category ?? "", effort: heroKey(data.effort ?? null) } }));
			} else if (data.action === "help") {
				const about = data.about === "question" || data.about === "message" ? data.about : "thread";
				const target = data.message ? byId.get(data.message) ?? messages.flatMap((m) => m.replies).find((r) => r.id === data.message) : undefined;
				const gist = target ? String(target.text).replace(/\s+/g, " ").trim() : "";
				const quote = gist ? ` \u201c${gist.length > 60 ? `${gist.slice(0, 59)}\u2026` : gist}\u201d` : "";
				add(pilotMessage(item, { text: about === "thread" ? "Help: explain this thread and what's safe to do next" : `Help: explain${quote} and what's safe to do next`, request: "help", help: { about, message: data.message ?? null } }));
			} else if (data.action === "wake") {
				// katy's own: a snooze ran out (katy-rpc 1.18.0); katy's recap follows in the thread.
			} else if (data.action === "status") {
				add(pilotMessage(item, { text: "Where's this at?", request: "status" }));
			} else if (data.action === "proceed") {
				add(pilotMessage(item, { text: `Go with your recommendation${data.label ? `: ${data.label}` : ""}`, request: "proceed" }));
			} else if (data.action === "snooze") {
				add(pilotMessage(item, { text: "Snooze this thread", request: "snooze", ...(data.until ? { snooze: data.until } : {}) }));
			} else if (data.action === "drop") {
				add(pilotMessage(item, { text: "Drop it: stop the work this thread started, then close it", request: "drop" }));
			} else if (data.action === "unsettle") {
				add(pilotMessage(item, { text: `Undo: \u201c${data.label ?? "that pick"}\u201d wasn't my answer`, request: "unsettle" }));
			} else if (data.action === "push") {
				add(pilotMessage(item, { text: item.title ?? `Push ${data.branch ?? data.effort ?? "the effort's branch"}`, request: "push" }));
			} else if (data.action === "close-iteration") {
				// katy-rpc 1.27.1: the Focus popover's Close iteration, then the next iteration or, done, the effort retired.
				const what = `${data.effort ?? "the effort"}'s iteration`;
				add(pilotMessage(item, { text: item.title ?? (data.next === "done" ? `Close ${what}: the effort is done` : `Close ${what}: start the next`), request: "close-iteration" }));
			} else if (item.thread || item.title) {
				add(pilotMessage(item, { text: item.title ?? String(data.action ?? "a request"), request: String(data.action ?? "") }));
			}
		} else if (item.kind === "effort" && item.title) {
			// katy-rpc 1.11.0: the pilot's effort-switch starts the switchover's thread ("Switching to <effort>"); its outcome
			// (no title) is for katy's session, and katy says it in the thread.
			const data = (item.data ?? {}) as Record<string, string>;
			// The hero by either name: `main` from a katy before katy-rpc 1.26.22.
			const to = heroKey(typeof data.to === "string" && data.to ? data.to : item.title.replace(/^Switching to /, ""));
			const m = pilotMessage(item, { text: item.title, request: "effort-switch", switch: { to, state: "preparing" } });
			add(m);
			switches.set(m.thread, m);
		} else if (item.kind === "effort" && item.thread && switches.has(item.thread)) {
			// The switchover's outcome (katy-rpc 1.11.0, katy's events as they are recorded: no new schema): ready or failed
			// settles the request, answered, so it stops reading "sent, not heard yet" and offers no Retract.
			const data = (item.data ?? {}) as Record<string, string>;
			const m = switches.get(item.thread)!;
			if (data.state === "ready" || data.state === "failed") {
				m.state = "answered";
				m.switch = { to: m.switch!.to, state: data.state, ...(data.branch ? { branch: data.branch } : {}), ...(data.state === "failed" && data.error ? { error: data.error } : {}), ...(data.state === "failed" && data.code ? { code: data.code } : {}) };
			}
		} else if (item.kind === "thread" && item.action === "closed") {
			closed.set(item.thread, { by: item.by === "katy" ? "session" : "pilot", at: item.at });
		} else if (item.kind === "thread" && item.action === "reopened") {
			closed.delete(item.thread);
		}
	}
	const threads: Record<string, ThreadView> = {};
	for (const t of result.threads ?? []) {
		const c = closed.get(t.id);
		const feat = threadFeat(t.feat);
		threads[t.id] = {
			state: t.state,
			updatedAt: t.updatedAt,
			resolvedAt: t.state === "resolved" ? (c?.at ?? t.updatedAt) : null,
			...(t.state === "resolved" && c ? { closedBy: c.by } : {}),
			checking: t.checking ? t.updatedAt : null,
			asked: typeof t.asked === "string" && t.asked ? t.asked : null,
			snoozed: typeof t.snoozed === "string" && t.snoozed ? t.snoozed : null,
			new: t.new ? t.updatedAt : null,
			...(t.title ? { title: t.title } : {}),
			effort: isHero(t.effort) ? null : t.effort ?? null,
			...(feat ? { feat } : {}),
			...(t.parked === true && t.state === "open" ? { parked: { at: typeof t.parkedAt === "string" && !Number.isNaN(Date.parse(t.parkedAt)) ? t.parkedAt.slice(0, 40) : null, by: t.parkedBy === "pilot" || t.parkedBy === "katy" ? t.parkedBy : null } } : {}),
			...(t.draft === true && t.state === "open" ? { draft: true as const } : {}),
		};
	}
	/** Whether the pilot answered a Decide: its option picked, or for a plain one katy's word after the pilot's (brij#119). */
	const answeredBy = (d: (typeof decides)[number]): Answered | null => {
		if (d.options) {
			const o = d.options;
			return o.state === "chosen" ? { choice: o.items.find((x) => x.key === o.chosen)?.label ?? null } : null;
		}
		const after = (words.get(d.thread) ?? []).filter((w) => w.i > d.i);
		const pilot = after.find((w) => w.from === "pilot");
		return pilot && after.some((w) => w.from === "katy" && w.i > pilot.i) ? { choice: null } : null;
	};
	const answered = new Map<string, Answered>();
	for (const d of decides) {
		const a = answeredBy(d);
		if (a) answered.set(d.id, a);
	}
	const decisions = decides.filter((d) => {
		const t = threads[d.thread];
		if (t && t.state !== "open") return false;
		if (d.options) return d.options.state === "pending";
		return !answered.has(d.id);
	}).map(({ options: _o, i: _i, ...d }) => ({ ...d, ...(threads[d.thread]?.title && !d.title ? { title: threads[d.thread]!.title } : {}) }));
	// An answered Decide says so (the page's quiet Answered mark) instead of asking again (brij#44).
	for (const m of messages) {
		for (const r of [m, ...m.replies]) {
			const a = r.kind === "decide" ? answered.get(r.id) : undefined;
			if (a) r.answered = a;
		}
	}
	return { messages, threads, lastAck: null, decisions, newByEffort: heroCounts(result.newByEffort ?? {}) };
}

/**
 * The efforts as the picker shows them: main and each effort root with its stage and PR, katy's current one (null:
 * main), and the branch the main checkout is on (the bar under the picker: effort, branch, PR).
 */
export type EffortsView = { current: string | null; mode: string; branch: string | null; trunk?: string | null; iteration?: { n: number; branch: string } | null; efforts: EffortRow[]; heroPrState?: HeroPrState | null };

/**
 * The katy-rpc version from which an effort's merged PR leaves `heroPr` at an iteration's close and katy sends `lastPr`
 * (katy's `efforts` rows and `pr`): brij reads `lastPr` and the open PR's state only from a katy at least this new.
 */
export const EFFORT_LAST_PR = [1, 28, 17] as const;

/** An effort's last merged PR, as katy sends it (`lastPr`, katy-rpc 1.28.17): its number, URL and the iteration it closed. */
export type LastPr = { number: number; url: string; iteration: number | null };

/** The current effort's open PR as `katy:pr` reads it on the host: its number and whether it is a draft. */
export type HeroPrState = { effort: string; number: number; state: "draft" | "open" };

/** How long brij reuses its read of the effort's PR state while the effort and its PR stay the same: katy's own PR cache's age. */
export const PR_STATE_MS = 5 * 60_000;

/** When brij last read the effort's PR state (`katy:pr`), and for which effort and PR (`prStateKey`). */
export type PrStateRead = { key: string; at: number };

/** The effort and PR a PR-state read was for: the current effort's name and its `heroPr`. */
export const prStateKey = (v: EffortsView): string => `${v.current ?? ""}#${v.efforts.find((e) => e.name === v.current)?.heroPr ?? ""}`;

/** Whether `read` still answers for `v` at `now`: the same effort and PR, read under PR_STATE_MS ago. */
export const prStateFresh = (read: PrStateRead | null, v: EffortsView, now: number): boolean => read !== null && read.key === prStateKey(v) && now - read.at < PR_STATE_MS;

/** katy's `lastPr` when it is one (a merged PR, its URL katy's pattern, its number the URL's), else null. */
export function lastPrOf(v: unknown): LastPr | null {
	const o = v as Record<string, unknown> | null;
	if (!o || typeof o !== "object" || o.state !== "merged" || typeof o.url !== "string") return null;
	const r = heroPrRef(o.url);
	if (!r.url || r.heroPr === null || (o.number !== undefined && o.number !== r.heroPr)) return null;
	const i = o.iteration;
	return { number: r.heroPr, url: r.url, iteration: typeof i === "number" && Number.isSafeInteger(i) && i > 0 ? i : null };
}

/**
 * `katy:pr`'s answer for the current effort (katy-rpc 1.28.17): its open PR's number and state (draft or open), when the
 * host has one open for the effort katy names and it is the effort's `heroPr`; else null.
 */
export function heroPrStateOf(r: Record<string, any> | null | undefined, efforts: EffortsView | null): HeroPrState | null {
	if (!r || !efforts || efforts.mode !== "effort" || !efforts.current || r.effort !== efforts.current) return null;
	const pr = r.pr;
	const n = Number(pr?.id);
	if (!pr || pr.status !== "open" || !Number.isSafeInteger(n) || n < 1) return null;
	const row = efforts.efforts.find((e) => e.name === efforts.current);
	if (!row || row.heroPr !== n) return null;
	return { effort: efforts.current, number: n, state: pr.draft === true ? "draft" : "open" };
}
/**
 * One effort as brij shows it; `path` is its root (as katy read it), `retired` and `quietDays` are brij's own read of git
 * (lib/brij/effort-age.ts): retired, its branch merged into the trunk and its root gone from it (or the branch deleted);
 * quiet, the days since its branch's last commit. `established` is katy's (katy-rpc 1.26.56): true when the trunk's roots
 * list the effort's root, false when its root is only on its effort branch (or a retire took it off); an older katy sends
 * none, and brij then marks nothing. `lead` (its lead's name: katy's `lead`, else `pilot`, its name before katy-rpc 1.26.81) and `mine` (whether this pilot leads it) are katy's too:
 * `mine: false` is an effort the pilot helps on (katy-rpc 1.26.65 switches to it as its helper), and brij marks it
 * whenever `mine` is false; with no `mine`, or a non-boolean one, brij marks nothing.
 */
export type EffortRow = { name: string; stage: string | null; branch: string | null; heroPr: number | null; heroPrUrl?: string | null; lastPr?: LastPr; path?: string | null; established?: boolean; lead?: string; mine?: boolean; retired?: boolean; quietDays?: number | null };

/** A hero PR's URL as katy records it (`…/pull/<n>` or `…/pullrequest/<n>`): katy's own case-sensitive pattern, so the two agree. */
export const HERO_PR_URL = /^https:\/\/\S+\/(pull|pullrequest)\/([0-9]+)\/?$/;

/**
 * An effort root's `meta.hero-pr`: the PR's URL (its number from the tail) or, the deprecated form, a bare number (no URL).
 * Anything else reads as no PR.
 */
export function heroPrRef(v: unknown): { heroPr: number | null; url: string | null } {
	const s = typeof v === "number" ? String(v) : typeof v === "string" ? v.trim() : "";
	const m = HERO_PR_URL.exec(s);
	const n = m ? Number(m[2]) : /^[0-9]+$/.test(s) ? Number(s) : NaN;
	const heroPr = Number.isSafeInteger(n) && n > 0 ? n : null;
	// No number, no URL: `…/pull/0` or a tail past the safe integers reads as no PR at all.
	return { heroPr, url: m && heroPr !== null ? s : null };
}

/** An effort row's lead: katy's `lead` (katy-rpc 1.26.81), else `pilot`, what an older katy calls it; "" for neither. */
export const leadOf = (e: any): string => (typeof e?.lead === "string" && e.lead ? e.lead : typeof e?.pilot === "string" && e.pilot ? e.pilot : "");

/** `katy:efforts`'s `iteration` (`{n, branch}`) while an effort is current, else null. */
function iterationOf(result: Record<string, any>): { n: number; branch: string } | null {
	const i = result?.iteration;
	if (result?.mode !== "effort" || !i || !Number.isSafeInteger(i.n) || i.n < 1 || typeof i.branch !== "string" || !i.branch) return null;
	return { n: i.n, branch: i.branch };
}

/**
 * `katy:efforts`'s answer as the picker reads it. `lastPr`: whether katy sends each row's last merged PR (katy-rpc
 * 1.28.17, EFFORT_LAST_PR); an older katy's rows get none.
 */
export function effortsView(result: Record<string, any>, lastPr = false): EffortsView {
	const list = Array.isArray(result?.efforts) ? result.efforts : [];
	return {
		current: typeof result?.effort === "string" && result.effort ? result.effort : null,
		// The hero mode by either name: `main` from a katy before katy-rpc 1.26.22.
		mode: heroKey(String(result?.mode ?? HERO)),
		branch: typeof result?.branch === "string" && result.branch ? result.branch : null,
		...(typeof result?.trunk === "string" && result.trunk ? { trunk: result.trunk } : {}),
		// The iteration of the current effort the checkout records to (`<effort branch>.<n>`, katy-rpc 1.26.61's `iteration`):
		// the Focus popover offers Close iteration on it. Anything malformed reads as none.
		...(iterationOf(result) ? { iteration: iterationOf(result) } : {}),
		efforts: list.filter((e: any) => e && typeof e.name === "string").map((e: any) => ({ name: e.name, stage: typeof e.stage === "string" ? e.stage : null, branch: typeof e.branch === "string" ? e.branch : null, heroPr: Number.isInteger(e.heroPr) && e.heroPr > 0 ? e.heroPr : null, ...(heroPrRef(e.heroPrUrl).url ? { heroPrUrl: e.heroPrUrl.trim() } : {}), ...(lastPr && lastPrOf(e.lastPr) ? { lastPr: lastPrOf(e.lastPr)! } : {}), ...(typeof e.path === "string" ? { path: e.path } : {}), ...(typeof e.established === "boolean" ? { established: e.established } : {}), ...(leadOf(e) ? { lead: leadOf(e) } : {}), ...(typeof e.mine === "boolean" ? { mine: e.mine } : {}) })),
	};
}

/** katy's New counts per effort, the hero's keyed `hero` whichever name katy used (`main` before katy-rpc 1.26.22). */
export function heroCounts(counts: Record<string, number>): Record<string, number> {
	const out: Record<string, number> = {};
	for (const [key, n] of Object.entries(counts)) {
		const k = key === OLD_HERO ? HERO : key;
		out[k] = (out[k] ?? 0) + (Number(n) || 0);
	}
	return out;
}
