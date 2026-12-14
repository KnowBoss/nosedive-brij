import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { configRoots, heroFacts, heroName, heroPage, type HomeView, homePage, linkFields, prRows, prUrl, VIEW_JS } from "./home.ts";
import { makeHero, ROOT } from "./test-hero.ts";

// goal brij-bridge-icon (nosedive-dev 01a260c3): /home, the pilot's view of what waits on them, and /hero, the team's view
// of the hero, both in brij's left frame.

const EFFORT_A = "01a25ba0-0000-7000-8000-00000000e0a1";
const EFFORT_B = "01a25ba0-0000-7000-8000-00000000e0b2";
const REPO = "01a25ba0-0000-7000-8000-00000000a001";
const CAPE = "01a25ba0-0000-7000-8000-00000000c001";
const PILOT = "01a25ba0-0000-7000-8000-00000000d001";
const QUALITY = "01a25ba0-0000-7000-8000-00000000f001";

/** A test hero with a root wearing one cape, two effort roots (one with a pilots list), a repo, a pilot, KATY.md and a quality report. */
function richHero(): string {
	const dir = makeHero();
	writeFileSync(join(dir, ".nosedive", "config.yaml"), `id: ${ROOT}\nroots:\n  - kb/${ROOT}.md\n  - efforts/alpha/${EFFORT_A}.md\n  - efforts/beta/${EFFORT_B}.md\n`);
	writeFileSync(join(dir, "kb", `${ROOT}.md`), `---\nkind: hero\nid: ${ROOT}\nname: team-test\ngist: "Everything the test team ships"\nlinks:\n  - .nosedive/repos/${CAPE}.md:\n      rel: .cape\n      ref: main\n      commit: 0123456789abcdef0123456789abcdef01234567\n---\n\n# Test hero\n`);
	mkdirSync(join(dir, "efforts", "alpha"), { recursive: true });
	mkdirSync(join(dir, "efforts", "beta"), { recursive: true });
	writeFileSync(join(dir, "efforts", "alpha", `${EFFORT_A}.md`), `---\nkind: katy:effort\nid: ${EFFORT_A}\nname: alpha\ngist: "Alpha's work"\nmeta:\n  pilots:\n    - ada-lovelace\n    - grace-hopper\n  branch: nosedive/effort/alpha\n  hero-pr: 42\n---\n\n# Alpha\n`);
	writeFileSync(join(dir, "efforts", "beta", `${EFFORT_B}.md`), `---\nkind: bridge:effort\nid: ${EFFORT_B}\nname: beta\nmeta:\n  pilot: grace-hopper\n  branch: nosedive/pilot/grace-hopper\n---\n\n# Beta\n`);
	mkdirSync(join(dir, ".nosedive", "repos"), { recursive: true });
	writeFileSync(join(dir, ".nosedive", "repos", `${REPO}.md`), `---\nkind: repo\nid: ${REPO}\nname: web-app\ngist: "The web app"\nmeta:\n  remotes:\n    origin: https://github.com/example/web-app.git\n---\n`);
	writeFileSync(join(dir, ".nosedive", "repos", `${CAPE}.md`), `---\nkind: repo\nid: ${CAPE}\nname: katy\ngist: "Katy, the orchestrator"\nmeta:\n  remotes:\n    origin: https://github.com/example/nosedive-katy.git\n---\n`);
	writeFileSync(join(dir, "kb", `${PILOT}.md`), `---\nkind: pilot\nid: ${PILOT}\nname: ada-lovelace\ngist: "Ada, who writes the engines"\n---\n`);
	writeFileSync(join(dir, "kb", `${QUALITY}.md`), `---\nkind: katy:assessment\nid: ${QUALITY}\nname: quality-2026-12-01\ngist: "Quality assessment 2026-11-17..2026-12-01 of web-app: 4 merged PRs"\nmeta:\n  assessed: "2026-12-01"\n---\n\n# Quality\n`);
	writeFileSync(join(dir, "KATY.md"), "# KATY\n\n## Always...\n\n- **Draft PRs**: open every PR as a draft. <script>alert(1)</script>\n");
	spawnSync("git", ["-C", dir, "remote", "add", "origin", "git@github.com:example/team-test.git"]);
	return dir;
}

test("configRoots and linkFields read a config's roots and a root's links, with each link's ref and commit", () => {
	assert.deepEqual(configRoots("id: x\nroots:\n  - kb/a.md\n  - efforts/b/c.md\nother: 1\n"), ["kb/a.md", "efforts/b/c.md"]);
	assert.deepEqual(configRoots("roots: [kb/a.md, 'b.md']\n"), ["kb/a.md", "b.md"]);
	assert.deepEqual(linkFields("links:\n  - .nosedive/repos/x.md:\n      rel: .cape\n      ref: main\n      commit: abc\n  - kb/y.md: { rel: parent.feat }\n"), [
		{ key: ".nosedive/repos/x.md", fields: { rel: ".cape", ref: "main", commit: "abc" } },
		{ key: "kb/y.md", fields: { rel: "parent.feat" } },
	]);
});

test("prUrl makes a hero PR's link from the hero's origin: GitHub (https, ssh) and Azure DevOps; null otherwise", () => {
	assert.equal(prUrl("git@github.com:example/team.git", 7), "https://github.com/example/team/pull/7");
	assert.equal(prUrl("https://github.com/example/team", 7), "https://github.com/example/team/pull/7");
	assert.equal(prUrl("https://org@dev.azure.com/org/Proj/_git/repo", 9), "https://dev.azure.com/org/Proj/_git/repo/pullrequest/9");
	assert.equal(prUrl("ssh://org@vs-ssh.visualstudio.com/v3/org/Proj/repo", 9), "https://dev.azure.com/org/Proj/_git/repo/pullrequest/9");
	assert.equal(prUrl("/some/local/path", 9), null);
	assert.equal(prUrl("git@github.com:example/team.git", null), null);
});

test("heroFacts reads the hero's files: root, efforts (pilots list or one pilot), repos apart from capes, pilots, KATY.md, the newest quality report", () => {
	const dir = richHero();
	try {
		assert.equal(heroName(dir), "team-test");
		const f = heroFacts(dir, { current: "alpha", efforts: [{ name: "gamma", stage: "build", branch: "nosedive/effort/gamma", heroPr: 5 }] });
		assert.deepEqual(f.root, { path: `kb/${ROOT}.md`, id: ROOT, name: "team-test", title: "Test hero", gist: "Everything the test team ships" });
		assert.deepEqual(f.efforts.map((e) => [e.name, e.current, e.pilots, e.branch, e.heroPr, e.pr]), [
			["alpha", true, ["ada-lovelace", "grace-hopper"], "nosedive/effort/alpha", 42, "https://github.com/example/team-test/pull/42"],
			["beta", false, ["grace-hopper"], "nosedive/pilot/grace-hopper", null, null],
			["gamma", false, [], "nosedive/effort/gamma", 5, "https://github.com/example/team-test/pull/5"],
		], "the focused effort first; an effort only katy knows (another branch) too");
		assert.deepEqual(f.repos.map((r) => [r.name, r.origin]), [["web-app", "https://github.com/example/web-app.git"]], "implementation repos: not the capes");
		assert.deepEqual(f.capes.map((c) => [c.name, c.ref, c.commit?.slice(0, 7)]), [["katy", "main", "0123456"]]);
		assert.deepEqual(f.pilots, [{ name: "ada-lovelace", gist: "Ada, who writes the engines", path: `kb/${PILOT}.md` }]);
		assert.ok(f.rules?.startsWith("# KATY"));
		assert.deepEqual(f.quality, { path: `kb/${QUALITY}.md`, name: "quality-2026-12-01", gist: "Quality assessment 2026-11-17..2026-12-01 of web-app: 4 merged PRs", assessed: "2026-12-01" });
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("heroFacts on a bare hero: no efforts, no capes, no KATY.md, no quality report (the hero hasn't opted in)", () => {
	const dir = makeHero();
	try {
		const f = heroFacts(dir);
		assert.equal(f.root?.name, "team");
		assert.deepEqual([f.efforts, f.capes, f.repos, f.pilots, f.rules, f.quality], [[], [], [], [], null, null]);
		const html = heroPage(f, "n0nce");
		assert.ok(html.includes("No effort roots") && html.includes("This hero has no KATY.md") && !html.includes('data-testid="hero-quality"'));
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("/hero's page: the root linking to the reader, each effort with branch, PR and who's on it, repos, capes with versions, pilots, KATY.md rendered, quality", () => {
	const dir = richHero();
	try {
		const html = heroPage(heroFacts(dir, { current: "alpha", efforts: [] }), "n0nce", { marked: "/vendor/marked.js?v=1", purify: "/vendor/purify.js?v=1" });
		assert.ok(html.includes(`<a href="/read/kb/${ROOT}.md" data-left="1"><b>team-test</b></a>`), "the root, opening in the reader");
		assert.ok(html.includes("Everything the test team ships"));
		assert.ok(html.includes('id="effort-alpha"') && html.includes("<code>nosedive/effort/alpha</code>") && html.includes('href="https://github.com/example/team-test/pull/42"') && html.includes("ada-lovelace, grace-hopper") && html.includes('<span class="chip accent">focused</span>'));
		assert.ok(html.includes("<b>web-app</b>") && html.includes("example/web-app"));
		assert.ok(html.includes("<b>katy</b>") && html.includes(">main @ 0123456<"), "the cape with its ref and commit");
		assert.ok(html.includes("Ada, who writes the engines"));
		assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;") && !html.includes("<script>alert(1)"), "KATY.md as escaped text until the reader's scripts render it");
		assert.ok(html.includes('<script nonce="n0nce" src="/vendor/purify.js?v=1"></script>') && html.includes("DOMPurify.sanitize(marked.parse(src"), "rendered as the reader renders: marked, then DOMPurify");
		assert.ok(html.includes("quality-2026-12-01") && html.includes("assessed 2026-12-01"));
		assert.ok(html.includes('<a href="/brij" data-left="1">Your home</a>'), "links back to /brij");
		for (const m of html.matchAll(/<script([^>]*)>/g)) assert.ok(m[1]!.includes('nonce="n0nce"') || m[1]!.includes('type="application/json"'), `every script is nonce'd: ${m[0]}`);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

const KATY_HOME: HomeView = {
	katy: { serving: true, why: null, state: "listening", session: "abcdef0123456789", harness: "claude-code", since: "2026-12-10T15:00:00Z" },
	presence: { presence: "away", since: "2026-12-10T15:30:00Z", by: "dan" },
	effort: { mode: "effort", name: "alpha", branch: "nosedive/effort/alpha", heroPr: 42, prUrl: "https://github.com/example/team-test/pull/42", pr: { kind: "hero", url: "https://github.com/example/team-test/pull/42", id: "42", title: "Alpha", draft: true, status: "open", repo: null, effort: "alpha", branch: "nosedive/effort/alpha", hint: null } },
	decisions: [
		{ thread: "t-1", title: "Ship it?", text: "Ship the alpha?", at: "2026-12-10T15:40:00Z", effort: "alpha" },
		{ thread: "t-2", title: null, text: "Which <db>?", at: "2026-12-10T15:41:00Z", effort: null },
	],
	agents: [
		{ name: "ada-voss", busy: true, worktree: "/w/a", branch: "feat-a", repo: null, pr: "https://github.com/example/web-app/pull/3", external: false, since: null, activeAt: "2026-12-10T15:50:00Z", feat: { id: "01a25ba0-0000-7000-8000-0000000000f1", name: "login.web", href: "/read/kb/01a25ba0-0000-7000-8000-0000000000f1.md" }, dive: null },
		{ name: "bo-reed", busy: false, worktree: null, branch: null, repo: null, pr: null, external: false, since: null, activeAt: null, feat: null, dive: null },
	],
	agentsWhy: null,
	prs: [
		{ kind: "hero", url: "https://github.com/example/team-test/pull/42", id: "42", title: "Alpha", draft: true, status: "open", repo: null, effort: "alpha", branch: null, hint: null },
		{ kind: "feat", url: "https://github.com/example/web-app/pull/3", id: "3", title: "Login", draft: false, status: "open", repo: "web-app", effort: null, branch: "feat-a", hint: null },
	],
	prsWhy: null,
	checkout: { branch: null, worktrees: [] },
	diffs: [{ url: "http://localhost:4966/", port: 4966, worktree: "/w/a", branch: "feat-a", compares: "HEAD origin/main --merge-base", agent: "ada-voss", feat: { name: "login.web", href: "/read/kb/x.md" } }],
	diffsWhy: null,
	previews: [{ agent: "ada-voss", pr: "https://github.com/KnowBoss/nosedive-brij/pull/31", branch: "brij-comms-header" }],
	previewing: null,
};

test("/home with katy: presence and since when, the effort and its PR, the open Decides counted across efforts, the agents, the open PRs hero first", () => {
	const html = homePage(KATY_HOME, Date.parse("2026-12-10T16:00:00Z"), "n0nce");
	assert.ok(html.includes('<span class="chip warn">Away</span><span class="mute">since 30 min ago</span>'), "presence, since when");
	assert.ok(html.includes("claude-code session <code>abcdef01</code>, connected 1 h ago"));
	assert.ok(html.includes('href="/hero#effort-alpha" data-left="1"') && html.includes("<code>nosedive/effort/alpha</code>") && html.includes(">PR #42</a>"), "the effort links to /hero, with its PR");
	assert.ok(html.includes('data-testid="home-decides-count">2</span>') && html.includes("(alpha 1, no effort 1)"), "the count across all efforts");
	assert.ok(html.indexOf('data-testid="home-waiting"') < html.indexOf('data-testid="home-presence"'), "Waiting on you comes first");
	assert.ok(html.includes('data-testid="home-waiting-count">4</span>'), "2 Decides, 1 diff, 1 preview");
	assert.ok(html.includes('<a href="http://localhost:4966/" data-left="1" aria-label="Review the diff of login.web in difit">Review</a>') && html.includes("HEAD origin/main --merge-base") && html.includes("ada-voss"), "each running difit, opening in the left frame");
	assert.ok(html.includes('data-testid="home-preview"') && html.includes('href="https://github.com/KnowBoss/nosedive-brij/pull/31"') && html.includes("<code>brij-comms-header</code>"), "brij PRs waiting on the pilot's preview");
	assert.ok(html.includes('data-thread="t-1"') && html.includes("Ship it?") && html.includes("Which &lt;db&gt;?"), "each Decide opens its thread; text escaped");
	assert.ok(html.includes('data-testid="home-busy">1</span><span>busy, 1 idle</span>') && html.includes('<a href="/katy" data-left="1">All agents</a>') && html.includes(">login.web</a>"), "busy and idle, each busy agent's feat");
	const prs = [...html.matchAll(/data-testid="home-pr" data-kind="(\w+)"/g)].map((m) => m[1]);
	assert.deepEqual(prs, ["hero", "feat"], "the hero PR first");
	assert.ok(html.includes('id="content" data-live="1"'), "reloaded in place");
	assert.ok(!/http-equiv="refresh"/.test(html), "never a meta refresh (ux-polish M17)");
	assert.ok(!html.includes('data-testid="home-checkout"'));
});

test("/home with no katy: says katy is not here, and shows only brij's own: the checkout's branch and its worktrees", () => {
	const html = homePage({ ...KATY_HOME, katy: { serving: false, why: "this hero doesn't wear the katy cape", state: null, session: null, harness: null, since: null }, presence: null, checkout: { branch: "main", worktrees: [{ path: "/hero", branch: "main" }, { path: "/hero-wt", branch: "feat-a" }] } }, Date.now(), "n");
	assert.ok(html.includes("katy is not here") && html.includes("this hero doesn&#39;t wear the katy cape"));
	assert.ok(html.includes('data-testid="home-checkout"') && html.includes("<code>/hero-wt</code>") && html.includes("<code>feat-a</code>"));
	for (const gone of ["home-decides", "home-agents", "home-prs", "home-effort"]) assert.ok(!html.includes(`data-testid="${gone}"`), gone);
	assert.ok(html.includes('data-testid="home-diff"'), "diffs are brij's own: shown with no katy too");
});

test("prRows: katy's pr --list, the hero PR first (whatever its state), then the open feat PRs", () => {
	const rows = prRows({ prs: [{ kind: "feat", status: "open", url: "https://x/pull/1", repo: "a" }, { kind: "feat", status: "none", repo: "b" }, { kind: "hero", status: "none", effort: "alpha", hint: "no PR from nosedive/effort/alpha yet" }, { kind: "feat", status: "open", url: "javascript:alert(1)" }] });
	assert.deepEqual(rows.map((r) => [r.kind, r.status, r.url]), [["hero", "none", null], ["feat", "open", "https://x/pull/1"], ["feat", "open", null]], "only http(s) links");
	assert.deepEqual(prRows(null), []);
});

test("the views' script routes left-frame links and Decides through brij's page, and /home reloads its content by fetch while visible", () => {
	assert.doesNotThrow(() => new Function(VIEW_JS));
	assert.ok(VIEW_JS.includes("host.brijOpenThread(thread)") && VIEW_JS.includes('host.brijOpenRead(a.getAttribute("href"))') && VIEW_JS.includes("host.brijLeftAt(location.pathname + location.hash)"));
	assert.ok(VIEW_JS.includes('fetch(location.pathname, { cache: "no-store", credentials: "same-origin" })') && VIEW_JS.includes("document.hidden") && VIEW_JS.includes("10000"));
});

test("/home's focus: the hero (katy's hero, or an older main) says no effort and no PR; a branch no effort records to says so, with the branch", () => {
	for (const mode of ["hero", "main"]) {
		const hero = homePage({ ...KATY_HOME, effort: { mode, name: null, branch: "main", heroPr: null, prUrl: null, pr: null } }, Date.now(), "n");
		assert.ok(hero.includes(`<span class="chip">Hero</span><span class="mute">Focus on the hero: work on the hero's trunk, outside any effort, no PR in context.</span>`), mode);
	}
	const none = homePage({ ...KATY_HOME, effort: { mode: "none", name: null, branch: "feat-x", heroPr: null, prUrl: null, pr: null } }, Date.now(), "n");
	assert.ok(none.includes("The checkout is on <code>feat-x</code>, which records to no effort"));
});
