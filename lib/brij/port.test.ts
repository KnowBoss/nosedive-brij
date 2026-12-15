import assert from "node:assert/strict";
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { BrijError, pidAlive } from "./hero.ts";
import { binds, describeTaken, freePortNear, parseProcNet, portHolders, procAddress, windowsReserved } from "./port.ts";
import { explainTaken, holderFile, listenFailed, serve } from "./server.ts";
import { makeHero, opts, withServer } from "./test-hero.ts";

// `brij: port N is taken` while `ss -ltnp` showed nothing on it: any TCP socket on 127.0.0.1:N blocks the bind, not only
// a listener. These hold a port the way a loopback client connection does, and check brij says who.

const linux = process.platform === "linux" && existsSync("/proc/net/tcp");
const python = spawnSync("python3", ["-c", ""]).status === 0;

/** A port nothing uses right now. */
async function freePort(): Promise<number> {
	const s = createServer();
	await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok));
	const port = (s.address() as { port: number }).port;
	await new Promise<void>((ok) => s.close(() => ok()));
	return port;
}

/**
 * A process holding 127.0.0.1:<port> as a loopback client connection's local port: connected, never listening, without
 * SO_REUSEADDR (what the kernel's ephemeral pick gives a client). Node can't make one: libuv binds with SO_REUSEADDR.
 */
async function holdAsClient(port: number): Promise<ChildProcess> {
	const code = `import socket,sys,time
s=socket.socket();s.bind(("127.0.0.1",0));s.listen()
c=socket.socket();c.bind(("127.0.0.1",${port}));c.connect(s.getsockname());a,_=s.accept()
print("holding",flush=True);time.sleep(60)`;
	const child = spawn("python3", ["-I", "-c", code], { stdio: ["ignore", "pipe", "inherit"] });
	await new Promise<void>((ok, fail) => {
		setTimeout(() => fail(new Error("python3 didn't hold the port within 10 s")), 10_000).unref();
		createInterface({ input: child.stdout! }).once("line", () => ok());
		child.once("exit", (c) => fail(new Error(`python3 exited ${c}`)));
	});
	return child;
}

test("procAddress reads /proc/net/tcp{,6} addresses", () => {
	assert.deepEqual(procAddress("0100007F:BAF6"), { ip: "127.0.0.1", port: 47862 });
	assert.deepEqual(procAddress("00000000:0016"), { ip: "0.0.0.0", port: 22 });
	assert.deepEqual(procAddress("00000000000000000000000000000000:BAF6"), { ip: "::", port: 47862 });
	assert.deepEqual(procAddress("0000000000000000FFFF00000100007F:BAF6"), { ip: "::ffff:127.0.0.1", port: 47862 });
	assert.deepEqual(procAddress("00000000000000000000000001000000:BAF6"), { ip: "::1", port: 47862 });
});

test("parseProcNet keeps every state on the port that blocks a 127.0.0.1 bind, and nothing else", () => {
	const text = [
		"  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode",
		"   0: 0100007F:BAF6 0100007F:A1B2 01 00000000:00000000 00:00000000 00000000  1000        0 111 1 0 20 4 30 10 -1",
		"   1: 0100007F:BAF6 0100007F:A1B3 06 00000000:00000000 03:00000000 00000000     0        0 0 3 0",
		"   2: 0400000A:BAF6 0100007F:A1B4 01 00000000:00000000 00:00000000 00000000  1000        0 222 1 0 20 4 30 10 -1",
		"   3: 0100007F:BAF7 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 333 1 0 100 0 0 10 0",
	].join("\n");
	assert.deepEqual(parseProcNet(text, 47862), [
		{ state: "ESTABLISHED", local: "127.0.0.1:47862", remote: "127.0.0.1:41394", inode: "111" },
		{ state: "TIME_WAIT", local: "127.0.0.1:47862", remote: "127.0.0.1:41395", inode: "0" },
	]);
});

test("a taken port names a listener's pid", { skip: !linux && "Linux /proc only" }, async () => {
	await withServer(async (s, _t, dir) => {
		rmSync(holderFile(dir));
		await assert.rejects(serve(opts(dir, { port: s.port }).opts), (e: Error & { code?: string }) => {
			assert.equal(e.code, "port-taken");
			assert.match(e.message, new RegExp(`^brij: port ${s.port} is taken \\(pid ${process.pid}( \\([^)]+\\))? listens on it\\); set another with --port <n> or brij.port`));
			return true;
		});
	});
});

test("a port held by a connection, with nothing listening, is taken: brij names its pid and says it's not a listener", { skip: (!linux && "Linux /proc only") || (!python && "needs python3 to hold a port without SO_REUSEADDR") }, async () => {
	const port = await freePort();
	const holder = await holdAsClient(port);
	const dir = makeHero();
	try {
		const held = portHolders(port);
		assert.ok(held.some((h) => h.state === "ESTABLISHED" && h.local === `127.0.0.1:${port}` && h.pid === holder.pid), JSON.stringify(held));
		assert.ok(!held.some((h) => h.state === "LISTEN"), "nothing listens: ss -ltnp shows nothing");
		await assert.rejects(serve(opts(dir, { port }).opts), (e: Error & { code?: string }) => {
			assert.equal(e.code, "port-taken");
			assert.ok(e.message.includes(`ESTABLISHED 127.0.0.1:${port} -> 127.0.0.1:`), e.message);
			assert.ok(e.message.includes(`pid ${holder.pid} (python3)`), e.message);
			assert.ok(e.message.includes("nothing listens on it") && e.message.includes("it frees when that closes"), e.message);
			return true;
		});
	} finally {
		if (holder.exitCode === null) holder.kill();
		rmSync(dir, { recursive: true, force: true });
	}
});

test("a stale holder record is removed even when the port then turns out taken", async () => {
	const dir = makeHero();
	const gone = spawnSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"], { encoding: "utf8" });
	const deadPid = Number(gone.stdout);
	assert.equal(pidAlive(deadPid), false);
	const blocker = createServer();
	await new Promise<void>((ok) => blocker.listen(0, "127.0.0.1", ok));
	const port = (blocker.address() as { port: number }).port;
	try {
		mkdirSync(join(dir, ".nosedive", "local", "brij"), { recursive: true });
		writeFileSync(holderFile(dir), JSON.stringify({ pid: deadPid, port, since: "2026-12-01", version: null }));
		const t = opts(dir, { port });
		await assert.rejects(serve(t.opts), (e: Error & { code?: string }) => e.code === "port-taken" && !e.message.includes(`pid ${deadPid}`));
		assert.ok(t.err.some((l) => l.includes(`stale holder record (pid ${deadPid} is gone)`)));
		assert.equal(existsSync(holderFile(dir)), false, "the stale record is gone, not left to mislead the next start");
	} finally {
		await new Promise<void>((ok) => blocker.close(() => ok()));
		rmSync(dir, { recursive: true, force: true });
	}
});

test("describeTaken names a live record of the old team bridge on the port, and ignores a dead one", () => {
	const dir = makeHero();
	try {
		const file = join(dir, ".nosedive", "local", "bridge.json");
		writeFileSync(file, JSON.stringify({ pid: process.pid, port: 47999 }));
		assert.equal(describeTaken(dir, 47999, [], false), `${file} records pid ${process.pid} on it`);
		assert.equal(describeTaken(dir, 47998, [], false), "", "another port");
		assert.match(describeTaken(dir, 47998, [], true), /^nothing in \/proc\/net\/tcp holds it: likely a socket bound but not yet listening/, "nothing found where /proc is readable");
		writeFileSync(file, JSON.stringify({ pid: 2 ** 22 + 7, port: 47999 }));
		assert.equal(describeTaken(dir, 47999, [], false), "", "a dead pid's record says nothing");
		assert.equal(
			describeTaken(dir, 47999, [{ state: "TIME_WAIT", local: "127.0.0.1:47999", remote: "127.0.0.1:443" }], true),
			"nothing listens on it, but a TCP socket uses it as a local port (TIME_WAIT 127.0.0.1:47999 -> 127.0.0.1:443, no process this user can see): likely a loopback client connection the kernel gave it from its ephemeral range; it frees when that closes (TIME_WAIT: within 60 s)",
		);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("on Windows, a taken port nothing names says Windows may reserve its range, how to check, and a port that binds", async () => {
	const dir = makeHero();
	const blocker = createServer();
	try {
		await new Promise<void>((ok) => blocker.listen(0, "127.0.0.1", ok));
		const port = (blocker.address() as { port: number }).port;
		assert.equal(await binds(port), false);
		const e = await explainTaken(dir, port, "win32", "");
		assert.equal(e.code, "port-taken");
		const m = e.message.match(/; port (\d+) is free: use --port \1\); set another with --port <n> or brij\.port/);
		assert.ok(m, e.message);
		assert.ok(
			e.message.startsWith(`brij: port ${port} is taken (no process brij can see holds it; Windows may reserve a range of ports that includes it (Hyper-V, WinNAT): check with \`netsh interface ipv4 show excludedportrange protocol=tcp\`, and for a process holding it, \`netstat -ano | findstr :${port}\`; `),
			e.message,
		);
		const free = Number(m[1]);
		assert.notEqual(free, port);
		assert.equal(await binds(free), true, "the port it names binds");
		// A holder named, or not Windows: no reservation hint.
		assert.doesNotMatch((await explainTaken(dir, port, "win32", "pid 7 listens on it")).message, /netsh/);
		assert.doesNotMatch((await explainTaken(dir, port, "linux", "")).message, /netsh/);
	} finally {
		await new Promise<void>((ok) => blocker.close(() => ok()));
		rmSync(dir, { recursive: true, force: true });
	}
});

test("windowsReserved names no port when none binds", () => {
	assert.equal(
		windowsReserved(5123, null),
		"no process brij can see holds it; Windows may reserve a range of ports that includes it (Hyper-V, WinNAT): check with `netsh interface ipv4 show excludedportrange protocol=tcp`, and for a process holding it, `netstat -ano | findstr :5123`",
	);
});

// Windows refuses a bind in a reserved (Hyper-V, WinNAT) range with EACCES, not EADDRINUSE.
test("listenFailed explains EADDRINUSE anywhere and EACCES on Windows only, else gives the plain error", async () => {
	const dir = makeHero();
	const err = (code: string) => Object.assign(new Error(`listen ${code} 127.0.0.1:5123`), { code });
	const seen: NodeJS.Platform[] = [];
	const explain = async (_main: string, port: number, platform: NodeJS.Platform) => {
		seen.push(platform);
		return new BrijError(`explained ${port}`, "port-taken", 409);
	};
	try {
		assert.equal((await listenFailed(dir, 5123, err("EACCES"), "win32", explain)).message, "explained 5123");
		assert.equal((await listenFailed(dir, 5123, err("EADDRINUSE"), "linux", explain)).message, "explained 5123");
		assert.deepEqual(seen, ["win32", "linux"]);
		const plain = await listenFailed(dir, 5123, err("EACCES"), "linux", explain);
		assert.equal(plain.message, "brij: listen EACCES 127.0.0.1:5123");
		assert.equal(plain.code, "failed");
		assert.equal(seen.length, 2, "EACCES off Windows isn't explained");
		// With the real explainTaken, EACCES on Windows reads as a taken port.
		const real = await listenFailed(dir, 5123, err("EACCES"), "win32");
		assert.equal(real.code, "port-taken");
		assert.match(real.message, /^brij: port 5123 is taken/);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("listenFailed gives the plain error when explaining rejects", async () => {
	const dir = makeHero();
	const err = (code: string) => Object.assign(new Error(`listen ${code} 127.0.0.1:5123`), { code });
	const explain = () => Promise.reject(new Error("boom"));
	try {
		const acces = await listenFailed(dir, 5123, err("EACCES"), "win32", explain);
		assert.equal(acces.message, "brij: listen EACCES 127.0.0.1:5123");
		assert.equal(acces.code, "failed");
		const inUse = await listenFailed(dir, 5123, err("EADDRINUSE"), "win32", explain);
		assert.equal(inUse.code, "port-taken");
		assert.equal(inUse.message, "brij: port 5123 is taken; set another with --port <n> or brij.port in .nosedive/local/config.yaml");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("freePortNear names the next port that binds after a taken one", async () => {
	const blocker = createServer();
	try {
		await new Promise<void>((ok) => blocker.listen(0, "127.0.0.1", ok));
		const port = (blocker.address() as { port: number }).port;
		const free = await freePortNear(port);
		assert.ok(free !== null && free !== port && (await binds(free)));
	} finally {
		await new Promise<void>((ok) => blocker.close(() => ok()));
	}
});
