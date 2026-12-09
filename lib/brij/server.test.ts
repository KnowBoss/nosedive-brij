import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pidAlive } from "./hero.ts";
import { bridgeTokenFile, capeSources, capeVersion, checkHold, defaultPort, holderFile, readHolder, serve, tokenFile } from "./server.ts";
import { call, makeHero, opts, ROOT, withServer } from "./test-hero.ts";

// Ported from team-nosedive's bridge cape (capes/bridge/src/i92dab55a…test.ts, frozen 2026-12-09): its serve, token,
// origin, CSP and single-holder tests, with brij's names. The claim and session-lifetime tests stay behind: brij runs on
// its own until brij:stop (decision brij-lifetime), and katy holds the claim.

test("brij serves on 127.0.0.1, records its hold in .nosedive/local/brij/serve.json, and its link carries the token", async () => {
	await withServer(async (s, _t, dir) => {
		assert.equal(s.url, `http://localhost:${s.port}/?t=${s.token}`);
		assert.deepEqual(readHolder(dir), { pid: process.pid, port: s.port, since: s.since, version: s.version?.hash ?? null });
		assert.equal(holderFile(dir), join(dir, ".nosedive", "local", "brij", "serve.json"));
		assert.equal((await call(s.port, "GET", "/api/state", { "x-brij-token": s.token })).status, 200);
	});
});

test("brij refuses without the token, with a wrong one, or from another origin", async () => {
	await withServer(async (s) => {
		assert.equal((await call(s.port, "GET", "/")).status, 401);
		assert.equal((await call(s.port, "GET", "/api/state")).status, 401);
		assert.equal((await call(s.port, "GET", "/api/state", { "x-brij-token": "nope" })).status, 401);
		assert.equal((await call(s.port, "POST", "/api/message", { "x-brij-token": "x".repeat(s.token.length) }, { text: "push" })).status, 401);
		assert.equal((await call(s.port, "POST", "/api/message", { "x-brij-token": s.token, origin: "https://evil.example" }, { text: "push" })).status, 403);
		assert.equal((await call(s.port, "POST", "/api/message", { "x-brij-token": s.token, "sec-fetch-site": "cross-site" }, { text: "push" })).status, 403);
		assert.equal((await call(s.port, "GET", "/api/state", { "x-brij-token": s.token, host: "evil.example" })).status, 403, "DNS rebinding: a foreign Host");
		assert.equal((await call(s.port, "GET", "/api/state", { "x-brij-token": s.token, origin: `http://localhost:${s.port}` })).status, 200);
		assert.equal((await call(s.port, "GET", "/api/state", { "x-bridge-token": s.token })).status, 401, "the bridge's header name is gone");
	});
});

test("brij trades the URL token for a cookie, then serves the page with a CSP nonce, framed by nothing", async () => {
	await withServer(async (s) => {
		const first = await call(s.port, "GET", `/?t=${s.token}`);
		assert.equal(first.status, 302);
		assert.equal(first.headers.location, "/");
		const cookie = String(first.headers["set-cookie"]).split(";")[0]!;
		assert.match(cookie, new RegExp(`^brij_t_${s.port}=`));
		assert.match(String(first.headers["set-cookie"]), /HttpOnly; SameSite=Lax; Path=\//);
		const pageRes = await call(s.port, "GET", "/", { cookie });
		assert.equal(pageRes.status, 200);
		const csp = String(pageRes.headers["content-security-policy"]);
		const nonce = csp.match(/nonce-([^']+)/)?.[1];
		assert.ok(nonce && pageRes.body.includes(`<script nonce="${nonce}">`));
		assert.match(csp, /script-src 'nonce-[^']+';/, "only its own nonce'd script");
		assert.ok(!csp.includes("unsafe-eval") && !/script-src[^;]*unsafe-inline/.test(csp));
		assert.match(csp, /frame-src 'self' http: https:; frame-ancestors 'none'/);
		assert.equal(pageRes.headers["x-frame-options"], "DENY");
		assert.ok(pageRes.body.includes('<span class="brand">Brij</span>') && pageRes.body.includes("<title>Brij</title>"), "the header says Brij");
		assert.equal((await call(s.port, "GET", "/api/state", { cookie })).status, 200);
		assert.notEqual(nonce, String((await call(s.port, "GET", "/", { cookie })).headers["content-security-policy"]).match(/nonce-([^']+)/)?.[1], "a new nonce each load");
	});
});

test("brij serves /katy behind the token, framable by its own origin only, and opens standalone through the link", async () => {
	await withServer(async (s) => {
		assert.equal((await call(s.port, "GET", "/katy")).status, 401, "no token");
		const r = await call(s.port, "GET", `/katy?t=${s.token}`);
		assert.equal(r.status, 302);
		assert.equal(r.headers.location, "/katy", "the link lands on the page it named");
		const a = await call(s.port, "GET", "/katy", { cookie: `brij_t_${s.port}=${s.token}` });
		assert.equal(a.status, 200);
		assert.equal(a.headers["x-frame-options"], "SAMEORIGIN");
		assert.match(String(a.headers["content-security-policy"]), /frame-ancestors 'self'/);
		assert.ok(a.body.includes('data-testid="katy-pool"'));
	});
});

test("brij's state says the conversation is katy's, and who serves: its boot, version and update", async () => {
	await withServer(async (s) => {
		const st = JSON.parse((await call(s.port, "GET", "/api/state", { "x-brij-token": s.token })).body);
		assert.deepEqual(Object.keys(st), ["brij"]);
		assert.deepEqual(st.brij.conversation, { from: "katy", ready: false, why: "the conversation comes from katy: brij shows it here once katy:rpc serves it" });
		assert.equal(st.brij.katy, null, "no katy read yet: the header says no katy");
		assert.equal(st.brij.pid, process.pid);
		assert.equal(st.brij.port, s.port);
	});
});

test("brij answers none of the bridge's chat endpoints until katy serves the conversation, even with the token", async () => {
	await withServer(async (s) => {
		const auth = { "x-brij-token": s.token };
		for (const path of ["/api/message", "/api/reply", "/api/undo", "/api/retract", "/api/resolve", "/api/agents", "/api/pr", "/api/approval", "/api/decide", "/api/prompt", "/api/push"]) {
			assert.equal((await call(s.port, "POST", path, auth, { text: "x" })).status, 404, `POST ${path}`);
			assert.equal((await call(s.port, "GET", path, auth)).status, 404, `GET ${path}`);
		}
	});
});

test("brij refuses while another live brij holds the hero", async () => {
	const dir = makeHero();
	const other = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore" });
	try {
		mkdirSync(join(dir, ".nosedive", "local", "brij"), { recursive: true });
		writeFileSync(holderFile(dir), JSON.stringify({ pid: other.pid, port: 47123, since: "2026-12-04T10:00:00Z", version: null }));
		await assert.rejects(serve(opts(dir).opts), (e: Error & { code?: string }) => /brij already runs for this hero \(pid \d+, port 47123/.test(e.message) && e.code === "taken");
		assert.equal(readHolder(dir)!.pid, other.pid, "the live holder's record is left alone");
	} finally {
		other.kill();
		rmSync(dir, { recursive: true, force: true });
	}
});

test("brij takes over a stale holder, whose pid is gone, and removes its own record on stop", async () => {
	const dir = makeHero();
	const gone = spawnSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"], { encoding: "utf8" });
	const deadPid = Number(gone.stdout);
	assert.equal(pidAlive(deadPid), false);
	mkdirSync(join(dir, ".nosedive", "local", "brij"), { recursive: true });
	writeFileSync(holderFile(dir), JSON.stringify({ pid: deadPid, port: 47123, since: "2026-12-01", version: null }));
	const t = opts(dir);
	const s = await serve(t.opts);
	try {
		assert.equal(readHolder(dir)!.pid, process.pid);
		assert.ok(t.err.some((l) => /stale holder record/.test(l)));
		assert.deepEqual(checkHold(dir), { stale: readHolder(dir) }, "its own record never blocks it");
	} finally {
		s.stop("test over");
		await s.done;
	}
	assert.equal(existsSync(holderFile(dir)), false);
	rmSync(dir, { recursive: true, force: true });
});

test("brij's fixed port comes from config (brij.port), else from the hero's id, as the bridge derived it", () => {
	const dir = makeHero();
	try {
		const derived = defaultPort(dir);
		assert.ok(derived >= 47000 && derived < 48000);
		writeFileSync(join(dir, ".nosedive", "config.yaml"), "id: 019fc860-8718-77d3-9554-731b964e6b15\n");
		assert.equal(defaultPort(dir), 47862, "team-nosedive keeps its port");
		writeFileSync(join(dir, ".nosedive", "config.yaml"), `id: ${ROOT}\n`);
		assert.equal(defaultPort(dir), derived, "stable");
		writeFileSync(join(dir, ".nosedive", "config.yaml"), `id: ${ROOT}\n`);
		assert.equal(defaultPort(dir), derived, "from the id");
		writeFileSync(join(dir, ".nosedive", "config.yaml"), "id: 01a1bd49-0000-7000-8000-000000000000\n");
		assert.notEqual(defaultPort(dir), derived);
		writeFileSync(join(dir, ".nosedive", "local", "config.yaml"), "bridge:\n  port: 4998\n");
		assert.notEqual(defaultPort(dir), 4998, "the bridge's key is not brij's");
		writeFileSync(join(dir, ".nosedive", "local", "config.yaml"), "brij:\n  port: 4999\n");
		assert.equal(defaultPort(dir), 4999);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("brij refuses a taken port, naming how to pick another", async () => {
	await withServer(async (s, _t, dir) => {
		rmSync(holderFile(dir));
		await assert.rejects(serve(opts(dir, { port: s.port }).opts), (e: Error & { code?: string }) => e.code === "port-taken" && /port \d+ is taken; set another with --port <n> or brij.port/.test(e.message));
		assert.equal(existsSync(holderFile(dir)), false, "no hold recorded for a server that never listened");
	});
});

test("brij keeps one token across starts, in a 0600 file under .nosedive/local/brij, so its link never changes", async () => {
	const dir = makeHero();
	try {
		const first = await serve(opts(dir).opts);
		first.stop();
		await first.done;
		assert.equal(tokenFile(dir), join(dir, ".nosedive", "local", "brij", "token"));
		assert.equal(readFileSync(tokenFile(dir), "utf8").trim(), first.token);
		if (process.platform !== "win32") assert.equal(statSync(tokenFile(dir)).mode & 0o777, 0o600);
		chmodSync(tokenFile(dir), 0o644);
		const second = await serve(opts(dir).opts);
		second.stop();
		await second.done;
		assert.equal(second.token, first.token, "the same token");
		assert.equal(second.url, `http://localhost:${second.port}/?t=${first.token}`, "the same link on the hero's fixed port (tests pick a free one)");
		if (process.platform !== "win32") assert.equal(statSync(tokenFile(dir)).mode & 0o777, 0o600, "a looser file is tightened");
		spawnSync("git", ["-C", dir, "add", "-A"]);
		assert.equal(spawnSync("git", ["-C", dir, "check-ignore", "-q", tokenFile(dir)]).status, 0, "under .nosedive/local, which heroes ignore");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("brij's first start takes the bridge's token, once, so the bridge's link keeps working; the bridge's file stays", async () => {
	const dir = makeHero();
	try {
		const old = "B".repeat(32);
		writeFileSync(bridgeTokenFile(dir), `${old}\n`, { mode: 0o600 });
		const t = opts(dir);
		const s = await serve(t.opts);
		s.stop();
		await s.done;
		assert.equal(s.token, old);
		assert.ok(t.err.some((l) => /took the bridge's token/.test(l)));
		assert.equal(readFileSync(bridgeTokenFile(dir), "utf8").trim(), old, "left alone: a running bridge still reads it");
		writeFileSync(bridgeTokenFile(dir), `${"C".repeat(32)}\n`);
		const again = await serve(opts(dir).opts);
		again.stop();
		await again.done;
		assert.equal(again.token, old, "read once: brij's own token wins after");
		rmSync(tokenFile(dir));
		writeFileSync(bridgeTokenFile(dir), "short\n");
		const fresh = await serve(opts(dir).opts);
		fresh.stop();
		await fresh.done;
		assert.match(fresh.token, /^[A-Za-z0-9_-]{32,}$/, "a malformed bridge token is ignored");
		assert.notEqual(fresh.token, "short");
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

function capeRepo(): string {
	const dir = mkdtempSync(join(tmpdir(), "brij-cape-"));
	const git = (...a: string[]) => spawnSync("git", ["-C", dir, "-c", "user.email=t@t", "-c", "user.name=t", ...a], { encoding: "utf8" });
	git("init", "-q");
	mkdirSync(join(dir, "capes", "brij"), { recursive: true });
	writeFileSync(join(dir, "capes", "brij", "a.ts"), "1\n");
	git("add", "-A");
	git("commit", "-q", "-m", "feat(brij-serves-chat): first");
	writeFileSync(join(dir, "other.md"), "x\n");
	git("add", "-A");
	git("commit", "-q", "-m", "docs: not the cape");
	return dir;
}
const commitCape = (dir: string, text: string, subject: string) => {
	writeFileSync(join(dir, "capes", "brij", "a.ts"), text);
	spawnSync("git", ["-C", dir, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qam", subject]);
};

test("brij knows its version (the last commit touching the cape) and its boot, in the state and the page", async () => {
	const repo = capeRepo();
	const cape = join(repo, "capes", "brij");
	try {
		const v = capeVersion(cape)!;
		assert.equal(v.subject, "feat(brij-serves-chat): first", "the cape's last commit, not the checkout's");
		assert.match(v.hash, /^[0-9a-f]{7,}$/);
		assert.equal(capeVersion(tmpdir()), null, "not a checkout: no version");
		let boot = "";
		await withServer(async (s) => {
			const st = JSON.parse((await call(s.port, "GET", "/api/state", { "x-brij-token": s.token })).body);
			assert.deepEqual(st.brij.version, v);
			assert.equal(st.brij.update, null);
			boot = st.brij.boot;
			assert.ok(boot.length >= 8);
			const html = (await call(s.port, "GET", "/", { cookie: `brij_t_${s.port}=${s.token}` })).body;
			assert.ok(html.includes(`var BOOT = "${boot}";var VERSION = "${v.hash}";`), "the page keeps what it loaded with");
		}, { version: { dir: cape } });
		await withServer(async (s) => {
			const st = JSON.parse((await call(s.port, "GET", "/api/state", { "x-brij-token": s.token })).body);
			assert.notEqual(st.brij.boot, boot, "a new boot on every start: an older page reloads");
		}, { version: { dir: cape } });
	} finally {
		rmSync(repo, { recursive: true, force: true });
	}
});

test("brij sees newer cape commits in its checkout: a Brij update in the state, said once", async () => {
	const repo = capeRepo();
	const cape = join(repo, "capes", "brij");
	try {
		const from = capeVersion(cape)!.hash;
		await withServer(async (s, t) => {
			const state = async () => JSON.parse((await call(s.port, "GET", "/api/state", { "x-brij-token": s.token })).body).brij;
			// A commit elsewhere in the checkout is no update.
			writeFileSync(join(repo, "other.md"), "y\n");
			spawnSync("git", ["-C", repo, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qam", "docs: still not the cape"]);
			await new Promise((ok) => setTimeout(ok, 200));
			assert.equal((await state()).update, null);
			commitCape(repo, "2\n", "feat(brij-serves-chat): second");
			commitCape(repo, "3\n", "feat(brij-serves-chat): third");
			const to = capeVersion(cape)!.hash;
			const deadline = Date.now() + 5000;
			while (!(await state()).update && Date.now() < deadline) await new Promise((ok) => setTimeout(ok, 50));
			const b = await state();
			assert.equal(b.version.hash, from, "the server still runs what it started with");
			assert.deepEqual(b.update.commits.map((c: { subject: string }) => c.subject), ["feat(brij-serves-chat): third", "feat(brij-serves-chat): second"]);
			assert.equal(b.update.from, from);
			assert.equal(b.update.to, to);
			await new Promise((ok) => setTimeout(ok, 200));
			assert.equal(t.err.filter((l) => l.startsWith("brij: update ")).length, 1, "said once");
		}, { version: { dir: cape, checkMs: 40 } });
	} finally {
		rmSync(repo, { recursive: true, force: true });
	}
});

test("brij's version comes from the hero's newest brij build: a local cape's source, else its clone", () => {
	const dir = makeHero();
	try {
		assert.deepEqual(capeSources(dir), []);
		mkdirSync(join(dir, ".nosedive", "capes"), { recursive: true });
		writeFileSync(
			join(dir, ".nosedive", "capes", "manifest.json"),
			JSON.stringify([
				{ shortName: "katy", repo: "k", builtAt: "2026-12-09T10:00:00Z" },
				{ shortName: "brij", repo: "old", builtAt: "2026-12-08T10:00:00Z" },
				{ shortName: "brij", repo: "new", builtAt: "2026-12-09T10:00:00Z" },
				{ shortName: "brij", source: "/src/brij", builtAt: "2026-12-07T10:00:00Z" },
			]),
		);
		assert.deepEqual(capeSources(dir), [join(dir, ".nosedive", "capes", "src", "new"), join(dir, ".nosedive", "capes", "src", "old"), "/src/brij"]);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("brij's events stream sends the state first, then says bye when it stops", async () => {
	const dir = makeHero();
	const s = await serve(opts(dir).opts);
	try {
		const { request } = await import("node:http");
		const text = await new Promise<string>((done, fail) => {
			const req = request({ host: "127.0.0.1", port: s.port, path: "/api/events", headers: { host: `localhost:${s.port}`, "x-brij-token": s.token } }, (res) => {
				let t = "";
				res.on("data", (d) => {
					t += d;
					if (t.includes("event: state")) s.stop("test over");
				});
				res.on("end", () => done(t));
			});
			req.on("error", fail);
			req.end();
		});
		assert.match(text, /^retry: 2000\n\nevent: state\ndata: \{"brij":/);
		assert.match(text, /event: bye\ndata: \{"why":"test over"\}/);
	} finally {
		s.stop();
		await s.done;
		rmSync(dir, { recursive: true, force: true });
	}
});
