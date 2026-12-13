import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative, sep } from "node:path";
import { readText } from "./hero.ts";

// The reader's server side (/read/<path>, /vendor/<name>, /api/doc/<id>), ported from team-nosedive's bridge cape with
// its behaviour kept: hero .md files only, looked up local first, then the hero, another root, the hero's worktrees.

/**
 * The hero folders the reader shows `.md` files from, besides the hero's root docs (`README.md`, `ORCHESTRATION.md`, …)
 * and `.nosedive/local/**` (machine-only notes and feat worktrees).
 */
export const READ_DIRS = ["kb", "efforts", "capes", "openspec", "devstack", ".nosedive/repos"];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The hero-relative folder the reader looks in first (Dan Stace, 2026-12-08: "first look in .nosedive/local"). */
export const READ_LOCAL = ".nosedive/local";

/** `git worktree list --porcelain`, as path, branch and whether git calls it prunable. */
export function parseWorktrees(porcelain: string): { path: string; branch: string | null; prunable: boolean }[] {
	return porcelain
		.split(/\n\s*\n/)
		.map((block) => ({
			path: block.match(/^worktree (.+)$/m)?.[1] ?? "",
			branch: block.match(/^branch refs\/heads\/(.+)$/m)?.[1] ?? null,
			prunable: /^prunable/m.test(block),
		}))
		.filter((w) => w.path);
}

/**
 * Whether a hero-relative path (`/`-separated) is one the reader may show: a `.md` at the root, under READ_DIRS, or
 * anywhere under `.nosedive/local` but a `.git` folder. Never under `node_modules`.
 */
function readAllowed(rel: string): boolean {
	if (!rel || rel.includes("\0") || rel.includes("\\") || rel.startsWith("/") || !/\.md$/i.test(rel)) return false;
	const segs = rel.split("/");
	if (segs.some((s) => s === "" || s === "." || s === ".." || s === "node_modules")) return false;
	if (segs.length === 1) return !segs[0]!.startsWith(".");
	if (segs[0] === ".nosedive" && segs[1] === "local") return segs.length >= 3 && !segs.includes(".git");
	if (segs[0] === ".nosedive") return segs[1] === "repos" && segs.length === 3 && !segs[2]!.startsWith(".");
	return READ_DIRS.includes(segs[0]!) && !segs.some((s) => s.startsWith("."));
}

/**
 * The file `/read/<rel>` shows: `rel` resolved inside the hero checkout `root`, or null (the route's 404). Refused: an
 * absolute path, `..` or `.` segments, a backslash, a NUL, anything not `.md`, anything outside the root docs, READ_DIRS
 * and `.nosedive/local` (`workspace/`, `node_modules`, dot folders, `.git`), and a symlink whose target leaves the hero or
 * lands outside those. Only a regular file passes.
 */
export function readFile(root: string, rel: string): string | null {
	if (!readAllowed(rel)) return null;
	try {
		const realRoot = realpathSync(root);
		const real = realpathSync(join(realRoot, ...rel.split("/")));
		if (!real.startsWith(realRoot + sep)) return null;
		if (!readAllowed(relative(realRoot, real).split(sep).join("/"))) return null;
		return statSync(real).isFile() ? real : null;
	} catch {
		return null;
	}
}

/**
 * Where `kb/<id>.md` lives when it isn't in the hero's own kb: the kb folder of another root in `.nosedive/config.yaml`
 * (a local cape's, an effort's), else `.nosedive/repos/<id>.md`. Hero-relative, or null.
 */
export function findDoc(root: string, id: string): string | null {
	if (!UUID_RE.test(id)) return null;
	for (const d of [...rootDirs(root), ".nosedive/repos"]) {
		const rel = d === "." ? `${id}.md` : `${d}/${id}.md`;
		if (readFile(root, rel)) return rel;
	}
	return null;
}

/** The folders of the roots `.nosedive/config.yaml` lists (the hero's `kb` first, then a cape's kb, an effort's folder). */
function rootDirs(root: string): string[] {
	const config = readText(join(root, ".nosedive", "config.yaml")) ?? "";
	const dirs = ["kb"];
	const roots = config.match(/^roots:[ \t]*\n((?:[ \t]*-[ \t]+.*\n?)*)/m)?.[1] ?? "";
	for (const m of roots.matchAll(/-[ \t]+["']?([^"'\s]+\.md)/g)) {
		const d = dirname(m[1]!);
		if (!dirs.includes(d)) dirs.push(d);
	}
	return dirs;
}

/**
 * The newest `kb/<id>.md` in the hero's other worktrees (`git worktree list` in `main`, the main checkout left out): a
 * dive doc that is still only in a feat worktree. Each worktree is held to the reader's rules (readFile). Null if none.
 */
export function worktreeDoc(main: string, id: string): { file: string; name: string } | null {
	if (!UUID_RE.test(id)) return null;
	const r = spawnSync("git", ["-C", main, "worktree", "list", "--porcelain"], { encoding: "utf8", windowsHide: true });
	if (r.status !== 0) return null;
	let self = main;
	try {
		self = realpathSync(main);
	} catch {}
	let best: { file: string; name: string; mtime: number } | null = null;
	for (const w of parseWorktrees(r.stdout)) {
		try {
			if (realpathSync(w.path) === self) continue;
		} catch {
			continue;
		}
		const file = readFile(w.path, `kb/${id}.md`);
		if (!file) continue;
		const mtime = statSync(file).mtimeMs;
		if (!best || mtime > best.mtime) best = { file, name: basename(w.path), mtime };
	}
	return best && { file: best.file, name: best.name };
}

/** What `/read/<rel>` resolves to: a file and its source (the card's label), a redirect (hero-relative), or nothing. */
export type ReadHit = { file: string; source: string | null } | { redirect: string } | null;

/**
 * Resolves `/read/<rel>` in the main checkout `main`, in order:
 * 1. `.nosedive/local/<rel>` (source `local`);
 * 2. `<rel>` in the hero (source `local` under `.nosedive/local`, another root's folder in its kb, else none);
 * 3. for `kb/<id>.md` (a bare uuid redirects there first): another root's kb or `.nosedive/repos` (a redirect), then the
 *    newest `kb/<id>.md` in the hero's other worktrees (source `worktree <name>`).
 * Every step holds to readFile's rules.
 */
export function resolveRead(main: string, rel: string): ReadHit {
	if (UUID_RE.test(rel)) return { redirect: `kb/${rel.toLowerCase()}.md` };
	const local = readAllowed(`${READ_LOCAL}/${rel}`) ? readFile(main, `${READ_LOCAL}/${rel}`) : null;
	if (local) return { file: local, source: "local" };
	const file = readFile(main, rel);
	if (file) {
		if (rel.startsWith(`${READ_LOCAL}/`)) return { file, source: "local" };
		const dir = rootDirs(main).find((d) => d !== "kb" && d !== "." && rel.startsWith(`${d}/`));
		return { file, source: dir ? dir.replace(/\/kb$/, "") : null };
	}
	const id = rel.match(/^kb\/([0-9a-f-]{36})\.md$/i)?.[1]?.toLowerCase();
	if (!id) return null;
	const found = findDoc(main, id);
	if (found && found !== rel) return { redirect: found };
	const wt = worktreeDoc(main, id);
	return wt && { file: wt.file, source: `worktree ${wt.name}` };
}

/** The reader's vendor scripts: `/vendor/<name>` and the file in the named npm package it serves. */
export const VENDOR: Record<string, { pkg: string; file: string }> = {
	"marked.js": { pkg: "marked", file: "lib/marked.umd.js" },
	"purify.js": { pkg: "dompurify", file: "dist/purify.min.js" },
	"mermaid.js": { pkg: "mermaid", file: "dist/mermaid.min.js" },
};

/** Each vendor script found in the first of `dirs` that has its package: its file and the package's version. */
export function findVendor(dirs: string[]): Record<string, { path: string; version: string }> {
	const found: Record<string, { path: string; version: string }> = {};
	for (const [name, v] of Object.entries(VENDOR)) {
		for (const d of dirs) {
			const pkgDir = join(d, "node_modules", v.pkg);
			const path = join(pkgDir, ...v.file.split("/"));
			if (!existsSync(path)) continue;
			let version = "";
			try {
				version = String((JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8")) as { version?: string }).version ?? "");
			} catch {}
			found[name] = { path, version };
			break;
		}
	}
	return found;
}

/**
 * The docs `/api/doc/<id>` serves, as plain text: only ones a view registered (an approval's dive or feat, an overview's
 * worktree doc), since such a doc may be only in a hero worktree or on an origin branch, not yet in the main checkout the
 * reader reads. `link` registers one and answers its URL: the reader's for a doc the main checkout holds, else
 * `/api/doc/<id>`, else null (not there).
 */
export type DocRegistryOpts = { knownThread?: (id: string) => boolean; nosediveHome?: string };

export function docRegistry(main: string, opts: DocRegistryOpts = {}) {
	const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
	const docs = new Map<string, { path?: string; dir?: string; rev?: string }>();
	// A doc file only where it is listed: a regular file under that tree's own kb/, never a symlink out of it.
	const inKb = (dir: string, path: string) => {
		try {
			const kb = realpathSync(join(dir, "kb"));
			const real = realpathSync(path);
			return real.startsWith(kb + sep) && statSync(real).isFile();
		} catch {
			return false;
		}
	};
	const heroTrees = () => spawnSync("git", ["-C", main, "worktree", "list", "--porcelain"], { encoding: "utf8" }).stdout.split("\n").filter((l) => l.startsWith("worktree ")).map((l) => l.slice(9));
	const link = (id: string, where: { source?: unknown; worktree?: unknown; rev?: unknown }): string | null => {
		if (!UUID.test(id)) return null;
		const inMain = readFile(main, `kb/${id}.md`) ? `kb/${id}.md` : findDoc(main, id);
		if (inMain) return `/read/${inMain.split("/").map(encodeURIComponent).join("/")}`;
		if (where.source === "branch") {
			const rev = typeof where.rev === "string" && /^refs\/remotes\/origin\/[\w./-]+$/.test(where.rev) && !where.rev.includes("..") ? where.rev : null;
			if (!rev || spawnSync("git", ["-C", main, "cat-file", "-e", `${rev}:kb/${id}.md`]).status !== 0) return null;
			docs.set(id, { rev });
			return `/api/doc/${id}`;
		}
		const wt = typeof where.worktree === "string" ? where.worktree : "";
		const dir = where.source === "worktree" ? heroTrees().find((t) => t === wt) : main;
		const path = dir ? join(dir, "kb", `${id}.md`) : null;
		if (!path || !inKb(dir!, path) || !readText(path)) return null;
		docs.set(id, { path, dir: dir! });
		return `/api/doc/${id}`;
	};
	/** A registered doc's text, or null; checked again, as a symlink may have moved since. */
	const text = (id: string): string | null => {
		const held = docs.get(id);
		if (held?.path) return held.dir && inKb(held.dir, held.path) ? readText(held.path) : null;
		if (held?.rev) return spawnSync("git", ["-C", main, "show", `${held.rev}:kb/${id}.md`], { encoding: "utf8" }).stdout || null;
		return null;
	};
	/** A known katy thread's exact dock tree, under any hero, only when it is a git worktree. */
	const threadTree = (thread: string): string | null => {
		if (!UUID.test(thread) || !opts.knownThread?.(thread)) return null;
		const docks = join(opts.nosediveHome ?? process.env.NOSEDIVE_USER_DIR ?? join(homedir(), ".nosedive"), "docks");
		try {
			for (const hero of readdirSync(docks, { withFileTypes: true })) {
				if (!hero.isDirectory()) continue;
				const dir = join(docks, hero.name, thread);
				if (!existsSync(dir)) continue;
				const git = spawnSync("git", ["-C", dir, "rev-parse", "--show-toplevel"], { encoding: "utf8", windowsHide: true });
				if (git.status === 0 && realpathSync(git.stdout.trim()) === realpathSync(dir)) return dir;
			}
		} catch {}
		return null;
	};
	/** `kb/<id>.md` in a known thread's registered tree, checked on every read against symlink escape. */
	const threadText = (id: string, thread: string): string | null => {
		if (!UUID.test(id)) return null;
		const dir = threadTree(thread);
		if (!dir) return null;
		const path = join(dir, "kb", `${id}.md`);
		return inKb(dir, path) ? readText(path) : null;
	};
	return { link, text, threadText };
}
