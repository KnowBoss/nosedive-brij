import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { katyPage, page, untilWhen } from "./page.ts";
import { call, katyClient, katyRpcAtLeast, until, withServer } from "./test-hero.ts";
import { firstLine, openForName, shortLine, THREAD_NAME, threadFullNameOf, threadNameOf, threadNames } from "./thread-name.ts";
import { NO_THREAD_YET, PR_WATCH_NEW_THREAD, threadChoices, threadLabel, watchesView, watchLabel, watchThreadName, watchThreadParam, type WatchRow } from "./watches.ts";

// /katy's PR watches (nosedive-katy#247): katy keeps and polls them (katy:watch-pr, katy-rpc 1.27.0); brij lists them and
// lets the pilot add or drop one. No test reaches GitHub or Azure DevOps: katy's gh and az are off (KATY_PR_WATCH_RUN).
process.env.KATY_PR_WATCH_RUN = "off";

const A = "01a2861c-0000-7000-8000-00000000000a";
const T = "01a2861c-0000-7000-8000-0000000000b1";
const row = (over: Partial<WatchRow> = {}): WatchRow => ({
	id: A, pr: "https://github.com/acme/widgets/pull/42", host: "github", number: 42, thread: "discussion_r1001", threadUrl: "https://github.com/acme/widgets/pull/42#discussion_r1001",
	katyThread: T, katyThreadTitle: "Review on widgets#42", asked: "octocat", lastCheckedAt: "2026-12-17T10:00:00Z", expiresAt: "2026-12-19T10:00:00Z", replies: 1, lastError: null, ...over,
});

test("watchesView keeps the well-formed watches; labels for a PR and its comment thread", () => {
	const raw = { watches: [
		{ id: A, pr: "https://github.com/acme/widgets/pull/42", host: "github", number: 42, thread: "discussion_r1001", threadUrl: "https://github.com/acme/widgets/pull/42#discussion_r1001", katyThread: T, katyThreadTitle: "Review", asked: "octocat", lastCheckedAt: "2026-12-17T10:00:00Z", expiresAt: "2026-12-19T10:00:00Z", replies: 2, lastError: "gh isn't logged in" },
		{ id: "nope", pr: "https://github.com/acme/widgets/pull/1", katyThread: T },
		{ id: A, pr: "javascript:alert(1)", katyThread: T },
		{ id: A, pr: "https://github.com/acme/widgets/pull/1", katyThread: "x" },
	] };
	const rows = watchesView(raw);
	assert.equal(rows.length, 1);
	assert.deepEqual([rows[0]!.replies, rows[0]!.lastError, rows[0]!.asked], [2, "gh isn't logged in", "octocat"]);
	assert.deepEqual(watchesView({}), []);
	assert.equal(watchLabel("https://github.com/acme/widgets/pull/42"), "acme/widgets#42");
	assert.equal(watchLabel("https://dev.azure.com/acme/web/_git/widgets/pullrequest/7"), "web/widgets!7");
	assert.deepEqual([threadLabel("discussion_r1001"), threadLabel("issuecomment-77"), threadLabel("31"), threadLabel(null)], ["review r1001", "comment 77", "thread 31", "whole PR"]);
	assert.deepEqual(threadChoices({ [T]: { state: "open", title: "Older", updatedAt: "2026-01-01" }, [A]: { state: "open", updatedAt: "2026-02-01" }, "00000000-0000-4000-8000-000000000c4a": { state: "open", title: "Chat (unsorted)" }, "01a2861c-0000-7000-8000-0000000000c1": { state: "resolved", title: "Closed" } }), [
		{ id: A, title: `Thread ${A.slice(0, 8)}` },
		{ id: T, title: "Older" },
	]);
	// Every open thread is offered, however many: an older one can still take the replies.
	const many = Object.fromEntries(Array.from({ length: 250 }, (_, i) => [`01a2861c-0000-7000-8000-${String(i).padStart(12, "0")}`, { state: "open", title: `T${i}`, updatedAt: `2026-01-01T00:00:${String(i % 60).padStart(2, "0")}Z` }]));
	assert.equal(threadChoices(many).length, 250);
	const now = Date.parse("2026-12-17T10:00:00Z");
	assert.deepEqual([untilWhen("2026-12-19T10:00:00Z", now), untilWhen("2026-12-17T13:00:00Z", now), untilWhen("2026-12-17T10:20:00Z", now), untilWhen("2026-12-17T09:00:00Z", now)], ["in 2 d", "in 3 h", "in 20 min", "now"]);
});

test("/katy's PR watches: left out with no katy that has them; a list with Drop, an add form picking an open thread, a note when there is none", () => {
	const pool: Parameters<typeof katyPage>[0] = { agents: [], why: null };
	const now = Date.parse("2026-12-17T10:30:00Z");
	assert.doesNotMatch(katyPage(pool, now, "n"), /katy-watches/, "no watches (an older katy): no section");
	assert.match(katyPage(pool, now, "n"), /<section data-testid="katy-empty-watches" data-sum="none"><p class="mute">Katy&#39;s PR watches show here once a katy that has them \(katy-rpc 1.27.0\) serves brij.<\/p><\/section>/, "its pane says why");
	const html = katyPage(pool, now, "n", null, true, null, { rows: [row({ lastError: "gh isn't logged in: run gh auth login", katyThreadTitle: "<b>Review</b>" })], why: null }, [{ id: T, title: "Review on widgets#42" }]);
	assert.match(html, /<h2><button type="button" class="disc" id="h-watches" aria-expanded="true" aria-controls="b-watches" data-testid="katy-disc-watches"><svg[^>]*>.*?<\/svg>PR watches<\/button><\/h2>/, "the pane's heading");
	assert.match(html, /<section data-testid="katy-watches" data-sum="1 PR thread, 1 reply" data-hot="1 failing">/, "its summary: how many, their replies, and one failing in --warn");
	assert.match(html, /<a class="name" href="https:\/\/github.com\/acme\/widgets\/pull\/42#discussion_r1001" target="_blank" rel="noopener noreferrer"[^>]*>acme\/widgets#42<\/a><span class="tag">review r1001<\/span><button type="button" class="fire" data-testid="katy-watch-drop" data-drop="01a2861c-0000-7000-8000-00000000000a"/);
	assert.match(html, /<dt>thread<\/dt><dd><a href="\/" data-thread="01a2861c-0000-7000-8000-0000000000b1" data-testid="katy-watch-thread-link" title="Open in the chat \(thread 01a2861c-0000-7000-8000-0000000000b1\)">&lt;b&gt;Review&lt;\/b&gt;<\/a><\/dd><dt>asked<\/dt><dd>octocat<\/dd><dt>checked<\/dt><dd>30 min ago · 1 reply<\/dd><dt>expires<\/dt><dd>in 48 h<\/dd><dt>error<\/dt><dd class="err">gh isn&#39;t logged in: run gh auth login<\/dd>/);
	assert.match(html, /<select id="watchthread"[^>]*><option value="" selected>Replies go to…<\/option><option value="01a2861c-0000-7000-8000-0000000000b1">Review on widgets#42<\/option><\/select><button type="submit">Watch<\/button>/);
	assert.doesNotMatch(html, /katy-watch-newthread/, "a katy before katy-rpc 1.28.0: no New thread");
	const empty = katyPage(pool, now, "n", null, true, null, { rows: [], why: null }, []);
	assert.match(empty, /Katy watches no PR threads\./);
	assert.match(empty, /data-testid="katy-watch-nothread">No open katy thread/);
	assert.match(empty, /<button type="submit" disabled data-off>Watch<\/button>/);
	assert.match(katyPage(pool, now, "n", null, true, null, { rows: null, why: "katy didn't answer katy:watch-pr in 5 s" }, []), /Katy's PR watches: katy didn&#39;t answer katy:watch-pr in 5 s\./);
	// The frame adds and drops through brij's page, which carries the approver key.
	assert.match(html, /host\.brijWatchPr\(url, thread === "new" \? "" : thread\)\.then\(watched\(true\)/);
	assert.match(html, /host\.brijUnwatchPr\(id\)\.then\(function \(r\) \{ watched\(false\)/);
	// Only an add that went through clears the form; a Drop removes its row and leaves a draft as it is.
	assert.match(html, /if \(adding\) \{ if \(wurl\) wurl\.value = ""; if \(wthread\) wthread\.selectedIndex = 0; location\.reload\(\); return; \}/);
	assert.match(html, /may or may not have reached Katy: check the list before trying again/);
	const p = page("n", "k");
	assert.ok(p.includes('window.brijWatchPr = function (url, thread) {\n\tvar body = { url: String(url || "") };\n\tif (thread) body.katyThread = String(thread);\n\treturn prWatch("/api/pr-watch", body,') && p.includes("body.key = APPROVER;"));
});

test("/katy's PR watches with a katy at katy-rpc 1.28.0: New thread first in the picker, sending no thread; the form works with no open thread", () => {
	const pool: Parameters<typeof katyPage>[0] = { agents: [], why: null };
	const now = Date.parse("2026-12-17T10:30:00Z");
	const html = katyPage(pool, now, "n", null, true, null, { rows: [], why: null }, [{ id: T, title: "Review on widgets#42" }], {}, true);
	assert.match(html, /<select id="watchthread"[^>]*><option value="new" selected data-testid="katy-watch-newthread">New thread<\/option><option value="01a2861c-0000-7000-8000-0000000000b1">Review on widgets#42<\/option><\/select><button type="submit">Watch<\/button>/);
	assert.doesNotMatch(html, /Replies go to…<\/option>/);
	assert.doesNotMatch(html, /katy-watch-nothread/, "an open thread: no note");
	// No open thread: still New thread, the form on, the note saying where the replies go.
	const none = katyPage(pool, now, "n", null, true, null, { rows: [], why: null }, [], {}, true);
	assert.match(none, /<input id="watchurl"[^>]*aria-describedby="watchsay"><select id="watchthread"[^>]*data-testid="katy-watch-thread"><option value="new" selected[^>]*>New thread<\/option><\/select><button type="submit">Watch<\/button>/);
	assert.match(none, /data-testid="katy-watch-nothread">No open katy thread: the replies go to a new one\.<\/span>/);
	assert.doesNotMatch(none, /start one in the chat first/);
	// Before 1.28.0, no open thread is still a form that is off.
	const old = katyPage(pool, now, "n", null, true, null, { rows: [], why: null }, [], {}, false);
	assert.match(old, /<option value="" selected>Replies go to…<\/option><\/select><button type="submit" disabled data-off>Watch<\/button>/);
	assert.match(old, /No open katy thread to send replies to: start one in the chat first\./);
	// The frame sends New thread as no thread; the default (index 0) never holds off the reload.
	assert.ok(html.includes('host.brijWatchPr(url, thread === "new" ? "" : thread)'));
	assert.ok(html.includes("wthread.selectedIndex > 0"));
	// A watch with no katy thread yet says where its first reply goes, with no link.
	const rowed = katyPage(pool, now, "n", null, true, null, { rows: [row({ katyThread: null, katyThreadTitle: null })], why: null }, [], {}, true);
	assert.ok(rowed.includes(`<dt>thread</dt><dd class="mute" data-testid="katy-watch-thread-none">none yet: ${NO_THREAD_YET.replace(/'/g, "&#39;")}</dd>`));
	assert.doesNotMatch(rowed, /katy-watch-thread-link/);
	// brij's page: the toast names the thread katy's answer has, or says where the first reply goes; New thread opens it.
	const p = page("n", "k");
	assert.ok(p.includes(`if (!b.katyThread) return lead + ": its replies go to " + ${JSON.stringify(NO_THREAD_YET)} + ".";`));
	assert.ok(p.includes('return b.followerName ? home + ", with a pointer in “" + b.followerName + "”." : home + ".";'), "a picked thread that only follows the watch is named as such");
	// The toast as it reads, run on its own: none yet, the home, and a picked thread that follows.
	const said = new Function(`${p.match(/return prWatch\("\/api\/pr-watch", body, (function \(b\) \{[\s\S]*?\n\t\})\)/)![1]!.replace(/^function \(b\)/, "return function (b)")}`)() as (b: Record<string, unknown>) => string;
	assert.equal(said({ existing: false, katyThread: null }), `Katy watches that PR thread: its replies go to ${NO_THREAD_YET}.`);
	assert.equal(said({ existing: true, katyThread: T, katyThreadName: "Review" }), "Katy already watches that PR thread: its replies go to “Review”.");
	assert.equal(said({ existing: true, katyThread: T, katyThreadName: "Review", followerName: "Mine" }), "Katy already watches that PR thread: its replies go to “Review”, with a pointer in “Mine”.");
	assert.ok(p.includes("if (r.ok && !thread && r.body && r.body.katyThread) window.brijOpenThread(r.body.katyThread);"));
});

test("watchesView keeps a watch with no katy thread yet (katy-rpc 1.28.0); watchThreadParam gates New thread on it", () => {
	const rows = watchesView({ watches: [
		{ id: A, pr: "https://github.com/acme/widgets/pull/42", katyThread: null, katyThreadTitle: "ignored" },
		{ id: A, pr: "https://github.com/acme/widgets/pull/43" },
		{ id: A, pr: "https://github.com/acme/widgets/pull/44", katyThread: "" },
	] });
	assert.equal(rows.length, 1, "null only as katy sends it: a missing or empty one is malformed");
	assert.deepEqual([rows[0]!.katyThread, rows[0]!.katyThreadTitle], [null, null]);
	const open = (id: string) => id === T;
	assert.deepEqual(watchThreadParam(undefined, true, open), {}, "New thread: no thread sent");
	assert.deepEqual(watchThreadParam("", true, open), {});
	assert.deepEqual(watchThreadParam(null, true, open), {});
	assert.equal(watchThreadParam(undefined, false, open), null, "an older katy: a thread is still required");
	assert.equal(watchThreadParam("", false, open), null);
	assert.deepEqual(watchThreadParam(T.toUpperCase(), true, open), { katyThread: T });
	assert.deepEqual(watchThreadParam(T, false, open), { katyThread: T });
	assert.equal(watchThreadParam("01a2861c-0000-7000-8000-0000000000ff", true, open), null, "a thread that isn't open: refused, never New thread");
	assert.equal(watchThreadParam("new", true, open), null, "nor a malformed one");
	assert.equal(watchThreadParam(42, true, open), null);
	assert.deepEqual(PR_WATCH_NEW_THREAD, [1, 28, 0]);
});

test("/katy's PR watches name a watch's katy thread as the chat does, linked to open it there; the id only in its tooltip (brij#157)", () => {
	const U = "01a2861c-0000-7000-8000-0000000000b2";
	// One titled thread, one untitled that katy's question started, one brij has no message of.
	const chat = {
		messages: [
			{ thread: T, title: "Old title", text: "hello" },
			{ thread: U, text: "**Which** way for the release?\nA or B" },
			{ thread: U, text: "A reply" },
		],
		threads: { [T]: { title: "Renamed review" }, [U]: {}, [A]: {} },
	};
	const names = threadNames(chat);
	assert.deepEqual(names, { [T]: "Renamed review", [U]: "Which way for the release?" });
	assert.equal(watchThreadName({ katyThread: U, katyThreadTitle: null }, names), "Which way for the release?", "untitled: its first line, not its id");
	assert.equal(watchThreadName({ katyThread: A, katyThreadTitle: "Katy's title" }, names), "Katy's title", "brij has no message of it: katy's title");
	assert.equal(watchThreadName({ katyThread: A, katyThreadTitle: null }, names), "Thread 01a2861c", "nothing known: its short id");
	assert.deepEqual(threadChoices({ [U]: { state: "open" } }, names), [{ id: U, title: "Which way for the release?" }], "the add form's picker names it the same way");
	const pool: Parameters<typeof katyPage>[0] = { agents: [], why: null };
	const html = katyPage(pool, Date.parse("2026-12-17T10:30:00Z"), "n", null, true, null, { rows: [row({ katyThread: U, katyThreadTitle: null })], why: null }, [], names);
	assert.ok(html.includes(`<a href="/" data-thread="${U}" data-testid="katy-watch-thread-link" title="Open in the chat (thread ${U})">Which way for the release?</a>`));
	assert.ok(!html.includes(`>Thread ${U.slice(0, 8)}<`), "no bare id as its name");
	// In brij's frame, its click opens the thread in the chat (brijOpenThread), as /brij's Decides do.
	assert.ok(html.includes('ev.target.closest("a[data-thread]")') && html.includes('opener(a.getAttribute("data-thread"));'));
});

test("the chat's name for a thread is the server's: one source (THREAD_NAME), run on both sides", () => {
	const client = new Function(`${THREAD_NAME}; return { firstLine, threadNameOf };`)() as { firstLine: typeof firstLine; threadNameOf: typeof threadNameOf };
	const cases: [Parameters<typeof threadNameOf>[0], Parameters<typeof threadNameOf>[1]][] = [
		[{ title: "Set" }, { title: "Old", text: "x" }],
		[{}, { title: "Katy's", text: "x" }],
		[{}, { text: "- **Bold** start\nnext" }],
		[undefined, { text: "" }],
		[undefined, undefined],
	];
	for (const [info, first] of cases) assert.equal(client.threadNameOf(info, first), threadNameOf(info, first));
	assert.deepEqual(cases.map(([i, f]) => threadNameOf(i, f)), ["Set", "Katy's", "Bold start", "(an image)", ""]);
	assert.equal(client.firstLine("# Head\nbody"), firstLine("# Head\nbody"));
	assert.ok(page("n").includes(THREAD_NAME), "the page carries it");
});

test("an untitled thread's name is its first line's first 6 words, a word more while it reads as another open thread's; a set title is never cut", () => {
	const long = "Can you look at why the nightly build fails on the arm runners again";
	assert.equal(shortLine(long), "Can you look at why the…", "cut at a word, with an ellipsis");
	assert.equal(shortLine("Ship the release notes today"), "Ship the release notes today", "6 words or fewer: whole, no ellipsis");
	assert.equal(shortLine("  spaced   out\twords  "), "spaced out words");
	assert.equal(shortLine("Close the thread when it is done. Then tell me"), "Close the thread when it is…");
	assert.equal(shortLine("Ship the docs, the new page, and the badge too"), "Ship the docs, the new page…", "the cut word's comma gives way to the ellipsis");
	// Another open thread that starts the same: a word more each, until they part.
	assert.equal(shortLine(long, ["Can you look at why the docs site is slow"]), "Can you look at why the nightly…");
	assert.equal(shortLine("Can you look at why the docs site is slow", [long]), "Can you look at why the docs…");
	// A long shared start is one pass, not a cut per word: 20000 shared words name apart at once.
	const shared = Array.from({ length: 20000 }, (_, i) => `w${i}`).join(" ");
	const started = Date.now();
	assert.equal(shortLine(`${shared} alpha beta`, [`${shared} gamma delta`]), `${shared} alpha…`);
	assert.ok(Date.now() - started < 1000, "linear in the shared words");
	// The same first line: all of it, no ellipsis (nothing more to add).
	assert.equal(shortLine(long, [long]), long);
	// A set title that its few words read as: a word more too.
	assert.equal(shortLine("Fix the login bug on mobile today please", ["Fix the login bug on mobile Safari"]), "Fix the login bug on mobile today…");
	// One that is just those words already reads apart: it has no ellipsis.
	assert.equal(shortLine("Fix the login bug on mobile today please", ["Fix the login bug on mobile"]), "Fix the login bug on mobile…");
	assert.equal(threadNameOf({ title: long }, { text: "x" }, [long]), long, "a rename's title: never cut");
	assert.equal(threadNameOf({}, { title: long, text: "x" }), long, "katy's title on its first message: never cut");
	assert.equal(threadNameOf({}, { text: long }), "Can you look at why the…");
	assert.equal(threadFullNameOf({}, { text: long }), long, "the whole name, as others and a Rename read it");
	// threadNames: among the open threads only; a closed thread's first line doesn't lengthen an open one's name.
	const P = "01a2861c-0000-7000-8000-0000000000c1", Q = "01a2861c-0000-7000-8000-0000000000c2", R = "01a2861c-0000-7000-8000-0000000000c3";
	const names = threadNames({
		messages: [{ thread: P, text: long }, { thread: Q, text: "Can you look at why the docs site is slow" }, { thread: R, text: "Can you look at why the tests flake" }],
		threads: { [P]: { state: "open" }, [Q]: { state: "open" }, [R]: { state: "resolved" } },
	});
	assert.deepEqual(names, { [P]: "Can you look at why the nightly…", [Q]: "Can you look at why the docs…", [R]: "Can you look at why the tests…" });
	assert.deepEqual([openForName("open"), openForName(undefined), openForName("resolved"), openForName("deleted")], [true, true, false, false], "one rule for open, the page's and the server's");
	// The page runs the same source.
	const client = new Function(`${THREAD_NAME}; return { shortLine, threadNameOf };`)() as { shortLine: typeof shortLine; threadNameOf: typeof threadNameOf };
	assert.equal(client.shortLine(long, ["Can you look at why the docs site is slow"]), shortLine(long, ["Can you look at why the docs site is slow"]));
	assert.equal(client.threadNameOf({}, { text: long }, []), "Can you look at why the…");
});

type Served = { port: number; token: string };
const auth = (s: Served) => ({ "x-brij-token": s.token });
const post = async (s: Served, path: string, body: unknown, headers: Record<string, string> = {}) => {
	const r = await call(s.port, "POST", path, { ...auth(s), ...headers }, body);
	return { status: r.status, body: JSON.parse(r.body || "{}") };
};
async function pageOf(s: Served) {
	const html = (await call(s.port, "GET", "/", auth(s))).body;
	const key = JSON.parse(html.match(/var APPROVER = ("[^"]*");/)![1]!) as string;
	const headers = { origin: `http://localhost:${s.port}`, "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors" };
	return (path: string, body: Record<string, unknown>) => post(s, path, { ...body, key }, headers);
}
const ready = (s: Served) => until(async () => JSON.parse((await call(s.port, "GET", "/api/state", auth(s))).body), (v) => v.brij.conversation.ready, 8000, "katy:rpc's ready");

test("PR watches over brij: page-only; a katy before katy-rpc 1.27.0 is said so and /katy shows none", { skip: katyRpcAtLeast(1, 27, 0) && "this katy has PR watches" }, async () => {
	await withServer(async (s) => {
		await ready(s);
		const page = await pageOf(s);
		assert.equal((await post(s, "/api/pr-watch", { url: "https://github.com/acme/widgets/pull/42", katyThread: T })).status, 403, "the token alone can't");
		const old = await page("/api/pr-watch", { url: "https://github.com/acme/widgets/pull/42", katyThread: T });
		assert.deepEqual([old.status, old.body.code], [409, "katy-version"]);
		assert.doesNotMatch((await call(s.port, "GET", "/katy", auth(s))).body, /katy-watches/);
	});
});

test("PR watches over brij: page-only; /katy lists katy's watches and open threads; add is checked, then katy's refusal comes back; Drop drops", { skip: !katyRpcAtLeast(1, 27, 0) && "needs katy-rpc 1.27.0 (nosedive-katy#247)" }, async () => {
	await withServer(async (s, _t, dir) => {
		await ready(s);
		const page = await pageOf(s);
		// An open thread of katy's for the replies, and a watch katy already keeps (as katy:watch-pr leaves one).
		const k = katyClient(dir);
		await k.call("connect", { session: "s1", harness: "test", mode: "hook" });
		const said = await k.call("say", { session: "s1", text: "Asked the reviewer.", title: "Review on widgets#42" });
		const thread = String(said.thread ?? said.id);
		const store = join(dir, ".nosedive", "local", "katy", "pr-watches.json");
		mkdirSync(join(dir, ".nosedive", "local", "katy"), { recursive: true });
		const now = Date.now();
		writeFileSync(store, JSON.stringify({ watches: [{ id: A, pr: "https://github.com/acme/widgets/pull/42", ref: { host: "github", hostname: "github.com", owner: "acme", repo: "widgets", number: 42 }, thread: { kind: "review", id: "1001" }, katyThread: thread, asked: "octocat", opener: "someone", createdAt: new Date(now).toISOString(), expiresAt: new Date(now + 3 * 86_400_000).toISOString(), lastCheckedAt: null, nextCheckAt: new Date(now + 300_000).toISOString(), quiet: 0, lastSeen: "1001", replies: 0 }] }));
		const shown = await until(async () => (await call(s.port, "GET", "/katy", auth(s))).body, (html) => html.includes(`<option value="${thread}">Review on widgets#42</option>`), 5000, "the thread in the picker");
		assert.match(shown, /data-testid="katy-watch" data-watch="01a2861c-0000-7000-8000-00000000000a"/);
		assert.match(shown, /acme\/widgets#42/);
		assert.ok(shown.includes(`<a href="/" data-thread="${thread}" data-testid="katy-watch-thread-link" title="Open in the chat (thread ${thread})">Review on widgets#42</a>`), "its katy thread by name, linked");
		assert.equal((await post(s, "/api/pr-watch", { url: "https://github.com/acme/widgets/pull/43", katyThread: thread })).status, 403, "the token alone can't add");
		assert.equal((await post(s, "/api/pr-unwatch", { watch: A })).status, 403, "nor drop");
		assert.equal((await page("/api/pr-watch", { url: "not a url", katyThread: thread })).status, 400);
		assert.equal((await page("/api/pr-watch", { url: "https://github.com/acme/widgets/pull/43", katyThread: "01a2861c-0000-7000-8000-0000000000ff" })).status, 400, "an open thread only");
		// katy reads the PR to add it: gh is off here, so katy says it couldn't, and brij passes that on.
		const off = await page("/api/pr-watch", { url: "https://github.com/acme/widgets/pull/43", katyThread: thread });
		assert.deepEqual([off.status, off.body.code], [502, "unreachable"]);
		assert.match(off.body.error, /couldn't read/);
		const dropped = await page("/api/pr-unwatch", { watch: A });
		assert.deepEqual([dropped.status, dropped.body.dropped.id], [200, A]);
		assert.deepEqual(JSON.parse(readFileSync(store, "utf8")).watches, []);
		assert.match((await call(s.port, "GET", "/katy", auth(s))).body, /Katy watches no PR threads\./);
		await k.close();
	});
});

test("PR watches over brij with katy-rpc 1.28.0: New thread on /katy; an add with no thread reaches katy, its answer names the thread; a thread named must still be open", { skip: !katyRpcAtLeast(1, 28, 0) && "needs katy-rpc 1.28.0 (nosedive-katy#271)" }, async () => {
	await withServer(async (s, _t, dir) => {
		await ready(s);
		const page = await pageOf(s);
		const k = katyClient(dir);
		await k.call("connect", { session: "s1", harness: "test", mode: "hook" });
		const said = await k.call("say", { session: "s1", text: "Asked the reviewer.", title: "Review on widgets#42" });
		const thread = String(said.thread ?? said.id);
		// Two watches katy keeps: one whose replies go to that thread, one added with none, which has no thread yet.
		const store = join(dir, ".nosedive", "local", "katy", "pr-watches.json");
		mkdirSync(join(dir, ".nosedive", "local", "katy"), { recursive: true });
		const now = Date.now();
		const stored = (id: string, number: number, katyThread: string | null, reviewThread: { kind: string; id: string } | null) => ({ id, pr: `https://github.com/acme/widgets/pull/${number}`, ref: { host: "github", hostname: "github.com", owner: "acme", repo: "widgets", number }, thread: reviewThread, mode: "reply", katyThread, followers: [], asked: null, opener: null, createdAt: new Date(now).toISOString(), expiresAt: new Date(now + 3 * 86_400_000).toISOString(), lastCheckedAt: null, nextCheckAt: new Date(now + 300_000).toISOString(), quiet: 0, lastSeen: "1001", replies: 0 });
		const B = "01a2861c-0000-7000-8000-00000000000b";
		writeFileSync(store, JSON.stringify({ watches: [stored(A, 42, thread, { kind: "review", id: "1001" }), stored(B, 50, null, null)] }));
		const shown = await until(async () => (await call(s.port, "GET", "/katy", auth(s))).body, (html) => html.includes(`<option value="${thread}">Review on widgets#42</option>`), 5000, "the thread in the picker");
		assert.match(shown, /<option value="new" selected data-testid="katy-watch-newthread">New thread<\/option><option value="/, "New thread first");
		assert.match(shown, /data-watch="01a2861c-0000-7000-8000-00000000000b"[\s\S]*?data-testid="katy-watch-thread-none">none yet/, "the watch with no thread yet is listed");
		// With no thread, katy answers the watch there is on that PR thread: the reply names its thread, by the chat's name.
		const again = await page("/api/pr-watch", { url: "https://github.com/acme/widgets/pull/42#discussion_r1001" });
		assert.deepEqual([again.status, again.body.existing, again.body.katyThread, again.body.katyThreadName, again.body.followerName], [200, true, thread, "Review on widgets#42", null]);
		// Another open thread picked for that watch follows it: the answer names the home and the follower.
		const other = String(((await k.call("say", { session: "s1", text: "A second look.", title: "Second look" })) as Record<string, unknown>).thread);
		await until(async () => (await call(s.port, "GET", "/katy", auth(s))).body, (html) => html.includes(`<option value="${other}">`), 5000, "the second thread in the picker");
		const follows = await page("/api/pr-watch", { url: "https://github.com/acme/widgets/pull/42#discussion_r1001", katyThread: other });
		assert.deepEqual([follows.status, follows.body.katyThread, follows.body.katyThreadName, follows.body.followerName], [200, thread, "Review on widgets#42", "Second look"]);
		// A new watch with no thread reaches katy (gh is off here, so katy says it couldn't read the PR).
		const fresh = await page("/api/pr-watch", { url: "https://github.com/acme/widgets/pull/43", katyThread: "" });
		assert.deepEqual([fresh.status, fresh.body.code], [502, "unreachable"]);
		// A thread named that isn't open, or isn't an id, is refused before katy: never taken as New thread.
		assert.equal((await page("/api/pr-watch", { url: "https://github.com/acme/widgets/pull/43", katyThread: "01a2861c-0000-7000-8000-0000000000ff" })).status, 400);
		assert.equal((await page("/api/pr-watch", { url: "https://github.com/acme/widgets/pull/43", katyThread: "new" })).status, 400);
		await k.close();
	});
});
