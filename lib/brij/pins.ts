import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { git } from "./hero.ts";

// Where each cape's pin really is (#113): a hero wears a cape as a link with `ref: main` and a pinned `commit`, so /hero
// showing the ref alone reads "main" when the pin is behind main, or off it (a PR head, a preview build). brij reads the
// cape's cached mirror, the one nosedive fetches (dock, jump), never the network: a page load stays offline and fast.

// ---- the mirror: nosedive-core's cache, as core lays it out
//
// Provisional: a copy of core's private layout (its `remoteKey`, `cachePath` and legacy `cache/<repo id>.git`), as core
// has no action that prints a repo's mirror path yet (KnowBoss/nosedive-core#61). Drop this copy for that action once it
// exists: until then a change to core's layout leaves every pin on /hero "unchecked", never a wrong flag.

const URL_SHAPED = /^[a-z][a-z0-9+.-]*:\/\/|^git@/i;
const AZURE = [/^dev\.azure\.com\/([^/]+)\/([^/]+)\/_git\/([^/]+)$/i, /^ssh\.dev\.azure\.com\/v3\/([^/]+)\/([^/]+)\/([^/]+)$/i, /^vs-ssh\.visualstudio\.com\/v3\/([^/]+)\/([^/]+)\/([^/]+)$/i];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AZURE_LEGACY = /^([^/.]+)\.visualstudio\.com\/(?:defaultcollection\/)?([^/]+)\/_git\/([^/]+)$/i;

/** nosedive's own folder for the user: `NOSEDIVE_USER_DIR`, else `~/.nosedive` (as core has it). */
export const userDir = (env: NodeJS.ProcessEnv = process.env) => env.NOSEDIVE_USER_DIR || join(homedir(), ".nosedive");

/** A remote's cache key, as core's `remoteKey`/`cacheKey` make it: `host/path`, no scheme, user, port or `.git`. */
export function cacheKey(remote: string): string {
	const one = (url: string) => {
		let text = url.trim().replace(/\\/g, "/").replace(/\/+$/, "").replace(/\.git$/i, "");
		const parts = /^[a-z][a-z0-9+.-]*:\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.*)$/i.exec(text) ?? /^(?:[^@/]+@)?([^:/]{2,}):(?!\/\/)(.*)$/.exec(text);
		if (parts) text = `${parts[1]!.toLowerCase()}/${parts[2]!.replace(/^\/+/, "")}`;
		const az = AZURE.map((shape) => shape.exec(text)).find(Boolean) ?? AZURE_LEGACY.exec(text);
		if (az) text = `dev.azure.com/${az.slice(1, 4).join("/")}`.toLowerCase();
		return text;
	};
	if (URL_SHAPED.test(remote)) return one(remote);
	const key = one(resolve(remote));
	return process.platform === "win32" ? key.toLowerCase() : key;
}

/**
 * A repo's mirror in nosedive's cache, where core's dock and jump fetch it: `<user dir>/cache/<host>/<sha256(key)[:16]>.git`
 * (`_local` for a path, `_other` for an odd host), or the legacy `cache/<repo id>.git` core still uses until it moves it.
 * `origin` is the repo doc's `meta.remotes.origin`, a relative one resolved against the hero. Null when neither exists.
 */
export function mirrorOf(origin: string, main: string, id: string | null = null, env: NodeJS.ProcessEnv = process.env): string | null {
	const remote = URL_SHAPED.test(origin) || isAbsolute(origin) ? origin : resolve(main, origin);
	const key = cacheKey(remote);
	const host = key.slice(0, Math.max(key.indexOf("/"), 0));
	const group = !URL_SHAPED.test(remote) ? "_local" : /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(host) ? host : "_other";
	const keyed = join(userDir(env), "cache", group, `${createHash("sha256").update(key).digest("hex").slice(0, 16)}.git`);
	if (existsSync(keyed)) return keyed;
	// The id comes from a repo doc: only a uuid names a legacy cache, so no id can reach outside `cache/`.
	const legacy = id && UUID.test(id) ? join(userDir(env), "cache", `${id}.git`) : null;
	return legacy && existsSync(legacy) ? legacy : null;
}

// ---- the pin against the mirror's ref

/** Where a pin is: main's tip, N commits behind it, or off it (with the mirror's branches whose tip it is). */
export type Pin = { at: "tip" } | { at: "behind"; behind: number } | { at: "off"; branches: string[] };

const bare = (dir: string, ...args: string[]) => {
	const r = spawnSync("git", ["--git-dir", dir, ...args], { encoding: "utf8", windowsHide: true });
	return { ok: r.status === 0, code: r.status, out: (r.stdout ?? "").trim() };
};
const mtime = (file: string) => {
	try {
		return statSync(file).mtimeMs;
	} catch {
		return 0;
	}
};

// Answers by mirror, ref, pin and the mirror's fetch stamps, so a page load asks git only after a fetch moved something.
const pins = new Map<string, Pin | null>();

/**
 * Where `commit` is against the mirror's `origin/<ref>`: null when the mirror lacks either, or git fails (unchecked, never a guess).
 * Behind counts `rev-list <pin>..origin/<ref>`; off main is a pin `merge-base --is-ancestor` refuses.
 */
export function pinOf(mirror: string, ref: string, commit: string): Pin | null {
	const stamp = [join(mirror, "FETCH_HEAD"), join(mirror, "packed-refs"), join(mirror, "refs", "remotes", "origin", ref)].map(mtime).join(",");
	const key = `${mirror}\0${ref}\0${commit}\0${stamp}`;
	if (pins.has(key)) return pins.get(key)!;
	const pin = (() => {
		// `--end-of-options` (git >= 2.43 for rev-parse): a ref or commit read from the hero is never taken as an option.
		const tip = bare(mirror, "rev-parse", "--verify", "-q", "--end-of-options", `refs/remotes/origin/${ref}^{commit}`);
		const at = bare(mirror, "rev-parse", "--verify", "-q", "--end-of-options", `${commit}^{commit}`);
		if (!tip.ok || !at.ok) return null;
		if (tip.out === at.out) return { at: "tip" } as const;
		// `--is-ancestor` exits 0 (an ancestor) or 1 (not one); anything else is git failing, which proves nothing: no flag.
		const ancestor = bare(mirror, "merge-base", "--is-ancestor", at.out, tip.out).code;
		if (ancestor === 0) {
			const n = Number(bare(mirror, "rev-list", "--count", `${at.out}..${tip.out}`).out);
			return Number.isInteger(n) && n > 0 ? ({ at: "behind", behind: n } as const) : null;
		}
		if (ancestor !== 1) return null;
		const heads = bare(mirror, "for-each-ref", "--points-at", at.out, "--format=%(refname:strip=3)", "refs/remotes/origin");
		return { at: "off", branches: heads.ok ? heads.out.split("\n").filter((b) => b && b !== ref && b !== "HEAD") : [] } as const;
	})();
	if (pins.size > 200) pins.clear();
	pins.set(key, pin);
	return pin;
}

// ---- the brij that runs

/** What a checkout serves: its branch (null when detached), full sha and origin; null when `dir` isn't a checkout's top. */
export function servingOf(dir: string): { branch: string | null; sha: string; origin: string } | null {
	const top = git(dir, "rev-parse", "--show-toplevel");
	if (!top.ok || resolve(top.out) !== resolve(dir)) return null;
	const sha = git(dir, "rev-parse", "HEAD");
	const origin = git(dir, "remote", "get-url", "origin");
	if (!sha.ok || !origin.ok || !origin.out) return null;
	const b = git(dir, "symbolic-ref", "-q", "--short", "HEAD");
	return { branch: b.ok && b.out ? b.out : null, sha: sha.out, origin: origin.out };
}

// ---- links

/** A commit's web page on its repo's host (GitHub, Azure DevOps), or null. */
export function commitUrl(origin: string | null, sha: string): string | null {
	const web = webOf(origin);
	return web ? `${web.base}/commit/${sha}` : null;
}

/** GitHub's PR search for the PRs holding a commit: a link only, never fetched; null off GitHub. */
export function prSearchUrl(origin: string | null, sha: string): string | null {
	const web = webOf(origin);
	return web?.host === "github" ? `${web.base}/pulls?q=${encodeURIComponent(`is:pr ${sha}`)}` : null;
}

function webOf(origin: string | null): { host: "github" | "azure"; base: string } | null {
	if (!origin || !URL_SHAPED.test(origin)) return null;
	const key = cacheKey(origin);
	const gh = /^github\.com\/([^/]+)\/([^/]+)$/.exec(key);
	if (gh) return { host: "github", base: `https://github.com/${gh[1]}/${gh[2]}` };
	const az = /^dev\.azure\.com\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(key);
	return az ? { host: "azure", base: `https://dev.azure.com/${az[1]}/${az[2]}/_git/${az[3]}` } : null;
}
