import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { homePage, type HomeView } from "./home.ts";
import { landRequest, parseReady, readyDives, readyOf } from "./ready.ts";

// goal brij-land-on-review (nosedive-dev 01a25b7e; Dan Stace, 2026-12-08: "we can put a land button on the agent card and
// cycle it to the top when it asks permission to land").

const DIVE = "01a25ba0-0000-7000-8000-0000000000d1";
const g = (cwd: string, ...a: string[]) => spawnSync("git", ["-C", cwd, "-c", "user.email=t@example.test", "-c", "user.name=t", ...a], { encoding: "utf8" });

test("parseReady takes '<dive id> <sha>' or '<sha>', nothing else", () => {
	assert.deepEqual(parseReady(`${DIVE} abcdef1`), { dive: DIVE, sha: "abcdef1" });
	assert.deepEqual(parseReady("abcdef1234"), { dive: null, sha: "abcdef1234" });
	for (const bad of ["", "land it", `${DIVE}`, "abc", `${DIVE} xyz1234`]) assert.equal(parseReady(bad), null, bad);
});

test("readyOf reads a worktree's own nosedive.ready, with its HEAD; a moved HEAD is changed since review", () => {
	const main = mkdtempSync(join(tmpdir(), "brij-ready-"));
	const wt = `${main}-wt`;
	try {
		spawnSync("git", ["init", "-q", "-b", "main", main]);
		g(main, "config", "extensions.worktreeConfig", "true");
		g(main, "commit", "-q", "--allow-empty", "-m", "init");
		g(main, "worktree", "add", "-q", "-b", "feat-a", wt);
		assert.equal(readyOf(main, wt), null, "unmarked");
		const head = g(wt, "rev-parse", "HEAD").stdout.trim();
		g(wt, "config", "--worktree", "nosedive.ready", `${DIVE} ${head}`);
		const r = readyOf(main, wt, "feat-a")!;
		assert.deepEqual([r.dive, r.sha, r.head, r.changed, r.branch], [{ id: DIVE, name: null }, head, head, false, "feat-a"]);
		assert.equal(readyOf(main, main), null, "worktree scope: the main checkout isn't marked by it");
		assert.deepEqual(readyDives(main, [{ path: main, branch: "main" }, { path: wt, branch: "feat-a" }]).map((x) => x.worktree), [wt]);
		g(wt, "commit", "-q", "--allow-empty", "-m", "more");
		assert.equal(readyOf(main, wt)!.changed, true, "HEAD moved");
	} finally {
		rmSync(main, { recursive: true, force: true });
		rmSync(wt, { recursive: true, force: true });
	}
});

test("landRequest: the pilot's line and Katy's instruction, for that commit only, landed by the worktree's subagent", () => {
	const r = landRequest({ worktree: "/w/feat-a", branch: "feat-a", dive: { id: DIVE, name: "login.web" }, sha: "a".repeat(40) });
	assert.equal(r.text, "Land login.web at aaaaaaa: I reviewed its diff");
	assert.match(r.instruction, /This is the pilot's word to land, for this commit only\./);
	assert.match(r.instruction, /Reviewed commit: a{40}/);
	assert.match(r.instruction, /Katy never runs nosedive land herself/);
	assert.match(r.instruction, /If the worktree's HEAD is no longer the reviewed commit, don't land/);
});

test("/brij: Ready for review rows in Waiting on you, with the difit and Land; a changed one has no Land", () => {
	const base = { katy: { serving: false, why: "x", state: null, session: null, harness: null, since: null }, presence: null, effort: null, decisions: [], agents: null, agentsWhy: null, prs: null, prsWhy: null, checkout: { branch: null, worktrees: [] }, diffs: [], diffsWhy: null, previews: [], previewing: null } as unknown as HomeView;
	const ready = [
		{ worktree: "/w/a", branch: "feat-a", dive: { id: DIVE, name: "login.web" }, sha: "1234567890abcdef", head: "1234567890abcdef", changed: false, difit: "http://localhost:4966/", agent: "ada-voss" },
		{ worktree: "/w/b", branch: "feat-b", dive: null, sha: "abcdef1", head: "9999999aaa", changed: true, difit: null, agent: null },
	];
	const html = homePage({ ...base, ready }, Date.now(), "n");
	assert.ok(html.indexOf('data-testid="home-ready"') < html.indexOf('data-testid="home-diffs"'), "first in Waiting on you's list");
	assert.ok(html.includes('data-testid="home-ready-count">2</span>') && html.includes('data-testid="home-waiting-count">1</span>'), "a changed one isn't waiting on a Land");
	assert.ok(html.includes('<button type="button" class="land" data-land="/w/a" data-sha="1234567890abcdef" data-what="login.web" aria-label="Land login.web at 1234567">Land</button>'));
	assert.ok(html.includes('<a href="http://localhost:4966/" data-left="1" aria-label="Review the diff of login.web in difit">Review</a>'));
	assert.ok(html.includes(">changed since review</span>") && !html.includes('data-land="/w/b"'));
	const asked = homePage({ ...base, ready: [{ ...ready[0]!, asked: true }] }, Date.now(), "n");
	assert.ok(asked.includes(">Land asked</span>") && !asked.includes('data-land="/w/a"'), "once asked, no second Land for that commit");
	assert.ok(html.includes("host.brijLand(b.getAttribute(\"data-land\"), sha)") && html.includes("confirm(\"Land \""), "Land goes through brij's page, after a confirm");
});
