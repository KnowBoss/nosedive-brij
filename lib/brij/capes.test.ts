import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { capeRow, lsRemoteMain } from "./capes.ts";
import { homePage, type HomeView } from "./home.ts";

// Dan Stace, 2026-12-10: "can /brij show an overview of all the worn capes? would like to be able to see when i am on a
// non-main pin of brij itself, for example".

const g = (cwd: string, ...a: string[]) => spawnSync("git", ["-C", cwd, "-c", "user.email=t@example.test", "-c", "user.name=t", ...a], { encoding: "utf8" }).stdout.trim();
const ID = "01a25ba0-0000-7000-8000-00000000c0de";

test("capeRow: a pin at main's tip, behind it, ahead on a branch, by ls-remote or the cached clone; off-main pins flagged", async () => {
	const tmp = mkdtempSync(join(tmpdir(), "brij-capes-"));
	try {
		const repo = join(tmp, "cape");
		spawnSync("git", ["init", "-q", "-b", "main", repo]);
		const c1 = (g(repo, "commit", "-q", "--allow-empty", "-m", "one"), g(repo, "rev-parse", "HEAD"));
		g(repo, "commit", "-q", "--allow-empty", "-m", "two");
		const c3 = (g(repo, "commit", "-q", "--allow-empty", "-m", "three"), g(repo, "rev-parse", "HEAD"));
		g(repo, "checkout", "-q", "-b", "feature", c1);
		const f1 = (g(repo, "commit", "-q", "--allow-empty", "-m", "f"), g(repo, "rev-parse", "HEAD"));
		g(repo, "checkout", "-q", "main");
		const main = join(tmp, "hero");
		mkdirSync(join(main, ".nosedive", "capes", "src"), { recursive: true });
		spawnSync("git", ["clone", "-q", "--no-checkout", repo, join(main, ".nosedive", "capes", "src", ID)]);
		const cape = (ref: string | null, commit: string | null, origin: string | null = repo) => ({ id: ID, name: "brij", gist: null, path: `.nosedive/repos/${ID}.md`, origin, ref, commit });
		assert.equal(await lsRemoteMain(repo), c3, "ls-remote");
		assert.equal(await lsRemoteMain(join(tmp, "nope"), 2000), null, "offline or gone: null");
		const tip = capeRow(main, cape("main", c3), c3);
		assert.deepEqual([tip.state, tip.offMain, tip.tip], [{ kind: "tip" }, false, { sha: c3, from: "remote" }]);
		assert.deepEqual(capeRow(main, cape("main", c1), null).state, { kind: "behind", behind: 2, ahead: 0 }, "offline: the cached clone's origin/main, and the counts");
		assert.equal(capeRow(main, cape("main", c1), null).tip?.from, "cache");
		const off = capeRow(main, cape("feature", f1), c3);
		assert.deepEqual([off.state, off.offMain], [{ kind: "diverged", behind: 2, ahead: 1 }, true], "a non-main pin");
		assert.deepEqual(capeRow(main, cape(null, null, null), null).state, { kind: "unknown", why: "no commit pinned (a local cape)" });
		const gh = capeRow(join(tmp, "elsewhere"), cape("main", "a".repeat(40), "https://github.com/KnowBoss/nosedive-brij.git"), "b".repeat(40));
		assert.equal(gh.href, `https://github.com/KnowBoss/nosedive-brij/compare/${"a".repeat(40)}...${"b".repeat(40)}`, "the compare, pin to main's tip");
		assert.equal(gh.state.kind, "diverged", "no clone to count in: not at main's tip");
		assert.equal(capeRow(main, cape("main", "c".repeat(40), "git@github.com:KnowBoss/nosedive-katy.git"), "c".repeat(40)).href, `https://github.com/KnowBoss/nosedive-katy/commit/${"c".repeat(40)}`);
	} finally {
		rmSync(tmp, { recursive: true, force: true });
	}
});

test("/brij's Capes: each pin, main's tip or how far off, a non-main pin standing out, and brij running as a preview", () => {
	const base = { katy: { serving: false, why: "x", state: null, session: null, harness: null, since: null }, presence: null, effort: null, decisions: [], agents: null, agentsWhy: null, prs: null, prsWhy: null, checkout: { branch: null, worktrees: [] }, diffs: [], diffsWhy: null, previews: [] } as unknown as HomeView;
	const row = (name: string, ref: string, kind: string, extra = {}) => ({ name, path: `p/${name}`, ref, commit: "1234567890".repeat(4), origin: `https://github.com/KnowBoss/nosedive-${name}.git`, tip: { sha: "abcdef1234".repeat(4), from: "remote" }, state: { kind, behind: 3, ahead: 0 }, offMain: ref !== "main", href: "https://github.com/x/compare/a...b", ...extra });
	const html = homePage({ ...base, previewing: { branch: "brij-capes", sha: "f00ba12" }, capes: [row("brij", "brij-sweep", "behind"), row("katy", "main", "tip", { state: { kind: "tip" } })] as never }, Date.now(), "n");
	assert.ok(html.indexOf('data-testid="home-waiting"') < html.indexOf('data-testid="home-capes"'), "below Waiting on you");
	assert.ok(html.includes('<span class="chip bad">1 off main</span>'));
	assert.ok(html.includes('<li class="row offmain" data-testid="home-cape" data-cape="brij" data-state="behind"><b>brij</b><span class="chip bad" title="Pinned to a ref other than main">brij-sweep @ 1234567</span><span class="chip warn">3 behind main</span>'), "a non-main pin stands out");
	assert.ok(html.includes('running preview <code>brij-capes</code> f00ba12, pinned 1234567'), "brij running as a preview");
	assert.ok(html.includes('data-cape="katy" data-state="tip"') && html.includes(`<span class="chip ok">main's tip</span>`));
	assert.ok(html.includes('>compare</a>'));
	assert.ok(!homePage(base, Date.now(), "n").includes('data-testid="home-capes"'), "nothing until read");
});
