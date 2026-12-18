import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { call, tempDir, until, withServer } from "./test-hero.ts";
import { toKaty } from "./chat.ts";
import { heroKey, isHero } from "./hero-mode.ts";
import { chatView, EFFORT_LAST_PR, effortsView, heroPrStateOf, lastPrOf, PR_STATE_MS, prStateFresh, prStateKey } from "./view.ts";
import { closeIterationAsk } from "./server.ts";

// Threads by effort (katy-rpc 1.3.0): katy tags each thread with an effort (null: main)
// and counts New threads per effort; brij shows them, offers the efforts (katy:efforts) and sends the selected one.

type Served = { port: number; token: string };
const auth = (s: Served) => ({ "x-brij-token": s.token });
const state = async (s: Served) => JSON.parse((await call(s.port, "GET", "/api/state", auth(s))).body);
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

/** Two effort roots committed in the hero, the main checkout on brij-ui's branch. */
function efforts(dir: string) {
	const git = (...a: string[]) => spawnSync("git", ["-C", dir, "-c", "user.email=t@example.com", "-c", "user.name=t", ...a], { encoding: "utf8" });
	mkdirSync(join(dir, "efforts"), { recursive: true });
	const root = (id: string, name: string, stage: string) =>
		writeFileSync(join(dir, "efforts", `${id}.md`), `---\nkind: katy:effort\nid: ${id}\nname: ${name}\ngist: ${name}\nmeta:\n  branch: effort/${name}\n  pilot: test-pilot\n  stage: ${stage}\n---\n\n# ${name}\n`);
	root("01a25c51-0000-7000-8000-0000000000e1", "brij-ui", "implement");
	root("01a25c51-0000-7000-8000-0000000000e2", "katy-core", "design");
	const config = join(dir, ".nosedive", "config.yaml");
	writeFileSync(config, readFileSync(config, "utf8") + "  - efforts/01a25c51-0000-7000-8000-0000000000e1.md\n  - efforts/01a25c51-0000-7000-8000-0000000000e2.md\n");
	// katy:efforts needs to know the pilot (katy's state-pilot), as every effort is someone's.
	const local = join(dir, ".nosedive", "local", "config.yaml");
	writeFileSync(local, readFileSync(local, "utf8") + "katy:\n  state-pilot: test-pilot\n");
	git("add", "-A");
	git("commit", "-q", "-m", "efforts");
	git("branch", "effort/katy-core");
	git("checkout", "-q", "-b", "effort/brij-ui");
}

test("the hero by either name: brij keys it hero, reads katy's main as hero, and sends katy hero from katy-rpc 1.26.22 on, main before", () => {
	assert.deepEqual([isHero("hero"), isHero("main"), isHero("alpha"), isHero(null)], [true, true, false, false]);
	assert.deepEqual([heroKey("main"), heroKey("hero"), heroKey("alpha"), heroKey(null)], ["hero", "hero", "alpha", null]);
	for (const [version, named] of [[null, "main"], ["1.11.0", "main"], ["1.26.21", "main"], ["1.26.22", "hero"], ["1.27.0", "hero"], ["2.0.0", "hero"]] as const) {
		for (const name of ["hero", "main"]) assert.equal(toKaty(name, version), named, `${version} ${name}`);
		assert.equal(toKaty("alpha", version), "alpha", "an effort's name goes as it is");
	}
});

test("chatView carries each thread's effort (null: the hero) and katy's newByEffort, the hero's count under hero by either name; effortsView reads katy:efforts", () => {
	const view = chatView({
		threads: [
			{ id: "a", state: "open", checking: false, new: true, at: "t", updatedAt: "t", effort: "brij-ui" },
			{ id: "b", state: "open", checking: false, new: false, at: "t", updatedAt: "t" },
		],
		items: [],
		newByEffort: { "brij-ui": 1 },
	});
	assert.deepEqual([view.threads.a!.effort, view.threads.b!.effort, view.newByEffort], ["brij-ui", null, { "brij-ui": 1 }]);
	assert.deepEqual(effortsView({ mode: "effort", effort: "brij-ui", branch: "brij-ui", efforts: [{ name: "brij-ui", stage: "implement", branch: "effort/brij-ui", pilot: "test-pilot", heroPr: 12 }] }), {
		current: "brij-ui",
		mode: "effort",
		branch: "brij-ui",
		efforts: [{ name: "brij-ui", stage: "implement", branch: "effort/brij-ui", heroPr: 12, lead: "test-pilot" }],
	});
	// katy's lead and mine: mine: false marks an effort the pilot helps on (katy-rpc 1.26.65); only a boolean mine and a
	// non-empty lead are carried (`lead` from katy-rpc 1.26.81, else `pilot`, its older name), so a row with no mine, or a non-boolean one, marks nothing.
	const whose = effortsView({ efforts: [{ name: "a", pilot: "pilot-b", mine: false }, { name: "b", pilot: "pilot-a", mine: true }, { name: "c" }, { name: "d", pilot: "", mine: "false" }] }).efforts;
	assert.deepEqual(whose.map((e) => [e.name, e.lead, e.mine]), [["a", "pilot-b", false], ["b", "pilot-a", true], ["c", undefined, undefined], ["d", undefined, undefined]]);
	const led = effortsView({ efforts: [{ name: "a", lead: "sam", mine: false }, { name: "b", lead: "sam", pilot: "alex", mine: false }, { name: "c", lead: "", pilot: "alex" }] }).efforts;
	assert.deepEqual(led.map((e) => [e.name, e.lead]), [["a", "sam"], ["b", "sam"], ["c", "alex"]], "lead wins; an empty lead falls back to pilot");
	assert.deepEqual(effortsView({ mode: "effort", effort: "a", efforts: [{ name: "a", stage: null, branch: "effort/a", heroPr: 12, heroPrUrl: "https://github.com/example/team/pull/12" }, { name: "b", heroPr: 3, heroPrUrl: null }, { name: "c", heroPr: 4, heroPrUrl: "javascript:alert(1)" }] }).efforts, [
		{ name: "a", stage: null, branch: "effort/a", heroPr: 12, heroPrUrl: "https://github.com/example/team/pull/12" },
		{ name: "b", stage: null, branch: null, heroPr: 3 },
		{ name: "c", stage: null, branch: null, heroPr: 4 },
	], "katy's heroPrUrl (katy-rpc 1.26.52) when it is a PR URL");
	// katy-rpc 1.26.56's established: a boolean is carried, anything else (or none, from an older katy) is left out.
	const est = effortsView({ efforts: [{ name: "a", established: true }, { name: "b", established: false }, { name: "c" }, { name: "d", established: "false" }, { name: "e", established: 0 }, { name: "f", established: null }] }).efforts;
	assert.deepEqual(est.map((e) => [e.name, "established" in e, e.established]), [["a", true, true], ["b", true, false], ["c", false, undefined], ["d", false, undefined], ["e", false, undefined], ["f", false, undefined]]);	// The hero by either name: katy says hero from katy-rpc 1.26.22, main before; brij keys it hero.
	for (const mode of ["hero", "main"]) assert.deepEqual(effortsView({ mode, effort: null }), { current: null, mode: "hero", branch: null, efforts: [] }, mode);
	// katy-rpc 1.26.61's iteration of the current effort: carried only while an effort is current and well formed.
	assert.deepEqual(effortsView({ mode: "effort", effort: "a", iteration: { n: 2, branch: "effort/a.2" }, efforts: [] }).iteration, { n: 2, branch: "effort/a.2" });
	for (const bad of [{ mode: "hero", iteration: { n: 2, branch: "x.2" } }, { mode: "effort", iteration: null }, { mode: "effort", iteration: { n: 0, branch: "x.0" } }, { mode: "effort", iteration: { n: "2", branch: "x.2" } }, { mode: "effort", iteration: { n: 2, branch: "" } }]) {
		assert.equal("iteration" in effortsView({ ...bad, effort: "a", efforts: [] }), false, JSON.stringify(bad));
	}
	assert.deepEqual(chatView({ threads: [], items: [], newByEffort: { main: 2, "brij-ui": 1 } }).newByEffort, { hero: 2, "brij-ui": 1 }, "an older katy's main count");
	assert.deepEqual(chatView({ threads: [], items: [], newByEffort: { hero: 3 } }).newByEffort, { hero: 3 });
});

test("effortsView reads each row's lastPr only from a katy at katy-rpc 1.28.17 (brij#177), and heroPrStateOf the effort's open PR's state from katy:pr", () => {
	assert.deepEqual(EFFORT_LAST_PR, [1, 28, 17]);
	const url = "https://github.com/example/team/pull/11";
	const katy = { mode: "effort", effort: "a", efforts: [{ name: "a", heroPr: null, lastPr: { number: 11, url, state: "merged", iteration: 2 } }, { name: "b", heroPr: 5, lastPr: { number: 4, url: "javascript:alert(1)", state: "merged", iteration: 1 } }, { name: "c", heroPr: null, lastPr: { number: 9, url, state: "merged" } }, { name: "d", heroPr: null, lastPr: { number: 11, url, state: "open", iteration: 1 } }] };
	assert.deepEqual(effortsView(katy, true).efforts.map((e) => [e.name, e.lastPr ?? null]), [["a", { number: 11, url, iteration: 2 }], ["b", null], ["c", null], ["d", null]], "a merged PR's own URL and number only");
	assert.ok(effortsView(katy).efforts.every((e) => !("lastPr" in e)), "an older katy: none read");
	assert.deepEqual(lastPrOf({ url, state: "merged", iteration: 0 }), { number: 11, url, iteration: null }, "no number given: the URL's; a bad iteration: none");
	const view = effortsView({ mode: "effort", effort: "a", efforts: [{ name: "a", heroPr: 12 }] }, true);
	assert.deepEqual(heroPrStateOf({ effort: "a", pr: { status: "open", id: "12", draft: true } }, view), { effort: "a", number: 12, state: "draft" });
	assert.deepEqual(heroPrStateOf({ effort: "a", pr: { status: "open", id: "12", draft: false } }, view), { effort: "a", number: 12, state: "open" });
	for (const r of [{ effort: "b", pr: { status: "open", id: "12" } }, { effort: "a", pr: { status: "open", id: "13" } }, { effort: "a", pr: { status: "none" } }, { effort: "a" }, null]) assert.equal(heroPrStateOf(r, view), null, JSON.stringify(r));
	assert.equal(heroPrStateOf({ effort: "a", pr: { status: "open", id: "12" } }, { ...view, mode: "hero" }), null, "the hero: no effort's PR");
	// The read is reused for five minutes while the effort and its PR stay the same; another of either reads again.
	const read = { key: prStateKey(view), at: 1_000 };
	assert.deepEqual([read.key, PR_STATE_MS], ["a#12", 300_000]);
	assert.deepEqual([prStateFresh(read, view, 1_000 + PR_STATE_MS - 1), prStateFresh(read, view, 1_000 + PR_STATE_MS), prStateFresh(null, view, 1_000)], [true, false, false]);
	const nextPr = effortsView({ mode: "effort", effort: "a", efforts: [{ name: "a", heroPr: 13 }] }, true);
	const other = effortsView({ mode: "effort", effort: "b", efforts: [{ name: "a", heroPr: 12 }, { name: "b", heroPr: 12 }] }, true);
	assert.deepEqual([prStateFresh(read, nextPr, 1_001), prStateFresh(read, other, 1_001)], [false, false], "a new PR or another effort: read at once");
});

test("Close iteration's request (katy-rpc 1.27.1) shows as the pilot's message starting its thread: katy's title, else what follows the merge", () => {
	const at = "2026-12-10T10:00:00.000Z";
	const v = chatView({ threads: [], items: [
		{ kind: "request", id: "c1", at, thread: "c1", title: "Close ui-polish's iteration: the effort is done", data: { action: "close-iteration", next: "done", effort: "ui-polish" }, status: "queued" },
		{ kind: "request", id: "c2", at, thread: "c2", data: { action: "close-iteration", next: "iteration", effort: "ui-polish" }, status: "queued" },
	] });
	const by = (id: string) => v.messages.find((m) => m.id === id)!;
	assert.deepEqual([by("c1").request, by("c1").text], ["close-iteration", "Close ui-polish's iteration: the effort is done"]);
	assert.deepEqual([by("c2").request, by("c2").text], ["close-iteration", "Close ui-polish's iteration: start the next"]);
});

test("Close iteration closes only the iteration the page showed: another effort, or the next iteration of this one, is 409 moved", () => {
	const view = (n: number, current = "ui-polish") => ({ current, mode: "effort", branch: "ui-polish", iteration: { n, branch: `nosedive/effort/ui-polish.${n}` }, efforts: [] });
	const shown = { effort: "ui-polish", branch: "nosedive/effort/ui-polish.2", iteration: 2 };
	assert.deepEqual(closeIterationAsk(shown, view(2)), { effort: "ui-polish", iteration: { n: 2, branch: "nosedive/effort/ui-polish.2" } });
	const code = (b: Record<string, unknown>, v: Parameters<typeof closeIterationAsk>[1]) => { const r = closeIterationAsk(b, v); return "refused" in r ? [r.refused.status, r.refused.body.code] : "ok"; };
	assert.deepEqual(code(shown, view(3)), [409, "moved"], "the same effort, its iteration advanced since the page drew");
	assert.deepEqual(code({ ...shown, iteration: 3 }, view(2)), [409, "moved"]);
	assert.deepEqual(code(shown, view(2, "other")), [409, "moved"], "another effort");
	assert.deepEqual(code({ effort: "ui-polish" }, view(2)), [400, "invalid"], "no branch: an older page reloads");
	assert.deepEqual(code(shown, { current: null, mode: "hero", branch: "main", efforts: [] }), [409, "no-iteration"]);
	assert.deepEqual(code(shown, null), [409, "no-iteration"]);
});

test("brij offers katy's efforts, sends a new thread under the selected one (the hero: untagged), keeps a reply in its thread's", async () => {
	await withServer(
		async (s) => {
			const st = await until(() => state(s), (v) => Boolean(v.brij.conversation.ready && v.brij.efforts), 8000, "katy's efforts");
			const { efforts: rows, ...head } = st.brij.efforts;
			assert.deepEqual(head, { current: "brij-ui", mode: "effort", branch: "effort/brij-ui", trunk: "main" });
			assert.deepEqual(rows.map((e: any) => ({ name: e.name, stage: e.stage, branch: e.branch, heroPr: e.heroPr, retired: e.retired })), [
				{ name: "brij-ui", stage: "implement", branch: "effort/brij-ui", heroPr: null, retired: false },
				{ name: "katy-core", stage: "design", branch: "effort/katy-core", heroPr: null, retired: false },
			], "with brij's own read of git: neither is retired");
			for (const e of rows) assert.ok(e.quietDays === null || (typeof e.quietDays === "number" && e.quietDays >= 0), JSON.stringify(e));
			const core = await post(s, "/api/message", { text: "the playbook's next slice", effort: "katy-core", idem: "e1" });
			const plain = await post(s, "/api/message", { text: "a note for no effort", effort: "hero", idem: "e2" });
			const reply = await post(s, "/api/message", { text: "and in the same thread", thread: core.body.thread, effort: "brij-ui", idem: "e3" });
			const bad = await post(s, "/api/message", { text: "odd", effort: "Not An Effort", idem: "e4" });
			assert.equal(reply.body.thread, core.body.thread);
			const v = await until(() => state(s), (x) => Boolean(x.threads[bad.body.thread]), 5000, "the threads");
			assert.deepEqual([v.threads[core.body.thread].effort, v.threads[plain.body.thread].effort], ["katy-core", null], "the selected effort; the hero untagged; a reply doesn't move its thread");
			assert.equal(bad.status, 200);
			assert.notEqual(v.threads[bad.body.thread].effort, "Not An Effort", "a name brij can't send is left to katy");
		},
		{},
		efforts,
	);
});

// A switch's request settles in brij's projection of katy's own events (no new katy schema),
// so threads recorded before the upgrade settle too: katy's word in it marks it heard, its outcome answered.
test("chatView settles an effort switch's request: heard on katy's first word, answered with ready or failed and the branch", () => {
	const at = "2026-12-10T14:00:00.000Z";
	const thread = (id: string, effort: string) => ({ id, state: "open" as const, checking: false, new: false, at, updatedAt: at, effort });
	const items = [
		{ kind: "effort", id: "s1", at, thread: "s1", title: "Switching to reader-search", data: { to: "reader-search", from: "main", state: "preparing" }, status: "delivered" },
		{ kind: "message", id: "k1", at, from: "katy", thread: "s1", text: "Please stand by" },
		{ kind: "message", id: "k2", at, from: "katy", thread: "s1", text: "Ready: you're on reader-search" },
		{ kind: "effort", id: "o1", at, thread: "s1", data: { to: "reader-search", branch: "reader-search", state: "ready" }, status: "queued" },
		{ kind: "effort", id: "s2", at, thread: "s2", title: "Switching to billing-export", data: { to: "billing-export", state: "preparing" }, status: "queued" },
		{ kind: "message", id: "k3", at, from: "katy", thread: "s2", text: "Please stand by" },
		{ kind: "message", id: "k4", at, from: "katy", thread: "s2", text: "I couldn't prepare your environment" },
		{ kind: "effort", id: "o2", at, thread: "s2", data: { to: "billing-export", branch: "reader-search", state: "failed", error: "uncommitted changes", code: "dirty" }, status: "queued" },
		{ kind: "effort", id: "s3", at, thread: "s3", title: "Switching to audit-log", data: { to: "audit-log", state: "preparing" }, status: "delivered" },
		{ kind: "effort", id: "s4", at, thread: "s4", title: "Switching to main", data: { to: "main", state: "preparing" }, status: "delivered" },
		{ kind: "message", id: "k5", at, from: "katy", thread: "s4", text: "Please stand by" },
	];
	const view = chatView({ threads: [thread("s1", "reader-search"), thread("s2", "billing-export"), thread("s3", "audit-log"), thread("s4", "main")], items });
	const by = Object.fromEntries(view.messages.map((m) => [m.id, [m.state, m.switch, m.replies.length]]));
	// katy's words name no message (--thread alone): they stand at thread level, and still settle the request.
	assert.deepEqual(by.s1, ["answered", { to: "reader-search", state: "ready", branch: "reader-search" }, 0], "ready: answered");
	assert.deepEqual(by.s2, ["answered", { to: "billing-export", state: "failed", branch: "reader-search", error: "uncommitted changes", code: "dirty" }, 0], "failed: answered, with the branch the checkout is still on");
	assert.deepEqual(by.s3, ["sent", { to: "audit-log", state: "preparing" }, 0], "no word from katy yet: as katy has it");
	assert.deepEqual(by.s4, ["heard", { to: "hero", state: "preparing" }, 0], "katy's stand-by: heard, katy has started; an older katy's main is the hero");
	assert.deepEqual(view.messages.filter((m) => m.from === "session").map((m) => [m.id, m.thread]), [["k1", "s1"], ["k2", "s1"], ["k3", "s2"], ["k4", "s2"], ["k5", "s4"]], "katy's words, each a card in its thread");
	assert.ok(!view.messages.some((m) => m.id === "o1" || m.id === "o2"), "an outcome is no message of its own");
});

// The switchover (katy-rpc 1.11.0): Switch asks katy, which opens a "Switching to <effort>"
// thread, says stand by, prepares the git environment and says ready; brij follows its effort-switch and effort events.
test("Switch asks katy: a Switching thread with katy's stand-by, then ready, and brij's efforts follow; a dirty tree fails and stays", async () => {
	await withServer(
		async (s, _t, dir) => {
			await until(() => state(s), (v) => Boolean(v.brij.conversation.ready && v.brij.efforts), 8000, "katy's efforts");
			const fromPage = await pageOf(s);
			assert.equal((await fromPage("/api/effort-switch", { to: "Not An Effort" })).status, 400);
			const asked = await fromPage("/api/effort-switch", { to: "katy-core", idem: "s1" });
			assert.equal(asked.status, 200, JSON.stringify(asked.body));
			assert.equal(asked.body.to, "katy-core");
			const thread = asked.body.thread as string;
			// hitter: a request is katy's from the moment it is made: no retract, settled or not.
			const reqId = (await until(() => state(s), (v) => v.messages.some((m: { thread: string; from: string }) => m.thread === thread && m.from === "pilot"), 5000, "the request")).messages.find((m: { thread: string; from: string }) => m.thread === thread && m.from === "pilot").id;
			assert.deepEqual([(await post(s, "/api/retract", { id: reqId })).status], [409]);
			const ready = await until(() => state(s), (v) => v.brij.switching?.state === "ready" && v.brij.efforts?.current === "katy-core", 15000, "katy's switch");
			assert.deepEqual([ready.brij.switching.thread, ready.brij.switching.to, ready.brij.switching.branch, ready.brij.efforts.branch], [thread, "katy-core", "effort/katy-core", "effort/katy-core"]);
			assert.equal(spawnSync("git", ["-C", dir, "branch", "--show-current"], { encoding: "utf8" }).stdout.trim(), "effort/katy-core");
			assert.match(spawnSync("git", ["-C", dir, "config", "--get", "nosedive.hero"], { encoding: "utf8" }).stdout, /^01a2/);
			type M = { thread?: string; from: string; text: string; request?: string; replies: { text: string }[] };
			const katySaid = (v: { messages: M[] }) => v.messages.filter((m) => m.thread === thread).flatMap((m) => (m.from === "session" ? [m.text] : m.replies.map((r) => r.text)));
			const feed = await until(() => state(s), (v) => katySaid(v).length >= 2, 5000, "katy's messages");
			const said = katySaid(feed);
			const root = (feed.messages as M[]).find((m) => m.thread === thread && m.from === "pilot")!;
			assert.deepEqual([root.text, root.request], ["Switching to katy-core", "effort-switch"], "the pilot's request starts the thread");
			assert.match(said[0], /^Please stand by while your environment is prepared for the katy-core effort/);
			assert.match(said[1], /^Ready: you're on \*\*katy-core\*\*/);
			assert.match(said[1], /nosedive\.hero 01a2/);
			assert.deepEqual([feed.threads[thread].effort, feed.threads[thread].title], ["katy-core", "Switching to katy-core"]);
			// A dirty tree: katy says what failed; brij's efforts stay on katy-core.
			writeFileSync(join(dir, ".nosedive", "config.yaml"), readFileSync(join(dir, ".nosedive", "config.yaml"), "utf8") + "# edited\n");
			const again = await fromPage("/api/effort-switch", { to: "brij-ui", idem: "s2" });
			assert.equal(again.status, 200, JSON.stringify(again.body));
			const failed = await until(() => state(s), (v) => v.brij.switching?.thread === again.body.thread && v.brij.switching.state === "failed", 15000, "the failed switch");
			assert.equal(failed.brij.switching.code, "dirty");
			assert.match(failed.brij.switching.error, /uncommitted changes/);
			assert.equal(failed.brij.efforts.current, "katy-core");
			// Each request settles on katy's outcome (answered, never "not heard yet"), with where the checkout is.
			type R = { thread: string; from: string; state: string; switch?: { to: string; state: string; branch?: string; code?: string } };
			const settled = await until(() => state(s), (v) => (v.messages as R[]).some((m) => m.thread === again.body.thread && m.switch?.state === "failed"), 5000, "the failed request settled");
			const req = (t: string) => (settled.messages as R[]).find((m) => m.thread === t && m.from === "pilot")!;
			assert.deepEqual([req(thread).state, req(thread).switch], ["answered", { to: "katy-core", state: "ready", branch: "effort/katy-core" }]);
			assert.deepEqual([req(again.body.thread).state, req(again.body.thread).switch?.state, req(again.body.thread).switch?.branch, req(again.body.thread).switch?.code], ["answered", "failed", "effort/katy-core", "dirty"]);
			// hitter: brij's backend refuses to retract a request katy has started, whatever a stale page offers.
			const retract = await post(s, "/api/retract", { id: (settled.messages as (R & { id: string })[]).find((m) => m.thread === again.body.thread && m.from === "pilot")!.id });
			assert.deepEqual([retract.status, retract.body.code], [409, "started"]);
		},
		{},
		efforts,
	);
});

// brij frees the picker itself when katy can't say how a switch ended (#11): only the page may ask, an
// older katy (no effort-switch events) is refused at once, and a katy:rpc that stops mid-switch, or a switch with no
// word in time, ends as failed.

/**
 * A stand-in katy:rpc at katy-rpc `version`: it answers effort-switch with a thread and a preparing event, and then, per
 * `after`, says nothing more ("silent") or exits ("exit"), as a katy:rpc that crashed mid-switch would.
 */
function standIn(t: { after: (fn: () => void) => unknown }, version: string, after: "silent" | "exit" | "ready", opts: { log?: string; mode?: "effort" | "main" | "hero" | "none"; switching?: { to: string; thread: string }; switchingLater?: boolean; switchingFor?: number } = {}) {
	const dir = tempDir("brij-standin-", t);
	const file = join(dir, "katy-standin.mjs");
	writeFileSync(file, `
import { createInterface } from "node:readline";
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
const out = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
out({ event: "ready", protocol: "1", version: ${JSON.stringify(version)}, katy: null, hero: null });
let n = 0;
// katy's session takes its switch record (in the hero, katy:rpc's cwd) before it opens the switch's thread.
const record = ".nosedive/local/katy/switching.json";
const take = () => { mkdirSync(".nosedive/local/katy", { recursive: true }); writeFileSync(record, JSON.stringify({ pid: process.pid, ...${JSON.stringify(opts.switching ?? {})} })); };
const release = () => rmSync(record, { force: true });
// The switch katy's session starts later on (switchingLater): then a change in the conversation, as its thread opens.
let later = !${JSON.stringify(!!opts.switchingLater)};
if (!later) setTimeout(() => { later = true; take(); out({ event: "changed", katy: null }); }, 700);
// katy's own switch ends after switchingFor ms: the efforts say none again, and the conversation changes.
let ended = false;
const endAfter = ${JSON.stringify(opts.switchingFor ?? 0)};
createInterface({ input: process.stdin }).on("line", (line) => {
	const m = JSON.parse(line);
	const mode = ${JSON.stringify(opts.mode ?? "effort")};
	if (m.method === "efforts") return out({ id: m.id, ok: true, result: { mode, effort: mode === "effort" ? "brij-ui" : null, branch: mode === "effort" ? "effort/brij-ui" : mode === "main" || mode === "hero" ? "main" : "feat/x", efforts: [{ name: "brij-ui", stage: "implement" }, { name: "katy-core", stage: "design" }], switching: later && !ended ? ${JSON.stringify(opts.switching ?? null)} : null } });
	if (m.method === "effort-switch" && ${JSON.stringify(opts.log ?? "")}) appendFileSync(${JSON.stringify(opts.log ?? "")}, JSON.stringify(m.params) + "\\n");
	if (m.method === "thread") return out({ id: m.id, ok: true, result: { threads: [], items: [] } });
	if (m.method !== "effort-switch") return out({ id: m.id, ok: true, result: {} });
	const thread = "t-" + ++n;
	out({ id: m.id, ok: true, result: { thread, to: m.params.to, state: "preparing" } });
	out({ event: "effort-switch", thread, to: m.params.to, from: "brij-ui", state: "preparing" });
	if (${JSON.stringify(after)} === "ready") setTimeout(() => {
		out({ event: "effort-switch", thread, to: m.params.to, from: "brij-ui", state: "ready", branch: "effort/" + m.params.to });
		// Then katy's session runs a switch of its own, which ends a little later.
		setTimeout(() => { later = true; take(); out({ event: "changed", katy: null }); if (endAfter) setTimeout(() => { ended = true; release(); out({ event: "changed", katy: null }); }, endAfter); }, 300);
	}, 200);
	if (${JSON.stringify(after)} === "exit") setTimeout(() => process.exit(3), 150);
});
`);
	return { command: process.execPath, args: [file] };
}
const ready = (s: Served) => until(() => state(s), (v) => Boolean(v.brij.conversation.ready && v.brij.efforts), 8000, "katy's efforts");

test("/api/effort-switch is page-only: the token alone (a session's curl) can't switch the pilot's effort", async (t) => {
	await withServer(
		async (s) => {
			await ready(s);
			const curl = await post(s, "/api/effort-switch", { to: "katy-core", idem: "c1" });
			assert.equal(curl.status, 403, JSON.stringify(curl.body));
			assert.equal((await state(s)).brij.switching, null, "nothing was asked of katy");
		},
		{ katy: standIn(t, "1.11.0", "silent") },
	);
});

test("a katy without effort-switch events (katy-rpc 1.10.0, main before the switchover) fails the switch at once: never stuck Switching", async (t) => {
	await withServer(
		async (s) => {
			await ready(s);
			const r = await (await pageOf(s))("/api/effort-switch", { to: "katy-core", idem: "v1" });
			assert.deepEqual([r.status, r.body.code], [409, "katy-version"], JSON.stringify(r.body));
			assert.match(r.body.error, /katy-rpc 1\.10\.0 can't run the switchover .*1\.11\.0/);
			assert.equal((await state(s)).brij.switching, null);
		},
		{ katy: standIn(t, "1.10.0", "silent") },
	);
});

test("a switch katy never ends fails after switchTimeoutMs, and the picker is free again", async (t) => {
	await withServer(
		async (s) => {
			await ready(s);
			const ask = await pageOf(s);
			const r = await ask("/api/effort-switch", { to: "katy-core", idem: "w1" });
			assert.equal(r.status, 200, JSON.stringify(r.body));
			const failed = await until(() => state(s), (v) => v.brij.switching?.state === "failed", 5000, "the timeout");
			assert.deepEqual([failed.brij.switching.thread, failed.brij.switching.code], [r.body.thread, "timeout"]);
			const again = await ask("/api/effort-switch", { to: "katy-core", idem: "w2" });
			assert.equal(again.status, 200, "no 409 once it timed out");
		},
		{ katy: standIn(t, "1.11.0", "silent"), switchTimeoutMs: 400 },
	);
});

test("katy:rpc stopping mid-switch fails the switch: no Switching forever, no 409 until brij restarts", async (t) => {
	await withServer(
		async (s) => {
			await ready(s);
			const ask = await pageOf(s);
			const r = await ask("/api/effort-switch", { to: "katy-core", idem: "x1" });
			assert.equal(r.status, 200, JSON.stringify(r.body));
			const failed = await until(() => state(s), (v) => v.brij.switching?.state === "failed", 5000, "katy:rpc's exit");
			assert.deepEqual([failed.brij.switching.thread, failed.brij.switching.code], [r.body.thread, "katy-gone"]);
			await ready(s);
			await until(() => state(s), (v) => v.brij.conversation.ready, 8000, "katy:rpc back");
			const again = await ask("/api/effort-switch", { to: "katy-core", idem: "x2" });
			assert.notEqual(again.status, 409, JSON.stringify(again.body));
		},
		{ katy: standIn(t, "1.11.0", "exit") },
	);
});

test("Switch forwards the pilot, from (the effort, the hero, or nothing on a branch no effort records to) and via brij", async (t) => {
	// The hero as each katy names it: main before katy-rpc 1.26.22, hero from then on; brij shows it as hero either way.
	for (const [version, mode, from] of [["1.11.0", "effort", "brij-ui"], ["1.11.0", "main", "main"], ["1.26.22", "hero", "hero"], ["1.11.0", "none", undefined]] as const) {
		const log = join(tempDir("brij-log-", t), "switch.jsonl");
		const shown = mode === "main" ? "hero" : mode;
		await withServer(
			async (s) => {
				await until(() => state(s), (v) => v.brij.efforts?.mode === shown, 8000, "the efforts");
				const r = await (await pageOf(s))("/api/effort-switch", { to: "katy-core", idem: `f-${mode}` });
				assert.equal(r.status, 200, JSON.stringify(r.body));
				const sent = JSON.parse(readFileSync(log, "utf8").trim().split("\n")[0]!);
				assert.deepEqual([sent.to, sent.from, sent.pilot, sent.via, typeof sent.key], ["katy-core", from, (await state(s)).brij.pilot, "brij", "string"], `${version} ${mode}`);
			},
			{ katy: standIn(t, version, "silent", { log, mode }) },
		);
	}
});

test("Focus on the hero sends katy the name it knows: hero to katy-rpc 1.26.22 and later, main before; either answer reads as hero", async (t) => {
	for (const [version, named] of [["1.11.0", "main"], ["1.26.21", "main"], ["1.26.22", "hero"], ["1.27.0", "hero"]] as const) {
		for (const to of ["hero", "main"]) {
			const log = join(tempDir("brij-log-", t), "switch.jsonl");
			await withServer(
				async (s) => {
					await until(() => state(s), (v) => v.brij.efforts?.mode === "effort", 8000, "the efforts");
					const r = await (await pageOf(s))("/api/effort-switch", { to, idem: `h-${version}-${to}` });
					assert.equal(r.status, 200, JSON.stringify(r.body));
					assert.equal(r.body.to, "hero", "brij answers the page with hero, whichever name it sent");
					const sent = JSON.parse(readFileSync(log, "utf8").trim().split("\n")[0]!);
					assert.deepEqual([sent.to, sent.from], [named, "brij-ui"], `${version}, the page asked ${to}`);
					// katy's preparing event names it as katy does; brij reads it as hero.
					const st = await until(() => state(s), (v) => Boolean(v.brij.switching), 8000, "the switch");
					assert.equal(st.brij.switching.to, "hero");
				},
				{ katy: standIn(t, version, "silent", { log, mode: "effort" }) },
			);
		}
	}
});

test("with no katy:rpc, Switch answers 503 no-katy, saying what to run", async () => {
	await withServer(
		async (s) => {
			await until(() => state(s), (v) => v.brij.conversation && v.brij.conversation.ready === false && /katy/.test(String(v.brij.conversation.why ?? "")), 8000, "katy missing");
			const r = await (await pageOf(s))("/api/effort-switch", { to: "katy-core", idem: "n1" });
			assert.deepEqual([r.status, r.body.code], [503, "no-katy"], JSON.stringify(r.body));
			assert.match(r.body.error, /run nosedive katy:effort-switch katy-core --pilot \S+/);
		},
		{ katy: { command: "/nonexistent/katy-rpc", args: [] } },
	);
});

test("a switch katy had in flight when brij started shows as Switching, from katy:efforts", async (t) => {
	await withServer(
		async (s) => {
			const st = await until(() => state(s), (v) => Boolean(v.brij.efforts), 8000, "the efforts");
			assert.deepEqual([st.brij.switching?.state, st.brij.switching?.to, st.brij.switching?.thread], ["preparing", "katy-core", "tk"]);
		},
		{ katy: standIn(t, "1.11.0", "silent", { switching: { to: "katy-core", thread: "tk" } }) },
	);
});

test("a switch katy's session starts while brij runs shows as Switching once the conversation changes", async (t) => {
	await withServer(
		async (s) => {
			await until(() => state(s), (v) => Boolean(v.brij.efforts), 8000, "the efforts");
			const st = await until(() => state(s), (v) => v.brij.switching?.state === "preparing", 6000, "katy's own switch");
			assert.deepEqual([st.brij.switching.to, st.brij.switching.thread], ["katy-core", "tk2"]);
		},
		{ katy: standIn(t, "1.11.0", "silent", { switching: { to: "katy-core", thread: "tk2" }, switchingLater: true }) },
	);
});

test("after katy's own switch ends, brij's older ended switch isn't shown (or said) again", async (t) => {
	await withServer(
		async (s) => {
			await until(() => state(s), (v) => Boolean(v.brij.efforts), 8000, "the efforts");
			const r = await (await pageOf(s))("/api/effort-switch", { to: "katy-core", idem: "o1" });
			assert.equal(r.status, 200, JSON.stringify(r.body));
			await until(() => state(s), (v) => v.brij.switching?.thread === "tk3" && v.brij.switching.state === "preparing", 8000, "katy's own switch shown");
			const after = await until(() => state(s), (v) => v.brij.switching?.thread !== "tk3", 10000, "katy's own switch over");
			assert.equal(after.brij.switching, null, `brij's old ending is not shown again: ${JSON.stringify(after.brij.switching)}`);
		},
		{ katy: standIn(t, "1.11.0", "ready", { switching: { to: "brij-ui", thread: "tk3" }, switchingLater: true, switchingFor: 1500 }) },
	);
});
