import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { stop } from "../lib/brij/cli.ts";
import { type Procs, procfs, restart } from "../lib/brij/restart.ts";
import { CAPE_DIR, holderFile, readHolder } from "../lib/brij/server.ts";
import { gone, katyLaunch, makeHero, mainLaunch, runImpl, until } from "../lib/brij/test-hero.ts";
import { id95b6e83c6425d2ba88bf99672e30514 as restartImpl } from "./id95b6e83c6425d2ba88bf99672e30514.ts";

type Fake = { cmd: string; cwd: string; env?: Record<string, string>; stubborn?: boolean };
/** A process table of its own: SIGTERM removes a process (a stubborn one only dies of SIGKILL); every signal is logged. */
function table(rows: Record<number, Fake>) {
	const log: string[] = [];
	const procs: Procs = {
		list: () => Object.keys(rows).map(Number),
		alive: (pid) => pid in rows,
		cmdline: (pid) => rows[pid]?.cmd ?? null,
		cwd: (pid) => rows[pid]?.cwd ?? null,
		env: (pid, key) => rows[pid]?.env?.[key] ?? null,
		signal: (pid, sig) => {
			log.push(`${sig} ${pid}`);
			if (rows[pid] && (sig === "SIGKILL" || !rows[pid]!.stubborn)) delete rows[pid];
		},
	};
	return { rows, log, procs };
}

const ready = async () => ({ presence: "here", rpc: "ready" });
const asHeld = (hero: string, pid: number, extra: Record<string, unknown> = {}) => {
	mkdirSync(dirname(holderFile(hero)), { recursive: true });
	writeFileSync(holderFile(hero), JSON.stringify({ pid, port: 47123, since: "2026-12-01", version: null, ...extra }));
};
const mark = (hero: string, brij: number) => ({ KATY_APP_PID: String(brij), NOSEDIVE_HERO: hero });
/** What the fake table restarts into: a real brij of this checkout on a free port (the state is stubbed in these). */
const real = { launch: () => mainLaunch(), port: 0, state: ready };

/** Stops whatever brij the test left running in the hero. */
const cleanup = async (hero: string) => {
	await stop(hero).catch(() => undefined);
	rmSync(hero, { recursive: true, force: true });
};

test("restart stops exactly brij and the katy:rpc it started, and nothing else", async () => {
	const hero = makeHero();
	const cwd = realpathSync(hero);
	try {
		const t = table({
			900001: { cmd: "node serve-main.ts --port 47123", cwd },
			900002: { cmd: "sh -c katy:rpc --app brij", cwd, env: mark(hero, 900001) },
			900003: { cmd: "node rpc-main.ts --app brij", cwd, env: mark(hero, 900001) },
			900004: { cmd: "node rpc-main.ts --app brij", cwd: "/", env: mark("/elsewhere/hero", 900001) }, // another hero's
			900005: { cmd: "node rpc-main.ts --app brij", cwd, env: mark(hero, 900099) }, // another brij's
			900006: { cmd: "node serve-main.ts", cwd: "/somewhere/else" }, // a brij of another hero
			900007: { cmd: "vim notes.md", cwd },
		});
		asHeld(hero, 900001, { checkout: CAPE_DIR });
		const r = await restart(hero, { procs: t.procs, ...real });
		assert.equal(r.connected, true);
		assert.deepEqual(r.stopped, [900001, 900002, 900003]);
		assert.deepEqual(r.previous, { pid: 900001, port: 47123, checkout: CAPE_DIR });
		assert.deepEqual(Object.keys(t.rows).map(Number), [900004, 900005, 900006, 900007]);
		assert.deepEqual(t.log, ["SIGTERM 900001", "SIGTERM 900002", "SIGTERM 900003"]);
	} finally {
		await cleanup(hero);
	}
});

test("a katy:rpc that ignores SIGTERM holds brij up: it is killed, and brij starts only once it is gone", async () => {
	const hero = makeHero();
	const cwd = realpathSync(hero);
	try {
		const t = table({ 900001: { cmd: "node serve-main.ts", cwd, stubborn: true }, 900002: { cmd: "node rpc-main.ts", cwd, env: mark(hero, 900001), stubborn: true } });
		// brij exits when its rpc does, as it does when it waits for one.
		const procs: Procs = { ...t.procs, signal: (pid, sig) => (t.procs.signal(pid, sig), pid === 900002 && sig === "SIGKILL" ? delete t.rows[900001] : undefined) };
		asHeld(hero, 900001);
		const r = await restart(hero, { procs, ...real, graceMs: 200 });
		assert.deepEqual(r.stopped, [900001, 900002]);
		assert.deepEqual(t.log, ["SIGTERM 900001", "SIGKILL 900002"]);
		assert.ok(t.log.includes("SIGKILL 900002"));
	} finally {
		await cleanup(hero);
	}
});

test("a stale record is cleared, not killed; the katy:rpc a killed brij left behind goes", async () => {
	const hero = makeHero();
	try {
		const dead = 900001; // not in the table
		const idle = table({ 900007: { cmd: "vim", cwd: "/" } });
		asHeld(hero, dead);
		const plan = await restart(hero, { procs: idle.procs, ...real, dryRun: true });
		assert.deepEqual([plan.previous, plan.wouldStop], [{ pid: dead, port: 47123, checkout: null, stale: true }, []]);
		const r = await restart(hero, { procs: idle.procs, ...real });
		assert.deepEqual([r.stopped, idle.log], [[], []]);
		await stop(hero);

		const orphan = table({ 900002: { cmd: "node rpc-main.ts --app brij", cwd: "/", env: mark(hero, dead) } });
		asHeld(hero, dead);
		const o = await restart(hero, { procs: orphan.procs, ...real });
		assert.deepEqual([o.stopped, orphan.log], [[900002], ["SIGTERM 900002"]]);
	} finally {
		await cleanup(hero);
	}
});

test("restart refuses a pid that is not this hero's brij, presence stop and a non-brij checkout, and signals nothing", async () => {
	const hero = makeHero();
	const cwd = realpathSync(hero);
	try {
		const t = table({ 900001: { cmd: "vim notes.md", cwd }, 900002: { cmd: "node serve-main.ts", cwd: "/other" }, 900003: { cmd: "node serve-main.ts", cwd } });
		for (const pid of [900001, 900002]) {
			asHeld(hero, pid);
			await assert.rejects(restart(hero, { procs: t.procs, state: ready }), { code: "not-brij" });
		}
		asHeld(hero, 900003);
		await assert.rejects(restart(hero, { procs: t.procs, state: async () => ({ presence: "stop", rpc: "ready" }) }), { code: "stopped" });
		const plain = mkdtempSync(join(tmpdir(), "not-brij-"));
		await assert.rejects(restart(hero, { procs: t.procs, state: ready, checkout: plain }), { code: "not-brij" });
		rmSync(plain, { recursive: true });
		assert.deepEqual(t.log, []);
		assert.ok(existsSync(holderFile(hero)), "the record is left as it was");
	} finally {
		await cleanup(hero);
	}
});

test("--dry-run signals nothing and starts nothing; a failed start says so and names the previous record", async () => {
	const hero = makeHero();
	const cwd = realpathSync(hero);
	try {
		const t = table({ 900001: { cmd: "node serve-main.ts", cwd }, 900002: { cmd: "node rpc-main.ts", cwd, env: mark(hero, 900001) } });
		asHeld(hero, 900001);
		const d = await restart(hero, { procs: t.procs, state: ready, dryRun: true });
		assert.deepEqual([d.dryRun, d.wouldStop, t.log, Object.keys(t.rows).length], [true, [900001, 900002], [], 2]);

		const failing = { command: process.execPath, args: ["-e", "console.error('boom'); process.exit(3)"] };
		await assert.rejects(restart(hero, { procs: t.procs, state: ready, launch: () => failing }), (e: Error) => /boom/.test(e.message) && /"pid":900001/.test(e.message) && /not running/.test(e.message));
	} finally {
		await cleanup(hero);
	}
});

test("a start that fails on another checkout starts the previous one again, and says so", async () => {
	const hero = makeHero();
	const cwd = realpathSync(hero);
	const other = mkdtempSync(join(tmpdir(), "brij-other-"));
	try {
		mkdirSync(join(other, "lib", "brij"), { recursive: true });
		writeFileSync(join(other, "package.json"), JSON.stringify({ name: "nosedive-brij" }));
		writeFileSync(join(other, "lib", "brij", "serve-main.ts"), "");
		const t = table({ 900001: { cmd: "node serve-main.ts", cwd } });
		asHeld(hero, 900001, { checkout: CAPE_DIR });
		const failing = { command: process.execPath, args: ["-e", "console.error('no deps'); process.exit(3)"] };
		await assert.rejects(restart(hero, { procs: t.procs, state: ready, checkout: other, launch: (c) => (c === CAPE_DIR ? mainLaunch() : failing) }), (e: Error) => /no deps/.test(e.message) && e.message.includes(`brij runs again on ${CAPE_DIR}`));
		assert.equal(readHolder(hero)?.checkout, CAPE_DIR);
	} finally {
		await cleanup(hero);
		rmSync(other, { recursive: true, force: true });
	}
});

test("restart takes --port and --timeout as numbers, and --checkout as a directory", async () => {
	const hero = makeHero();
	try {
		for (const args of [{ port: "abc" }, { timeout: "0" }, { timeout: "x" }, { checkout: true }]) {
			const r = await runImpl(restartImpl, hero, args);
			assert.deepEqual([r.failed, r.json.ok, r.json.code], [true, false, "invalid"]);
		}
		const dry = await runImpl(restartImpl, hero, { dryRun: true });
		assert.deepEqual([dry.failed, dry.json.ok, dry.json.dryRun, dry.json.wouldStop], [false, true, true, []]);
	} finally {
		await cleanup(hero);
	}
});

/** The processes marked `KATY_APP_PID=<pid>`: brij's katy:rpc and the layers of its launcher. */
const rpcOfBrij = (pid: number) =>
	until(
		() => procfs.list().filter((p) => procfs.env(p, "KATY_APP_PID") === String(pid)),
		(l) => l.length > 0,
		10_000,
		"brij's katy:rpc",
	);

test("restart on a real brij keeps its port and link, leaves no katy:rpc behind and reconnects, also after brij was killed", async () => {
	const hero = makeHero();
	const was = process.env.BRIJ_KATY_RPC;
	process.env.BRIJ_KATY_RPC = JSON.stringify([katyLaunch().command, ...katyLaunch().args]);
	try {
		const run = () => restart(hero, { launch: (_c, port) => mainLaunch(port) }) as Promise<Record<string, any>>;
		const first = await run();
		assert.deepEqual([first.connected, first.previous], [true, null]);
		const rpc1 = await rpcOfBrij(first.pid);

		const second = await run();
		assert.deepEqual([second.port, second.url, second.connected, second.previous.pid, second.checkout], [first.port, first.url, true, first.pid, CAPE_DIR]);
		assert.notEqual(second.pid, first.pid);
		for (const p of [first.pid, ...rpc1]) assert.ok(await gone(p, 15_000), `pid ${p} is gone`);

		// A brij that was killed leaves its rpc: restart finds it by its mark and ends it.
		const rpc2 = await rpcOfBrij(second.pid);
		process.kill(second.pid, "SIGKILL");
		assert.ok(await gone(second.pid));
		const third = await run();
		assert.deepEqual([third.connected, third.port, third.previous.stale], [true, first.port, true]);
		for (const p of rpc2) assert.ok(await gone(p, 15_000), `orphan ${p} is gone`);
		assert.equal(readHolder(hero)!.pid, third.pid);
	} finally {
		if (was === undefined) delete process.env.BRIJ_KATY_RPC;
		else process.env.BRIJ_KATY_RPC = was;
		await cleanup(hero);
	}
});
