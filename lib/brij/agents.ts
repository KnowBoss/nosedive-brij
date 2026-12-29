import { isHero } from "./hero-mode.ts";
import { readText } from "./hero.ts";
import { findDoc, readFile } from "./read.ts";

// Katy's agent pool on `/katy`: brij reads `katy:agents` over its katy:rpc each time the
// frame loads (it reloads itself), and shows each roster name busy or idle, with its worktree, branch, feat and dive; and,
// since katy-rpc 1.11.0, the repo and PR of work outside the hero (a cape clone, a dock) and the PR a hero worktree names;
// and what Katy gave each busy one: its task's description (katy-rpc 1.17.0) and brief line (1.24.0); and what a busy
// one waits on, or an idle one's wait that went stale (1.27.5); and a seat a katydid local job holds, with the job's
// thread and harness (1.30.0).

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
	 * What Katy gave it (katy:agents' `started`, from Katy's agent hooks): the Agent call's description as `title` and, from
	 * katy-rpc 1.24.0, one clipped line of its brief. Null when no hook holds the name (a name `katy:agent` gave, an older
	 * Katy).
	 */
	task?: PoolTask | null;
	/**
	 * Its approval card has waited over 2 minutes (the card's id and since when); in Tidy katy fills a free
	 * slot meanwhile. Null or absent otherwise, and from a katy that doesn't send it.
	 */
	blocked?: { card: string; since: string } | null;
	/**
	 * katy-rpc 1.27.5 (nosedive-katy#200): a busy agent waiting on background work of its own (a VM booting, a CI run it
	 * watches), what and since when; katy still counts it busy. Null or absent otherwise, and from an older katy.
	 */
	waiting?: PoolWait | null;
	/** An idle agent whose wait went stale within the last day (katy's timeout turned it idle at `at`). */
	staleWait?: (PoolWait & { at: string }) | null;
};
/** What an agent waits on, and since when. */
export type PoolWait = { what: string; since: string };
/**
 * A busy agent's task: its title, one line of its brief ("" before katy-rpc 1.24.0), its subagent type and start; and,
 * when a katydid local job holds the seat (katy-rpc 1.30.0, `type: "katydid-job"`), the job's id, brij thread and harness.
 */
export type PoolTask = { title: string; brief: string; type: string | null; since: string | null; job?: PoolJob | null };
/** The katydid local job a seat is held for: its id, the brij thread its lines go to (null for none) and its harness. */
export type PoolJob = { id: string; thread: string | null; harness: string | null };
/** katy:agents' `started.type` for a seat a katydid local job holds. */
export const JOB_HOLD = "katydid-job";
const THREAD_ID = /^[A-Za-z0-9_.:-]{1,80}$/;
/**
 * A feat or dive: its id, its doc's title (its `# ` heading) and name when brij finds it, and a link the left frame's
 * reader can open (or null: a doc only in an outside clone, or nowhere brij looks).
 */
export type PoolDoc = { id: string; name: string | null; title?: string | null; href: string | null };
/**
 * The pool, or why brij couldn't read it. `full` is katy:agents' own (katy-rpc 1.26.38: every roster name busy, so the
 * next subagent katy starts gets none); absent from an older katy, see `rosterFull`. `limit` is katy:agents' own too:
 * "hard" holds a new subagent back while the roster is full, "soft" still starts it, only without a roster name.
 */
export type Pool = { agents: PoolAgent[]; why: null; full?: boolean; limit?: string } | { agents: null; why: string };

/** katy:agents' `full` when it says, else (an older katy) every name on a non-empty roster busy, as katy computes it. */
export function rosterFull(pool: Pool): boolean {
	if (!pool.agents?.length) return false;
	return typeof pool.full === "boolean" ? pool.full : pool.agents.every((a) => a.busy);
}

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
 * katy:agents' answer (`{roster:[{name,busy,worktree:{path,branch,repo,pr,external,agent,feat,dive,since}|null,activeAt,started:{description,brief,type,since}|null,blocked,waiting:{what,since}|null,staleWait:{what,since,at}|null}]}`) as `/katy`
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
		const title = s(st?.description)?.trim();
		const jobRaw = st?.type === JOB_HOLD && st.job && typeof st.job === "object" ? st.job : null;
		const jobId = s(jobRaw?.id);
		const jobThread = s(jobRaw?.thread);
		const job: PoolJob | null = jobRaw && jobId ? { id: jobId, thread: jobThread && THREAD_ID.test(jobThread) ? jobThread : null, harness: s(jobRaw.harness) } : null;
		const task: PoolTask | null = st && title ? { title, brief: s(st.brief)?.trim() ?? "", type: s(st.type), since: s(st.since), ...(job ? { job } : {}) } : null;
		const busy = Boolean(r.busy);
		const waitOf = (v: unknown): PoolWait | null => {
			const o = v && typeof v === "object" ? (v as Record<string, unknown>) : null;
			const what = s(o?.what)?.trim();
			const since = s(o?.since);
			return what && since ? { what, since } : null;
		};
		const waiting = busy ? waitOf(r.waiting) : null;
		const stale = busy ? null : waitOf(r.staleWait);
		const staleAt = s(r.staleWait?.at);
		return [{ name, busy, worktree: path, branch: s(w?.branch), repo: s(w?.repo), pr: pr && /^https?:\/\//.test(pr) ? pr : null, external: w?.external === true, since: s(w?.since) ?? task?.since ?? null, activeAt: s(r.activeAt), feat: doc(w?.feat), dive: doc(w?.dive), task , blocked: r.blocked && typeof r.blocked === "object" && s(r.blocked.card) && s(r.blocked.since) ? { card: s(r.blocked.card)!, since: s(r.blocked.since)! } : null, waiting, staleWait: stale && staleAt ? { ...stale, at: staleAt } : null }];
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

/**
 * Why /katy's Find work for idle agents is off, or null when it can ask: katy serving brij, and a free roster slot (an
 * idle name on the roster).
 */
export function findWorkWhy(serving: boolean, pool: Pool): string | null {
	if (!serving) return "Katy isn't serving brij yet";
	if (!pool.agents) return "brij couldn't read Katy's agent pool";
	if (!pool.agents.length) return "Katy's roster is empty: hire an agent first";
	if (!pool.agents.some((a) => !a.busy)) return "Every agent is busy: no free roster slot";
	return null;
}

/** An effort's name as the page sends it to brij (`hero` for none, or an older page's `main`). */
export const EFFORT_NAME = /^(hero|main|[a-z0-9][a-z0-9-]{0,39})$/;

/** One of find work's categories, as katy:find-work-categories lists them. */
export type FindWorkCategory = { key: string; label?: string; hint?: string };

/**
 * The find-work request /katy's Find work for idle agents sends: every idle roster name (`idle`, and the first as
 * `agent`; findWorkWho picks which katy hears), Your pick (`pick`) when the effort offers it, else its first category, the
 * focused effort (`hero` for none, sent to katy as the name it knows), and a hint saying it is to fill the idle roster slots, naming them. katy clips a hint
 * at 300.
 */
export function findWorkIdle(agents: PoolAgent[], effort: string, categories: FindWorkCategory[]): { agent: string; category: string; effort: string; hint: string; idle: string[] } | { why: string } {
	const idle = agents.filter((a) => !a.busy).map((a) => a.name);
	if (!idle.length) return { why: "every agent is busy: no free roster slot" };
	const chosen = categories.find((c) => c.key === "pick") ?? categories[0];
	if (!chosen?.key) return { why: "katy offers no find-work category here" };
	const where = isHero(effort) ? "on the hero's trunk (no effort)" : `related to the ${effort} effort`;
	const note = `Fill the idle roster slots: find work ${where} for each idle agent (${idle.join(", ")}).`;
	const hint = (chosen.hint ? `${note} ${chosen.hint}` : note).slice(0, 300);
	return { agent: idle[0]!, category: chosen.key, effort, hint, idle };
}

/** katy-rpc 1.26.11: find-work takes `agents` (every idle roster name, one thread for them all) in place of `agent`. */
export const FIND_WORK_AGENTS: [number, number, number] = [1, 26, 11];

/**
 * Who a find-work request names, for the katy brij talks to: every idle agent as `agents` when katy takes them
 * (`agents` true, katy-rpc 1.26.11), else the first idle agent as `agent`, as before.
 */
export function findWorkWho(ask: { agent: string; idle: string[] }, agents: boolean): { agent: string } | { agents: string[] } {
	return agents ? { agents: [...ask.idle] } : { agent: ask.agent };
}
