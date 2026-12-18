import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { heroFacts, heroPage } from "./home.ts";
import { cacheKey, commitUrl, mirrorOf, prSearchUrl, servingOf } from "./pins.ts";
import { makeHero, ROOT } from "./test-hero.ts";

// #113: /hero shows where each cape's pin is on its ref, from the cape's cached mirror, and what the running brij serves.

const CAPE = "01a25ba0-0000-7000-8000-00000000c113";
const ORIGIN = "https://github.com/example/widget.git";

const run = (dir: string, ...args: string[]) => {
	const r = spawnSync("git", ["-C", dir, "-c", "user.email=test@example.com", "-c", "user.name=Test", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8" });
	assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
	return r.stdout.trim();
};
const commit = (dir: string, msg: string) => {
	run(dir, "commit", "-q", "--allow-empty", "-m", msg);
	return run(dir, "rev-parse", "HEAD");
};

/**
 * The cape's upstream (main: one, two; `widget-pr` off one: three) and nosedive's mirror of it under a user dir, laid out
 * as core's cache: bare, `refs/remotes/origin/*`. Returns the shas, the user dir and the upstream (a checkout of it).
 */
function capeRepos() {
	const box = mkdtempSync(join(tmpdir(), "brij-pins-"));
	const up = join(box, "widget");
	spawnSync("git", ["init", "-q", "-b", "main", up]);
	const one = commit(up, "one");
	run(up, "switch", "-q", "-c", "widget-pr");
	const three = commit(up, "three");
	run(up, "switch", "-q", "main");
	const two = commit(up, "two");
	const user = join(box, "user");
	const mirror = join(user, "cache", "github.com", "9ac0f9b4dfc8d559.git");
	mkdirSync(mirror, { recursive: true });
	spawnSync("git", ["init", "-q", "--bare", mirror]);
	run(mirror, "fetch", "-q", up, "+refs/heads/*:refs/remotes/origin/*");
	return { box, up, user, mirror, one, two, three };
}

/** A hero wearing the widget cape at `commit` on `main`. */
function heroPinnedAt(commit: string): string {
	const dir = makeHero();
	mkdirSync(join(dir, ".nosedive", "repos"), { recursive: true });
	writeFileSync(join(dir, "kb", `${ROOT}.md`), `---\nkind: hero\nid: ${ROOT}\nname: team\nlinks:\n  - .nosedive/repos/${CAPE}.md:\n      rel: .cape\n      ref: main\n      commit: ${commit}\n---\n\n# Team\n`);
	writeFileSync(join(dir, ".nosedive", "repos", `${CAPE}.md`), `---\nkind: repo\nid: ${CAPE}\nname: widget\nmeta:\n  remotes:\n    origin: ${ORIGIN}\n---\n`);
	return dir;
}

const capesHtml = (html: string) => html.match(/<section data-testid="hero-capes">[\s\S]*?<\/section>/)?.[0] ?? "";

test("mirrorOf finds a repo's mirror where nosedive-core caches it: host folder, sha256 of the remote's key; null with none", () => {
	const { box, user, mirror } = capeRepos();
	try {
		const env = { NOSEDIVE_USER_DIR: user };
		assert.equal(cacheKey("git@github.com:example/widget.git"), "github.com/example/widget");
		assert.equal(cacheKey("https://someone@GitHub.com/example/widget/"), "github.com/example/widget");
		assert.equal(cacheKey("https://org@dev.azure.com/org/proj/_git/widget"), "dev.azure.com/org/proj/widget");
		assert.equal(cacheKey("git@ssh.dev.azure.com:v3/Org/Proj/widget"), "dev.azure.com/org/proj/widget");
		assert.equal(mirrorOf(ORIGIN, "/hero", null, env), mirror);
		assert.equal(mirrorOf("git@github.com:example/widget.git", "/hero", null, env), mirror, "ssh and https share one mirror");
		assert.equal(mirrorOf("https://github.com/example/other.git", "/hero", null, env), null, "no mirror: null");
		mkdirSync(join(user, "cache", `${CAPE}.git`));
		assert.equal(mirrorOf("https://github.com/example/other.git", "/hero", CAPE, env), join(user, "cache", `${CAPE}.git`), "core's legacy cache by repo id");
		mkdirSync(join(user, "outside.git"));
		assert.equal(mirrorOf("https://github.com/example/other.git", "/hero", "../outside", env), null, "an id that isn't a uuid names no legacy cache, so it can't reach outside cache/");
		assert.equal(commitUrl(ORIGIN, "abc"), "https://github.com/example/widget/commit/abc");
		assert.equal(commitUrl("https://org@dev.azure.com/org/proj/_git/widget", "abc"), "https://dev.azure.com/org/proj/_git/widget/commit/abc");
		assert.equal(commitUrl("/some/path", "abc"), null);
		assert.equal(prSearchUrl(ORIGIN, "abc"), "https://github.com/example/widget/pulls?q=is%3Apr%20abc");
	} finally {
		rmSync(box, { recursive: true, force: true });
	}
});

test("/hero: a cape pinned at main's tip shows main @ its sha and no flag", () => {
	const { box, user, two } = capeRepos();
	const dir = heroPinnedAt(two);
	try {
		const f = heroFacts(dir, null, { env: { NOSEDIVE_USER_DIR: user } });
		assert.deepEqual(f.capes.map((c) => [c.name, c.ref, c.pin]), [["widget", "main", { at: "tip" }]]);
		const html = capesHtml(heroPage(f));
		assert.ok(html.includes(`>main @ ${two.slice(0, 7)}<`), html);
		assert.ok(!html.includes("hero-cape-flag") && !html.includes("hero-cape-serving") && !html.includes("hero-cape-unchecked"), html);
	} finally {
		rmSync(dir, { recursive: true, force: true });
		rmSync(box, { recursive: true, force: true });
	}
});

test("/hero: a cape pinned one commit back on main says 1 behind; a fetch that moves main moves the count", () => {
	const { box, up, user, mirror, one } = capeRepos();
	const dir = heroPinnedAt(one);
	try {
		const env = { NOSEDIVE_USER_DIR: user };
		const f = heroFacts(dir, null, { env });
		assert.deepEqual(f.capes[0]!.pin, { at: "behind", behind: 1 });
		const html = capesHtml(heroPage(f));
		assert.ok(html.includes(`>main @ ${one.slice(0, 7)}<`) && /data-testid="hero-cape-flag"[^>]*>1 behind</.test(html), html);
		commit(up, "four");
		run(mirror, "fetch", "-q", up, "+refs/heads/*:refs/remotes/origin/*");
		assert.deepEqual(heroFacts(dir, null, { env }).capes[0]!.pin, { at: "behind", behind: 2 }, "the cached answer is dropped once the mirror is fetched");
	} finally {
		rmSync(dir, { recursive: true, force: true });
		rmSync(box, { recursive: true, force: true });
	}
});

test("/hero: a cape pinned to a PR head off main says off main, linking the commit and its PR, naming the branch", () => {
	const { box, user, three } = capeRepos();
	const dir = heroPinnedAt(three);
	try {
		const f = heroFacts(dir, null, { env: { NOSEDIVE_USER_DIR: user } });
		assert.deepEqual(f.capes[0]!.pin, { at: "off", branches: ["widget-pr"] });
		const html = capesHtml(heroPage(f));
		assert.ok(/data-testid="hero-cape-flag"[^>]*>off main</.test(html), html);
		assert.ok(html.includes(`href="https://github.com/example/widget/commit/${three}"`), "the commit, linked");
		assert.ok(html.includes(`href="https://github.com/example/widget/pulls?q=is%3Apr%20${three}"`), "its PR, linked");
		assert.ok(html.includes("<code>widget-pr</code>"), "the branch whose tip it is");
	} finally {
		rmSync(dir, { recursive: true, force: true });
		rmSync(box, { recursive: true, force: true });
	}
});

test("/hero: with no mirror (or a pin the mirror lacks) a cape shows its ref and short sha, marked unchecked, no flag", () => {
	const { box, user, two } = capeRepos();
	const dir = heroPinnedAt(two);
	const unknown = heroPinnedAt("feedfacefeedfacefeedfacefeedfacefeedface");
	try {
		for (const [hero, env, sha] of [[dir, { NOSEDIVE_USER_DIR: join(box, "nobody") }, two], [unknown, { NOSEDIVE_USER_DIR: user }, "feedfacefeedface"]] as const) {
			const f = heroFacts(hero, null, { env });
			assert.equal(f.capes[0]!.pin, null);
			const html = capesHtml(heroPage(f));
			assert.ok(html.includes(`>main @ ${sha.slice(0, 7)}<`) && !html.includes("hero-cape-flag"), html);
			assert.ok(/data-testid="hero-cape-unchecked"[^>]*>unchecked</.test(html), "a pin brij can't place says so, so a bare pin means main's tip");
		}
	} finally {
		rmSync(dir, { recursive: true, force: true });
		rmSync(unknown, { recursive: true, force: true });
		rmSync(box, { recursive: true, force: true });
	}
});

test("/hero: a brij run from a checkout off the hero's pin says what it serves on its cape; at the pin it says nothing", () => {
	const { box, user, up, one, three } = capeRepos();
	const dir = heroPinnedAt(one);
	try {
		run(up, "remote", "add", "origin", "git@github.com:example/widget.git");
		run(up, "switch", "-q", "widget-pr");
		const serving = servingOf(up);
		assert.deepEqual(serving, { branch: "widget-pr", sha: three, origin: "git@github.com:example/widget.git" });
		assert.equal(servingOf(join(box, "user")), null, "not a checkout's top: nothing");
		const f = heroFacts(dir, null, { env: { NOSEDIVE_USER_DIR: user }, serving });
		assert.deepEqual(f.capes[0]!.serving, { branch: "widget-pr", sha: three });
		const html = capesHtml(heroPage(f));
		assert.ok(/data-testid="hero-cape-serving"[^>]*>serving <code>widget-pr<\/code> @ <code>[0-9a-f]{7}<\/code></.test(html) && html.includes(`<code>${three.slice(0, 7)}</code>`), html);
		run(up, "switch", "-q", "--detach", one);
		const atPin = heroFacts(dir, null, { env: { NOSEDIVE_USER_DIR: user }, serving: servingOf(up) });
		assert.equal(atPin.capes[0]!.serving, null, "serving the pin: nothing to say");
	} finally {
		rmSync(dir, { recursive: true, force: true });
		rmSync(box, { recursive: true, force: true });
	}
});
