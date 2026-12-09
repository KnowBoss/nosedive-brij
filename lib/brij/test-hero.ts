import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Args, Ctx } from "nosedive-core";
import { pidAlive } from "./hero.ts";
import { serve, type ServeOpts } from "./server.ts";

// Not team-nosedive's id (its derived port is 47862, which a test must never take).
export const ROOT = "01a25ba0-0000-7000-8000-000000000001";
export const SHAPED = "01a24214-83bf-7339-a6c1-1f5480329875";

/** A throwaway hero: a git checkout with a root and one goal, `.nosedive/local` ignored. */
export function makeHero(): string {
	const dir = mkdtempSync(join(tmpdir(), "brij-hero-"));
	spawnSync("git", ["init", "-q", "-b", "main", dir]);
	mkdirSync(join(dir, "kb"));
	mkdirSync(join(dir, ".nosedive", "local"), { recursive: true });
	writeFileSync(join(dir, ".nosedive", "config.yaml"), `id: ${ROOT}\nroots:\n  - kb/${ROOT}.md\n`);
	writeFileSync(join(dir, ".nosedive", ".gitignore"), "local/\n");
	writeFileSync(join(dir, "kb", `${ROOT}.md`), `---\nkind: hero\nid: ${ROOT}\nname: team\ngist: Everything\nlinks:\n  - kb/${SHAPED}.md:\n      rel: shaped.feat\n---\n\n# Team\n`);
	writeFileSync(join(dir, "kb", `${SHAPED}.md`), `---\nkind: goal\nid: ${SHAPED}\nname: ui.bridge\ngist: bridge's UI\n---\n\n# bridge UI\n\n## Done when\n\n- It serves.\n`);
	return dir;
}

export function opts(dir: string, extra: Partial<ServeOpts> = {}) {
	const out: string[] = [];
	const err: string[] = [];
	return { out, err, opts: { cwd: dir, port: 0, out: (l: string) => out.push(l), err: (l: string) => err.push(l), ...extra } as ServeOpts };
}

export type Res = { status: number; headers: Record<string, string | string[] | undefined>; body: string };
export function call(port: number, method: string, path: string, headers: Record<string, string> = {}, body?: unknown): Promise<Res> {
	return new Promise((done, fail) => {
		const data = body === undefined ? undefined : JSON.stringify(body);
		const req = request({ host: "127.0.0.1", port, method, path, headers: { host: `localhost:${port}`, ...(data ? { "content-type": "application/json" } : {}), ...headers } }, (res) => {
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
		s.stop("test over");
		await s.done;
		rmSync(dir, { recursive: true, force: true });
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
