import { git, readText } from "./hero.ts";
import { findDoc, readFile } from "./read.ts";

// Ready for review (goal brij-land-on-review, nosedive-dev 01a25b7e; Dan Stace, 2026-12-08: "we can put a land button on
// the agent card and cycle it to the top when it asks permission to land"): a worktree whose dive is ready carries
// `nosedive.ready` in its own git config (worktree scope): "<dive id> <sha>", the HEAD the pilot reviews (or "<sha>" alone).
// katy writes it (`katy:ready <worktree>`, a katy change this repo doesn't hold); brij only reads it. Ready is not an
// approval: the pilot's Land is, page-only, for that sha.

export type Ready = {
	worktree: string;
	branch: string | null;
	/** The dive the worktree is ready to land, by id and doc name, when the mark names one. */
	dive: { id: string; name: string | null } | null;
	/** The commit marked ready, and the worktree's HEAD now: they differ once it changed since review. */
	sha: string;
	head: string | null;
	changed: boolean;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHA = /^[0-9a-f]{7,40}$/;

/** A `nosedive.ready` value: "<dive id> <sha>" or "<sha>"; null when it is neither. */
export function parseReady(value: string): { dive: string | null; sha: string } | null {
	const parts = value.trim().split(/\s+/);
	if (parts.length === 2 && UUID.test(parts[0]!) && SHA.test(parts[1]!)) return { dive: parts[0]!, sha: parts[1]! };
	if (parts.length === 1 && SHA.test(parts[0]!)) return { dive: null, sha: parts[0]! };
	return null;
}

/** A dive doc's `name:`, from the main checkout (kb or another root) or the worktree's own kb. */
function diveName(main: string, worktree: string, id: string): string | null {
	const inMain = findDoc(main, id);
	const file = inMain ? readFile(main, inMain) : readFile(worktree, `kb/${id}.md`);
	const fm = (file && readText(file)?.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1]) || "";
	return fm.match(/^name:[ \t]*["']?([^"'\n]+?)["']?[ \t]*$/m)?.[1] ?? null;
}

/** One worktree's ready mark, with its HEAD now; null when it isn't marked. */
export function readyOf(main: string, worktree: string, branch: string | null = null): Ready | null {
	const v = git(worktree, "config", "--worktree", "--get", "nosedive.ready");
	const mark = v.ok ? parseReady(v.out) : null;
	if (!mark) return null;
	const h = git(worktree, "rev-parse", "HEAD");
	const head = h.ok ? h.out : null;
	return {
		worktree,
		branch,
		dive: mark.dive ? { id: mark.dive, name: diveName(main, worktree, mark.dive) } : null,
		sha: mark.sha,
		head,
		changed: !head || !(head === mark.sha || (mark.sha.length < 40 && head.startsWith(mark.sha))),
	};
}

/** The hero's worktrees marked ready for review (the main checkout never is: katy never lands there). */
export function readyDives(main: string, worktrees: { path: string; branch: string | null }[]): Ready[] {
	return worktrees.filter((w) => w.path !== main).flatMap((w) => {
		const r = readyOf(main, w.path, w.branch);
		return r ? [r] : [];
	});
}

/** The pilot's Land, as brij holds it (in memory only: a restored record is never honoured). */
export type LandRecord = { dive: string | null; sha: string; worktree: string; by: string; at: string; via: "card" };

/**
 * The message brij sends Katy for a Land: the pilot's line, and the instruction (who lands, where, at which commit, and
 * that a moved HEAD is no approval).
 */
export function landRequest(r: { worktree: string; branch: string | null; dive: { id: string; name: string | null } | null; sha: string }): { text: string; instruction: string } {
	const what = r.dive ? `${r.dive.name ?? r.dive.id}` : r.branch ?? r.worktree.split("/").pop() ?? r.worktree;
	const text = `Land ${what} at ${r.sha.slice(0, 7)}: I reviewed its diff`;
	const instruction = [
		"Land, from the pilot's Land button on brij's Ready for review card. This is the pilot's word to land, for this commit only.",
		`- Worktree: ${r.worktree}${r.branch ? ` (branch ${r.branch})` : ""}`,
		...(r.dive ? [`- Dive: ${r.dive.id}${r.dive.name ? ` (${r.dive.name})` : ""}`] : []),
		`- Reviewed commit: ${r.sha}`,
		"Resume the subagent that holds this worktree with \"land\" (or start one for its roster name, briefed to read the dive's turns, fast-forward the home and land). Katy never runs nosedive land herself.",
		"If the worktree's HEAD is no longer the reviewed commit, don't land: say so in this thread; the pilot reviews again.",
		"Then say in this thread how the land went, with the closing turn written and the dive dropped.",
	].join("\n");
	return { text, instruction };
}

/** The reviewed commit is still the worktree's HEAD (a land of anything else is no approval). */
export function stillAt(worktree: string, sha: string): boolean {
	const h = git(worktree, "rev-parse", "HEAD");
	return h.ok && (h.out === sha || (sha.length < 40 && h.out.startsWith(sha)));
}

