import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import type { Args, Ctx } from "nosedive-core";
import { pidAlive } from "./hero.ts";
import type { KatyLaunch } from "./katy.ts";
import { serve, type ServeOpts } from "./server.ts";

// A made-up id, never a real hero's, so a test never takes the port a live hero on this machine derives from its id.
export const ROOT = "01a25ba0-0000-7000-8000-000000000001";
export const SHAPED = "01a25ba0-0000-7000-8000-000000000002";

/** The temp dirs tempDir made and hasn't removed yet: whatever is left goes when the test process exits. */
const temps = new Set<string>();
const dropTemp = (dir: string) => {
	rmSync(dir, { recursive: true, force: true });
	temps.delete(dir);
};
let tempsSwept = false;

/**
 * A new dir in the OS temp dir (`<prefix>XXXXXX`) for a test. It goes when `t` ends, passed or failed (`t.after`),
 * and whatever is still left goes when the test process exits, so a test that never removes its own leaves nothing.
 */
export function tempDir(prefix = "brij-", t?: { after: (fn: () => void) => unknown }): string {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	temps.add(dir);
	if (!tempsSwept) {
		tempsSwept = true;
		process.once("exit", () => [...temps].forEach(dropTemp));
	}
	t?.after(() => dropTemp(dir));
	return dir;
}

/**
 * A throwaway hero: a git checkout with a root and one goal, `.nosedive/local` ignored; in `into` (an empty one), else
 * in a new temp dir (tempDir's, so it goes by the time the test process exits at the latest); its git runs with `env`.
 */
export function makeHero(into?: string, env: NodeJS.ProcessEnv = process.env): string {
	const dir = into ?? tempDir("brij-hero-");
	spawnSync("git", ["init", "-q", "-b", "main", dir], { env });
	mkdirSync(join(dir, "kb"));
	mkdirSync(join(dir, ".nosedive", "local"), { recursive: true });
	writeFileSync(join(dir, ".nosedive", "config.yaml"), `id: ${ROOT}\nroots:\n  - kb/${ROOT}.md\n`);
	writeFileSync(join(dir, ".nosedive", ".gitignore"), "local/\n");
	// katy's roster (katy#25): find work asks only for a name on it.
	writeFileSync(join(dir, ".nosedive", "local", "config.yaml"), "orchestrator:\n  subagents: [ada-ash, bo-reed]\n");
	writeFileSync(join(dir, "kb", `${ROOT}.md`), `---\nkind: hero\nid: ${ROOT}\nname: team\ngist: Everything\nlinks:\n  - kb/${SHAPED}.md:\n      rel: shaped.feat\n---\n\n# Team\n`);
	writeFileSync(join(dir, "kb", `${SHAPED}.md`), `---\nkind: goal\nid: ${SHAPED}\nname: ui.bridge\ngist: bridge's UI\n---\n\n# bridge UI\n\n## Done when\n\n- It serves.\n`);
	return dir;
}

/**
 * katy, from brij's pinned dependency (`nosedive-katy`, katy-rpc 1.0.0), copied out of node_modules once per test process:
 * node strips TypeScript types only outside node_modules.
 */
let katyCopy: string | null = null;
export function katyDir(): string {
	if (katyCopy && existsSync(katyCopy)) return katyCopy;
	const from = fileURLToPath(new URL("../../node_modules/nosedive-katy/", import.meta.url));
	if (!existsSync(join(from, "lib", "katy", "rpc-main.ts"))) throw new Error("brij's tests need katy: npm ci (nosedive-katy, pinned in package.json)");
	const dir = tempDir("brij-katy-");
	cpSync(join(from, "lib"), join(dir, "lib"), { recursive: true });
	cpSync(join(from, "package.json"), join(dir, "package.json"));
	return (katyCopy = dir);
}
/** brij's katy:rpc in tests: katy's `rpc-main.ts` from the pinned dependency (brij appends `--app brij --protocol 1`). */
export const katyLaunch = (): KatyLaunch => ({ command: process.execPath, args: [join(katyDir(), "lib", "katy", "rpc-main.ts")] });

/** A katy:rpc that isn't brij's: an agent session's side (connect, wait, say, ask), or another app. */
export function katyClient(dir: string, args: string[] = []) {
	const proc: ChildProcess = spawn(process.execPath, [join(katyDir(), "lib", "katy", "rpc-main.ts"), ...args], { cwd: dir, stdio: ["pipe", "pipe", "pipe"] });
	// A test that fails before closing it mustn't hold the test process open: katy's rpc ends with its parent anyway.
	proc.unref();
	for (const stream of [proc.stdin, proc.stdout, proc.stderr]) (stream as unknown as { unref?: () => void })?.unref?.();
	const waiting = new Map<number, (m: Record<string, any>) => void>();
	const events: Record<string, any>[] = [];
	let next = 0;
	let readyOk!: () => void;
	const ready = new Promise<void>((ok) => (readyOk = ok));
	createInterface({ input: proc.stdout! }).on("line", (line) => {
		const m = JSON.parse(line);
		if (m.event) {
			events.push(m);
			if (m.event === "ready") readyOk();
		} else waiting.get(m.id)?.(m);
	});
	/** One katy command; resolves with its result, rejects with katy's error (its code on `.code`). */
	const call = async (method: string, params: Record<string, unknown> = {}): Promise<Record<string, any>> => {
		await ready;
		return new Promise((ok, fail) => {
			const id = ++next;
			waiting.set(id, (m) => {
				waiting.delete(id);
				if (m.ok) ok(m.result);
				else fail(Object.assign(new Error(m.error), { code: m.code }));
			});
			proc.stdin!.write(`${JSON.stringify({ id, method, params })}\n`);
		});
	};
	const close = () =>
		new Promise<void>((ok) => {
			if (proc.exitCode !== null) return ok();
			proc.once("close", () => ok());
			proc.stdin!.end();
		});
	return { call, close, events, proc };
}

/** A throw worth another try: a file read while half-written or not there yet, or a server mid-restart. */
const transient = (error: unknown) => error instanceof SyntaxError || ["ENOENT", "ECONNREFUSED", "ECONNRESET"].includes((error as { code?: string })?.code ?? "");

/**
 * Polls `get` until `ok` holds for what it returns (default 5 s), answering the last value; throws past the deadline.
 * A `get` that throws a transient error (a half-written JSON file, a missing file, a refused or reset connection)
 * counts as not yet; if the last try threw, the deadline throws an error naming `what`, with the last one as its
 * `cause`. Any other throw fails at once.
 */
export async function until<T>(get: () => Promise<T> | T, ok: (v: T) => boolean, ms = 5000, what = "a condition"): Promise<T> {
	const end = Date.now() + ms;
	for (;;) {
		let v: T | undefined;
		let failed: { error: unknown } | null = null;
		try {
			v = await get();
		} catch (error) {
			if (!transient(error)) throw error;
			failed = { error };
		}
		if (!failed && ok(v as T)) return v as T;
		if (Date.now() > end) {
			if (failed) throw new Error(`timed out waiting for ${what}: its last try threw ${String((failed.error as Error)?.message ?? failed.error)}`, { cause: failed.error });
			throw new Error(`timed out waiting for ${what}: ${JSON.stringify(v)?.slice(0, 800)}`);
		}
		await new Promise((r) => setTimeout(r, 50));
	}
}

export function opts(dir: string, extra: Partial<ServeOpts> = {}) {
	const out: string[] = [];
	const err: string[] = [];
	return { out, err, opts: { cwd: dir, port: 0, out: (l: string) => out.push(l), err: (l: string) => err.push(l), katy: katyLaunch(), ...extra } as ServeOpts };
}

export type Res = { status: number; headers: Record<string, string | string[] | undefined>; body: string };
export function call(port: number, method: string, path: string, headers: Record<string, string> = {}, body?: unknown, bytes?: Buffer): Promise<Res> {
	return new Promise((done, fail) => {
		const data = bytes ?? (body === undefined ? undefined : JSON.stringify(body));
		const req = request({ host: "127.0.0.1", port, method, path, headers: { host: `localhost:${port}`, ...(data && !bytes ? { "content-type": "application/json" } : {}), ...headers } }, (res) => {
			let text = "";
			res.on("data", (d) => (text += d));
			res.on("end", () => done({ status: res.statusCode ?? 0, headers: res.headers, body: text }));
		});
		req.on("error", fail);
		req.end(data);
	});
}

export async function withServer(fn: (s: Awaited<ReturnType<typeof serve>>, t: ReturnType<typeof opts>, dir: string) => Promise<void>, extra: Partial<ServeOpts> = {}, setup?: (dir: string) => void) {
	const dir = makeHero();
	setup?.(dir);
	const t = opts(dir, extra);
	const s = await serve(t.opts);
	try {
		await fn(s, t, dir);
	} finally {
		// brij's katy:rpc finishes what's in flight after brij stops, writing into the hero: it goes before the hero does.
		const rpc = rpcHolder(dir);
		s.stop("test over");
		await s.done;
		if (rpc) await gone(rpc);
		dropTemp(dir);
	}
}

/** The pid holding the hero's brij katy:rpc slot (`.nosedive/local/katy/rpc/brij.json`), or null: none, or a stand-in. */
function rpcHolder(hero: string): number | null {
	try {
		const { pid } = JSON.parse(readFileSync(join(hero, ".nosedive", "local", "katy", "rpc", "brij.json"), "utf8")) as { pid?: unknown };
		return typeof pid === "number" ? pid : null;
	} catch {
		return null;
	}
}

/** Runs a usage impl in `cwd` and parses the one JSON line it prints. */
export async function runImpl(impl: (args: Args, ctx: Ctx) => Promise<void>, cwd: string, args: Args = {}) {
	const out: string[] = [];
	const ctx = { cwd, out: (text: string) => void out.push(text), err: () => undefined, stdin: async () => "", capes: [] } as Ctx;
	let failed = false;
	try {
		await impl(args, ctx);
	} catch {
		failed = true;
	}
	if (out.length !== 1) throw new Error(`expected one line, got ${JSON.stringify(out)}`);
	return { json: JSON.parse(out[0]!) as Record<string, any>, failed };
}

/** Runs brij from this checkout (`lib/brij/serve-main.ts`): what a detached brij:serve launches, without nosedive. */
export const SERVE_MAIN = fileURLToPath(new URL("./serve-main.ts", import.meta.url));
export const mainLaunch = (port?: number) => ({ command: process.execPath, args: [SERVE_MAIN, ...(port === undefined ? ["--port", "0"] : ["--port", String(port)])] });

export async function gone(pid: number, ms = 10000) {
	const until = Date.now() + ms;
	while (pidAlive(pid) && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
	return !pidAlive(pid);
}

/** Whether the katy brij tests against speaks katy-rpc `major.minor` or later (a test waits for a katy PR until it merges). */
export function katyRpcAtLeast(major: number, minor: number, patch = 0): boolean {
	try {
		const m = /RPC_VERSION = "(\d+)\.(\d+)\.(\d+)/.exec(readFileSync(join(katyDir(), "lib", "katy", "rpc.ts"), "utf8"));
		if (!m) return false;
		const [a, b, c] = [Number(m[1]), Number(m[2]), Number(m[3])];
		return a > major || (a === major && (b > minor || (b === minor && c >= patch)));
	} catch {
		return false;
	}
}
