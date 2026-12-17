import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { readText } from "./hero.ts";
import { frontOf, heroRoot, linkFields, top } from "./home.ts";

// Restart notices: a hero pins its capes in its root's `.cape` links (`ref`, `commit`), and a teammate's brij and its
// katy:rpc run whatever their checkout was seeded with when they started. When the hero's trunk (origin's) pins a katy
// or brij commit other than the one running, brij says which cape moved and what gets it: `git pull` when the checkout's
// own pin is behind, `nosedive seed` when the build is, then a restart of brij (which starts its katy:rpc again).
// All of it reads git in the background (one fetch of the trunk at most every 10 minutes), never on a request.

/** The capes brij watches the pins of: its own and the katy it runs a katy:rpc of. */
export const WATCHED = ["katy", "brij"] as const;

/** What a pilot does to get a newer pin: bring in the trunk, rebuild the capes, restart brij. */
export type Step = "pull" | "seed" | "restart";

/** One watched cape whose trunk pin is not what runs. */
export type PinChange = {
	cape: string;
	/** The commit running now (brij's at its start, katy:rpc's when it said ready). */
	running: string;
	/** The commit the trunk's root pins. */
	trunk: string;
	/** The commit the checkout's own root pins, and the newest build's (`.nosedive/capes/manifest.json`); null with none. */
	local: string | null;
	built: string | null;
	/** How many commits from `running` to `trunk`, when the cape's clone has both; else null. */
	commits: number | null;
	steps: Step[];
};
export type PinNotice = {
	/** The trunk read, as a remote-tracking ref's short name (`origin/main`). */
	trunk: string;
	/** The checkout's branch (null when detached): `git pull` brings the trunk in only on the trunk's own branch. */
	branch: string | null;
	capes: PinChange[];
	/** The watched capes that are current (their trunk pin is what runs). */
	current: string[];
	/** The steps of all the changed capes, in order. */
	steps: Step[];
	checked: string;
};

type Run = { ok: boolean; code: number | null; out: string };
/** git, asynchronously (brij's requests never wait on it), with no prompt for credentials: a fetch that needs one fails. */
export function gitAsync(cwd: string, args: string[], timeoutMs = 60_000): Promise<Run> {
	return new Promise((done) => {
		execFile("git", ["-C", cwd, ...args], { encoding: "utf8", windowsHide: true, timeout: timeoutMs, maxBuffer: 8 << 20, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" } }, (e, stdout) => {
			const code = e ? (typeof (e as { code?: unknown }).code === "number" ? ((e as { code: number }).code) : null) : 0;
			done({ ok: !e, code, out: String(stdout ?? "").trim() });
		});
	});
}

/** A commit name a pin may carry: a short or full lowercase hex sha (so git never reads a pin as an option or a range). */
const SHA = /^[0-9a-f]{7,40}$/;

/**
 * The `.cape` links of a root doc that pin a commit, keyed by the linked repo doc's id (its file name without `.md`).
 * A pin whose `commit` is not a hex sha is ignored: it reaches git's argv, where a `-`-led value would be an option.
 */
export function rootPins(rootText: string | null): Map<string, { ref: string | null; commit: string }> {
	const pins = new Map<string, { ref: string | null; commit: string }>();
	for (const l of linkFields(frontOf(rootText))) {
		if (!/(^|\.)cape$/.test(l.fields.rel ?? "") || !l.fields.commit || !SHA.test(l.fields.commit)) continue;
		pins.set(basename(l.key).replace(/\.md$/, ""), { ref: l.fields.ref ?? null, commit: l.fields.commit });
	}
	return pins;
}

/** A cape's newest build in `.nosedive/capes/manifest.json`: its commit and the clone (or local source) it was built from. */
export type Build = { cape: string; repo: string | null; commit: string | null; dir: string | null };
/** One build `.nosedive/capes/manifest.json` records, as brij reads it. */
export type ManifestBuild = { shortName?: string; repo?: string; commit?: string; source?: string; builtAt?: string };

/** The builds `.nosedive/capes/manifest.json` records, oldest first; none when it is missing or not a list. */
export function manifestBuilds(main: string): ManifestBuild[] {
	try {
		const builds = JSON.parse(readFileSync(join(main, ".nosedive", "capes", "manifest.json"), "utf8"));
		if (!Array.isArray(builds)) return [];
		return builds.filter((b): b is ManifestBuild => Boolean(b) && typeof b === "object").sort((a, b) => String(a.builtAt).localeCompare(String(b.builtAt)));
	} catch {
		return [];
	}
}

/** Where a build was built from: a local cape's `source`, else its clone under `.nosedive/capes/src/<repo>`. */
export const buildDir = (main: string, b: ManifestBuild): string | null => b.source ?? (b.repo ? join(main, ".nosedive", "capes", "src", b.repo) : null);

export function newestBuilds(main: string): Map<string, Build> {
	const out = new Map<string, Build>();
	for (const b of manifestBuilds(main)) {
		if (typeof b.shortName !== "string") continue;
		out.set(b.shortName, { cape: b.shortName, repo: b.repo ?? null, commit: b.commit ?? null, dir: buildDir(main, b) });
	}
	return out;
}

/** The cape a pinned repo doc is: the manifest's short name for its repo, else the repo doc's `name`. */
function capeOf(main: string, repo: string, builds: Map<string, Build>): string | null {
	for (const b of builds.values()) if (b.repo === repo) return b.cape;
	return top(frontOf(readText(join(main, ".nosedive", "repos", `${repo}.md`))), "name");
}

/** Whether two commit names are the same commit: equal, or one a prefix of the other (a short sha). */
export const sameCommit = (a: string | null | undefined, b: string | null | undefined): boolean => Boolean(a && b && a.length >= 7 && b.length >= 7 && (a.startsWith(b) || b.startsWith(a)));

/** The trunk on origin: origin/HEAD's branch, else `main` (as katy reads it). */
export async function trunkOf(main: string): Promise<string> {
	const r = await gitAsync(main, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]);
	return (r.ok && r.out.replace(/^origin\//, "")) || "main";
}

/** Fetches the trunk from origin into its remote-tracking ref, quietly; false when it can't (offline, no origin, no access). */
export async function fetchTrunk(main: string, trunk: string): Promise<boolean> {
	return (await gitAsync(main, ["fetch", "--quiet", "--no-tags", "--no-write-fetch-head", "origin", `+refs/heads/${trunk}:refs/remotes/origin/${trunk}`], 120_000)).ok;
}

/**
 * What the trunk's pins mean for this brij: each watched cape whose `origin/<trunk>` pin is not what runs (`running`,
 * keyed by cape; a cape with no running commit is skipped), with the steps that get it; null when nothing moved (or
 * the trunk can't be read). A trunk pin the running commit already contains (a checkout ahead of the trunk) is no change.
 */
export async function pinNotice(main: string, running: Record<string, string | null | undefined>, o: { trunk?: string; now?: () => Date } = {}): Promise<PinNotice | null> {
	const trunk = o.trunk ?? (await trunkOf(main));
	const root = heroRoot(main);
	if (!root) return null;
	const shown = await gitAsync(main, ["show", `refs/remotes/origin/${trunk}:${root.path}`]);
	if (!shown.ok) return null;
	const trunkPins = rootPins(shown.out);
	const localPins = rootPins(readText(join(main, root.path)));
	const builds = newestBuilds(main);
	const capes: PinChange[] = [];
	const current: string[] = [];
	for (const [repo, pin] of trunkPins) {
		const cape = capeOf(main, repo, builds);
		if (!cape || !(WATCHED as readonly string[]).includes(cape)) continue;
		const now = running[cape];
		if (!now) continue;
		if (sameCommit(now, pin.commit)) {
			current.push(cape);
			continue;
		}
		const build = builds.get(cape) ?? null;
		const dir = build?.dir ?? null;
		if (dir && (await gitAsync(dir, ["merge-base", "--is-ancestor", pin.commit, now])).code === 0) {
			current.push(cape);
			continue;
		}
		const count = dir ? await gitAsync(dir, ["rev-list", "--count", `${now}..${pin.commit}`]) : null;
		const local = localPins.get(repo)?.commit ?? null;
		const steps: Step[] = [];
		if (!sameCommit(local, pin.commit)) steps.push("pull");
		if (!sameCommit(build?.commit, pin.commit)) steps.push("seed");
		steps.push("restart");
		capes.push({ cape, running: now, trunk: pin.commit, local, built: build?.commit ?? null, commits: count?.ok && /^\d+$/.test(count.out) ? Number(count.out) : null, steps });
	}
	if (!capes.length) return null;
	const branch = await gitAsync(main, ["symbolic-ref", "-q", "--short", "HEAD"]);
	const order: Step[] = ["pull", "seed", "restart"];
	return {
		trunk: `origin/${trunk}`,
		branch: branch.ok && branch.out ? branch.out : null,
		capes: capes.sort((a, b) => a.cape.localeCompare(b.cape)),
		current: current.sort(),
		steps: order.filter((s) => capes.some((c) => c.steps.includes(s))),
		checked: (o.now?.() ?? new Date()).toISOString(),
	};
}

/** How often the trunk is fetched (default 10 minutes), and how long after start the first check waits (default 30 s). */
export type PinWatchOpts = { off?: boolean; everyMs?: number; firstMs?: number; fetch?: boolean };

/**
 * Watches the trunk's pins: fetches it `everyMs` (after `firstMs`), then compares; `recheck()` compares again without a
 * fetch (katy:rpc said ready, so katy's running commit may have changed). One check runs at a time; a recheck asked
 * meanwhile runs after it. `onNotice` hears each new answer (null when nothing moved).
 */
export function watchPins(main: string, running: () => Record<string, string | null | undefined>, onNotice: (n: PinNotice | null) => void, o: PinWatchOpts = {}) {
	let notice: PinNotice | null = null;
	let busy: Promise<void> | null = null;
	let again = false;
	let checked = false;
	let stopped = false;
	const check = (fetch: boolean): Promise<void> => {
		if (busy) {
			again = true;
			return busy;
		}
		busy = (async () => {
			try {
				const trunk = await trunkOf(main);
				if (fetch && o.fetch !== false) await fetchTrunk(main, trunk);
				const n = await pinNotice(main, running(), { trunk });
				checked = true;
				if (!stopped && JSON.stringify({ ...n, checked: null }) !== JSON.stringify({ ...notice, checked: null })) {
					notice = n;
					onNotice(n);
				}
			} catch {}
		})().finally(() => {
			busy = null;
			if (again && !stopped) {
				again = false;
				void check(false);
			}
		});
		return busy;
	};
	const timers: NodeJS.Timeout[] = [];
	return {
		/** Starts the timers (once brij serves). */
		start: () => {
			if (o.off || stopped || timers.length) return;
			timers.push(setTimeout(() => void check(true), o.firstMs ?? 30_000));
			timers.push(setInterval(() => void check(true), o.everyMs ?? 600_000));
			for (const t of timers) t.unref();
		},
		notice: () => notice,
		/** Compares again without a fetch, once a first check has run (so a start stays cheap). */
		recheck: () => (checked && !o.off ? check(false) : Promise.resolve()),
		stop: () => {
			stopped = true;
			for (const t of timers) clearTimeout(t);
		},
	};
}
