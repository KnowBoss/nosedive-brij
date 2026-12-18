import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ROSTER_COALESCE_MS, rosterFeed, rosterFile, watchRoster } from "./roster-live.ts";
import { until } from "./test-hero.ts";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("brij's roster watch counts katy's roster files only: the local config, started.json, agents.json, a worktree's own config", () => {
	assert.equal(rosterFile("local", "config.yaml"), true);
	assert.equal(rosterFile("local", "brij"), false, "brij's own folder");
	assert.equal(rosterFile("local", "config.yaml.lock"), false, "katy's lock, not the write");
	assert.equal(rosterFile("katy", "started.json"), true);
	assert.equal(rosterFile("katy", "agents.json"), true);
	assert.equal(rosterFile("katy", "started.json.123.tmp"), false, "the temp file, before its rename");
	assert.equal(rosterFile("katy", "started.json.lock"), false);
	assert.equal(rosterFile("katy", "log.jsonl"), false, "the conversation");
	assert.equal(rosterFile("worktrees", "wt-a/config.worktree"), true);
	assert.equal(rosterFile("worktrees", "wt-a\\config.worktree"), true, "Windows separators");
	assert.equal(rosterFile("worktrees", "wt-a"), true, "a worktree coming or going");
	assert.equal(rosterFile("worktrees", "wt-a/index"), false, "git work in it");
	assert.equal(rosterFile("worktrees", "wt-a/logs/HEAD"), false);
	assert.equal(rosterFile("katy", null), false);
});

test("brij's roster feed coalesces a burst into one read, folds a change during a read into one more, and sends only a pool that changed", async () => {
	assert.equal(ROSTER_COALESCE_MS, 500, "one redraw per 500 ms at most");
	// The pool each read answers, by its number; a held read waits for its release.
	const pools: Record<number, { agents: string[] }> = { 1: { agents: ["ada-voss idle"] }, 2: { agents: ["ada-voss idle"] }, 3: { agents: ["ada-voss busy"] }, 4: { agents: ["ada-voss busy", "bo-reed busy"] }, 5: { agents: ["ada-voss idle", "bo-reed idle"] } };
	let reads = 0;
	let hold: (() => void) | null = null;
	const sent: unknown[] = [];
	let wanted = true;
	const feed = rosterFeed({
		read: async () => {
			const n = ++reads;
			if (hold !== null) await new Promise<void>((ok) => (hold = ok));
			return pools[n]!;
		},
		send: (p) => sent.push(p),
		wanted: () => wanted,
		ms: 40,
	});
	try {
		// A burst (a placement writes several keys): one read, one event.
		for (let i = 0; i < 10; i++) feed.poke();
		await until(() => reads, (n) => n === 1, 2000, "one read");
		await wait(120);
		assert.equal(reads, 1, "ten changes in a burst: one read");
		assert.deepEqual(sent, [{ agents: ["ada-voss idle"] }]);
		// The same pool again (katy wrote, nothing a page shows changed): no event.
		feed.poke();
		await until(() => reads, (n) => n === 2, 2000, "the second read");
		await wait(60);
		assert.equal(sent.length, 1, "an unchanged pool isn't sent again");
		// Changes while a read runs: one more read after it, not one each.
		hold = () => {};
		feed.poke();
		await until(() => reads, (n) => n === 3, 2000, "a slow read");
		feed.poke();
		feed.poke();
		feed.poke();
		const release = hold as () => void;
		hold = null;
		release();
		await until(() => sent.length, (n) => n === 3, 2000, "the read after the slow one");
		await wait(120);
		assert.equal(reads, 4, "three changes during a read: one more read");
		assert.deepEqual(sent.slice(1), [{ agents: ["ada-voss busy"] }, { agents: ["ada-voss busy", "bo-reed busy"] }]);
		// A change: sent, whatever one page loaded meanwhile (the feed knows only its last broadcast, so another tab's
		// /katy load reading the new pool first can't hold it back from the pages still showing the old one).
		assert.equal("seen" in feed, false, "no way for a load to mark a pool sent");
		feed.poke();
		await until(() => sent.length, (n) => n === 4, 2000, "the change after a load");
		assert.deepEqual(sent[3], pools[5]);
		// No page open (or katy not serving): no read at all.
		wanted = false;
		feed.poke();
		await wait(120);
		assert.equal(reads, 5, "nobody to show it to: katy isn't asked");
	} finally {
		feed.stop();
	}
});

test("brij's roster watch fires on katy's writes (a rename into started.json, the local config, a worktree's own config), not on others", async () => {
	const dir = mkdtempSync(join(tmpdir(), "brij-roster-"));
	spawnSync("git", ["init", "-q", "-b", "main", dir]);
	mkdirSync(join(dir, ".nosedive", "local"), { recursive: true });
	let pokes = 0;
	const w = watchRoster(dir, () => pokes++);
	try {
		const fired = async (what: string, act: () => void) => {
			const before = pokes;
			act();
			await until(() => pokes, (n) => n > before, 3000, what);
		};
		const quiet = async (what: string, act: () => void) => {
			const before = pokes;
			act();
			await wait(250);
			assert.equal(pokes, before, what);
		};
		await quiet("brij's own files are no roster change", () => writeFileSync(join(dir, ".nosedive", "local", "notes.md"), "x"));
		// katy's folder made after brij started is watched from then on.
		mkdirSync(join(dir, ".nosedive", "local", "katy"));
		await wait(150);
		await fired("started.json, written through a temp file renamed into place", () => {
			writeFileSync(join(dir, ".nosedive", "local", "katy", "started.json.1.tmp"), "{}");
			renameSync(join(dir, ".nosedive", "local", "katy", "started.json.1.tmp"), join(dir, ".nosedive", "local", "katy", "started.json"));
		});
		await fired("agents.json", () => writeFileSync(join(dir, ".nosedive", "local", "katy", "agents.json"), "{}"));
		await fired("the roster's names", () => writeFileSync(join(dir, ".nosedive", "local", "config.yaml"), "katy:\n  subagents: [ada-voss]\n"));
		// The hero's first worktree, made after brij started: its folder is watched from then on.
		await fired("the first worktree", () => mkdirSync(join(dir, ".git", "worktrees", "wt-a"), { recursive: true }));
		await wait(150);
		await fired("a hero worktree's own config", () => writeFileSync(join(dir, ".git", "worktrees", "wt-a", "config.worktree"), "[nosedive]\n\tagent = ada-voss\n"));
		await quiet("git's work in a worktree is no roster change", () => writeFileSync(join(dir, ".git", "worktrees", "wt-a", "index"), "x"));
		w.close();
		await quiet("closed: no more", () => writeFileSync(join(dir, ".nosedive", "local", "katy", "started.json"), "{}"));
	} finally {
		w.close();
		rmSync(dir, { recursive: true, force: true });
	}
});
