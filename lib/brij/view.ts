// The chat as brij's page shows it, built from katy's conversation (`katy:thread`: katy's presence, threads and items).
// The page keeps the team bridge's shape (frozen 2026-12-09, page i01a242fb…): messages grouped by thread, each pilot
// message with its replies, a reply's options and proposal, and each thread's state. brij stores none of it: every
// `changed` event from katy:rpc rebuilds it (decision brij-store-owner: katy-owns-conversation).

/** katy's item shapes, as `katy:thread` returns them (katy-rpc 1.0.0). */
export type KatyItem = { kind: string; id?: string; at: string; [key: string]: any };
export type KatyThread = { id: string; title?: string; state: "open" | "resolved" | "deleted"; checking: boolean; asked?: string | null; snoozed?: string | null; carried?: Carried | null; new: boolean; at: string; updatedAt: string; effort?: string | null };
/**
 * The pilot's ✓ on a thread (katy-rpc 1.22.0, goal brij-thread-ack): `planning` until katy posts its plan, `holding` while
 * its hold window runs (until `holdUntil`, katy's clock), `held` after the pilot's hold, `going` once katy closed it and
 * follows the plan, until its finding.
 */
export type Carried = { id: string; at: string; state: "planning" | "holding" | "held" | "going"; plan?: string; holdUntil?: string };
/** katy-rpc 1.3.0 adds each thread's `effort` (null: main) and `newByEffort` (New threads per effort, `main` for untagged). */
export type KatyThreadResult = { katy?: unknown; threads: KatyThread[]; items: KatyItem[]; newByEffort?: Record<string, number> };

export type Option = { key: string; label: string; hint?: string };
/**
 * `settled`: katy took the pick from the pilot's typed word (katy-rpc 1.18.0 `settle`): the answer, and the pilot's message
 * it came from, which the page links; the pilot can undo it.
 */
export type Options = { id: string; items: Option[]; recommended: string | null; state: "pending" | "chosen" | "superseded"; chosen: string | null; decidedAt: string | null; settled?: { answer: string; message: string; via: string } };
export type Proposal = { id: string; state: "pending" | "approved" | "declined" | "superseded"; decidedAt: string | null };
/** What katy's message asks of the pilot (katy-rpc 1.9.0 `attention`, set by `--kind`): a decision, a look, or nothing. */
export type Kind = "decide" | "look" | "fyi";
/** `plan`: katy's plan for the pilot's ✓ (katy-rpc 1.22.0), with when its hold window ends. */
export type Reply = { id: string; at: string; text: string; proposal?: Proposal; options?: Options; kind?: Kind; plan?: { holdUntil: string } };
/** An open Decide: katy's question not answered yet, or a message of kind decide the pilot hasn't answered in its open thread. */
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
	findWork?: { agent: string; category: string; effort?: string | null };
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
	/** The pilot's ✓ while it runs (katy-rpc 1.22.0): planning, holding (with the plan and holdUntil), held or going; else null. */
	carried: Carried | null;
	/**
	 * A closed thread katy's clock closed when the ✓'s hold window ran out (its go): "left to katy", `working` until katy's
	 * finding ("katy is on it"). The window was the reading time: brij doesn't count its close down again.
	 */
	left: { at: string; working: boolean } | null;
	new: string | null;
	title?: string;
	/** The effort the thread belongs to (katy-rpc 1.3.0), null for main: the picker's selected effort filters by it. */
	effort: string | null;
};
export type ChatView = { messages: Message[]; threads: Record<string, ThreadView>; lastAck: null; decisions: Decision[]; newByEffort: Record<string, number> };

const STATES: Record<string, State> = { queued: "queued", delivered: "sent", heard: "heard", answered: "answered", retracted: "retracted", withdrawn: "retracted" };
const pilotState = (status: unknown): State => STATES[String(status)] ?? "sent";

/** katy's conversation as the page shows it. */
export function chatView(result: KatyThreadResult): ChatView {
	const messages: Message[] = [];
	const byId = new Map<string, Message>();
	const questions = new Map<string, Options[]>();
	const optionsById = new Map<string, Options>();
	const proposals = new Map<string, Proposal[]>();
	const closed = new Map<string, { by: "pilot" | "session"; at: string }>();
	// Each thread's latest go (katy's clock, katy-rpc 1.22.0): when the close that came with it is the thread's last close,
	// the thread was left to katy.
	const goes = new Map<string, string>();
	// Each thread's effort-switch request, settled by katy's word in it (goal brij-ux-polish, M10).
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
	 * (Dan Stace, 2026-12-10: "somehow an answer came in on the wrong message"; goal katy-ask-anchoring).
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
	/** katy's Decides as they come, each settled by an answer (a question) or a later pilot message in its thread. */
	const decides: (Decision & { options?: Options })[] = [];
	const lastPilotAt = new Map<string, string>();
	const kindOf = (v: unknown): Kind | undefined => (v === "decide" || v === "look" || v === "fyi" ? v : undefined);

	for (const item of result.items ?? []) {
		if ((item.kind === "message" && item.from === "pilot") || item.kind === "answer") lastPilotAt.set(item.thread ?? item.question ?? item.id!, item.at);
		if (item.kind === "message" && item.from === "pilot") {
			add(pilotMessage(item, { text: item.text, ...(item.images?.length ? { images: item.images } : {}), ...(item.command ? { command: item.command } : {}) }));
		} else if (item.kind === "message" && item.from === "katy") {
			const kind = kindOf(item.attention);
			const reply: Reply = { id: item.id!, at: item.at, text: item.text, ...(kind ? { kind } : {}), ...(item.plan && typeof item.plan.holdUntil === "string" ? { plan: { holdUntil: item.plan.holdUntil } } : {}) };
			if (kind === "decide") decides.push({ id: item.id!, thread: item.thread ?? item.id!, at: item.at, text: item.text, ...(item.title ? { title: item.title } : {}) });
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
			const list = questions.get(thread) ?? [];
			for (const o of list) if (o.state === "pending") o.state = "superseded";
			const options: Options = {
				id: item.id!,
				items: (item.options ?? []).map((o: { id: string; label: string; hint?: string }) => ({ key: o.id, label: o.label, ...(o.hint ? { hint: o.hint } : {}) })),
				recommended: item.recommended ?? null,
				// The idle timer settled its warning (katy-rpc 1.11.0 `expired`): its buttons are spent.
				state: item.answer ? "chosen" : item.expired ? "superseded" : "pending",
				chosen: item.answer ?? null,
				decidedAt: item.answeredAt ?? null,
			};
			list.push(options);
			questions.set(thread, list);
			optionsById.set(options.id, options);
			// A question is a Decide unless katy said otherwise.
			const kind = kindOf(item.attention) ?? "decide";
			if (kind === "decide") decides.push({ id: item.id!, thread, at: item.at, text: item.text, options });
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
				add(pilotMessage(item, { text: item.title ?? `Find work for ${data.agent}: ${data.category}`, findWork: { agent: data.agent ?? "", category: data.category ?? "", effort: data.effort ?? null } }));
			} else if (data.action === "help") {
				const about = data.about === "question" || data.about === "message" ? data.about : "thread";
				const target = data.message ? byId.get(data.message) ?? messages.flatMap((m) => m.replies).find((r) => r.id === data.message) : undefined;
				const gist = target ? String(target.text).replace(/\s+/g, " ").trim() : "";
				const quote = gist ? ` \u201c${gist.length > 60 ? `${gist.slice(0, 59)}\u2026` : gist}\u201d` : "";
				add(pilotMessage(item, { text: about === "thread" ? "Help: explain this thread and what's safe to do next" : `Help: explain${quote} and what's safe to do next`, request: "help", help: { about, message: data.message ?? null } }));
			} else if (data.action === "wake") {
				// katy's own: a snooze ran out (katy-rpc 1.18.0); katy's recap follows in the thread.
			} else if (data.action === "go") {
				// katy's own: the ✓'s hold window ran out and katy's clock closed the thread (katy-rpc 1.22.0).
				goes.set(thread, item.at);
			} else if (data.action === "carry-on") {
				add(pilotMessage(item, { text: "✓ Leave this to katy: say what you'll do, then close it and do it", request: "carry-on" }));
			} else if (data.action === "hold") {
				add(pilotMessage(item, { text: "Hold: keep this open; don't do the plan", request: "hold" }));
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
			} else if (item.thread || item.title) {
				add(pilotMessage(item, { text: item.title ?? String(data.action ?? "a request"), request: String(data.action ?? "") }));
			}
		} else if (item.kind === "effort" && item.title) {
			// katy-rpc 1.11.0: the pilot's effort-switch starts the switchover's thread ("Switching to <effort>"); its outcome
			// (no title) is for katy's session, and katy says it in the thread.
			const data = (item.data ?? {}) as Record<string, string>;
			const to = typeof data.to === "string" && data.to ? data.to : item.title.replace(/^Switching to /, "");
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
		const go = goes.get(t.id);
		const carried = carriedOf(t.carried);
		threads[t.id] = {
			state: t.state,
			updatedAt: t.updatedAt,
			resolvedAt: t.state === "resolved" ? (c?.at ?? t.updatedAt) : null,
			...(t.state === "resolved" && c ? { closedBy: c.by } : {}),
			checking: t.checking ? t.updatedAt : null,
			asked: typeof t.asked === "string" && t.asked ? t.asked : null,
			snoozed: typeof t.snoozed === "string" && t.snoozed ? t.snoozed : null,
			carried,
			left: t.state === "resolved" && c?.by === "session" && go !== undefined && c.at === go ? { at: go, working: carried?.state === "going" } : null,
			new: t.new ? t.updatedAt : null,
			...(t.title ? { title: t.title } : {}),
			effort: t.effort ?? null,
		};
	}
	const decisions = decides.filter((d) => {
		const t = threads[d.thread];
		if (t && t.state !== "open") return false;
		if (d.options) return d.options.state === "pending";
		const last = lastPilotAt.get(d.thread);
		return !last || last < d.at;
	}).map(({ options: _o, ...d }) => ({ ...d, ...(threads[d.thread]?.title && !d.title ? { title: threads[d.thread]!.title } : {}) }));
	return { messages, threads, lastAck: null, decisions, newByEffort: { ...(result.newByEffort ?? {}) } };
}

const CARRIED = new Set(["planning", "holding", "held", "going"]);
/** katy's `carried` as the page reads it, or null (an older katy has none). */
function carriedOf(value: unknown): Carried | null {
	const c = value as Partial<Carried> | null | undefined;
	if (!c || typeof c.id !== "string" || !CARRIED.has(String(c.state))) return null;
	return { id: c.id, at: String(c.at ?? ""), state: c.state!, ...(typeof c.plan === "string" ? { plan: c.plan } : {}), ...(typeof c.holdUntil === "string" ? { holdUntil: c.holdUntil } : {}) };
}

/**
 * The efforts as the picker shows them: main and each effort root with its stage and PR, katy's current one (null:
 * main), and the branch the main checkout is on (the bar under the picker: effort, branch, PR).
 */
export type EffortsView = { current: string | null; mode: string; branch: string | null; efforts: { name: string; stage: string | null; branch: string | null; heroPr: number | null }[] };

/** `katy:efforts`'s answer as the picker reads it. */
export function effortsView(result: Record<string, any>): EffortsView {
	const list = Array.isArray(result?.efforts) ? result.efforts : [];
	return {
		current: typeof result?.effort === "string" && result.effort ? result.effort : null,
		mode: String(result?.mode ?? "main"),
		branch: typeof result?.branch === "string" && result.branch ? result.branch : null,
		efforts: list.filter((e: any) => e && typeof e.name === "string").map((e: any) => ({ name: e.name, stage: typeof e.stage === "string" ? e.stage : null, branch: typeof e.branch === "string" ? e.branch : null, heroPr: Number.isInteger(e.heroPr) && e.heroPr > 0 ? e.heroPr : null })),
	};
}
