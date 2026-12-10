import { readText } from "./hero.ts";
import { findDoc, readFile } from "./read.ts";

// Katy's agent pool on `/katy` (brij-katy-and-overview-views): brij reads `katy:agents` over its katy:rpc each time the
// frame loads (it reloads itself), and shows each roster name busy or idle, with its worktree, branch, feat and dive; and,
// since katy-rpc 1.11.0, the repo and PR of work outside the hero (a cape clone, a dock) and the PR a hero worktree names.

/** One roster name as `/katy` shows it. */
export type PoolAgent = {
	name: string;
	busy: boolean;
	worktree: string | null;
	branch: string | null;
	/** The work tree's repo (its origin URL) when it is outside the hero, else null. */
	repo: string | null;
	/** The pull request its work goes to (an http(s) URL), when katy named one. */
	pr: string | null;
	/** Outside the hero: a cape clone, a dock, any git work tree katy:agent recorded. */
	external: boolean;
	since: string | null;
	activeAt: string | null;
	feat: PoolDoc | null;
	dive: PoolDoc | null;
};
/** A feat or dive: its id, its doc's name when brij finds it, and a link the left frame can open (or null). */
export type PoolDoc = { id: string; name: string | null; href: string | null };
/** The pool, or why brij couldn't read it. */
export type Pool = { agents: PoolAgent[]; why: null } | { agents: null; why: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const s = (v: unknown) => (typeof v === "string" && v ? v : null);

/** A doc's `name:` from its frontmatter: in the main checkout (its kb, another root's, the repos), else the agent's worktree. */
function docName(main: string, worktree: string | null, id: string): string | null {
	const inMain = findDoc(main, id);
	const file = inMain ? readFile(main, inMain) : worktree ? readFile(worktree, `kb/${id}.md`) : null;
	const fm = (file && readText(file)?.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1]) || "";
	return fm.match(/^name:[ \t]*["']?([^"'\n]+?)["']?[ \t]*$/m)?.[1] ?? null;
}

/**
 * katy:agents' answer (`{roster:[{name,busy,worktree:{path,branch,repo,pr,external,agent,feat,dive,since}|null,activeAt}]}`) as `/katy`
 * shows it, in katy's order (busy first, the most recently active at the top). `link` gives a feat's or dive's URL.
 */
export function poolView(main: string, raw: Record<string, unknown>, link: (id: string, where: { source?: unknown; worktree?: unknown }) => string | null = () => null): PoolAgent[] {
	const roster = Array.isArray(raw.roster) ? raw.roster : [];
	return roster.flatMap((r: any): PoolAgent[] => {
		const name = s(r?.name);
		if (!name) return [];
		const w = r.worktree && typeof r.worktree === "object" ? r.worktree : null;
		const path = s(w?.path);
		const doc = (v: unknown): PoolDoc | null => {
			const id = s(v);
			if (!id || !UUID.test(id)) return null;
			let href: string | null = null;
			try {
				href = link(id, { source: "worktree", worktree: path ?? "" });
			} catch {}
			return { id, name: docName(main, path, id), href };
		};
		const pr = s(w?.pr);
		return [{ name, busy: Boolean(r.busy), worktree: path, branch: s(w?.branch), repo: s(w?.repo), pr: pr && /^https?:\/\//.test(pr) ? pr : null, external: w?.external === true, since: s(w?.since), activeAt: s(r.activeAt), feat: doc(w?.feat), dive: doc(w?.dive) }];
	});
}

/** A repo's short name from its origin URL: `owner/name` for a GitHub-style URL (ssh or https), else the URL. */
export function repoName(url: string): string {
	const m = /^(?:[\w.-]+@[\w.-]+:|(?:https?|ssh|git):\/\/(?:[^@/]+@)?[^/]+\/)([^/]+\/[^/]+?)(?:\.git)?\/?$/.exec(url);
	return m?.[1] ?? url;
}

/** A PR's short label: `#16` for a `/pull/16` URL, else the URL. */
export function prLabel(url: string): string {
	const n = /\/pull\/(\d+)(?:[/?#].*)?$/.exec(url)?.[1];
	return n ? `#${n}` : url;
}

/** A roster name: lowercase `first-last`, as katy takes it. */
export const AGENT_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)+$/;
const FIRST = ["ada", "milo", "iris", "otto", "nell", "felix", "june", "hugo", "mira", "theo", "cora", "ezra", "lena", "jasper", "ruby", "silas", "vera", "arlo", "maud", "rhys", "tess", "nico", "elsa", "bram", "ines", "leon", "wren", "oscar", "pia", "joel"];
const LAST = ["voss", "hart", "quill", "marsh", "keane", "lund", "pryce", "rowe", "stroud", "vance", "wilde", "ashby", "brandt", "colt", "drake", "ellery", "frost", "garnet", "holm", "ivers", "lark", "moss", "north", "penn", "reyes", "sloane", "thorne", "vale", "wynn", "yates"];

/**
 * A first-last name not on the roster, for /katy's Hire field (the pilot may edit it, or clear it for katy to pick). The
 * same roster gives the same suggestion, so the field doesn't change under the pilot on each reload.
 */
export function suggestName(taken: Iterable<string>, pick?: (n: number) => number): string {
	const used = new Set(taken);
	if (!pick) {
		let h = 2166136261;
		for (const ch of [...used].sort().join(",")) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
		pick = (n) => { h = Math.imul(h ^ 0x9e3779b9, 16777619) >>> 0; return h % n; };
	}
	for (let i = 0; i < 100; i++) {
		const n = `${FIRST[pick(FIRST.length)]}-${LAST[pick(LAST.length)]}`;
		if (!used.has(n)) return n;
	}
	for (const f of FIRST) for (const l of LAST) if (!used.has(`${f}-${l}`)) return `${f}-${l}`;
	return "";
}
