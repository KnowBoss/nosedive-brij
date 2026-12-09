import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { test } from "node:test";
import { holderFile } from "../lib/brij/server.ts";
import { makeHero, runImpl } from "../lib/brij/test-hero.ts";
import { ie7fce899137558dcbcc27fdb884b83f1 as stop } from "./ie7fce899137558dcbcc27fdb884b83f1.ts";

test("stop with no brij running says so; a stale record is removed", async () => {
	const hero = makeHero();
	try {
		assert.deepEqual((await runImpl(stop, hero)).json, { ok: true, stopped: false, running: false, why: "brij isn't running for this hero" });
		const dead = Number(spawnSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"], { encoding: "utf8" }).stdout);
		mkdirSync(dirname(holderFile(hero)), { recursive: true });
		writeFileSync(holderFile(hero), JSON.stringify({ pid: dead, port: 47001, since: "2026-12-09", version: null }));
		const r = await runImpl(stop, hero);
		assert.deepEqual([r.json.stopped, r.json.stale], [false, dead]);
		assert.equal(existsSync(holderFile(hero)), false);
	} finally {
		rmSync(hero, { recursive: true, force: true });
	}
});
