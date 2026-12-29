import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import type { Cape, CapeStore, SaveOutcome } from "nosedive-core";
import { appOf, asHero, ctxFor, discoverMounts, type Mount, type MountStore, resolveMountStores, stateOf } from "./mount.ts";
import { homePage } from "./home.ts";
import { page } from "./page.ts";
import { DEMO_TEXT, FORCED_TEXT, setupPage, storeBanner } from "./store-ui.ts";
import { ROOT, tempDir } from "./test-hero.ts";

const HERO = { id: "h", name: "Hero" };
const raw = (mode: "demo" | "live" = "demo", forced = false): CapeStore => ({ dir: "/tmp/demo/app/data", mode, repo: mode === "demo" ? "demo" : "data", folder: ".", forced, unpushed: 0, save: async () => ({ kind: "nothing", code: 10, line: "nothing" }) });
const control = (state: MountStore["state"] = null, forced = false, mode: "demo" | "live" = "demo"): MountStore => ({ ...raw(mode, forced), raw: raw(mode, forced), name: "data", kind: "kb", purpose: "Documents saved by this app", state });
const mount = (store = control()): Mount => ({ cape: "app", path: "/app", title: "App", version: 1, commit: "c", dir: "/tmp/app", pageKey: "page-key", mod: { handle() {} }, stores: [store] });

test("the demo banner is brij's, outside the cape's frame, links the setup page, and flags a demo NOSEDIVE_DEMO forced", () => {
	const html = page("nonce", "approver");
	const banner = html.indexOf('<aside id="storebanner"'), frame = html.indexOf('<iframe id="left"');
	assert.ok(banner > 0 && banner < frame, "the banner is in brij's own pane, a sibling before the frame, not in any mounted HTML");
	assert.doesNotMatch(html.slice(banner, frame), /<iframe/, "nothing a cape serves sits between the banner and its frame");
	assert.deepEqual(storeBanner(appOf(mount(), HERO)), { forced: false, text: DEMO_TEXT, setup: "/stores/setup?app=%2Fapp", states: [] });
	assert.equal(DEMO_TEXT, "Demo mode: data saves to a throwaway repo on this machine and can be wiped.");
	const forced = appOf(mount(control(null, true)), HERO).banner!;
	assert.equal(forced.forced, true);
	assert.equal(forced.text, FORCED_TEXT);
	assert.equal(FORCED_TEXT, "Demo forced by NOSEDIVE_DEMO: your bound data is not shown.");
	assert.equal(appOf(mount(control(null, false, "live")), HERO).banner, null, "a live store with nothing held says nothing");
});

test("the setup page is built from the manifest: each store's purpose, kind and mode, create or pick, and where demo data stays", () => {
	const html = setupPage(mount(), "nonce");
	assert.match(html, /<h1>Set up for real<\/h1>/);
	assert.match(html, /data-testid="setup-store" data-store="data"/);
	assert.match(html, /Documents saved by this app/);
	assert.match(html, /<dt>Kind<\/dt><dd>kb<\/dd><dt>Mode<\/dt><dd><strong>demo<\/strong>/);
	assert.match(html, /Create a private repo/);
	assert.match(html, /Pick a registered repo/);
	assert.match(html, /Demo data stays at <code>\/tmp\/demo\/app\/data<\/code>\. It is not copied; the real store starts clean\./);
	assert.match(html, /<script nonce="nonce">/);
	assert.match(html, /fetch\("\/api\/stores\/bind"/);
	assert.match(html, /JSON\.stringify\(\{app:"\/app",store:/, "it binds the app at its mount path, not every mount of the cape");
	assert.match(setupPage(mount(control(null, true)), "n"), /forced by NOSEDIVE_DEMO; bound data is not shown/);
	const live = setupPage(mount(control(null, false, "live")), "n");
	assert.doesNotMatch(live, /Demo data stays/);
	assert.match(live, /<dt>Repo<\/dt><dd>data <code>\.<\/code><\/dd>/);
	const hostile = mount({ ...control(), purpose: "<img src=x onerror=alert(1)>" });
	assert.doesNotMatch(setupPage(hostile, "n"), /<img/, "a manifest's words are escaped");
});

test("save states from core's outcomes: held, offline and conflict, each with a plain next step", () => {
	const held: SaveOutcome = { kind: "held", code: 11, line: "committed, push held (2 unpushed): rejected", unpushed: 2, reason: "! [rejected] main -> main (fetch first)" };
	const offline: SaveOutcome = { kind: "held", code: 11, line: "x", unpushed: 1, reason: "fatal: unable to access 'https://example.test/': Could not resolve host" };
	const conflict: SaveOutcome = { kind: "conflict", code: 12, line: "conflict, save stopped: /tmp/dock", files: ["app/data/a.md"] };
	const pushNext = "Run nosedive stores:push app/data when the repo is reachable.";
	const conflictNext = "Resolve the conflict in the dock (or pull the other change in), then run nosedive stores:push app/data.";
	assert.deepEqual(stateOf("app", "data", { unpushed: 0 }, held), { kind: "held", unpushed: 2, next: pushNext });
	assert.equal(stateOf("app", "data", { unpushed: 0 }, offline)?.kind, "offline");
	assert.deepEqual(stateOf("app", "data", { unpushed: 1 }, conflict), { kind: "conflict", dock: "/tmp/dock", files: ["app/data/a.md"], next: conflictNext });
	assert.equal(stateOf("app", "data", { unpushed: 0 }, { kind: "pushed", code: 0, line: "pushed", pushed: 1 }), null);
	assert.equal(stateOf("app", "data", { unpushed: 0 }, { kind: "nothing", code: 10, line: "nothing" }), null);
	assert.equal(stateOf("app", "data", { unpushed: 3 })?.kind, "held", "saves a dock already holds show at start");
	assert.equal(stateOf("app", "data", { unpushed: 1 }, undefined, { dock: "/tmp/dock", files: [] })?.kind, "conflict", "a conflict core marked shows at start");

	const banner = (state: MountStore["state"], mode: "demo" | "live" = "demo") => appOf(mount(control(state, false, mode)), HERO).banner!;
	assert.deepEqual(banner(stateOf("app", "data", { unpushed: 0 }, held)).states, [{ store: "data", text: "2 unpushed save(s) held", next: pushNext, push: true }]);
	const off = banner(stateOf("app", "data", { unpushed: 0 }, offline)).states[0]!;
	assert.equal(off.text, "offline, 1 save(s) held");
	assert.equal(off.push, true);
	assert.match(off.next, /reconnect, then run nosedive stores:push app\/data/);
	assert.deepEqual(banner(stateOf("app", "data", { unpushed: 1 }, conflict)).states, [{ store: "data", text: "conflict, save stopped in /tmp/dock: app/data/a.md", next: conflictNext, push: false }]);
	const live = banner({ kind: "held", unpushed: 1, next: "Push now." }, "live");
	assert.equal(live.text, null, "a live store's save state carries no demo words");
	assert.equal(live.setup, null);
	assert.equal(live.states.length, 1);
});

test("a save through the mount's ctx keeps its outcome as the state brij shows, and tells brij", async () => {
	const outcome: SaveOutcome = { kind: "held", code: 11, line: "held", unpushed: 1, reason: "network is unreachable" };
	const m = mount({ ...control(), raw: { ...raw(), save: async () => outcome } });
	let saved = 0;
	assert.equal(await ctxFor(m, { main: "/tmp/hero", onSaved: () => saved++ }).store("data").save("msg"), outcome);
	assert.equal(saved, 1);
	assert.equal(m.stores![0]!.state?.kind, "offline");
	assert.equal(appOf(m, HERO).banner!.states[0]!.push, true);
	assert.throws(() => ctxFor(m, { main: "/tmp/hero" }).store("other"), /not other/);
});

test("asHero runs a core call as the mount's hero and puts NOSEDIVE_HERO back", () => {
	const was = process.env.NOSEDIVE_HERO;
	process.env.NOSEDIVE_HERO = "/brij/own";
	try {
		assert.equal(asHero("/other/hero", () => process.env.NOSEDIVE_HERO), "/other/hero");
		assert.equal(process.env.NOSEDIVE_HERO, "/brij/own");
		assert.throws(() => asHero("/other/hero", () => { throw new Error("boom"); }), /boom/);
		assert.equal(process.env.NOSEDIVE_HERO, "/brij/own");
	} finally {
		if (was === undefined) delete process.env.NOSEDIVE_HERO;
		else process.env.NOSEDIVE_HERO = was;
	}
});

test("/api/apps and the Apps list mark demo and forced-demo apps", () => {
	assert.deepEqual(appOf(mount(), HERO), {
		path: "/app", title: "App", cape: "app", hero: HERO, demo: true, forcedDemo: false,
		stores: [{ dir: "/tmp/demo/app/data", mode: "demo", repo: "demo", folder: ".", forced: false, unpushed: 0, name: "data", kind: "kb", purpose: "Documents saved by this app", state: null }],
		banner: { forced: false, text: DEMO_TEXT, setup: "/stores/setup?app=%2Fapp", states: [] },
	});
	assert.equal(appOf(mount(control(null, true)), HERO).forcedDemo, true);
	assert.equal(appOf(mount(control(null, false, "live")), HERO).demo, false);
	const view = (demo: boolean, forcedDemo: boolean) => homePage({ katy: { serving: false, why: "not here", state: null, session: null, harness: null, since: null }, presence: null, effort: null, decisions: [], agents: null, agentsWhy: null, prs: null, prsWhy: null, checkout: { branch: "main", worktrees: [] }, diffs: [], diffsWhy: null, previews: [], previewing: null, mounts: [{ cape: "app", path: "/app", title: "App", version: 1, commit: "c", refused: null, demo, forcedDemo }] } as never);
	assert.match(view(true, false), /data-demo="1"/);
	assert.match(view(true, false), /<span class="chip warn">demo<\/span>/);
	assert.match(view(true, true), /<span class="chip warn">forced demo<\/span>/);
	assert.doesNotMatch(view(false, false), /data-demo|chip warn/);
});

/** A core checkout beside this repo whose build exports store(): the nosedive-core sibling, or a hero's `core` worktree. */
function storeCore(): string | null {
	for (const name of ["nosedive-core", "core"]) {
		const dir = join(import.meta.dirname, "..", "..", "..", name);
		if (existsSync(join(dir, "dist", "core.js")) && /\bstore\b/.test(readFileSync(join(dir, "dist", "core.d.ts"), "utf8"))) return dir;
	}
	return null;
}
/** Core's stores:bind, which core's dist doesn't export by name. */
const BIND = "i2ad51e44911157dcaa786f704ebca29d";

test("real core: a scratch hero's cape store is demo, then live once bound to a scratch bare repo", async (t) => {
	const coreDir = storeCore();
	if (!coreDir || !existsSync(join(coreDir, "src", `${BIND}.ts`))) return t.skip("no store-capable nosedive-core beside this repo (npm run core-types)");
	const hero = tempDir("brij-store-hero-", t), user = tempDir("brij-store-user-", t), remote = join(tempDir("brij-store-remote-", t), "data.git");
	mkdirSync(join(hero, ".nosedive", "repos"), { recursive: true });
	mkdirSync(join(hero, "kb"), { recursive: true });
	writeFileSync(join(hero, ".nosedive", "config.yaml"), `id: ${ROOT}\nroots:\n  - kb/${ROOT}.md\n`);
	writeFileSync(join(hero, "kb", `${ROOT}.md`), `---\nkind: hero\nid: ${ROOT}\nname: scratch\n---\n`);
	const capeDir = join(hero, ".nosedive", "capes", "src", "app-cape");
	mkdirSync(join(capeDir, "lib"), { recursive: true });
	writeFileSync(join(capeDir, "lib", "mount.ts"), `export function handle(_req,res){res.end("ok")} export function header(){return null}`);
	const git = (...args: string[]) => spawnSync("git", args, { encoding: "utf8" });
	const id = ["-c", "user.name=Test", "-c", "user.email=test@example.test"];
	git("init", "-q", "-b", "main", capeDir);
	git("-C", capeDir, ...id, "add", "-A");
	git("-C", capeDir, ...id, "commit", "-qm", "fixture");
	const commit = git("-C", capeDir, "rev-parse", "HEAD").stdout.trim();
	const declaration = { name: "data", kind: "kb", purpose: "Scratch documents" };
	writeFileSync(join(hero, ".nosedive", "capes", "manifest.json"), JSON.stringify([{ id: "app-cape", name: "app-cape", shortName: "app", source: capeDir, commit, version: "1.0.0", minimumCore: "0.0.0", stores: [declaration], actions: { "brij-mount": "x" }, builtAt: "2026-12-23T00:00:00Z" }]));
	const was = { user: process.env.NOSEDIVE_USER_DIR, hero: process.env.NOSEDIVE_HERO, demo: process.env.NOSEDIVE_DEMO };
	process.env.NOSEDIVE_USER_DIR = user;
	process.env.NOSEDIVE_HERO = tempDir("brij-store-other-", t); // brij's own: the mount's stores must still resolve in `hero`
	delete process.env.NOSEDIVE_DEMO;
	try {
		const coreUrl = pathToFileURL(join(coreDir, "dist", "core.js")).href;
		const found = await discoverMounts(hero, { run: async () => JSON.stringify({ ok: true, version: 1, path: "/app", module: "lib/mount.ts", title: "App" }), core: { resolve: () => coreUrl } });
		assert.deepEqual(found.rows.map((r) => r.refused), [null]);
		assert.equal(found.rows[0]!.demo, true);
		const mounted = found.mounts[0]!;
		const demo = appOf(mounted, { id: ROOT, name: "scratch" });
		assert.equal(demo.demo, true);
		assert.equal(demo.banner?.text, DEMO_TEXT);
		const store = ctxFor(mounted, { main: hero }).store("data");
		assert.equal(store.mode, "demo");
		assert.ok(store.dir.startsWith(join(user, "demo")), "the demo store is a throwaway repo under the user's nosedive dir");
		writeFileSync(join(store.dir, "a.md"), "demo\n");
		assert.equal((await store.save("demo save")).kind, "pushed", "a demo save goes to its local bare remote");
		assert.ok(setupPage(mounted, "n").includes(`Demo data stays at <code>${store.dir}</code>`));

		git("init", "-q", "--bare", "-b", "main", remote);
		writeFileSync(join(hero, ".nosedive", "repos", "data.md"), `---\nkind: repo\nid: data-repo\nname: data\nmeta:\n  visibility: private\n  remotes:\n    origin: ${JSON.stringify(remote)}\n---\n`);
		const core = (await import(coreUrl)) as unknown as Cape;
		const bind = ((await import(pathToFileURL(join(coreDir, "src", `${BIND}.ts`)).href)) as Record<string, (key: string, repo: string, o: object, ctx: object) => Promise<void>>)[BIND]!;
		const cape: Cape = { id: "app-cape", owner: "", name: "app-cape", shortName: "app", commit, version: "1.0.0", minimumCore: "0.0.0", stores: [declaration], docs: {}, index: {}, kinds: {} };
		// As brij's bind runs it: stores:bind with NOSEDIVE_HERO the mount's hero.
		await asHero(hero, () => bind("app/data", "data", { create: false, public: false, rebind: false }, { cwd: hero, out: () => {}, err: () => {}, stdin: async () => "yes", capes: [core, cape] }));
		assert.match(readFileSync(join(hero, ".nosedive", "config.yaml"), "utf8"), /app\/data: data/);

		resolveMountStores(mounted, hero);
		const live = appOf(mounted, { id: ROOT, name: "scratch" });
		assert.equal(live.demo, false);
		assert.equal(live.banner, null, "a live store with nothing held has no banner");
		const bound = ctxFor(mounted, { main: hero }).store("data");
		assert.equal(bound.mode, "live");
		assert.equal(bound.repo, "data");
		assert.ok(!existsSync(join(bound.dir, "a.md")), "demo data is not copied: the real store starts clean");
		writeFileSync(join(bound.dir, "b.md"), "live\n");
		assert.equal((await bound.save("live save")).kind, "pushed");
		assert.equal(git("--git-dir", remote, "ls-tree", "-r", "--name-only", "main").stdout.trim(), "app/data/b.md", "the save reached the bound repo's main");

		process.env.NOSEDIVE_DEMO = "1";
		resolveMountStores(mounted, hero);
		const forced = appOf(mounted, { id: ROOT, name: "scratch" });
		assert.equal(forced.forcedDemo, true);
		assert.equal(forced.banner?.text, FORCED_TEXT);

		delete process.env.NOSEDIVE_DEMO;
		writeFileSync(join(hero, ".nosedive", "config.yaml"), `id: ${ROOT}\nroots:\n  - kb/${ROOT}.md\nstores:\n  app/data: missing\n`);
		assert.throws(() => resolveMountStores(mounted, hero), /broken store binding: no repo doc missing/, "a broken binding is a hard error, never demo");
		const broken = await discoverMounts(hero, { run: async () => JSON.stringify({ ok: true, version: 1, path: "/app", module: "lib/mount.ts", title: "App" }), core: { resolve: () => coreUrl } });
		assert.equal(broken.mounts.length, 0);
		assert.match(broken.rows[0]!.refused ?? "", /its stores: broken store binding: no repo doc missing/);
	} finally {
		for (const [k, v] of [["NOSEDIVE_USER_DIR", was.user], ["NOSEDIVE_HERO", was.hero], ["NOSEDIVE_DEMO", was.demo]] as const) {
			if (v === undefined) delete process.env[k];
			else process.env[k] = v;
		}
	}
});
