import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { difitArgs, heroDifits, isDifit, listeners, runningDifits } from "./difit.ts";

// Dan Stace, 2026-12-10: "can we add something to /home that shows outstanding diffs. maybe in waiting on you?"

test("isDifit knows difit itself, run by node or as its bin, not npx or a shell naming it", () => {
	assert.ok(isDifit(["/usr/bin/node", "/home/u/.npm/_npx/x/node_modules/.bin/difit", "HEAD", "main"]));
	assert.ok(isDifit(["difit", "HEAD"]));
	assert.ok(!isDifit(["npx", "-y", "difit", "HEAD"]), "the npx wrapper: its node child serves");
	assert.ok(!isDifit(["npm", "exec", "difit", "HEAD"]));
	assert.ok(!isDifit(["/bin/bash", "-c", "npx difit HEAD"]));
	assert.deepEqual(difitArgs(["node", "/x/.bin/difit", "HEAD", "origin/main", "--merge-base", "--no-open", "--keep-alive", "--port", "4968"]), ["HEAD", "origin/main", "--merge-base"]);
});

test("listeners reads loopback and wildcard LISTEN sockets by inode, not other states or addresses", () => {
	const text = [
		"  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode",
		"   0: 0100007F:1366 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 111 1",
		"   1: 0100007F:1367 0100007F:9999 01 00000000:00000000 00:00000000 00000000  1000        0 222 1",
		"   2: 0A00000A:1368 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 333 1",
	].join("\n");
	assert.deepEqual([...listeners(text)], [["111", 4966]]);
});

test("runningDifits finds each difit's work tree and port in /proc; heroDifits keeps the hero's worktrees'", () => {
	const proc = mkdtempSync(join(tmpdir(), "brij-proc-"));
	const hero = mkdtempSync(join(tmpdir(), "brij-hero-"));
	const other = mkdtempSync(join(tmpdir(), "brij-other-"));
	try {
		mkdirSync(join(proc, "net"));
		writeFileSync(join(proc, "net", "tcp"), "header\n   0: 0100007F:1366 00000000:0000 0A 0 0 0 1000 0 111 1\n   1: 0100007F:1367 00000000:0000 0A 0 0 0 1000 0 222 1\n");
		const pid = (n: number, argv: string[], cwd: string, sockets: string[]) => {
			mkdirSync(join(proc, String(n), "fd"), { recursive: true });
			writeFileSync(join(proc, String(n), "cmdline"), `${argv.join("\0")}\0`);
			symlinkSync(cwd, join(proc, String(n), "cwd"));
			sockets.forEach((s, i) => symlinkSync(`socket:[${s}]`, join(proc, String(n), "fd", String(i + 3))));
		};
		mkdirSync(join(hero, ".nosedive", "local", "feats", "f1"), { recursive: true });
		pid(10, ["node", "/n/.bin/difit", "HEAD", "origin/main", "--port", "4966"], join(hero, ".nosedive", "local", "feats", "f1"), ["111"]);
		pid(11, ["node", "/n/.bin/difit", "HEAD"], other, ["222"]);
		pid(12, ["npx", "-y", "difit", "HEAD"], hero, []);
		const all = runningDifits(proc);
		assert.deepEqual(all.map((d) => [d.pid, d.port, d.args]), [[10, 4966, ["HEAD", "origin/main"]], [11, 4967, ["HEAD"]]].sort((a, b) => String(all.find((x) => x.pid === a[0])!.cwd).localeCompare(String(all.find((x) => x.pid === b[0])!.cwd))));
		assert.deepEqual(heroDifits(hero, [], all).map((d) => d.port), [4966], "under the hero's checkout (its feat worktrees)");
		assert.deepEqual(heroDifits(hero, [other], all).map((d) => d.port).sort(), [4966, 4967], "or in one of its worktrees");
		assert.deepEqual(runningDifits(join(proc, "missing")), [], "no /proc: none");
	} finally {
		for (const d of [proc, hero, other]) rmSync(d, { recursive: true, force: true });
	}
});
