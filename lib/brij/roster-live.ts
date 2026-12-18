import { existsSync, type FSWatcher, watch } from "node:fs";
import { basename, isAbsolute, join } from "node:path";
import { git } from "./hero.ts";

// /katy's agent pool, live (nosedive-brij#169): brij watches the files katy keeps its roster in and, on a change, reads
// the pool again through the same katy:agents call /katy loads with, and sends it as a `roster` event on the stream brij's
// page holds; the page hands it to /katy, which redraws its pool section only. /katy's 60 s reload stays, as a backstop.
//
// Where katy keeps the roster (the katy cape's roster.ts), each written whole through a temp file renamed into place:
// - `.nosedive/local/config.yaml`: the roster's names (a hire, a fire);
// - `.nosedive/local/katy/started.json`: the names katy's agent hooks hold (busy, waiting, idle again);
// - `.nosedive/local/katy/agents.json`: who works in a work tree outside the hero (`katy:agent --worktree`);
// - a hero worktree's own git config (`<git-common-dir>/worktrees/<name>/config.worktree`): who works there.

/** At most one read of the pool, so one `roster` event, per this long: a burst of writes (a hire, a placement) is one. */
export const ROSTER_COALESCE_MS = 500;

/** Whether a change brij's watchers saw (the folder watched and the name it reported) is to katy's roster. */
export function rosterFile(where: "local" | "katy" | "worktrees", name: string | null): boolean {
	if (!name) return false;
	const n = name.replace(/\\/g, "/");
	if (where === "local") return n === "config.yaml";
	if (where === "katy") return n === "started.json" || n === "agents.json";
	// A worktree's own config, or a worktree's folder coming or going.
	return !n.includes("/") || basename(n) === "config.worktree";
}

/**
 * Coalesces pokes into reads: the first poke reads `ms` later, the pokes meanwhile (and while the read runs) fold into it
 * or into one more read `ms` after it. A read nobody is there for (`wanted` false) is skipped. A pool the same as the last
 * one sent or `seen` (a /katy load) isn't sent again.
 */
export function rosterFeed<T>(opts: { read: () => Promise<T>; send: (pool: T) => void; wanted: () => boolean; ms?: number }) {
	const ms = opts.ms ?? ROSTER_COALESCE_MS;
	let timer: NodeJS.Timeout | null = null;
	let reading = false;
	let again = false;
	let stopped = false;
	let last: string | null = null;
	const arm = () => {
		timer = setTimeout(() => void run(), ms);
		timer.unref?.();
	};
	const run = async () => {
		timer = null;
		if (stopped || !opts.wanted()) return;
		reading = true;
		try {
			const pool = await opts.read();
			const key = JSON.stringify(pool);
			if (!stopped && key !== last) {
				last = key;
				opts.send(pool);
			}
		} catch {
			// A failed read: the next change, or /katy's reload, reads it again.
		} finally {
			reading = false;
			if (again && !stopped) {
				again = false;
				arm();
			}
		}
	};
	return {
		/** A roster file changed. */
		poke: () => {
			if (stopped) return;
			if (timer || reading) {
				if (reading) again = true;
				return;
			}
			arm();
		},
		/** A /katy load read the pool itself: what its page shows, so the same pool isn't sent again. */
		seen: (pool: T) => void (last = JSON.stringify(pool)),
		stop: () => {
			stopped = true;
			if (timer) clearTimeout(timer);
			timer = null;
		},
	};
}

/**
 * Watches katy's roster files in the hero at `main` (see above), calling `poke` on each change to one. A folder that
 * isn't there, or can't be watched, is left out (its changes show on /katy's reload). Returns the watchers' closer.
 */
export function watchRoster(main: string, poke: () => void): { close: () => void } {
	const local = join(main, ".nosedive", "local");
	const common = git(main, "rev-parse", "--git-common-dir");
	const gitDir = common.ok && common.out ? (isAbsolute(common.out) ? common.out : join(main, common.out)) : join(main, ".git");
	const watchers: FSWatcher[] = [];
	let closed = false;
	let katyWatched = false;
	const add = (dir: string, where: "local" | "katy" | "worktrees", recursive = false): boolean => {
		if (closed || !existsSync(dir)) return false;
		try {
			const w = watch(dir, { persistent: false, recursive }, (_event, name) => {
				const n = name === null ? null : String(name);
				// katy's folder made after brij started (its first hold, its first outside work tree): watched from then on.
				if (where === "local" && n === "katy" && !katyWatched) katyWatched = add(join(local, "katy"), "katy");
				if (rosterFile(where, n)) poke();
			});
			w.on("error", () => w.close());
			watchers.push(w);
			return true;
		} catch {
			return false;
		}
	};
	add(local, "local");
	katyWatched = add(join(local, "katy"), "katy");
	const worktrees = join(gitDir, "worktrees");
	if (!add(worktrees, "worktrees", true) && existsSync(gitDir)) {
		// No worktree yet: git's folder is watched for its first, then (once only) the worktrees' own.
		let made = false;
		try {
			const w = watch(gitDir, { persistent: false }, (_event, name) => {
				if (made || closed || String(name) !== "worktrees") return;
				made = add(worktrees, "worktrees", true);
				if (made) {
					w.close();
					poke();
				}
			});
			w.on("error", () => w.close());
			watchers.push(w);
		} catch {}
	}
	return {
		close: () => {
			closed = true;
			for (const w of watchers) w.close();
		},
	};
}
