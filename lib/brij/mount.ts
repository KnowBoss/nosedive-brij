import { randomBytes, timingSafeEqual } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { brijDir } from "./hero.ts";

// A cape's page under brij: `<cape>:brij-mount` (contract version 1, written down in kb/, the one place a cape author
// reads it). brij finds the hero's worn capes that provide the action, asks each for its one JSON line, refuses a version
// it doesn't know or a path it can't give, loads the cape's module from the installed revision (never a working tree),
// and serves the module's path in its own process behind its own token. This file is brij's side of it: discovery, the
// narrowed request, the one guard every mount goes through, the header centre a module reports, and the optional
// start/stop lifecycle a module may export.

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
	/** How the module runs nosedive (the nosedive brij runs in, or `BRIJ_NOSEDIVE`), for the commands it writes through. */
	nosedive?: { command: string; args: string[] };
	/** Called after a write the module made, so brij reads the header again. */
	onSaved?: () => void;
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
};
/** What a module's `start(ctx)` may give back: a `stop()` brij calls when it stops. */
export type MountStarted = { stop: () => void | Promise<void> };
export type MountModule = {
	handle: (req: NarrowReq, res: ServerResponse, ctx: MountCtx) => Promise<void> | void;
	/** Optional lifecycle hook (additive to contract v1): called once after brij listens; its `stop()` when brij stops. */
	start?: (ctx: MountStartContext) => Promise<MountStarted | void | undefined> | MountStarted | void | undefined;
	header: (ctx: Partial<MountCtx>) => Promise<{ centre?: Centre } | null | undefined> | { centre?: Centre } | null | undefined;
	threadActions?: (thread: ActionThread, ctx: Partial<MountCtx>) => Promise<ThreadAction[] | null | undefined> | ThreadAction[] | null | undefined;
	context?: (href: string, ctx: Partial<MountCtx>) => Promise<MountContext | null | undefined> | MountContext | null | undefined;
};
/** A cape's page brij serves. */
export type Mount = { cape: string; path: string; title: string; version: number; commit: string; dir: string; pageKey: string; mod: MountModule };
/** What `/brij` says of each cape that provides the action: served, or why not. */
export type MountRow = { cape: string; path: string | null; title: string | null; version: number | null; commit: string | null; refused: string | null };
export type Found = { mounts: Mount[]; rows: MountRow[] };

/** The paths brij owns, and its own routes: no cape may mount over them. */
export const OWNED = ["/", "/katy", "/brij", "/hero", "/read", "/api", "/vendor", "/bridge", "/home", "/favicon.ico"];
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
export type Build = { cape: string; commit: string; dir: string };

/**
 * The hero's worn capes that provide `brij-mount`, from the build manifest (the newest build of each, by `builtAt`): the
 * cape's name, the commit the hero wears, and the checkout that commit lives in (a local cape's `source`, else its clone
 * under `.nosedive/capes/src/<repo>`).
 */
export function mountBuilds(main: string): Build[] {
	let builds: { shortName?: string; source?: string; repo?: string; commit?: string; builtAt?: string; actions?: Record<string, unknown> }[] = [];
	try {
		builds = JSON.parse(readFileSync(join(main, ".nosedive", "capes", "manifest.json"), "utf8"));
	} catch {
		return [];
	}
	if (!Array.isArray(builds)) return [];
	const newest = new Map<string, Build | null>();
	for (const b of [...builds].sort((x, y) => String(y.builtAt).localeCompare(String(x.builtAt)))) {
		if (typeof b.shortName !== "string" || !/^[a-z][a-z0-9-]*$/.test(b.shortName) || newest.has(b.shortName)) continue;
		// The newest build of a cape is the one the hero wears: an older one that provided the action doesn't count if the
		// newest doesn't.
		const dir = b.source ?? (b.repo ? join(main, ".nosedive", "capes", "src", b.repo) : null);
		newest.set(b.shortName, b.actions && "brij-mount" in b.actions && dir && typeof b.commit === "string" ? { cape: b.shortName, commit: b.commit, dir } : null);
	}
	return [...newest.values()].filter((b): b is Build => b !== null).sort((a, b) => a.cape.localeCompare(b.cape));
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
};

/** Finds, checks, installs and loads the hero's mounts. A cape that fails is a refused row, never a thrown error. */
export async function discoverMounts(main: string, opts: DiscoverOpts = {}): Promise<Found> {
	const run = opts.run ?? ((cape, dir) => runMountAction(dir, cape));
	const found: Found = { mounts: [], rows: [] };
	const refuse = (b: Build, why: string, d?: Declared) => {
		opts.err?.(`brij: not mounting ${b.cape}: ${why}`);
		found.rows.push({ cape: b.cape, path: d?.path ?? null, title: d?.title ?? null, version: d?.version ?? null, commit: b.commit, refused: why });
	};
	for (const b of mountBuilds(main)) {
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
			found.mounts.push({ cape: b.cape, path: declared.path, title: declared.title, version: declared.version, commit: b.commit, dir, pageKey: newPageKey(), mod: mod as MountModule });
			found.rows.push({ cape: b.cape, path: declared.path, title: declared.title, version: declared.version, commit: b.commit, refused: null });
		} catch (e) {
			refuse(b, `couldn't load its module: ${(e as Error).message}`, declared);
		}
	}
	return found;
}

// ---- serving ----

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
export async function serveMount(req: IncomingMessage, res: ServerResponse, url: URL, hit: { mount: Mount; rest: string }, ctx: Omit<MountCtx, "nonce" | "pageKey" | "base">, err: (line: string) => void): Promise<void> {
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
		await mount.mod.handle(narrow(req, url, rest, raw), res, { ...ctx, base: `${mount.path}/`, nonce, pageKey: mount.pageKey });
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
export async function readHeader(mount: Mount, ctx: Omit<MountCtx, "nonce" | "base" | "pageKey">, err: (line: string) => void): Promise<HeaderCentre> {
	const base = `${mount.path}/`;
	let centre: Partial<Centre> | undefined;
	try {
		centre = (await mount.mod.header({ ...ctx, base, pageKey: mount.pageKey }))?.centre;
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
	ctx: Omit<MountCtx, "nonce" | "base" | "pageKey">,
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
		const reported = await Promise.race([Promise.resolve(context(href, { ...ctx, base: `${mount.path}/`, pageKey: mount.pageKey })), timed]);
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
export async function readThreadActions(mounts: Mount[], thread: ActionThread, ctx: Omit<MountCtx, "nonce" | "base" | "pageKey">, err: (line: string) => void, timeoutMs = THREAD_ACTION_TIMEOUT_MS): Promise<ThreadAction[]> {
	const each = async (mount: Mount): Promise<ThreadAction[]> => {
		if (typeof mount.mod.threadActions !== "function") return [];
		const base = `${mount.path}/`;
		let timer: NodeJS.Timeout | undefined;
		try {
			const timed = new Promise<never>((_, no) => {
				timer = setTimeout(() => no(new Error(`didn't answer in ${timeoutMs} ms`)), timeoutMs);
				timer.unref?.();
			});
			const reported = await Promise.race([Promise.resolve(mount.mod.threadActions(thread, { ...ctx, base, pageKey: mount.pageKey })), timed]);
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

/**
 * Calls `start(ctx)` on each mount whose module exports it, concurrently and without waiting: a slow start never holds
 * brij up. A start that throws or rejects, or a `stop()` that does, is logged and nothing else: other mounts, and brij,
 * go on. A start still running when brij stops is stopped as soon as it gives back its `stop()`.
 */
export function startMounts(mounts: Mount[], ctx: Omit<MountStartContext, "log">, err: (line: string) => void): Started {
	let stopping = false;
	const pending: Promise<void>[] = [];
	const stops: (() => Promise<void>)[] = [];
	const stopOne = (mount: Mount, started: MountStarted) => async () => {
		try {
			await started.stop();
		} catch (e) {
			err(`brij: ${mount.cape}'s stop failed: ${(e as Error).message}`);
		}
	};
	for (const mount of mounts) {
		const start = mount.mod.start;
		if (typeof start !== "function") continue;
		const log = (msg: string) => err(`brij: ${mount.path}: ${String(msg)}`);
		const run = (async () => {
			let started: MountStarted | void | undefined;
			try {
				started = await start.call(mount.mod, { ...ctx, log });
			} catch (e) {
				err(`brij: ${mount.cape}'s start failed: ${(e as Error).message}`);
				return;
			}
			if (!started || typeof started.stop !== "function") return;
			const stop = stopOne(mount, started);
			// Stopped while starting: its stop runs now, as part of brij's stop.
			if (stopping) await stop();
			else stops.push(stop);
		})();
		pending.push(run);
	}
	return {
		stop: async (timeoutMs = MOUNT_STOP_TIMEOUT_MS) => {
			if (stopping) return;
			stopping = true;
			let timer: NodeJS.Timeout | undefined;
			const timed = new Promise<void>((ok) => {
				timer = setTimeout(() => {
					err(`brij: a mounted cape's stop didn't finish in ${Math.round(timeoutMs / 1000)} s; closing anyway`);
					ok();
				}, timeoutMs);
				timer.unref?.();
			});
			// The ones already started stop now; the ones still starting stop when their start gives back a stop().
			const all = Promise.allSettled([...stops.splice(0).map((s) => s()), ...pending]);
			await Promise.race([all, timed]);
			if (timer) clearTimeout(timer);
		},
	};
}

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
