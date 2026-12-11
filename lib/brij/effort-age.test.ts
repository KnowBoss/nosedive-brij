import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ageEfforts } from "./effort-age.ts";

// So the pilot doesn't focus on a finished effort by accident: retired or stale efforts marked, retired ones gone.
const g = (cwd: string, ...a: string[]) => spawnSync("git", ["-C", cwd, "-c", "user.email=t@example.test", "-c", "user.name=t", ...a], { encoding: "utf8" });

test("ageEfforts: a branch merged into the trunk with its root gone is retired; no ref of its own name is not; quiet days from the last commit", () => {
	const dir = mkdtempSync(join(tmpdir(), "brij-age-"));
	try {
		spawnSync("git", ["init", "-q", "-b", "main", dir]);
		g(dir, "commit", "-q", "--allow-empty", "-m", "init");
		// done: its root added on its branch, merged, then removed from main (what katy:effort --retire leaves).
		g(dir, "checkout", "-q", "-b", "effort/done");
		mkdirSync(join(dir, "efforts", "done"), { recursive: true });
		writeFileSync(join(dir, "efforts", "done", "root.md"), "x");
		g(dir, "add", "-A");
		g(dir, "commit", "-q", "-m", "done root");
		g(dir, "checkout", "-q", "main");
		g(dir, "merge", "-q", "--ff-only", "effort/done");
		g(dir, "rm", "-q", "-r", "efforts/done");
		g(dir, "commit", "-q", "-m", "retire done");
		// live: a branch with work of its own, old.
		g(dir, "checkout", "-q", "-b", "effort/live");
		spawnSync("git", ["-C", dir, "-c", "user.email=t@example.test", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "live work"], { env: { ...process.env, GIT_COMMITTER_DATE: "2026-11-01T10:00:00Z", GIT_AUTHOR_DATE: "2026-11-01T10:00:00Z" } });
		g(dir, "checkout", "-q", "main");
		const now = Date.parse("2026-12-10T10:00:00Z");
		const v = ageEfforts(dir, { current: null, mode: "main", branch: "main", trunk: "main", efforts: [
			{ name: "done", stage: "evaluate", branch: "effort/done", heroPr: 3, path: "efforts/done/root.md" },
			{ name: "live", stage: "implement", branch: "effort/live", heroPr: null, path: "efforts/live/root.md" },
			{ name: "gone", stage: "design", branch: "effort/gone", heroPr: null, path: "efforts/gone/root.md" },
			// Its branch is the trunk, its root not on it yet: never retired.
			{ name: "example-spike", stage: "design", branch: "main", heroPr: null, path: "efforts/example-spike/root.md" },
		] }, now);
		assert.deepEqual(v.efforts.map((e) => [e.name, e.retired, e.quietDays]), [["done", true, v.efforts[0]!.quietDays], ["live", false, 39], ["gone", false, null], ["example-spike", false, v.efforts[3]!.quietDays]]);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
