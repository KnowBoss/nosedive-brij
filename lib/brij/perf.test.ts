import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { test } from "node:test";
import { call, tempDir, until, withServer } from "./test-hero.ts";

// What brij asks of katy, counted: katy:efforts and katy:status cost seconds of git work in katy on a big hero, so brij
// asks for them only when their answer can have moved, one at a time, and keeps status's answer a while.

/**
 * A stand-in katy:rpc that logs each call's start and end (`<method> start|end`) to `log`, answers efforts after
 * `effortsMs` and status after `statusMs`, and sends `events` (each `[ms after ready, event]`).
 */
function countingKaty(t: { after: (fn: () => void) => unknown }, opts: { effortsMs?: number; statusMs?: number; events?: [number, Record<string, unknown>][] } = {}) {
	const dir = tempDir("brij-counting-", t);
	const log = join(dir, "calls.log");
	writeFileSync(log, "");
	const file = join(dir, "katy-counting.mjs");
	writeFileSync(
		file,
		`
import { createInterface } from "node:readline";
import { appendFileSync } from "node:fs";
const out = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
const note = (line) => appendFileSync(${JSON.stringify(log)}, line + "\\n");
out({ event: "ready", protocol: "1", version: "1.26.68", katy: null, hero: null });
for (const [ms, event] of ${JSON.stringify(opts.events ?? [])}) setTimeout(() => out(event), ms);
const slow = { efforts: ${opts.effortsMs ?? 0}, status: ${opts.statusMs ?? 0} };
const answers = {
	efforts: { mode: "hero", effort: null, branch: "main", efforts: [{ name: "brij-ui", stage: "implement" }], switching: null },
	status: { brains: [] },
	thread: { threads: [], items: [] },
	agents: { agents: [] },
};
createInterface({ input: process.stdin }).on("line", (line) => {
	const m = JSON.parse(line);
	note(m.method + " start");
	setTimeout(() => {
		note(m.method + " end");
		out({ id: m.id, ok: true, result: answers[m.method] ?? {} });
	}, slow[m.method] ?? 0);
});
`,
	);
	const lines = () => readFileSync(log, "utf8").split("\n").filter(Boolean);
	const calls = (method: string) => lines().filter((l) => l === `${method} start`).length;
	/** The most calls of `method` katy had running at once. */
	const most = (method: string) => {
		let now = 0;
		let top = 0;
		for (const l of lines()) {
			if (l === `${method} start`) top = Math.max(top, ++now);
			else if (l === `${method} end`) now--;
		}
		return top;
	};
	return { launch: { command: process.execPath, args: [file] }, calls, most, logFile: log };
}
const auth = (s: { token: string }) => ({ "x-brij-token": s.token });
const state = async (s: { port: number; token: string }) => JSON.parse((await call(s.port, "GET", "/api/state", auth(s))).body);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const changed = { event: "changed", katy: null };

test("a plain conversation change reads katy's efforts no more: only katy's effort event does (a sweep's 2 changes a second for 3 s: 0 reads)", async (t) => {
	// After the first read: six changes half a second apart, then katy's effort event at 5 s.
	const events: [number, Record<string, unknown>][] = Array.from({ length: 6 }, (_, i) => [500 + i * 500, changed]);
	events.push([5000, { event: "effort", effort: "brij-ui", branch: "effort/brij-ui", via: "katy" }]);
	const katy = countingKaty(t, { events });
	await withServer(
		async (s) => {
			await until(() => state(s), (v) => Boolean(v.brij.efforts), 8000, "the first efforts read");
			// The start's read, then one per change (each past the feed's debounce).
			await until(() => katy.calls("thread"), (n) => n >= 7, 8000, "every change read the conversation");
			await wait(300);
			assert.equal(katy.calls("efforts"), 1, "the changes read the conversation, never the efforts: only the first read");
			await until(() => katy.calls("efforts"), (n) => n === 2, 8000, "katy's effort event reads them");
		},
		{ katy: katy.launch, syncMs: false },
	);
});

test("katy's efforts are read one at a time: a burst of effort events while one read runs is one more read", async (t) => {
	// Six effort events within 100 ms, while a read (600 ms) runs.
	const events: [number, Record<string, unknown>][] = Array.from({ length: 6 }, (_, i) => [100 + i * 20, { event: "effort", effort: null, branch: "main", via: "head" }]);
	const katy = countingKaty(t, { effortsMs: 600, events });
	await withServer(
		async (s) => {
			await until(() => katy.calls("efforts"), (n) => n >= 2, 8000, "the reads");
			await until(() => state(s), (v) => Boolean(v.brij.efforts), 8000, "the efforts");
			await wait(1000);
			assert.equal(katy.most("efforts"), 1, "never two reads at once");
			assert.equal(katy.calls("efforts"), 2, "the first read (the start's or the first event's), then one for everything asked meanwhile");
		},
		{ katy: katy.launch, syncMs: false },
	);
});

test("/katy keeps katy:status's answer for statusCacheMs and shares one read: three loads at once, then one more, are one status call", async (t) => {
	const katy = countingKaty(t, { statusMs: 300 });
	await withServer(
		async (s) => {
			const cookie = { cookie: `brij_t_${s.port}=${s.token}` };
			await until(() => state(s), (v) => v.brij.conversation.ready, 8000, "katy serving");
			const loads = await Promise.all([1, 2, 3].map(() => call(s.port, "GET", "/katy", cookie)));
			assert.deepEqual(loads.map((r) => r.status), [200, 200, 200]);
			assert.equal(katy.calls("status"), 1, "three loads at once: one status read");
			await call(s.port, "GET", "/katy", cookie);
			assert.equal(katy.calls("status"), 1, "a load within statusCacheMs: the kept answer");
			assert.equal(katy.calls("agents"), 4, "the pool is read on every load still (cheap)");
			await wait(1100);
			// nosedive-brij#164: past statusCacheMs the load doesn't wait on katy:status (300 ms here) again: it shows the
			// kept answer and reads it in the background for the next.
			const t0 = Date.now();
			const stale = await call(s.port, "GET", "/katy", cookie);
			assert.ok(Date.now() - t0 < 250, `past statusCacheMs, the kept answer at once (${Date.now() - t0} ms)`);
			assert.ok(stale.body.includes("Katy keeps no brains yet.") && stale.body.includes("katy-brains-age"), "the kept brains shown, saying how old they are");
			await until(() => katy.calls("status"), (n) => n === 2, 3000, "past statusCacheMs: read again, in the background");
		},
		{ katy: katy.launch, syncMs: false, statusCacheMs: 1000 },
	);
});

test("/katy waits on katy:status again only once its kept answer is ten times statusCacheMs old", async (t) => {
	const katy = countingKaty(t, { statusMs: 400 });
	await withServer(
		async (s) => {
			const cookie = { cookie: `brij_t_${s.port}=${s.token}` };
			await until(() => state(s), (v) => v.brij.conversation.ready, 8000, "katy serving");
			await call(s.port, "GET", "/katy", cookie);
			await wait(1100);
			const t0 = Date.now();
			await call(s.port, "GET", "/katy", cookie);
			assert.ok(Date.now() - t0 >= 350, `a kept answer that old is read again before the page ends (${Date.now() - t0} ms)`);
			assert.equal(katy.calls("status"), 2);
		},
		{ katy: katy.launch, syncMs: false, statusCacheMs: 100 },
	);
});

/** GET `path` and note when each chunk came, in ms from the request: the streamed page's progress. */
function timedGet(port: number, path: string, headers: Record<string, string>): Promise<{ status: number; chunks: { at: number; text: string }[] }> {
	return new Promise((done, fail) => {
		const t0 = Date.now();
		const req = request({ host: "127.0.0.1", port, method: "GET", path, headers: { host: `localhost:${port}`, ...headers } }, (res) => {
			const chunks: { at: number; text: string }[] = [];
			res.on("data", (d) => chunks.push({ at: Date.now() - t0, text: String(d) }));
			res.on("end", () => done({ status: res.statusCode ?? 0, chunks }));
		});
		req.on("error", fail);
		req.end();
	});
}

test("/katy streams: its top and placeholders at once, katy's reads in parallel, each section as its read ends, the slow status last", async (t) => {
	const katy = countingKaty(t, { statusMs: 1200 });
	await withServer(
		async (s) => {
			const cookie = { cookie: `brij_t_${s.port}=${s.token}` };
			await until(() => state(s), (v) => v.brij.conversation.ready, 8000, "katy serving");
			const r = await timedGet(s.port, "/katy", cookie);
			assert.equal(r.status, 200);
			// When the text so far first held `needle`: a marker split across chunks is still found, at the chunk that completes it.
			const when = (needle: string) => { let so = ""; for (const c of r.chunks) if ((so += c.text).includes(needle)) return c.at; return Infinity; };
			const shell = when('id="slot-brains"');
			const pool = when('id="fill-pool"');
			const brains = when('id="fill-brains"');
			const script = when("brijHire");
			assert.ok(shell < 300, `the top and placeholders before katy answers anything (${shell} ms)`);
			assert.ok(pool < 600, `the pool as soon as katy:agents answers, not after katy:status (${pool} ms)`);
			assert.ok(brains >= 1100 && brains < 3000, `the brains when katy:status answers (${brains} ms)`);
			assert.ok(script >= pool && script < brains, `the page's script once the pool and watches are in, before the brains (${script} ms)`);
			const body = r.chunks.map((c) => c.text).join("");
			assert.ok(body.indexOf('id="slot-pool"') < body.indexOf('id="fill-pool"') && body.trimEnd().endsWith("</html>"));
			// The reads went out together: katy:status started before katy:agents ended.
			const log = readFileSync(katy.logFile, "utf8").split("\n");
			assert.ok(log.indexOf("status start") < log.indexOf("agents end"), log.join(", "));
		},
		{ katy: katy.launch, syncMs: false },
	);
});
