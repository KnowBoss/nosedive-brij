import { readText } from "./hero.ts";
import { findDoc, readFile } from "./read.ts";

// Katy's agent pool on `/katy` (brij-katy-and-overview-views): brij reads `katy:agents` over its katy:rpc each time the
// frame loads (it reloads itself), and shows each roster name busy or idle, with its worktree, branch, feat and dive.

/** One roster name as `/katy` shows it. */
export type PoolAgent = {
	name: string;
	busy: boolean;
	worktree: string | null;
	branch: string | null;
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
 * katy:agents' answer (`{roster:[{name,busy,worktree:{path,branch,agent,feat,dive,since}|null,activeAt}]}`) as `/katy`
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
		return [{ name, busy: Boolean(r.busy), worktree: path, branch: s(w?.branch), since: s(w?.since), activeAt: s(r.activeAt), feat: doc(w?.feat), dive: doc(w?.dive) }];
	});
}
