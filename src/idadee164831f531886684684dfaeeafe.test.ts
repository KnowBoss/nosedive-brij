import assert from "node:assert/strict";
import { existsSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { test } from "node:test";
import { pidAlive } from "../lib/brij/hero.ts";
import { start } from "../lib/brij/cli.ts";
import { holderFile, readHolder } from "../lib/brij/server.ts";
import { call, gone, mainLaunch, makeHero, runImpl } from "../lib/brij/test-hero.ts";
import { idadee164831f531886684684dfaeeafe as serve } from "./idadee164831f531886684684dfaeeafe.ts";
import { ie7fce899137558dcbcc27fdb884b83f1 as stop } from "./ie7fce899137558dcbcc27fdb884b83f1.ts";
import { ib18aa3df4d7451ffa90353e6f4190b06 as status } from "./ib18aa3df4d7451ffa90353e6f4190b06.ts";

test("serve starts brij detached and prints its link; it keeps running alone until brij:stop", async () => {
	const hero = makeHero();
	let pid = 0;
	try {
		const started = await start(hero, { launch: mainLaunch() });
		pid = Number(started.pid);
		assert.equal(started.running, true);
		assert.equal(started.started, true);
		assert.notEqual(pid, process.pid, "its own process");
		assert.ok(pidAlive(pid));
		const port = Number(started.port);
		const token = String(started.url).match(/\?t=(.+)$/)![1]!;
		assert.equal(started.url, `http://localhost:${port}/?t=${token}`);
		assert.equal((await call(port, "GET", "/api/state", { "x-brij-token": token })).status, 200, "it serves");
		assert.equal(readHolder(hero)!.pid, pid, "serve.json names it");

		const again = await runImpl(serve, hero);
		assert.deepEqual([again.failed, again.json.ok, again.json.started, again.json.pid, again.json.url], [false, true, false, pid, started.url], "one runs already: no second one, the same link");
		const st = await runImpl(status, hero);
		assert.deepEqual([st.json.ok, st.json.running, st.json.pid, st.json.port, st.json.url], [true, true, pid, port, started.url]);

		const stopped = await runImpl(stop, hero);
		assert.deepEqual([stopped.json.ok, stopped.json.stopped, stopped.json.pid], [true, true, pid]);
		assert.ok(await gone(pid), "it exited");
		assert.equal(existsSync(holderFile(hero)), false, "and removed its record");
		assert.deepEqual((await runImpl(status, hero)).json, { ok: true, running: false });
	} finally {
		if (pid && pidAlive(pid)) process.kill(pid);
		rmSync(hero, { recursive: true, force: true });
	}
});

test("serve says why brij didn't start: a taken port, or a --port that isn't one", async () => {
	const hero = makeHero();
	const blocker = createServer();
	await new Promise<void>((ok) => blocker.listen(0, "127.0.0.1", ok));
	const port = (blocker.address() as { port: number }).port;
	try {
		await assert.rejects(start(hero, { launch: mainLaunch(port) }), (e: Error & { code?: string }) => e.code === "port-taken" && e.message.includes(`port ${port} is taken`));
		assert.equal(existsSync(holderFile(hero)), false);
		const bad = await runImpl(serve, hero, { port: "eighty" });
		assert.deepEqual([bad.failed, bad.json.ok, bad.json.code], [true, false, "invalid"]);
	} finally {
		blocker.close();
		rmSync(hero, { recursive: true, force: true });
	}
});

test("serve refuses outside a seeded hero, in JSON", async () => {
	const { mkdtempSync } = await import("node:fs");
	const { tmpdir } = await import("node:os");
	const { join } = await import("node:path");
	const dir = mkdtempSync(join(tmpdir(), "brij-nohero-"));
	try {
		const r = await runImpl(serve, dir);
		assert.deepEqual([r.failed, r.json.ok, r.json.code], [true, false, "no-hero"]);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
