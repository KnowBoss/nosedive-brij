import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { type KatyLaunch, pilotOf, refusedWait, startKaty } from "./katy.ts";
import { pidAlive } from "./hero.ts";
import { gone, makeHero, SERVE_MAIN, until } from "./test-hero.ts";

// brij's katy:rpc behind a launcher's layers, as `npx -y nosedive@dev katy:rpc` runs it (node, then `sh -c`, then katy's
// node): a plain kill of the child brij spawned reaches only the first layer, and a katy:rpc left running holds brij's
// slot, so the next brij is refused (rpc-running). These stand in for katy: an rpc that never ends on its own.

const POSIX = process.platform !== "win32";

/**
 * A stand-in katy:rpc behind `sh -c` (a layer that stays: the command isn't its last): writes its pid to `pidFile`, sends
 * `ready`, and keeps running after its stdin ends, as a katy:rpc busy with something does. With `refusals`, its first
 * that many runs are refused `rpc-running` instead, then it serves.
 */
function stubRpc(dir: string, refusals = 0): { launch: KatyLaunch; pidFile: string; runs: () => number } {
	const pidFile = join(dir, "rpc.pid");
	const count = join(dir, "runs");
	const stub = join(dir, "rpc-stub.mjs");
	writeFileSync(
		stub,
		`import { readFileSync, writeFileSync } from "node:fs";
let runs = 0;
try { runs = Number(readFileSync(${JSON.stringify(count)}, "utf8")); } catch {}
writeFileSync(${JSON.stringify(count)}, String(runs + 1));
if (runs < ${refusals}) {
	process.stdout.write(JSON.stringify({ event: "refused", code: "rpc-running", error: "brij already runs katy:rpc (pid 4242): one per app. Use that one, or stop it first." }) + "\\n");
	process.exit(1);
}
writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
process.stdout.write(JSON.stringify({ event: "ready", protocol: "katy-rpc", version: "1.0.0", katy: { state: "disconnected" } }) + "\\n");
process.stdin.resume();
setInterval(() => {}, 1000);
`,
	);
	return {
		launch: { command: "sh", args: ["-c", `"${process.execPath}" "${stub}" "$@"; exit $?`, "sh"] },
		pidFile,
		runs: () => (existsSync(count) ? Number(readFileSync(count, "utf8")) : 0),
	};
}

const rpcPid = async (pidFile: string) => Number(await until(() => (existsSync(pidFile) ? readFileSync(pidFile, "utf8") : ""), (v) => /^\d+$/.test(v), 10_000, "the rpc's pid"));

test("stop ends katy:rpc's whole process group, the launcher's layers and the rpc behind them", { skip: !POSIX }, async () => {
	const dir = mkdtempSync(join(tmpdir(), "brij-katy-"));
	const stub = stubRpc(dir);
	const katy = startKaty(dir, { launch: stub.launch });
	let pid = 0;
	try {
		await until(() => katy.link().state, (s) => s === "ready", 10_000, "ready");
		pid = await rpcPid(stub.pidFile);
		assert.notEqual(pid, katy.pid(), "the rpc runs behind a layer of its launcher");
		await katy.stop(100);
		assert.ok(await gone(pid, 5000), "the rpc behind the launcher is gone too");
	} finally {
		if (pid && pidAlive(pid)) process.kill(pid, "SIGKILL");
		rmSync(dir, { recursive: true, force: true });
	}
});

test("SIGTERM to brij stops its katy:rpc behind a launcher's layers before brij exits; the next brij gets katy", { skip: !POSIX }, async () => {
	const hero = makeHero();
	const dir = mkdtempSync(join(tmpdir(), "brij-katy-"));
	const stub = stubRpc(dir);
	const env = { ...process.env, BRIJ_KATY_RPC: JSON.stringify([stub.launch.command, ...stub.launch.args]) };
	let pid = 0;
	const serveOnce = () => {
		const p = spawn(process.execPath, [SERVE_MAIN, "--port", "0"], { cwd: hero, env, stdio: ["ignore", "pipe", "pipe"] });
		const exited = new Promise<number | null>((done) => p.on("exit", (code) => done(code)));
		return { p, exited };
	};
	const first = serveOnce();
	try {
		pid = await rpcPid(stub.pidFile);
		rmSync(stub.pidFile);
		const signalled = Date.now();
		first.p.kill("SIGTERM");
		assert.equal(await first.exited, 0, "a clean stop");
		assert.ok(Date.now() - signalled < 15_000, "brij exits once its rpc's group is stopped (8 s on), not when its calls time out");
		assert.equal(pidAlive(pid), false, "brij's katy:rpc is gone once brij exited");
		const second = serveOnce();
		try {
			const next = await rpcPid(stub.pidFile);
			assert.notEqual(next, pid);
			second.p.kill("SIGTERM");
			assert.equal(await second.exited, 0);
			assert.equal(pidAlive(next), false);
		} finally {
			second.p.kill("SIGKILL");
		}
	} finally {
		first.p.kill("SIGKILL");
		if (pid && pidAlive(pid)) process.kill(pid, "SIGKILL");
		rmSync(hero, { recursive: true, force: true });
		rmSync(dir, { recursive: true, force: true });
	}
});

test("refused rpc-running (the last brij's rpc still holds the slot), brij tries again in a second or two, not 30 s", { skip: !POSIX }, async () => {
	const dir = mkdtempSync(join(tmpdir(), "brij-katy-"));
	const stub = stubRpc(dir, 2);
	const links: string[] = [];
	const katy = startKaty(dir, { launch: stub.launch, onLink: (l) => links.push(l.state) });
	let pid = 0;
	try {
		const started = Date.now();
		await until(() => katy.link().state, (s) => s === "ready", 8000, "ready after two refusals");
		assert.ok(Date.now() - started < 8000);
		assert.equal(stub.runs(), 3, "refused twice, served the third time");
		assert.ok(!links.includes("refused"), `waiting on a slot is starting, not refused: ${links.join(", ")}`);
		pid = await rpcPid(stub.pidFile);
		await katy.stop(100);
	} finally {
		if (pid && pidAlive(pid)) process.kill(pid, "SIGKILL");
		rmSync(dir, { recursive: true, force: true });
	}
});

test("refused rpc-running for longer than the retry window (another brij's rpc holds the slot for good), brij says refused and waits 30 s", { skip: !POSIX }, async () => {
	const dir = mkdtempSync(join(tmpdir(), "brij-katy-"));
	const stub = stubRpc(dir, 1000);
	const links: string[] = [];
	const katy = startKaty(dir, { launch: stub.launch, onLink: (l) => links.push(l.state), refusedRetryMs: 1500 });
	try {
		const link = await until(() => katy.link(), (l) => l.state === "refused", 8000, "refused once the window is past");
		assert.match(link.why!, /katy refused brij \(rpc-running\)/);
		assert.ok(links.includes("starting"), "starting while it retried");
		const runs = stub.runs();
		assert.equal(runs, 3, "refused at 0, 1 and 3 s: past 1.5 s, it stops retrying in seconds");
		await new Promise((r) => setTimeout(r, 3000));
		assert.equal(stub.runs(), runs, "no launch every few seconds now: the next is 30 s on");
		await assert.rejects(katy.call("efforts"), (e: Error & { code?: string }) => e.code === "no-katy", "a call fails at once, as for any refusal");
	} finally {
		await katy.stop(0);
		rmSync(dir, { recursive: true, force: true });
	}
});

test("refusedWait: 1, 2, 4, then every 5 s for rpc-running; other refusals keep the long wait", () => {
	assert.deepEqual([1, 2, 3, 4, 5, 9].map((n) => refusedWait("rpc-running", n)), [1000, 2000, 4000, 5000, 5000, 5000]);
	assert.equal(refusedWait("version", 1), null);
	assert.equal(refusedWait(null, 1), null);
});

test("the pilot's presence from katy: Stop's wind-down (katy-rpc 1.26.37) only when katy sent a well-formed one", () => {
	assert.deepEqual(pilotOf({ event: "presence", presence: "stop", since: "a", by: "test-pilot", from: "here" }), { presence: "stop", since: "a", by: "test-pilot", from: "here" }, "an older katy: as before");
	assert.deepEqual(pilotOf({ presence: "stop", since: "a", by: "p", windDown: { state: "winding-down", thread: "t-1", since: "a", stop: "s", reported: ["ada-voss", 3], safeAt: null } }).windDown, { state: "winding-down", thread: "t-1", reported: ["ada-voss"], safeAt: null });
	assert.deepEqual(pilotOf({ presence: "stop", windDown: { state: "safe", thread: "t-1", safeAt: "b" } }).windDown, { state: "safe", thread: "t-1", reported: [], safeAt: "b" });
	assert.equal(pilotOf({ presence: "stop", windDown: { state: "done", thread: "t-1" } }).windDown, undefined);
	assert.equal(pilotOf({ presence: "stop", windDown: { state: "safe", thread: 'x"]{}' } }).windDown, undefined, "only a thread id");
});

test("the pilot's presence from katy: Ship / Tidy / Rest labels (katy-rpc 1.26.51) only when katy sent all three well formed", () => {
	const labels = { here: { name: "Ship", meaning: "builds and lands" }, away: { name: "Tidy", meaning: "low-risk work only" }, stop: { name: "Rest", meaning: "winds down" } };
	assert.deepEqual(pilotOf({ event: "presence", presence: "away", since: "a", by: "p", from: "here", labels }), { presence: "away", since: "a", by: "p", from: "here", labels }, "the stored value as it was, with katy's labels");
	assert.equal(pilotOf({ presence: "away" }).labels, undefined, "an older katy sends none");
	assert.equal(pilotOf({ presence: "away", labels: { ...labels, stop: { name: "Rest" } } }).labels, undefined, "a meaning missing");
	assert.equal(pilotOf({ presence: "away", labels: { here: labels.here, away: labels.away } }).labels, undefined, "a state missing");
	assert.equal(pilotOf({ presence: "away", labels: "Ship" }).labels, undefined);
	assert.equal(pilotOf({ presence: "away", labels: { ...labels, here: { name: "x".repeat(99), meaning: " m " } } }).labels!.here.name.length, 24, "names cut short, meanings trimmed");
});
