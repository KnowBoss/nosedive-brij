import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { configRoots, effortPrHtml, HOME_REFRESH_MS, heroFacts, heroName, heroPage, homeEffort, type HomeView, homePage, linkFields, presenceMeaning, prGroups, prNumber, type PrRow, prRows, prTitle, prUrl, VIEW_JS, workItemUrl } from "./home.ts";
import { makeHero, ROOT } from "./test-hero.ts";
import { heroPrRef } from "./view.ts";

// The header's targets: /home, the pilot's view of what waits on them, and /hero, the team's view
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

test("heroFacts reads the hero's files: root, efforts (their lead, else an older pilots list or pilot), repos apart from capes, pilots, KATY.md, the newest quality report", () => {
	const dir = richHero();
	try {
		assert.equal(heroName(dir), "team-test");
		const f = heroFacts(dir, { current: "alpha", efforts: [{ name: "gamma", stage: "build", branch: "nosedive/effort/gamma", heroPr: 5 }] });
		assert.deepEqual(f.root, { path: `kb/${ROOT}.md`, id: ROOT, name: "team-test", title: "Test hero", gist: "Everything the test team ships" });
		assert.deepEqual(f.efforts.map((e) => [e.name, e.current, e.leads, e.branch, e.heroPr, e.pr]), [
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

test("heroFacts reads an effort's lead as katy writes it (meta.lead), which wins over the deprecated meta.pilot", () => {
	const dir = richHero();
	try {
		writeFileSync(join(dir, "efforts", "beta", `${EFFORT_B}.md`), `---\nkind: katy:effort\nid: ${EFFORT_B}\nname: beta\nmeta:\n  pilot: alex\n  lead: sam\n  hero-branch: nosedive/effort/beta\n---\n\n# Beta\n`);
		const f = heroFacts(dir, { current: null, efforts: [] });
		assert.deepEqual(f.efforts.find((e) => e.name === "beta")?.leads, ["sam"]);
		writeFileSync(join(dir, "efforts", "beta", `${EFFORT_B}.md`), `---\nkind: katy:effort\nid: ${EFFORT_B}\nname: beta\nmeta:\n  lead: sam\n  hero-branch: nosedive/effort/beta\n---\n\n# Beta\n`);
		const html = heroPage(heroFacts(dir, { current: null, efforts: [] }), "n0nce", { marked: "/vendor/marked.js?v=1", purify: "/vendor/purify.js?v=1" });
		assert.ok(html.includes("<dt>lead</dt><dd>sam</dd>"), "labelled lead");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("heroPrRef reads meta.hero-pr: a PR URL (GitHub or Azure DevOps, katy's pattern) with its number, or a bare number with no URL", () => {
	assert.deepEqual(heroPrRef("https://github.com/example/team/pull/7"), { heroPr: 7, url: "https://github.com/example/team/pull/7" });
	assert.deepEqual(heroPrRef("https://dev.azure.com/org/Proj/_git/repo/pullrequest/9/"), { heroPr: 9, url: "https://dev.azure.com/org/Proj/_git/repo/pullrequest/9/" });
	assert.deepEqual(heroPrRef("42"), { heroPr: 42, url: null }, "the deprecated bare number");
	assert.deepEqual(heroPrRef(42), { heroPr: 42, url: null });
	for (const bad of ["http://github.com/example/team/pull/7", "https://github.com/example/team/Pull/7", "https://github.com/example/team/pull/x", "0", "-3", "", null, undefined]) assert.deepEqual(heroPrRef(bad), { heroPr: null, url: null }, String(bad));
	// A URL in katy's pattern whose number isn't a PR's: no number, so no URL either.
	for (const bad of ["https://github.com/example/team/pull/0", "https://github.com/example/team/pull/99999999999999999999"]) assert.deepEqual(heroPrRef(bad), { heroPr: null, url: null }, bad);
});

test("homeEffort: /brij's effort bar links katy's heroPrUrl as recorded, else the URL built from the origin and the number", () => {
	const efforts = (e: Record<string, unknown>) => ({ current: "a", mode: "effort", branch: "nosedive/effort/a", efforts: [{ name: "a", stage: null, branch: "nosedive/effort/a", heroPr: 9, ...e }] });
	const hero: PrRow = { kind: "hero", url: "https://github.com/example/team/pull/9", id: "9", title: null, draft: false, status: "open", repo: null, effort: "a", branch: null, hint: null };
	assert.deepEqual(homeEffort(efforts({ heroPrUrl: "https://dev.azure.com/org/Proj/_git/team/pullrequest/9" }), "git@github.com:example/team.git", [hero]), { mode: "effort", name: "a", branch: "nosedive/effort/a", heroPr: 9, prUrl: "https://dev.azure.com/org/Proj/_git/team/pullrequest/9", pr: hero, lastPr: null, iteration: null }, "katy's URL, not one rebuilt from the origin");
	assert.equal(homeEffort(efforts({}), "git@github.com:example/team.git", null).prUrl, "https://github.com/example/team/pull/9", "no heroPrUrl: built from the origin");
	assert.deepEqual(homeEffort({ ...efforts({ heroPrUrl: "https://github.com/example/team/pull/9" }), mode: "hero" }, "git@github.com:example/team.git", null), { mode: "hero", name: null, branch: "nosedive/effort/a", heroPr: null, prUrl: null, pr: null, lastPr: null, iteration: null }, "the hero: no effort, no PR");
});

test("/brij's Focus links the effort's PR with its state (draft or open), and with none says no PR yet for the iteration, the last merged one linked (brij#177)", () => {
	const url = "https://github.com/example/team/pull/9";
	const row = (o: Partial<PrRow>): PrRow => ({ kind: "hero", url, id: "9", title: null, draft: false, status: "open", repo: null, effort: "a", branch: null, hint: null, ...o });
	const html = (pr: PrRow | null, more: Partial<Parameters<typeof effortPrHtml>[0]> = {}) => effortPrHtml({ pr, prUrl: url, heroPr: 9, lastPr: null, iteration: null, ...more });
	assert.match(html(row({ draft: true })), new RegExp(`<a [^>]*href="${url}"[^>]*>PR #9</a><span class="chip" data-testid="effort-pr-state">draft</span>$`));
	assert.match(html(row({})), /PR #9<\/a><span class="chip accent" data-testid="effort-pr-state">open<\/span>$/);
	assert.match(html(null), /PR #9<\/a>$/, "no state read: the link alone");
	const last = { number: 8, url: "https://github.com/example/team/pull/8", iteration: 2 };
	const none = effortPrHtml({ pr: row({ status: "none", url: null, id: null }), prUrl: null, heroPr: null, lastPr: last, iteration: 3 });
	assert.match(none, /^<span class="mute" data-testid="effort-no-pr">No PR yet for iteration 3<\/span><span class="mute">last:<\/span><a [^>]*href="https:\/\/github\.com\/example\/team\/pull\/8"[^>]*>PR #8<\/a><span class="chip" data-testid="effort-pr-state">merged<\/span>$/);
	assert.equal(effortPrHtml({ pr: null, prUrl: null, heroPr: null, lastPr: null, iteration: null }), `<span class="mute" data-testid="effort-no-pr">No PR yet</span>`, "an older katy: no PR yet, as before");
	// homeEffort: the iteration is the checkout's, else the one after the last merged PR's.
	const efforts = (o: Record<string, unknown>) => ({ current: "a", mode: "effort", branch: "nosedive/effort/a.3", efforts: [{ name: "a", stage: null, branch: "nosedive/effort/a", heroPr: null, lastPr: last }], ...o });
	assert.deepEqual([homeEffort(efforts({ iteration: { n: 4, branch: "nosedive/effort/a.4" } }), null, null).iteration, homeEffort(efforts({}), null, null).iteration, homeEffort(efforts({}), null, null).lastPr], [4, 3, last]);
	const page = homePage({ ...KATY_HOME, effort: homeEffort(efforts({}), null, null) }, Date.now(), "n");
	assert.ok(page.includes("No PR yet for iteration 3") && page.includes(">PR #8</a>"), "/brij shows it");
	// /hero's efforts: an effort with no PR (katy moved the merged one out) links its last merged one.
	const dir = richHero();
	try {
		const f = heroFacts(dir, { current: "alpha", efforts: [{ name: "gamma", stage: "build", branch: "nosedive/effort/gamma", heroPr: null, lastPr: last }] });
		assert.deepEqual(f.efforts.find((e) => e.name === "gamma")!.lastPr, last);
		assert.match(heroPage(f, "n"), /none yet for iteration 3; last<\/span> <a [^>]*href="https:\/\/github\.com\/example\/team\/pull\/8"[^>]*>#8<\/a> <span class="chip">merged<\/span>/);
		// The root file still names as hero-pr (#42) the PR katy says merged last: /hero shows it merged, as katy does.
		const merged42 = { number: 42, url: "https://github.com/example/team-test/pull/42", iteration: 1 };
		const alpha = heroFacts(dir, { current: "alpha", efforts: [{ name: "alpha", stage: null, branch: null, heroPr: null, lastPr: merged42 }] }).efforts.find((e) => e.name === "alpha")!;
		assert.deepEqual([alpha.heroPr, alpha.pr, alpha.lastPr], [null, null, merged42]);
		const other = heroFacts(dir, { current: "alpha", efforts: [{ name: "alpha", stage: null, branch: null, heroPr: null, lastPr: { ...merged42, number: 41, url: "https://github.com/example/team-test/pull/41" } }] }).efforts.find((e) => e.name === "alpha")!;
		assert.equal(other.heroPr, 42, "a last merged PR of another number leaves the file's PR as it is");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("heroFacts reads katy's effort meta in the old form (branch, a bare hero-pr), the new (hero-branch, a hero-pr URL) and both together", () => {
	const dir = makeHero();
	const OLD = "01a25ba0-0000-7000-8000-00000000e0c1";
	const NEW = "01a25ba0-0000-7000-8000-00000000e0c2";
	const BOTH = "01a25ba0-0000-7000-8000-00000000e0c3";
	try {
		writeFileSync(join(dir, ".nosedive", "config.yaml"), `id: ${ROOT}\nroots:\n  - kb/${ROOT}.md\n  - efforts/old/${OLD}.md\n  - efforts/new/${NEW}.md\n  - efforts/both/${BOTH}.md\n`);
		const root = (id: string, name: string, metaLines: string) => {
			mkdirSync(join(dir, "efforts", name), { recursive: true });
			writeFileSync(join(dir, "efforts", name, `${id}.md`), `---\nkind: katy:effort\nid: ${id}\nname: ${name}\nmeta:\n  pilot: ada-lovelace\n${metaLines}---\n`);
		};
		root(OLD, "old", "  branch: nosedive/effort/old\n  hero-pr: 42\n");
		root(NEW, "new", "  hero-branch: nosedive/effort/new\n  hero-pr: https://dev.azure.com/org/Proj/_git/team/pullrequest/9\n");
		root(BOTH, "both", '  branch: nosedive/effort/stale\n  hero-branch: nosedive/effort/both\n  hero-pr: "https://github.com/example/elsewhere/pull/11"\n');
		spawnSync("git", ["-C", dir, "remote", "add", "origin", "git@github.com:example/team-test.git"]);
		const f = heroFacts(dir, {
			current: "new",
			efforts: [
				{ name: "old", stage: null, branch: null, heroPr: 42, heroPrUrl: "https://github.com/example/team-test/pull/42" },
				{ name: "only-katy", stage: "build", branch: "nosedive/effort/only-katy", heroPr: 5, heroPrUrl: "https://github.com/example/other/pull/5" },
			],
		});
		assert.deepEqual(f.efforts.map((e) => [e.name, e.branch, e.heroPr, e.pr]), [
			["new", "nosedive/effort/new", 9, "https://dev.azure.com/org/Proj/_git/team/pullrequest/9"],
			["both", "nosedive/effort/both", 11, "https://github.com/example/elsewhere/pull/11"],
			["old", "nosedive/effort/old", 42, "https://github.com/example/team-test/pull/42"],
			["only-katy", "nosedive/effort/only-katy", 5, "https://github.com/example/other/pull/5"],
		], "the URL as recorded (not rebuilt from the origin), hero-branch before branch, katy's URL for a root without one");
		const bare = heroFacts(dir).efforts.find((e) => e.name === "old");
		assert.equal(bare?.pr, "https://github.com/example/team-test/pull/42", "a bare number with no katy: the URL built from the origin");
		const html = heroPage(f, "n");
		assert.ok(html.includes('href="https://dev.azure.com/org/Proj/_git/team/pullrequest/9"') && html.includes('href="https://github.com/example/elsewhere/pull/11"'), "/hero links each recorded URL");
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

test("/hero's page: the root linking to the reader, each effort with branch, PR and its lead, repos, capes with versions, pilots, KATY.md rendered, quality", () => {
	const dir = richHero();
	try {
		const html = heroPage(heroFacts(dir, { current: "alpha", efforts: [] }), "n0nce", { marked: "/vendor/marked.js?v=1", purify: "/vendor/purify.js?v=1" });
		assert.ok(html.includes(`<a href="/read/kb/${ROOT}.md" data-left="1"><b>team-test</b></a>`), "the root, opening in the reader");
		assert.ok(html.includes("Everything the test team ships"));
		assert.ok(html.includes('id="effort-alpha"') && html.includes("<code>nosedive/effort/alpha</code>") && html.includes('href="https://github.com/example/team-test/pull/42"') && html.includes("<dt>lead</dt><dd>ada-lovelace, grace-hopper</dd>") && html.includes('<span class="chip accent">focused</span>'));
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
	presence: { presence: "away", since: "2026-12-10T15:30:00Z", by: "test-pilot" },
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
	previews: [{ agent: "ada-voss", pr: "https://github.com/KnowBoss/nosedive-brij/pull/31", branch: "some-branch" }],
	previewing: null,
};

test("/home with katy: presence and since when, the effort and its PR, the open Decides counted across efforts, the agents, the open PRs hero first", () => {
	const html = homePage(KATY_HOME, Date.parse("2026-12-10T16:00:00Z"), "n0nce");
	assert.ok(html.includes('<span>katy\'s team:</span><span class="chip accent">Tidy</span><span class="mute">since 30 min ago</span>'), "presence (away, shown as Tidy), since when");
	// katy's presence labels, when it sends them, name it and say what it means; Rest has its own colour.
	const told = homePage({ ...KATY_HOME, presence: { presence: "stop", since: null, by: "test-pilot", labels: { here: { name: "Ship", meaning: "w" }, away: { name: "Tidy", meaning: "p" }, stop: { name: "Rest", meaning: "katy winds its team down" } } } }, Date.parse("2026-12-10T16:00:00Z"), "n0nce");
	assert.ok(told.includes('<span class="chip rest">Rest</span><span class="grow mute">katy winds its team down; switch it in the header</span>'), "katy's meaning");
	assert.ok(html.includes("claude-code session <code>abcdef01</code>, connected 1 h ago"));
	assert.ok(html.includes('href="/hero#effort-alpha" data-left="1"') && html.includes("<code>nosedive/effort/alpha</code>") && html.includes(">PR #42</a>"), "the effort links to /hero, with its PR");
	assert.ok(html.includes('data-testid="home-decides-count">2</span>') && html.includes("(alpha 1, no effort 1)"), "the count across all efforts");
	assert.ok(html.indexOf('data-testid="home-waiting"') < html.indexOf('data-testid="home-presence"'), "Waiting on you comes first");
	assert.ok(html.includes('data-testid="home-waiting-count">4</span>'), "2 Decides, 1 diff, 1 preview");
	assert.ok(html.includes('<a href="http://localhost:4966/" data-left="1" aria-label="Review the diff of login.web in difit">Review</a>') && html.includes("HEAD origin/main --merge-base") && html.includes("ada-voss"), "each running difit, opening in the left frame");
	assert.ok(html.includes('data-testid="home-preview"') && html.includes('href="https://github.com/KnowBoss/nosedive-brij/pull/31"') && html.includes("<code>some-branch</code>"), "brij PRs waiting on the pilot's preview");
	assert.ok(html.includes('data-thread="t-1"') && html.includes("Ship it?") && html.includes("Which &lt;db&gt;?"), "each Decide opens its thread; text escaped");
	assert.ok(html.includes('data-testid="home-busy">1</span><span>busy, 1 idle</span>') && html.includes('<a href="/katy" data-left="1">All agents</a>') && html.includes(">login.web</a>"), "busy and idle, each busy agent's feat");
	const prs = [...html.matchAll(/data-testid="home-pr" data-kind="(\w+)"/g)].map((m) => m[1]);
	assert.deepEqual(prs, ["hero", "feat"], "the hero PR first");
	assert.ok(html.includes('<section data-testid="home-prs"><h2>Open PRs</h2><div class="prs"><h3>hero <span class="mute">alpha</span></h3>'), "the hero's group first, with its effort");
	assert.ok(html.includes('id="content" data-live="1"'), "reloaded in place");
	assert.ok(!/http-equiv="refresh"/.test(html), "never a meta refresh");
	assert.ok(!html.includes('data-testid="home-checkout"'));
});

test("/home with no katy: says katy is not here, and shows only brij's own: the checkout's branch and its worktrees", () => {
	const html = homePage({ ...KATY_HOME, katy: { serving: false, why: "this hero doesn't wear the katy cape", state: null, session: null, harness: null, since: null }, presence: null, checkout: { branch: "main", worktrees: [{ path: "/hero", branch: "main" }, { path: "/hero-wt", branch: "feat-a" }] } }, Date.now(), "n");
	assert.ok(html.includes("katy is not here") && html.includes("this hero doesn&#39;t wear the katy cape"));
	assert.ok(html.includes('data-testid="home-checkout"') && html.includes("<code>/hero-wt</code>") && html.includes("<code>feat-a</code>"));
	for (const gone of ["home-decides", "home-agents", "home-prs", "home-effort"]) assert.ok(!html.includes(`data-testid="${gone}"`), gone);
	assert.ok(html.includes('data-testid="home-diff"'), "diffs are brij's own: shown with no katy too");
});

// brij#119: the Decides were hidden while katy:rpc wasn't ready, so Waiting on you read 0 during a restart.
test("/home with katy away: the last read Decides marked stale, or unknown when brij has read none; never a bare 0", () => {
	const away = { serving: false, why: "katy:rpc stopped: starting it again", state: null, session: null, harness: null, since: null };
	const now = Date.parse("2026-12-10T16:00:00Z");
	const stale = homePage({ ...KATY_HOME, katy: away, decidesFrom: { state: "stale", at: "2026-12-10T15:55:00Z" } }, now, "n");
	assert.ok(stale.includes('data-testid="home-decides-count">2</span>') && stale.includes('data-testid="home-decides-stale"') && stale.includes("as brij last read them, 5 min ago"), "the last count, and when brij read it");
	assert.ok(stale.includes('data-thread="t-1"'), "each still opens its thread");
	assert.ok(stale.includes('data-testid="home-waiting-count">3</span>') && stale.includes('data-testid="home-waiting-stale"'), "2 stale Decides and 1 diff, marked stale (previews are katy's: not here)");
	const none = homePage({ ...KATY_HOME, katy: away, decisions: [], diffs: [], decidesFrom: { state: "stale", at: "2026-12-10T15:55:00Z" } }, now, "n");
	assert.ok(none.includes("there were none of the open Decides as brij last read them"), "none last time: said so");
	assert.ok(none.includes('data-testid="home-waiting-count">0</span> <span class="chip warn" data-testid="home-waiting-stale"'), "a total of 0 is marked stale too: never a bare 0 while katy is away (moot)");
	const unknown = homePage({ ...KATY_HOME, katy: away, decisions: [], decidesFrom: { state: "unknown" } }, now, "n");
	assert.ok(unknown.includes('data-testid="home-decides-unknown"') && unknown.includes(`data-testid="home-decides-count" title="Unknown until brij reads katy's conversation">?</span>`), "the Decides: unknown, never 0");
	assert.ok(unknown.includes(`data-testid="home-waiting-count" title="The Decides are unknown until brij reads katy's conversation">1+</span>`), "at least the 1 diff");
	const nothing = homePage({ ...KATY_HOME, katy: away, decisions: [], diffs: [], decidesFrom: { state: "unknown" } }, now, "n");
	assert.ok(nothing.includes('>?</span></h2>'), "nothing known: ?, not 0");
	const reading = homePage({ ...KATY_HOME, decisions: [], decidesFrom: { state: "unknown" } }, now, "n");
	assert.ok(reading.includes("brij is reading katy's Decides") && reading.includes(`data-testid="home-waiting-count" title="The Decides are unknown until brij reads katy's conversation">2+</span>`), "katy back, its conversation not read yet: unknown too");
});

test("prRows: katy's pr --list, the hero PR first (whatever its state), then the open feat PRs", () => {
	const rows = prRows({ prs: [{ kind: "feat", status: "open", url: "https://x/pull/1", repo: "a" }, { kind: "feat", status: "none", repo: "b" }, { kind: "hero", status: "none", effort: "alpha", hint: "no PR from nosedive/effort/alpha yet" }, { kind: "feat", status: "open", url: "javascript:alert(1)" }] });
	assert.deepEqual(rows.map((r) => [r.kind, r.status, r.url]), [["hero", "none", null], ["feat", "open", "https://x/pull/1"], ["feat", "open", null]], "only http(s) links");
	assert.deepEqual(prRows(null), []);
});

test("prTitle takes a conventional-commit prefix (with a scope or without) and a trailing work item out of a PR's title", () => {
	assert.deepEqual(prTitle("feat(login): sign in with a passkey"), { type: "feat", scope: "login", tag: "feat(login)", text: "sign in with a passkey", workItem: null });
	assert.deepEqual(prTitle("fix: keep the session on reload"), { type: "fix", scope: null, tag: "fix", text: "keep the session on reload", workItem: null });
	assert.deepEqual(prTitle("feat(api)!: drop v1"), { type: "feat", scope: "api", tag: "feat(api)!", text: "drop v1", workItem: null }, "a breaking change's ! stays in the tag");
	assert.deepEqual(prTitle("Sign in with a passkey"), { type: null, scope: null, tag: null, text: "Sign in with a passkey", workItem: null }, "no prefix");
	assert.deepEqual(prTitle("Note: this is prose"), { type: null, scope: null, tag: null, text: "Note: this is prose", workItem: null }, "a type is lowercase: a capitalised word and a colon is prose");
	assert.deepEqual(prTitle("fix(upload): warn before a standalone upload replaces it #4211"), { type: "fix", scope: "upload", tag: "fix(upload)", text: "warn before a standalone upload replaces it", workItem: "4211" });
	assert.deepEqual(prTitle("Fix #12 in the middle"), { type: null, scope: null, tag: null, text: "Fix #12 in the middle", workItem: null }, "only a trailing reference");
	assert.deepEqual(prTitle("#4211"), { type: null, scope: null, tag: null, text: "#4211", workItem: null }, "a reference alone stays the title");
	assert.deepEqual(prTitle("fix!: drop the old flag"), { type: "fix", scope: null, tag: "fix!", text: "drop the old flag", workItem: null }, "a ! with no scope");
	assert.deepEqual(prTitle("feat: #12"), { type: "feat", scope: null, tag: "feat", text: "#12", workItem: null }, "the prefix comes off first: a reference alone after it stays the text");
	assert.deepEqual(prTitle("Closes #12"), { type: null, scope: null, tag: null, text: "Closes #12", workItem: null }, "taking the reference would leave one word: it stays");
	assert.deepEqual(prTitle("Fixes: #12"), { type: null, scope: null, tag: null, text: "Fixes: #12", workItem: null }, "or a text ending in a colon");
	assert.deepEqual(prTitle("Fix the build: #12"), { type: null, scope: null, tag: null, text: "Fix the build: #12", workItem: null }, "a text ending in a colon, more than one word");
});

test("prNumber and workItemUrl: the PR's number from its id or URL; a work item link only on Azure DevOps", () => {
	assert.equal(prNumber({ id: "57", url: null }), "57");
	assert.equal(prNumber({ id: null, url: "https://github.com/example/web-app/pull/3" }), "3");
	assert.equal(prNumber({ id: null, url: "https://dev.azure.com/example/Proj/_git/api/pullrequest/57?_a=files" }), "57");
	assert.equal(prNumber({ id: null, url: null }), null);
	assert.equal(workItemUrl("https://dev.azure.com/example/Proj/_git/api/pullrequest/57", "4211"), "https://dev.azure.com/example/Proj/_workitems/edit/4211");
	assert.equal(workItemUrl("https://example.visualstudio.com/Proj/_git/api/pullrequest/57", "4211"), "https://example.visualstudio.com/Proj/_workitems/edit/4211");
	assert.equal(workItemUrl("https://github.com/example/web-app/pull/3", "4211"), null);
	assert.equal(workItemUrl(null, "4211"), null);
});

const pr = (over: Partial<PrRow>): PrRow => ({ kind: "feat", url: null, id: null, title: null, draft: false, status: "open", repo: null, effort: null, branch: null, hint: null, ...over });

test("prGroups: the hero's group first, then each repo's by name, each keeping katy's order", () => {
	const groups = prGroups([pr({ repo: "web-app", id: "9" }), pr({ repo: "api", id: "8" }), pr({ kind: "hero", id: "1" }), pr({ repo: "web-app", id: "7" }), pr({ repo: "Billing", id: "6" })]);
	assert.deepEqual(groups.map((g) => [g.name, g.rows.map((r) => r.id)]), [["hero", ["1"]], ["api", ["8"]], ["Billing", ["6"]], ["web-app", ["9", "7"]]]);
	assert.deepEqual(prGroups([pr({ repo: "a" })]).map((g) => g.name), ["a"], "no hero group without a hero row");
	const edge = prGroups([pr({ repo: null, id: "4" }), pr({ repo: "no repo", id: "3" }), pr({ repo: "hero", id: "2" }), pr({ kind: "hero", id: "1" })]);
	assert.deepEqual(edge.map((g) => [g.name, g.hero, g.rows.map((r) => r.id)]), [["hero", true, ["1"]], ["hero", false, ["2"]], ["no repo", false, ["3"]], [null, false, ["4"]]], "the hero's group by kind, a repo named hero or no repo its own, the rows with no repo last");
	const html = homePage({ ...KATY_HOME, prs: [pr({ repo: null, id: "4" }), pr({ repo: "no repo", id: "3" })] }, Date.now(), "n");
	assert.ok(html.includes('<h3>no repo</h3>') && html.includes('<h3><span class="mute">no repo</span></h3>'), "only the rows with no repo get the muted label");
});

test("/home's Open PRs: one grid, a heading per repo, each row a tag, its title, its number as the link and its state", () => {
	const prs = [
		pr({ repo: "api", url: "https://dev.azure.com/example/Proj/_git/api/pullrequest/57", id: "57", title: "fix(upload): warn before it replaces the template #4211" }),
		pr({ repo: "web-app", url: "https://github.com/example/web-app/pull/3", title: "Login <b>now</b>", draft: true }),
		pr({ kind: "hero", status: "none", effort: "alpha", hint: "no PR from nosedive/effort/alpha yet" }),
	];
	const html = homePage({ ...KATY_HOME, prs }, Date.now(), "n");
	const card = html.slice(html.indexOf('data-testid="home-prs"'), html.indexOf("</section>", html.indexOf('data-testid="home-prs"')));
	assert.deepEqual([...card.matchAll(/<h3>(.*?)<\/h3>/g)].map((m) => m[1]), ['hero <span class="mute">alpha</span>', "api", "web-app"]);
	assert.ok(card.includes('<span class="pr-tag">fix(upload)</span><span class="pr-what"><span class="pr-title" data-title="fix(upload): warn before it replaces the template #4211">warn before it replaces the template</span>'), "the prefix as a tag; the full title kept for the tooltip, served with no title");
	assert.ok(!/class="pr-title[^"]*" title=/.test(card), "no title is served on a PR title: the script adds it only while one cut off is hovered");
	assert.ok(card.includes('<span class="pr-wi mute"><a href="https://dev.azure.com/example/Proj/_workitems/edit/4211" target="_blank" rel="noopener noreferrer" title="Work item 4211">#4211</a></span>'), "the work item, linked in the PR's org and project");
	assert.ok(card.includes('<span class="pr-id"><a href="https://dev.azure.com/example/Proj/_git/api/pullrequest/57" target="_blank" rel="noopener noreferrer" title="fix(upload): warn before it replaces the template #4211" aria-label="PR 57: fix(upload): warn before it replaces the template #4211">57</a></span><span class="pr-st"><span class="chip accent">open</span></span>'), "the number is the link; its tooltip and name the full title, for keyboard and touch");
	assert.ok(card.includes('>3</a></span><span class="pr-st"><span class="chip">draft</span>'), "the number read from the URL; a draft's chip");
	assert.ok(card.includes('data-title="Login &lt;b&gt;now&lt;/b&gt;">Login &lt;b&gt;now&lt;/b&gt;</span>') && !card.includes("<b>now"), "escaped");
	assert.ok(card.includes('<span class="pr-title mute" data-title="no PR from nosedive/effort/alpha yet">no PR from nosedive/effort/alpha yet</span></span><span class="pr-id"></span><span class="pr-st"><span class="chip">none yet</span>'), "no title: the hint, muted");
	assert.equal(card.match(/<ul role="list">/g)?.length, 3, "each group's list keeps its role under display:contents");
	assert.equal(card.match(/<li role="listitem" data-testid="home-pr"/g)?.length, 3, "and each row its item role");
	const esc = homePage({ ...KATY_HOME, prs: [pr({ repo: "<r>", id: '1"2', title: "feat(<s>): <x> & y" })] }, Date.now(), "n");
	assert.ok(esc.includes("<h3>&lt;r&gt;</h3>") && esc.includes('<span class="pr-tag">feat(&lt;s&gt;)</span>') && esc.includes('data-title="feat(&lt;s&gt;): &lt;x&gt; &amp; y">&lt;x&gt; &amp; y</span>') && esc.includes('<span class="pr-id">1&quot;2</span>'), "every value escaped");
});

test("/home's Open PRs edge rows: a breaking change's tag, a URL with no number read, a blank title, a reference alone after a prefix", () => {
	const card = homePage({ ...KATY_HOME, prs: [
		pr({ repo: "api", id: "8", url: "https://github.com/example/api/pull/8", title: "feat(api)!: drop v1" }),
		pr({ repo: "gl", url: "https://gitlab.com/example/gl/-/merge_requests/12", title: "fix: keep the session" }),
		pr({ repo: "bb", url: "https://bitbucket.org/example/bb/pull-requests/12" }),
		pr({ repo: "blank", id: "5", title: "   ", hint: "the hint", branch: "the-branch" }),
		pr({ repo: "blank2", id: "6", title: " \t", branch: "the-branch" }),
		pr({ repo: "ref", id: "7", title: "feat: #12" }),
	] }, Date.now(), "n");
	assert.ok(card.includes('<span class="pr-tag">feat(api)!</span>'), "the ! stays in the tag");
	assert.ok(card.includes('<a href="https://gitlab.com/example/gl/-/merge_requests/12" target="_blank" rel="noopener noreferrer" title="fix: keep the session" aria-label="PR: fix: keep the session">PR</a>'), "a GitLab URL, its number not read: still linked, as PR");
	assert.ok(card.includes('<a href="https://bitbucket.org/example/bb/pull-requests/12" target="_blank" rel="noopener noreferrer" title="https://bitbucket.org/example/bb/pull-requests/12" aria-label="PR">PR</a>'), "a Bitbucket URL with no title: linked, its tooltip the URL");
	assert.ok(card.includes('<span class="pr-title mute" data-title="the hint">the hint</span>') && card.includes('<span class="pr-title mute" data-title="the-branch">the-branch</span>'), "a whitespace-only title is no title: the hint, else the branch");
	assert.ok(card.includes('<span class="pr-tag">feat</span><span class="pr-what"><span class="pr-title" data-title="feat: #12">#12</span></span>'), "feat: #12 keeps its tag and the reference as its text");
});

test("the views' script routes left-frame links and Decides through brij's page, and /home reloads its content by fetch while visible", () => {
	assert.doesNotThrow(() => new Function(VIEW_JS));
	assert.ok(VIEW_JS.includes("host.brijOpenThread(thread)") && VIEW_JS.includes('host.brijOpenRead(a.getAttribute("href"))') && VIEW_JS.includes("host.brijLeftAt(location.pathname + location.hash)"));
	assert.ok(VIEW_JS.includes('fetch(location.pathname, { cache: "no-store", credentials: "same-origin" })') && VIEW_JS.includes("document.hidden"));
	assert.equal(HOME_REFRESH_MS, 30_000, "every 30 s: each read asks katy:agents and runs brij's own git");
	assert.ok(VIEW_JS.includes("}, 30000);") && !VIEW_JS.includes("10000"));
	assert.ok(VIEW_JS.includes('closest(".pr-title")') && VIEW_JS.includes("t.scrollWidth > t.clientWidth"), "a PR title's tooltip only while it is cut off, delegated so a reload keeps it");
});

test("the views' script: a PR title gets a tooltip only while hovered cut off, one that fits is untouched, and a tooltip shown is no change to the reload", async () => {
	const on: Record<string, (ev: unknown) => void> = {};
	const served = '<ul role="list"><li><span class="pr-title" data-title="fix: a &amp; &quot;b&quot;">a &amp; "b"</span></li></ul>';
	let swaps = 0;
	let inner = served;
	const box = { hasAttribute: () => true, contains: () => false, get innerHTML() { return inner; }, set innerHTML(v: string) { swaps++; inner = v; } };
	let tick = () => {};
	let next = served;
	const win: Record<string, unknown> = {};
	win.parent = win;
	const doc = { hidden: false, activeElement: null, addEventListener: (k: string, f: (ev: unknown) => void) => { on[k] = f; }, getElementById: () => box };
	function Parser() { return { parseFromString: () => ({ getElementById: () => ({ innerHTML: next }) }) }; }
	new Function("window", "document", "location", "setInterval", "fetch", "DOMParser", VIEW_JS)(win, doc, { pathname: "/brij", origin: "o" }, (f: () => void) => { tick = f; }, () => Promise.resolve({ ok: true, text: () => Promise.resolve("<html>") }), Parser);
	const span = (cut: boolean) => {
		const attrs: Record<string, string> = { "data-title": 'fix: a & "b"' };
		const el = { scrollWidth: cut ? 200 : 100, clientWidth: 100, attrs, getAttribute: (k: string) => attrs[k] ?? null, setAttribute: (k: string, v: string) => { attrs[k] = v; }, hasAttribute: (k: string) => k in attrs, removeAttribute: (k: string) => { delete attrs[k]; }, contains: () => false, closest: () => el };
		return el;
	};
	const fits = span(false);
	on.mouseover!({ target: fits });
	assert.deepEqual(Object.keys(fits.attrs), ["data-title"], "a title that fits is never touched");
	const cut = span(true);
	on.mouseover!({ target: cut });
	assert.equal(cut.attrs.title, 'fix: a & "b"', "cut off: the full title as its tooltip while hovered");
	// The browser's markup while it is shown: title after data-title, the same value.
	inner = served.replace('">a', '" title="fix: a &amp; &quot;b&quot;">a');
	tick();
	await new Promise((r) => setImmediate(r));
	assert.equal(swaps, 0, "a tooltip shown is no change: the reload leaves the card");
	on.mouseout!({ target: cut, relatedTarget: null });
	assert.deepEqual(Object.keys(cut.attrs), ["data-title"], "leaving takes the tooltip off, back to the markup as served");
	next = served.replace("a &amp;", "c &amp;");
	tick();
	await new Promise((r) => setImmediate(r));
	assert.equal(swaps, 1, "a real change still swaps the card");
});

test("/home's focus: the hero (katy's hero, or an older main) says no effort and no PR; a branch no effort records to says so, with the branch", () => {
	for (const mode of ["hero", "main"]) {
		const hero = homePage({ ...KATY_HOME, effort: { mode, name: null, branch: "main", heroPr: null, prUrl: null, pr: null } }, Date.now(), "n");
		assert.ok(hero.includes(`<span class="chip">Hero</span><span class="mute">Focus on the hero: work on the hero's trunk, outside any effort, no PR in context.</span>`), mode);
	}
	const none = homePage({ ...KATY_HOME, effort: { mode: "none", name: null, branch: "feat-x", heroPr: null, prUrl: null, pr: null } }, Date.now(), "n");
	assert.ok(none.includes("The checkout is on <code>feat-x</code>, which records to no effort"));
});

// A katy that sends no presence labels works on in away as its own rules say: /brij promises low-risk-only Tidy only in katy's words.
test("/brij: without katy's labels Tidy promises nothing low-risk; with them, katy's meaning says so", () => {
	const at = Date.parse("2026-12-10T16:00:00Z");
	const old = homePage({ ...KATY_HOME, presence: { presence: "away", since: null, by: "test-pilot" } }, at, "n");
	assert.ok(old.includes('<span class="chip accent">Tidy</span>'));
	assert.doesNotMatch(old.slice(old.indexOf('data-testid="home-presence"'), old.indexOf("</section>", old.indexOf('data-testid="home-presence"'))), /low-risk/);
	const told = { here: { name: "Ship", meaning: "s" }, away: { name: "Tidy", meaning: "the team does only low-risk work" }, stop: { name: "Rest", meaning: "r" } };
	const now = homePage({ ...KATY_HOME, presence: { presence: "away", since: null, by: "test-pilot", labels: told } }, at, "n");
	assert.ok(now.includes("the team does only low-risk work; switch it in the header"));
});

// katy's own meanings end with a full stop: the hint follows as its own sentence, never "you.; switch it".
test("/brij: the Presence row reads as one sentence whether or not katy's meaning ends with a full stop", () => {
	const at = Date.parse("2026-12-10T16:00:00Z");
	const told = { here: { name: "Ship", meaning: "You're watching: the team builds and lands, and approvals come to you." }, away: { name: "Tidy", meaning: "t" }, stop: { name: "Rest", meaning: "r" } };
	const html = homePage({ ...KATY_HOME, presence: { presence: "here", since: null, by: "test-pilot", labels: told } }, at, "n");
	assert.ok(html.includes('<span class="grow mute">You&#39;re watching: the team builds and lands, and approvals come to you. Switch it in the header.</span>'), "a full stop ends katy's sentence; the hint is its own");
	assert.doesNotMatch(html, /\.; switch/);
	// The built-in meanings, with no full stop, keep the semicolon.
	const builtIn = homePage({ ...KATY_HOME, presence: { presence: "here", since: null, by: "test-pilot" } }, at, "n");
	assert.ok(builtIn.includes("and approvals come to you; switch it in the header</span>"));
	assert.equal(presenceMeaning("katy winds its team down"), "katy winds its team down; switch it in the header");
	assert.equal(presenceMeaning("Rest now.  "), "Rest now. Switch it in the header.");
	assert.equal(presenceMeaning("Stop?"), "Stop? Switch it in the header.");
	assert.equal(presenceMeaning("in quotes (\"done.\")"), "in quotes (\"done.\") Switch it in the header.");
	assert.equal(presenceMeaning("trails a semicolon;"), "trails a semicolon; switch it in the header");
	assert.equal(presenceMeaning("trails a colon:"), "trails a colon; switch it in the header");
	assert.equal(presenceMeaning(""), "Switch it in the header.");
});
