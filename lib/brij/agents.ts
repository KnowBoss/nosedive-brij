import { readText } from "./hero.ts";
import { findDoc, readFile } from "./read.ts";

// Katy's agent pool on `/katy` (brij-katy-and-overview-views): brij reads `katy:agents` over its katy:rpc each time the
// frame loads (it reloads itself), and shows each roster name busy or idle, with its worktree, branch, feat and dive; and,
// since katy-rpc 1.11.0, the repo and PR of work outside the hero (a cape clone, a dock) and the PR a hero worktree names;
// and what Katy gave each busy one (goal brij-pool-task): its task's description (katy-rpc 1.17.0) and brief line (1.24.0).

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
	/**
	 * What Katy gave it (katy:agents' `started`, from her agent hooks): the Agent call's description as `title` and, from
	 * katy-rpc 1.24.0, one clipped line of its brief. Null when no hook holds the name (a name `katy:agent` gave, an older
	 * Katy).
	 */
	task?: PoolTask | null;
};
/**
 * A busy agent's task: its title, one line of its brief ("" before katy-rpc 1.24.0), its subagent type and start; `set`,
 * when the task was set; `current`, whether Katy follows her messages to it (katy-rpc 1.24.0's `taskAt`): before
 * that, the task is the one it started with, which a message may have replaced since.
 */
export type PoolTask = { title: string; brief: string; type: string | null; since: string | null; set: string | null; current: boolean };

/**
 * A task's text without a leading "<agent name>:" (or " - ", " – ", " — "), as Katy often starts a description (Dan
 * Stace, 2026-12-10: "why is remy's name in here twice?").
 */
export function withoutName(text: string, name: string): string {
	const esc = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const rest = text.replace(new RegExp(`^\\s*${esc}\\s*(?::|\\s[-–—])\\s*`, "i"), "");
	return rest.trim() ? rest.trim() : text.trim();
}
/**
 * A feat or dive: its id, its doc's title (its `# ` heading) and name when brij finds it, and a link the left frame's
 * reader can open (or null: a doc only in an outside clone, or nowhere brij looks).
 */
export type PoolDoc = { id: string; name: string | null; title?: string | null; href: string | null };
/** The pool, or why brij couldn't read it. */
export type Pool = { agents: PoolAgent[]; why: null } | { agents: null; why: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const s = (v: unknown) => (typeof v === "string" && v ? v : null);

/**
 * A doc's `name:` from its frontmatter and its title, the first `# ` heading of its body: in the main checkout (its kb,
 * another root's, the repos), else the agent's worktree.
 */
function docInfo(main: string, worktree: string | null, id: string): { name: string | null; title: string | null } {
	const inMain = findDoc(main, id);
	const file = inMain ? readFile(main, inMain) : worktree ? readFile(worktree, `kb/${id}.md`) : null;
	const text = (file && readText(file)) || "";
	const fm = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
	const name = fm?.[1]?.match(/^name:[ \t]*["']?([^"'\n]+?)["']?[ \t]*$/m)?.[1] ?? null;
	const title = text.slice(fm ? fm.index! + fm[0].length : 0).match(/^#[ \t]+(.+?)[ \t#]*$/m)?.[1]?.trim() || null;
	return { name, title };
}

/**
 * katy:agents' answer (`{roster:[{name,busy,worktree:{path,branch,repo,pr,external,agent,feat,dive,since}|null,activeAt,started:{description,brief,type,since}|null}]}`) as `/katy`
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
			return { id, ...docInfo(main, path, id), href };
		};
		const pr = s(w?.pr);
		const st = r.started && typeof r.started === "object" ? r.started : null;
		const title = s(st?.description) ? withoutName(st.description, name) : null;
		const task: PoolTask | null = st && title ? { title, brief: s(st.brief) ? withoutName(st.brief, name) : "", type: s(st.type), since: s(st.since), set: s(st.taskAt) ?? s(st.since), current: s(st.taskAt) !== null } : null;
		return [{ name, busy: Boolean(r.busy), worktree: path, branch: s(w?.branch), repo: s(w?.repo), pr: pr && /^https?:\/\//.test(pr) ? pr : null, external: w?.external === true, since: s(w?.since) ?? task?.since ?? null, activeAt: s(r.activeAt), feat: doc(w?.feat), dive: doc(w?.dive), task }];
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
