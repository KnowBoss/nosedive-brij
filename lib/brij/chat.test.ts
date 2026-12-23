import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { BrijError, pidAlive } from "./hero.ts";
import { defaultLaunch, type Katy, whyNoReady } from "./katy.ts";
import { call, gone, katyClient, until, withServer } from "./test-hero.ts";
import { chatRoute } from "./chat.ts";

// brij's chat over katy:rpc (katy owns the conversation): the earlier bridge's chat tests, carried over to a
// conversation katy keeps. Where the bridge printed a `bridge-message` line for the session that held it, a hooked
// katy now gets the item from `katy:wait`; where the session curled /api/reply, katy runs `katy:say --reply-to`.

type Served = { port: number; token: string };
const auth = (s: Served) => ({ "x-brij-token": s.token });
const state = async (s: Served) => JSON.parse((await call(s.port, "GET", "/api/state", auth(s))).body);
const ready = (s: Served) => until(() => state(s), (v) => v.brij.conversation.ready, 8000, "katy:rpc's ready");
const post = async (s: Served, path: string, body: unknown) => {
	const r = await call(s.port, "POST", path, auth(s), body);
	return { status: r.status, body: JSON.parse(r.body || "{}") };
};
/** The page's view of one message, once `ok` holds for it. */
const message = (s: Served, id: string, ok: (m: any) => boolean, what = `message ${id}`) =>
	until(async () => (await state(s)).messages.find((m: any) => m.id === id), (m) => Boolean(m) && ok(m), 5000, what);

test("send-draft is a page-only pilot action and forwards the thread through katy rpc", async () => {
	const calls: Array<[string, Record<string, unknown>]> = [];
	let answer: { code: number; data: any } | undefined;
	const deps = {
		katy: { call: async (method: string, params: Record<string, unknown>) => { calls.push([method, params]); return { sentAt: "2026-12-22T12:00:00.000Z", changed: true }; }, link: () => ({ state: "ready", version: "1.0.0" }) },
		pilot: { user: "dan", device: "desk" }, send() {}, err() {},
		feed: { view: () => ({ messages: [], threads: { draft1: { draft: true } }, lastAck: null, decisions: [], newByEffort: {} }), fresh: async () => ({ messages: [], threads: { draft1: { draft: true } }, lastAck: null, decisions: [], newByEffort: {} }), refresh() {} },
		json: (_res: unknown, code: number, data: unknown) => { answer = { code, data }; }, pageOnly: true,
	};
	assert.equal(await chatRoute(deps as never, "/api/send-draft", { thread: "draft1" }, {} as never), true);
	assert.deepEqual(calls, [["send-draft", { thread: "draft1", pilot: "dan", device: "desk", via: "brij" }]]);
	assert.deepEqual(answer, { code: 200, data: { thread: "draft1", draft: false, sentAt: "2026-12-22T12:00:00.000Z", changed: true } });
	answer = undefined;
	await chatRoute({ ...deps, pageOnly: false } as never, "/api/send-draft", { thread: "draft1" }, {} as never);
	assert.equal((answer as { code: number } | undefined)?.code, 403);
});

test("a message sent with no katy waits in katy's queue, shown as waiting; a hooked katy's wait gets it, and its say --reply-to shows under it", async () => {
	await withServer(async (s, _t, dir) => {
		const st = await ready(s);
		assert.deepEqual(st.brij.katy, { state: "disconnected", name: "katy" });
		const sent = await post(s, "/api/message", { text: "start my day" });
		assert.equal(sent.status, 200);
		assert.match(sent.body.id, /^[0-9a-f-]{36}$/);
		assert.equal(sent.body.thread, sent.body.id, "a message with no thread starts one");
		const queued = await message(s, sent.body.id, (m) => m.state === "queued");
		assert.equal(queued.from, "pilot");
		assert.equal(queued.text, "start my day");
		const session = katyClient(dir);
		try {
			await session.call("connect", { session: "s1", harness: "test", mode: "hook" });
			await until(() => state(s), (v) => v.brij.katy?.state !== "disconnected", 5000, "katy's presence");
			// --no-ack (katy-rpc 1.26.8): a wait marks what it returns heard unless it only looks, leaving it delivered.
			const { inbound } = await session.call("wait", { session: "s1", timeout: 5, "no-ack": true });
			assert.deepEqual(inbound.map((i: any) => [i.kind, i.id, i.text, i.thread ?? null]), [["message", sent.body.id, "start my day", null]]);
			await message(s, sent.body.id, (m) => m.state === "sent", "delivered: sent");
			await session.call("say", { session: "s1", text: "Morning: three feats in flight.", replyTo: sent.body.id });
			const answered = await message(s, sent.body.id, (m) => m.state === "answered", "answered");
			assert.deepEqual(answered.replies.map((r: any) => r.text), ["Morning: three feats in flight."]);
			// The next message in the thread continues it.
			const more = await post(s, "/api/message", { text: "and the PRs?", thread: sent.body.id });
			assert.equal(more.body.thread, sent.body.id);
			const { inbound: next } = await session.call("wait", { session: "s1", timeout: 5 });
			assert.deepEqual(next.map((i: any) => [i.text, i.thread]), [["and the PRs?", sent.body.id]]);
		} finally {
			await session.close();
		}
	});
});

test("katy's note starts a thread of its own; katy's reply hangs under the pilot's message only when it names it, else stands at thread level", async () => {
	await withServer(async (s, _t, dir) => {
		await ready(s);
		const session = katyClient(dir);
		try {
			await session.call("connect", { session: "s1", harness: "test", mode: "hook" });
			const note = await session.call("say", { session: "s1", text: "Landed **0fd611**.", title: "Landed" });
			const shown = await message(s, note.id, () => true, "katy's note");
			assert.equal(shown.from, "session");
			assert.equal(shown.title, "Landed");
			const sent = await post(s, "/api/message", { text: "thanks", thread: note.id });
			await session.call("wait", { session: "s1", timeout: 5 });
			// Written in the thread, naming nothing (as a katy:ask --thread can be): it is no answer to "thanks".
			await session.call("say", { session: "s1", text: "Also: 0fd612 is next.", thread: note.id });
			await session.call("say", { session: "s1", text: "Welcome.", "reply-to": sent.body.id });
			const v = await until(() => state(s), (x) => x.messages.some((m: any) => m.id === sent.body.id && m.replies.length === 1), 5000, "the reply under the pilot's message");
			assert.deepEqual(v.messages.filter((m: any) => m.thread === note.id).map((m: any) => [m.from, m.text, m.replies.map((r: any) => r.text)]), [
				["session", "Landed **0fd611**.", []],
				["pilot", "thanks", ["Welcome."]],
				["session", "Also: 0fd612 is next.", []],
			]);
		} finally {
			await session.close();
		}
	});
});

test("a message carries <, > and & to katy unchanged", async () => {
	await withServer(async (s, _t, dir) => {
		await ready(s);
		const text = "is <num> < 5 && a > b? `x<y>`";
		const sent = await post(s, "/api/message", { text });
		const session = katyClient(dir);
		try {
			await session.call("connect", { session: "s1", harness: "test", mode: "hook" });
			const { inbound } = await session.call("wait", { session: "s1", timeout: 5 });
			assert.equal(inbound[0].text, text);
			assert.equal((await message(s, sent.body.id, () => true)).text, text);
		} finally {
			await session.close();
		}
	});
});

test("retract until katy heard it: queued, it never reaches katy; handed over, katy's next wait gets a retract; heard, it's too late", async () => {
	await withServer(async (s, _t, dir) => {
		await ready(s);
		const first = await post(s, "/api/message", { text: "never mind" });
		assert.deepEqual((await post(s, "/api/retract", { id: first.body.id })).body, { id: first.body.id, state: "retracted", retracted: false });
		await message(s, first.body.id, (m) => m.state === "retracted");
		const second = await post(s, "/api/message", { text: "push it" });
		const session = katyClient(dir);
		try {
			await session.call("connect", { session: "s1", harness: "test", mode: "hook" });
			// --no-ack (katy-rpc 1.26.8): handed over but not heard, so the pilot can still retract it.
			const { inbound } = await session.call("wait", { session: "s1", timeout: 5, "no-ack": true });
			assert.deepEqual(inbound.map((i: any) => i.text), ["push it"], "the withdrawn message never reached katy");
			assert.equal((await post(s, "/api/retract", { id: second.body.id })).body.retracted, true);
			const { inbound: again } = await session.call("wait", { session: "s1", timeout: 5, "no-ack": true });
			assert.deepEqual(again.map((i: any) => [i.kind, i.message]), [["retract", second.body.id]]);
			const third = await post(s, "/api/message", { text: "land it" });
			const { inbound: last } = await session.call("wait", { session: "s1", timeout: 5, "no-ack": true });
			await session.call("ack", { session: "s1", ids: last.map((i: any) => i.id) });
			await message(s, third.body.id, (m) => m.state === "heard");
			const late = await post(s, "/api/retract", { id: third.body.id });
			assert.equal(late.status, 409);
			assert.match(late.body.error, /already heard it/);
		} finally {
			await session.close();
		}
	});
});

test("every write carries a key: the page's resend of one message (its idem) is stored once", async () => {
	await withServer(async (s, _t, dir) => {
		await ready(s);
		const a = await post(s, "/api/message", { text: "once", idem: "q-abc123" });
		const b = await post(s, "/api/message", { text: "once", idem: "q-abc123" });
		assert.equal(b.body.id, a.body.id);
		assert.equal(b.body.duplicate, true);
		const log = readFileSync(join(dir, ".nosedive", "local", "katy", "log.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
		const told = log.filter((e) => e.kind === "message");
		assert.equal(told.length, 1);
		assert.equal(told[0].key, "brij-q-abc123");
		const c = await post(s, "/api/message", { text: "twice" });
		const keyed = readFileSync(join(dir, ".nosedive", "local", "katy", "log.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)).find((e) => e.id === c.body.id);
		assert.match(keyed.key, /^brij-[0-9a-f-]{36}$/, "a key of its own when the page gave none");
		assert.equal(keyed.via, "brij");
		assert.ok(keyed.user, "the pilot who spoke");
	});
});

test("brij runs one katy:rpc, as app brij, and it ends when brij stops", async () => {
	let pid = 0;
	await withServer(async (s, _t, dir) => {
		await ready(s);
		const lock = join(dir, ".nosedive", "local", "katy", "rpc", "brij.json");
		const held = JSON.parse(readFileSync(lock, "utf8"));
		assert.equal(held.app, "brij");
		assert.equal(held.version.split(".")[0], "1");
		pid = held.pid;
		assert.ok(pidAlive(pid));
		const other = katyClient(dir, ["--app", "brij", "--protocol", "1"]);
		const code = await new Promise((ok) => other.proc.once("close", ok));
		assert.equal(code, 1);
		assert.equal(other.events[0]?.code, "rpc-running", "a second rpc for brij is refused: one per app");
	});
	assert.ok(await gone(pid, 5000), "brij's katy:rpc ended with brij");
});

test("a missing katy cape is told apart from no katy session: no chat, and why, and how to wear katy", async () => {
	const fake = mkdtempSync(join(tmpdir(), "brij-nocape-"));
	const script = join(fake, "nosedive.mjs");
	// What nosedive prints in a hero that doesn't wear katy (nosedive 2026.12.8), then exit 1, no `ready`.
	writeFileSync(script, "process.stderr.write(\"nosedive: no cape katy in this hero's config `capes`\\n\"); process.exit(1);\n");
	try {
		await withServer(
			async (s) => {
				const st = await until(() => state(s), (v) => v.brij.conversation.state === "missing", 5000, "the missing cape");
				assert.equal(st.brij.conversation.ready, false);
				assert.match(st.brij.conversation.why, /doesn't wear the katy cape/);
				assert.match(st.brij.conversation.why, /nosedive pass --attach-cape katy/);
				assert.equal(st.brij.katy, null, "no presence to show: not 'no katy session'");
				const sent = await post(s, "/api/message", { text: "hello?" });
				assert.equal(sent.status, 503);
				assert.match(sent.body.error, /katy cape/);
			},
			{ katy: { command: process.execPath, args: [script] } },
		);
	} finally {
		rmSync(fake, { recursive: true, force: true });
	}
	assert.equal(whyNoReady("", 1, "spawn nosedive ENOENT").state, "missing");
	assert.match(whyNoReady("", 1, "spawn nosedive ENOENT").why, /needs nosedive and the katy cape/);
	assert.match(whyNoReady("boom\n", 2).why, /ended \(code 2\) before it served: boom/);
});

test("brij starts katy:rpc through the nosedive it runs in, else BRIJ_KATY_RPC, else nosedive on the PATH", () => {
	assert.deepEqual(defaultLaunch({ BRIJ_KATY_RPC: '["node","/k/rpc-main.ts"]' }, []), { command: "node", args: ["/k/rpc-main.ts"] });
	assert.deepEqual(defaultLaunch({}, [process.execPath, "/usr/lib/node_modules/nosedive/dist/cli.js"]).args.slice(-2), ["/usr/lib/node_modules/nosedive/dist/cli.js", "katy:rpc"]);
	assert.equal(defaultLaunch({}, [process.execPath, new URL("./serve-main.ts", import.meta.url).pathname]).command, "nosedive", "run from this checkout: nosedive on the PATH");
	assert.throws(() => defaultLaunch({ BRIJ_KATY_RPC: "{}" }, []), /JSON list/);
	assert.ok(!existsSync("/nonexistent-brij"));
});

test("sweepRequest: the pilot's line and Katy's instruction: numbered keep-or-close proposals, one Apply question, closes only on Apply, each with a finding", async () => {
	const { sweepRequest } = await import("./chat.ts");
	const r = sweepRequest([{ id: "t1", title: "is the\n deploy done?" }, { id: "t2", title: "x".repeat(200), state: "resolved" }], "open threads in launchpad");
	assert.equal(r.text, "Sweep: review these 2 threads (open threads in launchpad) and propose keep or close for each");
	assert.match(r.instruction, /^Sweep, from the pilot's Sweep button in brij\. Nothing closes until the pilot agrees\./);
	assert.match(r.instruction, /katy:ask "Apply these closes\?" with the options "Apply as proposed" \(recommended\) and "Hold off"/);
	assert.match(r.instruction, /Close nothing else/);
	assert.match(r.instruction, /post a summary in this thread: closed N, kept M/);
	assert.ok(r.instruction.includes("`✅ Close (count)`, `🔁 Keep: work running (count)`, `⏳ Keep: waiting on you (count)`, `💡 Keep: parked idea or spec (count)`"), "the groups, in order, each header saying what its icon means");
	assert.ok(!/legend/i.test(r.instruction), "no separate legend line: the headers carry it");
	assert.ok(r.instruction.includes("one thread per line, in every group"), "each thread on its own line");
	assert.ok(r.instruction.includes("each row `N. [<title>](brij:thread/<id>): <one-line reason>`, keeping its number N and its thread id"), "the row form, numbers kept, each title a thread link (brij#160)");
	assert.ok(r.instruction.includes("last, the line `Close N, keep M.`"));
	assert.ok(r.instruction.indexOf("✅ Close") < r.instruction.indexOf('katy:ask "Apply these closes?"'), "the grouped list comes before the one Decide");
	assert.ok(r.instruction.includes("\n1. t1: is the deploy done?\n2. t2 (closed): " + "x".repeat(119) + "…"));
	assert.equal(sweepRequest([{ id: "t1", title: "a" }], "s").text, "Sweep: review this thread (s) and propose keep or close for each");
	assert.ok(sweepRequest([{ id: "t1", title: "a" }], "s", 1).instruction.endsWith("\n\nThreads (s):\n1. t1: a"), "all of them: no first N of");
	// Past SWEEP_MAX: the page sends every thread in view, brij takes the first 60 and says so.
	const many = sweepRequest(Array.from({ length: 60 }, (_, i) => ({ id: `t${i}`, title: `n${i}` })), "open threads in All", 78);
	assert.equal(many.text, "Sweep: review the first 60 of 78 threads (open threads in All) and propose keep or close for each");
	assert.ok(many.instruction.includes("\n\nThreads (open threads in All, the first 60 of 78: run Sweep again for the rest):\n1. t0: n0\n"));
	assert.ok(many.instruction.endsWith("\n60. t59: n59"));
});

// Parked threads (katy-rpc 1.26.68): ideas or specs kept for later stay out of a Sweep's rows.
test("sweepRequest: parked threads leave the rows for one compact Parked line; only parked ones in view make a sweep of parked threads", async () => {
	const { sweepRequest } = await import("./chat.ts");
	const r = sweepRequest([{ id: "t1", title: "is the deploy done?" }, { id: "p1", title: "an idea: " + "y".repeat(60), parked: true }, { id: "t2", title: "review the PR" }, { id: "p2", title: "a spec", parked: true }], "open threads in launchpad");
	assert.ok(r.instruction.endsWith(`\n\nThreads (open threads in launchpad):\n1. t1: is the deploy done?\n2. t2: review the PR\nParked (2): [an idea: ${"y".repeat(30)}…](brij:thread/p1), [a spec](brij:thread/p2)`), "the rows are the threads in play, numbered as before; each parked title cut short and already a thread link (brij#185)");
	assert.ok(r.instruction.includes("The Parked line after the list names threads kept for later, each title already a thread link: leave them out of the rows, carry that line into your proposal as it is, and review them row by row only in a sweep of parked threads"));
	const bracket = sweepRequest([{ id: "t1", title: "a" }, { id: "p1", title: "[draft] the ]] plan", parked: true }], "s");
	assert.ok(bracket.instruction.endsWith("\nParked (1): [(draft) the )) plan](brij:thread/p1)"), "brackets in a title can't end its link early");
	assert.ok(!r.instruction.includes("This is a sweep of parked threads"));
	assert.equal(r.text, "Sweep: review these 2 threads (open threads in launchpad; 2 parked listed apart) and propose keep or close for each", "the count is the numbered rows'; the parked named apart");
	assert.equal(sweepRequest([{ id: "t1", title: "a" }, { id: "p1", title: "b", parked: true }], "s").text, "Sweep: review this thread (s; 1 parked listed apart) and propose keep or close for each");
	const only = sweepRequest([{ id: "p1", title: "an idea", parked: true }, { id: "p2", title: "a spec", parked: true }], "open threads in launchpad");
	assert.ok(only.instruction.includes("This is a sweep of parked threads (ideas or specs kept for later): review each row as above."));
	assert.ok(only.instruction.endsWith("\n1. p1: an idea\n2. p2: a spec"), "rows, and no Parked line");
	assert.equal(only.text, "Sweep: review these 2 threads (open threads in launchpad) and propose keep or close for each");
	const none = sweepRequest([{ id: "t1", title: "a" }], "s");
	assert.ok(!/parked threads|Parked \(/.test(none.instruction), "no parked threads (or an older katy): the instruction as before");
});

test("sweepRequest: drafts are listed apart and never become rows", async () => {
	const { sweepRequest } = await import("./chat.ts");
	const r = sweepRequest([{ id: "t1", title: "ship it" }, { id: "d1", title: "unsent thought", draft: true }], "Open");
	assert.match(r.text, /review this thread \(Open; 1 draft listed apart\)/);
	assert.match(r.instruction, /Drafts \(1\): \[unsent thought\]\(brij:thread\/d1\)$/);
	assert.match(r.instruction, /leave them out of every row and do not act on them/);
	assert.doesNotMatch(r.instruction, /\n\d+\. d1:/);
});

test("katyView says parking only for a ready katy-rpc 1.26.68 or later: an older katy's page offers no Park", async () => {
	const { katyView } = await import("./chat.ts");
	const view = (version: string | null, state = "ready") => katyView({ state, version, presence: null } as any);
	assert.equal(view("1.26.68").parking, true);
	assert.equal(view("1.27.0").parking, true);
	for (const v of [view("1.26.67"), view(null), view("1.26.68", "starting")]) assert.equal("parking" in v, false);
});

/** chatRoute against a fake katy at `version`, with one open thread `T` and one closed `C`; `calls` records what katy was asked. */
async function parkRoute(version: string, path: string, b: Record<string, unknown>, pageOnly = true) {
	const { chatRoute } = await import("./chat.ts");
	const { chatView } = await import("./view.ts");
	const at = "2026-12-16T10:00:00.000Z";
	const view = chatView({ threads: [{ id: "T", state: "open", checking: false, new: false, at, updatedAt: at }, { id: "C", state: "resolved", checking: false, new: false, at, updatedAt: at }], items: [] });
	const calls: [string, Record<string, unknown>][] = [];
	const out: { status: number; body: any }[] = [];
	const katy = { link: () => ({ state: "ready", version }), call: async (method: string, params: Record<string, unknown>) => { calls.push([method, params]); return method === "park" ? { thread: params.thread, parked: true, at, changed: true } : method === "unpark" ? { thread: params.thread, parked: false, changed: false } : method === "thread-title" ? { thread: params.thread, title: params.title, at, changed: true } : {}; } };
	const feed = { view: () => view, fresh: async () => view, refresh() {} };
	await chatRoute({ katy, pilot: { user: "test-pilot", device: "d1" }, feed, json: (_res: unknown, status: number, body: unknown) => out.push({ status, body }), pageOnly, err() {} } as any, path, b, {} as any);
	return { calls: calls.filter(([m]) => m !== "presence"), out: out[0]! };
}

test("/api/park parks or unparks a thread through katy's park and unpark (katy-rpc 1.26.68), page-only; an older katy refuses it", async () => {
	const parked = await parkRoute("1.26.68", "/api/park", { thread: "T", parked: true });
	assert.deepEqual(parked.calls, [["park", { thread: "T", pilot: "test-pilot", device: "d1", via: "brij" }]]);
	assert.deepEqual(parked.out, { status: 200, body: { thread: "T", parked: true, at: "2026-12-16T10:00:00.000Z", changed: true } });
	const unparked = await parkRoute("1.26.68", "/api/park", { thread: "T", parked: false });
	assert.deepEqual(unparked.calls.map(([m]) => m), ["unpark"]);
	assert.deepEqual(unparked.out.body, { thread: "T", parked: false, changed: false });
	const old = await parkRoute("1.26.67", "/api/park", { thread: "T", parked: true });
	assert.deepEqual([old.out.status, old.out.body.code, old.calls], [409, "unsupported", []]);
	assert.deepEqual((await parkRoute("1.26.68", "/api/park", { thread: "nope", parked: true })).out.status, 404);
	const closed = await parkRoute("1.26.68", "/api/park", { thread: "C", parked: true });
	assert.deepEqual([closed.out.status, closed.out.body.error, closed.calls], [409, "only an open thread can be parked", []], "only an open thread is parked");
	const unparkClosed = await parkRoute("1.26.68", "/api/park", { thread: "C", parked: false });
	assert.deepEqual([unparkClosed.out.status, unparkClosed.calls.map(([m]) => m)], [200, ["unpark"]], "unparking a closed thread is katy's call (idempotent)");
	for (const bad of [undefined, "true", "false", 1, 0, null]) {
		const r = await parkRoute("1.26.68", "/api/park", { thread: "T", ...(bad === undefined ? {} : { parked: bad }) });
		assert.deepEqual([r.out.status, r.out.body.code, r.calls], [400, "invalid", []], `parked: ${JSON.stringify(bad)} is neither true nor false`);
	}
	const token = await parkRoute("1.26.68", "/api/park", { thread: "T", parked: true }, false);
	assert.deepEqual([token.out.status, token.out.body.reload, token.calls], [403, true, []], "page-only: the pilot's own click");
});

test("katyView says retitling only for a ready katy-rpc 1.27.6 or later: an older katy's page offers no Rename", async () => {
	const { katyView } = await import("./chat.ts");
	const view = (version: string | null, state = "ready") => katyView({ state, version, presence: null } as any);
	assert.equal(view("1.27.6").retitling, true);
	assert.equal(view("1.28.0").retitling, true);
	for (const v of [view("1.27.5"), view("1.26.80"), view(null), view("1.27.6", "starting")]) assert.equal("retitling" in v, false);
});

test("/api/rename retitles any thread, open or closed, through katy's thread-title (katy-rpc 1.27.6), page-only; an older katy refuses it", async () => {
	const renamed = await parkRoute("1.27.6", "/api/rename", { thread: "T", title: "  Flaky\n login  " });
	assert.deepEqual(renamed.calls, [["thread-title", { thread: "T", title: "Flaky login", pilot: "test-pilot", device: "d1", via: "brij" }]], "one line, trimmed");
	assert.deepEqual(renamed.out, { status: 200, body: { thread: "T", title: "Flaky login", changed: true } });
	const closed = await parkRoute("1.27.6", "/api/rename", { thread: "C", title: "Shipped" });
	assert.deepEqual([closed.out.status, closed.calls.map(([m]) => m)], [200, ["thread-title"]], "a closed thread renames too");
	const long = await parkRoute("1.27.6", "/api/rename", { thread: "T", title: "x".repeat(300) });
	assert.equal((long.calls[0]![1].title as string).length, 120, "clipped to katy's longest title");
	const old = await parkRoute("1.27.5", "/api/rename", { thread: "T", title: "New" });
	assert.deepEqual([old.out.status, old.out.body.code, old.calls], [409, "unsupported", []]);
	assert.equal((await parkRoute("1.27.6", "/api/rename", { thread: "nope", title: "New" })).out.status, 404);
	for (const bad of [undefined, "", "   ", 7, null]) {
		const r = await parkRoute("1.27.6", "/api/rename", { thread: "T", ...(bad === undefined ? {} : { title: bad }) });
		assert.deepEqual([r.out.status, r.out.body.code, r.calls], [400, "invalid", []], `title: ${JSON.stringify(bad)}`);
	}
	const token = await parkRoute("1.27.6", "/api/rename", { thread: "T", title: "New" }, false);
	assert.deepEqual([token.out.status, token.out.body.reload, token.calls], [403, true, []], "page-only: the pilot's own click");
});

test("newEffortRequest: the pilot's words, and Katy's steps: propose, ask, katy:effort --new with the pilot as lead, ask again before focusing", async () => {
	const { newEffortRequest } = await import("./chat.ts");
	const r = newEffortRequest("  the telemetry\n dashboards ", "test-pilot");
	assert.equal(r.text, "Focus on something new: the telemetry dashboards");
	assert.match(r.instruction, /^New effort, from the pilot's Focus on something new in brij\. Nothing is created or switched until the pilot says yes\./);
	assert.match(r.instruction, /the lead is test-pilot/);
	assert.match(r.instruction, /katy:effort --new <name> --branch <branch> --pilot test-pilot/);
	assert.match(r.instruction, /Focus on <name> now\? Katy moves your main checkout to <branch>/);
});

test("newEffortRequest checks the efforts that exist first: katy:efforts --match with the pilot's words as one argument from katy-rpc 1.26.23, katy:efforts before; an effort another pilot leads means help on it", async () => {
	const { EFFORT_MATCH, newEffortRequest, supports } = await import("./chat.ts");
	const step = (instruction: string) => instruction.split("\n").find((line) => line.startsWith("0. "))!;
	const now = newEffortRequest("the pilot's  billing\n dashboards", "test-pilot", true);
	assert.match(step(now.instruction), /^0\. First check the efforts that exist, on every branch: katy:efforts --match <the pilot's words below, as one argument, quoted for your shell \(POSIX and PowerShell quote differently\)>/);
	assert.match(step(now.instruction), /a match marked weak \(one word of its gist\) is only a mention, never the recommendation/);
	assert.match(now.instruction, /\nThe pilot's words: the pilot's billing dashboards$/, "the words, spaces folded, as they are: brij quotes nothing");
	assert.match(step(now.instruction), /If an effort another pilot leads fits: name it and its lead, and ask whether to help on it or start a new one anyway; to help, switch with KATY_SESSION=<session> katy:effort <name>, which joins it as its helper \(it stays its lead's\), and stop here/);
	assert.doesNotMatch(now.instruction, /refuses/, "katy:effort switches to an effort another pilot leads as its helper (katy-rpc 1.26.67)");
	assert.match(step(now.instruction), /katy:ask "Focus on <name>\?" with the options "Focus on <name>" \(recommended[^)]*\) and "Start a new effort"/);
	assert.match(step(now.instruction), /KATY_SESSION=<session> katy:effort <name> and stop here/);
	assert.ok(now.instruction.indexOf("0. ") < now.instruction.indexOf("1. From the pilot's words"), "matching comes before proposing a new one");
	const before = newEffortRequest("billing dashboards", "test-pilot");
	assert.match(step(before.instruction), /katy:efforts, comparing each effort's name \(and gist, if shown\) with the pilot's words/);
	assert.doesNotMatch(before.instruction, /--match/, "an older katy has no --match");
	for (const [v, want] of [["1.26.22", false], ["1.26.23", true], ["1.27.0", true], [null, false]] as const) assert.equal(supports(v, ...EFFORT_MATCH), want, String(v));
});

test("the chat's feed: a busy katy (its log lock held) skips the read at once, no retry; ten in a row log once; the next read goes on", async () => {
	const { chatFeed } = await import("./chat.ts");
	const errs: string[] = [];
	const sent: unknown[] = [];
	const hows: unknown[] = [];
	let busy = true;
	const katy = {
		link: () => ({ state: "ready" }),
		call: async (_m: string, _p: unknown, how: unknown) => {
			hows.push(how);
			if (busy) throw new BrijError("Katy's log is locked by another process; try again.", "busy", 503);
			return { threads: [], items: [{ kind: "message", id: "m-1", at: "2026-12-17T00:00:00Z", from: "pilot", text: "hi", thread: "m-1" }] };
		},
	} as unknown as Katy;
	const feed = chatFeed({ katy, pilot: { user: "test-pilot", doc: null, device: "d" }, send: (_e, d) => sent.push(d), err: (l) => errs.push(l) });
	await feed.read();
	assert.deepEqual(hows, [{ retry: false }], "a poll asks for no retry: one call, the tick skipped");
	assert.equal(errs.length, 0, "a busy tick says nothing");
	assert.equal(sent.length, 0, "and pushes nothing");
	for (let i = 0; i < 8; i++) await feed.read();
	assert.equal(errs.length, 0, "nine busy ticks in a row: still quiet");
	await feed.read();
	assert.equal(errs.length, 1, "the tenth logs once");
	assert.match(errs[0]!, /busy for 10 conversation reads in a row/);
	for (let i = 0; i < 15; i++) await feed.read();
	assert.equal(errs.length, 1, "and only once");
	busy = false;
	await feed.read();
	assert.equal(sent.length, 1, "the next read goes on");
	errs.length = 0;
	const other = chatFeed({ katy: { link: () => ({ state: "ready" }), call: async () => { throw new BrijError("katy:rpc stopped during thread", "katy-gone", 503); } } as unknown as Katy, pilot: { user: "test-pilot", doc: null, device: "d" }, send: () => {}, err: (l) => errs.push(l) });
	await other.read();
	assert.equal(errs.length, 1, "any other failure is still logged");
});

test("the chat's feed waits FEED_DEBOUNCE_MS (200 ms) after katy's change: a burst of changes is one conversation read", async () => {
	const { chatFeed, FEED_DEBOUNCE_MS } = await import("./chat.ts");
	assert.equal(FEED_DEBOUNCE_MS, 200);
	let reads = 0;
	const katy = { link: () => ({ state: "ready" }), call: async () => (reads++, { threads: [], items: [] }) } as unknown as Katy;
	const feed = chatFeed({ katy, pilot: { user: "test-pilot", doc: null, device: "d" }, send: () => {}, err: () => {} });
	// A sweep's burst: five changes 20 ms apart, well inside the window (the 30 ms it was read up to four times).
	const start = Date.now();
	for (let i = 0; i < 5; i++) {
		feed.refresh();
		await new Promise((r) => setTimeout(r, 20));
	}
	if (Date.now() - start < FEED_DEBOUNCE_MS) assert.equal(reads, 0, "still inside the window: nothing read yet");
	await until(() => reads, (n) => n > 0, 2000, "the read");
	await new Promise((r) => setTimeout(r, FEED_DEBOUNCE_MS + 50));
	assert.equal(reads, 1, "the burst was one read");
	feed.stop();
});
