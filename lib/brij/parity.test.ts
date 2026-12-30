import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { imagesDir, pruneImages } from "./chat.ts";
import { call, katyClient, katyDir, katyRpcAtLeast, until, withServer } from "./test-hero.ts";

// Chat parity: the earlier bridge's chat tests carried over to brij over katy's commands. Where the bridge printed
// `bridge-request`, `bridge-resolve`, `bridge-message` with `choice` or `command` for its session, a hooked katy's
// `katy:wait` now gets the item; where the session curled /api/reply or /api/resolve, katy runs `katy:say` or
// `katy:close`.

type Served = { port: number; token: string };
const auth = (s: Served) => ({ "x-brij-token": s.token });
const state = async (s: Served) => JSON.parse((await call(s.port, "GET", "/api/state", auth(s))).body);
const ready = (s: Served) => until(() => state(s), (v) => v.brij.conversation.ready, 8000, "katy:rpc's ready");
const post = async (s: Served, path: string, body: unknown, headers: Record<string, string> = {}) => {
	const r = await call(s.port, "POST", path, { ...auth(s), ...headers }, body);
	return { status: r.status, body: JSON.parse(r.body || "{}") };
};
/** What brij's page sends: a same-origin fetch, with the approver key from its HTML. */
async function pageOf(s: Served) {
	const html = (await call(s.port, "GET", "/", auth(s))).body;
	const key = JSON.parse(html.match(/var APPROVER = ("[^"]*");/)![1]!) as string;
	const headers = { origin: `http://localhost:${s.port}`, "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors" };
	return (path: string, body: Record<string, unknown>) => post(s, path, { ...body, key }, headers);
}
const thread = (st: any, id: string) => st.threads[id];
/** A hooked katy (session s1) in `dir`. */
async function hooked(dir: string) {
	const k = katyClient(dir);
	await k.call("connect", { session: "s1", harness: "test", mode: "hook" });
	return { ...k, wait: async () => (await k.call("wait", { session: "s1", timeout: 3 })).inbound as any[] };
}

test("Close asks katy to close the thread if it's done: page-only, one request, checking until katy replies there or closes it, which a page counts down", async () => {
	await withServer(async (s, _t, dir) => {
		await ready(s);
		const page = await pageOf(s);
		const sent = await post(s, "/api/message", { text: "is the land done?" });
		const t = sent.body.thread;
		assert.equal((await post(s, "/api/close-request", { thread: t })).status, 403, "the token alone can't");
		const asked = await page("/api/close-request", { thread: t });
		assert.equal(asked.status, 200);
		assert.ok(asked.body.checking);
		await until(() => state(s), (v) => Boolean(thread(v, t)?.checking), 5000, "checking");
		assert.equal((await page("/api/close-request", { thread: t })).body.already, true, "a second click asks nothing more");
		const katy = await hooked(dir);
		try {
			const items = await katy.wait();
			assert.deepEqual(items.map((i) => [i.kind, i.action ?? null, i.thread ?? null]), [["message", null, null], ["request", "close", t]]);
			await katy.call("say", { session: "s1", text: "Not yet: CI is running.", thread: t });
			await until(() => state(s), (v) => !thread(v, t).checking, 5000, "katy's reply clears checking");
			await page("/api/close-request", { thread: t });
			await katy.wait();
			// katy's finding before its close (katy#41, merged: a close after a close request needs one).
			await katy.call("say", { session: "s1", text: "Done: CI is green.", thread: t });
			await katy.call("close", { session: "s1", thread: t });
			const st = await until(() => state(s), (v) => thread(v, t).state === "resolved", 5000, "closed by katy");
			assert.equal(thread(st, t).closedBy, "session", "katy closed it: a watching page counts it down");
			assert.equal(thread(st, t).checking, null);
		} finally {
			await katy.close();
		}
	});
});

test("a close request no katy answered reaches the next katy again, marked redelivered; so does a message it never acked", async () => {
	await withServer(async (s, _t, dir) => {
		await ready(s);
		const page = await pageOf(s);
		const sent = await post(s, "/api/message", { text: "please look" });
		await page("/api/close-request", { thread: sent.body.thread });
		const first = await hooked(dir);
		// --no-ack (katy-rpc 1.26.8): the first katy takes both in but never acks them, so they are handed on again.
		assert.equal(((await first.call("wait", { session: "s1", timeout: 3, "no-ack": true })).inbound as any[]).length, 2);
		await first.close();
		const second = await hooked(dir);
		try {
			const again = await second.wait();
			assert.deepEqual(again.map((i) => [i.kind, i.redelivered ?? false]), [["message", true], ["request", true]]);
		} finally {
			await second.close();
		}
	});
});

test("Close anyway, Reopen, and Delete (closed only, everywhere, its images too); katy hears each; who closed it is kept", async () => {
	await withServer(async (s, _t, dir) => {
		await ready(s);
		const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
		const up = JSON.parse((await call(s.port, "POST", "/api/image", { ...auth(s), "content-type": "image/png" }, undefined, png)).body);
		const sent = await post(s, "/api/message", { text: "a screenshot", images: [up.name] });
		const t = sent.body.thread;
		assert.equal((await post(s, "/api/delete", { thread: t })).status, 409, "only a closed thread is deleted");
		assert.deepEqual((await post(s, "/api/resolve", { thread: t })).body, { thread: t, state: "resolved" });
		let st = await until(() => state(s), (v) => thread(v, t).state === "resolved", 5000, "closed");
		assert.equal(thread(st, t).closedBy, "pilot");
		assert.deepEqual((await post(s, "/api/reopen", { thread: t })).body, { thread: t, state: "open" });
		await until(() => state(s), (v) => thread(v, t).state === "open", 5000, "reopened");
		await post(s, "/api/resolve", { thread: t });
		await until(() => state(s), (v) => thread(v, t).state === "resolved", 5000, "closed again");
		const katy = await hooked(dir);
		try {
			const heard = await katy.wait();
			assert.deepEqual(heard.filter((i) => i.kind === "thread").map((i) => i.action), ["closed", "reopened", "closed"]);
			assert.equal((await post(s, "/api/delete", { thread: t })).body.images, 1);
			st = await until(() => state(s), (v) => thread(v, t)?.state === "deleted", 5000, "deleted");
			assert.ok(!st.messages.some((m: any) => m.thread === t), "none of its text");
			assert.ok(!existsSync(join(imagesDir(dir), up.name)), "nor its images");
			assert.deepEqual((await katy.wait()).map((i) => [i.kind, i.action]), [["thread", "deleted"]]);
		} finally {
			await katy.close();
		}
		assert.equal((await post(s, "/api/resolve", { thread: "nope" })).status, 404);
	});
});

test("katy's options become buttons: hints, the recommended one; the page's click records the pick and katy hears its label; katy:word checks it", async () => {
	await withServer(async (s, _t, dir) => {
		await ready(s);
		const page = await pageOf(s);
		const sent = await post(s, "/api/message", { text: "what next?" });
		const katy = await hooked(dir);
		try {
			await katy.wait();
			const old = await katy.call("ask", { session: "s1", question: "Which first?", options: ["A", "B"], thread: sent.body.thread });
			const q = await katy.call("ask", { session: "s1", question: "Land it?", options: ["Land", "Not yet"], hints: { Land: "as shown in difit" }, recommended: "Land", thread: sent.body.thread });
			// Asked with --thread alone, they name no message: each is katy's own card in the thread, not under "what next?".
			const asked = (v: any) => v.messages.filter((m: any) => m.thread === sent.body.thread && m.from === "session");
			const st = await until(() => state(s), (v) => asked(v).length === 2, 5000, "the questions");
			assert.equal(st.messages[0].replies.length, 0, "nothing hangs under the pilot's message unless it names it");
			const [first, second] = asked(st).map((m: any) => m.options);
			assert.equal(first.state, "pending", "a newer question leaves the older open one live (brij#101)");
			assert.equal(first.id, old.id);
			assert.deepEqual(second.items, [{ key: q.options[0].id, label: "Land", hint: "as shown in difit" }, { key: q.options[1].id, label: "Not yet" }]);
			assert.equal(second.recommended, q.options[0].id);
			assert.equal(thread(st, sent.body.thread).new !== null, true, "a question marks its thread New");
			assert.equal((await post(s, "/api/choose", { options: q.id, choice: q.options[0].id })).status, 403, "page-only");
			assert.deepEqual(st.decisions.filter((d: any) => d.thread === sent.body.thread).map((d: any) => d.id), [old.id, q.id], "both open Decides, oldest first");
			const picked = await page("/api/choose", { options: q.id, choice: q.options[0].id });
			assert.equal(picked.status, 200);
			assert.equal(picked.body.label, "Land");
			const after = await until(() => state(s), (v) => v.messages.some((m: any) => m.choice), 5000, "the pick");
			assert.deepEqual(after.messages.find((m: any) => m.choice).text, "Land", "the pick shows as the pilot's message");
			assert.equal(asked(after)[1].options.state, "chosen");
			assert.equal(asked(after)[0].options.state, "pending", "answering one leaves the other live");
			assert.equal(thread(after, sent.body.thread).new, null, "answering clears New");
			assert.equal((await page("/api/choose", { options: q.id, choice: q.options[1].id })).status, 409, "already picked");
			const heard = await katy.wait();
			assert.deepEqual(heard.map((i) => [i.kind, i.label]), [["answer", "Land"]]);
			assert.equal((await katy.call("word", { option: q.options[0].id })).word.label, "Land");
			assert.equal((await page("/api/choose", { options: old.id, choice: old.options[0].id })).status, 200, "the older one still takes a click");
			const both = await until(() => state(s), (v) => asked(v)[0].options.state === "chosen", 5000, "the older pick");
			assert.deepEqual(both.decisions.filter((d: any) => d.thread === sent.body.thread), [], "no Decide left");
			assert.deepEqual((await katy.wait()).map((i) => [i.kind, i.label]), [["answer", "A"]]);
		} finally {
			await katy.close();
		}
	});
});

test("a thread katy asked in is New until the page opens it (page-only /api/seen); it persists in katy's conversation", async () => {
	await withServer(async (s, _t, dir) => {
		await ready(s);
		const page = await pageOf(s);
		const katy = await hooked(dir);
		try {
			const note = await katy.call("say", { session: "s1", text: "A question soon.", title: "Plans" });
			await katy.call("ask", { session: "s1", question: "Ship it?", options: ["Yes", "No"], thread: note.id });
			await until(() => state(s), (v) => Boolean(thread(v, note.id)?.new), 5000, "New");
			assert.equal((await post(s, "/api/seen", { thread: note.id })).status, 403);
			assert.equal((await page("/api/seen", { thread: note.id })).status, 200);
			await until(() => state(s), (v) => thread(v, note.id).new === null, 5000, "seen");
			const { threads } = await katy.call("thread", {});
			assert.equal(threads.find((t: any) => t.id === note.id).new, false, "kept by katy, across restarts and machines");
		} finally {
			await katy.close();
		}
	});
});

test("brij offers the pilot doc's /katy:<name> commands and sends /katy:<name> with its instruction; an unknown one is refused", async () => {
	const setup = (dir: string) => {
		spawnSync("git", ["-C", dir, "config", "user.email", "pilot@example.com"]);
		writeFileSync(join(dir, "kb", "01a25be5-0000-7000-8000-000000000009.md"), `---\nkind: pilot\nid: 01a25be5-0000-7000-8000-000000000009\nname: pat-pilot\nmeta:\n  git-email: pilot@example.com\n  katy:\n    commands:\n      sleep: "Pack up all work in progress. Then, sleep my CDE"\n---\n\n# Pat\n`);
	};
	await withServer(async (s, _t, dir) => {
		const st = await ready(s);
		assert.deepEqual(st.brij.commands, [{ name: "sleep", instruction: "Pack up all work in progress. Then, sleep my CDE" }]);
		assert.equal(st.brij.pilot, "pat-pilot", "the pilot doc by git email speaks for the pilot");
		const bad = await post(s, "/api/message", { text: "/katy:nap" });
		assert.equal(bad.status, 400);
		assert.match(bad.body.error, /no command \/katy:nap: your pilot doc's katy.commands has sleep/);
		await post(s, "/api/message", { text: "/katy:sleep" });
		const katy = await hooked(dir);
		try {
			const [m] = await katy.wait();
			assert.deepEqual([m.text, m.command], ["/katy:sleep", { name: "sleep", instruction: "Pack up all work in progress. Then, sleep my CDE" }]);
		} finally {
			await katy.close();
		}
	}, {}, setup);
});

test("brij takes a pasted image into katy's images, bytes checked, behind the token; katy gets its path; unsent ones go after a day", async () => {
	await withServer(async (s, _t, dir) => {
		await ready(s);
		const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 9]);
		const img = (type: string, data: Buffer) => call(s.port, "POST", "/api/image", { ...auth(s), "content-type": type }, undefined, data);
		assert.equal((await img("image/svg+xml", png)).status, 415);
		assert.equal((await img("image/png", Buffer.from("GIF89a"))).status, 400, "bytes checked against the type");
		const up = JSON.parse((await img("image/png", png)).body);
		assert.match(up.name, /^[a-z0-9]{8,40}\.png$/);
		assert.deepEqual(readFileSync(join(imagesDir(dir), up.name)), png);
		const got = await call(s.port, "GET", up.url, auth(s));
		assert.equal(got.status, 200);
		assert.equal(got.headers["content-type"], "image/png");
		assert.equal(got.headers["x-content-type-options"], "nosniff");
		assert.equal((await call(s.port, "GET", up.url)).status, 401, "behind the token");
		assert.equal((await call(s.port, "GET", "/api/image/..%2Ftoken", auth(s))).status, 404);
		assert.equal((await post(s, "/api/message", { text: "see", images: ["nope1234.png"] })).status, 404, "an image katy hasn't got");
		await post(s, "/api/message", { text: "see this", images: [up.name] });
		const katy = await hooked(dir);
		try {
			const [m] = await katy.wait();
			assert.deepEqual(m.images, [join(imagesDir(dir), up.name)], "katy gets its absolute path");
		} finally {
			await katy.close();
		}
		// An unsent attachment a day old goes; a sent one, or a fresh one, stays.
		mkdirSync(imagesDir(dir), { recursive: true });
		const stale = join(imagesDir(dir), "zzzzzzzz1.png");
		const fresh = join(imagesDir(dir), "zzzzzzzz2.png");
		writeFileSync(stale, png);
		writeFileSync(fresh, png);
		const old = new Date(Date.now() - 25 * 3600_000);
		utimesSync(stale, old, old);
		utimesSync(join(imagesDir(dir), up.name), old, old);
		assert.equal(pruneImages(dir, new Set([up.name])), 1);
		assert.deepEqual([existsSync(stale), existsSync(fresh), existsSync(join(imagesDir(dir), up.name))], [false, true, true]);
	});
});

test("a find-work proposal: Approve or Decline, page-only; katy hears the verdict; a newer proposal replaces a pending one", async () => {
	await withServer(async (s, _t, dir) => {
		await ready(s);
		const page = await pageOf(s);
		// The thread a find-work pick starts (brij's /katy view sends it; here another app does, as katy's find-work).
		const app = katyClient(dir);
		const asked = await app.call("find-work", { agent: "ada-ash", category: "tidy", pilot: "test-pilot", via: "test" });
		await app.close();
		const sent = { body: { thread: asked.thread } };
		const katy = await hooked(dir);
		try {
			await katy.wait();
			const first = await katy.call("propose", { session: "s1", text: "Tidy the README", thread: sent.body.thread });
			const second = await katy.call("propose", { session: "s1", text: "Finish dive 0fd611", thread: sent.body.thread });
			// Proposed with --thread alone, they name no message: katy's own cards in the thread.
			const proposed = (v: any) => v.messages.filter((m: any) => m.thread === sent.body.thread && m.proposal);
			const st = await until(() => state(s), (v) => proposed(v).length === 2, 5000, "proposals");
			assert.equal(st.messages[0].findWork.agent, "ada-ash", "the find-work request starts the thread");
			assert.deepEqual(proposed(st).map((m: any) => [m.from, m.proposal.state]), [["session", "superseded"], ["session", "pending"]]);
			assert.equal((await post(s, "/api/proposal", { id: second.id, decision: "approve" })).status, 403);
			assert.equal((await page("/api/proposal", { id: first.id, decision: "approve" })).status, 409);
			assert.equal((await page("/api/proposal", { id: second.id, decision: "approve" })).body.state, "approved");
			await until(() => state(s), (v) => proposed(v)[1].proposal.state === "approved", 5000, "approved");
			const heard = await katy.wait();
			assert.deepEqual(heard.map((i) => [i.kind, i.action]), [["request", "find-work-approve"]]);
		} finally {
			await katy.close();
		}
	},
	{},
	// katy's find-work takes only a name on its roster (katy#25).
	(dir) => writeFileSync(join(dir, ".nosedive", "local", "config.yaml"), "orchestrator:\n  subagents: [ada-ash]\n"));
});

test("presence: the page's switch sets Here, Away or Stop through katy (page-only); state carries it; katy hears it and refuses to publish while stopped", async () => {
	await withServer(async (s, _t, dir) => {
		await ready(s);
		const page = await pageOf(s);
		const before = await until(() => state(s), (v) => Boolean(v.brij.presence), 5000, "presence on state");
		assert.equal(before.brij.presence.presence, "here");
		assert.equal((await post(s, "/api/presence", { presence: "stop" })).status, 403, "the token alone can't");
		assert.equal((await page("/api/presence", { presence: "gone" })).status, 400);
		const katy = await hooked(dir);
		try {
			const set = await page("/api/presence", { presence: "stop" });
			assert.deepEqual([set.status, set.body.presence, set.body.changed], [200, "stop", true]);
			await until(() => state(s), (v) => v.brij.presence?.presence === "stop", 5000, "stop on state");
			const heard = await katy.wait();
			assert.deepEqual(heard.filter((i) => i.kind === "presence").map((i) => [i.presence, i.from]), [["stop", "here"]]);
			// katy's own publishing command refuses mid-turn, as the session would run it.
			await assert.rejects(katy.call("push", {}), (e: { code?: string }) => e.code === "stopped");
			await page("/api/presence", { presence: "away" });
			await until(() => state(s), (v) => v.brij.presence?.presence === "away", 5000, "away on state");
		} finally {
			await katy.close();
		}
	});
});

test("kinds and the Decide view: katy's Decide, Look and FYI show their kind; open Decides are listed until answered", async () => {
	await withServer(async (s, _t, dir) => {
		await ready(s);
		const page = await pageOf(s);
		const katy = await hooked(dir);
		try {
			const q = await katy.call("ask", { session: "s1", question: "Merge #12?", options: ["Merge", "Wait"], kind: "decide" });
			await katy.call("say", { session: "s1", text: "Which name for the flag?", title: "Flag name", kind: "decide" });
			await katy.call("say", { session: "s1", text: "Screenshots are up", title: "Proof", kind: "look" });
			await katy.call("say", { session: "s1", text: "CI green", title: "CI", kind: "fyi" });
			const st = await until(() => state(s), (v) => v.messages.length === 4, 5000, "four threads");
			assert.deepEqual(st.messages.map((m: any) => m.kind), ["decide", "decide", "look", "fyi"]);
			assert.equal(st.decisions.length, 2);
			await page("/api/choose", { options: q.id, choice: q.options[0].id });
			const after = await until(() => state(s), (v) => v.decisions.length === 1, 5000, "the answered question leaves the Decide view");
			assert.equal(after.decisions[0].title, "Flag name");
		} finally {
			await katy.close();
		}
	});
});

test("auto-return: while away, the pilot's own action in the page brings them back (by auto); a token-only write, opening a thread or stop does not", async () => {
	await withServer(async (s) => {
		await ready(s);
		const page = await pageOf(s);
		await page("/api/presence", { presence: "away" });
		await until(() => state(s), (v) => v.brij.presence?.presence === "away", 5000, "away");
		// A token-only caller (no page, no approver key) is no sign the pilot is at the keyboard.
		const sent = await post(s, "/api/message", { text: "from a script" });
		assert.equal(sent.status, 200);
		assert.equal((await state(s)).brij.presence.presence, "away");
		// Opening a thread is reading.
		await page("/api/seen", { thread: sent.body.thread });
		assert.equal((await state(s)).brij.presence.presence, "away");
		// Typing in chat is acting.
		await page("/api/message", { text: "back" });
		const back = await until(() => state(s), (v) => v.brij.presence?.presence === "here", 5000, "here by auto");
		assert.equal(back.brij.presence.by, "auto");
		// Stop never clears on its own.
		await page("/api/presence", { presence: "stop" });
		await until(() => state(s), (v) => v.brij.presence?.presence === "stop", 5000, "stop");
		await page("/api/message", { text: "still stopped?" });
		assert.equal((await state(s)).brij.presence.presence, "stop");
	});
});

test("idle timer: with the pilot's Take over after and no action, katy's clock in brij's rpc warns, then marks the pilot away (by timeout)", async () => {
	const was = process.env.KATY_TAKEOVER_TICK_MS;
	process.env.KATY_TAKEOVER_TICK_MS = "100";
	try {
		await withServer(async (s) => {
			await ready(s);
			const page = await pageOf(s);
			await page("/api/message", { text: "hi" });
			// katy-rpc 1.26.4 says "carry on with the work" where an older katy said "shipping".
			const carryOn = katyRpcAtLeast(1, 26, 4);
			const awayNote = carryOn ? /^You're (?:away; I'm carrying on with the work\.|in (?:Play|Tidy); I'm carrying on with the work)/ : /^You're away; I'm shipping\./;
			const warnTitle = carryOn ? /^You look away: in \d+ min I'll carry on with the work$/ : /^You look away: in \d+ min I'll start shipping$/;
			const shipped = (v: any) => v.messages.flatMap((m: any) => [m, ...m.replies]).some((m: any) => awayNote.test(m.text));
			const st = await until(() => state(s), (v) => v.brij.presence?.presence === "away" && shipped(v), 10000, "away by timeout, said in the thread");
			assert.equal(st.brij.presence.by, "timeout");
			assert.equal(st.decisions.length, 0, "the settled warning is no Decide waiting");
			const titles = st.messages.map((m: any) => m.title).filter(Boolean);
			assert.ok(titles.some((t: string) => warnTitle.test(t)), JSON.stringify(titles));
			const notes = st.messages.flatMap((m: any) => [m, ...m.replies]).map((m: any) => m.text);
			assert.ok(notes.some((t: string) => awayNote.test(t)));
		}, {}, (dir) => writeFileSync(join(dir, ".nosedive", "local", "KATY.md"), "- **Take over after**: 2s\n- **Warn before**: 1s\n"));
	} finally {
		if (was === undefined) delete process.env.KATY_TAKEOVER_TICK_MS;
		else process.env.KATY_TAKEOVER_TICK_MS = was;
	}
});

test("typing is activity: the page's /api/active (page-only) keeps the idle timer off a typing pilot, and brings an away pilot back", async () => {
	const was = process.env.KATY_TAKEOVER_TICK_MS;
	process.env.KATY_TAKEOVER_TICK_MS = "100";
	try {
		await withServer(async (s) => {
			await ready(s);
			const page = await pageOf(s);
			assert.equal((await post(s, "/api/active", {})).status, 403, "the token alone can't");
			await page("/api/message", { text: "hi" });
			// The timer is 16s (warn at 8s): untouched, the warning comes at 8s; a keystroke at 5s moves it to 13s, so at 10.5s
			// there is none only because of the keystroke, with 2.5s or more to spare each way on a loaded machine.
			await new Promise((r) => setTimeout(r, 5000));
			assert.equal((await page("/api/active", {})).body.logged, true);
			await new Promise((r) => setTimeout(r, 5500));
			const st = await state(s);
			assert.equal(st.brij.presence.presence, "here");
			assert.equal(st.messages.some((m: any) => /^You look away/.test(m.title ?? "")), false, "no warning while typing");
			await page("/api/presence", { presence: "away" });
			await until(() => state(s), (v) => v.brij.presence?.presence === "away", 5000, "away");
			const typed = await page("/api/active", {});
			assert.equal(typed.body.presence, "here");
			const back = await until(() => state(s), (v) => v.brij.presence?.presence === "here", 5000, "back by typing");
			assert.equal(back.brij.presence.by, "auto");
		}, {}, (dir) => writeFileSync(join(dir, ".nosedive", "local", "KATY.md"), "- **Take over after**: 16s\n- **Warn before**: 8s\n"));
	} finally {
		if (was === undefined) delete process.env.KATY_TAKEOVER_TICK_MS;
		else process.env.KATY_TAKEOVER_TICK_MS = was;
	}
});

// Hire and Fire (a Hire button for a new agent, and Fire for idle ones): /katy's Hire and Fire reach katy's pilot-side
// hire and fire over brij's rpc, page-only.
test("Hire and Fire: page-only; katy's hire adds a name (given or katy's), fire takes an idle one off, never the last; katy's refusals come back", async () => {
	await withServer(async (s, _t, dir) => {
		await ready(s);
		const page = await pageOf(s);
		// katy's roster, `katy: { subagents }` (katy-rpc 1.26.13 moves the test hero's `orchestrator:` one there, leaving the old key).
		const roster = () => /^katy:\r?\n((?:[ \t].*(?:\r?\n|$))*)/m.exec(readFileSync(join(dir, ".nosedive", "local", "config.yaml"), "utf8"))?.[1] ?? "";
		assert.equal((await post(s, "/api/hire", { name: "cy-moss" })).status, 403, "the token alone can't hire");
		assert.equal((await post(s, "/api/fire", { name: "ada-ash" })).status, 403, "nor fire");
		assert.equal((await page("/api/hire", { name: "Not A Name" })).status, 400);
		const hired = await page("/api/hire", { name: "Cy-Moss" });
		assert.deepEqual([hired.status, hired.body.name], [200, "cy-moss"]);
		assert.match(roster(), /cy-moss/);
		const taken = await page("/api/hire", { name: "cy-moss" });
		assert.equal(taken.status, 409, "katy refuses a name already on the roster");
		assert.match(taken.body.error, /already on the roster/);
		const picked = await page("/api/hire", {});
		assert.equal(picked.status, 200);
		assert.match(picked.body.name, /^[a-z]+-[a-z]+$/, "no name: katy picks one");
		for (const n of ["ada-ash", "bo-reed", "cy-moss"]) assert.equal((await page("/api/fire", { name: n })).status, 200, `fired ${n}`);
		assert.ok(!/ada-ash|bo-reed|cy-moss/.test(roster()));
		const last = await page("/api/fire", { name: picked.body.name });
		assert.deepEqual([last.status, last.body.code], [409, "last"], "never the last one");
		assert.match(last.body.error, /at least one/);
		assert.equal((await page("/api/fire", {})).status, 400, "fire names an agent");
	});
});

// brij#58: /katy's Find work for idle agents sends katy's own find-work, scoped to the Focus chip's effort.
test("Find work for idle agents: page-only; katy's find-work for every idle name (the first, before katy-rpc 1.26.11), the focused effort and a hint naming the idle slots; katy answers in its thread", async () => {
	// brij#61: a katy that takes `agents` hears every idle agent in one thread, "Find work for 2 idle agents (<effort>)".
	const many = katyRpcAtLeast(1, 26, 11);
	await withServer(async (s, _t, dir) => {
		await ready(s);
		const page = await pageOf(s);
		assert.equal((await post(s, "/api/find-work", { effort: "ui-polish" })).status, 403, "the token alone can't ask");
		const katy = await hooked(dir);
		try {
			await katy.wait();
			const asked = await page("/api/find-work", { effort: "ui-polish", idem: "fw1" });
			assert.equal(asked.status, 200, JSON.stringify(asked.body));
			assert.deepEqual([asked.body.agent, asked.body.agents, asked.body.effort, asked.body.idle], ["ada-ash", many ? ["ada-ash", "bo-reed"] : undefined, "ui-polish", ["ada-ash", "bo-reed"]]);
			assert.equal(asked.body.category, "tidy", "main mode on this checkout: kb cleanup only, as katy's find-work-categories says");
			assert.ok(asked.body.thread, "the thread katy answers in");
			assert.equal(asked.body.auto, undefined, "in Ship katy proposes and waits for the approval: no auto");
			const heard = await katy.wait();
			assert.equal(heard.length, 1);
			const r = heard[0];
			if (many) assert.deepEqual([r.kind, r.action, r.agents, r.agent, r.category, r.effort], ["request", "find-work", "ada-ash,bo-reed", undefined, "tidy", "ui-polish"], JSON.stringify(r));
			else assert.deepEqual([r.kind, r.action, r.agent, r.agents, r.category, r.effort], ["request", "find-work", "ada-ash", undefined, "tidy", "ui-polish"], "an older katy hears the first idle agent, as before");
			assert.match(r.hint, /^Fill the idle roster slots: find work related to the ui-polish effort for each idle agent \(ada-ash, bo-reed\)\./);
			const st = await until(() => state(s), (v) => v.messages.some((m: any) => m.thread === asked.body.thread && m.findWork), 5000, "the find-work thread");
			assert.equal(st.messages.find((m: any) => m.thread === asked.body.thread).findWork.effort, "ui-polish", "the thread carries the effort");
			if (many) assert.equal(st.messages.find((m: any) => m.thread === asked.body.thread).text, "Find work for 2 idle agents (ui-polish)", "katy's title");
			// No effort given: where brij has the checkout (the hero here, whichever name this katy gives it).
			const plain = await page("/api/find-work", {});
			assert.equal(plain.body.effort, "hero");
		} finally {
			await katy.close();
		}
	});
});

test("Close iteration: page-only, next is iteration or done; an older katy reads as an update hint; off an iteration there is nothing to close", async () => {
	await withServer(async (s) => {
		await ready(s);
		const page = await pageOf(s);
		assert.equal((await post(s, "/api/close-iteration", { next: "done" })).status, 403, "the token alone can't ask");
		for (const next of [undefined, "", "later", 1]) {
			const bad = await page("/api/close-iteration", { next });
			assert.deepEqual([bad.status, bad.body.code], [400, "invalid"], JSON.stringify(next));
		}
		const asked = await page("/api/close-iteration", { next: "iteration", effort: "ui-polish" });
		// katy-rpc 1.27.1 hears close-iteration-request; this checkout is in the hero mode, on no iteration.
		if (katyRpcAtLeast(1, 27, 1)) assert.deepEqual([asked.status, asked.body.code], [409, "no-iteration"], JSON.stringify(asked.body));
		else {
			assert.deepEqual([asked.status, asked.body.code], [409, "katy-version"], JSON.stringify(asked.body));
			assert.match(asked.body.error, /predates Close iteration \(1\.27\.1\): update the katy cape/);
		}
	});
});

test("Find work for idle agents: a bad effort name is refused with why, as Switch refuses one, never swapped for the hero", async () => {
	await withServer(async (s) => {
		await ready(s);
		const page = await pageOf(s);
		for (const effort of ["Not An Effort", "", 7, "../main"]) {
			const bad = await page("/api/find-work", { effort });
			assert.equal(bad.status, 400, `${JSON.stringify(effort)}: ${JSON.stringify(bad.body)}`);
			assert.equal(bad.body.code, "invalid");
			assert.match(bad.body.error, /^say which effort to find work in \(or hero\), not /);
		}
	});
});

test("Fire refuses a busy agent with katy's reason; an older katy's unknown command reads as an update hint", async () => {
	let wt = "";
	await withServer(
		async (s, _t, dir) => {
			await ready(s);
			const session = katyClient(dir);
			try {
				await session.call("agent", { name: "bo-reed", worktree: wt });
			} finally {
				await session.close();
			}
			const page = await pageOf(s);
			const busy = await page("/api/fire", { name: "bo-reed" });
			assert.deepEqual([busy.status, busy.body.code], [409, "busy"]);
			assert.match(busy.body.error, /bo-reed is busy/);
			assert.equal((await page("/api/fire", { name: "ada-ash" })).status, 200, "an idle one goes");
		},
		{},
		(dir) => {
			spawnSync("git", ["-C", dir, "config", "extensions.worktreeConfig", "true"]);
			spawnSync("git", ["-C", dir, "-c", "user.email=t@example.test", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"]);
			wt = `${dir}-wt`;
			spawnSync("git", ["-C", dir, "worktree", "add", "-q", "-b", "work/b", wt]);
		},
	);
	rmSync(wt, { recursive: true, force: true });
	const src = readFileSync(new URL("./server.ts", import.meta.url), "utf8");
	assert.ok(src.includes('if (x.code === "unknown-command") return json(res, 409, { error: `this katy can\'t ${hiring ? "hire" : "fire"} over brij\'s rpc: update nosedive-katy'), "an older katy: an update hint, not its command list");
});

/** Whether the katy brij tests against speaks katy-rpc 1.18.0 (Help, settle): until katy's PR merges, these wait for it. */
const katy118 = (() => {
	try {
		const m = /RPC_VERSION = "(\d+)\.(\d+)\./.exec(readFileSync(join(katyDir(), "lib", "katy", "rpc.ts"), "utf8"));
		return Boolean(m) && (Number(m![1]) > 1 || Number(m![2]) >= 18);
	} catch {
		return false;
	}
})();
const needs118 = katy118 ? {} : { skip: "brij's pinned katy predates katy-rpc 1.18.0 (Help, settle)" };

// Help: a button on messages that has katy explain the thing and recommend how to proceed safely.
test("Help asks katy to explain a message: page-only, katy's wait gets it with the message's text, explaining until katy replies under it", needs118, async () => {
	await withServer(async (s, _t, dir) => {
		await ready(s);
		const page = await pageOf(s);
		const sent = await post(s, "/api/message", { text: "should we land 46dae7?" });
		const t = sent.body.thread;
		const katy = await hooked(dir);
		try {
			await katy.wait();
			const asked = await katy.call("ask", { session: "s1", question: "Land 46dae7 now?", options: ["Land", "Wait"], thread: t, recommended: "Wait" });
			assert.equal((await post(s, "/api/help-request", { thread: t, message: asked.id })).status, 403, "the token alone can't");
			const help = await page("/api/help-request", { thread: t, message: asked.id });
			assert.equal(help.status, 200);
			assert.equal(help.body.about, "question");
			assert.equal((await page("/api/help-request", { thread: t, message: asked.id })).body.already, true, "a second click asks nothing more");
			await until(() => state(s), (v) => thread(v, t)?.asked === "help", 5000, "explaining");
			const [got] = await katy.wait();
			assert.deepEqual([got.kind, got.action, got.thread, got.message, got.text, got.recommended], ["request", "help", t, asked.id, "Land 46dae7 now?", "Wait"]);
			await katy.call("say", { session: "s1", text: "This asks whether to land now. Wait is safe and changes nothing.", replyTo: help.body.id });
			const st = await until(() => state(s), (v) => thread(v, t).asked === null, 5000, "katy's reply ends explaining");
			const bubble = st.messages.find((m: any) => m.id === help.body.id);
			assert.equal(bubble.request, "help");
			assert.deepEqual(bubble.replies.map((r: any) => r.text), ["This asks whether to land now. Wait is safe and changes nothing."]);
			assert.equal((await page("/api/help-request", { thread: "nope" })).status, 404);
		} finally {
			await katy.close();
		}
	});
});

// A decision settled from typed words marks the original button as though it was clicked.
test("katy settles its question from the pilot's typed answer: the option reads picked by that message; Undo (page-only) makes the buttons live again", needs118, async () => {
	await withServer(async (s, _t, dir) => {
		await ready(s);
		const page = await pageOf(s);
		const sent = await post(s, "/api/message", { text: "should we land 46dae7?" });
		const t = sent.body.thread;
		const katy = await hooked(dir);
		try {
			await katy.wait();
			const asked = await katy.call("ask", { session: "s1", question: "Land 46dae7 now?", options: ["Land", "Wait"], thread: t, recommended: "Wait" });
			const said = await post(s, "/api/message", { text: "your rec", thread: t });
			await katy.wait();
			await katy.call("settle", { session: "s1", question: asked.id, option: "Wait", from: said.body.id });
			const options = (v: any) => v.messages.flatMap((m: any) => [m, ...m.replies]).find((r: any) => r.id === asked.id)?.options;
			const st = await until(() => state(s), (v) => options(v)?.state === "chosen", 5000, "settled");
			assert.deepEqual(options(st).settled.message, said.body.id);
			assert.ok(!st.messages.some((m: any) => m.choice), "no pick bubble");
			assert.equal((await post(s, "/api/unsettle", { options: asked.id })).status, 403, "the token alone can't");
			assert.equal((await page("/api/unsettle", { options: asked.id })).status, 200);
			const back = await until(() => state(s), (v) => options(v)?.state === "pending", 5000, "undone");
			assert.equal(options(back).settled, undefined);
			const [undo] = await katy.wait();
			assert.deepEqual([undo.action, undo.label], ["unsettle", "Wait"]);
			assert.equal((await page("/api/unsettle", { options: asked.id })).status, 409, "nothing settled to undo");
		} finally {
			await katy.close();
		}
	});
});

// Quick actions: a picker where Close sat on a thread, to say in two clicks how katy should engage with it.
test("the thread's quick actions reach katy page-only: Where's this at?, Go with your recommendation (picked via action), Snooze and Drop it", needs118, async () => {
	await withServer(async (s, _t, dir) => {
		await ready(s);
		const page = await pageOf(s);
		const t = (await post(s, "/api/message", { text: "should we land 46dae7?" })).body.thread;
		const katy = await hooked(dir);
		try {
			await katy.wait();
			assert.equal((await post(s, "/api/thread-request", { thread: t, kind: "status" })).status, 403, "the token alone can't");
			assert.equal((await page("/api/thread-request", { thread: t, kind: "nap" })).status, 400);
			const status = await page("/api/thread-request", { thread: t, kind: "status" });
			await until(() => state(s), (v) => thread(v, t)?.asked === "status", 5000, "asked: status");
			const [got] = await katy.wait();
			assert.deepEqual([got.action, got.id, got.history.length], ["status", status.body.id, 1]);
			await katy.call("say", { session: "s1", text: "CI is green; it waits on your word.", replyTo: status.body.id });
			await until(() => state(s), (v) => thread(v, t).asked === null, 5000, "answered");
			assert.equal((await page("/api/thread-request", { thread: t, kind: "proceed" })).status, 409, "no open question to go with");
			const asked = await katy.call("ask", { session: "s1", question: "Land 46dae7 now?", options: ["Land", "Wait"], thread: t, recommended: "Wait" });
			assert.equal((await page("/api/thread-request", { thread: t, kind: "proceed", message: t })).status, 409, "not the question the pilot saw");
			const go = await page("/api/thread-request", { thread: t, kind: "proceed", message: asked.id });
			assert.equal(go.body.label, "Wait");
			const options = (v: any) => v.messages.flatMap((m: any) => [m, ...m.replies]).find((r: any) => r.id === asked.id)?.options;
			const picked = await until(() => state(s), (v) => options(v)?.state === "chosen", 5000, "picked");
			assert.deepEqual([options(picked).settled.via, options(picked).settled.message], ["action", go.body.id]);
			const until1 = new Date(Date.now() + 3_600_000).toISOString();
			await page("/api/thread-request", { thread: t, kind: "snooze", until: until1 });
			await until(() => state(s), (v) => thread(v, t).snoozed === until1, 5000, "snoozed");
			await page("/api/thread-request", { thread: t, kind: "drop" });
			await until(() => state(s), (v) => thread(v, t).asked === "drop", 5000, "asked: drop");
			assert.deepEqual((await katy.wait()).map((i: any) => i.action), ["proceed", "snooze", "drop"]);
		} finally {
			await katy.close();
		}
	});
});

// An answer must never show under the wrong message.
const needs120 = katyRpcAtLeast(1, 20) ? {} : { skip: "brij's pinned katy predates katy-rpc 1.20.0 (ask and propose --reply-to)" };
test("katy's ask names the pilot's message it answers (--reply-to): brij hangs it there, not under a newer message; one with --thread alone stands at thread level", needs120, async () => {
	await withServer(async (s, _t, dir) => {
		await ready(s);
		const why = await post(s, "/api/message", { text: "i don't understand why the .pr branch" });
		const t = why.body.thread;
		const katy = await hooked(dir);
		try {
			await katy.wait();
			const later = await post(s, "/api/message", { text: "also: who leads?", thread: t });
			const q3 = await katy.call("ask", { session: "s1", question: "Question 3: rebase-only policy?", options: ["Ask the team first", "Set it now"], thread: t });
			const asked = await katy.call("ask", { session: "s1", question: "Explain the .pr branch first?", options: ["Explain", "Skip"], "reply-to": why.body.id });
			assert.equal(asked.replyTo, why.body.id);
			const v = await until(() => state(s), (x) => x.messages.some((m: any) => m.id === q3.id) && x.messages.some((m: any) => m.replies.some((r: any) => r.id === asked.id)), 5000, "both questions");
			assert.deepEqual(v.messages.filter((m: any) => m.thread === t).map((m: any) => [m.id, m.from, m.replies.map((r: any) => r.id)]), [
				[why.body.id, "pilot", [asked.id]],
				[later.body.id, "pilot", []],
				[q3.id, "session", []],
			]);
		} finally {
			await katy.close();
		}
	});
});

// Sweep: a broom button asks Katy for their take on all open threads in view, in a new thread, with a
// chance for the pilot to push back before Katy cleans house.
test("Sweep: page-only, one tell with command sweep naming the threads in view; Katy proposes, asks, and closes only what the pilot agreed, each with its finding", async () => {
	await withServer(async (s, _t, dir) => {
		await ready(s);
		const page = await pageOf(s);
		const a = (await post(s, "/api/message", { text: "is the deploy done?" })).body.thread;
		const b = (await post(s, "/api/message", { text: "rename the reader?" })).body.thread;
		const c = (await post(s, "/api/message", { text: "flaky test in CI" })).body.thread;
		await until(() => state(s), (v) => [a, b, c].every((t) => thread(v, t)), 5000, "the threads");
		assert.equal((await post(s, "/api/sweep", { threads: [a, b, c], scope: "open threads in All" })).status, 403, "the token alone can't");
		assert.equal((await page("/api/sweep", { threads: ["nope"] })).status, 400, "only threads brij shows");
		const swept = await page("/api/sweep", { threads: [a, b, c, "nope"], scope: "open threads in All" });
		assert.equal(swept.status, 200);
		assert.equal(swept.body.threads, 3);
		const sweep = swept.body.thread;
		assert.ok(sweep && ![a, b, c].includes(sweep), "a new thread");
		const katy = await hooked(dir);
		try {
			const items = await katy.wait();
			const req = items.find((i) => i.command?.name === "sweep");
			assert.ok(req, JSON.stringify(items));
			assert.equal(req.text, "Sweep: review these 3 threads (open threads in All) and propose keep or close for each");
			for (const t of [a, b, c]) assert.ok(req.command.instruction.includes(t), `names ${t}`);
			assert.match(req.command.instruction, /Nothing closes until the pilot agrees/);
			// Katy follows it: the proposal, then the question; the pilot applies; Katy closes the agreed ones with a finding.
			await katy.call("say", { session: "s1", thread: sweep, text: "✅ Close (2)\n1. is the deploy done?: it shipped at 14:02\n3. flaky test in CI: fixed in #31\n⏳ Keep: waiting on you (1)\n2. rename the reader?: waiting on your pick\nClose 2, keep 1." });
			const q = await katy.call("ask", { session: "s1", thread: sweep, question: "Apply these closes?", options: ["Apply as proposed", "Hold off"], recommended: "Apply as proposed" });
			assert.equal((await page("/api/choose", { options: q.id, choice: q.options[0].id })).status, 200);
			const heard = await katy.wait();
			assert.deepEqual(heard.map((i) => [i.kind, i.label]), [["answer", "Apply as proposed"]]);
			for (const [t, finding] of [[a, "Closed: it shipped at 14:02."], [c, "Closed: fixed in #31."]] as const) {
				await katy.call("say", { session: "s1", thread: t, text: finding });
				await katy.call("close", { session: "s1", thread: t });
			}
			await katy.call("say", { session: "s1", thread: sweep, text: "Swept: closed 2 (is the deploy done?, flaky test in CI), kept 1 (rename the reader?)." });
			const st = await until(() => state(s), (v) => thread(v, a).state === "resolved" && thread(v, c).state === "resolved", 5000, "the closes");
			assert.deepEqual([thread(st, b).state, thread(st, sweep).state], ["open", "open"], "the kept thread and the Sweep thread stay open");
			assert.equal((await page("/api/reopen", { thread: a })).status, 200, "nothing is irreversible: a swept thread reopens");
		} finally {
			await katy.close();
		}
	});
});

test("Focus on something new: page-only, one tell with command new-effort carrying the pilot's words and Katy's steps, in a new thread", async () => {
	await withServer(async (s, _t, dir) => {
		await ready(s);
		const page = await pageOf(s);
		assert.equal((await post(s, "/api/new-effort", { words: "telemetry dashboards" })).status, 403, "the token alone can't");
		assert.equal((await page("/api/new-effort", { words: "  " })).status, 400);
		const asked = await page("/api/new-effort", { words: "telemetry dashboards" });
		assert.equal(asked.status, 200);
		const katy = await hooked(dir);
		try {
			const items = await katy.wait();
			const req = items.find((i) => i.command?.name === "new-effort");
			assert.ok(req, JSON.stringify(items));
			assert.equal(req.text, "Focus on something new: telemetry dashboards");
			assert.match(req.command.instruction, /Nothing is created or switched until the pilot says yes/);
		} finally {
			await katy.close();
		}
	});
});

// Approval cards (katy-rpc 1.26.34): the harness's permission prompts katy holds as approval cards show on brij's
// page (the `approvals` event), and the pilot's Approve or Deny there decides them in katy, page-only.
test("approval cards: katy's pending cards reach the page; Approve and Deny decide them in katy, page-only", async () => {
	await withServer(async (s, _t, dir) => {
		await ready(s);
		const page = await pageOf(s);
		const { request } = await import("node:http");
		let stream = "";
		const req = request({ host: "127.0.0.1", port: s.port, path: "/api/events", headers: { host: `localhost:${s.port}`, "x-brij-token": s.token } }, (res) => res.on("data", (d) => (stream += d)));
		req.on("error", () => undefined);
		req.end();
		// brij told katy a page is open to show cards, so katy's permission hook holds the harness's prompts for it.
		await until(async () => JSON.parse(readFileSync(join(dir, ".nosedive", "local", "katy", "rpc", "brij.json"), "utf8")), (slot) => slot.approvals === true && typeof slot.approvalsKey === "string", 5000, "brij's slot says a page shows cards, with its key");
		const k = katyClient(dir);
		try {
			const made: Record<string, Record<string, unknown>> = {};
			const card = async (command: string) => {
				const r = await k.call("approval-request", { tool: "Bash", cwd: dir, input: { command }, session: "s1" });
				const one = r.approval as { id: string };
				made[one.id] = r.expect as Record<string, unknown>;
				return one;
			};
			const push = await card("git push origin main");
			const cards = () => [...stream.matchAll(/event: approvals\ndata: (.*)\n/g)].map((m) => JSON.parse(m[1]!).approvals as any[]);
			const shown = await until(async () => cards().at(-1) ?? [], (list) => list.some((a) => a.id === push.id), 5000, "the card on the page");
			const one = shown.find((a) => a.id === push.id);
			assert.deepEqual([one.summary, one.grade, one.command, one.floor], ["run `git push origin main`", null, "git push origin main", undefined], "no hard floor: katy routes prompts, it doesn't gate them");
			assert.equal((await post(s, "/api/decide", { id: push.id, decision: "approve" })).status, 403, "the token alone can't decide");
			assert.equal((await page("/api/decide", { id: push.id, decision: "maybe" })).status, 400);
			const denied = await page("/api/decide", { id: push.id, decision: "deny" });
			assert.deepEqual([denied.status, denied.body.state], [200, "deny"]);
			assert.equal(((await k.call("approval-wait", { approval: push.id, ...made[push.id], timeout: 0 })).approval as { state: string }).state, "deny", "brij's rpc signed it, over the card katy made");
			await until(async () => cards().at(-1) ?? [], (list) => !list.some((a) => a.id === push.id), 5000, "the card gone");
			const ls = await card("npm install left-pad");
			await until(async () => cards().at(-1) ?? [], (list) => list.some((a) => a.id === ls.id), 5000, "the second card");
			assert.equal((await page("/api/decide", { id: ls.id, decision: "approve" })).body.state, "allow");
			const again = await page("/api/decide", { id: ls.id, decision: "deny" });
			assert.deepEqual([again.status, again.body.code], [404, "missing"], "decided once: the card is gone from brij");
		} finally {
			req.destroy();
			await k.close();
		}
	});
});

// A katy:rpc stand-in for katy-rpc 1.26.34: it sends three cards once a page is open (`hello` with `approvals: true`),
// with the one-off note a restarted rpc sends, answers each hello with the `approvals` it was told (and never sends the
// empty list itself, as a katy before that fix didn't), records what brij tells it in $STUB_LOG, and answers
// `approval-decide`: the second card is refused `changed`, as katy does for a card changed after it made it, so the
// page's side runs under any pinned katy.
const STUB_RPC = String.raw`
const fs = require("fs");
const rl = require("readline").createInterface({ input: process.stdin });
const out = (o) => process.stdout.write(JSON.stringify(o) + "\n");
const log = (text) => fs.appendFileSync(process.env.STUB_LOG, text + "\n");
const card = { id: "11111111-1111-4111-8111-111111111111", at: new Date().toISOString(), expiresAt: new Date(Date.now() + 300000).toISOString(), tool: "Bash", command: "git push origin main", summary: "run ` + "`git push origin main`" + String.raw`", label: "Bash", hint: "", grade: "high", askRule: null, asker: "KATY", askerShort: "KATY", askerKind: "katy", cwd: "/w", feat: null, dive: null, state: "pending" };
const changed = { ...card, id: "33333333-3333-4333-8333-333333333333", command: "ls", summary: "run ` + "`ls`" + String.raw`" };
const left = { ...card, id: "44444444-4444-4444-8444-444444444444", command: "pwd", summary: "run ` + "`pwd`" + String.raw`" };
let pending = [card, changed, left];
let sent = false;
out({ event: "ready", protocol: "katy-rpc", version: "1.26.34", hero: { id: "h", name: "h", title: null }, katy: { state: "disconnected" }, presence: { presence: "here", since: null, by: null }, commands: [] });
rl.on("line", (line) => {
	const m = JSON.parse(line);
	if (m.method === "hello") {
		log("hello " + JSON.stringify(m.params));
		out({ id: m.id, ok: true, result: typeof m.params.approvals === "boolean" ? { approvals: m.params.approvals } : {} });
		if (m.params.approvals && !sent) { sent = true; out({ event: "approvals", approvals: pending, note: "brij restarted: a waiting prompt went back to the terminal; answer it there, or re-ask.", stale: [] }); }
		return;
	}
	if (m.method === "approval-decide") {
		log("decide " + JSON.stringify(m.params));
		if (m.params.approval === changed.id) {
			out({ id: m.id, ok: false, error: "Approval " + changed.id + " doesn't show the call it was made for (changed after katy made it): nothing was signed; answer it in the terminal.", code: "changed", status: 409 });
			return;
		}
		out({ id: m.id, ok: true, result: { approval: { state: m.params.outcome } } });
		pending = pending.filter((c) => c.id !== m.params.approval);
		out({ event: "approvals", approvals: pending });
		return;
	}
	out({ id: m.id, ok: true, result: {} });
});
`;

test("approval cards, whatever katy brij runs with: a page opening says so, a card and katy's restart note reach it, /api/decide asks katy and refuses wrong keys, forged headers and unknown cards, a card refused as changed leaves the page, the last page closing says so after a grace and drops the cards", async () => {
	const cardId = "11111111-1111-4111-8111-111111111111";
	await withServer(async (s, _t, dir) => {
		const log = join(dir, "stub.log");
		const logged = () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : []);
		// brij's first hello (on katy's ready) may say no page is open yet: a close is a false after the page's true.
		const closed = () => { const l = logged(); const at = l.indexOf('hello {"version":"1.26.34","approvals":true}'); return at >= 0 && l.slice(at + 1).includes('hello {"version":"1.26.34","approvals":false}'); };
		const page = await pageOf(s);
		const { request } = await import("node:http");
		let stream = "";
		const req = request({ host: "127.0.0.1", port: s.port, path: "/api/events", headers: { host: `localhost:${s.port}`, "x-brij-token": s.token } }, (res) => res.on("data", (d) => (stream += d)));
		req.on("error", () => undefined);
		req.end();
		try {
			await until(async () => stream, (t) => t.includes(`"id":"${cardId}"`), 8000, "the card on the page's stream");
			assert.ok(logged().some((l) => l === 'hello {"version":"1.26.34","approvals":true}'), "brij said a page is open");
			const shown = JSON.parse(stream.match(/event: approvals\ndata: (.*)\n/)![1]!).approvals[0];
			const first = JSON.parse(stream.match(/event: approvals\ndata: (.*)\n/)![1]!);
			assert.deepEqual([shown.summary, shown.grade], ["run `git push origin main`", "high"]);
			assert.equal(first.note, "brij restarted: a waiting prompt went back to the terminal; answer it there, or re-ask.", "katy's restart note reaches the page");
			const good = { id: cardId, decision: "approve" };
			const status = async (body: unknown, headers: Record<string, string>) => (await call(s.port, "POST", "/api/decide", { ...auth(s), ...headers }, body)).status;
			const headers = { origin: `http://localhost:${s.port}`, "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors" };
			const html = (await call(s.port, "GET", "/", auth(s))).body;
			const key = JSON.parse(html.match(/var APPROVER = ("[^"]*");/)![1]!) as string;
			// Everything short of the page's own fetch with its key is refused, and katy hears nothing.
			assert.equal((await status(good, {})), 403, "the token alone");
			assert.equal((await status({ ...good, key }, {})), 403, "the key without the page's headers");
			assert.equal((await status({ ...good, key: "wrong" }, headers)), 403, "a wrong key");
			assert.equal((await status(good, headers)), 403, "no key");
			assert.equal((await status({ ...good, key }, { ...headers, origin: "http://evil.example" })), 403, "a bad Origin");
			assert.equal((await status({ ...good, key }, { ...headers, "sec-fetch-site": "cross-site" })), 403, "a cross-site fetch");
			assert.equal((await status({ ...good, key }, { ...headers, "sec-fetch-mode": "navigate" })), 403, "a navigation");
			assert.equal((await page("/api/decide", { id: cardId, decision: "maybe" })).status, 400);
			assert.equal((await page("/api/decide", { id: "22222222-2222-4222-8222-222222222222", decision: "approve" })).status, 404, "a card katy never sent");
			assert.ok(!logged().some((l) => l.startsWith("decide")), "katy was asked nothing");
			const done = await page("/api/decide", good);
			assert.deepEqual([done.status, done.body.state], [200, "allow"]);
			assert.ok(logged().some((l) => l.startsWith("decide") && l.includes('"outcome":"allow"') && l.includes(`"approval":"${cardId}"`) && l.includes('"via":"brij"')), "katy was asked to sign the pilot's allow");
			assert.equal((await page("/api/decide", good)).status, 404, "decided: the card is gone from brij");
			// A card katy refuses as changed (it signs nothing) goes from the page too: the terminal asks.
			const changedId = "33333333-3333-4333-8333-333333333333";
			const refused = await page("/api/decide", { id: changedId, decision: "approve" });
			assert.deepEqual([refused.status, refused.body.code], [409, "changed"]);
			assert.equal((await page("/api/decide", { id: changedId, decision: "approve" })).status, 404, "refused as changed: the card is gone from brij");
			assert.equal(logged().filter((l) => l.startsWith("decide") && l.includes(changedId)).length, 1, "katy was asked once");
			// A reload (the page's stream closes, and another opens within the grace) doesn't say the page closed.
			req.destroy();
			await new Promise((ok) => setTimeout(ok, 300));
			const again = request({ host: "127.0.0.1", port: s.port, path: "/api/events", headers: { host: `localhost:${s.port}`, "x-brij-token": s.token } }, () => undefined);
			again.on("error", () => undefined);
			again.end();
			await new Promise((ok) => setTimeout(ok, 1500));
			assert.ok(!closed(), "a reload keeps the cards waiting");
			again.destroy();
		} finally {
			req.destroy();
		}
		await until(async () => closed(), (c) => c, 8000, "brij says no page shows cards once the last one closes, so katy ends the cards waiting on it");
		// katy answers `approvals: false`: the card still on brij's list has ended, so brij drops it and won't show or decide it.
		const leftId = "44444444-4444-4444-8444-444444444444";
		await new Promise((ok) => setTimeout(ok, 500));
		assert.equal((await page("/api/decide", { id: leftId, decision: "deny" })).status, 404, "the ended card is gone from brij");
		assert.ok(!logged().some((l) => l.startsWith("decide") && l.includes(leftId)), "katy was asked nothing for it");
	}, { katy: { command: process.execPath, args: ["-e", STUB_RPC, "--"] } }, (dir) => {
		process.env.STUB_LOG = join(dir, "stub.log");
	});
});

test("a secret in the pilot's words: katy's refusal reaches the page with its places, and their answer goes back to her", async () => {
	await withServer(async (s, _t, dir) => {
		await ready(s);
		const page = await pageOf(s);
		const log = () => readFileSync(join(dir, ".nosedive", "local", "katy", "log.jsonl"), "utf8");
		const text = "The password: field is empty";
		const asked = await page("/api/message", { text, secrets: "ask", idem: "s1" });
		assert.deepEqual([asked.status, asked.body.code], [422, "secret"]);
		assert.deepEqual(asked.body.details.matches, [{ kind: "password or key", level: "maybe", start: 14, end: 19 }]);
		const sent = await page("/api/message", { text, secrets: "ask", confirm: asked.body.details.confirm, idem: "s1" });
		assert.equal(sent.status, 200);
		assert.ok(log().includes(text), "kept word for word");
		const token = `ghp_${"T".repeat(36)}`;
		const sure = await page("/api/message", { text: `use ${token}`, secrets: "ask" });
		assert.deepEqual([sure.status, sure.body.details.confirm], [422, undefined], "a certain one has no way through");
		assert.ok(!JSON.stringify(sure.body).includes(token));
		assert.equal((await page("/api/message", { text: `use ${token}`, secrets: "remove" })).status, 200);
		// A new effort sends the words twice, in the message and its instruction: removed from both.
		const words = `billing, my password is ${"hunter"}22`;
		assert.equal((await page("/api/new-effort", { words, secrets: "ask" })).body.code, "secret");
		assert.equal((await page("/api/new-effort", { words, secrets: "remove" })).status, 200);
		const title = await page("/api/rename", { thread: sent.body.thread, title: `rotate ${token}`, secrets: "ask" });
		assert.equal(title.body.code, "secret");
		// A caller that doesn't ask gets katy's own scrub, as before.
		assert.equal((await post(s, "/api/message", { text: `curl ${token}` })).status, 200);
		assert.ok(log().includes("curl <redacted>") && !log().includes(token) && !log().includes("hunter22"));
	});
});
