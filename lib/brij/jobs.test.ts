import assert from "node:assert/strict";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { ELAPSED_JS, elapsed, type Job, JOBS_DIR, JOBS_FINISHED_SHOWN, JOBS_JS, JOBS_TICK_MS, type Jobs, jobFile, jobOf, jobsDir, jobsSection, jobsSum, readJobs, watchJobs } from "./jobs.ts";
import { call, tempDir, until, withServer } from "./test-hero.ts";

const T0 = Date.parse("2026-12-28T12:00:00.000Z");
const at = (s: number) => new Date(T0 + s * 1000).toISOString();
const ID = (n: number) => `0000000${n}-aaaa-4bbb-8ccc-00000000000${n}`;
/** A job file as katydid's jobs.ts writes one. */
const file = (n: number, status: string, extra: Record<string, unknown> = {}) => ({ version: 1, id: ID(n), title: `job ${n}`, prompt: "the task", status, createdAt: at(n), ...extra });
const job = (n: number, state: Job["state"], extra: Partial<Job> = {}): Job => ({ id: ID(n), title: `job ${n}`, state, harness: null, thread: null, seat: null, createdAt: at(n), startedAt: null, endedAt: null, ...extra });

test("brij reads katydid's job folder where katydid's jobs.ts keeps it: .nosedive/local/katydid/jobs", () => {
	assert.deepEqual(JOBS_DIR, [".nosedive", "local", "katydid", "jobs"]);
	assert.equal(jobsDir("/h"), join("/h", ".nosedive", "local", "katydid", "jobs"));
	assert.equal(jobFile("abc.json"), true);
	assert.equal(jobFile("abc.json.123.tmp"), false, "katydid's temp file, before its rename");
	assert.equal(jobFile(null), true, "a change the watcher couldn't name is read");
});

test("a job file counts only as katydid writes one; completed reads as done, a bad harness or thread is dropped, never shown", () => {
	assert.deepEqual(jobOf(file(1, "completed", { harness: "codex", thread: "01a2-thread", startedAt: at(2), finishedAt: at(9), result: "ok", reported: true })), job(1, "done", { harness: "codex", thread: "01a2-thread", startedAt: at(2), endedAt: at(9) }));
	assert.deepEqual(jobOf(file(2, "queued", { harness: "<b>", thread: "a b\"c" })), job(2, "queued"), "markup in harness or thread is dropped");
	assert.equal(jobOf(file(3, "running", { title: "  " }))!.title, "(untitled)");
	for (const bad of [null, "x", { ...file(1, "queued"), version: 2 }, { ...file(1, "queued"), id: "" }, { ...file(1, "paused") }, { ...file(1, "queued"), createdAt: "yesterday" }, { ...file(1, "queued"), title: 7 }]) {
		assert.equal(jobOf(bad), null, JSON.stringify(bad));
	}
});

test("readJobs: no folder is katydid not running here; a folder's job files oldest first, a temp file, a broken one and a foreign one skipped", async (t) => {
	const hero = tempDir("brij-jobs-", t);
	assert.deepEqual(await readJobs(hero), { here: false });
	const dir = jobsDir(hero);
	mkdirSync(dir, { recursive: true });
	assert.deepEqual(await readJobs(hero), { here: true, jobs: [] });
	writeFileSync(join(dir, `${ID(3)}.json`), JSON.stringify(file(3, "running", { harness: "claude", startedAt: at(4) })));
	writeFileSync(join(dir, `${ID(1)}.json`), JSON.stringify(file(1, "completed", { finishedAt: at(2) })));
	writeFileSync(join(dir, `${ID(2)}.json.99.tmp`), JSON.stringify(file(2, "queued")));
	writeFileSync(join(dir, "broken.json"), "{");
	writeFileSync(join(dir, "foreign.json"), JSON.stringify({ hello: "world" }));
	const got = await readJobs(hero);
	assert.ok(got.here);
	assert.deepEqual(got.jobs.map((j) => [j.title, j.state, j.harness]), [["job 1", "done", null], ["job 3", "running", "claude"]]);
});

test("elapsed words a time short (8s, 4m 05s, 2h 03m, 3d 4h), and the page's ticking copy words it the same", () => {
	const page = new Function(`${ELAPSED_JS}; return jobElapsed;`)() as (ms: number) => string;
	const cases: [number, string][] = [[-5, "0s"], [0, "0s"], [8_400, "8s"], [59_999, "59s"], [60_000, "1m 00s"], [245_000, "4m 05s"], [3_599_000, "59m 59s"], [3_600_000, "1h 00m"], [7_380_000, "2h 03m"], [86_400_000, "1d 0h"], [273_600_000, "3d 4h"]];
	for (const [ms, words] of cases) {
		assert.equal(elapsed(ms), words, `${ms} ms`);
		assert.equal(page(ms), words, `the page's, ${ms} ms`);
	}
});

test("Jobs without katydid's folder says katydid isn't running here, summed up so; with none yet, says so", () => {
	const missing = jobsSection({ here: false }, T0);
	assert.ok(missing.startsWith(`<section data-testid="katy-jobs" data-read="${T0}" data-sum="katydid not running here">`));
	assert.ok(missing.includes('data-testid="katy-jobs-missing">katydid not running here: this hero has no <code>.nosedive/local/katydid/jobs</code> folder.'));
	const none = jobsSection({ here: true, jobs: [] }, T0);
	assert.ok(none.includes('data-sum="no jobs yet"') && none.includes('data-testid="katy-jobs-none"'));
});

test("Jobs lists running (longest first), then queued in start order with how many ahead, then finished newest first; each its state, title, harness, thread and time", () => {
	const jobs: Jobs = {
		here: true,
		jobs: [
			job(1, "done", { harness: "claude", thread: "thr-done", startedAt: at(10), endedAt: at(70) }),
			job(2, "failed", { harness: "codex", startedAt: at(20), endedAt: at(500) }),
			job(3, "running", { harness: "codex", thread: "thr-run", startedAt: at(300), title: "<b>Build</b> the view" }),
			job(4, "running", { harness: "claude", startedAt: at(100) }),
			job(5, "queued", { thread: "thr-q" }),
			job(6, "queued", { harness: "codex" }),
			job(7, "lost", { harness: "claude", startedAt: at(30), endedAt: at(40) }),
		],
	};
	const now = T0 + 600_000;
	const html = jobsSection(jobs, now, { "thr-run": "Build the Jobs view", "thr-q": "Queued <one>" });
	const order = [...html.matchAll(/data-job="([^"]+)" data-state="([a-z]+)"/g)].map((m) => [m[1]!.slice(0, 8), m[2]]);
	assert.deepEqual(order, [[ID(4).slice(0, 8), "running"], [ID(3).slice(0, 8), "running"], [ID(5).slice(0, 8), "queued"], [ID(6).slice(0, 8), "queued"], [ID(2).slice(0, 8), "failed"], [ID(1).slice(0, 8), "done"], [ID(7).slice(0, 8), "lost"]]);
	assert.ok(html.includes("<span class=\"ttl\">&lt;b&gt;Build&lt;/b&gt; the view</span>"), "the title escaped");
	assert.ok(html.includes(`<a href="/" data-thread="thr-run" data-testid="katy-job-thread" title="Open in the chat (thread thr-run)">Build the Jobs view</a>`), "a thread by its chat name, a link the page opens in the chat");
	assert.ok(html.includes(">Queued &lt;one&gt;</a>"));
	assert.ok(html.includes(`>thread thr-done</a>`), "a thread the chat doesn't name: by its id");
	assert.ok(html.includes('<span class="mute">no thread</span>'));
	assert.ok(html.includes('<span class="hn" data-testid="katy-job-harness">codex</span>'));
	assert.ok(html.includes("katydid&#39;s harness"), "a queued job without one takes katydid's active harness");
	assert.ok(html.includes('<span class="mute">next to start</span>') && html.includes('<span class="mute">1 ahead</span>'));
	// Running and queued tick from data-from; a finished job shows what it took, fixed.
	assert.ok(html.includes(`<span class="el" data-from="${at(100)}" data-testid="katy-job-elapsed" title="running for">8m 20s</span>`));
	assert.ok(html.includes(`<span class="el" data-from="${at(5)}" data-testid="katy-job-elapsed" title="waiting for">9m 55s</span>`));
	assert.ok(html.includes(`<span class="el" data-testid="katy-job-elapsed" title="took">1m 00s</span>`));
	assert.ok(html.includes(`<span class="el" data-testid="katy-job-elapsed" title="ran for">8m 00s</span>`));
	assert.equal((html.match(/data-from=/g) ?? []).length, 4, "only running and queued tick");
	assert.ok(html.includes(`data-testid="katy-jobs-note">A job without a seat holds no roster name`), "a running job with no seat: the note beside an idle Team");
	assert.deepEqual(jobsSum(jobs, now), { sum: "2 running, 2 queued", hot: "1 failed · 1 lost" });
	assert.ok(html.includes('data-sum="2 running, 2 queued" data-hot="1 failed · 1 lost"'));
});

test("Jobs: a job's roster seat shows on its row, and with every running job seated there is no note", () => {
	const jobs = { here: true as const, jobs: [job(1, "running", { harness: "codex", startedAt: at(10), seat: "lena-hart" }), job(2, "done", { harness: "claude", startedAt: at(1), endedAt: at(5), seat: "ada-voss" }), job(3, "queued", {})] };
	const html = jobsSection(jobs, T0 + 60_000);
	assert.ok(html.includes('<span data-testid="katy-job-seat" title="The roster seat it holds">as lena-hart</span>'));
	assert.ok(html.includes('<span data-testid="katy-job-seat" title="The roster seat it held">as ada-voss</span>'));
	assert.equal((html.match(/katy-job-seat/g) ?? []).length, 2);
	const file = (seat: unknown) => ({ version: 1, id: ID(9), title: "t", status: "running", createdAt: at(1), seat });
	assert.equal(jobOf(file("lena-hart"))?.seat, "lena-hart");
	assert.equal(jobOf(file("Not A Name"))?.seat, null, "a seat that isn't a roster name is dropped");
	assert.equal(jobOf(file(undefined))?.seat, null);
	assert.ok(!html.includes("katy-jobs-note"), "every running job holds a seat: the Team shows it busy");
});

test("Jobs: only finished jobs need no note; the newest few are listed and the rest counted; an old failure leaves the summary", () => {
	const many = Array.from({ length: JOBS_FINISHED_SHOWN + 3 }, (_, i) => job(i + 1, "done", { startedAt: at(i), endedAt: at(i + 1) }));
	const html = jobsSection({ here: true, jobs: many }, T0 + 60_000);
	assert.equal((html.match(/data-testid="katy-job"/g) ?? []).length, JOBS_FINISHED_SHOWN);
	assert.ok(html.includes('data-testid="katy-jobs-older">3 older finished jobs not shown'));
	assert.ok(!html.includes("katy-jobs-note"));
	assert.deepEqual(jobsSum({ here: true, jobs: many }, T0), { sum: "none running", hot: "" });
	const old = { here: true as const, jobs: [job(1, "failed", { endedAt: at(0) })] };
	assert.deepEqual(jobsSum(old, T0 + 25 * 3600_000), { sum: "none running", hot: "" }, "a failure over a day old isn't hot");
});

test("the page's Jobs script ticks a running job's time each second and redraws the section in place from brij's jobs event", () => {
	let ticker: (() => void) | null = null;
	let every = 0;
	const span = { text: "0s", from: at(0), getAttribute: (_: string) => span.from, get textContent() { return span.text; }, set textContent(v: string) { span.text = v; } };
	let replaced: unknown = null;
	const old = { parentNode: { replaceChild: (fresh: unknown, was: unknown) => (replaced = [fresh, was]) } };
	const fresh = { fresh: true };
	let summed = "";
	const window: Record<string, unknown> = { brijJobsEarly: "<section data-testid=\"katy-jobs\">early</section>", brijSum: (k: string) => (summed = k) };
	const document = {
		visibilityState: "visible",
		querySelectorAll: (q: string) => (q === ".job .el[data-from]" ? [span] : []),
		querySelector: (q: string) => (q === '[data-testid="katy-jobs"]' ? old : null),
		createElement: () => ({ innerHTML: "", content: { querySelector: () => fresh } }),
	};
	const realNow = Date.now;
	Date.now = () => T0 + 65_000;
	try {
		new Function("window", "document", "setInterval", JOBS_JS)(window, document, (fn: () => void, ms: number) => ((ticker = fn), (every = ms)));
		assert.equal(every, JOBS_TICK_MS);
		assert.deepEqual(replaced, [fresh, old], "an event that came before the script is drawn at once");
		assert.equal(summed, "jobs", "its summary into the pane's heading");
		assert.equal(window.brijJobsEarly, null);
		assert.equal(span.text, "1m 05s", "a redraw ticks at once");
		Date.now = () => T0 + 66_000;
		ticker!();
		assert.equal(span.text, "1m 06s");
		document.visibilityState = "hidden";
		Date.now = () => T0 + 99_000;
		ticker!();
		assert.equal(span.text, "1m 06s", "a hidden page doesn't tick");
	} finally {
		Date.now = realNow;
	}
});

test("watchJobs: a hero without katydid's folder is watched for it; once made, a job file's write pokes, a temp file doesn't", async (t) => {
	const hero = tempDir("brij-jobs-", t);
	mkdirSync(join(hero, ".nosedive", "local"), { recursive: true });
	let pokes = 0;
	const w = watchJobs(hero, () => pokes++);
	try {
		mkdirSync(jobsDir(hero), { recursive: true });
		await until(() => pokes, (n) => n >= 1, 5000, "a poke once the folder is there");
		// Give the deeper watch a moment, then a write as katydid makes it: a temp file renamed into place.
		await new Promise((r) => setTimeout(r, 100));
		const before = pokes;
		const tmp = join(jobsDir(hero), `${ID(1)}.json.42.tmp`);
		writeFileSync(tmp, JSON.stringify(file(1, "queued")));
		renameSync(tmp, join(jobsDir(hero), `${ID(1)}.json`));
		await until(() => pokes, (n) => n > before, 5000, "a poke on the job file");
	} finally {
		w.close();
	}
});

// The light slice 3 of katydid's katy-always-delegates plan: /katy's Jobs, read from katydid's files, pushed on a change.
test("/katy shows Jobs (katydid not running here with no folder); a job katydid writes reaches the open page as a jobs event, no reload", async () => {
	await withServer(
		async (s, _t, dir) => {
			const cookie = `brij_t_${s.port}=${s.token}`;
			const page = await call(s.port, "GET", "/katy", { cookie });
			assert.ok(page.body.includes('data-testid="katy-pane-jobs"'), "a Jobs pane");
			assert.ok(page.body.includes('data-testid="katy-jobs-missing"'), "katydid not running here");
			const { request } = await import("node:http");
			let text = "";
			const req = request({ host: "127.0.0.1", port: s.port, path: "/api/events", headers: { host: `localhost:${s.port}`, "x-brij-token": s.token } }, (res) => res.on("data", (d) => (text += d)));
			req.end();
			try {
				const events = () => [...text.matchAll(/event: jobs\ndata: (.*)\n\n/g)].map((m) => JSON.parse(m[1]!).html as string);
				await until(() => text, (v) => v.includes("event: state"), 5000, "the stream open");
				mkdirSync(jobsDir(dir), { recursive: true });
				writeFileSync(join(jobsDir(dir), `${ID(1)}.json`), JSON.stringify(file(1, "running", { harness: "codex", startedAt: new Date().toISOString(), title: "Build the Jobs view" })));
				const got = await until(events, (e) => e.some((h) => h.includes("Build the Jobs view")), 8000, "a jobs event with the job");
				const html = got.find((h) => h.includes("Build the Jobs view"))!;
				assert.ok(/^<section data-testid="katy-jobs" data-read="\d+" data-sum="1 running">/.test(html), "the Jobs section as /katy draws it");
				assert.ok(!html.includes("katy-pool"), "Jobs only");
				const again = await call(s.port, "GET", "/katy", { cookie });
				assert.ok(again.body.includes('data-state="running"') && again.body.includes("Build the Jobs view"), "a load reads it too");
			} finally {
				req.destroy();
			}
		},
		{ rosterMs: 100 },
	);
});

// Copilot's review of nosedive-brij#219.
test("a thread named like an Object property (__proto__, constructor) reads by its id, never an inherited value", () => {
	const jobs: Jobs = { here: true, jobs: [job(1, "running", { thread: "__proto__", startedAt: at(1) }), job(2, "running", { thread: "constructor", startedAt: at(2) }), job(3, "running", { thread: "toString", startedAt: at(3) })] };
	const html = jobsSection(jobs, T0 + 60_000, {});
	assert.ok(html.includes(">thread __proto_</a>") && html.includes(">thread construc</a>") && html.includes(">thread toString</a>"));
	const named = jobsSection(jobs, T0 + 60_000, JSON.parse('{"__proto__":"Proto thread","constructor":"Ctor thread"}'));
	assert.ok(named.includes(">Proto thread</a>") && named.includes(">Ctor thread</a>"), "an own name still shows");
});

test("a finished job with no finish time shows no time, never a live one", () => {
	for (const state of ["done", "failed", "lost"] as const) {
		const html = jobsSection({ here: true, jobs: [job(1, state, { startedAt: at(1) })] }, T0 + 600_000);
		assert.ok(!html.includes("data-from="), state);
		assert.ok(!html.includes("katy-job-elapsed"), state);
	}
});

test("the Jobs section carries when brij read it (data-read), so the page can tell an older section from a newer", () => {
	assert.ok(jobsSection({ here: true, jobs: [] }, T0, {}, T0 - 5).startsWith(`<section data-testid="katy-jobs" data-read="${T0 - 5}"`));
	assert.ok(jobsSection({ here: false }, T0).startsWith(`<section data-testid="katy-jobs" data-read="${T0}"`), "read when drawn, by default");
});

/** JOBS_JS against a fake document whose Jobs section is `current` (null: still its placeholder). */
function jobsPage(current: { read: string | null; focusThread?: string; focusJob?: string } | null) {
	const window: Record<string, unknown> = {};
	const focused: string[] = [];
	const mk = (read: string | null, jobs: Record<string, string[]>) => {
		const links = Object.entries(jobs).flatMap(([j, ts]) => ts.map((t) => ({ job: j, thread: t, getAttribute: (a: string) => (a === "data-thread" ? t : null), closest: (s: string) => (s === "[data-job]" ? { getAttribute: (a: string) => (a === "data-job" ? j : null) } : null), focus: () => focused.push(`${j}/${t}`) })));
		const el: Record<string, unknown> = {
			read,
			getAttribute: (a: string) => (a === "data-read" ? read : null),
			contains: (n: unknown) => links.includes(n as never),
			querySelector: (q: string) => links.find((l) => q === `[data-job="${l.job}"] [data-thread="${l.thread}"]`) ?? null,
			closest: (q: string) => (q === "[data-pane]" ? { querySelector: (s: string) => (s === ".disc" ? { focus: () => focused.push("disc") } : null) } : null),
			parentNode: { replaceChild: (fresh: unknown) => (state.section = fresh as never) },
		};
		return { el, links };
	};
	const state: { section: Record<string, unknown> | null; active: unknown; next: Record<string, string[]> } = { section: null, active: null, next: {} };
	if (current) {
		const { el, links } = mk(current.read, current.focusJob ? { [current.focusJob]: [current.focusThread!] } : {});
		state.section = el;
		state.active = links[0] ?? null;
	}
	const document = {
		visibilityState: "visible",
		get activeElement() { return state.active; },
		querySelectorAll: () => [],
		querySelector: (q: string) => (q === '[data-testid="katy-jobs"]' ? state.section : null),
		createElement: () => {
			const t = { html: "", set innerHTML(v: string) { t.html = v; }, content: { querySelector: () => mk(/data-read="(\d+)"/.exec(t.html)?.[1] ?? null, state.next).el } };
			return t;
		},
	};
	new Function("window", "document", "setInterval", "CSS", JOBS_JS)(window, document, () => 0, { escape: (v: string) => v });
	return { window, state, focused, draw: (html: string, next: Record<string, string[]> = {}) => ((state.next = next), (window.brijJobs as (h: string) => void)(html)) };
}

test("the page's Jobs script never draws a section older than the one it shows, and keeps an event that comes before the section", () => {
	const p = jobsPage({ read: "200" });
	const shown = p.state.section;
	p.draw('<section data-testid="katy-jobs" data-read="100">');
	assert.equal(p.state.section, shown, "an older read is dropped");
	p.draw('<section data-testid="katy-jobs" data-read="300">');
	assert.notEqual(p.state.section, shown, "a newer one is drawn");
	assert.equal(p.state.section!.read, "300");
	const early = jobsPage(null);
	early.draw('<section data-testid="katy-jobs" data-read="300">');
	assert.equal(early.window.brijJobsEarly, '<section data-testid="katy-jobs" data-read="300">', "no section yet: kept for brijFill");
});

test("the page's Jobs script keeps focus on the same job's thread link across a redraw, else on the Jobs heading", () => {
	const p = jobsPage({ read: "1", focusJob: "j1", focusThread: "t1" });
	p.draw('<section data-testid="katy-jobs" data-read="2">', { j0: ["t0"], j1: ["t1"] });
	assert.deepEqual(p.focused, ["j1/t1"]);
	const gone = jobsPage({ read: "1", focusJob: "j1", focusThread: "t1" });
	gone.draw('<section data-testid="katy-jobs" data-read="2">', { j2: ["t1"] });
	assert.deepEqual(gone.focused, ["disc"], "its job gone: the Jobs pane's heading");
	const none = jobsPage({ read: "1" });
	none.draw('<section data-testid="katy-jobs" data-read="2">', { j1: ["t1"] });
	assert.deepEqual(none.focused, [], "focus elsewhere is left alone");
});
