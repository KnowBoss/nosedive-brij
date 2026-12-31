import { existsSync, type FSWatcher, watch } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { sumAttrs } from "./katy-layout.ts";

// /katy's Jobs (katydid's local jobs, the "light slice 3" of katydid's katy-always-delegates plan): brij reads the job
// files katydid local keeps in the hero, one JSON file a job under `.nosedive/local/katydid/jobs/` (katydid's
// packages/supervisor/src/local/jobs.ts, `jobsDir`), each written whole through a temp file renamed into place, and
// shows them queued, running, done, failed or lost. katydid is their only writer; brij only reads. A change to that
// folder is pushed to an open /katy as a `jobs` event (the same coalesced feed as the roster's), never polled; the page
// ticks each running or queued job's elapsed time itself. No folder: katydid isn't running for this hero, and /katy says so.

/** The folder katydid local keeps a hero's jobs in, from the hero's root. */
export const JOBS_DIR = [".nosedive", "local", "katydid", "jobs"] as const;
export const jobsDir = (main: string) => join(main, ...JOBS_DIR);

/** A job's state as /katy words it (katydid's file says "completed" for done, as `katydid local jobs` words it too). */
export type JobState = "queued" | "running" | "done" | "failed" | "lost";
export type Job = {
	id: string;
	title: string;
	state: JobState;
	/** The harness it runs on (claude, codex); null for a queued job that takes katydid's active one when it starts. */
	harness: string | null;
	/** The brij thread its start and end lines go to; null for none. */
	thread: string | null;
	/** The roster seat it holds or held (katydid's jobSeats); null when it ran unseated or seats are off. */
	seat: string | null;
	createdAt: string;
	startedAt: string | null;
	endedAt: string | null;
};
/** What brij found: no jobs folder (katydid isn't running here), or the jobs in it, oldest first. */
export type Jobs = { here: false } | { here: true; jobs: Job[] };

const STATUSES = new Set(["queued", "running", "completed", "failed", "lost"]);
const ISO = (v: unknown): v is string => typeof v === "string" && Number.isFinite(Date.parse(v));
/** A job from a file's JSON, or null: only a file shaped as katydid writes one counts (turns can write in the hero). */
export function jobOf(value: unknown): Job | null {
	if (!value || typeof value !== "object") return null;
	const j = value as Record<string, unknown>;
	if (j.version !== 1 || typeof j.id !== "string" || !j.id || typeof j.title !== "string" || typeof j.status !== "string" || !STATUSES.has(j.status) || !ISO(j.createdAt)) return null;
	const state = (j.status === "completed" ? "done" : j.status) as JobState;
	const harness = typeof j.harness === "string" && /^[a-z][a-z0-9-]{0,31}$/.test(j.harness) ? j.harness : null;
	const thread = typeof j.thread === "string" && /^[A-Za-z0-9_.:-]{1,80}$/.test(j.thread) ? j.thread : null;
	const seat = typeof j.seat === "string" && /^[a-z][a-z0-9]*(-[a-z0-9]+)+$/.test(j.seat) ? j.seat : null;
	return { id: j.id, title: j.title.trim().slice(0, 300) || "(untitled)", state, harness, thread, seat, createdAt: j.createdAt, startedAt: ISO(j.startedAt) ? j.startedAt : null, endedAt: ISO(j.finishedAt) ? j.finishedAt : null };
}

/** The hero's jobs as katydid's files hold them; a file mid-write or not katydid's is skipped. */
export async function readJobs(main: string): Promise<Jobs> {
	const dir = jobsDir(main);
	let names: string[];
	try {
		names = await readdir(dir);
	} catch {
		return { here: false };
	}
	const jobs: Job[] = [];
	for (const name of names.filter((n) => n.endsWith(".json"))) {
		try {
			const job = jobOf(JSON.parse(await readFile(join(dir, name), "utf8")));
			if (job) jobs.push(job);
		} catch {
			// Half written, or gone since the listing: the next change reads it again.
		}
	}
	return { here: true, jobs: jobs.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)) };
}

/** Whether a change in the jobs folder (the name its watcher reported) is to a job file. */
export function jobFile(name: string | null): boolean {
	return name === null || name.endsWith(".json");
}

/**
 * Watches the hero's jobs folder, calling `poke` on each change to a job file. With no folder yet, the nearest folder
 * there is (`.nosedive/local`, then `katydid`) is watched for the next one down, which is watched from then on, with a
 * poke, so the section turns from "not running here" to the jobs without a reload. Returns the watchers' closer.
 */
export function watchJobs(main: string, poke: () => void): { close: () => void } {
	const watchers: FSWatcher[] = [];
	let closed = false;
	const steps = [join(main, ".nosedive", "local"), join(main, ".nosedive", "local", "katydid"), jobsDir(main)];
	const leaf = steps.length - 1;
	const on = (dir: string, fn: (name: string | null) => void): FSWatcher | null => {
		if (closed) return null;
		try {
			const w = watch(dir, { persistent: false }, (_e, name) => fn(name === null ? null : String(name)));
			w.on("error", () => w.close());
			watchers.push(w);
			return w;
		} catch {
			return null;
		}
	};
	// The deepest of the three folders there is (-1: not even `.nosedive/local`, so nothing is watched).
	const deepest = () => {
		let i = -1;
		while (i < leaf && existsSync(steps[i + 1]!)) i++;
		return i;
	};
	const arm = (i: number): void => {
		if (i < 0) return;
		if (i === leaf) {
			on(steps[leaf]!, (n) => jobFile(n) && poke());
			return;
		}
		// Waiting for the next folder down: once it is there, the deepest one is watched instead, and the page told.
		const w = on(steps[i]!, () => {
			if (closed || !existsSync(steps[i + 1]!)) return;
			w?.close();
			arm(deepest());
			poke();
		});
	};
	arm(deepest());
	return {
		close: () => {
			closed = true;
			for (const w of watchers) w.close();
		},
	};
}

const esc = (v: string) => v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/**
 * An elapsed time, worded short: "8s", "4m 05s", "2h 03m", "3d 4h". ELAPSED_JS is the same in the page's script, which
 * ticks it each second; jobs.test.ts holds the two to the same words.
 */
export function elapsed(ms: number): string {
	const s = Math.max(0, Math.floor(ms / 1000));
	const p = (n: number) => String(n).padStart(2, "0");
	if (s < 60) return `${s}s`;
	if (s < 3600) return `${Math.floor(s / 60)}m ${p(s % 60)}s`;
	if (s < 86400) return `${Math.floor(s / 3600)}h ${p(Math.floor(s / 60) % 60)}m`;
	return `${Math.floor(s / 86400)}d ${Math.floor(s / 3600) % 24}h`;
}
export const ELAPSED_JS = `function jobElapsed(ms){var s=Math.max(0,Math.floor(ms/1000));function p(n){return(n<10?"0":"")+n;}if(s<60)return s+"s";if(s<3600)return Math.floor(s/60)+"m "+p(s%60)+"s";if(s<86400)return Math.floor(s/3600)+"h "+p(Math.floor(s/60)%60)+"m";return Math.floor(s/86400)+"d "+(Math.floor(s/3600)%24)+"h";}`;

/** How often the page moves on a running or queued job's elapsed time while /katy shows. */
export const JOBS_TICK_MS = 1000;
/** The finished jobs /katy lists, newest first; the rest are counted. */
export const JOBS_FINISHED_SHOWN = 10;
/** A failed or lost job this recent is in the pane's summary, in --warn, even while the pane is shut. */
export const JOBS_HOT_MS = 24 * 3600_000;

const ms = (iso: string | null) => (iso ? Date.parse(iso) : Number.NaN);

/**
 * A time that ticks in the page (JOBS_JS) from `data-from`, worded by `elapsed`; for a finished job, the time it took,
 * fixed. "" when the moments don't parse.
 */
function clock(from: string | null, to: string | null, now: number, what: string): string {
	const a = ms(from);
	if (!Number.isFinite(a)) return "";
	const b = to ? ms(to) : now;
	if (!Number.isFinite(b)) return "";
	const text = elapsed(b - a);
	const iso = new Date(a).toISOString();
	return to
		? `<span class="el" data-testid="katy-job-elapsed" title="${esc(what)}">${esc(text)}</span>`
		: `<span class="el" data-from="${esc(iso)}" data-testid="katy-job-elapsed" title="${esc(what)}">${esc(text)}</span>`;
}

/** The thread a job's lines go to, by its name as the chat shows it (`names`), linked to open it in the chat. */
function threadCell(thread: string | null, names: Record<string, string>): string {
	if (!thread) return `<span class="mute">no thread</span>`;
	// Own and a string only: a thread named `__proto__` or `constructor` would otherwise read an inherited value.
	const own = Object.hasOwn(names, thread) ? names[thread] : undefined;
	const name = typeof own === "string" && own ? own : `thread ${thread.slice(0, 8)}`;
	return `<a href="/" data-thread="${esc(thread)}" data-testid="katy-job-thread" title="Open in the chat (thread ${esc(thread)})">${esc(name)}</a>`;
}

function jobRow(j: Job, now: number, names: Record<string, string>, ahead: number | null): string {
	const time =
		j.state === "running"
			? clock(j.startedAt ?? j.createdAt, null, now, "running for")
			: j.state === "queued"
				? clock(j.createdAt, null, now, "waiting for")
				: j.endedAt
					? clock(j.startedAt ?? j.createdAt, j.endedAt, now, j.state === "done" ? "took" : "ran for")
					: ""; // Finished with no finish time: no time at all, never one that ticks as if it ran still.
	const where = j.state === "queued" ? (ahead ? `${ahead} ahead` : "next to start") : "";
	const harness = j.harness ?? (j.state === "queued" ? "katydid's harness" : "");
	const bits = [j.seat ? `<span data-testid="katy-job-seat" title="The roster seat it ${j.state === "running" ? "holds" : "held"}">as ${esc(j.seat)}</span>` : "", harness ? `<span class="hn" data-testid="katy-job-harness">${esc(harness)}</span>` : "", threadCell(j.thread, names), where ? `<span class="mute">${esc(where)}</span>` : ""].filter(Boolean).join(`<span class="dot" aria-hidden="true">·</span>`);
	return `<li class="job ${j.state}" data-testid="katy-job" data-job="${esc(j.id)}" data-state="${j.state}"><div class="head"><span class="st">${j.state}</span><span class="ttl">${esc(j.title)}</span>${time}</div><div class="meta">${bits}</div></li>`;
}

/** The Jobs pane's summary: "2 running, 1 queued" (or what's done), and a recent failure or loss in --warn. */
export function jobsSum(jobs: Jobs, now: number): { sum: string; hot: string } {
	if (!jobs.here) return { sum: "katydid not running here", hot: "" };
	const n = (s: JobState) => jobs.jobs.filter((j) => j.state === s).length;
	const running = n("running");
	const queued = n("queued");
	const live = [running ? `${running} running` : "", queued ? `${queued} queued` : ""].filter(Boolean).join(", ");
	const recent = (s: JobState) => jobs.jobs.filter((j) => j.state === s && now - ms(j.endedAt ?? j.createdAt) < JOBS_HOT_MS).length;
	const failed = recent("failed");
	const lost = recent("lost");
	const hot = [failed ? `${failed} failed` : "", lost ? `${lost} lost` : ""].filter(Boolean).join(" · ");
	if (live) return { sum: live, hot };
	return { sum: jobs.jobs.length ? "none running" : "no jobs yet", hot };
}

/**
 * `/katy`'s Jobs: running first (longest running first), then queued in the order they start, then the latest finished
 * (done, failed, lost), newest first; each its state, title, harness, thread (a link that opens it in the chat) and time.
 * `read` is when brij began reading the files (data-read): the page never draws a section read before the one it shows.
 * While a running job holds no roster seat (katydid's jobSeats off, or no seat was idle), a note says the Team may
 * show a name idle while a job runs.
 */
export function jobsSection(jobs: Jobs, now: number, names: Record<string, string> = {}, read = now): string {
	const { sum, hot } = jobsSum(jobs, now);
	const wrap = (body: string) => `<section data-testid="katy-jobs" data-read="${Math.floor(read)}"${sumAttrs(sum, hot)}>${body}</section>`;
	if (!jobs.here)
		return wrap(`<p class="mute" data-testid="katy-jobs-missing">katydid not running here: this hero has no <code>${esc(JOBS_DIR.join("/"))}</code> folder. Jobs show here once katydid local runs for it.</p>`);
	if (!jobs.jobs.length) return wrap(`<p class="mute" data-testid="katy-jobs-none">No jobs yet: katydid lists each job Katy hands it here, as it is queued.</p>`);
	const running = jobs.jobs.filter((j) => j.state === "running").sort((a, b) => ms(a.startedAt ?? a.createdAt) - ms(b.startedAt ?? b.createdAt));
	const queued = jobs.jobs.filter((j) => j.state === "queued");
	const finished = jobs.jobs.filter((j) => j.state === "done" || j.state === "failed" || j.state === "lost").sort((a, b) => ms(b.endedAt ?? b.createdAt) - ms(a.endedAt ?? a.createdAt));
	const shown = finished.slice(0, JOBS_FINISHED_SHOWN);
	const note = running.some((j) => !j.seat) ? `<p class="mute lead" data-testid="katy-jobs-note">A job without a seat holds no roster name (katydid's <code>jobSeats</code> is off, or no seat was idle): the Team may show a name idle while it runs.</p>` : "";
	const rows = [...running.map((j) => jobRow(j, now, names, null)), ...queued.map((j, i) => jobRow(j, now, names, i)), ...shown.map((j) => jobRow(j, now, names, null))].join("");
	const older = finished.length > shown.length ? `<p class="mute" data-testid="katy-jobs-older">${finished.length - shown.length} older finished ${finished.length - shown.length === 1 ? "job" : "jobs"} not shown: <code>katydid local jobs</code> lists them all.</p>` : "";
	return wrap(`${note}<ul class="jobs">${rows}</ul>${older}`);
}

/** The Jobs section's styles, on top of KATY_CSS: its colours only. */
export const JOBS_CSS = String.raw`
.jobs{list-style:none;margin:0;padding:0;display:grid;gap:6px}
.job{background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:7px 12px;min-width:0}
.job .head{display:flex;flex-wrap:wrap;gap:4px 8px;align-items:baseline}.job .ttl{font-weight:600;min-width:0;overflow-wrap:anywhere;flex:1 1 12em}
.job .st{font-size:12px;border-radius:9px;padding:0 7px;border:1px solid var(--line);color:var(--mute)}
.job.running .st{color:var(--on);background:var(--busy);border-color:var(--busy)}.job.queued .st{border-style:dashed;color:var(--ink)}
.job.done .st{color:var(--ok);border-color:var(--ok)}.job.failed .st{color:var(--on);background:var(--bad);border-color:var(--bad)}.job.lost .st{color:var(--warn);border-color:var(--warn)}
.job .el{margin-left:auto;font-size:12.5px;color:var(--mute);font-variant-numeric:tabular-nums;white-space:nowrap}.job.running .el{color:var(--ink)}
.job .meta{display:flex;flex-wrap:wrap;gap:2px 6px;align-items:baseline;margin-top:2px;font-size:13px;min-width:0;overflow-wrap:anywhere}.job .meta .dot{color:var(--mute)}
.job .hn{font:12px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:var(--mute)}
@media (pointer:coarse){.job .meta a{display:inline-block;min-height:32px;line-height:32px}}
`;

/**
 * The Jobs section's script, in /katy's: each running or queued job's time ticks every JOBS_TICK_MS while the page
 * shows, and `window.brijJobs(html)` (brij's page, from its `jobs` event) redraws the section in place, its summary
 * into the pane's heading. An event that came before this script (katyShell's brijJobs) is drawn now; one that comes
 * before the section itself is kept in brijJobsEarly for brijFill. A section read before the one shown (data-read) is
 * dropped, so a jobs event and the streamed section can come in either order. A focused thread link keeps its focus
 * (the same job's), else the Jobs pane's heading takes it.
 */
export const JOBS_JS = String.raw`
(function () {
	${ELAPSED_JS}
	function tick() {
		if (document.visibilityState === "hidden") return;
		var now = Date.now();
		document.querySelectorAll(".job .el[data-from]").forEach(function (s) {
			var t = Date.parse(s.getAttribute("data-from"));
			if (!isFinite(t)) return;
			var text = jobElapsed(now - t);
			if (s.textContent !== text) s.textContent = text;
		});
	}
	setInterval(tick, ${JOBS_TICK_MS});
	function readAt(el) {
		var v = el && el.getAttribute ? Number(el.getAttribute("data-read")) : NaN;
		return isFinite(v) ? v : -Infinity;
	}
	function q(v) {
		return typeof CSS !== "undefined" && CSS.escape ? CSS.escape(v) : String(v).replace(/["\\]/g, "\\$&");
	}
	window.brijJobs = function (html) {
		if (typeof html !== "string") return;
		var old = document.querySelector('[data-testid="katy-jobs"]');
		if (!old) {
			window.brijJobsEarly = html;
			return;
		}
		window.brijJobsEarly = null;
		var t = document.createElement("template");
		t.innerHTML = html;
		var fresh = t.content.querySelector('[data-testid="katy-jobs"]');
		if (!old.parentNode || !fresh || readAt(fresh) < readAt(old)) return;
		var a = document.activeElement;
		var had = a && old.contains && old.contains(a) && a.getAttribute ? a : null;
		var thread = had && had.getAttribute("data-thread");
		var row = thread && had.closest ? had.closest("[data-job]") : null;
		var job = row && row.getAttribute("data-job");
		old.parentNode.replaceChild(fresh, old);
		if (had) {
			var f = job ? fresh.querySelector('[data-job="' + q(job) + '"] [data-thread="' + q(thread) + '"]') : null;
			if (!f && fresh.closest) {
				var pane = fresh.closest("[data-pane]");
				f = pane && pane.querySelector(".disc");
			}
			if (f && typeof f.focus === "function") f.focus({ preventScroll: true });
		}
		tick();
		if (typeof window.brijSum === "function") window.brijSum("jobs");
	};
	window.brijJobs.live = true;
	var early = window.brijJobsEarly;
	window.brijJobsEarly = null;
	if (typeof early === "string") window.brijJobs(early);
})();
`;
