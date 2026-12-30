import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { BUSY_BUDGET_MS, BUSY_NOTE, BUSY_RETRY_MS, BUSY_TICKS_NOTED, busyTicks, busyWait, isBusy, type KatyLaunch, pilotOf, refusedWait, startKaty } from "./katy.ts";
import { BrijError, pidAlive } from "./hero.ts";
import { ctxFor, type Mount, mountNosedive } from "./mount.ts";
import { gone, katyClient, katyDir, katyLaunch, makeHero, SERVE_MAIN, until } from "./test-hero.ts";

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

/**
 * A stand-in katy:rpc that answers: its first `busy` calls are refused as katy refuses them while another process holds
 * its log lock (`busy`, 503), then `tell` is stored once per key (katy's idempotency), `fire` is refused 409 `busy` (an
 * agent at work: no lock, so no retry). Every request it got is a line in `log`. With `refuseAfterMs`, each busy refusal
 * comes that long after the call, as katy's writer waits on the lock before it refuses.
 */
function answeringRpc(dir: string, busy: number, refuseAfterMs = 0, version = "1.0.0"): { launch: KatyLaunch; got: () => { method: string; params: Record<string, unknown> }[]; stored: () => string[] } {
	const log = join(dir, "got.jsonl");
	const store = join(dir, "stored.jsonl");
	const stub = join(dir, "rpc-answers.mjs");
	writeFileSync(
		stub,
		`import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";
let refused = 0;
const keys = new Set();
const out = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
out({ event: "ready", protocol: "katy-rpc", version: ${JSON.stringify(version)}, katy: { state: "disconnected" } });
createInterface({ input: process.stdin }).on("line", (line) => {
	const m = JSON.parse(line);
	appendFileSync(${JSON.stringify(log)}, JSON.stringify({ method: m.method, params: m.params }) + "\\n");
	if (m.method === "fire") return out({ id: m.id, ok: false, error: "ada-voss is busy until its subagent stops.", code: "busy", status: 409 });
	if (refused < ${busy}) {
		refused++;
		const no = () => out({ id: m.id, ok: false, error: "Katy's log is locked by another process; try again.", code: "busy", status: 503 });
		return ${refuseAfterMs} ? void setTimeout(no, ${refuseAfterMs}) : no();
	}
	if (m.method === "tell") {
		const duplicate = keys.has(m.params.key);
		if (!duplicate) { keys.add(m.params.key); appendFileSync(${JSON.stringify(store)}, m.params.key + "\\n"); }
		return out({ id: m.id, ok: true, result: { id: "m-1", ...(duplicate ? { duplicate: true } : {}) } });
	}
	out({ id: m.id, ok: true, result: { messages: [] } });
});
`,
	);
	const lines = (f: string) => (existsSync(f) ? readFileSync(f, "utf8").split("\n").filter(Boolean) : []);
	return { launch: { command: process.execPath, args: [stub] }, got: () => lines(log).map((l) => JSON.parse(l)), stored: () => lines(store) };
}

test("katy busy (its log lock held), then free: brij retries quietly with the same key, and katy stores the write once", async () => {
	const dir = mkdtempSync(join(tmpdir(), "brij-katy-"));
	const rpc = answeringRpc(dir, 3);
	const katy = startKaty(dir, { launch: rpc.launch, busyRetryMs: [5, 5, 5, 5, 5] });
	try {
		const r = await katy.call("tell", { text: "hello", pilot: "test-pilot" });
		assert.equal(r.id, "m-1", "the write went through: no error for the page to toast");
		const tells = rpc.got().filter((g) => g.method === "tell");
		assert.equal(tells.length, 4, "three busy refusals, then the one that took");
		assert.match(String(tells[0]!.params.key), /^brij-/, "brij gave the write its key");
		assert.ok(tells.every((g) => g.params.key === tells[0]!.params.key), "every retry reuses the first try's key");
		assert.deepEqual(rpc.stored(), [tells[0]!.params.key], "one write stored");
		// A caller's own key (the page's idem) is kept across retries too.
		const dir2 = mkdtempSync(join(tmpdir(), "brij-katy-"));
		const again = answeringRpc(dir2, 2);
		const k2 = startKaty(dir2, { launch: again.launch, busyRetryMs: [5, 5] });
		try {
			await k2.call("tell", { text: "hi", key: "page-idem-1" });
			assert.deepEqual(again.got().map((g) => g.params.key), ["page-idem-1", "page-idem-1", "page-idem-1"]);
			assert.deepEqual(again.stored(), ["page-idem-1"]);
		} finally {
			await k2.stop(0);
			rmSync(dir2, { recursive: true, force: true });
		}
	} finally {
		await katy.stop(0);
		rmSync(dir, { recursive: true, force: true });
	}
});

test("katy busy through every retry: one soft `busy` refusal (nothing written); a 409 busy (an agent at work) is not retried", async () => {
	const dir = mkdtempSync(join(tmpdir(), "brij-katy-"));
	const rpc = answeringRpc(dir, 1000);
	const katy = startKaty(dir, { launch: rpc.launch, busyRetryMs: [5, 5, 5] });
	try {
		await assert.rejects(katy.call("tell", { text: "hello" }), (e: BrijError) => e.code === "busy" && e.status === 503 && e.message === BUSY_NOTE && isBusy(e));
		const tells = rpc.got().filter((g) => g.method === "tell");
		assert.equal(tells.length, 4, "the first try and three retries, then it gives up");
		assert.equal(new Set(tells.map((g) => g.params.key)).size, 1, "one key throughout");
		assert.deepEqual(rpc.stored(), [], "nothing written");
		await assert.rejects(katy.call("fire", { name: "ada-voss" }), (e: BrijError) => e.code === "busy" && e.status === 409 && !isBusy(e));
		assert.equal(rpc.got().filter((g) => g.method === "fire").length, 1, "a 409 busy is the answer, not a lock: no retry");
	} finally {
		await katy.stop(0);
		rmSync(dir, { recursive: true, force: true });
	}
});

test("a busy refusal that took katy 10 s (a writer waiting on its lock) gets no retry: the soft note at once", async () => {
	const dir = mkdtempSync(join(tmpdir(), "brij-katy-"));
	const rpc = answeringRpc(dir, 1000);
	// A fake clock: the first try's refusal comes back 10 s after it went.
	let t = 1_000_000;
	const katy = startKaty(dir, { launch: rpc.launch, busyRetryMs: [5, 5, 5, 5, 5], now: () => ((t += 10_000), t - 10_000) });
	try {
		await assert.rejects(katy.call("tell", { text: "hello" }), (e: BrijError) => isBusy(e) && e.message === BUSY_NOTE);
		assert.equal(rpc.got().filter((g) => g.method === "tell").length, 1, "one try: 10 s is past the 4.5 s budget");
	} finally {
		await katy.stop(0);
		rmSync(dir, { recursive: true, force: true });
	}
});

test("the busy budget counts each try's own time: a slow refusal uses it up, and brij stops retrying", async () => {
	const dir = mkdtempSync(join(tmpdir(), "brij-katy-"));
	const rpc = answeringRpc(dir, 1000, 150);
	const katy = startKaty(dir, { launch: rpc.launch, busyRetryMs: [5, 5, 5, 5, 5], busyBudgetMs: 400 });
	try {
		const start = Date.now();
		await assert.rejects(katy.call("tell", { text: "hello" }), (e: BrijError) => isBusy(e));
		const tries = rpc.got().filter((g) => g.method === "tell").length;
		assert.ok(tries >= 2 && tries <= 3, `${tries} tries of 150 ms each in a 400 ms budget, not the six five retries allow`);
		assert.ok(Date.now() - start < 1000, "it gave up near the budget");
	} finally {
		await katy.stop(0);
		rmSync(dir, { recursive: true, force: true });
	}
});

test("a poll's call (retry: false) is not retried: busy, it fails at once so the poll skips its tick", async () => {
	const dir = mkdtempSync(join(tmpdir(), "brij-katy-"));
	const rpc = answeringRpc(dir, 1);
	const katy = startKaty(dir, { launch: rpc.launch, busyRetryMs: [5, 5, 5] });
	try {
		await assert.rejects(katy.call("thread", { limit: 5 }, { retry: false }), (e: BrijError) => isBusy(e));
		assert.equal(rpc.got().length, 1, "one try");
		await katy.call("thread", { limit: 5 }, { retry: false });
		assert.equal(rpc.got().length, 2, "the next tick reads");
	} finally {
		await katy.stop(0);
		rmSync(dir, { recursive: true, force: true });
	}
});

test("the busy retries: 100, 250, 500, 1000 and 2000 ms, each ±25%, within 4.5 s from the first try", () => {
	assert.deepEqual(BUSY_RETRY_MS, [100, 250, 500, 1000, 2000]);
	assert.equal(BUSY_BUDGET_MS, 4500);
	assert.equal(busyWait(1000, () => 0), 750);
	assert.equal(busyWait(1000, () => 0.5), 1000);
	assert.equal(busyWait(1000, () => 1), 1250);
	const seen = Array.from({ length: 200 }, () => busyWait(400));
	assert.ok(seen.every((w) => w >= 300 && w <= 500), "within ±25%");
	assert.ok(new Set(seen).size > 10, "and spread out");
	assert.ok(isBusy(new BrijError("locked", "busy", 503)));
	assert.ok(!isBusy(new BrijError("at work", "busy", 409)));
	assert.ok(!isBusy(new BrijError("gone", "katy-gone", 503)));
	assert.ok(!/log|lock|rpc|503/i.test(BUSY_NOTE), "the note names no katy internals");
});

test("a poll's busy ticks: quiet, but the 10th in a row logs one line, once until a tick goes through", () => {
	const logged: string[] = [];
	const ticks = busyTicks((l) => logged.push(l), "reads");
	for (let i = 0; i < BUSY_TICKS_NOTED - 1; i++) ticks.busy();
	assert.equal(logged.length, 0, "nine busy ticks say nothing");
	ticks.busy();
	assert.equal(logged.length, 1, "the tenth says so");
	assert.match(logged[0]!, /busy for 10 reads in a row/);
	for (let i = 0; i < 30; i++) ticks.busy();
	assert.equal(logged.length, 1, "once: not every tick after");
	ticks.ok();
	for (let i = 0; i < BUSY_TICKS_NOTED; i++) ticks.busy();
	assert.equal(logged.length, 2, "a new run, after one went through, says so again");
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

test("the pilot's presence from katy: Ship / Tidy / Rest labels only when katy sent all three well formed", () => {
	const labels = { here: { name: "Ship", meaning: "builds and lands" }, away: { name: "Tidy", meaning: "low-risk work only" }, stop: { name: "Rest", meaning: "winds down" } };
	assert.deepEqual(pilotOf({ event: "presence", presence: "away", since: "a", by: "p", from: "here", labels }), { presence: "away", since: "a", by: "p", from: "here", labels }, "the stored value as it was, with katy's labels");
	assert.equal(pilotOf({ presence: "away" }).labels, undefined, "a katy that sends no presence labels");
	assert.equal(pilotOf({ presence: "away", labels: { ...labels, stop: { name: "Rest" } } }).labels, undefined, "a meaning missing");
	assert.equal(pilotOf({ presence: "away", labels: { here: labels.here, away: labels.away } }).labels, undefined, "a state missing");
	assert.equal(pilotOf({ presence: "away", labels: "Ship" }).labels, undefined);
	assert.equal(pilotOf({ presence: "away", labels: { ...labels, here: { name: "x".repeat(99), meaning: " m " } } }).labels!.here.name.length, 24, "names cut short, meanings trimmed");
});

// Mounts run nosedive through `ctx.nosedive`; while a katy session holds the claim, katy takes a conversation write from
// that process only when it carries the token brij's named katy:rpc gave in its `ready` (KATY_TOKEN).

/** A stand-in rpc whose `ready` carries `token: tok-<run>`; its first run ends a moment after, so brij restarts it. */
function tokenRpc(dir: string): KatyLaunch {
	const count = join(dir, "runs");
	const stub = join(dir, "rpc-token.mjs");
	writeFileSync(
		stub,
		`import { readFileSync, writeFileSync } from "node:fs";
let runs = 0;
try { runs = Number(readFileSync(${JSON.stringify(count)}, "utf8")); } catch {}
writeFileSync(${JSON.stringify(count)}, String(runs + 1));
process.stdout.write(JSON.stringify({ event: "ready", protocol: "katy-rpc", version: "1.0.0", app: "brij", token: "tok-" + (runs + 1), katy: { state: "disconnected" } }) + "\\n");
process.stdin.resume();
if (runs === 0) setTimeout(() => process.exit(0), 400);
else setInterval(() => {}, 1000);
`,
	);
	return { command: process.execPath, args: [stub] };
}

const mountAt = (main?: string) => ({ cape: "c", path: "/c", title: "C", version: 1, commit: "", dir: "/c", pageKey: "k", mod: { handle: () => {} }, ...(main ? { main } : {}) }) as Mount;
const mountEnv = (main: string, token: string | null, mount = mountAt()) => ctxFor(mount, { main, nosedive: mountNosedive(token) }).nosedive!.env!;

test("a mount's nosedive carries brij's katy:rpc token as KATY_TOKEN: the latest ready's, none while no rpc runs", async () => {
	const dir = mkdtempSync(join(tmpdir(), "brij-katy-"));
	const katy = startKaty(dir, { launch: tokenRpc(dir) });
	try {
		assert.equal(mountEnv(dir, katy.token()).KATY_TOKEN, undefined, "no rpc serving yet: no token");
		await until(() => katy.token(), (t) => t === "tok-1", 10_000, "the first rpc's token");
		assert.equal(mountEnv(dir, katy.token()).KATY_TOKEN, "tok-1");
		assert.equal(mountEnv(dir, katy.token()).NOSEDIVE_HERO, dir);
		await until(() => katy.token(), (t) => t === null, 10_000, "the token gone with its rpc");
		assert.equal(mountEnv(dir, katy.token()).KATY_TOKEN, undefined, "the rpc gone: no token");
		await until(() => katy.token(), (t) => t === "tok-2", 10_000, "the restarted rpc's token");
		assert.equal(mountEnv(dir, katy.token()).KATY_TOKEN, "tok-2", "the restarted rpc's token, not the stale one");
		assert.equal(mountEnv(dir, katy.token(), mountAt(join(dir, "other"))).KATY_TOKEN, undefined, "a mount serving another hero doesn't get it");
		assert.ok(!JSON.stringify(katy.link()).includes("tok-"), "the token is never in the link brij shows");
	} finally {
		await katy.stop(0);
		assert.equal(katy.token(), null, "stopped: no token");
		rmSync(dir, { recursive: true, force: true });
	}
});

/** The last line a katy CLI printed, as JSON (`{}` for none). */
const lastJson = (text: string): Record<string, any> => JSON.parse(text.trim().split(/\r?\n/).pop() || "{}");

/** Whether katy's `tell` takes `--draft` (katy-rpc 1.29.0). */
const katyDrafts = () => {
	try {
		return /\[--draft\]/.test(readFileSync(join(katyDir(), "lib", "katy", "commands.ts"), "utf8"));
	} catch {
		return false;
	}
};

test("real katy: a mount's draft write counts as brij's while brij's katy:rpc runs (KATY_TOKEN), and is refused without it", { skip: katyDrafts() ? false : "this katy has no tell --draft (katy-rpc 1.29.0): npm ci for katy main", timeout: 30_000 }, async () => {
	const hero = makeHero();
	// brij is running, as its serve does: `.nosedive/local/brij/serve.json` naming this process (startKaty's KATY_APP_PID).
	mkdirSync(join(hero, ".nosedive", "local", "brij"), { recursive: true });
	writeFileSync(join(hero, ".nosedive", "local", "brij", "serve.json"), JSON.stringify({ pid: process.pid, port: 1, since: new Date().toISOString() }));
	const session = katyClient(hero);
	const katy = startKaty(hero, { launch: katyLaunch() });
	try {
		await session.call("connect", { session: "s-claim", harness: "test", mode: "chat" });
		await until(() => katy.token(), (t) => typeof t === "string" && t.length > 0, 15_000, "brij's katy:rpc token");
		const run = mountNosedive(katy.token(), {}, ["node", join(katyDir(), "lib", "katy", "cli-main.ts")]);
		const nosedive = ctxFor(mountAt(), { main: hero, nosedive: run }).nosedive!;
		// Nothing of the caller's katy session or hero reaches the command: only what the mount's env gives it.
		const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(KATY_|NOSEDIVE_|BRIJ_)/.test(k)));
		const tell = (env: Record<string, string>) => {
			const r = spawnSync(nosedive.command, [...nosedive.args, "tell", JSON.stringify({ text: "Draft from a mount", draft: true, via: "test", pilot: "test-pilot" })], { cwd: nosedive.cwd, env: { ...base, ...env }, encoding: "utf8", timeout: 15_000 });
			return lastJson(r.stdout);
		};
		const { KATY_TOKEN: _token, ...without } = nosedive.env!;
		const refused = tell(without);
		assert.equal(refused.ok, false, "no token: katy refuses it");
		assert.equal(refused.code, "not-katy");
		assert.ok(!String(refused.error).includes(katy.token()!), "the refusal never names the token");
		const told = tell(nosedive.env!);
		assert.equal(told.ok, true, `with brij's token katy takes it: ${JSON.stringify(told)}`);
		const thread = String(told.thread ?? told.id);
		const read = spawnSync(nosedive.command, [...nosedive.args, "thread", JSON.stringify({})], { cwd: nosedive.cwd, env: { ...base, NOSEDIVE_HERO: hero }, encoding: "utf8", timeout: 15_000 });
		const list = lastJson(read.stdout) as { threads?: { id: string; draft?: boolean }[] };
		assert.equal(list.threads?.find((t) => t.id === thread)?.draft, true, `a draft thread: ${read.stdout.slice(0, 600)}`);
	} finally {
		await katy.stop(0);
		await session.close();
	}
});

test("the pilot's choice about a secret is settled by the katy that gets the words: asked of one still starting, and never dropped for one that can't", async () => {
	const run = async (version: string, fn: (katy: ReturnType<typeof startKaty>, got: () => Record<string, unknown>[]) => Promise<void>) => {
		const dir = mkdtempSync(join(tmpdir(), "brij-katy-"));
		const rpc = answeringRpc(dir, 0, 0, version);
		const katy = startKaty(dir, { launch: rpc.launch });
		try {
			await fn(katy, () => rpc.got().filter((g) => g.method === "tell").map((g) => g.params));
		} finally {
			await katy.stop(0);
			rmSync(dir, { recursive: true, force: true });
		}
	};
	await run("1.31.0", async (katy, got) => {
		assert.equal(katy.link().version, null, "not up yet: brij doesn't know which katy it is");
		await katy.call("tell", { text: "my password is x", secrets: "ask" });
		assert.equal(got()[0]!.secrets, "ask");
	});
	await run("1.30.0", async (katy, got) => {
		await katy.call("tell", { text: "hi", secrets: "ask" });
		assert.ok(!("secrets" in got()[0]!), "an older katy scrubs silently, as she did");
		for (const choice of [{ secrets: "remove" }, { secrets: "ask", confirm: "c".repeat(64) }]) await assert.rejects(katy.call("tell", { text: "my password is x", ...choice }), { code: "secret-unasked", status: 409 });
		assert.equal(got().length, 1, "nothing was sent without what the pilot chose");
	});
});
