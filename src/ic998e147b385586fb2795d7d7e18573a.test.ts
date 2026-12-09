import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { test } from "node:test";
import { holderFile, readHolder } from "../lib/brij/server.ts";
import { gone, makeHero, SERVE_MAIN } from "../lib/brij/test-hero.ts";

/** Runs `brij:serve --foreground` (serve-main.ts) in a hero and resolves with its first JSON line and the process. */
function foreground(hero: string) {
	const p = spawn(process.execPath, [SERVE_MAIN, "--port", "0"], { cwd: hero, stdio: ["ignore", "pipe", "pipe"] });
	const line = new Promise<Record<string, any>>((done, fail) => {
		let text = "";
		const timer = setTimeout(() => fail(new Error(`no line: ${text}`)), 15000);
		p.stdout.on("data", (d) => {
			text += d;
			const l = text.split("\n").find((x) => x.startsWith("{"));
			if (l) {
				clearTimeout(timer);
				done(JSON.parse(l));
			}
		});
	});
	const exited = new Promise<number | null>((done) => p.on("exit", (code) => done(code)));
	return { p, line, exited };
}

test("serve --foreground runs in this process until SIGTERM, printing its link once it listens", async () => {
	const hero = makeHero();
	const a = foreground(hero);
	try {
		const info = await a.line;
		assert.equal(info.ok, true);
		assert.equal(info.pid, a.p.pid);
		assert.match(info.url, /^http:\/\/localhost:\d+\/\?t=[A-Za-z0-9_-]{32,}$/);
		assert.equal(readHolder(hero)!.pid, a.p.pid);
		// A second one refuses while the first holds the hero, in JSON, exit 1.
		const b = foreground(hero);
		const refused = await b.line;
		assert.deepEqual([refused.ok, refused.code], [false, "taken"]);
		assert.equal(await b.exited, 1);
		a.p.kill("SIGTERM");
		assert.equal(await a.exited, 0, "a clean stop");
		assert.ok(await gone(a.p.pid!));
		assert.equal(existsSync(holderFile(hero)), false, "its record goes with it");
	} finally {
		a.p.kill();
		rmSync(hero, { recursive: true, force: true });
	}
});
