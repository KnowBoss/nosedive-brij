import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { stop } from "../lib/brij/cli.ts";
import { BrijError } from "../lib/brij/hero.ts";
import { type Procs, procfs, readPresence, restart } from "../lib/brij/restart.ts";
import { CAPE_DIR, holderFile, readHolder } from "../lib/brij/server.ts";
import { gone, katyClient, katyLaunch, makeHero, mainLaunch, runImpl, until } from "../lib/brij/test-hero.ts";
import { ifa4a98b0498e56908b6db2168a85ae3e as restartImpl } from "./ifa4a98b0498e56908b6db2168a85ae3e.ts";

type Fake = { cmd: string; cwd: string; env?: Record<string, string>; stubborn?: boolean; started?: number; ticks?: number };
/** When the records these tests write say brij began serving; a fake process started a second before it. */
const SINCE = "2026-12-01T10:00:00.000Z";
/** A process table of its own: SIGTERM removes a process (a stubborn one only dies of SIGKILL); every signal is logged. */
function table(rows: Record<number, Fake>) {
	const log: string[] = [];
	const procs: Procs = {
		list: () => Object.keys(rows).map(Number),
		alive: (pid) => pid in rows,
		argv: (pid) => rows[pid]?.cmd.split(" ") ?? null,
		started: (pid) => (rows[pid] ? (rows[pid]!.started ?? Date.parse(SINCE) - 1000) : null),
		ticks: (pid) => (rows[pid] ? (rows[pid]!.ticks ?? 4242) : null),
		cwd: (pid) => rows[pid]?.cwd ?? null,
		env: (pid, key) => rows[pid]?.env?.[key] ?? null,
		signal: (pid, sig) => {
			log.push(`${sig} ${pid}`);
			if (rows[pid] && (sig === "SIGKILL" || !rows[pid]!.stubborn)) delete rows[pid];
		},
	};
	return { rows, log, procs };
}

const ready = async () => ({ rpc: "ready" });
const here = async () => "here";
const asHeld = (hero: string, pid: number, extra: Record<string, unknown> = {}) => {
	mkdirSync(dirname(holderFile(hero)), { recursive: true });
	writeFileSync(holderFile(hero), JSON.stringify({ pid, port: 47123, since: SINCE, version: null, ...extra }));
};
const mark = (hero: string, brij: number) => ({ KATY_APP_PID: String(brij), NOSEDIVE_HERO: hero });
/** What the fake table restarts into: a real brij of this checkout on a free port (the state is stubbed in these). */
const real = { launch: () => mainLaunch(), port: 0, state: ready, presence: here };

/** Runs `fn` with brij's katy:rpc launch set to the pinned katy (what restart reads the presence through). */
async function withKaty<T>(fn: () => Promise<T>, launch = JSON.stringify([katyLaunch().command, ...katyLaunch().args])): Promise<T> {
	const was = process.env.BRIJ_KATY_RPC;
	process.env.BRIJ_KATY_RPC = launch;
	try {
		return await fn();
	} finally {
		if (was === undefined) delete process.env.BRIJ_KATY_RPC;
		else process.env.BRIJ_KATY_RPC = was;
	}
}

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
			900001: { cmd: "node /x/lib/brij/serve-main.ts --port 47123", cwd },
			900002: { cmd: "sh -c katy:rpc --app brij", cwd, env: mark(hero, 900001) },
			900003: { cmd: "node rpc-main.ts --app brij", cwd, env: mark(hero, 900001) },
			900004: { cmd: "node rpc-main.ts --app brij", cwd: "/", env: mark("/elsewhere/hero", 900001) }, // another hero's
			900005: { cmd: "node rpc-main.ts --app brij", cwd, env: mark(hero, 900099) }, // another brij's
			900006: { cmd: "node /x/lib/brij/serve-main.ts", cwd: "/somewhere/else" }, // a brij of another hero
			900007: { cmd: "vim notes.md", cwd },
			900008: { cmd: "node nosedive katy:rpc --app brij --protocol 1", cwd, env: { NOSEDIVE_HERO: hero } }, // an older brij's, unmarked
			900009: { cmd: "node nosedive katy:rpc --app other --protocol 1", cwd, env: { NOSEDIVE_HERO: hero } }, // another app's
		});
		asHeld(hero, 900001, { checkout: CAPE_DIR });
		const r = await restart(hero, { procs: t.procs, ...real });
		assert.equal(r.connected, true);
		assert.deepEqual(r.stopped, [900001, 900002, 900003, 900008]);
		assert.deepEqual(r.previous, { pid: 900001, port: 47123, checkout: CAPE_DIR });
		assert.deepEqual(Object.keys(t.rows).map(Number), [900004, 900005, 900006, 900007, 900009]);
		assert.deepEqual(t.log, ["SIGTERM 900001", "SIGTERM 900002", "SIGTERM 900003", "SIGTERM 900008"]);
	} finally {
		await cleanup(hero);
	}
});

test("a katy:rpc that ignores SIGTERM holds brij up: it is killed, and brij starts only once it is gone", async () => {
	const hero = makeHero();
	const cwd = realpathSync(hero);
	try {
		const t = table({ 900001: { cmd: "node /x/lib/brij/serve-main.ts", cwd, stubborn: true }, 900002: { cmd: "node rpc-main.ts", cwd, env: mark(hero, 900001), stubborn: true } });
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
		const t = table({
			900001: { cmd: "vim notes.md", cwd },
			900002: { cmd: "node /x/lib/brij/serve-main.ts", cwd: "/other" },
			900003: { cmd: "node /x/lib/brij/serve-main.ts", cwd },
			900004: { cmd: "grep brij:serve --foreground notes.md", cwd }, // brij's words, not brij's argv
			900005: { cmd: "node /x/lib/brij/serve-main.ts", cwd, started: Date.parse(SINCE) + 3600_000 }, // a pid reused an hour after brij's (older) record
			900006: { cmd: "node /x/lib/brij/serve-main.ts.bak", cwd },
		});
		for (const pid of [900001, 900002, 900004, 900005, 900006]) {
			asHeld(hero, pid);
			await assert.rejects(restart(hero, { procs: t.procs, state: ready, presence: here }), { code: "not-brij" });
		}
		asHeld(hero, 900003);
		await assert.rejects(restart(hero, { procs: t.procs, state: ready, presence: async () => "stop" }), { code: "stopped" });
		await assert.rejects(restart(hero, { procs: t.procs, state: ready, presence: async () => "stop", dryRun: true }), { code: "stopped" });
		const plain = mkdtempSync(join(tmpdir(), "not-brij-"));
		await assert.rejects(restart(hero, { procs: t.procs, state: ready, presence: here, checkout: plain }), { code: "not-brij" });
		rmSync(plain, { recursive: true });
		assert.deepEqual(t.log, []);
		assert.ok(existsSync(holderFile(hero)), "the record is left as it was");
	} finally {
		await cleanup(hero);
	}
});

test("the record's start ticks name the process exactly; a brij is the hero's by its cwd or its NOSEDIVE_HERO", async () => {
	const hero = makeHero();
	const cwd = realpathSync(hero);
	try {
		// A stepped wall clock (a VM paused, a laptop asleep) moves `since` far from the start time: the ticks still match.
		const t = table({
			900001: { cmd: "node /x/lib/brij/serve-main.ts", cwd, started: Date.parse(SINCE) + 86_400_000, ticks: 777 },
			900002: { cmd: "node /x/lib/brij/serve-main.ts", cwd, ticks: 778 }, // a reused pid: other ticks
			900003: { cmd: "node nosedive brij:serve --foreground", cwd: "/", env: { NOSEDIVE_HERO: hero }, ticks: 777 }, // started from elsewhere
			900004: { cmd: "node nosedive brij:serve --foreground", cwd: "/", env: { NOSEDIVE_HERO: "/elsewhere" }, ticks: 777 },
		});
		for (const [pid, ok] of [[900001, true], [900002, false], [900003, true], [900004, false]] as const) {
			asHeld(hero, pid, { startTicks: 777 });
			const r = restart(hero, { procs: t.procs, state: ready, presence: here, dryRun: true });
			if (ok) assert.deepEqual((await r).wouldStop, [pid]);
			else await assert.rejects(r, (e: BrijError) => e.code === "not-brij" && /brij:stop/.test(e.message) && !/by hand/.test(e.message));
		}
		assert.deepEqual(t.log, []);
	} finally {
		await cleanup(hero);
	}
});

test("only brij's rpc goes: never a process without the hero in NOSEDIVE_HERO, nor one whose argv only quotes katy:rpc --app brij", async () => {
	const hero = makeHero();
	const cwd = realpathSync(hero);
	try {
		const t = table({
			900001: { cmd: "node /x/lib/brij/serve-main.ts", cwd },
			900002: { cmd: "node nosedive katy:rpc --app brij --protocol 1", cwd }, // no NOSEDIVE_HERO (or unreadable): not ours
			900003: { cmd: "bash", cwd, env: { NOSEDIVE_HERO: hero } }, // a shell whose -c string quotes brij's rpc (its argv below)
			900004: { cmd: "node rpc-main.ts --app brijx", cwd, env: { NOSEDIVE_HERO: hero } },
			900005: { cmd: "node /k/lib/katy/rpc-main.ts --app brij --protocol 1", cwd, env: { NOSEDIVE_HERO: hero } }, // an older brij's: goes
		});
		const procs: Procs = { ...t.procs, argv: (pid) => (pid === 900003 ? ["bash", "-c", "npx nosedive katy:rpc --app brij"] : t.procs.argv(pid)) };
		asHeld(hero, 900001);
		const r = await restart(hero, { procs, ...real });
		assert.deepEqual(r.stopped, [900001, 900005]);
		assert.deepEqual(t.log, ["SIGTERM 900001", "SIGTERM 900005"]);
	} finally {
		await cleanup(hero);
	}
});

test("a record that changes while the presence is read is not signalled", async () => {
	const hero = makeHero();
	const cwd = realpathSync(hero);
	try {
		const t = table({ 900001: { cmd: "node /x/lib/brij/serve-main.ts", cwd } });
		asHeld(hero, 900001);
		const slow = async () => (asHeld(hero, 900099), "here");
		await assert.rejects(restart(hero, { procs: t.procs, state: ready, presence: slow }), { code: "changed" });
		assert.deepEqual(t.log, []);
	} finally {
		await cleanup(hero);
	}
});

const unknown = async () => Promise.reject(new BrijError("no katy", "presence-unknown", 503));
const stopped = async () => "stop";

test("in Rest a brij that is down always starts, without reading the presence (#155: never a dead end)", async () => {
	const hero = makeHero();
	try {
		let asked = 0;
		const rest = async () => (asked++, "stop");
		// No record at all: brij starts.
		const none = await restart(hero, { procs: table({}).procs, ...real, presence: rest });
		assert.equal(none.connected, true);
		await stop(hero);

		// A stale record and the orphan rpc a killed brij left: it goes, and brij starts; a presence katy can't give doesn't block it.
		for (const presence of [rest, unknown]) {
			const t = table({ 900002: { cmd: "node rpc-main.ts --app brij", cwd: "/", env: mark(hero, 900001) } });
			asHeld(hero, 900001);
			const r = await restart(hero, { procs: t.procs, ...real, presence });
			assert.deepEqual([r.connected, r.stopped, t.log, r.pilot], [true, [900002], ["SIGTERM 900002"], undefined]);
			await stop(hero);
		}
		assert.equal(asked, 0, "a down brij's start doesn't wait on katy");
	} finally {
		await cleanup(hero);
	}
});

test("in Rest an agent's restart of a running brij is refused and names the way out; a presence katy can't give refuses too (fails closed)", async () => {
	const hero = makeHero();
	const cwd = realpathSync(hero);
	try {
		const t = table({ 900001: { cmd: "node /x/lib/brij/serve-main.ts", cwd }, 900002: { cmd: "node rpc-main.ts --app brij", cwd, env: mark(hero, 900001) } });
		asHeld(hero, 900001);
		await assert.rejects(restart(hero, { procs: t.procs, state: ready, presence: stopped }), (e: BrijError) => e.code === "stopped" && /lifts Rest in brij/.test(e.message) && /nosedive brij:status/.test(e.message) && /nosedive brij:serve/.test(e.message));
		await assert.rejects(restart(hero, { procs: t.procs, state: ready, presence: unknown }), { code: "presence-unknown" });
		assert.deepEqual([t.log, Object.keys(t.rows).length], [[], 2]);
	} finally {
		await cleanup(hero);
	}
});

test("in Rest the pilot's own restart (--pilot) of a running brij goes through, and says it was theirs", async () => {
	const hero = makeHero();
	const cwd = realpathSync(hero);
	try {
		let asked = 0;
		const rest = async () => (asked++, "stop");
		const t = table({ 900001: { cmd: "node /x/lib/brij/serve-main.ts", cwd }, 900002: { cmd: "node rpc-main.ts --app brij", cwd, env: mark(hero, 900001) } });
		asHeld(hero, 900001);
		const plan = await restart(hero, { procs: t.procs, state: ready, presence: rest, pilot: true, dryRun: true });
		assert.deepEqual([plan.wouldStop, plan.pilot], [[900001, 900002], true]);
		const r = await restart(hero, { procs: t.procs, ...real, presence: rest, pilot: true });
		assert.deepEqual([r.connected, r.stopped, r.pilot, t.log], [true, [900001, 900002], true, ["SIGTERM 900001", "SIGTERM 900002"]]);
		assert.equal(asked, 0, "the pilot's ask needs no presence");
	} finally {
		await cleanup(hero);
	}
});

test("through katy: Rest set in an app starts a down brij, refuses an agent's restart of it running, and passes the pilot's", async () => {
	const hero = makeHero();
	try {
		// One that can't start can't say, so a restart of a running brij refuses.
		const broken = JSON.stringify([process.execPath, "-e", "console.error('katy: something broke'); process.exit(2)"]);
		await withKaty(() => assert.rejects(readPresence(hero), (e: BrijError) => e.code === "presence-unknown" && /something broke/.test(e.message)), broken);
		await withKaty(async () => {
			assert.equal(await readPresence(hero), "here");
			const app = katyClient(hero, ["--app", "test-app", "--protocol", "1"]);
			await app.call("presence", { presence: "stop" });
			await app.close();
			assert.equal(await readPresence(hero), "stop");
			const run = (pilot = false) => restart(hero, { launch: (_c, port) => mainLaunch(port), pilot }) as Promise<Record<string, any>>;
			const first = await run();
			assert.deepEqual([first.connected, first.previous], [true, null]);
			const refused = await runImpl(restartImpl, hero);
			assert.deepEqual([refused.failed, refused.json.code, /lifts Rest in brij/.test(refused.json.error)], [true, "stopped", true]);
			const plan = await runImpl(restartImpl, hero, { pilot: true, dryRun: true });
			assert.deepEqual([plan.failed, plan.json.pilot, plan.json.wouldStop?.[0]], [false, true, first.pid]);
			const second = await run(true);
			assert.deepEqual([second.connected, second.pilot, second.previous.pid, second.port], [true, true, first.pid, first.port]);
		});
	} finally {
		await cleanup(hero);
	}
});

test("an rpc that ignores SIGTERM is SIGKILLed only while it still carries brij's mark: a pid reused meanwhile is left alone", async () => {
	const hero = makeHero();
	try {
		const t = table({ 900002: { cmd: "node rpc-main.ts --app brij", cwd: "/", env: mark(hero, 900001), stubborn: true } });
		// The rpc ends on SIGTERM, slowly, and its pid goes to an unrelated process before restart looks again.
		const procs: Procs = { ...t.procs, signal: (pid, sig) => (t.procs.signal(pid, sig), pid === 900002 && sig === "SIGTERM" ? (t.rows[900002] = { cmd: "vim", cwd: "/" }) : undefined) };
		asHeld(hero, 900001);
		const r = await restart(hero, { procs, ...real });
		assert.deepEqual([t.log, r.stopped, t.rows[900002]?.cmd], [["SIGTERM 900002"], [], "vim"]);
	} finally {
		await cleanup(hero);
	}
});

test("a cape built from a folder of the hero reports no branch or sha (they would be the hero's)", async () => {
	const hero = makeHero();
	try {
		mkdirSync(join(hero, "capes", "brij"), { recursive: true });
		mkdirSync(join(hero, ".nosedive", "capes"), { recursive: true });
		writeFileSync(join(hero, ".nosedive", "capes", "manifest.json"), JSON.stringify([{ shortName: "brij", source: join(hero, "capes", "brij"), builtAt: "2026-12-01" }]));
		const d = await restart(hero, { procs: table({}).procs, state: ready, presence: here, dryRun: true });
		assert.deepEqual([d.checkout, d.branch, d.sha, d.dirty], [null, null, null, undefined]);
	} finally {
		await cleanup(hero);
	}
});

test("--dry-run signals nothing and starts nothing; a failed start says so and names the previous record", async () => {
	const hero = makeHero();
	const cwd = realpathSync(hero);
	try {
		const t = table({ 900001: { cmd: "node /x/lib/brij/serve-main.ts", cwd }, 900002: { cmd: "node rpc-main.ts", cwd, env: mark(hero, 900001) } });
		asHeld(hero, 900001);
		const d = await restart(hero, { procs: t.procs, state: ready, presence: here, dryRun: true });
		assert.deepEqual([d.dryRun, d.wouldStop, t.log, Object.keys(t.rows).length], [true, [900001, 900002], [], 2]);

		// node ends a crash with its version line: the error quotes the error's line.
		const failing = { command: process.execPath, args: ["-e", "console.error('    at x\\nError: boom\\n    at y\\n\\nNode.js v24.0.0'); process.exit(3)"] };
		await assert.rejects(restart(hero, { procs: t.procs, state: ready, presence: here, launch: () => failing }), (e: Error) => /: Error: boom;/.test(e.message) && !/Node\.js/.test(e.message) && /"pid":900001/.test(e.message) && /not running/.test(e.message));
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
		const t = table({ 900001: { cmd: "node /x/lib/brij/serve-main.ts", cwd } });
		asHeld(hero, 900001, { checkout: CAPE_DIR });
		const failing = { command: process.execPath, args: ["-e", "console.error('no deps'); process.exit(3)"] };
		await assert.rejects(restart(hero, { procs: t.procs, state: ready, presence: here, checkout: other, launch: (c) => (c === CAPE_DIR ? mainLaunch() : failing) }), (e: Error) => /no deps/.test(e.message) && e.message.includes(`brij runs again on ${CAPE_DIR}`));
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
		const dry = await withKaty(() => runImpl(restartImpl, hero, { dryRun: true }));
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
		assert.equal(readHolder(hero)!.startTicks, procfs.ticks(third.pid), "the record names its process by start ticks");
	} finally {
		if (was === undefined) delete process.env.BRIJ_KATY_RPC;
		else process.env.BRIJ_KATY_RPC = was;
		await cleanup(hero);
	}
});
