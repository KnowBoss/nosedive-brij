import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { type BridgeChat, bridgeToKaty, bridgeUuid, mergeChats, migratedFile, parseChat } from "./migrate.ts";
import { serve } from "./server.ts";
import { call, katyClient, katyRpcAtLeast, makeHero, opts, until } from "./test-hero.ts";
import { uiFile } from "./ui.ts";

// brij-chat-moves-to-katy: the team bridge's chat moved into katy's conversation once; brij keeps only its UI state,
// and the conversation crosses machines through katy's state code.

const sh = (dir: string, ...args: string[]) => {
	const r = spawnSync("git", ["-C", dir, "-c", "user.email=t@t", "-c", "user.name=t", ...args], { encoding: "utf8" });
	assert.equal(r.status, 0, r.stderr);
	return r.stdout.trim();
};
const U = bridgeUuid;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

/** A bridge chat with what the bridge kept: answered, picked, retracted, unheard, a note, closed, deleted and checking threads. */
function bridgeChat(): BridgeChat {
	return {
		lastAck: "2026-12-08T10:10:00.000Z",
		threads: {
			m1: { state: "resolved", updatedAt: "2026-12-08T10:09:00.000Z", resolvedAt: "2026-12-08T10:09:00.000Z", closedBy: "session" },
			m2: { state: "open", updatedAt: "2026-12-08T11:00:00.000Z", checking: "2026-12-08T11:00:00.000Z" },
			gone: { state: "deleted", updatedAt: "2026-12-08T09:00:00.000Z" },
			n1: { state: "open", updatedAt: "2026-12-08T12:00:00.000Z" },
		},
		messages: [
			{ id: "m1", thread: "m1", text: "start my day", at: "2026-12-08T10:00:00.000Z", from: "pilot", state: "answered", images: ["mabc12345.png"], replies: [
				{ at: "2026-12-08T10:00:05.000Z", text: "Morning: three feats." },
				{ at: "2026-12-08T10:01:00.000Z", text: "Land it?", options: { id: "o1", items: [{ key: "land", label: "Land", hint: "as shown" }, { key: "later", label: "Not yet" }], recommended: "land", state: "chosen", chosen: "land", decidedAt: "2026-12-08T10:02:00.000Z" } },
			] },
			{ id: "m1b", thread: "m1", text: "Land", at: "2026-12-08T10:02:00.000Z", from: "pilot", state: "heard", choice: { reply: "o1", key: "land" }, replies: [] },
			{ id: "m1c", thread: "m1", text: "oops", at: "2026-12-08T10:03:00.000Z", from: "pilot", state: "retracted", retractedAt: "2026-12-08T10:03:10.000Z", replies: [] },
			{ id: "m2", thread: "m2", text: "never heard <b> & co", at: "2026-12-08T10:30:00.000Z", from: "pilot", state: "sent", replies: [] },
			{ id: "n1", thread: "n1", text: "**Approval asked: git push**", at: "2026-12-08T12:00:00.000Z", from: "session", state: "heard", replies: [] },
			{ id: "x1", thread: "gone", text: "deleted thread's", at: "2026-12-08T08:00:00.000Z", from: "pilot", state: "heard", replies: [] },
		],
	};
}

test("bridgeToKaty: the bridge's chat as katy events, its ids made uuids the same on every machine, heard where the bridge's session heard", () => {
	const { events, heard, images } = bridgeToKaty(bridgeChat(), "test-pilot");
	assert.equal(U("m1"), U("m1"));
	assert.match(U("m1"), /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
	const by = (id: string) => events.find((e) => e.id === id)!;
	assert.deepEqual(by(U("m1")), { kind: "message", id: U("m1"), at: "2026-12-08T10:00:00.000Z", from: "pilot", text: "start my day", user: "test-pilot", images: ["mabc12345.png"] });
	assert.equal(by(U("m1:r0")).replyTo, U("m1"), "a reply under the pilot's message names it, so brij keeps it nested there");
	assert.equal(by(U("m1:r0")).thread, U("m1"));
	assert.deepEqual(by(U("o1")), { kind: "question", id: U("o1"), at: "2026-12-08T10:01:00.000Z", text: "Land it?", options: [{ id: U("o1:land"), label: "Land", hint: "as shown" }, { id: U("o1:later"), label: "Not yet" }], session: "bridge", thread: U("m1"), replyTo: U("m1"), recommended: U("o1:land") });
	assert.deepEqual(by(U("m1b")), { kind: "answer", id: U("m1b"), at: "2026-12-08T10:02:00.000Z", question: U("o1"), option: U("o1:land"), user: "test-pilot" }, "the pick is katy's answer");
	assert.ok(events.some((e) => e.kind === "withdraw" && e.id === U("m1c")), "a retracted message is withdrawn");
	assert.equal(by(U("n1")).from, "katy", "the session's note is katy's");
	assert.ok(!events.some((e) => e.id === U("x1")), "a deleted thread's messages stay gone");
	assert.deepEqual(by(U("gone:deleted")), { kind: "thread", id: U("gone:deleted"), at: "2026-12-08T09:00:00.000Z", thread: U("gone"), action: "deleted", by: "pilot", user: "test-pilot", count: 0 });
	assert.deepEqual([by(U("m1:closed")).action, by(U("m1:closed")).by], ["closed", "katy"]);
	assert.equal(by(U("m2:close-request:2026-12-08T11:00:00.000Z")).action, "close-request");
	assert.deepEqual(heard.sort(), [U("m1"), U("m1b"), U("m1:closed"), U("gone:deleted")].sort(), "the unheard message and the pending close request wait for katy");
	assert.deepEqual(images, ["mabc12345.png"]);
	assert.deepEqual(events.map((e) => e.at), [...events.map((e) => e.at)].sort(), "in time order");
});

test("mergeChats: by message, the further-along copy; a thread's latest state; a deleted thread drops its messages; not a chat is none", () => {
	const a = bridgeChat();
	const b: BridgeChat = { lastAck: null, threads: { m2: { state: "open", updatedAt: "2026-12-08T11:30:00.000Z" }, m3: { state: "open", updatedAt: "2026-12-08T13:00:00.000Z" } }, messages: [
		{ ...a.messages[3]!, state: "answered", replies: [{ at: "2026-12-08T11:20:00.000Z", text: "on it" }] },
		{ id: "m3", text: "from the ref", at: "2026-12-08T13:00:00.000Z", from: "pilot", state: "heard", replies: [] },
	] };
	const m = mergeChats([a, null, b])!;
	assert.equal(m.messages.find((x) => x.id === "m2")!.state, "answered");
	assert.ok(m.messages.some((x) => x.id === "m3"));
	assert.equal(m.threads.m2!.checking, undefined, "the newer state wins");
	assert.ok(!m.messages.some((x) => x.id === "x1"));
	assert.equal(mergeChats([null, parseChat("not json")]), null);
	assert.equal(parseChat("{\"no\":1}"), null);
});

/** A hero (two clones of it, a and b) with a bare remote, the pilot named for katy (`KATY_STATE_PILOT`). */
function machines() {
	const remote = mkdtempSync(join(tmpdir(), "brij-remote-"));
	sh(remote, "init", "-q", "--bare", "-b", "main");
	const a = makeHero();
	sh(a, "add", "-A");
	sh(a, "commit", "-qm", "seed");
	sh(a, "remote", "add", "origin", remote);
	sh(a, "push", "-q", "origin", "main");
	const b = mkdtempSync(join(tmpdir(), "brij-hero-b-"));
	assert.equal(spawnSync("git", ["clone", "-q", remote, b]).status, 0);
	mkdirSync(join(b, ".nosedive", "local"), { recursive: true });
	// Each machine has a git identity (a CI runner has none): katy's state commits are made as it.
	for (const dir of [a, b]) {
		sh(dir, "config", "user.email", "pilot@example.com");
		sh(dir, "config", "user.name", "Pilot");
	}
	return { remote, a, b, done: () => [remote, a, b].forEach((d) => rmSync(d, { recursive: true, force: true })) };
}
const stateRef = "refs/nosedive/pilot/test-pilot/state";

async function withPilot<T>(fn: () => Promise<T>): Promise<T> {
	process.env.KATY_STATE_PILOT = "test-pilot";
	try {
		return await fn();
	} finally {
		delete process.env.KATY_STATE_PILOT;
	}
}

test("brij's first start moves the bridge chat into katy once: the local file and the ref's two, merged; images copied; katy's save drops the old paths", async () => {
	const { remote, a, done } = machines();
	try {
		await withPilot(async () => {
			const local = join(a, ".nosedive", "local");
			writeFileSync(join(local, "bridge-chat.json"), JSON.stringify(bridgeChat()));
			mkdirSync(join(local, "bridge-images"));
			writeFileSync(join(local, "bridge-images", "mabc12345.png"), PNG);
			// The ref: the newer bridge-chat.json (one more message) and the older chat/messages.json, and a context to keep.
			const ref = bridgeChat();
			ref.messages.push({ id: "m9", text: "from another machine", at: "2026-12-08T13:00:00.000Z", from: "pilot", state: "heard", replies: [] });
			const blob = (t: string) => spawnSync("git", ["-C", a, "hash-object", "-w", "--stdin"], { input: t, encoding: "utf8" }).stdout.trim();
			const chatDir = spawnSync("git", ["-C", a, "mktree"], { input: `100644 blob ${blob(JSON.stringify({ messages: [{ id: "m0", text: "oldest", at: "2026-12-07T00:00:00.000Z", from: "pilot", state: "heard", replies: [] }], threads: {} }))}\tmessages.json\n`, encoding: "utf8" }).stdout.trim();
			const tree = spawnSync("git", ["-C", a, "mktree"], { input: `100644 blob ${blob(JSON.stringify(ref))}\tbridge-chat.json\n040000 tree ${chatDir}\tchat\n100644 blob ${blob("ctx\n")}\tCONTEXT.md\n`, encoding: "utf8" }).stdout.trim();
			sh(a, "push", "-q", "origin", `${spawnSync("git", ["-C", a, "commit-tree", tree], { input: "bridge\n", encoding: "utf8" }).stdout.trim()}:${stateRef}`);
			const t = opts(a, { syncMs: 100 });
			const s = await serve(t.opts);
			try {
				const get = async () => JSON.parse((await call(s.port, "GET", "/api/state", { "x-brij-token": s.token })).body);
				const st = await until(get, (v) => v.messages.some((m: any) => m.id === U("m9")), 8000, "the migrated chat");
				const ids = st.messages.map((m: any) => m.id);
				for (const id of ["m0", "m1", "m2", "m9", "n1"]) assert.ok(ids.includes(U(id)), `${id} migrated`);
				// katy-rpc 1.20.0 keeps a question's replyTo on import: its options stay under m1; an older katy drops it, so they stand at thread level.
				const nested = st.messages.find((m: any) => m.id === U("m1")).replies.map((r: any) => r.id);
				const own = st.messages.filter((m: any) => m.thread === U("m1") && m.from === "session").map((m: any) => m.id);
				if (katyRpcAtLeast(1, 20)) assert.deepEqual([nested, own], [[U("m1:r0"), U("o1")], []], "its reply and its options");
				else assert.deepEqual([nested, own], [[U("m1:r0")], [U("o1")]], "its reply; its options name m1, which this katy's import drops");
				assert.equal(st.threads[U("m1")].state, "resolved");
				assert.equal(st.messages.find((m: any) => m.id === U("m2")).state, "queued", "never heard by the bridge's session: waiting for katy");
				assert.ok(existsSync(join(local, "katy", "images", "mabc12345.png")), "its image copied into katy's");
				const migrated = JSON.parse(readFileSync(migratedFile(a), "utf8"));
				assert.equal(migrated.bridge, "done");
				assert.deepEqual(migrated.from, [".nosedive/local/bridge-chat.json", `${stateRef}:bridge-chat.json`, `${stateRef}:chat/messages.json`]);
				// katy's save (after brij's write) drops the bridge's paths from the ref, keeping the rest.
				await until(() => sh(remote, "ls-tree", "-r", "--name-only", stateRef).split("\n").sort().join(","), (v) => v === "CONTEXT.md,katy/log.jsonl", 8000, "the ref without the bridge's chat");
				// The next katy gets only what the bridge's session never heard.
				const session = katyClient(a);
				try {
					await session.call("connect", { session: "s1", harness: "test", mode: "hook" });
					const { inbound } = await session.call("wait", { session: "s1", timeout: 5 });
					assert.deepEqual(inbound.map((i: any) => i.text ?? `${i.kind} ${i.action}`), ["never heard <b> & co", "request close"]);
				} finally {
					await session.close();
				}
			} finally {
				s.stop("test over");
				await s.done;
			}
			// Once: a second start migrates nothing (migrated.json); without it, katy's import adds nothing twice.
			const lines = () => readFileSync(join(local, "katy", "log.jsonl"), "utf8").trim().split("\n").length;
			const before = lines();
			rmSync(migratedFile(a));
			const s2 = await serve(opts(a, { syncMs: false }).opts);
			try {
				await until(() => existsSync(migratedFile(a)), (v) => v, 8000, "the second migration's record");
				assert.equal(lines(), before, "nothing doubled");
			} finally {
				s2.stop("test over");
				await s2.done;
			}
		});
	} finally {
		done();
	}
});

test("with no bridge chat anywhere, brij records there was none to move, and doesn't look again", async () => {
	const hero = makeHero();
	try {
		const s = await serve(opts(hero).opts);
		try {
			await until(() => existsSync(migratedFile(hero)), (v) => v, 8000, "migrated.json");
			assert.equal(JSON.parse(readFileSync(migratedFile(hero), "utf8")).bridge, "none");
		} finally {
			s.stop("test over");
			await s.done;
		}
	} finally {
		rmSync(hero, { recursive: true, force: true });
	}
});

test("two machines: brij on the second shows the threads sent through brij on the first, saved and restored by katy", async () => {
	const { a, b, done } = machines();
	try {
		await withPilot(async () => {
			const sa = await serve(opts(a, { syncMs: 50 }).opts);
			let id = "";
			try {
				await until(async () => JSON.parse((await call(sa.port, "GET", "/api/state", { "x-brij-token": sa.token })).body), (v) => v.brij.conversation.ready, 8000, "katy on a");
				const sent = await call(sa.port, "POST", "/api/message", { "x-brij-token": sa.token }, { text: "sent on machine a" });
				id = JSON.parse(sent.body).id;
				await until(() => spawnSync("git", ["-C", a, "ls-remote", "origin", stateRef], { encoding: "utf8" }).stdout, (v) => v.includes(stateRef), 8000, "katy's save");
			} finally {
				sa.stop("test over");
				await sa.done;
			}
			const sb = await serve(opts(b, { syncMs: 50 }).opts);
			try {
				const st = await until(async () => JSON.parse((await call(sb.port, "GET", "/api/state", { "x-brij-token": sb.token })).body), (v) => v.messages.some((m: any) => m.id === id), 8000, "the thread on b");
				assert.equal(st.messages.find((m: any) => m.id === id).text, "sent on machine a");
			} finally {
				sb.stop("test over");
				await sb.done;
			}
		});
	} finally {
		done();
	}
});

test("brij keeps only its UI state, per device, in .nosedive/local/brij/ui.json: never in the state ref; brij has no state-ref code", async () => {
	const { remote, a, done } = machines();
	try {
		await withPilot(async () => {
			const s = await serve(opts(a, { syncMs: 50 }).opts);
			try {
				const h = { "x-brij-token": s.token };
				const put = async (body: unknown) => JSON.parse((await call(s.port, "POST", "/api/ui", h, body)).body);
				await put({ device: "laptop-1", layout: { panelWidth: 620, left: "/read/kb/x.md", foldAll: true, nope: 1 }, drafts: { main: "half a thought" }, seen: { t1: "2026-12-09T10:00:00.000Z" } });
				const got = JSON.parse((await call(s.port, "GET", "/api/ui?device=laptop-1", h)).body);
				assert.deepEqual([got.layout, got.drafts, got.seen], [{ panelWidth: 620, left: "/read/kb/x.md", foldAll: true }, { main: "half a thought" }, { t1: "2026-12-09T10:00:00.000Z" }]);
				await put({ device: "laptop-1", drafts: { main: "" } });
				assert.deepEqual(JSON.parse((await call(s.port, "GET", "/api/ui?device=laptop-1", h)).body).drafts, {}, "a sent draft goes");
				assert.deepEqual(JSON.parse((await call(s.port, "GET", "/api/ui?device=phone-22", h)).body).layout, {}, "per device");
				assert.equal((await call(s.port, "GET", "/api/ui?device=x", h)).status, 400);
				assert.ok(existsSync(uiFile(a)));
				assert.equal(dirname(uiFile(a)), join(a, ".nosedive", "local", "brij"));
				await call(s.port, "POST", "/api/message", h, { text: "hello" });
				await until(() => spawnSync("git", ["-C", a, "ls-remote", "origin", stateRef], { encoding: "utf8" }).stdout, (v) => v.includes(stateRef), 8000, "katy's save");
				assert.deepEqual(sh(remote, "ls-tree", "-r", "--name-only", stateRef).split("\n"), ["katy/log.jsonl"], "only katy's conversation reaches the ref");
			} finally {
				s.stop("test over");
				await s.done;
			}
		});
	} finally {
		done();
	}
	const lib = dirname(fileURLToPath(import.meta.url));
	for (const f of readdirSync(lib).filter((n) => n.endsWith(".ts") && !n.endsWith(".test.ts") && n !== "test-hero.ts")) {
		const code = readFileSync(join(lib, f), "utf8");
		assert.doesNotMatch(code, /commit-tree|update-ref|hash-object|mktree|"push", "-|refs\/nosedive/, `${f} has no state-ref code: katy's state code saves and restores`);
	}
});
