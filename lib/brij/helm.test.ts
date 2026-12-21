import assert from "node:assert/strict";
import { appendFileSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fingerprint } from "./helm-channel.ts";
import { CHUNK_BYTES, MAX_BODY_BASE64, MAX_IN_FLIGHT } from "./helm-conn.ts";
import { addSession, devicesFile, readDevices, SESSION_MS } from "./helm-devices.ts";
import { relayBase, saveSignIn } from "./helm-relay.ts";
import { fakeRelay, makeDevice, pageChannel, type PageDevice } from "./helm-test-kit.ts";
import { fromBase32, readTotp, totp } from "./helm-totp.ts";
import { helmEnabled, helmRevokeAction, helmStatusAction, linkFile, startHelm } from "./helm.ts";
import { makeHero, ROOT, runImpl } from "./test-hero.ts";

const CREDENTIAL = "cred-" + "x".repeat(40);
const TOKEN = "T".repeat(32);

/** A stand-in for brij's own port: records what reaches it, and answers per path. */
async function loopback(t: TestContext) {
	const hits: { method: string; url: string; headers: IncomingMessage["headers"]; body: string; closed: boolean }[] = [];
	const routes = new Map<string, (req: IncomingMessage, res: ServerResponse, hit: (typeof hits)[number]) => void>();
	const server = createServer((req, res) => {
		let body = "";
		req.on("data", (d) => (body += d));
		req.on("end", () => {
			const hit = { method: req.method ?? "", url: req.url ?? "", headers: req.headers, body, closed: false };
			hits.push(hit);
			res.on("close", () => (hit.closed = true));
			const route = routes.get((req.url ?? "").split("?")[0]!);
			if (route) return route(req, res, hit);
			res.writeHead(200, { "content-type": "text/plain", "set-cookie": "a=b", connection: "keep-alive", "content-security-policy": "default-src 'none'" });
			res.end(`hello ${req.method} ${req.url}`);
		});
	});
	await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
	t.after(() => new Promise<void>((ok) => { server.closeAllConnections(); server.close(() => ok()); }));
	return { port: (server.address() as AddressInfo).port, hits, routes };
}

/** A hero with helm on, signed in to a fake relay, and helm started against a loopback stand-in at a fixed clock. */
async function setup(t: TestContext, extra: { now?: () => number } = {}) {
	const hero = makeHero();
	appendFileSync(join(hero, ".nosedive", "local", "config.yaml"), "brij:\n  helm: true\n");
	const relay = await fakeRelay(CREDENTIAL);
	t.after(() => relay.close());
	saveSignIn(hero, { relay: relay.url, handle: "pilot", credential: CREDENTIAL, origin: "https://pilot-helm.nosedive.dev", installId: "i".repeat(43) });
	const target = await loopback(t);
	let clock = 1_800_000_000_000;
	const now = extra.now ?? (() => clock);
	const log: string[] = [];
	const helm = startHelm({ main: hero, port: target.port, token: TOKEN, err: (l) => log.push(l), relay: relay.url, backoff: () => 20, keepaliveMs: 60_000, now })!;
	t.after(() => helm.stop());
	await relay.until(() => relay.live() !== undefined, 5000, "brij's socket");
	await relay.until(() => helm.view().enabled && (helm.view() as { state: string }).state === "connected", 5000, "connected");
	const secret = () => fromBase32(readTotp(hero)!.secret);
	let n = 0;
	/** A page on a new channel, through the relay, its handshake done. */
	const page = async (device?: PageDevice) => {
		const id = `ch${++n}`;
		const inbox = relay.open(id);
		const dev = device ?? (await makeDevice());
		const p = await pageChannel((text) => relay.send(id, text), inbox, dev, relay.until);
		return { id, dev, p };
	};
	return { hero, relay, target, helm, log, secret, page, tick: (ms: number) => (clock += ms), now: () => now() };
}

test("helm is off by default; brij.helm: true in the hero's local or shared config turns it on", () => {
	const hero = makeHero();
	assert.equal(helmEnabled(hero), false);
	assert.equal(startHelm({ main: hero, port: 1, token: TOKEN, err: () => {} }), null, "off: nothing starts");
	appendFileSync(join(hero, ".nosedive", "config.yaml"), "brij:\n  port: 47100\n  helm: on\n");
	assert.equal(helmEnabled(hero), true);
	appendFileSync(join(hero, ".nosedive", "local", "config.yaml"), "brij:\n  helm: false\n");
	assert.equal(helmEnabled(hero), false, "the local config wins");
});

test("the relay base: https anywhere, http or ws only on localhost, the origin only", () => {
	assert.equal(relayBase(undefined), "https://helm.nosedive.dev");
	assert.equal(relayBase(""), "https://helm.nosedive.dev");
	assert.equal(relayBase("ws://localhost:8787"), "http://localhost:8787");
	assert.equal(relayBase("http://127.0.0.1:8787/"), "http://127.0.0.1:8787");
	assert.equal(relayBase("wss://relay.example"), "https://relay.example");
	assert.throws(() => relayBase("http://relay.example"), /only on localhost/);
	assert.throws(() => relayBase("ws://10.0.0.1:1"), /only on localhost/);
	assert.throws(() => relayBase("https://relay.example/path"), /origin/);
	assert.throws(() => relayBase("ftp://x"), /https/);
});

test("signed out: helm on but no sign-in says how to sign in, and dials nothing", () => {
	const hero = makeHero();
	appendFileSync(join(hero, ".nosedive", "local", "config.yaml"), "brij:\n  helm: true\n");
	const log: string[] = [];
	const helm = startHelm({ main: hero, port: 1, token: TOKEN, err: (l) => log.push(l), relay: "http://127.0.0.1:1" })!;
	assert.equal((helm.view() as { state: string }).state, "signed-out");
	assert.match(log.join("\n"), /brij:helm --login/);
	assert.equal(JSON.parse(readFileSync(linkFile(hero), "utf8")).state, "signed-out");
});

test("brij dials the relay with its credential on /helm/<hero id>, reconnects after a drop, and stops on 4401", async (t) => {
	const s = await setup(t);
	const first = s.relay.live()!;
	assert.equal(first.path, `/helm/${ROOT}`);
	assert.equal(first.auth, `Bearer ${CREDENTIAL}`);
	first.drop();
	await s.relay.until(() => s.relay.conns.length === 2 && !s.relay.conns[1]!.closed, 5000, "a reconnect");
	await s.relay.until(() => (s.helm.view() as { state: string }).state === "connected", 5000, "connected again");
	assert.match(s.log.join("\n"), /dropped: reconnecting/);
	s.relay.live()!.closeWith(4401);
	await s.relay.until(() => (s.helm.view() as { state: string }).state === "stopped", 5000, "stopped");
	assert.match(s.log.join("\n"), /brij:helm --login/);
	await new Promise((r) => setTimeout(r, 150));
	assert.equal(s.relay.conns.length, 2, "no reconnect after the relay revoked the sign-in");
});

test("handshake: a page running secure-client's handshake gets brij's key and auth-required; nothing reaches loopback before auth-ok", async (t) => {
	const s = await setup(t);
	const { p } = await s.page();
	assert.equal(p.helmPublic, JSON.parse(readFileSync(join(s.hero, ".nosedive", "local", "brij", "helm-identity.json"), "utf8")).publicKey);
	assert.deepEqual(await p.next(), { type: "auth-required", hero: ROOT, name: "team", totp: true });
	await p.send({ type: "req", id: "r1", method: "GET", path: "/api/state", headers: {} });
	assert.deepEqual(await p.next(), { type: "error", code: "unauthenticated" });
	await p.send({ type: "cancel", id: "r1" });
	assert.deepEqual(await p.next(), { type: "error", code: "unauthenticated" });
	assert.equal(s.target.hits.length, 0, "nothing reached brij's port");
	// The relay saw only the hellos and ciphertext.
	const sent = s.relay.live()!.sent.filter((x) => x !== "ping").map((x) => JSON.parse(x) as { data?: string });
	assert.ok(sent.slice(1).every((e) => !e.data || JSON.parse(e.data).type === "encrypted"));
});

test("TOTP over the channel: wrong counts down, right opens the device for 30 days, the same code twice is refused, five wrong lock", async (t) => {
	const s = await setup(t);
	const a = await s.page();
	await a.p.next();
	await a.p.send({ type: "totp", code: "000000" === totp(s.secret(), s.now()) ? "111111" : "000000" });
	assert.deepEqual(await a.p.next(), { type: "auth-failed", remaining: 4 });
	const code = totp(s.secret(), s.now());
	await a.p.send({ type: "totp", code });
	const ok = await a.p.next();
	assert.deepEqual(ok, { type: "auth-ok", expires: new Date(s.now() + SESSION_MS).toISOString() });
	assert.deepEqual(readDevices(s.hero, s.now()).map((d) => d.fp), [fingerprint(a.dev.publicKey)]);
	// Another device can't reuse that code (the replay guard).
	const b = await s.page();
	await b.p.next();
	await b.p.send({ type: "totp", code });
	assert.deepEqual(await b.p.next(), { type: "auth-failed", remaining: 4 }, "the failures before the right code were cleared");
	for (const left of [3, 2, 1]) {
		await b.p.send({ type: "totp", code: "abc" });
		assert.deepEqual(await b.p.next(), { type: "auth-failed", remaining: left });
	}
	await b.p.send({ type: "totp", code: "abc" });
	const locked = await b.p.next();
	assert.equal(locked.type, "auth-locked");
	assert.equal(locked.until, new Date(s.now() + 5 * 60_000).toISOString());
	s.tick(30_000);
	await b.p.send({ type: "totp", code: totp(s.secret(), s.now()) });
	assert.equal((await b.p.next()).type, "auth-locked", "a right code while locked");
	assert.equal(s.target.hits.length, 0);
});

test("session reuse: the same device on a new channel gets auth-ok at once; a revoked one is asked again, mid-channel too", async (t) => {
	const s = await setup(t);
	const a = await s.page();
	await a.p.next();
	await a.p.send({ type: "totp", code: totp(s.secret(), s.now()) });
	assert.equal((await a.p.next()).type, "auth-ok");
	const again = await s.page(a.dev);
	assert.equal((await again.p.next()).type, "auth-ok", "no TOTP for a live session");
	// Revoked (brij:helm --revoke, or the page's Revoke): the open channel's next frame is refused and asks again.
	const out = await runImpl(helmRevokeAction, s.hero, { revoke: fingerprint(a.dev.publicKey).replace(/:/g, "") });
	assert.deepEqual(out.json, { ok: true, revoked: [fingerprint(a.dev.publicKey)] });
	await again.p.send({ type: "req", id: "x", method: "GET", path: "/", headers: {} });
	assert.equal((await again.p.next()).type, "auth-required");
	assert.deepEqual(await again.p.next(), { type: "error", code: "unauthenticated" });
	assert.equal(s.target.hits.length, 0);
	const fresh = await s.page(a.dev);
	assert.equal((await fresh.p.next()).type, "auth-required", "a new channel asks too");
	// An expired session is no session.
	addSession(s.hero, a.dev.publicKey, "x", s.now());
	assert.equal((await (await s.page(a.dev)).p.next()).type, "auth-ok");
	s.tick(SESSION_MS + 1);
	assert.equal((await (await s.page(a.dev)).p.next()).type, "auth-required", "30 days on");
	assert.deepEqual(readDevices(s.hero, s.now()), []);
});

/** A page with an open session. */
async function authed(s: Awaited<ReturnType<typeof setup>>) {
	const c = await s.page();
	await c.p.next();
	await c.p.send({ type: "totp", code: totp(s.secret(), s.now()) });
	assert.equal((await c.p.next()).type, "auth-ok");
	return c.p;
}

/** Reads one request's frames up to its end (or res-error). */
async function collect(p: Awaited<ReturnType<typeof authed>>, id: string) {
	const frames: Record<string, any>[] = [];
	for (;;) {
		const f = await p.next();
		assert.equal(f.id, id, JSON.stringify(f));
		frames.push(f);
		if (f.type === "end" || f.type === "res-error") return frames;
	}
}

test("req/res/chunk/end: replayed on brij's own port with its token and a same-origin loopback face; only allowed headers pass; hop-by-hop and set-cookie dropped", async (t) => {
	const s = await setup(t);
	const p = await authed(s);
	await p.send({ type: "req", id: "a1", method: "GET", path: "/katy?x=1", headers: { accept: "text/html", "x-brij-page-key": "pk", "x-brij-token": "forged", "x-brij-helm": "forged", cookie: "c=1", authorization: "Bearer z", "x-helm-navigate": "1", host: "evil" } });
	const frames = await collect(p, "a1");
	assert.equal(frames[0]!.type, "res");
	assert.equal(frames[0]!.status, 200);
	assert.equal(frames[0]!.headers["content-security-policy"], "default-src 'none'", "CSP passes through");
	assert.equal(frames[0]!.headers["set-cookie"], undefined);
	assert.equal(frames[0]!.headers.connection, undefined);
	assert.equal(Buffer.concat(frames.filter((f) => f.type === "chunk").map((f) => Buffer.from(f.data, "base64"))).toString(), "hello GET /katy?x=1");
	const hit = s.target.hits[0]!;
	assert.equal(hit.headers.host, `127.0.0.1:${s.target.port}`);
	assert.equal(hit.headers.origin, `http://127.0.0.1:${s.target.port}`);
	assert.equal(hit.headers["sec-fetch-site"], "same-origin");
	assert.equal(hit.headers["sec-fetch-mode"], "navigate");
	assert.equal(hit.headers["x-brij-token"], TOKEN);
	assert.equal(hit.headers["x-brij-helm"], s.helm.via);
	assert.equal(hit.headers["x-brij-page-key"], "pk");
	assert.equal(hit.headers.accept, "text/html");
	assert.equal(hit.headers.cookie, undefined);
	assert.equal(hit.headers.authorization, undefined);
	assert.equal(hit.headers["x-helm-navigate"], undefined);
	// A POST's body, and cors for a non-navigation.
	await p.send({ type: "req", id: "a2", method: "POST", path: "/api/message", headers: { "content-type": "application/json" }, body: Buffer.from('{"text":"hi"}').toString("base64") });
	assert.equal((await collect(p, "a2")).at(-1)!.type, "end");
	assert.equal(s.target.hits[1]!.body, '{"text":"hi"}');
	assert.equal(s.target.hits[1]!.headers["sec-fetch-mode"], "cors");
	// Bad requests never reach brij.
	for (const bad of [{ path: "api" }, { path: "//evil/x" }, { method: "CONNECT", path: "/" }, { path: "/x y" }]) {
		await p.send({ type: "req", id: "b", method: "GET", headers: {}, ...bad });
		assert.equal((await p.next()).type, "res-error");
	}
	assert.equal(s.target.hits.length, 2);
});

test("a large body comes in chunks, each under 512 KiB of base64, and reassembles", async (t) => {
	const s = await setup(t);
	const big = Buffer.alloc(1_300_000, 7);
	big.write("start");
	s.target.routes.set("/big", (_req, res) => {
		res.writeHead(200, { "content-type": "application/octet-stream" });
		res.end(big);
	});
	const p = await authed(s);
	await p.send({ type: "req", id: "big", method: "GET", path: "/big", headers: {} });
	const frames = await collect(p, "big");
	const chunks = frames.filter((f) => f.type === "chunk");
	assert.ok(chunks.length >= 4, `${chunks.length} chunks`);
	assert.ok(chunks.every((c) => c.data.length < 512 * 1024));
	assert.ok(CHUNK_BYTES % 3 === 0 && Math.ceil(CHUNK_BYTES / 3) * 4 < 512 * 1024);
	assert.ok(Buffer.concat(chunks.map((c) => Buffer.from(c.data, "base64"))).equals(big));
	// The relay counts frames: the socket's 16-64 KiB reads go together in full chunks, not a frame each.
	assert.ok(chunks.length <= Math.ceil(big.length / CHUNK_BYTES) + 1, `${chunks.length} chunks for ${big.length} bytes`);
});

test("a body written in many small pieces goes in few chunk frames, and in order", async (t) => {
	const s = await setup(t);
	const pieces = Array.from({ length: 400 }, (_, i) => Buffer.alloc(2048, i % 251));
	s.target.routes.set("/many", (_req, res) => {
		res.writeHead(200, { "content-type": "application/javascript" });
		for (const piece of pieces) res.write(piece);
		res.end();
	});
	const p = await authed(s);
	await p.send({ type: "req", id: "many", method: "GET", path: "/many", headers: {} });
	const chunks = (await collect(p, "many")).filter((f) => f.type === "chunk");
	assert.ok(Buffer.concat(chunks.map((c) => Buffer.from(c.data, "base64"))).equals(Buffer.concat(pieces)));
	assert.ok(chunks.length <= 6, `${chunks.length} chunk frames for 400 writes`);
});

test("a request body over 512 KiB of base64 is refused with a res-error and never reaches brij; one at the limit passes", async (t) => {
	const s = await setup(t);
	const p = await authed(s);
	await p.send({ type: "req", id: "big-up", method: "POST", path: "/api/message", headers: { "content-type": "application/octet-stream" }, body: "A".repeat(MAX_BODY_BASE64 + 4) });
	assert.deepEqual(await p.next(), { type: "res-error", id: "big-up", message: "request body too large: at most 512 KiB of base64 through helm" });
	assert.equal(s.target.hits.length, 0);
	await p.send({ type: "req", id: "at-limit", method: "POST", path: "/api/message", headers: { "content-type": "application/octet-stream" }, body: "A".repeat(MAX_BODY_BASE64) });
	assert.equal((await collect(p, "at-limit")).at(-1)!.type, "end");
	assert.equal(s.target.hits[0]!.body.length, (MAX_BODY_BASE64 / 4) * 3);
});

test("SSE streams as chunks while it runs; cancel ends it at brij; closing the channel ends what's in flight", async (t) => {
	const s = await setup(t);
	let write: ((text: string) => void) | undefined;
	s.target.routes.set("/api/events", (_req, res) => {
		res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
		res.write("event: hello\ndata: 1\n\n");
		write = (text) => res.write(text);
	});
	const p = await authed(s);
	await p.send({ type: "req", id: "sse", method: "GET", path: "/api/events", headers: { accept: "text/event-stream", "last-event-id": "4" } });
	const head = await p.next();
	assert.deepEqual([head.type, head.status, head.headers["content-type"]], ["res", 200, "text/event-stream"]);
	assert.equal(Buffer.from((await p.next()).data, "base64").toString(), "event: hello\ndata: 1\n\n");
	write!("event: state\ndata: 2\n\n");
	assert.equal(Buffer.from((await p.next()).data, "base64").toString(), "event: state\ndata: 2\n\n", "each event as it comes, before any end");
	assert.equal(s.target.hits[0]!.headers["last-event-id"], "4");
	await p.send({ type: "cancel", id: "sse" });
	const hit = s.target.hits[0]!;
	await s.relay.until(() => hit.closed, 5000, "the cancelled request to close at brij");
	write!("event: late\ndata: 3\n\n");
	await new Promise((r) => setTimeout(r, 100));
	assert.equal(p.pending(), 0, "nothing more after cancel");
	// A second stream, cut by the channel closing.
	await p.send({ type: "req", id: "sse2", method: "GET", path: "/api/events", headers: {} });
	assert.equal((await p.next()).type, "res");
	await p.next();
	s.relay.closeChannel("ch1");
	await s.relay.until(() => s.target.hits[1]!.closed, 5000, "the channel's request to close at brij");
});

test("at most 16 requests in flight per channel; the 17th is refused, and a finished one frees its place", async (t) => {
	const s = await setup(t);
	const hold: ServerResponse[] = [];
	s.target.routes.set("/hang", (_req, res) => {
		res.writeHead(200, { "content-type": "text/plain" });
		res.write("x");
		hold.push(res);
	});
	const p = await authed(s);
	for (let i = 0; i < MAX_IN_FLIGHT; i++) await p.send({ type: "req", id: `h${i}`, method: "GET", path: "/hang", headers: {} });
	await s.relay.until(() => hold.length === MAX_IN_FLIGHT, 5000, "16 requests at brij");
	await p.send({ type: "req", id: "h16", method: "GET", path: "/hang", headers: {} });
	const frames: Record<string, any>[] = [];
	while (!frames.some((f) => f.id === "h16")) frames.push(await p.next());
	assert.deepEqual(frames.find((f) => f.id === "h16"), { type: "res-error", id: "h16", message: "too many requests in flight (16)" });
	hold[0]!.end();
	while (!frames.some((f) => f.id === "h0" && f.type === "end")) frames.push(await p.next());
	await p.send({ type: "req", id: "h17", method: "GET", path: "/hang", headers: {} });
	await s.relay.until(() => hold.length === MAX_IN_FLIGHT + 1, 5000, "the 17th once one ended");
	for (const r of hold) r.end();
});

test("bye closes the channel politely; a broken frame closes it", async (t) => {
	const s = await setup(t);
	const a = await s.page();
	await a.p.next();
	await a.p.send({ type: "bye" });
	assert.equal((await a.p.next()).type, "closed");
	const b = await s.page();
	await b.p.next();
	s.relay.send(b.id, JSON.stringify({ type: "encrypted", counter: "7", ciphertext: "AAAA" }));
	assert.equal((await b.p.next()).type, "closed");
	assert.match(s.log.join("\n"), /helm channel refused/);
});

test("brij:helm --status and --revoke: on, signed in, the link's state, brij's fingerprint and the devices; revoke all or one", async (t) => {
	const s = await setup(t);
	await authed(s);
	process.env.BRIJ_HELM_RELAY = s.relay.url;
	t.after(() => delete process.env.BRIJ_HELM_RELAY);
	const st = (await runImpl(helmStatusAction, s.hero)).json;
	assert.equal(st.ok, true);
	assert.equal(st.enabled, true);
	assert.equal(st.signedIn, true);
	assert.equal(st.handle, "pilot");
	assert.equal(st.link.state, "connected");
	assert.match(st.fingerprint, /^([0-9a-f]{2}:){15}[0-9a-f]{2}$/);
	assert.equal(st.devices.length, 1);
	const missing = await runImpl(helmRevokeAction, s.hero, { revoke: "00:11" });
	assert.equal(missing.failed, true);
	assert.equal(missing.json.code, "missing");
	assert.equal((await runImpl(helmRevokeAction, s.hero, { revoke: "all" })).json.revoked.length, 1);
	assert.deepEqual(JSON.parse(readFileSync(devicesFile(s.hero), "utf8")), { devices: [] });
});
