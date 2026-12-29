import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { test } from "node:test";
import { type AddedModule, addedMounts, ctxFor, dayIn, discoverMounts, guard, mountBuilds, type MountAdder, type MountCtx, mountPath, type MountSpec, narrow, OWNED, parseDeclared, pilotZone, readHeader, readThreadActions, startMounts, under, untar, type Mount, type MountModule } from "./mount.ts";
import { page } from "./page.ts";
import { call, katyClient, ROOT, tempDir, until, withServer } from "./test-hero.ts";

// A cape that mounts a page (`<cape>:brij-mount`, contract version 1, kb/): a fake one here, committed in a throwaway git
// repo under the hero's cape sources, the way the build manifest records an installed cape.

const MODULE = `
const calls = (globalThis.__fakeCalls ??= { header: 0, handle: 0 });
import { readFileSync } from "node:fs";
import { join } from "node:path";
export const marker = "installed";
export async function handle(req, res, ctx) {
	calls.handle++;
	if (req.path === "/echo") {
		res.setHeader("set-cookie", "x=1");
		res.writeHead(200, { "content-type": "application/json", "set-cookie": "x=1", "x-evil": "1", "content-security-policy": "default-src *" });
		return res.end(JSON.stringify({ req, ctx: { nonce: ctx.nonce, base: ctx.base, pageKey: ctx.pageKey, nosedive: ctx.nosedive } }));
	}
	if (req.method === "POST") {
		ctx.onSaved?.();
		res.writeHead(200, { "content-type": "application/json" });
		return res.end(JSON.stringify({ ok: true, body: req.body }));
	}
	res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
	res.end("<!doctype html><title>Fake</title><p data-key=\\"" + ctx.pageKey + "\\" data-nonce=\\"" + ctx.nonce + "\\" data-base=\\"" + ctx.base + "\\">" + readFileSync(join(import.meta.dirname, "word.txt"), "utf8") + "</p>");
}
export function header(ctx) {
	calls.header++;
	let title = "";
	try { title = readFileSync(join(ctx.main, "title.txt"), "utf8").trim(); } catch {}
	return title ? { centre: { text: title, href: "/dash/", tooltip: title + ": 2026-12-07 to 2026-12-11, 3 days left" } } : { centre: { text: "No dash", href: "/dash/", tooltip: "No dash holds today", tone: "muted" } };
}
export function threadActions(thread) {
	calls.threadActions = (calls.threadActions || 0) + 1;
	calls.thread = thread;
	return [{ label: "Diff", href: "/dash/42", tooltip: "2 changed files" }];
}
export function context(href, ctx) {
	calls.context = (calls.context || 0) + 1;
	calls.contextHref = href;
	if (href === "/dash/none") return null;
	if (href === "/dash/slow") return new Promise(() => {});
	return { title: "Tree · feat/demo", fields: [{ label: "Worktree", value: ctx.main }, { label: "Hero", value: "Demo", href: "/read/kb/hero.md" }], links: [{ label: "Open diff", href }] };
}
`;

const CAPE = "01a26000-0000-7000-8000-0000000000d1";
const git = (cwd: string, ...a: string[]) => spawnSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-C", cwd, ...a], { encoding: "utf8" });
const run = (version = 1, path = "/dash", module = "lib/fake/mount.ts") => async () => JSON.stringify({ ok: true, version, path, module, title: "Dash" });

/** A fake cape in the hero's cape sources, committed, and the manifest recording it as built from that commit. */
function fakeCape(hero: string, module = MODULE, actions: Record<string, string> = { "brij-mount": "the mount" }): { src: string; commit: string } {
	const src = join(hero, ".nosedive", "capes", "src", CAPE);
	mkdirSync(join(src, "lib", "fake"), { recursive: true });
	writeFileSync(join(src, "lib", "fake", "mount.ts"), module);
	writeFileSync(join(src, "lib", "fake", "word.txt"), "committed");
	git(src, "init", "-q", "-b", "main");
	git(src, "add", "-A");
	git(src, "commit", "-q", "-m", "the fake cape");
	const commit = git(src, "rev-parse", "HEAD").stdout.trim();
	mkdirSync(join(hero, ".nosedive", "capes"), { recursive: true });
	writeFileSync(join(hero, ".nosedive", "capes", "manifest.json"), JSON.stringify([{ id: "b1", shortName: "dash", repo: CAPE, ref: "main", commit, actions, builtAt: "2026-12-11T10:00:00.000Z" }]));
	return { src, commit };
}

const headers = (s: { port: number; token: string }, extra: Record<string, string> = {}) => ({ cookie: `brij_t_${s.port}=${s.token}`, ...extra });
/** What the page's own fetch sends on a write. */
const fromPage = (s: { port: number; token: string }, key: string) => headers(s, { origin: `http://localhost:${s.port}`, "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors", "x-page-key": key });
const keyOf = (html: string) => html.match(/data-key="([^"]+)"/)![1]!;
const state = async (s: { port: number; token: string }) => JSON.parse((await call(s.port, "GET", "/api/state", headers(s))).body).brij;

test("mounted thread actions are checked and a none or slow mount contributes no buttons", async () => {
	const mount = (cape: string, action?: Mount["mod"]["threadActions"]): Mount => ({ cape, path: `/${cape}`, title: cape, version: 1, commit: "a".repeat(40), dir: "/tmp", pageKey: "k", mod: { handle() {}, header() { return null; }, ...(action ? { threadActions: action } : {}) } });
	const errors: string[] = [];
	const thread = { id: "01a25ba0-0000-7000-8000-000000000016", title: "Thread diff", effort: "some-effort", feat: "01a25ba0-0000-7000-8000-000000000017" };
	const actions = await readThreadActions(
		[
			mount("diff", (got) => {
				assert.deepEqual(got, thread);
				return [{ label: "Diff", href: "/diff/52112", tooltip: "3 changed files" }];
			}),
			mount("none", () => []),
			mount("slow", () => new Promise(() => {})),
		],
		thread,
		{ main: "/hero" },
		(e) => errors.push(e),
		20,
	);
	assert.deepEqual(actions, [{ label: "Diff", href: "/diff/52112", tooltip: "3 changed files" }]);
	assert.ok(errors.some((e) => /slow.*didn't answer/.test(e)), errors.join("\n"));
	assert.deepEqual(await readThreadActions([mount("diff", () => [{ label: "Bad", href: "/elsewhere", tooltip: "x" }])], thread, { main: "/hero" }, () => {}), [], "an action cannot escape its mount");
});

test("a mount's JSON line: version 1 is known, another is refused, and so are a path brij owns, a bad path and a module outside the cape", () => {
	const ok = parseDeclared('{"ok":true,"version":1,"path":"/dash","module":"lib/fake/mount.ts","title":"Dash"}\n');
	assert.deepEqual(ok, { ok: true, declared: { version: 1, path: "/dash", module: "lib/fake/mount.ts", title: "Dash" } });
	const why = (v: object) => {
		const r = parseDeclared(JSON.stringify({ ok: true, version: 1, path: "/dash", module: "lib/m.ts", title: "T", ...v }));
		return r.ok ? null : r.why;
	};
	assert.match(why({ version: 2 })!, /version 2.*doesn't know/);
	assert.match(why({ version: "1" })!, /doesn't know/);
	for (const path of OWNED.filter((p) => /^\/[a-z]+$/.test(p))) assert.match(why({ path })!, /brij's own/, path);
	for (const path of ["dash", "/Dash", "/a/b", "/", ""]) assert.ok(why({ path }), `path ${path}`);
	for (const module of ["../x.ts", "/etc/x.ts", "lib/../../x.ts", "lib/x.txt", ""]) assert.match(why({ module })!, /module/, module);
	assert.match(parseDeclared("nothing here").ok ? "" : "no", /no/);
	assert.equal(parseDeclared('{"ok":false,"error":"boom"}').ok, false);
});

test("brij finds the capes that provide brij-mount from the build manifest, the newest build of each", (t) => {
	withServer.length; // (imported for its type only)
	const dir = tempDir("brij-mount-", t);
	mkdirSync(join(dir, ".nosedive", "capes"), { recursive: true });
	const b = (shortName: string, builtAt: string, actions: object, commit = "a".repeat(40)) => ({ shortName, repo: shortName, commit, actions, builtAt });
	writeFileSync(join(dir, ".nosedive", "capes", "manifest.json"), JSON.stringify([b("dash", "2026-12-01T00:00:00Z", { "brij-mount": "x" }, "1".repeat(40)), b("dash", "2026-12-05T00:00:00Z", { "brij-mount": "x" }, "2".repeat(40)), b("katy", "2026-12-05T00:00:00Z", { rpc: "x" }), b("old", "2026-12-01T00:00:00Z", { "brij-mount": "x" }), b("old", "2026-12-02T00:00:00Z", { other: "x" })]));
	assert.deepEqual(mountBuilds(dir).map((x) => [x.cape, x.commit[0]]), [["dash", "2"]]);
	assert.deepEqual(mountBuilds(join(dir, "none")), []);
});

test("/dash is served from a cape's mount behind brij's token, with brij's CSP and frame headers, and the page keeps its frame in /brij's left", async () => {
	await withServer(
		async (s) => {
			const bare = await call(s.port, "GET", "/dash/");
			assert.equal(bare.status, 401, "no token, no page");
			assert.equal((await call(s.port, "GET", "/dash/", { cookie: "brij_t_1=wrong" })).status, 401);
			assert.equal((await call(s.port, "GET", "/dash", { "x-brij-token": "wrong" })).status, 401);
			// The link's token is traded for the cookie, and the path kept.
			const trade = await call(s.port, "GET", `/dash/?t=${s.token}&x=1`);
			assert.equal(trade.status, 302);
			assert.equal(trade.headers.location, "/dash/?x=1");
			assert.match(String(trade.headers["set-cookie"]), /HttpOnly/);
			for (const path of ["/dash", "/dash/"]) {
				const r = await call(s.port, "GET", path, headers(s));
				assert.equal(r.status, 200, path);
				assert.match(String(r.headers["content-type"]), /text\/html/);
				assert.match(r.body, /data-base="\/dash\/"/);
				assert.match(r.body, /committed/);
				const nonce = r.body.match(/data-nonce="([^"]+)"/)![1]!;
				const csp = String(r.headers["content-security-policy"]);
				assert.ok(csp.includes(`script-src 'nonce-${nonce}'`) && csp.includes("frame-ancestors 'self'") && csp.includes("default-src 'none'") && csp.includes("form-action 'none'"), csp);
				assert.equal(r.headers["x-frame-options"], "SAMEORIGIN");
				assert.equal(r.headers["x-content-type-options"], "nosniff");
				assert.equal(r.headers["referrer-policy"], "no-referrer");
			}
			// brij's own routes still answer, and a path no cape mounts is not one.
			assert.equal((await call(s.port, "GET", "/hero", headers(s))).status, 200);
			assert.equal((await call(s.port, "GET", "/dashboard", headers(s))).status, 404, "a path that merely starts the same is not the mount's");
		},
		{ mount: { run: run() } },
		(dir) => void fakeCape(dir),
	);
});

test("the authenticated thread-actions endpoint caches a mount's answer per open katy thread", async () => {
	await withServer(
		async (s, _t, dir) => {
			const katy = katyClient(dir);
			try {
				await katy.call("connect", { session: "thread-actions", harness: "test", mode: "hook" });
				const note = await katy.call("say", { session: "thread-actions", text: "Review this tree", title: "Tree review" });
				const id = String(note.id);
				const h = headers(s);
				assert.equal((await call(s.port, "GET", `/api/thread-actions/${id}`)).status, 401, "the endpoint is authenticated");
				const before = (globalThis as any).__fakeCalls?.threadActions ?? 0;
				const first = await until(() => call(s.port, "GET", `/api/thread-actions/${id}`, h), (r) => r.status === 200, 10_000, "the open thread");
				assert.deepEqual(JSON.parse(first.body), { actions: [{ label: "Diff", href: "/dash/42", tooltip: "2 changed files" }] });
				assert.deepEqual((globalThis as any).__fakeCalls.thread, { id, title: "Tree review", effort: null, feat: null });
				assert.equal((await call(s.port, "GET", `/api/thread-actions/${id}`, h)).status, 200);
				assert.equal((globalThis as any).__fakeCalls.threadActions, before + 1, "the answer is cached per thread");
				assert.equal((await call(s.port, "GET", "/api/thread-actions/unknown", h)).status, 404);
			} finally {
				await katy.close();
			}
		},
		{ mount: { run: run() } },
		(dir) => void fakeCape(dir),
	);
});

test("the authenticated context endpoint returns a mount's answer, and null for no answer or a slow mount", async () => {
	await withServer(
		async (s) => {
			const h = headers(s);
			assert.equal((await call(s.port, "GET", "/api/context?href=%2Fdash%2F42")).status, 401, "the endpoint is authenticated");
			const answer = await call(s.port, "GET", "/api/context?href=%2Fdash%2F42", h);
			assert.equal(answer.status, 200);
			assert.deepEqual(JSON.parse(answer.body), {
				context: {
					title: "Tree · feat/demo",
					fields: [
						{ label: "Worktree", value: s.main },
						{ label: "Hero", value: "Demo", href: "/read/kb/hero.md" },
					],
					links: [{ label: "Open diff", href: "/dash/42" }],
				},
			});
			assert.equal((globalThis as any).__fakeCalls.contextHref, "/dash/42");
			const absolute = await call(s.port, "GET", `/api/context?href=${encodeURIComponent(`http://localhost:${s.port}/dash/43?view=all`)}`, h);
			assert.equal(JSON.parse(absolute.body).context.links[0].href, "/dash/43?view=all", "a same-origin absolute href is normalized for its mount");
			assert.equal((globalThis as any).__fakeCalls.contextHref, "/dash/43?view=all");
			assert.deepEqual(JSON.parse((await call(s.port, "GET", "/api/context?href=%2Fdash%2Fnone", h)).body), { context: null });
			assert.deepEqual(JSON.parse((await call(s.port, "GET", "/api/context?href=%2Funknown%2F42", h)).body), { context: null });
			const started = Date.now();
			assert.deepEqual(JSON.parse((await call(s.port, "GET", "/api/context?href=%2Fdash%2Fslow", h)).body), { context: null });
			assert.ok(Date.now() - started < 2_000, "a slow mount is cut off quickly");
		},
		{ mount: { run: run() } },
		(dir) => void fakeCape(dir),
	);
});

test("a module's response keeps its status, content type and cache control only: brij's headers win, no cookie from a module", async () => {
	await withServer(
		async (s) => {
			const r = await call(s.port, "GET", "/dash/echo", headers(s));
			assert.equal(r.status, 200);
			assert.equal(r.headers["set-cookie"], undefined);
			assert.equal(r.headers["x-evil"], undefined);
			assert.ok(String(r.headers["content-security-policy"]).includes("default-src 'none'"), "the module's own CSP never replaces brij's");
			assert.match(String(r.headers["content-type"]), /application\/json/);
		},
		{ mount: { run: run() } },
		(dir) => void fakeCape(dir),
	);
});

test("a module's request is narrowed: no cookie, no Authorization, no brij token, a short header allowlist, the path under the mount", async () => {
	await withServer(
		async (s) => {
			const r = await call(s.port, "GET", `/dash/echo?a=1&b=two&t=${s.token}`, headers(s, { authorization: "Bearer secret-value", "x-brij-token": s.token, accept: "text/html", "x-other": "1", "user-agent": "x" }));
			// (`?t=` on a GET is traded for the cookie first; the narrowed request below is what the module gets after.)
			assert.equal(r.status, 302);
			const echoed = JSON.parse((await call(s.port, "GET", "/dash/echo?a=1&b=two", headers(s, { authorization: "Bearer secret-value", "x-brij-token": s.token, accept: "text/html", "x-other": "1", "user-agent": "x" }))).body);
			assert.deepEqual(echoed.req, { method: "GET", path: "/echo", query: { a: "1", b: "two" }, body: null, headers: { accept: "text/html" } });
			const text = JSON.stringify(echoed);
			for (const secret of [s.token, "secret-value", "brij_t_"]) assert.ok(!text.includes(secret), `no ${secret} reaches the module`);
			assert.equal(echoed.ctx.base, "/dash/");
			assert.equal(typeof echoed.ctx.nosedive.command, "string", "how to run nosedive, for the commands the module writes through");
		},
		{ mount: { run: run() } },
		(dir) => void fakeCape(dir),
	);
	const req = { method: "post", headers: { cookie: "a=b", authorization: "x", "x-brij-token": "t", "content-type": "application/json", accept: "*/*", "x-page-key": "k", host: "h" } } as never;
	const n = narrow(req, new URL("http://localhost/dash/save?t=SECRET&q=1"), "/save", Buffer.from('{"a":1}'));
	assert.deepEqual(n, { method: "POST", path: "/save", query: { q: "1" }, body: { a: 1 }, headers: { "content-type": "application/json", accept: "*/*", "x-page-key": "k" } });
	assert.equal(narrow(req, new URL("http://localhost/dash/x"), "/x", Buffer.from("{nope")).body, null, "an unparseable body is null");
});

test("every write needs the page key before the module sees it; a write from nowhere near the page, or with a wrong key, is refused", async () => {
	await withServer(
		async (s) => {
			const key = keyOf((await call(s.port, "GET", "/dash/", headers(s))).body);
			const before = (globalThis as any).__fakeCalls?.handle ?? 0;
			const post = (h: Record<string, string>) => call(s.port, "POST", "/dash/save", h, { title: "x" });
			assert.equal((await post({})).status, 401, "no token");
			assert.equal((await post(headers(s))).status, 403, "token alone: no page key");
			assert.equal((await post(headers(s, { "x-page-key": key }))).status, 403, "the key from a program, not the page");
			assert.equal((await post(fromPage(s, "wrong"))).status, 403);
			assert.equal((await post({ ...fromPage(s, key), origin: "http://evil.example" })).status, 403, "another origin");
			assert.equal((await call(s.port, "PUT", "/dash/save", headers(s), {})).status, 403, "any method but GET and HEAD");
			assert.equal((await call(s.port, "DELETE", "/dash/save", headers(s), {})).status, 403);
			assert.equal((globalThis as any).__fakeCalls?.handle ?? 0, before, "the module saw none of them");
			const ok = await post(fromPage(s, key));
			assert.equal(ok.status, 200);
			assert.deepEqual(JSON.parse(ok.body).body, { title: "x" });
			// The key is this start's, and this mount's.
			assert.notEqual(key, "");
		},
		{ mount: { run: run() } },
		(dir) => void fakeCape(dir),
	);
});

test("the guard refuses a write while katy's presence is Rest (stored as stop), and lets a read through", () => {
	const mount = { pageKey: "k" } as Mount;
	const write = { method: "POST", headers: { host: "localhost:1", origin: "http://localhost:1", "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors", "x-page-key": "k" } } as never;
	assert.equal(guard(write, mount, "here"), null);
	assert.equal(guard(write, mount, "away"), null);
	assert.equal(guard(write, mount, "stop")?.status, 423);
	assert.equal(guard({ method: "GET", headers: {} } as never, mount, "stop"), null);
	assert.equal(guard({ method: "POST", headers: {} } as never, mount, "here")?.status, 403);
});

test("the module loads from the installed revision, not the checkout's working tree or branch", async () => {
	let src = "";
	await withServer(
		async (s, _t, dir) => {
			// Edit the working tree and move the checkout to another branch with other content: brij serves the commit it wears.
			const r = await call(s.port, "GET", "/dash/", headers(s));
			assert.match(r.body, /committed/);
			assert.ok(readFileSync(join(src, "lib", "fake", "word.txt"), "utf8") === "edited", "the checkout changed");
			const installed = join(dir, ".nosedive", "local", "brij", "mounts", "dash");
			assert.ok(installed.length > 0);
		},
		{ mount: { run: run() } },
		(dir) => {
			const c = fakeCape(dir);
			src = c.src;
			writeFileSync(join(src, "lib", "fake", "word.txt"), "edited");
			git(src, "checkout", "-q", "-b", "other");
			writeFileSync(join(src, "lib", "fake", "mount.ts"), "throw new Error('the working tree must never load');");
		},
	);
});

test("a refused contract version, a path brij owns and a module without its exports are rows on /brij, and nothing is mounted", async (t) => {
	await withServer(
		async (s) => {
			assert.equal((await call(s.port, "GET", "/dash/", headers(s))).status, 404, "nothing is mounted there");
			const home = await call(s.port, "GET", "/brij", headers(s));
			assert.match(home.body, /data-testid="home-mounts"/);
			assert.match(home.body, /data-refused="1"/);
			assert.match(home.body, /version 2, which this brij doesn&#39;t know|version 2, which this brij doesn't know/);
			assert.equal((await state(s)).header, null, "no mount, no title");
		},
		{ mount: { run: run(2) } },
		(dir) => void fakeCape(dir),
	);
	await withServer(
		async (s) => {
			const home = await call(s.port, "GET", "/brij", headers(s));
			assert.match(home.body, /its path \/katy is brij(&#39;|')s own/);
		},
		{ mount: { run: run(1, "/katy") } },
		(dir) => void fakeCape(dir),
	);
	await withServer(
		async (s) => assert.match((await call(s.port, "GET", "/brij", headers(s))).body, /doesn(&#39;|')t export handle\(req, res, ctx\) and header\(ctx\)/),
		{ mount: { run: run() } },
		(dir) => void fakeCape(dir, "export const nothing = 1;"),
	);
	const dir = tempDir("brij-mount-x-", t);
	const found = await discoverMounts(dir, { run: run() });
	assert.deepEqual(found, { mounts: [], rows: [] }, "a hero with no such cape mounts nothing");
});

test("a hero whose cape's build lacks the commit refuses it with the reason", async () => {
	await withServer(
		async (s) => {
			const home = await call(s.port, "GET", "/brij", headers(s));
			assert.match(home.body, /couldn&#39;t load its module|couldn't load its module/);
			assert.match(home.body, /isn&#39;t in|isn't in/);
		},
		{ mount: { run: run() } },
		(dir) => {
			fakeCape(dir);
			const file = join(dir, ".nosedive", "capes", "manifest.json");
			const m = JSON.parse(readFileSync(file, "utf8"));
			m[0].commit = "f".repeat(40);
			writeFileSync(file, JSON.stringify(m));
		},
	);
});

test("the header's centre: read on start, after a save, on focus and when the day changes; never on a timer", async () => {
	let now = new Date("2026-12-11T12:00:00Z");
	await withServer(
		async (s, _t, dir) => {
			const calls = () => (globalThis as any).__fakeCalls.header as number;
			const first = await until(() => state(s), (b) => b.header !== null);
			assert.equal(first.header.text, "No dash");
			assert.equal(first.header.tone, "muted");
			assert.equal(first.header.href, "/dash/");
			assert.equal(first.header.label, "No dash");
			const start = calls();
			assert.ok(start >= 1);
			// brij polls its state every 50 ms here: the header is not read on those.
			await new Promise((ok) => setTimeout(ok, 600));
			assert.equal(calls(), start, "no timer reads it");
			// After a save: the module calls onSaved.
			const key = keyOf((await call(s.port, "GET", "/dash/", headers(s))).body);
			writeFileSync(join(dir, "title.txt"), "Sprint one\n");
			assert.equal((await call(s.port, "POST", "/dash/save", fromPage(s, key), {})).status, 200);
			const saved = await until(() => state(s), (b) => b.header?.text === "Sprint one");
			assert.equal(saved.header.label, "Dash: Sprint one");
			assert.match(saved.header.tooltip, /2026-12-07 to 2026-12-11/);
			assert.equal(saved.header.tone, undefined);
			assert.equal(calls(), start + 1);
			// On focus: the page asks.
			writeFileSync(join(dir, "title.txt"), "Sprint two\n");
			const f = await call(s.port, "GET", "/api/header", headers(s));
			assert.equal(JSON.parse(f.body).header.text, "Sprint two");
			assert.equal(calls(), start + 2);
			assert.equal((await call(s.port, "GET", "/api/header")).status, 401, "behind the token");
			// A date change (the pilot's midnight): read on the next poll, once.
			writeFileSync(join(dir, "title.txt"), "Sprint three\n");
			now = new Date("2026-12-12T12:00:00Z");
			await until(() => state(s), (b) => b.header?.text === "Sprint three");
			assert.equal(calls(), start + 3);
			await new Promise((ok) => setTimeout(ok, 300));
			assert.equal(calls(), start + 3, "once per day");
		},
		{ mount: { run: run(), now: () => now }, pollMs: 50 },
		(dir) => void fakeCape(dir),
	);
});

test("the pilot's day: their pilot doc's time zone, else the machine's", () => {
	assert.equal(dayIn("Pacific/Auckland", new Date("2026-12-11T12:30:00Z")), "2026-12-12");
	assert.equal(dayIn("America/Los_Angeles", new Date("2026-12-11T12:30:00Z")), "2026-12-11");
	assert.ok(pilotZone(null));
	assert.equal(pilotZone("/nonexistent"), pilotZone(null));
});

test("under: a mount owns its path and everything beneath it, nothing that merely starts the same", () => {
	const m = [{ path: "/dash" }] as Mount[];
	assert.deepEqual(under(m, "/dash")?.rest, "/");
	assert.deepEqual(under(m, "/dash/vendor/a.js")?.rest, "/vendor/a.js");
	assert.equal(under(m, "/dashboard"), null);
	assert.equal(under(m, "/"), null);
});

test("page: the header is three columns (1fr auto 1fr) with the mounted page's title in the centre, folded to the sheet's top line on a phone", () => {
	const html = page("n", "", { heroName: "demo" });
	const css = html.match(/<style>([\s\S]*?)<\/style>/)![1]!;
	const header = html.match(/<header id="bar">[\s\S]*?<\/header>/)![0];
	assert.ok(css.includes("header{display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);"), "1fr auto 1fr, the sides allowed to shrink so the middle stays centred");
	// left: brand and hero; centre: the title; right: connection, presence, Focus, Katy.
	const at = (id: string) => header.indexOf(`id="${id}"`);
	assert.ok(at("hl") < at("home") && at("home") < at("heroname") && at("heroname") < at("dashtitle") && at("dashtitle") < at("hr") && at("hr") < at("conn") && at("conn") < at("presencenow") && at("presencenow") < at("focuswrap") && at("focuswrap") < at("leftkaty"));
	assert.match(header, /<a id="dashtitle" data-testid="dash-title"><\/a>/, "the column exists with none mounted: empty");
	assert.ok(css.includes("#dashtitle{grid-column:2;") && css.includes("max-width:40ch;") && css.includes("text-overflow:ellipsis"), "the centre clips at about 40 characters");
	assert.ok(css.includes("#hl{grid-column:1;overflow:hidden}#hr{grid-column:3;justify-content:flex-end}") && !css.includes("header.bad #hr{flex-wrap:wrap}"), "each side clips; disconnected, the header keeps its row (the strip above says why)");
	assert.ok(css.includes("header.ok{border-bottom-color:var(--ok)}"), "the coloured bottom border stays");
	const phone = css.match(/@media \(max-width:900px\)\{header\{[^\n]*\n/)![0];
	assert.ok(phone.includes("header{display:flex;") && phone.includes("#dashtitle{display:none!important}"), "the centre folds away");
	assert.ok(phone.includes("body.sheet #lefthero,body.sheet #leftdash{display:inline-block;"), "the title is on the sheet's top line");
	assert.match(html.match(/<form id="leftbar"[\s\S]*?<\/form>/)![0], /id="lefthero"[^>]*>demo<\/a><a id="leftdash" data-testid="left-dash"><\/a>/, "after the hero name");
	// The script: the title, its tooltip and accessible name from the state; a plain click opens it in the left frame; focus asks again.
	assert.ok(html.includes('a.setAttribute("aria-label", dh.label);') && html.includes('a.setAttribute("href", dh.href);'));
	assert.ok(html.includes('$("dashtitle").onclick = function (ev) {') && html.includes("setLeft(h); if (narrow()) sheet(true, \"home\");"));
	assert.ok(html.includes('window.addEventListener("focus", function () {') && html.includes('fetch("/api/header", { cache: "no-store" })'));
	assert.ok(!/setInterval\([^)]*header/i.test(html), "no timer reads the title");
	const script = html.match(/<script[^>]*>([\s\S]*?)<\/script>/)![1]!;
	assert.doesNotThrow(() => new Function(script));
});

test("untar: tar runs in the folder it extracts to, the archive named relative to it, so no drive letter reaches GNU tar", () => {
	const dir = join("/hero", ".nosedive", "local", "brij", "mounts", "dash", ".0123abcd-x");
	const archive = join(dir, "..", ".0123abcd-42.tar");
	const t = untar(dir, archive);
	assert.equal(t.cwd, dir);
	assert.equal(t.args[0], "-xf");
	assert.equal(t.args.length, 2, "no -C <dir>: the cwd is the target");
	assert.ok(!isAbsolute(t.args[1]!), `a relative archive path, not ${t.args[1]}`);
	assert.ok(!t.args.some((a) => a.includes(":")), "nothing tar could read as host:path");
	assert.equal(resolve(t.cwd, t.args[1]!), archive);
});

// ---- the lifecycle: a module's optional start(ctx) and the stop() it gives back ----

/** A mount module with a lifecycle: `start` as given (its body sees `ctx` and `life`, this test's record on globalThis). */
const lifecycleModule = (key: string, start: string) => `
const life = (globalThis[${JSON.stringify(key)}] ??= { starts: 0, stops: 0 });
import { readFileSync } from "node:fs";
import { join } from "node:path";
export async function handle(req, res, ctx) {
	res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
	res.end("<!doctype html><title>Fake</title><p>served</p>");
}
export function header(ctx) {
	let title = "";
	try { title = readFileSync(join(ctx.main, "title.txt"), "utf8").trim(); } catch {}
	return { centre: title ? { text: title, href: "/dash/", tooltip: title } : { text: "No dash", href: "/dash/", tooltip: "none", tone: "muted" } };
}
export async function start(ctx) {
	life.starts++;
	${start}
}
`;
const lifeOf = (key: string) => (globalThis as any)[key] as Record<string, any>;

test("a mount's start(ctx) is called once after brij listens, with the hero's main, brij's port and token, a log and a refresh that re-reads the header; its stop() runs when brij stops", async () => {
	const key = `__life_${Date.now()}_a`;
	const start = `
	life.ctx = { main: ctx.main, port: ctx.port, token: ctx.token, log: typeof ctx.log, refresh: typeof ctx.refresh };
	// brij answers already, and the token is its own.
	life.listening = (await fetch("http://127.0.0.1:" + ctx.port + "/hero", { headers: { "x-brij-token": ctx.token } })).status;
	life.refresh = ctx.refresh;
	ctx.log("started");
	return { stop() { life.stops++; } };`;
	let stopped = false;
	await withServer(
		async (s, t, dir) => {
			await until(() => lifeOf(key)?.listening, (v) => v !== undefined);
			const life = lifeOf(key);
			assert.equal(life.starts, 1);
			assert.deepEqual(life.ctx, { main: s.main, port: s.port, token: s.token, log: "function", refresh: "function" });
			assert.equal(life.listening, 200, "brij serves before start is called");
			await until(() => t.err, (lines) => lines.includes("brij: /dash: started"), 5000, "the mount's log line, prefixed with its path");
			// refresh() reads header() again and pushes it.
			await until(() => state(s), (b) => b.header?.text === "No dash");
			writeFileSync(join(dir, "title.txt"), "Fresh\n");
			life.refresh();
			assert.equal((await until(() => state(s), (b) => b.header?.text === "Fresh")).header.label, "Dash: Fresh");
			assert.equal(life.stops, 0);
			s.stop("test");
			await s.done;
			assert.equal(life.stops, 1, "stop() ran before brij was done");
			assert.equal(life.starts, 1, "started once");
			stopped = true;
		},
		{ mount: { run: run() } },
		(dir) => void fakeCape(dir, lifecycleModule(key, start)),
	);
	assert.ok(stopped);
	assert.equal(lifeOf(key).stops, 1, "stopped once, though brij's stop was called twice");
});

test("a start that throws or rejects, or a stop that throws, is logged and never fatal: brij and the mount's page go on serving", async () => {
	for (const [name, body] of [
		["throws", "throw new Error('no luck');"],
		["rejects", "await new Promise((_, no) => setTimeout(() => no(new Error('no luck')), 10));"],
	] as const) {
		const key = `__life_${Date.now()}_${name}`;
		await withServer(
			async (s, t) => {
				await until(() => t.err, (lines) => lines.some((l) => /dash's start failed: no luck/.test(l)), 5000, `the ${name} start logged`);
				assert.equal((await call(s.port, "GET", "/dash/", headers(s))).status, 200, "the mount still serves");
				assert.equal((await call(s.port, "GET", "/hero", headers(s))).status, 200, "brij still serves");
				assert.equal(lifeOf(key).starts, 1);
			},
			{ mount: { run: run() } },
			(dir) => void fakeCape(dir, lifecycleModule(key, body)),
		);
	}
	const key = `__life_${Date.now()}_badstop`;
	await withServer(
		async (s, t) => {
			await until(() => lifeOf(key)?.starts, (n) => n === 1);
			await new Promise((ok) => setTimeout(ok, 50));
			s.stop("test");
			await s.done;
			assert.ok(t.err.some((l) => /dash's stop failed: stuck/.test(l)), t.err.join("\n"));
		},
		{ mount: { run: run() } },
		(dir) => void fakeCape(dir, lifecycleModule(key, "return { stop() { throw new Error('stuck'); } };")),
	);
});

test("a slow start never holds brij up, and one still running when brij stops is stopped as soon as it gives back its stop()", async () => {
	const key = `__life_${Date.now()}_slow`;
	await withServer(
		async (s) => {
			await until(() => lifeOf(key)?.starts, (n) => n === 1);
			// start hasn't returned: brij serves anyway.
			assert.equal((await call(s.port, "GET", "/dash/", headers(s))).status, 200);
			assert.equal((await call(s.port, "GET", "/hero", headers(s))).status, 200);
			s.stop("test");
			lifeOf(key).go();
			await s.done;
			assert.equal(lifeOf(key).stops, 1, "its stop() ran once start answered, before brij was done");
		},
		{ mount: { run: run() } },
		(dir) => void fakeCape(dir, lifecycleModule(key, "await new Promise((ok) => (life.go = ok)); return { stop: async () => { life.stops++; } };")),
	);
});

test("a mount without start is unchanged: served, its header read, and nothing logged of a lifecycle", async () => {
	await withServer(
		async (s, t) => {
			await until(() => state(s), (b) => b.header !== null);
			assert.equal((await call(s.port, "GET", "/dash/", headers(s))).status, 200);
			s.stop("test");
			await s.done;
			assert.ok(!t.err.some((l) => /'s (start|stop) failed|brij: \/dash:/.test(l)), t.err.join("\n"));
		},
		{ mount: { run: run() } },
		(dir) => void fakeCape(dir),
	);
});

test("startMounts: only mounts that export start are started; each failure is its own; stop() waits for the stops, cut off at its timeout", async () => {
	const lines: string[] = [];
	const seen: string[] = [];
	const mount = (cape: string, start?: MountModule["start"]) => ({ cape, path: `/${cape}`, title: cape, version: 1, commit: "c", dir: "d", pageKey: "k", mod: { handle: () => {}, header: () => null, ...(start ? { start } : {}) } }) as Mount;
	const life = startMounts(
		[
			mount("plain"),
			mount("bad", () => {
				throw new Error("boom");
			}),
			mount("good", (ctx) => {
				seen.push(`${ctx.main} ${ctx.port} ${ctx.token}`);
				ctx.log("up");
				return { stop: () => void seen.push("good stopped") };
			}),
			mount("stuck", () => ({ stop: () => new Promise<void>(() => {}) })),
		],
		{ main: "/hero", port: 1234, token: "tok", refresh: () => {} },
		(l) => lines.push(l),
	);
	await new Promise((ok) => setTimeout(ok, 10));
	assert.deepEqual(seen, ["/hero 1234 tok"]);
	assert.ok(lines.includes("brij: bad's start failed: boom"), lines.join("\n"));
	assert.ok(lines.includes("brij: /good: up"), lines.join("\n"));
	const at = Date.now();
	await life.stop(100);
	assert.ok(Date.now() - at < 2000, "a stuck stop() doesn't hold brij");
	assert.deepEqual(seen, ["/hero 1234 tok", "good stopped"]);
	assert.ok(lines.some((l) => /didn't finish/.test(l)), lines.join("\n"));
	await life.stop(100);
	assert.equal(seen.filter((x) => x === "good stopped").length, 1, "stopped once");
});

// ---- added mounts: a module's start adds mounts of its own (ctx.mounts.add) ----

/** A discovered mount whose start hands the test its `ctx.mounts` (and its ctx) on `globalThis[key]`. */
const adderModule = (key: string) => lifecycleModule(key, "life.mounts = ctx.mounts; life.main = ctx.main; return { stop() { life.stops++; } };");
/** An added module: serves its page (its key, nonce and base in it), echoes its ctx at /echo, and saves on a POST. */
const appModule = (name: string, extra: Partial<AddedModule> = {}): AddedModule => ({
	handle(req, res, ctx) {
		if (req.path === "/echo") {
			res.writeHead(200, { "content-type": "application/json" });
			return void res.end(JSON.stringify({ name, req, main: ctx.main, base: ctx.base, nosedive: ctx.nosedive }));
		}
		if (req.method === "POST") {
			ctx.onSaved?.();
			res.writeHead(200, { "content-type": "application/json" });
			return void res.end(JSON.stringify({ ok: true, name, body: req.body }));
		}
		res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
		res.end(`<!doctype html><title>${name}</title><p data-key="${ctx.pageKey}" data-nonce="${ctx.nonce}" data-base="${ctx.base}">${name}</p>`);
	},
	...extra,
});
const ELSEWHERE = resolve("/elsewhere/hero");
const spec = (path: string, extra: Partial<MountSpec> = {}): MountSpec => ({ path, title: "App", cape: "app", main: ELSEWHERE, module: appModule(path), ...extra });

test("mountPath: starts with /, segments of lowercase letters, digits, . _ -, a trailing slash dropped; anything else is a clear error", () => {
	assert.equal(mountPath("/x"), "/x");
	assert.equal(mountPath("/x/"), "/x");
	assert.equal(mountPath("/01a2-hero/podcast.tools_2/"), "/01a2-hero/podcast.tools_2");
	for (const bad of ["x", "", "/", "//", "/a//b", "/../x", "/a/./b", "/.hidden", "/A", "/a b", "/a?b", "/a#b", "/a\\b", 7, null]) assert.throws(() => mountPath(bad), /brij: a mount's path/, String(bad));
});

test("addedMounts: add serves at once and starts the module; remove() takes it (and what its start added) out and stops it; a path that collides is refused", async () => {
	const lines: string[] = [];
	let changes = 0;
	const own: Mount = { cape: "dash", path: "/dash", title: "Dash", version: 1, commit: "c", dir: "d", pageKey: "k", mod: { handle() {}, header: () => null } };
	const seen: string[] = [];
	const added = addedMounts({ own: () => [own], base: () => ({ main: "/hero", port: 1, token: "tok", refresh: () => {} }), changed: () => void changes++, err: (l) => lines.push(l) });
	const add = added.adder(own).add;
	const removeA = add(
		spec("/a/", {
			hero: { id: "h1", name: "Other" },
			module: appModule("a", {
				start(ctx) {
					seen.push(`a started in ${ctx.main}`);
					// Nested: a's start adds a mount of its own, removed with a.
					ctx.mounts.add(spec("/a-child", { module: appModule("child", { start: () => ({ stop: () => void seen.push("child stopped") }) }) }));
					return { stop: () => void seen.push("a stopped") };
				},
			}),
		}),
	);
	assert.deepEqual(added.list().map((m) => [m.path, m.cape, m.hero, m.main, m.added, m.owner?.path]), [
		["/a", "app", { id: "h1", name: "Other" }, ELSEWHERE, true, "/dash"],
		["/a-child", "app", null, ELSEWHERE, true, "/a"],
	]);
	assert.deepEqual(seen, [`a started in ${ELSEWHERE}`]);
	assert.equal(under(added.list(), "/a")?.mount.path, "/a");
	assert.equal(under(added.list(), "/a/")?.rest, "/");
	// Collisions: brij's own routes and beneath them, the discovered mount and beneath it, another added mount, above or beneath.
	for (const [path, why] of [
		["/katy", /brij's own \/katy/],
		["/api/apps", /brij's own \/api/],
		["/read/x", /brij's own \/read/],
		["/favicon.ico", /brij's own/],
		["/dash", /dash's mount at \/dash/],
		["/dash/sub", /dash's mount at \/dash/],
		["/a", /app's mount at \/a/],
		["/a/", /app's mount at \/a/],
		["/a/deeper", /app's mount at \/a/],
	] as const)
		assert.throws(() => add(spec(path)), why, path);
	assert.throws(() => add({ ...spec("/b"), module: {} as AddedModule }), /no handle/);
	assert.throws(() => add({ ...spec("/b"), main: "relative" }), /main isn't an absolute path/);
	assert.throws(() => add({ ...spec("/b"), title: " " }), /title/);
	assert.throws(() => add({ ...spec("/b"), cape: "" }), /cape/);
	assert.throws(() => add({ ...spec("/b"), module: appModule("b", { header: "no" as never }) }), /header isn't a function/);
	assert.equal(added.list().length, 2, "a refused spec adds nothing");
	const before = changes;
	removeA();
	assert.deepEqual(added.list(), [], "a and the mount its start added are gone");
	assert.equal(under(added.list(), "/a"), null);
	assert.equal(changes, before + 1, "brij is told once");
	await new Promise((ok) => setTimeout(ok, 10));
	assert.deepEqual(seen.slice(1).sort(), ["a stopped", "child stopped"]);
	removeA();
	assert.equal(changes, before + 1, "remove() is idempotent");
	// The path is free again; after brij stops nothing more can be added, and the live ones are stopped.
	add(spec("/a", { module: appModule("again", { start: () => ({ stop: () => void seen.push("again stopped") }) }) }));
	await added.stop(100);
	assert.ok(seen.includes("again stopped"));
	assert.throws(() => add(spec("/c")), /stopping/);
	assert.deepEqual(lines, []);
});

test("readHeader and the ctx of an added mount: its own main, nosedive run in it as NOSEDIVE_HERO; a header that throws is a muted chip", async () => {
	const own: Mount = { cape: "dash", path: "/dash", title: "Dash", version: 1, commit: "c", dir: "d", pageKey: "k", mod: { handle() {}, header: () => null } };
	const added = addedMounts({ own: () => [own], base: () => ({ main: "/hero", port: 1, token: "t", refresh: () => {} }), changed: () => {}, err: () => {} });
	let got: Partial<MountCtx> | null = null;
	added.adder(own).add(spec("/x", { module: appModule("x", { header: (ctx) => ((got = ctx), { centre: { text: "Hi", href: "/x/1", tooltip: "t" } }) }) }));
	added.adder(own).add(spec("/y", { module: appModule("y", { header: () => { throw new Error("bad"); } }) }));
	const [x, y] = added.list();
	const errs: string[] = [];
	const c = await readHeader(x!, { main: "/hero", nosedive: { command: "node", args: ["cli"] } }, (l) => errs.push(l));
	assert.equal(c.text, "Hi");
	assert.equal(c.href, "/x/1");
	assert.equal(got!.main, ELSEWHERE);
	assert.deepEqual(got!.nosedive, { command: "node", args: ["cli"], cwd: ELSEWHERE, env: { NOSEDIVE_HERO: ELSEWHERE } });
	assert.equal((await readHeader(y!, { main: "/hero" }, (l) => errs.push(l))).tone, "muted");
	assert.ok(errs.some((l) => /app's header failed: bad/.test(l)));
	// The hero's own mount keeps brij's main.
	assert.equal(ctxFor(own, { main: "/hero" }).main, "/hero");
	await added.stop(100);
});

test("a mount's start adds a mount: served like brij's own (narrowed request, CSP, page key, its own main), in /api/apps, a throwing one isolated, and removed cleanly", async () => {
	const key = `__life_${Date.now()}_adds`;
	await withServer(
		async (s, t, dir) => {
			const life = await until(() => lifeOf(key), (l) => Boolean(l?.mounts), 5000, "the start's ctx.mounts");
			assert.equal(life.main, s.main);
			const mounts = life.mounts as MountAdder;
			// /api/apps needs the token; lists brij's own mount with brij's own hero.
			assert.equal((await call(s.port, "GET", "/api/apps")).status, 401);
			const apps = async () => JSON.parse((await call(s.port, "GET", "/api/apps", headers(s))).body);
			const app = (path: string, title: string, cape: string, hero: unknown) => ({ path, title, cape, hero, demo: false, forcedDemo: false, stores: [], banner: null });
			assert.deepEqual(await apps(), [app("/dash", "Dash", "dash", { id: ROOT, name: "team" })]);
			const appStops: string[] = [];
			const remove = mounts.add({
				path: "/01a2-other/tools/",
				title: "Tools",
				cape: "tools",
				hero: { id: "01a2-other", name: "Other" },
				main: dir,
				module: appModule("tools", { start: (ctx) => ((life.appCtx = { main: ctx.main, port: ctx.port }), { stop: () => void appStops.push("tools") }) }),
			});
			mounts.add({ path: "/boom", title: "Boom", cape: "boom", main: dir, module: { handle() { throw new Error("kaboom"); }, start() { throw new Error("no start"); } } });
			assert.throws(() => mounts.add({ path: "/katy/x", title: "X", cape: "x", main: dir, module: appModule("x") }), /collides with brij's own \/katy/);
			assert.throws(() => mounts.add({ path: "/dash/x", title: "X", cape: "x", main: dir, module: appModule("x") }), /collides with dash's mount/);
			assert.deepEqual(await apps(), [
				app("/dash", "Dash", "dash", { id: ROOT, name: "team" }),
				app("/01a2-other/tools", "Tools", "tools", { id: "01a2-other", name: "Other" }),
				app("/boom", "Boom", "boom", null),
			]);
			assert.deepEqual(life.appCtx, { main: dir, port: s.port }, "its start ran, with its own main");
			// Served at /x and /x/, behind the token, with brij's headers.
			assert.equal((await call(s.port, "GET", "/01a2-other/tools/")).status, 401, "behind brij's token");
			for (const p of ["/01a2-other/tools", "/01a2-other/tools/"]) {
				const r = await call(s.port, "GET", p, headers(s));
				assert.equal(r.status, 200, p);
				assert.match(String(r.headers["content-security-policy"]), /script-src 'nonce-/);
				assert.match(r.body, /data-base="\/01a2-other\/tools\/"/);
			}
			const page = (await call(s.port, "GET", "/01a2-other/tools/", headers(s))).body;
			const echoed = JSON.parse((await call(s.port, "GET", "/01a2-other/tools/echo?q=1", headers(s))).body);
			assert.deepEqual(echoed.req.query, { q: "1" }, "the narrowed query");
			assert.equal(echoed.req.headers.cookie, undefined);
			assert.equal(echoed.main, dir);
			assert.equal(echoed.nosedive.cwd, dir);
			assert.equal(echoed.nosedive.env.NOSEDIVE_HERO, dir);
			// A write needs the page key; with it, the module's onSaved reads the header again.
			const post = (h: Record<string, string>) => call(s.port, "POST", "/01a2-other/tools/save", { ...h, "content-type": "application/json" }, { a: 1 });
			assert.equal((await post(headers(s))).status, 403, "token alone: no page key");
			assert.equal((await post(fromPage(s, "wrong"))).status, 403);
			await until(() => state(s), (b) => b.header?.text === "No dash");
			writeFileSync(join(dir, "title.txt"), "Saved\n");
			const ok = await post(fromPage(s, keyOf(page)));
			assert.equal(ok.status, 200);
			assert.deepEqual(JSON.parse(ok.body).body, { a: 1 });
			await until(() => state(s), (b) => b.header?.text === "Saved", 5000, "the header read again after the added mount saved");
			// A throwing added module: a 500 naming its cape, logged; brij and the other mounts go on.
			const boom = await call(s.port, "GET", "/boom/", headers(s));
			assert.equal(boom.status, 500);
			assert.match(boom.body, /the boom page failed/);
			assert.ok(!boom.body.includes("kaboom"));
			await until(() => t.err, (l) => l.some((x) => /boom's start failed: no start/.test(x)), 5000, "the throwing start logged");
			assert.ok(t.err.some((x) => /boom's page failed on GET \/boom\/: kaboom/.test(x)));
			assert.equal((await call(s.port, "GET", "/dash/", headers(s))).status, 200);
			assert.equal((await call(s.port, "GET", "/01a2-other/tools/", headers(s))).status, 200);
			// /brij lists it, for its hero.
			assert.match((await call(s.port, "GET", "/brij", headers(s))).body, /Tools for Other/);
			// remove(): stopped, gone from /api/apps, and a later request is a 404.
			remove();
			await until(() => appStops, (a) => a.length === 1, 5000, "its stop ran");
			assert.equal((await call(s.port, "GET", "/01a2-other/tools/", headers(s))).status, 404);
			assert.equal((await call(s.port, "GET", "/01a2-other/tools", headers(s))).status, 404);
			assert.deepEqual((await apps()).map((a: { path: string }) => a.path), ["/dash", "/boom"]);
			// The path is free again; one still mounted at brij's stop is stopped with it.
			const again: string[] = [];
			mounts.add({ path: "/01a2-other/tools", title: "Tools", cape: "tools", main: dir, module: appModule("again", { start: () => ({ stop: () => void again.push("stopped") }) }) });
			assert.equal((await call(s.port, "GET", "/01a2-other/tools/", headers(s))).status, 200);
			s.stop("test");
			await s.done;
			assert.deepEqual(again, ["stopped"]);
			assert.equal(life.stops, 1);
			assert.throws(() => mounts.add({ path: "/late", title: "Late", cape: "late", main: dir, module: appModule("late") }), /stopping/);
		},
		{ mount: { run: run() } },
		(dir) => void fakeCape(dir, adderModule(key)),
	);
});
