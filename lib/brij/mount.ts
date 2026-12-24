import { randomBytes, timingSafeEqual } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { type CoreFind, provideCore } from "./core.ts";
import { brijDir } from "./hero.ts";
import { type StoreBanner, storeBanner } from "./store-ui.ts";
import type { Cape, CapeStore, CapeStoreDeclaration, SaveOutcome } from "nosedive-core";

// A cape's page under brij: `<cape>:brij-mount` (contract version 1, written down in kb/, the one place a cape author
// reads it). brij finds the hero's worn capes that provide the action, asks each for its one JSON line, refuses a version
// it doesn't know or a path it can't give, loads the cape's module from the installed revision (never a working tree),
// and serves the module's path in its own process behind its own token. This file is brij's side of it: discovery, the
// narrowed request, the one guard every mount goes through, the header centre a module reports, the optional
// start/stop lifecycle a module may export, and the mounts a module's start adds (`ctx.mounts.add`).

/** The contract versions brij knows. */
export const MOUNT_VERSIONS = [1];
/** What a mount's JSON line says. */
export type Declared = { version: number; path: string; module: string; title: string };
/** What a module's `header(ctx)` gives brij: one chip for the header's centre (v1), `tone: "muted"` for a grey one. */
export type Centre = { text: string; href: string; tooltip: string; tone?: "muted" };
/** The part of a katy thread a mounted cape may use to offer a contextual action. */
export type ActionThread = { id: string; title: string; effort: string | null; feat: string | null };
/** One contextual action shown beside an open thread's Help button. */
export type ThreadAction = { label: string; href: string; tooltip: string };
/** Extra facts a mount can show below brij's pane while one of its pages is loaded. */
export type MountContext = {
	title: string;
	fields: { label: string; value: string; href?: string }[];
	links: { label: string; href: string }[];
};
/** The request a module sees: no cookie, no Authorization, no brij token. */
export type NarrowReq = { method: string; path: string; query: Record<string, string>; body: unknown; headers: Record<string, string> };
/** What brij hands a module besides the request. */
export type MountCtx = {
	/** The hero's main checkout. */
	main: string;
	/** The hero's trunk branch, when brij can say. */
	trunk?: string;
	/** Where the mount is served: `/dash/`. */
	base: string;
	/** This response's CSP nonce. */
	nonce: string;
	/** The pilot's time zone (their pilot doc's, else the machine's). */
	timeZone?: string;
	/** The page key brij requires, in `x-page-key`, on every write. */
	pageKey: string;
	/**
	 * How the module runs nosedive (the nosedive brij runs in, or `BRIJ_NOSEDIVE`), for the commands it writes through: in
	 * `cwd` with `env` added (the mount's main as its `NOSEDIVE_HERO`). While brij's katy:rpc runs, `env` carries its token
	 * (`KATY_TOKEN`), so a write to katy run this way counts as brij's (katy takes it while a katy session holds the claim).
	 * Read it fresh per call: it changes when the rpc restarts and is gone while none runs. Never show or log it.
	 */
	nosedive?: NosediveRun;
	/** Called after a write the module made, so brij reads the header again. */
	onSaved?: () => void;
	/** Resolves one store declared by this cape through the running nosedive-core. */
	store: (name: string) => CapeStore;
};
/** What brij hands a module's optional `start(ctx)`, once, after brij listens. */
export type MountStartContext = {
	/** The hero's main worktree (where `.nosedive/local` lives). */
	main: string;
	/** brij's own 127.0.0.1 port. */
	port: number;
	/** brij's access token: the module already runs in brij's process, with brij's trust. */
	token: string;
	/** Writes a line to brij's log (its err), prefixed with the mount's path. */
	log: (msg: string) => void;
	/** Asks brij to read `header()` again and push its state to open pages. */
	refresh: () => void;
	/** Adds a mount of the module's own making; see `MountSpec`. */
	mounts: MountAdder;
};
/** How a mount runs nosedive: the command and its leading args, run in `cwd` with `env` added. */
export type NosediveRun = { command: string; args: string[]; cwd?: string; env?: Record<string, string> };
/** The hero a mount serves for, as `/api/apps` names it. */
export type HeroRef = { id: string; name: string };
/**
 * A mount a module's `start(ctx)` adds with `ctx.mounts.add(spec)`, served exactly like a discovered one. `path` is one or
 * more segments (lowercase letters, digits, `.`, `_`, `-`), a trailing slash dropped; `main` is its `MountCtx.main`, its
 * `start` ctx's `main`, and the cwd and `NOSEDIVE_HERO` of its nosedive runs.
 */
export type MountSpec = { path: string; title: string; cape: string; hero?: HeroRef; main: string; module: AddedModule };
/** An added mount's module: a mount module whose `header` is optional too. */
export type AddedModule = Omit<MountModule, "header"> & { header?: MountModule["header"] };
/** `ctx.mounts`: `add(spec)` mounts it now (throwing when it can't) and gives back `remove()`, which unmounts it. */
export type MountAdder = { add: (spec: MountSpec) => () => void };
/** What a module's `start(ctx)` may give back: a `stop()` brij calls when it stops. */
export type MountStarted = { stop: () => void | Promise<void> };
export type MountModule = {
	handle: (req: NarrowReq, res: ServerResponse, ctx: MountCtx) => Promise<void> | void;
	/** Optional lifecycle hook (additive to contract v1): called once after brij listens; its `stop()` when brij stops. */
	start?: (ctx: MountStartContext) => Promise<MountStarted | void | undefined> | MountStarted | void | undefined;
	/** Required of a discovered mount; optional for an added one (the header centre skips a mount without it). */
	header?: (ctx: Partial<MountCtx>) => Promise<{ centre?: Centre } | null | undefined> | { centre?: Centre } | null | undefined;
	threadActions?: (thread: ActionThread, ctx: Partial<MountCtx>) => Promise<ThreadAction[] | null | undefined> | ThreadAction[] | null | undefined;
	context?: (href: string, ctx: Partial<MountCtx>) => Promise<MountContext | null | undefined> | MountContext | null | undefined;
};
/**
 * A cape's page brij serves. An added mount (`ctx.mounts.add`) has its own `main`, the `hero` it names (null: brij's own)
 * and the mount whose start added it (`owner`), and `added` set.
 */
export type StoreState =
	| { kind: "held"; unpushed: number; next: string }
	| { kind: "offline"; unpushed: number; reason: string; next: string }
	| { kind: "conflict"; dock: string; files: string[]; next: string };
export type MountStore = CapeStore & { name: string; kind: string; purpose: string; state: StoreState | null; raw: CapeStore };
type StoreCore = {
	store: (cape: Cape, name: string, options?: { ctx?: { cwd: string; out: (line: string) => void }; quiet?: boolean }) => CapeStore;
	pushStore?: (cape: Cape, name: string, ctx?: { cwd: string; out: (line: string) => void }) => Promise<SaveOutcome>;
	conflictMarker?: (dock: string, key: string) => string;
};
export type Mount = { cape: string; path: string; title: string; version: number; commit: string; dir: string; pageKey: string; mod: MountModule; main?: string; hero?: HeroRef | null; added?: boolean; owner?: Mount | null; manifest?: Cape; stores?: MountStore[]; storeCore?: StoreCore };
/** What `/brij` says of each cape that provides the action: served, or why not. */
export type MountRow = { cape: string; path: string | null; title: string | null; version: number | null; commit: string | null; refused: string | null; demo?: boolean; forcedDemo?: boolean; /** An added mount's hero (another than brij's own). */ hero?: HeroRef | null };
export type Found = { mounts: Mount[]; rows: MountRow[] };

/** The paths brij owns, and its own routes: no cape may mount over them. */
export const OWNED = ["/", "/katy", "/brij", "/hero", "/stores", "/read", "/api", "/vendor", "/bridge", "/home", "/favicon.ico"];
const PATH = /^\/[a-z][a-z0-9-]{0,31}$/;
const SHORT_HEADERS = ["content-type", "accept", "x-page-key"];
/** A request body larger than this is refused (413). */
export const BODY_LIMIT = 4_000_000;
/** The header a page sends its key in on a write. */
export const PAGE_KEY_HEADER = "x-page-key";

export const newPageKey = () => randomBytes(24).toString("base64url");
const eq = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

// ---- discovery ----

/** One worn cape's newest build that provides the action, from `.nosedive/capes/manifest.json`. */
export type Build = { cape: string; commit: string; dir: string; id?: string; owner?: string; name?: string; version?: string; minimumCore?: string; stores?: CapeStoreDeclaration[] };

type ManifestBuild = { id?: string; owner?: string; name?: string; shortName?: string; source?: string; repo?: string; commit?: string; version?: string; minimumCore?: string; stores?: CapeStoreDeclaration[]; builtAt?: string; actions?: Record<string, unknown> };

function newestBuilds(main: string): Map<string, { build: Build; actions?: Record<string, unknown> }> {
	let builds: ManifestBuild[] = [];
	try {
		builds = JSON.parse(readFileSync(join(main, ".nosedive", "capes", "manifest.json"), "utf8"));
	} catch {
		return new Map();
	}
	if (!Array.isArray(builds)) return new Map();
	const newest = new Map<string, { build: Build; actions?: Record<string, unknown> }>();
	const seen = new Set<string>();
	for (const b of [...builds].sort((x, y) => String(y.builtAt).localeCompare(String(x.builtAt)))) {
		if (typeof b.shortName !== "string" || !/^[a-z][a-z0-9-]*$/.test(b.shortName) || seen.has(b.shortName)) continue;
		// The newest build of a cape is the one the hero wears: an older one never stands in for it.
		seen.add(b.shortName);
		const dir = b.source ?? (b.repo ? join(main, ".nosedive", "capes", "src", b.repo) : null);
		if (!dir || typeof b.commit !== "string") continue;
		newest.set(b.shortName, { build: { cape: b.shortName, commit: b.commit, dir, ...(b.id ? { id: b.id } : {}), ...(b.owner ? { owner: b.owner } : {}), ...(b.name ? { name: b.name } : {}), ...(b.version ? { version: b.version } : {}), ...(b.minimumCore ? { minimumCore: b.minimumCore } : {}), ...(Array.isArray(b.stores) ? { stores: b.stores } : {}) }, actions: b.actions });
	}
	return newest;
}

/**
 * The hero's worn capes that provide `brij-mount`, from the build manifest (the newest build of each, by `builtAt`): the
 * cape's name, the commit the hero wears, and the checkout that commit lives in (a local cape's `source`, else its clone
 * under `.nosedive/capes/src/<repo>`).
 */
export function mountBuilds(main: string): Build[] {
	return [...newestBuilds(main).values()].filter(({ actions }) => actions && "brij-mount" in actions).map(({ build }) => build).sort((a, b) => a.cape.localeCompare(b.cape));
}

/** How brij runs nosedive for a cape's action: `BRIJ_NOSEDIVE` (a JSON list), else the nosedive brij runs in, else `nosedive`. */
export function nosediveCommand(env: NodeJS.ProcessEnv = process.env, argv: string[] = process.argv): { command: string; args: string[] } {
	if (env.BRIJ_NOSEDIVE) {
		const list = JSON.parse(env.BRIJ_NOSEDIVE) as unknown;
		if (Array.isArray(list) && list.length && list.every((a) => typeof a === "string")) return { command: list[0] as string, args: list.slice(1) as string[] };
	}
	const here = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
	const entry = argv[1];
	if (entry && !resolve(entry).startsWith(here + sep)) return { command: process.execPath, args: [...process.execArgv, entry] };
	return { command: "nosedive", args: [] };
}

/**
 * The nosedive a mount runs (`MountCtx.nosedive`): `nosediveCommand()`, with brij's katy:rpc token as `KATY_TOKEN` in its
 * env while that rpc runs (`token`, read at call time), so the mount's writes to katy count as brij's.
 */
export function mountNosedive(token: string | null, env: NodeJS.ProcessEnv = process.env, argv: string[] = process.argv): NosediveRun {
	return { ...nosediveCommand(env, argv), ...(token ? { env: { KATY_TOKEN: token } } : {}) };
}

/** Runs `<cape>:brij-mount` in the hero and answers what it printed. */
export function runMountAction(main: string, cape: string, timeoutMs = 30_000): Promise<string> {
	const launch = nosediveCommand();
	return new Promise((done, fail) => {
		const p = spawn(launch.command, [...launch.args, `${cape}:brij-mount`], { cwd: main, env: { ...process.env, NOSEDIVE_HERO: main }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
		let out = "";
		let err = "";
		const t = setTimeout(() => {
			p.kill();
			fail(new Error(`${cape}:brij-mount didn't answer in ${Math.round(timeoutMs / 1000)} s`));
		}, timeoutMs);
		p.stdout.on("data", (d) => (out += d));
		p.stderr.on("data", (d) => (err += d));
		p.on("error", (e) => {
			clearTimeout(t);
			fail(e);
		});
		p.on("close", (code) => {
			clearTimeout(t);
			if (code === 0) done(out);
			else fail(new Error(`${cape}:brij-mount failed (exit ${code})${err.trim() ? `: ${err.trim().split("\n").pop()}` : ""}`));
		});
	});
}

/** A mount's JSON line, checked: its version one brij knows, its path one brij may serve, its module a file in the cape. */
export function parseDeclared(text: string): { ok: true; declared: Declared } | { ok: false; why: string } {
	let v: Record<string, unknown> | null = null;
	for (const line of text.split("\n").reverse()) {
		try {
			const j = JSON.parse(line);
			if (j && typeof j === "object") {
				v = j as Record<string, unknown>;
				break;
			}
		} catch {}
	}
	if (!v) return { ok: false, why: "it printed no JSON line" };
	if (v.ok === false) return { ok: false, why: `it failed: ${String(v.error ?? "no reason given").slice(0, 200)}` };
	if (typeof v.version !== "number" || !MOUNT_VERSIONS.includes(v.version)) return { ok: false, why: `its contract is version ${JSON.stringify(v.version ?? null)}, which this brij doesn't know (it knows ${MOUNT_VERSIONS.join(", ")}): update brij or the cape` };
	if (typeof v.path !== "string" || !PATH.test(v.path)) return { ok: false, why: `its path ${JSON.stringify(String(v.path).slice(0, 60))} isn't one segment of lowercase letters, digits and dashes` };
	if (OWNED.includes(v.path)) return { ok: false, why: `its path ${v.path} is brij's own` };
	if (typeof v.module !== "string" || !v.module || isAbsolute(v.module) || v.module.split(/[\\/]/).includes("..") || !/\.(m?[jt]s)$/.test(v.module)) return { ok: false, why: `its module ${JSON.stringify(String(v.module).slice(0, 80))} isn't a relative .ts or .js file inside the cape` };
	const title = typeof v.title === "string" && v.title.trim() ? v.title.trim().slice(0, 60) : v.path.slice(1);
	return { ok: true, declared: { version: v.version, path: v.path, module: v.module, title } };
}

/**
 * How tar extracts <archive> into <dir>: run in <dir>, the archive named relative to it. No drive letter reaches tar's
 * arguments, since GNU tar (Git Bash's, first on a Windows PATH) reads `C:...` in `-f` as `host:path`, a remote archive.
 */
export function untar(dir: string, archive: string): { args: string[]; cwd: string } {
	return { args: ["-xf", relative(dir, archive)], cwd: dir };
}

/**
 * The cape's files at the commit the hero wears, extracted to brij's own folder once (`.nosedive/local/brij/mounts/<cape>/
 * <commit>/`, from `git archive`: a branch or edit in the cape's checkout can't change what runs), with the checkout's
 * installed npm packages linked in. Throws when the commit isn't there.
 */
export function installRevision(main: string, b: Build): string {
	if (!/^[0-9a-f]{40}$/.test(b.commit)) throw new Error(`the build names no full commit (${JSON.stringify(b.commit.slice(0, 12))})`);
	const target = join(brijDir(main), "mounts", b.cape, b.commit);
	if (existsSync(join(target, ".brij-installed"))) return target;
	mkdirSync(dirname(target), { recursive: true });
	const tmp = mkdtempSync(join(dirname(target), `.${b.commit.slice(0, 8)}-`));
	try {
		const tar = join(tmp, "..", `.${b.commit.slice(0, 8)}-${process.pid}.tar`);
		const a = spawnSync("git", ["-C", b.dir, "archive", "--format=tar", "-o", tar, b.commit], { encoding: "utf8", windowsHide: true });
		if (a.status !== 0) throw new Error(`commit ${b.commit.slice(0, 8)} isn't in ${b.dir}: ${a.stderr.trim().split("\n").pop() ?? ""}`);
		const t = untar(tmp, tar);
		const x = spawnSync("tar", t.args, { cwd: t.cwd, encoding: "utf8", windowsHide: true });
		rmSync(tar, { force: true });
		if (x.status !== 0) throw new Error(`couldn't extract it: ${x.stderr.trim().split("\n").pop() ?? ""}`);
		if (existsSync(join(b.dir, "node_modules")) && !existsSync(join(tmp, "node_modules"))) symlinkSync(join(b.dir, "node_modules"), join(tmp, "node_modules"), "junction");
		writeFileSync(join(tmp, ".brij-installed"), `${b.commit}\n`);
		rmSync(target, { recursive: true, force: true });
		renameSync(tmp, target);
	} catch (e) {
		rmSync(tmp, { recursive: true, force: true });
		throw e;
	}
	return target;
}

export type DiscoverOpts = {
	/** The text a cape's `brij-mount` action prints (default: runs `<cape>:brij-mount`). */
	run?: (cape: string, main: string) => Promise<string>;
	err?: (line: string) => void;
	/** Where the core mount modules import is found (default: this process's; see `provideCore`), or false for none. */
	core?: CoreFind | false;
};

/**
 * Finds, checks, installs and loads the hero's mounts. A cape that fails is a refused row, never a thrown error. Before any
 * module is imported, `nosedive-core` is made to resolve to the core brij runs in (`provideCore`).
 */
export async function discoverMounts(main: string, opts: DiscoverOpts = {}): Promise<Found> {
	const run = opts.run ?? ((cape, dir) => runMountAction(dir, cape));
	const found: Found = { mounts: [], rows: [] };
	const builds = mountBuilds(main);
	let storeCore: StoreCore | undefined;
	if (builds.length && opts.core !== false) {
		const core = await provideCore(opts.core ?? { command: nosediveCommand() });
		if (core.error) opts.err?.(`brij: ${core.error}`);
		if (core.url) {
			const loaded = (await import(core.url)) as Partial<StoreCore>;
			if (typeof loaded.store === "function") storeCore = loaded as StoreCore;
		}
	}
	const refuse = (b: Build, why: string, d?: Declared) => {
		opts.err?.(`brij: not mounting ${b.cape}: ${why}`);
		found.rows.push({ cape: b.cape, path: d?.path ?? null, title: d?.title ?? null, version: d?.version ?? null, commit: b.commit, refused: why });
	};
	for (const b of builds) {
		let declared: Declared;
		try {
			const r = parseDeclared(await run(b.cape, main));
			if (!r.ok) {
				refuse(b, r.why);
				continue;
			}
			declared = r.declared;
		} catch (e) {
			refuse(b, (e as Error).message);
			continue;
		}
		// One path per cape; the first cape by name keeps a path two want.
		const taken = found.mounts.find((m) => m.path === declared.path);
		if (taken) {
			refuse(b, `its path ${declared.path} is ${taken.cape}'s`, declared);
			continue;
		}
		try {
			const dir = installRevision(main, b);
			const file = realpathSync(join(dir, declared.module));
			const inside = relative(realpathSync(dir), file);
			if (inside.startsWith("..") || isAbsolute(inside)) throw new Error(`its module ${declared.module} resolves outside the cape's installed revision`);
			const mod = (await import(pathToFileURL(file).href)) as Partial<MountModule>;
			if (typeof mod.handle !== "function" || typeof mod.header !== "function") throw new Error("its module doesn't export handle(req, res, ctx) and header(ctx)");
			const manifest = buildCape(b);
			let stores: MountStore[];
			if (manifest.stores?.length && !storeCore) {
				refuse(b, `it declares stores, but the core brij runs has no store(); it needs nosedive-core ${manifest.minimumCore ?? "with stores"}`, declared);
				continue;
			}
			try {
				// A broken binding refuses the mount with core's error: it never falls back to demo.
				stores = manifest.stores?.map((d) => mountStoreFromCore(storeCore!, manifest, d, main)) ?? [];
			} catch (e) {
				refuse(b, `its stores: ${(e as Error).message}`, declared);
				continue;
			}
			found.mounts.push({ cape: b.cape, path: declared.path, title: declared.title, version: declared.version, commit: b.commit, dir, pageKey: newPageKey(), mod: mod as MountModule, manifest, stores, ...(storeCore ? { storeCore } : {}) });
			found.rows.push({ cape: b.cape, path: declared.path, title: declared.title, version: declared.version, commit: b.commit, refused: null, ...(stores.some((s) => s.mode === "demo") ? { demo: true } : {}), ...(stores.some((s) => s.forced) ? { forcedDemo: true } : {}) });
		} catch (e) {
			refuse(b, `couldn't load its module: ${(e as Error).message}`, declared);
		}
	}
	return found;
}

function buildCape(b: Build): Cape {
	return { id: b.id ?? b.cape, owner: b.owner ?? "", name: b.name ?? b.cape, shortName: b.cape, commit: b.commit, version: b.version ?? "0.0.0", ...(b.minimumCore ? { minimumCore: b.minimumCore } : {}), ...(b.stores ? { stores: b.stores } : {}), docs: {}, index: {}, kinds: {} };
}

function nextFor(cape: string, name: string): string {
	return `Run nosedive stores:push ${cape}/${name} when the repo is reachable.`;
}

const conflictNext = (cape: string, name: string) => `Resolve the conflict in the dock (or pull the other change in), then run nosedive stores:push ${cape}/${name}.`;
/** A held push whose reason is the remote being out of reach, not a refusal. */
const OFFLINE = /could not resolve|unable to access|could not read from remote|connection|network|timed out|offline|no route to host/i;

/** The save state brij shows: from a save outcome, else what the store's dock holds (held saves, a stopped conflict). */
export function stateOf(cape: string, name: string, store: Pick<CapeStore, "unpushed">, outcome?: SaveOutcome, stopped?: { dock: string; files: string[] } | null): StoreState | null {
	if (!outcome) {
		if (stopped) return { kind: "conflict", dock: stopped.dock, files: stopped.files, next: conflictNext(cape, name) };
		return store.unpushed ? { kind: "held", unpushed: store.unpushed, next: nextFor(cape, name) } : null;
	}
	if (outcome.kind === "conflict") return { kind: "conflict", dock: outcome.line.replace(/^conflict, save stopped:\s*/, ""), files: outcome.files, next: conflictNext(cape, name) };
	if (outcome.kind === "held") {
		return OFFLINE.test(outcome.reason) ? { kind: "offline", unpushed: outcome.unpushed, reason: outcome.reason, next: `Offline: reconnect, then run nosedive stores:push ${cape}/${name} (or press Push).` } : { kind: "held", unpushed: outcome.unpushed, next: nextFor(cape, name) };
	}
	return null;
}

/**
 * Runs a core store call as `main`'s hero. Core resolves the hero from `NOSEDIVE_HERO` before the cwd it is given, so an
 * added mount for another hero would otherwise resolve brij's own; core reads it synchronously, before its first await.
 */
export function asHero<T>(main: string, fn: () => T): T {
	const was = process.env.NOSEDIVE_HERO;
	process.env.NOSEDIVE_HERO = main;
	try {
		return fn();
	} finally {
		if (was === undefined) delete process.env.NOSEDIVE_HERO;
		else process.env.NOSEDIVE_HERO = was;
	}
}

/** A conflict core stopped and left marked on the store's dock, if any. */
function stoppedConflict(core: StoreCore, key: string, raw: CapeStore): { dock: string; files: string[] } | null {
	if (!core.conflictMarker) return null;
	const dock = raw.folder === "." ? raw.dir : resolve(raw.dir, ...raw.folder.split("/").map(() => ".."));
	try {
		const files = (JSON.parse(readFileSync(core.conflictMarker(dock, key), "utf8")) as { files?: unknown }).files;
		return { dock, files: Array.isArray(files) ? files.map(String) : [] };
	} catch {
		return null;
	}
}

function mountStoreFromCore(core: StoreCore, cape: Cape, declaration: CapeStoreDeclaration, main: string): MountStore {
	const name = cape.shortName ?? cape.name;
	const raw = asHero(main, () => core.store(cape, declaration.name, { ctx: { cwd: main, out: () => {} }, quiet: true }));
	return { ...raw, name: declaration.name, kind: declaration.kind, purpose: declaration.purpose, state: stateOf(name, declaration.name, raw, undefined, stoppedConflict(core, `${name}/${declaration.name}`, raw)), raw };
}

/** Re-resolves a mount's declarations (used after binding and by added mounts). Broken bindings throw; they never become demo. */
export function resolveMountStores(mount: Mount, main: string): MountStore[] {
	if (!mount.manifest?.stores?.length) return (mount.stores = []);
	if (!mount.storeCore) throw new Error(`${mount.cape} needs a store-capable nosedive-core`);
	return (mount.stores = mount.manifest.stores.map((d) => mountStoreFromCore(mount.storeCore!, mount.manifest!, d, main)));
}

/** Keeps a save outcome on the store as the state brij shows, and tells brij. */
function record(mount: Mount, store: MountStore, outcome: SaveOutcome, changed?: () => void): SaveOutcome {
	store.unpushed = outcome.kind === "held" ? outcome.unpushed : outcome.kind === "conflict" ? Math.max(1, store.unpushed) : 0;
	store.state = stateOf(mount.manifest?.shortName ?? mount.cape, store.name, store, outcome);
	changed?.();
	return outcome;
}

/** Pushes one store's held saves through core (no new save) in the mount's hero `main`, and records the state brij shows. */
export async function pushMountStore(mount: Mount, name: string, main: string, changed?: () => void): Promise<SaveOutcome> {
	const store = mount.stores?.find((s) => s.name === name);
	if (!store || !mount.manifest || !mount.storeCore?.pushStore) throw new Error(`${mount.cape}/${name} cannot be pushed by this core`);
	const outcome = await asHero(main, () => mount.storeCore!.pushStore!(mount.manifest!, name, { cwd: main, out: () => {} }));
	return record(mount, store, outcome, changed);
}

// ---- serving ----

/**
 * The ctx brij hands one mount: its own `main` (an added mount's), and nosedive run in that main as its hero. brij's katy
 * token (`KATY_TOKEN`) is its own hero's: a mount serving another hero doesn't get it.
 */
export function ctxFor<C extends { main: string; nosedive?: NosediveRun; onSaved?: () => void }>(mount: Mount, ctx: C): C & Pick<MountCtx, "store"> {
	const main = mount.main ?? ctx.main;
	const store = (name: string): CapeStore => {
		const found = mount.stores?.find((s) => s.name === name);
		if (!found) {
			if (!mount.manifest || !mount.storeCore) throw new Error(`${mount.cape} manifest declares ${mount.manifest?.stores?.map((s) => s.name).join(", ") || "no stores"}, not ${name}`);
			return asHero(main, () => mount.storeCore!.store(mount.manifest!, name, { ctx: { cwd: main, out: () => {} }, quiet: true }));
		}
		return { ...found, save: async (message: string) => record(mount, found, await found.raw.save(message), ctx.onSaved) };
	};
	if (!ctx.nosedive) return { ...ctx, main, store };
	const { KATY_TOKEN, ...env } = ctx.nosedive.env ?? {};
	const keep = KATY_TOKEN && main === ctx.main ? { KATY_TOKEN } : {};
	return { ...ctx, main, store, nosedive: { ...ctx.nosedive, cwd: main, env: { ...env, ...keep, NOSEDIVE_HERO: main } } };
}

/** The mount a URL path falls under (`/dash` or `/dash/...`), and the path under it (`/` for the mount itself). */
export function under(mounts: Mount[], pathname: string): { mount: Mount; rest: string } | null {
	for (const m of mounts) {
		if (pathname === m.path) return { mount: m, rest: "/" };
		if (pathname.startsWith(`${m.path}/`)) return { mount: m, rest: pathname.slice(m.path.length) };
	}
	return null;
}

/** Whether a method writes: anything but GET and HEAD. */
export const isWrite = (method: string | undefined) => !["GET", "HEAD"].includes(String(method ?? "GET").toUpperCase());

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** The page's own fetch in a browser: same-origin, an Origin naming this host. */
function fromPage(req: IncomingMessage): boolean {
	const host = first(req.headers.host) ?? "";
	return first(req.headers.origin) === `http://${host}` && first(req.headers["sec-fetch-site"]) === "same-origin" && ["cors", "same-origin"].includes(String(first(req.headers["sec-fetch-mode"]) ?? ""));
}

/**
 * The one guard every mount goes through, after brij's own token and origin checks: a write needs the page key (the page's
 * own fetch, sending the key its HTML holds), and katy's Stop refuses it. Null: let it through; else the refusal.
 */
export function guard(req: IncomingMessage, mount: Mount, presence: string | null): { status: number; error: string } | null {
	if (!isWrite(req.method)) return null;
	const given = String(first(req.headers[PAGE_KEY_HEADER]) ?? "").slice(0, 200);
	if (!fromPage(req) || !given || !eq(given, mount.pageKey)) return { status: 403, error: "a write needs the page key: only the page itself may write" };
	if (presence === "stop") return { status: 423, error: "katy's presence is Rest: nothing is written until you choose Ship or Tidy" };
	return null;
}

/** The CSP and frame headers for a mounted page: scripts only with this response's nonce, framable by brij's own origin only. */
export function securityHeaders(nonce: string): Record<string, string> {
	return {
		"content-security-policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; frame-src 'none'; object-src 'none'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'`,
		"x-frame-options": "SAMEORIGIN",
		"x-content-type-options": "nosniff",
		"referrer-policy": "no-referrer",
	};
}

/** Reads a request's body, up to the limit; throws a 413 error past it. */
export function readBody(req: IncomingMessage, limit = BODY_LIMIT): Promise<Buffer> {
	return new Promise((done, fail) => {
		const chunks: Buffer[] = [];
		let n = 0;
		req.on("data", (c: Buffer) => {
			n += c.length;
			if (n > limit) {
				fail(Object.assign(new Error("the request is too large"), { status: 413 }));
				req.destroy();
				return;
			}
			chunks.push(c);
		});
		req.on("end", () => done(Buffer.concat(chunks)));
		req.on("error", fail);
	});
}

/** The request a module sees: method, path under the mount, query, the parsed body, and the short header allowlist. */
export function narrow(req: IncomingMessage, url: URL, rest: string, raw: Buffer): NarrowReq {
	const headers: Record<string, string> = {};
	for (const name of SHORT_HEADERS) {
		const v = first(req.headers[name]);
		if (typeof v === "string") headers[name] = v;
	}
	const query: Record<string, string> = {};
	for (const [k, v] of url.searchParams) query[k] = v;
	// The token never reaches a module, even in a query a link carried.
	delete query.t;
	let body: unknown = null;
	if (raw.length && /json/i.test(headers["content-type"] ?? "")) {
		try {
			body = JSON.parse(raw.toString("utf8"));
		} catch {
			body = null;
		}
	}
	return { method: String(req.method ?? "GET").toUpperCase(), path: rest, query, body, headers };
}

/**
 * Serves one request under a mount: brij's headers are set, and the module's response keeps only its status, content type
 * and cache control. The module's own throw is a 500 that names the cape, never its error.
 */
export async function serveMount(req: IncomingMessage, res: ServerResponse, url: URL, hit: { mount: Mount; rest: string }, ctx: Omit<MountCtx, "nonce" | "pageKey" | "base" | "store">, err: (line: string) => void): Promise<void> {
	const { mount, rest } = hit;
	let raw: Buffer = Buffer.alloc(0);
	if (isWrite(req.method)) {
		try {
			raw = await readBody(req);
		} catch (e) {
			res.writeHead((e as { status?: number }).status ?? 400, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
			res.end(JSON.stringify({ error: (e as Error).message }));
			return;
		}
	}
	const nonce = randomBytes(16).toString("base64");
	const fixed = { ...securityHeaders(nonce), "cache-control": "no-store" };
	const write = res.writeHead.bind(res) as (status: number, headers?: Record<string, string>) => ServerResponse;
	// The module writes a status, content type and cache control; the rest is brij's.
	(res as { writeHead: unknown }).writeHead = (status: number, a?: unknown, b?: unknown) => {
		const given = (typeof a === "object" && a ? a : typeof b === "object" && b ? b : {}) as Record<string, unknown>;
		const kept: Record<string, string> = {};
		for (const [k, v] of Object.entries(given)) if (["content-type", "cache-control"].includes(k.toLowerCase())) kept[k.toLowerCase()] = String(v);
		return write(status, { ...fixed, ...kept, ...securityHeaders(nonce) });
	};
	const setHeader = res.setHeader.bind(res);
	(res as { setHeader: unknown }).setHeader = (k: string, v: number | string | readonly string[]) => (["content-type", "cache-control"].includes(k.toLowerCase()) ? setHeader(k, v) : res);
	try {
		await mount.mod.handle(narrow(req, url, rest, raw), res, { ...ctxFor(mount, ctx), base: `${mount.path}/`, nonce, pageKey: mount.pageKey });
	} catch (e) {
		err(`brij: ${mount.cape}'s page failed on ${req.method} ${url.pathname}: ${(e as Error).message}`);
		if (!res.headersSent) {
			res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
			res.end(`brij: the ${mount.cape} page failed\n`);
		} else res.end();
	}
}

// ---- the header ----

/** What brij's page shows in the header's centre. `label` is the accessible name. */
export type HeaderCentre = Centre & { label: string; mount: string; cape: string };

const clip = (v: unknown, n: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, n) : "");

/**
 * The header centre a mount reports now (`header(ctx)`), checked: its link stays under the mount's path, its tone is
 * muted or none, and its text is short. A module that throws or reports nothing is a muted chip saying so: the chip never
 * goes missing for a mounted cape.
 */
export async function readHeader(mount: Mount, ctx: Omit<MountCtx, "nonce" | "base" | "pageKey" | "store">, err: (line: string) => void): Promise<HeaderCentre> {
	const base = `${mount.path}/`;
	let centre: Partial<Centre> | undefined;
	try {
		centre = typeof mount.mod.header === "function" ? (await mount.mod.header({ ...ctxFor(mount, ctx), base, pageKey: mount.pageKey }))?.centre : undefined;
	} catch (e) {
		err(`brij: ${mount.cape}'s header failed: ${(e as Error).message}`);
	}
	const text = clip(centre?.text, 120).trim();
	if (!text) return { text: `No ${mount.title.toLowerCase()}`, href: base, tooltip: `${mount.title} didn't say. Opens ${mount.path}`, tone: "muted", label: `${mount.title}: no answer`, mount: mount.path, cape: mount.cape };
	const href = typeof centre?.href === "string" && (centre.href === mount.path || centre.href.startsWith(`${mount.path}/`) || centre.href.startsWith(`${mount.path}?`)) ? centre.href : base;
	const muted = centre?.tone === "muted";
	return { text, href, tooltip: clip(centre?.tooltip, 400) || text, ...(muted ? { tone: "muted" as const } : {}), label: muted ? text : `${mount.title}: ${text}`, mount: mount.path, cape: mount.cape };
}

/** A mount gets this long to answer a thread action request; a slow cape must not hold up the thread. */
export const THREAD_ACTION_TIMEOUT_MS = 500;
export const MOUNT_CONTEXT_TIMEOUT_MS = 500;

/**
 * Asks the mount which owns `href` for the pane context it wants brij to show. A missing, failed or slow answer is null.
 * Text and links are clipped; links may point anywhere because brij renders them as ordinary pilot-chosen navigation.
 */
export async function readMountContext(
	mounts: Mount[],
	href: string,
	ctx: Omit<MountCtx, "nonce" | "base" | "pageKey" | "store">,
	err: (line: string) => void,
	timeoutMs = MOUNT_CONTEXT_TIMEOUT_MS,
): Promise<MountContext | null> {
	let url: URL;
	try {
		url = new URL(href, "http://brij.local");
	} catch {
		return null;
	}
	// Only same-origin mount paths belong to this brij. A full URL for another local service is not one of its mounts.
	if (url.origin !== "http://brij.local") return null;
	const hit = under(mounts, url.pathname);
	if (!hit) return null;
	const context = hit.mount.mod.context;
	if (typeof context !== "function") return null;
	const mount = hit.mount;
	let timer: NodeJS.Timeout | undefined;
	try {
		const timed = new Promise<never>((_, no) => {
			timer = setTimeout(() => no(new Error(`didn't answer in ${timeoutMs} ms`)), timeoutMs);
			timer.unref?.();
		});
		const reported = await Promise.race([Promise.resolve(context.call(mount.mod, href, { ...ctxFor(mount, ctx), base: `${mount.path}/`, pageKey: mount.pageKey })), timed]);
		if (!reported || typeof reported !== "object") return null;
		const title = clip(reported.title, 160).trim();
		if (!title) return null;
		const safeHref = (value: unknown) => {
			if (typeof value !== "string") return "";
			const href = clip(value, 2_000).trim();
			return /^\/(?!\/)/.test(href) || /^https?:\/\//i.test(href) ? href : "";
		};
		const fields = Array.isArray(reported.fields)
			? reported.fields.flatMap((f) => {
				const label = clip(f?.label, 80).trim();
				const value = clip(f?.value, 500).trim();
				const fieldHref = safeHref(f?.href);
				return label && value ? [{ label, value, ...(fieldHref ? { href: fieldHref } : {}) }] : [];
			})
			: [];
		const links = Array.isArray(reported.links)
			? reported.links.flatMap((l) => {
				const label = clip(l?.label, 80).trim();
				const linkHref = safeHref(l?.href);
				return label && linkHref ? [{ label, href: linkHref }] : [];
			})
			: [];
		return { title, fields, links };
	} catch (e) {
		err(`brij: ${mount.cape}'s context failed for ${href}: ${(e as Error).message}`);
		return null;
	} finally {
		if (timer) clearTimeout(timer);
	}
}

/**
 * Reads every mount's contextual actions concurrently. A failed or slow mount contributes nothing. Answers are clipped,
 * and a cape may only link beneath its own mount, just as its header may.
 */
export async function readThreadActions(mounts: Mount[], thread: ActionThread, ctx: Omit<MountCtx, "nonce" | "base" | "pageKey" | "store">, err: (line: string) => void, timeoutMs = THREAD_ACTION_TIMEOUT_MS): Promise<ThreadAction[]> {
	const each = async (mount: Mount): Promise<ThreadAction[]> => {
		if (typeof mount.mod.threadActions !== "function") return [];
		const base = `${mount.path}/`;
		let timer: NodeJS.Timeout | undefined;
		try {
			const timed = new Promise<never>((_, no) => {
				timer = setTimeout(() => no(new Error(`didn't answer in ${timeoutMs} ms`)), timeoutMs);
				timer.unref?.();
			});
			const reported = await Promise.race([Promise.resolve(mount.mod.threadActions(thread, { ...ctxFor(mount, ctx), base, pageKey: mount.pageKey })), timed]);
			if (!Array.isArray(reported)) return [];
			return reported.flatMap((a) => {
				const label = clip(a?.label, 60).trim();
				const tooltip = clip(a?.tooltip, 400).trim();
				const href = typeof a?.href === "string" && (a.href === mount.path || a.href.startsWith(`${mount.path}/`) || a.href.startsWith(`${mount.path}?`)) ? a.href : "";
				return label && href ? [{ label, href, tooltip: tooltip || label }] : [];
			});
		} catch (e) {
			err(`brij: ${mount.cape}'s thread actions failed for ${thread.id}: ${(e as Error).message}`);
			return [];
		} finally {
			if (timer) clearTimeout(timer);
		}
	};
	return (await Promise.all(mounts.map(each))).flat();
}

// ---- the lifecycle ----

/** How long brij waits, when it stops, for the mounts' `stop()`s before it closes anyway. */
export const MOUNT_STOP_TIMEOUT_MS = 5_000;

/** The running mounts' lifecycle: `stop()` stops each started mount once, and is safe to call before every start settled. */
export type Started = { stop: (timeoutMs?: number) => Promise<void> };

/** What starting mounts takes from brij: its main, port, token and refresh, and the added mounts `ctx.mounts` adds to. */
export type StartBase = Omit<MountStartContext, "log" | "mounts"> & { added?: AddedMounts };

/** Waits for `work`, up to `timeoutMs`; past it, logs that brij closes anyway. */
async function within(work: Promise<unknown>, timeoutMs: number, err: (line: string) => void): Promise<void> {
	let timer: NodeJS.Timeout | undefined;
	const timed = new Promise<void>((ok) => {
		timer = setTimeout(() => {
			err(`brij: a mounted cape's stop didn't finish in ${Math.round(timeoutMs / 1000)} s; closing anyway`);
			ok();
		}, timeoutMs);
		timer.unref?.();
	});
	await Promise.race([work, timed]);
	if (timer) clearTimeout(timer);
}

/** The `start(ctx)` ctx for one mount: its own main, a log prefixed with its path, and `mounts` adding mounts it owns. */
function startCtx(mount: Mount, base: StartBase, err: (line: string) => void): MountStartContext {
	const { added, ...rest } = base;
	const refuse: MountAdder = {
		add: () => {
			throw new Error("this brij can't add mounts here");
		},
	};
	return { ...rest, main: mount.main ?? base.main, log: (msg: string) => err(`brij: ${mount.path}: ${String(msg)}`), mounts: added ? added.adder(mount) : refuse };
}

/**
 * Calls one mount's `start(ctx)`, when its module exports it, without waiting. Gives back its stop: once, at once when the
 * start gave back a `stop()`, else as soon as it does. A throwing or rejecting start or stop is logged, nothing else.
 */
function startOne(mount: Mount, ctx: MountStartContext, err: (line: string) => void): () => Promise<void> {
	const start = mount.mod.start;
	if (typeof start !== "function") return async () => {};
	let stopping = false;
	let stopIt: (() => Promise<void>) | null = null;
	const run = (async () => {
		let started: MountStarted | void | undefined;
		try {
			started = await start.call(mount.mod, ctx);
		} catch (e) {
			err(`brij: ${mount.cape}'s start failed: ${(e as Error).message}`);
			return;
		}
		if (!started || typeof started.stop !== "function") return;
		const given = started;
		stopIt = async () => {
			try {
				await given.stop();
			} catch (e) {
				err(`brij: ${mount.cape}'s stop failed: ${(e as Error).message}`);
			}
		};
		// Stopped while starting: its stop runs now, as part of that stop.
		if (stopping) await stopIt();
	})();
	return async () => {
		if (stopping) return;
		stopping = true;
		// The started one stops now; one still starting stops when its start gives back a stop().
		if (stopIt) await (stopIt as () => Promise<void>)();
		else await run;
	};
}

/**
 * Calls `start(ctx)` on each mount whose module exports it, concurrently and without waiting: a slow start never holds
 * brij up. A start that throws or rejects, or a `stop()` that does, is logged and nothing else: other mounts, and brij,
 * go on. A start still running when brij stops is stopped as soon as it gives back its `stop()`.
 */
export function startMounts(mounts: Mount[], base: StartBase, err: (line: string) => void): Started {
	const stops = mounts.map((m) => startOne(m, startCtx(m, base, err), err));
	let stopped = false;
	return {
		stop: async (timeoutMs = MOUNT_STOP_TIMEOUT_MS) => {
			if (stopped) return;
			stopped = true;
			await within(Promise.allSettled(stops.map((s) => s())), timeoutMs, err);
		},
	};
}

// ---- added mounts ----

const SEGMENT = /^[a-z0-9_-][a-z0-9._-]{0,63}$/;
/** Whether two mount paths overlap: the same, or one beneath the other (`under` would give one's requests to the other). */
const overlaps = (a: string, b: string) => a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);

/**
 * An added mount's path, normalized: starts with "/", one or more segments of lowercase letters, digits, `.`, `_` and
 * `-` (none empty, none starting with `.`), a trailing slash dropped. Throws a clear error otherwise.
 */
export function mountPath(path: unknown): string {
	if (typeof path !== "string" || !path.startsWith("/")) throw new Error(`brij: a mount's path must start with "/" (got ${JSON.stringify(String(path).slice(0, 80))})`);
	const p = path.replace(/\/+$/, "");
	if (!p || p.length > 200 || !p.slice(1).split("/").every((s) => SEGMENT.test(s))) throw new Error(`brij: a mount's path ${JSON.stringify(path.slice(0, 80))} isn't "/" and segments of lowercase letters, digits, ".", "_" and "-" (none empty, none starting with ".")`);
	return p;
}

/** A spec checked into a Mount, or a clear error: its path normalized and free, its module one brij can serve. */
export function addedMount(spec: MountSpec, taken: Mount[]): Mount {
	if (!spec || typeof spec !== "object") throw new Error("brij: mounts.add takes a spec { path, title, cape, hero?, main, module }");
	const path = mountPath(spec.path);
	const own = OWNED.find((o) => o !== "/" && overlaps(path, o));
	if (own) throw new Error(`brij: can't mount ${path}: it collides with brij's own ${own}`);
	const other = taken.find((m) => overlaps(path, m.path));
	if (other) throw new Error(`brij: can't mount ${path}: it collides with ${other.cape}'s mount at ${other.path}`);
	const text = (v: unknown, name: string, n: number) => {
		const t = clip(v, n).trim();
		if (!t) throw new Error(`brij: can't mount ${path}: its ${name} isn't a non-empty string`);
		return t;
	};
	const title = text(spec.title, "title", 60);
	const cape = text(spec.cape, "cape", 60);
	if (typeof spec.main !== "string" || !isAbsolute(spec.main)) throw new Error(`brij: can't mount ${path}: its main isn't an absolute path`);
	let hero: HeroRef | null = null;
	if (spec.hero !== undefined && spec.hero !== null) hero = { id: text(spec.hero.id, "hero id", 200), name: text(spec.hero.name, "hero name", 200) };
	const mod = spec.module;
	if (!mod || typeof mod.handle !== "function") throw new Error(`brij: can't mount ${path}: its module has no handle(req, res, ctx)`);
	for (const k of ["header", "start", "threadActions", "context"] as const) if (mod[k] !== undefined && typeof mod[k] !== "function") throw new Error(`brij: can't mount ${path}: its module's ${k} isn't a function`);
	return { cape, path, title, version: MOUNT_VERSIONS[MOUNT_VERSIONS.length - 1]!, commit: "", dir: spec.main, pageKey: newPageKey(), mod: mod as MountModule, main: spec.main, hero, added: true, owner: null, stores: [] };
}

/** The mounts modules added (`ctx.mounts.add`): brij serves them after its own. */
export type AddedMounts = {
	/** The added mounts, in the order added. */
	list: () => Mount[];
	/** The `ctx.mounts` a mount's start gets: what it adds is its own, removed with it. */
	adder: (owner: Mount | null) => MountAdder;
	/** Stops every added mount's lifecycle (waited up to the timeout); no mount is added after. */
	stop: (timeoutMs?: number) => Promise<void>;
};

/**
 * Where added mounts live. `own` gives brij's own (discovered) mounts, so an added path never collides with one; `base`
 * the start ctx (read when a mount is added); `changed` runs after each add and remove, so brij reads its header again and
 * pushes its state. An added mount is started as soon as it's added; `remove()` takes it (and the mounts its start added)
 * out at once, so a later request is a 404 while one in flight finishes, and stops it.
 */
export function addedMounts(o: { own: () => Mount[]; base: () => Omit<StartBase, "added">; changed: () => void; err: (line: string) => void }): AddedMounts {
	const list: Mount[] = [];
	const lives = new Map<Mount, () => Promise<void>>();
	const stopping = new Set<Promise<void>>();
	let closed = false;
	const take = (m: Mount) => {
		if (!list.includes(m)) return;
		for (const child of list.filter((x) => x.owner === m)) take(child);
		list.splice(list.indexOf(m), 1);
		const life = lives.get(m);
		lives.delete(m);
		if (life) {
			const p: Promise<void> = life().finally(() => stopping.delete(p));
			stopping.add(p);
		}
	};
	const self: AddedMounts = {
		list: () => [...list],
		adder: (owner) => ({
			add: (spec) => {
				if (closed) throw new Error("brij: it is stopping, so no mount can be added");
				if (owner?.added && !list.includes(owner)) throw new Error(`brij: ${owner.path} was removed, so it can't add a mount`);
				const m = addedMount(spec, [...o.own(), ...list]);
				m.owner = owner;
				// An added mount does not need to declare a static brij-mount action, but it still inherits the cape manifest's stores.
				const build = newestBuilds(spec.main).get(m.cape)?.build;
				if (build) {
					m.manifest = buildCape(build);
					m.storeCore = owner?.storeCore;
					if (m.manifest.stores?.length && !m.storeCore) throw new Error(`brij: can't mount ${m.path}: ${m.cape} declares stores, but its owner has no store-capable core`);
					if (m.manifest.stores?.length) resolveMountStores(m, spec.main);
				}
				list.push(m);
				lives.set(m, startOne(m, startCtx(m, { ...o.base(), added: self }, o.err), o.err));
				o.changed();
				let removed = false;
				return () => {
					if (removed) return;
					removed = true;
					if (!list.includes(m)) return;
					take(m);
					// Once brij is stopping there is no page left to tell.
					if (!closed) o.changed();
				};
			},
		}),
		stop: async (timeoutMs = MOUNT_STOP_TIMEOUT_MS) => {
			if (closed) return;
			closed = true;
			const all = [...lives.values()];
			lives.clear();
			await within(Promise.allSettled([...all.map((s) => s()), ...stopping]), timeoutMs, o.err);
		},
	};
	return self;
}

/** What `GET /api/apps` lists of a mount: own (`hero` brij's own) and added alike. */
export type AppStore = Omit<MountStore, "save" | "raw">;
export type App = { path: string; title: string; cape: string; hero: HeroRef | null; demo: boolean; forcedDemo: boolean; stores: AppStore[]; banner: StoreBanner | null };
export const appOf = (m: Mount, ownHero: HeroRef): App => {
	const stores = (m.stores ?? []).map(({ save: _save, raw: _raw, ...s }) => s);
	return { path: m.path, title: m.title, cape: m.cape, hero: m.added ? (m.hero ?? null) : ownHero, demo: stores.some((s) => s.mode === "demo"), forcedDemo: stores.some((s) => s.forced), stores, banner: storeBanner({ path: m.path, stores }) };
};

/** A valid IANA zone, else undefined. */
function zoneOk(z: string | null | undefined): string | undefined {
	if (!z) return undefined;
	try {
		new Intl.DateTimeFormat("en-CA", { timeZone: z });
		return z;
	} catch {
		return undefined;
	}
}

/** The pilot's time zone: their pilot doc's `meta.timezone` when it names a valid one, else the machine's. */
export function pilotZone(pilotDoc: string | null): string | undefined {
	let doc: string | null = null;
	try {
		doc = pilotDoc ? readFileSync(pilotDoc, "utf8") : null;
	} catch {}
	const fm = doc?.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? "";
	const named = fm.match(/^\s+timezone:\s*["']?([A-Za-z0-9_+\-/]+)/m)?.[1];
	return zoneOk(named) ?? zoneOk(Intl.DateTimeFormat().resolvedOptions().timeZone);
}

/** A day (`2026-12-11`) in a zone. */
export function dayIn(zone: string | undefined, at = new Date()): string {
	return new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}
