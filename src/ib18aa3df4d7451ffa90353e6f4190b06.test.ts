import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { test } from "node:test";
import { holderFile, tokenFile } from "../lib/brij/server.ts";
import { makeHero, runImpl } from "../lib/brij/test-hero.ts";
import { ib18aa3df4d7451ffa90353e6f4190b06 as status } from "./ib18aa3df4d7451ffa90353e6f4190b06.ts";

test("status: not running, a stale record named, or the running brij's link from serve.json and the token", async () => {
	const hero = makeHero();
	try {
		assert.deepEqual((await runImpl(status, hero)).json, { ok: true, running: false });
		const dead = Number(spawnSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"], { encoding: "utf8" }).stdout);
		mkdirSync(dirname(holderFile(hero)), { recursive: true });
		writeFileSync(holderFile(hero), JSON.stringify({ pid: dead, port: 47001, since: "2026-12-09", version: null }));
		assert.deepEqual((await runImpl(status, hero)).json, { ok: true, running: false, stale: dead });
		writeFileSync(holderFile(hero), JSON.stringify({ pid: process.pid, port: 47001, since: "2026-12-09", version: "abc1234" }));
		writeFileSync(tokenFile(hero), `${"T".repeat(32)}\n`);
		assert.deepEqual((await runImpl(status, hero)).json, { ok: true, running: true, url: `http://localhost:47001/?t=${"T".repeat(32)}`, port: 47001, pid: process.pid, since: "2026-12-09", version: "abc1234" });
	} finally {
		rmSync(hero, { recursive: true, force: true });
	}
});
