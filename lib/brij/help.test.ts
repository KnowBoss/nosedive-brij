import assert from "node:assert/strict";
import { test } from "node:test";
import { chatView } from "./view.ts";

// The chat's view of the pilot's Help and of an answer katy settled from the pilot's typed word (katy-rpc 1.18.0).
const T = "11111111-1111-4111-8111-111111111111";
const Q = "22222222-2222-4222-8222-222222222222";
const SAID = "33333333-3333-4333-8333-333333333333";
const at = (n: number) => `2026-12-10T10:00:0${n}.000Z`;
const base = [
	{ kind: "message", id: T, at: at(0), from: "pilot", text: "should we land 46dae7?", status: "answered" },
	{ kind: "question", id: Q, at: at(1), thread: T, replyTo: T, text: "Land 46dae7 now?", options: [{ id: "o1", label: "Land" }, { id: "o2", label: "Wait" }], recommended: "o2" },
];
const thread = (extra: Record<string, unknown> = {}) => ({ id: T, state: "open" as const, checking: false, new: false, at: at(0), updatedAt: at(5), ...extra });

test("a help request shows as the pilot's Help in its thread, quoting what it asks about; explaining comes from katy's thread", () => {
	const items = [...base, { kind: "request", id: "h1", at: at(2), thread: T, data: { action: "help", about: "question", message: Q }, status: "delivered" }];
	const v = chatView({ threads: [thread({ asked: "help" })], items });
	const help = v.messages.find((m) => m.id === "h1")!;
	assert.equal(help.request, "help");
	assert.deepEqual(help.help, { about: "question", message: Q });
	assert.equal(help.text, "Help: explain “Land 46dae7 now?” and what's safe to do next");
	assert.equal(v.threads[T]!.asked, "help");
	const reply = chatView({ threads: [thread()], items: [...items, { kind: "message", id: "k1", at: at(3), from: "katy", thread: T, text: "This asks whether to land now.", replyTo: "h1" }] });
	assert.equal(reply.threads[T]!.asked, null);
	assert.deepEqual(reply.messages.find((m) => m.id === "h1")!.replies.map((r) => r.text), ["This asks whether to land now."]);
});

test("an answer katy settled from the pilot's message marks the option chosen, settled by that message, with no bubble of its own; undone, the buttons are live", () => {
	const said = { kind: "message", id: SAID, at: at(2), from: "pilot", thread: T, text: "your rec", status: "heard" };
	const settled = { kind: "answer", id: "a1", at: at(3), question: Q, option: "o2", label: "Wait", thread: T, status: "heard", from: SAID, via: "text" };
	const v = chatView({ threads: [thread()], items: [base[0]!, { ...base[1]!, answer: "o2", answeredAt: at(3) }, said, settled] });
	const options = v.messages[0]!.replies.find((r) => r.id === Q)!.options!;
	assert.deepEqual([options.state, options.chosen, options.settled], ["chosen", "o2", { answer: "a1", message: SAID, via: "text" }]);
	assert.ok(!v.messages.some((m) => m.choice), "no pick bubble: the pilot's own message is the answer");
	assert.equal(v.decisions.length, 0, "no longer a Decide");
	const undone = chatView({ threads: [thread()], items: [base[0]!, base[1]!, said, { ...settled, undone: true }, { kind: "request", id: "u1", at: at(4), thread: T, data: { action: "unsettle", question: Q, answer: "a1", label: "Wait" }, status: "queued" }] });
	const live = undone.messages[0]!.replies.find((r) => r.id === Q)!.options!;
	assert.deepEqual([live.state, live.settled], ["pending", undefined]);
	assert.equal(undone.messages.find((m) => m.id === "u1")!.text, "Undo: “Wait” wasn't my answer");
});

test("the quick actions show as the pilot's requests in the thread; asked and snoozed come from katy's thread; proceed's pick reads settled via action", () => {
	const items = [
		base[0]!,
		{ ...base[1]!, answer: "o2", answeredAt: at(3) },
		{ kind: "request", id: "s1", at: at(2), thread: T, data: { action: "status" }, status: "heard" },
		{ kind: "request", id: "p1", at: at(3), thread: T, data: { action: "proceed", question: Q, option: "o2", label: "Wait" }, status: "queued" },
		{ kind: "answer", id: "a2", at: at(3), question: Q, option: "o2", label: "Wait", thread: T, status: "heard", from: "p1", via: "action" },
		{ kind: "request", id: "z1", at: at(4), thread: T, data: { action: "snooze", until: "2026-12-11T14:00:00.000Z" }, status: "queued" },
		{ kind: "request", id: "d1", at: at(5), thread: T, data: { action: "drop" }, status: "queued" },
		{ kind: "request", id: "w1", at: at(6), thread: T, data: { action: "wake", until: "2026-12-11T14:00:00.000Z" }, status: "queued" },
	];
	const v = chatView({ threads: [thread({ asked: "drop", snoozed: "2026-12-11T14:00:00.000Z" })], items });
	const by = (id: string) => v.messages.find((m) => m.id === id)!;
	assert.deepEqual(["s1", "p1", "z1", "d1"].map((id) => [by(id).request, by(id).text]), [
		["status", "Where's this at?"],
		["proceed", "Go with your recommendation: Wait"],
		["snooze", "Snooze this thread"],
		["drop", "Drop it: stop the work this thread started, then close it"],
	]);
	assert.equal(by("z1").snooze, "2026-12-11T14:00:00.000Z");
	assert.ok(!v.messages.some((m) => m.id === "w1"), "a snooze's wake is katy's: no bubble");
	assert.deepEqual([v.threads[T]!.asked, v.threads[T]!.snoozed], ["drop", "2026-12-11T14:00:00.000Z"]);
	assert.deepEqual(v.messages[0]!.replies.find((r) => r.id === Q)!.options!.settled, { answer: "a2", message: "p1", via: "action" });
});
