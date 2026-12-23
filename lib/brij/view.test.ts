import assert from "node:assert/strict";
import { test } from "node:test";
import { chatView, threadFeat } from "./view.ts";

// An answer showing under the wrong message: katy's question 3 was composed before katy read
// the pilot's message, and landed 0.3 s after it; brij hung it under that message.
const T = "5e2a119e-3493-4558-8e62-daa44fbed94c";
const Q2 = "f715c9e5-02e8-4eae-bfad-eb884a16b5a2";
const PICK = "a2a2a2a2-0000-4000-8000-000000000002";
const WHY = "e3c7d250-ac7b-4f52-8197-92bfcfd20e15";
const Q3 = "ab3ab4dd-82c5-4b36-bbaf-e3c9f7ea5500";
const ANSWER = "d6e96258-0935-4ecb-8386-46e71c53b931";
const opts = (...labels: string[]) => labels.map((label, i) => ({ id: `${label}-${i}`, label }));
const items = [
	{ kind: "message", id: T, at: "2026-12-10T16:30:00.000Z", from: "pilot", text: "team efforts", status: "answered" },
	{ kind: "question", id: Q2, at: "2026-12-10T16:40:46.409Z", thread: T, text: "Question 2: what happens to PR 42?", options: opts("Keep 42", "New PR"), answer: "Keep 42-0", answeredAt: "2026-12-10T16:41:00.000Z" },
	{ kind: "answer", id: PICK, at: "2026-12-10T16:41:00.000Z", question: Q2, option: "Keep 42-0", label: "Keep 42", thread: T, status: "heard" },
	{ kind: "message", id: WHY, at: "2026-12-10T16:41:23.883Z", from: "pilot", thread: T, text: "i don't understand why the .pr branch", status: "heard" },
	{ kind: "question", id: Q3, at: "2026-12-10T16:41:24.225Z", thread: T, text: "Keeping 42: I'll record it. Question 3 of 4: may we set the main branch policy?", options: opts("Ask the team first", "Set it now", "Don't set it") },
	{ kind: "message", id: ANSWER, at: "2026-12-10T16:41:47.152Z", from: "katy", thread: T, text: "Why a .pr branch, in short: ...", replyTo: WHY },
];
const view = (list: Record<string, unknown>[]) => chatView({ threads: [{ id: T, state: "open", checking: false, new: true, at: "2026-12-10T16:30:00.000Z", updatedAt: "2026-12-10T16:41:47.152Z" }], items: list as any });
const shape = (v: ReturnType<typeof chatView>) => v.messages.filter((m) => m.thread === T).map((m) => [m.id, m.from, m.replies.map((r) => r.id)]);

test("katy's question that names no message stands at thread level, never under the pilot's newest message", () => {
	const v = view(items);
	assert.deepEqual(shape(v), [
		[T, "pilot", []],
		[Q2, "session", []],
		[PICK, "pilot", []],
		[WHY, "pilot", [ANSWER]],
		[Q3, "session", []],
	], "question 3 is katy's own card after the pilot's message; only katy's reply that names that message hangs under it");
	const q3 = v.messages.find((m) => m.id === Q3)!;
	assert.deepEqual([q3.options?.state, q3.kind], ["pending", "decide"], "its buttons and Decide stay with it");
	assert.deepEqual(v.decisions.map((d) => d.id), [Q3], "still an open Decide");
});

test("katy's question or proposal that names a pilot message hangs under that one, even with a newer pilot message in the thread", () => {
	const later = { kind: "message", id: "b1b1b1b1-0000-4000-8000-000000000001", at: "2026-12-10T16:42:00.000Z", from: "pilot", thread: T, text: "also: who leads?", status: "sent" };
	const asked = { kind: "question", id: "c1c1c1c1-0000-4000-8000-000000000001", at: "2026-12-10T16:42:01.000Z", thread: T, replyTo: WHY, text: "Explain the .pr branch first?", options: opts("Explain", "Skip") };
	const proposed = { kind: "message", id: "c2c2c2c2-0000-4000-8000-000000000002", at: "2026-12-10T16:42:02.000Z", from: "katy", thread: T, replyTo: WHY, text: "Write the .pr explainer", proposal: true };
	const v = view([...items, later, asked, proposed]);
	const why = v.messages.find((m) => m.id === WHY)!;
	assert.deepEqual(why.replies.map((r) => r.id), [ANSWER, asked.id, proposed.id]);
	assert.deepEqual([why.replies[1]!.options?.state, why.replies[2]!.proposal?.state], ["pending", "pending"]);
	assert.deepEqual(v.messages.find((m) => m.id === later.id)!.replies, [], "the newer message gets nothing it wasn't named in");
});

test("a replyTo brij has no message for (another device's, a deleted one) stands at thread level; a thread katy starts keeps its own card", () => {
	const lost = { kind: "message", id: "d1d1d1d1-0000-4000-8000-000000000001", at: "2026-12-10T16:42:00.000Z", from: "katy", thread: T, replyTo: "99999999-0000-4000-8000-000000000009", text: "About that." };
	const note = { kind: "message", id: "e1e1e1e1-0000-4000-8000-000000000001", at: "2026-12-10T16:43:00.000Z", from: "katy", title: "Landed", text: "Landed 0fd611." };
	const follow = { kind: "message", id: "e2e2e2e2-0000-4000-8000-000000000002", at: "2026-12-10T16:43:05.000Z", from: "katy", thread: note.id, text: "CI green." };
	const v = chatView({ threads: [], items: [...items, lost, note, follow] as any });
	assert.deepEqual(v.messages.find((m) => m.id === lost.id)?.from, "session");
	assert.deepEqual(v.messages.filter((m) => m.thread === note.id).map((m) => [m.id, m.from, m.title ?? null, m.replies.length]), [[note.id, "session", "Landed", 0], [follow.id, "session", null, 0]]);
});

// brij#61: katy-rpc 1.26.11's idle-slots find-work carries `agents`, the names comma-joined, in place of `agent`.
test("a find-work request for the idle slots names every agent; the single-agent form reads as before", () => {
	const FW = "0c0c0c0c-0000-4000-8000-000000000061";
	const at = "2026-12-11T18:00:00.000Z";
	const one = (data: Record<string, string>, title?: string) => chatView({ threads: [{ id: FW, state: "open", checking: false, new: true, at, updatedAt: at }], items: [{ kind: "request", id: FW, at, from: "pilot", thread: FW, data, ...(title ? { title } : {}) }] as any }).messages.find((m) => m.id === FW)!;
	const many = one({ action: "find-work", agents: "ada-ash,bo-reed", category: "tidy", effort: "main" }, "Find work for 2 idle agents (main)");
	assert.equal(many.text, "Find work for 2 idle agents (main)", "katy's title");
	assert.deepEqual(many.findWork, { agent: "ada-ash", agents: ["ada-ash", "bo-reed"], category: "tidy", effort: "hero" }, "katy's main read as the hero");
	assert.equal(one({ action: "find-work", agents: "ada-ash,bo-reed", category: "tidy" }).text, "Find work for 2 idle agents: tidy", "no title: the count");
	const single = one({ action: "find-work", agent: "ada-ash", category: "tidy" });
	assert.equal(single.text, "Find work for ada-ash: tidy");
	assert.deepEqual(single.findWork, { agent: "ada-ash", category: "tidy", effort: null });
});

// An expanded thread shows its feat (katy-rpc 1.26.15: katy:thread's threads carry `feat`, `{ id, name }` or null).
test("a thread's feat reaches the page as { id, name } when katy sends one; none, null, an older katy or a bare id string: no feat", () => {
	const FEAT = "01A25000-0000-7000-8000-0000000F0001";
	const at = "2026-12-11T10:00:00.000Z";
	const one = (extra: Record<string, unknown>) => chatView({ threads: [{ id: T, state: "open", checking: false, new: false, at, updatedAt: at, ...extra }], items: [] }).threads[T]!;
	assert.deepEqual(one({ feat: { id: FEAT, name: "Threads carry a feat" } }).feat, { id: FEAT.toLowerCase(), name: "Threads carry a feat" });
	assert.deepEqual(one({ feat: { id: FEAT, name: null } }).feat, { id: FEAT.toLowerCase(), name: FEAT.toLowerCase() }, "no name known: its id");
	for (const older of [{}, { feat: null }, { feat: FEAT }, { feat: { id: "not-an-id", name: "x" } }]) assert.equal("feat" in one(older), false, JSON.stringify(older));
	assert.deepEqual(threadFeat({ id: FEAT, name: `  <img src=x onerror=alert(1)>  ` }), { id: FEAT.toLowerCase(), name: "<img src=x onerror=alert(1)>" }, "the name as text; the page puts it in a text node");
});

// katy-rpc 1.26.68: a thread carries parked: true, parkedAt and parkedBy only while parked.
test("a parked thread reaches the page as parked { at, by }; not parked, an older katy, a closed thread or a malformed flag: no parked", () => {
	const at = "2026-12-16T10:00:00.000Z";
	const one = (extra: Record<string, unknown>, state: "open" | "resolved" = "open") => chatView({ threads: [{ id: T, state, checking: false, new: false, at, updatedAt: at, ...extra }], items: [] }).threads[T]!;
	assert.deepEqual(one({ parked: true, parkedAt: at, parkedBy: "pilot" }).parked, { at, by: "pilot" });
	assert.deepEqual(one({ parked: true, parkedAt: at, parkedBy: "katy" }).parked, { at, by: "katy" });
	assert.deepEqual(one({ parked: true }).parked, { at: null, by: null }, "parked with no when or who");
	assert.deepEqual(one({ parked: true, parkedAt: 5, parkedBy: "someone" }).parked, { at: null, by: null }, "a malformed when or who reads as unknown");
	for (const bad of ["", "not a date", "2026-13-45T99:00:00Z"]) assert.deepEqual(one({ parked: true, parkedAt: bad, parkedBy: "pilot" }).parked, { at: null, by: "pilot" }, `parkedAt ${JSON.stringify(bad)}: no time, never Invalid Date`);
	for (const older of [{}, { parked: false }, { parked: "yes" }, { parked: 1 }]) assert.equal("parked" in one(older), false, JSON.stringify(older));
	assert.equal("parked" in one({ parked: true, parkedAt: at, parkedBy: "pilot" }, "resolved"), false, "a closed thread is never listed as parked");
});

test("an open draft thread reaches the page with its draft marker", () => {
	const at = "2026-12-22T10:00:00.000Z";
	const one = (extra: Record<string, unknown>) => chatView({ threads: [{ id: T, state: "open", checking: false, new: false, at, updatedAt: at, ...extra }], items: [] }).threads[T]!;
	assert.equal(one({ draft: true, draftAt: at }).draft, true);
	for (const older of [{}, { draft: false }, { draft: "true" }, { draft: true, state: "resolved" }]) assert.equal("draft" in one(older), false, JSON.stringify(older));
});

// brij#101: a second open Decide in a thread spent the first one's buttons, though katy still held it open.
const QA = "f1f1f1f1-0000-4000-8000-000000000001";
const QB = "f2f2f2f2-0000-4000-8000-000000000002";
const two = [
	{ kind: "message", id: T, at: "2026-12-10T16:30:00.000Z", from: "pilot", text: "team efforts", status: "answered" },
	{ kind: "question", id: QA, at: "2026-12-10T16:40:00.000Z", thread: T, text: "Which first?", options: opts("A", "B"), attention: "decide" },
	{ kind: "question", id: QB, at: "2026-12-10T16:41:00.000Z", thread: T, text: "Land it?", options: opts("Land", "Not yet"), attention: "decide" },
];
const states = (v: ReturnType<typeof chatView>) => [QA, QB].map((id) => v.messages.find((m) => m.id === id)!.options!.state);

test("two open questions in a thread are both live, newest last, and both open Decides", () => {
	const v = view(two);
	assert.deepEqual(shape(v), [[T, "pilot", []], [QA, "session", []], [QB, "session", []]], "each its own card, in the order katy asked");
	assert.deepEqual(states(v), ["pending", "pending"], "a newer question never spends an older one");
	assert.deepEqual(v.decisions.map((d) => d.id), [QA, QB]);
});

test("answering either open question leaves the other live", () => {
	const answered = [two[0], { ...two[1], answer: "A-0", answeredAt: "2026-12-10T16:42:00.000Z" }, two[2], { kind: "answer", id: "f3f3f3f3-0000-4000-8000-000000000003", at: "2026-12-10T16:42:00.000Z", question: QA, option: "A-0", label: "A", thread: T, status: "heard" }];
	const v = view(answered as Record<string, unknown>[]);
	assert.deepEqual(states(v), ["chosen", "pending"]);
	assert.deepEqual(v.decisions.map((d) => d.id), [QB], "only the open one is still a Decide");
	const newer = view([two[0], two[1], { ...two[2], answer: "Land-0", answeredAt: "2026-12-10T16:42:00.000Z" }] as Record<string, unknown>[]);
	assert.deepEqual(states(newer), ["pending", "chosen"], "answering the newer leaves the older live too");
	assert.deepEqual(newer.decisions.map((d) => d.id), [QA]);
});

test("an expired question loses its buttons and its Decide; the other open one keeps both", () => {
	const v = view([two[0], { ...two[1], expired: true }, two[2]] as Record<string, unknown>[]);
	assert.deepEqual(states(v), ["expired", "pending"]);
	assert.deepEqual(v.decisions.map((d) => d.id), [QB]);
});

test("an older katy's questions (no attention, no expired) read as before: open Decides with live buttons", () => {
	const old = (two as Record<string, unknown>[]).map(({ attention: _a, ...q }) => q);
	const v = view(old);
	assert.deepEqual(states(v), ["pending", "pending"]);
	assert.deepEqual(v.decisions.map((d) => d.id), [QA, QB]);
	assert.deepEqual([QA, QB].map((id) => v.messages.find((m) => m.id === id)!.kind), ["decide", "decide"]);
});

// brij#119: a plain Decide (no buttons) stopped counting once the pilot posted anything in its thread.
test("a plain Decide counts until katy speaks after the pilot's word; the pilot's word alone never settles it", () => {
	const D = "f4f4f4f4-0000-4000-8000-000000000004";
	const at = (s: number) => `2026-12-10T16:5${s}:00.000Z`;
	const decide = { kind: "message", id: D, at: at(0), from: "katy", thread: T, text: "Merge 42, or wait for review? Your call.", attention: "decide" };
	const pilot = (id: string, s: number, text: string) => ({ kind: "message", id, at: at(s), from: "pilot", thread: T, text, status: "sent" });
	const katy = (id: string, s: number, text: string, attention?: string) => ({ kind: "message", id, at: at(s), from: "katy", thread: T, text, ...(attention ? { attention } : {}) });
	const opener = items[0]!;
	const ids = (list: Record<string, unknown>[]) => view(list).decisions.map((d) => d.id);
	assert.deepEqual(ids([opener, decide]), [D], "open, nothing said since");
	assert.deepEqual(ids([opener, decide, katy("k0", 1, "CI is green on 42, for what it's worth.")]), [D], "katy's own word before the pilot's settles nothing");
	assert.deepEqual(ids([opener, decide, pilot("p1", 2, "also, did the build pass?")]), [D], "the pilot posted something else: still waiting on them");
	assert.deepEqual(ids([opener, decide, pilot("p1", 2, "merge it"), katy("k1", 3, "Merging 42.", "fyi")]), [], "katy took the pilot's word and moved on: settled");
	const again = katy("k2", 3, "The build passed. So: merge 42, or wait?", "decide");
	assert.deepEqual(ids([opener, decide, pilot("p1", 2, "did the build pass?"), again]), ["k2"], "katy asks again: the newer Decide counts in its place");
	const pick = { kind: "answer", id: "a1", at: at(2), question: "q-other", option: "x", label: "x", thread: T, status: "heard" };
	assert.deepEqual(ids([opener, decide, pick]), [D], "a pick of another question's button is the pilot's word, and settles nothing alone");
	const closed = chatView({ threads: [{ id: T, state: "resolved", checking: false, new: false, at: at(0), updatedAt: at(1) }], items: [opener, decide] as any });
	assert.deepEqual(closed.decisions, [], "a closed thread's Decide is done");
});

// brij#44: a Decide's chip should go once it is answered, the choice kept somewhere quiet; the same rule as Waiting on you.
test("an answered Decide says so, with the option picked; a plain one only once katy speaks after the pilot's word; an open one asks still", () => {
	const v = view(items);
	const q2 = v.messages.find((m) => m.id === Q2)!;
	assert.deepEqual([q2.kind, q2.answered], ["decide", { choice: "Keep 42" }]);
	assert.equal(v.messages.find((m) => m.id === Q3)!.answered, undefined, "question 3 is still open");
	const D = "f5f5f5f5-0000-4000-8000-000000000005";
	const at = (s: number) => `2026-12-10T17:0${s}:00.000Z`;
	const decide = { kind: "message", id: D, at: at(0), from: "katy", thread: T, text: "Which name?", attention: "decide" };
	const word = { kind: "message", id: "p5", at: at(1), from: "pilot", thread: T, text: "the short one", status: "sent" };
	const ack = { kind: "message", id: "k5", at: at(2), from: "katy", thread: T, text: "Going with the short one.", attention: "fyi" };
	const answeredOf = (list: Record<string, unknown>[]) => {
		const x = view(list);
		const r = x.messages.flatMap((m) => [m, ...m.replies]).find((r) => r.id === D)!;
		return [r.answered ?? null, x.decisions.some((d) => d.id === D)];
	};
	assert.deepEqual(answeredOf([...items, decide]), [null, true], "open: still a Decide");
	assert.deepEqual(answeredOf([...items, decide, word]), [null, true], "the pilot's word alone: still a Decide, as Waiting on you counts it");
	assert.deepEqual(answeredOf([...items, decide, word, ack]), [{ choice: null }, false], "katy took the word: answered, no longer a Decide");
});
