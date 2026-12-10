import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { git } from "./hero.ts";
import type { HeroCape } from "./home.ts";

// The capes the hero wears, for `/brij` (Dan Stace, 2026-12-10: "can /brij show an overview of all the worn capes? would
// like to be able to see when i am on a non-main pin of brij itself, for example"): each cape's pin (ref and commit) against
// its repo's main. The tip comes from `git ls-remote` (5 s, cached by the caller), else the cape's cached clone under
// `.nosedive/capes/src/<repo id>` (as of its last fetch); how far ahead or behind, from that clone when it has both commits.
// Offline, it says only what the pin is.

/** Where a cape's pin stands against its repo's main. */
export type CapeState =
	| { kind: "tip" }
	| { kind: "behind" | "ahead" | "diverged"; behind: number | null; ahead: number | null }
	| { kind: "unknown"; why: string };
export type CapeRow = {
	name: string;
	path: string;
	ref: string | null;
	commit: string | null;
	origin: string | null;
	/** main's tip and where it came from: the remote (ls-remote) or the cached clone (as of its last fetch). */
	tip: { sha: string; from: "remote" | "cache" } | null;
	state: CapeState;
	/** The pin is not main: a branch, a tag or a commit of its own. */
	offMain: boolean;
	/** A link to the pinned commit, or to the compare between the pin and main's tip (GitHub only). */
	href: string | null;
};

/** `git ls-remote <url> refs/heads/main` (5 s): main's tip, or null (offline, no access, no main). */
export function lsRemoteMain(url: string, timeout = 5000): Promise<string | null> {
	return new Promise((done) => {
		execFile("git", ["ls-remote", url, "refs/heads/main"], { timeout, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? "ssh -o BatchMode=yes" } }, (e, out) => {
			done(e ? null : (/^([0-9a-f]{40})\s+refs\/heads\/main$/m.exec(String(out))?.[1] ?? null));
		});
	});
}

/** A GitHub repo's web URL from its origin, or null. */
function github(origin: string | null): string | null {
	const m = origin ? /^(?:git@github\.com:|(?:https?|ssh):\/\/(?:[^@/]+@)?github\.com\/)([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(origin) : null;
	return m ? `https://github.com/${m[1]}/${m[2]}` : null;
}

/** One cape's row: its pin against main's tip (`remoteTip` from ls-remote, else the cached clone's origin/main). */
export function capeRow(main: string, cape: HeroCape, remoteTip: string | null | undefined): CapeRow {
	const clone = cape.id ? join(main, ".nosedive", "capes", "src", cape.id) : null;
	const cached = clone && existsSync(clone) ? git(clone, "rev-parse", "-q", "--verify", "refs/remotes/origin/main^{commit}") : null;
	const tip = remoteTip ? { sha: remoteTip, from: "remote" as const } : cached?.ok && cached.out ? { sha: cached.out, from: "cache" as const } : null;
	const offMain = Boolean(cape.ref && cape.ref !== "main");
	let state: CapeState;
	if (!cape.commit) state = { kind: "unknown", why: "no commit pinned (a local cape)" };
	else if (!tip) state = { kind: "unknown", why: cape.origin ? "main's tip unknown (offline?)" : "no origin" };
	else if (tip.sha === cape.commit) state = { kind: "tip" };
	else {
		const counts = clone && existsSync(clone) ? git(clone, "rev-list", "--left-right", "--count", `${cape.commit}...${tip.sha}`) : null;
		const m = counts?.ok ? /^(\d+)\s+(\d+)$/.exec(counts.out) : null;
		const ahead = m ? Number(m[1]) : null;
		const behind = m ? Number(m[2]) : null;
		state = { kind: !m || (ahead && behind) ? "diverged" : ahead ? "ahead" : "behind", behind, ahead };
	}
	const gh = github(cape.origin);
	const href = !gh || !cape.commit ? null : tip && tip.sha !== cape.commit ? (state.kind === "ahead" ? `${gh}/compare/${tip.sha}...${cape.commit}` : `${gh}/compare/${cape.commit}...${tip.sha}`) : `${gh}/commit/${cape.commit}`;
	return { name: cape.name, path: cape.path, ref: cape.ref, commit: cape.commit, origin: cape.origin, tip, state, offMain, href };
}
