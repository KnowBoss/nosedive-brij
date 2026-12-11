import { git } from "./hero.ts";
import type { EffortsView } from "./view.ts";

// Retired and stale efforts in the Focus list (so the pilot doesn't focus on a finished effort by accident): retired
// or stale efforts marked as such, and retired ones gone from the list). katy:efforts lists every effort root it can still
// read (the trunk, local and origin effort branches); brij reads git for what that list doesn't say.

/** Days without a commit on an effort's branch after which brij calls it stale. */
export const STALE_DAYS = 14;

/** The first of these refs that exists, or null. */
function firstRef(main: string, refs: string[]): string | null {
	for (const r of refs) if (git(main, "rev-parse", "-q", "--verify", `${r}^{commit}`).ok) return r;
	return null;
}

/**
 * Each effort with `retired` (its branch merged into the trunk with its root no longer on it: what katy:effort --retire
 * leaves, before the branch is deleted) and `quietDays` (since its branch's last commit), at `now`.
 */
export function ageEfforts(main: string, view: EffortsView, now = Date.now()): EffortsView {
	const trunk = firstRef(main, [`refs/remotes/origin/${view.trunk ?? "main"}`, `refs/heads/${view.trunk ?? "main"}`]);
	return {
		...view,
		efforts: view.efforts.map((e) => {
			if (!e.branch) return e;
			// An effort recording to the trunk itself is always "merged", and its root may live on another branch until that
			// merges: never call it retired.
			const onTrunk = e.branch === (view.trunk ?? "main");
			const ref = firstRef(main, [`refs/remotes/origin/${e.branch}`, `refs/heads/${e.branch}`]);
			// No ref under the effort's own name: a local branch may still record to it (as katy reads it); never call that retired.
			if (!ref) return { ...e, retired: false, quietDays: null };
			const merged = trunk ? git(main, "merge-base", "--is-ancestor", ref, trunk).ok : false;
			const rootOnTrunk = trunk && e.path ? git(main, "cat-file", "-e", `${trunk}:${e.path}`).ok : true;
			const at = Number(git(main, "log", "-1", "--format=%ct", ref).out) * 1000;
			const quietDays = Number.isFinite(at) && at > 0 ? Math.floor((now - at) / 86_400_000) : null;
			return { ...e, retired: !onTrunk && merged && !rootOnTrunk && e.name !== view.current, quietDays };
		}),
	};
}
