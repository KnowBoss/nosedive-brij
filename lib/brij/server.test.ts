import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { pidAlive, startTicks } from "./hero.ts";
import { findDoc, findVendor, readFile, resolveRead, worktreeDoc } from "./read.ts";
import { bridgeTokenFile, CAPE_DIR, capeSources, capeVersion, checkHold, defaultPort, holderFile, readHolder, serve, tokenFile, vendorDirs } from "./server.ts";
import { call, katyClient, makeHero, opts, ROOT, SHAPED, until, withServer } from "./test-hero.ts";

// Ported from the earlier bridge cape's tests: its serve, token,
// origin, CSP and single-holder tests, with brij's names. The claim and session-lifetime tests stay behind: brij runs on
// its own until brij:stop, and katy holds the claim.

test("brij serves on 127.0.0.1, records its hold in .nosedive/local/brij/serve.json, and its link carries the token", async () => {
	await withServer(async (s, _t, dir) => {
		assert.equal(s.url, `http://localhost:${s.port}/?t=${s.token}`);
		assert.deepEqual(readHolder(dir), { pid: process.pid, port: s.port, since: s.since, version: s.version?.hash ?? null, checkout: CAPE_DIR, startTicks: startTicks("self") ?? undefined });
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

test("/katy shows katy's agent pool as katy:agents reads it: a busy name with its worktree, branch, feat by title, and the idle ones", async () => {
	const FEAT = "01a25ba0-0000-7000-8000-0000000000f1";
	let wt = "";
	await withServer(
		async (s, _t, dir) => {
			const session = katyClient(dir);
			try {
				await session.call("agent", { name: "milo-hart", worktree: wt, feat: FEAT });
			} finally {
				await session.close();
			}
			const cookie = `brij_t_${s.port}=${s.token}`;
			const a = await until(() => call(s.port, "GET", "/katy", { cookie }), (r) => r.body.includes('data-agent="milo-hart"'), 10_000, "the pool");
			assert.equal(a.status, 200);
			assert.ok(a.body.includes("2 agents, 1 busy: katy runs up to 2 at once"), a.body);
			assert.match(String(a.headers["content-security-policy"]), /script-src 'nonce-([^']+)'/);
			const nonce = String(a.headers["content-security-policy"]).match(/script-src 'nonce-([^']+)'/)![1]!;
			assert.ok(a.body.includes(`<script nonce="${nonce}">`), "its one script carries the response's nonce");
			assert.ok(a.body.indexOf('data-agent="milo-hart" data-busy="true"') < a.body.indexOf('data-agent="ada-voss" data-busy="false"'), "busy first");
			assert.ok(a.body.includes(`<code>${wt}</code>`) && a.body.includes("<code>work/feat-a</code>"), "its worktree and branch");
			assert.ok(a.body.includes(`<a href="/read/kb/${FEAT}.md" title="Open the feat's doc in the reader">chat</a>`), "its feat, by title, opening in the reader");
			assert.ok(a.body.includes(`data-copy="${FEAT}" data-kind="feat"`), "its quid behind a copy button");
		},
		{},
		(dir) => {
			spawnSync("git", ["-C", dir, "config", "extensions.worktreeConfig", "true"]);
			spawnSync("git", ["-C", dir, "-c", "user.email=t@example.test", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"]);
			wt = `${dir}-wt`;
			spawnSync("git", ["-C", dir, "worktree", "add", "-q", "-b", "work/feat-a", wt]);
			writeFileSync(join(dir, ".nosedive", "local", "config.yaml"), "orchestrator:\n  subagents: [ada-voss, milo-hart]\n");
			writeFileSync(join(dir, "kb", `${FEAT}.md`), `---\nkind: goal\nid: ${FEAT}\nname: chat.brij\ngist: chat\n---\n\n# chat\n`);
		},
	);
	rmSync(wt, { recursive: true, force: true });
});

// nosedive-brij#169: a seat changing in katy reaches an open page as a `roster` event, the pool section drawn, no reload.
test("a seat changing in katy (a name placed in a worktree, a hire) sends a roster event with the pool redrawn on the open page's stream", async () => {
	let wt = "";
	await withServer(
		async (s, _t, dir) => {
			const { request } = await import("node:http");
			let text = "";
			const req = request({ host: "127.0.0.1", port: s.port, path: "/api/events", headers: { host: `localhost:${s.port}`, "x-brij-token": s.token } }, (res) => res.on("data", (d) => (text += d)));
			req.end();
			try {
				const cookie = `brij_t_${s.port}=${s.token}`;
				await until(() => call(s.port, "GET", "/katy", { cookie }), (r) => r.body.includes('data-agent="milo-hart" data-busy="false"'), 10_000, "katy serving, milo-hart idle");
				const rosters = () => [...text.matchAll(/event: roster\ndata: (.*)\n\n/g)].map((m) => JSON.parse(m[1]!).html as string);
				const before = rosters().length;
				const session = katyClient(dir);
				try {
					const t0 = Date.now();
					await session.call("agent", { name: "milo-hart", worktree: wt });
					const html = await until(() => rosters().slice(before), (r) => r.some((h) => h.includes('data-agent="milo-hart" data-busy="true"')), 5000, "a roster event with milo-hart busy");
					assert.ok(Date.now() - t0 < 3000, `within a second or two (${Date.now() - t0} ms)`);
					const pool = html.find((h) => h.includes('data-agent="milo-hart" data-busy="true"'))!;
					assert.ok(pool.startsWith('<section data-testid="katy-pool" data-sum="') && pool.includes(`<code>${wt}</code>`), "the pool section as /katy draws it");
					assert.ok(!pool.includes("katy-brains") && !pool.includes("katy-watches"), "the pool only");
					const n = rosters().length;
					// A hire: the roster's names in the local config, as katy:hire writes them.
					writeFileSync(join(dir, ".nosedive", "local", "config.yaml"), "orchestrator:\n  subagents: [ada-voss, milo-hart, cy-moss]\n");
					await until(() => rosters().slice(n), (r) => r.some((h) => h.includes('data-agent="cy-moss"')), 5000, "a hire");
				} finally {
					await session.close();
				}
			} finally {
				req.destroy();
			}
		},
		{ rosterMs: 100 },
		(dir) => {
			spawnSync("git", ["-C", dir, "config", "extensions.worktreeConfig", "true"]);
			spawnSync("git", ["-C", dir, "-c", "user.email=t@example.test", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"]);
			wt = `${dir}-wt`;
			spawnSync("git", ["-C", dir, "worktree", "add", "-q", "-b", "work/feat-a", wt]);
			writeFileSync(join(dir, ".nosedive", "local", "config.yaml"), "orchestrator:\n  subagents: [ada-voss, milo-hart]\n");
		},
	);
	rmSync(wt, { recursive: true, force: true });
});

// The header's two views, /brij and /hero; /home and /bridge redirect to /brij, the home view's
// route named after the app.
test("brij serves /brij and /hero behind the token, framable by its own origin only; /home and /bridge redirect to /brij", async () => {
	await withServer(async (s) => {
		const cookie = `brij_t_${s.port}=${s.token}`;
		for (const path of ["/brij", "/hero"]) {
			assert.equal((await call(s.port, "GET", path)).status, 401, `${path}: no token`);
			const r = await call(s.port, "GET", `${path}?t=${s.token}`);
			assert.deepEqual([r.status, r.headers.location], [302, path], `${path}: the link lands on the page it named`);
			const a = await call(s.port, "GET", path, { cookie });
			assert.equal(a.status, 200);
			assert.equal(a.headers["x-frame-options"], "SAMEORIGIN");
			const csp = String(a.headers["content-security-policy"]);
			assert.match(csp, /frame-ancestors 'self'/);
			const nonce = csp.match(/script-src 'nonce-([^']+)'/)![1]!;
			assert.ok(a.body.includes(`<script nonce="${nonce}">`), `${path}: its script carries the response's nonce`);
			assert.ok(!/http-equiv="refresh"/.test(a.body));
		}
		for (const path of ["/bridge", "/home"]) {
			const r = await call(s.port, "GET", `${path}?t=${s.token}`);
			assert.deepEqual([r.status, r.headers.location], [302, `/brij?t=${s.token}`], `${path} goes to /brij, the token along`);
			assert.equal((await call(s.port, "GET", path, { cookie })).headers.location, "/brij");
		}
		assert.equal((await call(s.port, "GET", "/bridge", { host: "evil.example" })).status, 403, "the loopback host check still applies");
	});
});

test("/brij with katy: presence, the Decides (counted in all efforts) and the agents, from katy's commands", async () => {
	await withServer(
		async (s, _t, dir) => {
			const cookie = `brij_t_${s.port}=${s.token}`;
			const session = katyClient(dir);
			try {
				await session.call("connect", { session: "s1", harness: "test", mode: "hook" });
				await session.call("ask", { session: "s1", question: "Ship the alpha?", options: ["Yes", "No"], title: "Ship it?" });
				const a = await until(() => call(s.port, "GET", "/brij", { cookie }), (r) => r.body.includes('data-testid="home-decides-count">1<'), 10_000, "the Decide");
				assert.ok(a.body.includes("Ship it?") && /data-thread="[^"]+"/.test(a.body), "the Decide opens its thread");
				assert.ok(/<span class="chip (ok|warn)">(listening|busy)<\/span>/.test(a.body) && a.body.includes("test session <code>s1</code>"), "katy's session and state");
				assert.ok(a.body.includes('<span class="chip ok">Ship</span>'), "the pilot's presence (here, shown as Ship)");
				assert.ok(a.body.includes('data-testid="home-busy">0</span><span>busy, 2 idle</span>'), "the agents");
				assert.ok(a.body.includes('data-testid="home-prs"'), "the open PRs, from katy:pr --list");
				assert.ok(!a.body.includes('data-testid="home-checkout"'));
			} finally {
				await session.close();
			}
		},
	);
});

test("/brij with no katy says so and shows brij's own: the checkout's branch and worktrees; /hero needs no katy", async () => {
	await withServer(
		async (s, _t, dir) => {
			const cookie = `brij_t_${s.port}=${s.token}`;
			const a = await until(() => call(s.port, "GET", "/brij", { cookie }), (r) => r.body.includes("katy cape"), 10_000, "the why");
			assert.ok(a.body.includes("katy is not here") && a.body.includes('data-testid="home-checkout"') && a.body.includes("<code>main</code>"), a.body);
			assert.ok(a.body.includes(`<code>${dir}</code>`), "the worktrees");
			assert.ok(!a.body.includes('data-testid="home-decides"') && a.body.includes('data-testid="home-waiting-count">0<'), "no katy cape: no Decides to wait on, so none unknown either");
			const h = await call(s.port, "GET", "/hero", { cookie });
			assert.equal(h.status, 200);
			assert.ok(h.body.includes(`<a href="/read/kb/${ROOT}.md" data-left="1"><b>team</b></a>`) && h.body.includes("Everything"), "the root's name and gist, from its files");
			assert.ok(h.body.includes("<b>ui-team</b>") && h.body.includes("<code>nosedive/effort/ui-team</code>") && h.body.includes("ada-lovelace"), "its effort, with branch and who's on it");
			assert.ok(h.body.includes("This hero has no KATY.md"));
			const page = await call(s.port, "GET", "/", { cookie });
			assert.ok(page.body.includes('<a id="heroname" data-testid="hero-name" href="/hero" title="The hero: team. Opens /hero">team</a>'), "the header names the hero brij serves");
			const st = JSON.parse((await call(s.port, "GET", "/api/state", { cookie })).body);
			assert.deepEqual(st.brij.hero, { name: "team", title: null });
		},
		{ katy: { command: process.execPath, args: ["-e", "console.error('nosedive: no cape katy in this hero'); process.exit(1)", "--"] } },
		(dir) => {
			spawnSync("git", ["-C", dir, "-c", "user.email=t@example.test", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"]);
			const id = "01a25ba0-0000-7000-8000-00000000e0a1";
			writeFileSync(join(dir, ".nosedive", "config.yaml"), `id: ${ROOT}\nroots:\n  - kb/${ROOT}.md\n  - efforts/ui-team/${id}.md\n`);
			mkdirSync(join(dir, "efforts", "ui-team"), { recursive: true });
			writeFileSync(join(dir, "efforts", "ui-team", `${id}.md`), `---\nkind: katy:effort\nid: ${id}\nname: ui-team\nmeta:\n  pilots: [ada-lovelace]\n  branch: nosedive/effort/ui-team\n---\n`);
		},
	);
});

test("/katy says why when brij can't read katy's pool: a hero without the katy cape", async () => {
	await withServer(
		async (s) => {
			const cookie = `brij_t_${s.port}=${s.token}`;
			const a = await until(() => call(s.port, "GET", "/katy", { cookie }), (r) => r.body.includes("katy-pool-why") && r.body.includes("katy cape"), 10_000, "the why");
			assert.equal(a.status, 200);
		},
		{ katy: { command: process.execPath, args: ["-e", "console.error('nosedive: no cape katy in this hero'); process.exit(1)", "--"] } },
	);
});

test("brij's state says the conversation is katy's, and who serves: its boot, version and update", async () => {
	await withServer(async (s) => {
		const get = async () => JSON.parse((await call(s.port, "GET", "/api/state", { "x-brij-token": s.token })).body);
		const st = await until(get, (v) => v.brij.conversation.ready, 5000, "katy:rpc's ready");
		assert.deepEqual(Object.keys(st), ["brij", "messages", "threads", "lastAck", "decisions", "newByEffort"], "brij's own state, then katy's conversation as the page shows it");
		assert.deepEqual(st.brij.conversation, { from: "katy", ready: true, state: "ready", why: null });
		assert.deepEqual(st.brij.katy, { state: "disconnected", name: "katy" }, "no katy session: the header says no katy");
		assert.equal(st.brij.pid, process.pid);
		assert.equal(st.brij.port, s.port);
	});
});

test("brij answers none of the bridge's session-side endpoints, even with the token: katy's commands replace them", async () => {
	await withServer(async (s) => {
		const auth = { "x-brij-token": s.token };
		for (const path of ["/api/reply", "/api/agents", "/api/pr", "/api/approval", "/api/prompt", "/api/push", "/api/note"]) {
			assert.equal((await call(s.port, "POST", path, auth, { text: "x" })).status, 404, `POST ${path}`);
			assert.equal((await call(s.port, "GET", path, auth)).status, 404, `GET ${path}`);
		}
		// /api/decide is the page's own Approve or Deny on katy's approval cards (katy-rpc 1.26.34): never the token's.
		assert.equal((await call(s.port, "POST", "/api/decide", auth, { id: "x", decision: "approve" })).status, 403, "POST /api/decide with the token alone");
		assert.equal((await call(s.port, "GET", "/api/decide", auth)).status, 404, "GET /api/decide");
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
		writeFileSync(join(dir, ".nosedive", "config.yaml"), "id: 01a25ba0-0000-7000-8000-00000000b41d\n");
		assert.equal(defaultPort(dir), 47243, "the bridge's derivation, unchanged: a hero keeps its port");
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
		await assert.rejects(serve(opts(dir, { port: s.port }).opts), (e: Error & { code?: string }) => e.code === "port-taken" && /port \d+ is taken( \(.+\))?; set another with --port <n> or brij.port/.test(e.message));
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
	git("commit", "-q", "-m", "feat(some-feat): first");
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
		assert.equal(v.subject, "feat(some-feat): first", "the cape's last commit, not the checkout's");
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
			commitCape(repo, "2\n", "feat(some-feat): second");
			commitCape(repo, "3\n", "feat(some-feat): third");
			const to = capeVersion(cape)!.hash;
			const deadline = Date.now() + 5000;
			while (!(await state()).update && Date.now() < deadline) await new Promise((ok) => setTimeout(ok, 50));
			const b = await state();
			assert.equal(b.version.hash, from, "the server still runs what it started with");
			assert.deepEqual(b.update.commits.map((c: { subject: string }) => c.subject), ["feat(some-feat): third", "feat(some-feat): second"]);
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

test("reader: /read/<path> shows hero and .nosedive/local .md files only: no traversal, absolute paths, symlinks out, dot folders or non-.md", () => {
	const dir = makeHero();
	const outside = mkdtempSync(join(tmpdir(), "brij-outside-"));
	try {
		writeFileSync(join(outside, "secret.md"), "# secret\n");
		writeFileSync(join(dir, "ORCHESTRATION.md"), "# O\n");
		writeFileSync(join(dir, "kb", "notes.txt"), "no\n");
		writeFileSync(join(dir, ".nosedive", "local", "x.md"), "# local\n");
		mkdirSync(join(dir, "workspace", "repo"), { recursive: true });
		writeFileSync(join(dir, "workspace", "repo", "README.md"), "# subject\n");
		mkdirSync(join(dir, "capes", "brij", "kb"), { recursive: true });
		writeFileSync(join(dir, "capes", "brij", "README.md"), "# cape\n");
		symlinkSync(join(outside, "secret.md"), join(dir, "kb", "out.md"));
		symlinkSync(join(dir, ".nosedive", "local", "x.md"), join(dir, "kb", "local.md"));
		symlinkSync(join(dir, "ORCHESTRATION.md"), join(dir, "kb", "in.md"));
		mkdirSync(join(dir, "kb", "dir.md"));
		assert.ok(readFile(dir, `kb/${SHAPED}.md`), "a kb doc");
		assert.ok(readFile(dir, "ORCHESTRATION.md"), "a root doc");
		assert.ok(readFile(dir, "capes/brij/README.md"), "a cape's doc");
		assert.ok(readFile(dir, "kb/in.md"), "a symlink that stays in the hero's readable docs");
		assert.ok(readFile(dir, ".nosedive/local/x.md"), "a local doc");
		assert.ok(readFile(dir, "kb/local.md"), "a symlink into .nosedive/local");
		mkdirSync(join(dir, ".nosedive", "local", "feats", "f", "node_modules", "p"), { recursive: true });
		writeFileSync(join(dir, ".nosedive", "local", "feats", "f", "node_modules", "p", "README.md"), "# dep\n");
		writeFileSync(join(dir, ".nosedive", "local", "notes.txt"), "no\n");
		symlinkSync(join(outside, "secret.md"), join(dir, ".nosedive", "local", "out.md"));
		for (const bad of [".nosedive/local/../config.yaml", ".nosedive/local/../../ORCHESTRATION.md", ".nosedive/local/feats/f/node_modules/p/README.md", ".nosedive/local/notes.txt", ".nosedive/local/out.md", ".nosedive/local", ".nosedive/local/.git/x.md"])
			assert.equal(readFile(dir, bad), null, `refused: ${JSON.stringify(bad)}`);
		for (const bad of ["../x.md", "../config.yaml", "../../ORCHESTRATION.md", "/etc/x.md", "out.md", "feats/f/node_modules/p/README.md", "x.md\0"])
			assert.equal(resolveRead(dir, bad), null, `refused, looked up in .nosedive/local too: ${JSON.stringify(bad)}`);
		for (const bad of ["../x.md", `kb/../kb/${SHAPED}.md`, "kb/./a.md", `/kb/${SHAPED}.md`, join(outside, "secret.md"), "kb//a.md", "kb\\a.md", "kb/notes.txt", "kb/out.md", "workspace/repo/README.md", "kb/dir.md", "kb/missing.md", "kb/a.md\0", "", ".hidden.md", "capes/brij/node_modules/x/README.md"])
			assert.equal(readFile(dir, bad), null, `refused: ${JSON.stringify(bad)}`);
	} finally {
		rmSync(dir, { recursive: true, force: true });
		rmSync(outside, { recursive: true, force: true });
	}
});

test("reader: kb/<id>.md missing from the hero's kb is found in another root's kb, then in .nosedive/repos", () => {
	const dir = makeHero();
	try {
		const cape = "01a25ba0-0000-7000-8000-000000000012";
		mkdirSync(join(dir, "capes", "brij", "kb"), { recursive: true });
		writeFileSync(join(dir, "capes", "brij", "kb", `${cape}.md`), "---\nkind: cape\n---\n");
		writeFileSync(join(dir, ".nosedive", "config.yaml"), `id: ${ROOT}\nroots:\n  - kb/${ROOT}.md\n  - capes/brij/kb/${cape}.md\n`);
		mkdirSync(join(dir, ".nosedive", "repos"));
		const repo = "01a25ba0-0000-7000-8000-000000000003";
		writeFileSync(join(dir, ".nosedive", "repos", `${repo}.md`), "---\nkind: repo\n---\n");
		assert.equal(findDoc(dir, SHAPED), `kb/${SHAPED}.md`);
		assert.equal(findDoc(dir, cape), `capes/brij/kb/${cape}.md`);
		assert.equal(findDoc(dir, repo), `.nosedive/repos/${repo}.md`);
		assert.equal(findDoc(dir, "01a00000-0000-7000-8000-000000000000"), null);
		assert.equal(findDoc(dir, "../x"), null);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("reader: /read/<path> looks in .nosedive/local first (local wins over the hero for the same path), then the hero, labelling the source", () => {
	const dir = makeHero();
	try {
		writeFileSync(join(dir, "README.md"), "# hero readme\n");
		writeFileSync(join(dir, ".nosedive", "local", "CONTEXT.md"), "# State\n");
		assert.deepEqual(resolveRead(dir, "README.md"), { file: join(realpathSync(dir), "README.md"), source: null }, "the hero's own: no label");
		writeFileSync(join(dir, ".nosedive", "local", "README.md"), "# local readme\n");
		assert.deepEqual(resolveRead(dir, "README.md"), { file: join(realpathSync(dir), ".nosedive", "local", "README.md"), source: "local" }, "local wins");
		assert.deepEqual(resolveRead(dir, "CONTEXT.md"), { file: join(realpathSync(dir), ".nosedive", "local", "CONTEXT.md"), source: "local" });
		assert.deepEqual(resolveRead(dir, ".nosedive/local/CONTEXT.md"), { file: join(realpathSync(dir), ".nosedive", "local", "CONTEXT.md"), source: "local" }, "the full path too");
		mkdirSync(join(dir, ".nosedive", "local", "feats", "f", "kb"), { recursive: true });
		writeFileSync(join(dir, ".nosedive", "local", "feats", "f", "kb", "a.md"), "# a\n");
		assert.equal((resolveRead(dir, "feats/f/kb/a.md") as { source: string }).source, "local");
		assert.deepEqual(resolveRead(dir, SHAPED.toUpperCase()), { redirect: `kb/${SHAPED}.md` }, "a bare id is its kb doc");
		assert.equal(resolveRead(dir, "kb/nope.md"), null);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("reader: kb/<id>.md in another root's kb (and a bare id) redirects there, labelled with the root; one only in a worktree is shown from it", () => {
	const dir = makeHero();
	const wts = mkdtempSync(join(tmpdir(), "brij-wts-"));
	const git = (...a: string[]) => spawnSync("git", ["-C", dir, "-c", "user.email=t@t", "-c", "user.name=t", ...a], { encoding: "utf8" });
	try {
		const cape = "01a25ba0-0000-7000-8000-000000000012";
		mkdirSync(join(dir, "capes", "brij", "kb"), { recursive: true });
		writeFileSync(join(dir, "capes", "brij", "kb", `${cape}.md`), "---\nkind: cape\n---\n");
		writeFileSync(join(dir, ".nosedive", "config.yaml"), `id: ${ROOT}\nroots:\n  - kb/${ROOT}.md\n  - capes/brij/kb/${cape}.md\n`);
		assert.deepEqual(resolveRead(dir, `kb/${cape}.md`), { redirect: `capes/brij/kb/${cape}.md` });
		assert.deepEqual(resolveRead(dir, cape), { redirect: `kb/${cape}.md` }, "a bare id goes through kb/<id>.md");
		assert.equal((resolveRead(dir, `capes/brij/kb/${cape}.md`) as { source: string }).source, "capes/brij", "the card names the root");
		assert.equal((resolveRead(dir, `kb/${SHAPED}.md`) as { source: string | null }).source, null, "the hero's kb: no label");
		// A dive doc only in feat worktrees: the newest copy wins.
		assert.equal(git("add", "-A").status, 0);
		assert.equal(git("commit", "-qm", "init").status, 0);
		const dive = "01a25ba0-0000-7000-8000-000000000013";
		for (const name of ["old.feat", "new.feat"]) {
			assert.equal(git("worktree", "add", "-q", "-b", name, join(wts, name)).status, 0);
			writeFileSync(join(wts, name, "kb", `${dive}.md`), `---\nkind: dive\nname: ${name}\n---\n`);
		}
		utimesSync(join(wts, "old.feat", "kb", `${dive}.md`), new Date(2026, 0, 1), new Date(2026, 0, 1));
		assert.deepEqual(worktreeDoc(dir, dive), { file: join(realpathSync(wts), "new.feat", "kb", `${dive}.md`), name: "new.feat" });
		assert.deepEqual(resolveRead(dir, `kb/${dive}.md`), { file: join(realpathSync(wts), "new.feat", "kb", `${dive}.md`), source: "worktree new.feat" });
		symlinkSync("/etc/hostname", join(wts, "new.feat", "kb", "01a25ba0-0000-7000-8000-000000000015.md"));
		assert.equal(resolveRead(dir, "kb/01a25ba0-0000-7000-8000-000000000015.md"), null, "a worktree's symlink out is refused");
		writeFileSync(join(dir, "kb", `${dive}.md`), "---\nkind: dive\n---\n");
		assert.equal((resolveRead(dir, `kb/${dive}.md`) as { source: string | null }).source, null, "the main kb's own copy wins over a worktree's");
		assert.equal(worktreeDoc(dir, "../x"), null);
	} finally {
		rmSync(dir, { recursive: true, force: true });
		rmSync(wts, { recursive: true, force: true });
	}
});

/** A fake install of the reader's three packages under `dir/node_modules`. */
function fakeVendor(dir: string) {
	for (const [pkg, file, version] of [["marked", "lib/marked.umd.js", "18.4.0"], ["dompurify", "dist/purify.min.js", "3.5.1"], ["mermaid", "dist/mermaid.min.js", "12.4.1"]] as const) {
		mkdirSync(join(dir, "node_modules", pkg, dirname(file)), { recursive: true });
		writeFileSync(join(dir, "node_modules", pkg, "package.json"), JSON.stringify({ name: pkg, version }));
		writeFileSync(join(dir, "node_modules", pkg, file), `/* ${pkg} */`);
	}
}

test("reader: the vendor scripts come from the cape's node_modules: the manifest's newest brij build, then this checkout", () => {
	const dir = makeHero();
	try {
		mkdirSync(join(dir, ".nosedive", "capes"), { recursive: true });
		writeFileSync(join(dir, ".nosedive", "capes", "manifest.json"), JSON.stringify([
			{ shortName: "brij", source: "/old", builtAt: "2026-12-01T00:00:00Z" },
			{ shortName: "other", source: "/other", builtAt: "2026-12-09T00:00:00Z" },
			{ shortName: "brij", repo: "r1", builtAt: "2026-12-08T00:00:00Z" },
		]));
		assert.deepEqual(vendorDirs(dir), [join(dir, ".nosedive", "capes", "src", "r1"), "/old", CAPE_DIR]);
		const dirs = [join(dir, "capes", "brij"), join(dir, "elsewhere")];
		assert.deepEqual(findVendor(dirs), {}, "none installed");
		fakeVendor(join(dir, "capes", "brij"));
		const found = findVendor(dirs);
		assert.deepEqual(Object.keys(found).sort(), ["marked.js", "mermaid.js", "purify.js"]);
		assert.equal(found["mermaid.js"]!.version, "12.4.1");
		assert.equal(found["marked.js"]!.path, join(dir, "capes", "brij", "node_modules", "marked", "lib", "marked.umd.js"));
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("reader: GET /read/<path> behind the token: the doc's page, framable by brij only, its scripts nonce'd, no unsafe-eval; 404 outside the hero", async () => {
	const vendor = mkdtempSync(join(tmpdir(), "brij-vendor-"));
	fakeVendor(vendor);
	try {
		await withServer(
			async (s, _t, dir) => {
				writeFileSync(join(dir, "kb", "flow.md"), "---\nkind: memo\nname: flow\n---\n\n```mermaid\nflowchart LR\n  a --> b\n```\n");
				const path = `/read/kb/${SHAPED}.md`;
				assert.equal((await call(s.port, "GET", path)).status, 401, "no token");
				const first = await call(s.port, "GET", `${path}?t=${s.token}`);
				assert.equal(first.status, 302, "the URL token is traded for the cookie");
				assert.equal(first.headers.location, path);
				const cookie = String(first.headers["set-cookie"]).split(";")[0]!;
				const res = await call(s.port, "GET", path, { cookie });
				assert.equal(res.status, 200);
				const csp = String(res.headers["content-security-policy"]);
				const nonce = csp.match(/'nonce-([^']+)'/)?.[1];
				assert.ok(nonce);
				assert.ok(!csp.includes("unsafe-eval"), "no unsafe-eval");
				assert.match(csp, /script-src 'nonce-[^']+';/, "scripts: the nonce only");
				assert.match(csp, /frame-ancestors 'self'/);
				assert.equal(res.headers["x-frame-options"], "SAMEORIGIN");
				const scripts = [...res.body.matchAll(/<script([^>]*)>/g)].map((m) => m[1]!);
				assert.ok(scripts.every((a) => a.includes(`nonce="${nonce}"`) || a.includes('type="application/json"')), "every script carries the nonce");
				assert.ok(res.body.includes('src="/vendor/marked.js?v=18.4.0"') && res.body.includes('src="/vendor/purify.js?v=3.5.1"'));
				assert.ok(!res.body.includes("/vendor/mermaid.js"), "no mermaid block, no mermaid");
				assert.ok(res.body.includes('"name":"ui.bridge"'), "the frontmatter rides along as data");
				const flow = await call(s.port, "GET", "/read/kb/flow.md", { cookie });
				assert.ok(flow.body.includes('src="/vendor/mermaid.js?v=12.4.1"'), "a mermaid block loads mermaid");
				const js = await call(s.port, "GET", "/vendor/mermaid.js?v=12.4.1", { cookie });
				assert.equal(js.status, 200);
				assert.equal(js.body, "/* mermaid */");
				assert.match(String(js.headers["content-type"]), /javascript/);
				assert.equal((await call(s.port, "GET", "/vendor/mermaid.js")).status, 401, "vendor scripts need the token too");
				assert.equal((await call(s.port, "GET", "/vendor/evil.js", { cookie })).status, 404);
				for (const bad of ["/read/../../etc/passwd.md", "/read/%2e%2e/%2e%2e/etc/x.md", "/read/kb/%2e%2e/%2e%2e/x.md", "/read/.nosedive/config.md", "/read/kb/notes.txt", "/read//etc/x.md", "/read/%2Fetc%2Fx.md"]) {
					const r = await call(s.port, "GET", bad, { cookie });
					assert.equal(r.status, 404, bad);
					// URL parsing resolves "..", "%2e%2e" included, before routing: those leave /read/ and find no route.
					if (new URL(bad, "http://x").pathname.startsWith("/read/")) assert.ok(r.body.includes('data-testid="read-missing"'), bad);
				}
			},
			{ vendorDir: vendor },
		);
	} finally {
		rmSync(vendor, { recursive: true, force: true });
	}
});

test("reader: /read/kb/<id>.md of a doc in another root's kb redirects to it", async () => {
	await withServer(async (s, _t, dir) => {
		const cape = "01a25ba0-0000-7000-8000-000000000012";
		mkdirSync(join(dir, "capes", "brij", "kb"), { recursive: true });
		writeFileSync(join(dir, "capes", "brij", "kb", `${cape}.md`), "---\nkind: cape\n---\n");
		writeFileSync(join(dir, ".nosedive", "config.yaml"), `id: ${ROOT}\nroots:\n  - kb/${ROOT}.md\n  - capes/brij/kb/${cape}.md\n`);
		const r = await call(s.port, "GET", `/read/kb/${cape}.md`, { "x-brij-token": s.token });
		assert.equal(r.status, 302);
		assert.equal(r.headers.location, `/read/capes/brij/kb/${cape}.md`);
		const bare = await call(s.port, "GET", `/read/${cape}`, { "x-brij-token": s.token });
		assert.equal(bare.status, 302, "a bare id");
		assert.equal(bare.headers.location, `/read/kb/${cape}.md`);
		const doc = await call(s.port, "GET", `/read/capes/brij/kb/${cape}.md`, { "x-brij-token": s.token });
		assert.ok(doc.body.includes('"source":"capes/brij"'), "the card names the root");
	});
});

test("reader: GET /read/CONTEXT.md shows .nosedive/local's, labelled local; local wins over the hero; .nosedive/local/.. stays refused", async () => {
	await withServer(async (s, _t, dir) => {
		writeFileSync(join(dir, ".nosedive", "local", "CONTEXT.md"), "# State\n");
		const h = { "x-brij-token": s.token };
		const ctx = await call(s.port, "GET", "/read/CONTEXT.md", h);
		assert.equal(ctx.status, 200);
		assert.ok(ctx.body.includes('"path":"CONTEXT.md","source":"local"'), "from .nosedive/local, labelled");
		writeFileSync(join(dir, "README.md"), "# hero\n");
		writeFileSync(join(dir, ".nosedive", "local", "README.md"), "# mine\n");
		const readme = await call(s.port, "GET", "/read/README.md", h);
		assert.ok(readme.body.includes("# mine") && !readme.body.includes("# hero"), "local wins");
		for (const bad of ["/read/.nosedive/local/%2e%2e/config.yaml", "/read/.nosedive/local/..%2Fconfig.md", "/read/.nosedive/local/%2E%2E%2F%2E%2E%2FREADME.md", "/read/..%2Fconfig.md", "/read/.nosedive/local/x%00.md"]) {
			const r = await call(s.port, "GET", bad, h);
			assert.equal(r.status, 404, bad);
		}
	});
});

test("/api/doc/<id> serves, as plain text behind the token, only a doc a view registered: one only in a hero worktree, or on an origin branch", async () => {
	const wts = mkdtempSync(join(tmpdir(), "brij-wts-"));
	try {
		await withServer(async (s, _t, dir) => {
			const git = (...a: string[]) => spawnSync("git", ["-C", dir, "-c", "user.email=t@t", "-c", "user.name=t", ...a], { encoding: "utf8" });
			git("add", "-A");
			git("commit", "-qm", "init");
			const dive = "01a25ba0-0000-7000-8000-000000000013";
			git("worktree", "add", "-q", "-b", "f", join(wts, "f"));
			writeFileSync(join(wts, "f", "kb", `${dive}.md`), "---\nkind: dive\nname: on.deck\n---\n");
			const h = { "x-brij-token": s.token };
			assert.equal((await call(s.port, "GET", `/api/doc/${dive}`, h)).status, 404, "not registered: not served");
			assert.equal(s.linkDoc(SHAPED, {}), `/read/kb/${SHAPED}.md`, "one the main checkout holds goes to the reader");
			assert.equal(s.linkDoc(dive, { source: "worktree", worktree: "/elsewhere" }), null, "not a hero worktree");
			assert.equal(s.linkDoc(dive, { source: "worktree", worktree: realpathSync(join(wts, "f")) }), `/api/doc/${dive}`);
			const r = await call(s.port, "GET", `/api/doc/${dive}`, h);
			assert.equal(r.status, 200);
			assert.match(String(r.headers["content-type"]), /^text\/plain/);
			assert.equal(r.headers["content-security-policy"], "default-src 'none'");
			assert.ok(r.body.includes("name: on.deck"));
			assert.equal((await call(s.port, "GET", `/api/doc/${dive}`)).status, 401, "behind the token");
			assert.equal(s.linkDoc(dive, { source: "branch", rev: "refs/remotes/origin/../x" }), null, "a branch rev is checked");
			// A symlink in the worktree's kb/ that resolves outside it is never registered, nor served once it moves out.
			const secret = join(wts, "secret.md");
			writeFileSync(secret, "---\nkind: note\n---\nsecret\n");
			const out = "01a25ba0-0000-7000-8000-000000000014";
			symlinkSync(secret, join(wts, "f", "kb", `${out}.md`));
			assert.equal(s.linkDoc(out, { source: "worktree", worktree: realpathSync(join(wts, "f")) }), null, "a symlink out of kb/");
			rmSync(join(wts, "f", "kb", `${dive}.md`));
			symlinkSync(secret, join(wts, "f", "kb", `${dive}.md`));
			assert.equal((await call(s.port, "GET", `/api/doc/${dive}`, h)).status, 404, "a registered doc swapped for a symlink out isn't served");
		});
	} finally {
		rmSync(wts, { recursive: true, force: true });
	}
});

test("/api/doc/<id>?thread=<thread> reads only kb docs from a registered tree for a known katy thread", async () => {
	const home = mkdtempSync(join(tmpdir(), "brij-thread-home-"));
	try {
		await withServer(async (s, _t, dir) => {
			const katy = katyClient(dir);
			try {
				await katy.call("connect", { session: "thread-doc", harness: "test", mode: "hook" });
				const note = await katy.call("say", { session: "thread-doc", text: "The plan", title: "Plan" });
				const thread = String(note.id);
				const doc = "01a25ba0-0000-7000-8000-000000000016";
				const tree = join(home, "docks", ROOT, thread);
				mkdirSync(join(tree, "kb"), { recursive: true });
				spawnSync("git", ["init", "-q", tree]);
				writeFileSync(join(tree, "kb", `${doc}.md`), "# Thread plan\n");
				const h = { "x-brij-token": s.token };
				const path = `/api/doc/${doc}?thread=${thread}`;
				const read = await until(() => call(s.port, "GET", path, h), (r) => r.status === 200, 10_000, "the known thread doc");
				assert.equal(read.body, "# Thread plan\n");
				assert.equal((await call(s.port, "GET", path)).status, 401, "the thread doc is authenticated");
				assert.equal((await call(s.port, "GET", `/api/doc/${doc}?thread=01a25ba0-0000-7000-8000-000000000018`, h)).status, 404, "an unknown katy thread is refused");
				const nestedNote = await katy.call("say", { session: "thread-doc", text: "Not a tree", title: "Nested" });
				const nestedThread = String(nestedNote.id);
				const nestedHero = join(home, "docks", "nested-hero");
				spawnSync("git", ["init", "-q", nestedHero]);
				const nested = join(nestedHero, nestedThread);
				mkdirSync(join(nested, "kb"), { recursive: true });
				writeFileSync(join(nested, "kb", `${doc}.md`), "not its own worktree\n");
				assert.equal((await call(s.port, "GET", `/api/doc/${doc}?thread=${nestedThread}`, h)).status, 404, "a UUID directory nested in another tree is not itself a registered worktree");
				const secret = join(home, "secret.md");
				writeFileSync(secret, "secret\n");
				rmSync(join(tree, "kb", `${doc}.md`));
				symlinkSync(secret, join(tree, "kb", `${doc}.md`));
				assert.equal((await call(s.port, "GET", path, h)).status, 404, "a symlink outside kb is refused");
			} finally {
				await katy.close();
			}
		}, { threadTreeHome: home });
	} finally {
		rmSync(home, { recursive: true, force: true });
	}
});

test("brij run from a checkout of nosedive-brij is a preview: its state names the branch and the checkout's own version, never the hero's pin", async () => {
	await withServer(async (s) => {
		const st = JSON.parse((await call(s.port, "GET", "/api/state", { "x-brij-token": s.token })).body);
		assert.ok(st.brij.preview, "this test runs brij from its checkout, outside the test hero");
		assert.equal(st.brij.preview.dir, CAPE_DIR);
		assert.equal(st.brij.preview.sha, st.brij.version?.hash ?? st.brij.preview.sha);
		assert.equal(st.brij.preview.pinned, null, "the test hero has no cape build");
	});
});
