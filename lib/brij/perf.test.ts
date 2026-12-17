import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { call, until, withServer } from "./test-hero.ts";

// What brij asks of katy, counted: katy:efforts and katy:status cost seconds of git work in katy on a big hero, so brij
// asks for them only when their answer can have moved, one at a time, and keeps status's answer a while.

/**
 * A stand-in katy:rpc that logs each call's start and end (`<method> start|end`) to `log`, answers efforts after
 * `effortsMs` and status after `statusMs`, and sends `events` (each `[ms after ready, event]`).
 */
function countingKaty(opts: { effortsMs?: number; statusMs?: number; events?: [number, Record<string, unknown>][] } = {}) {
	const dir = mkdtempSync(join(tmpdir(), "brij-counting-"));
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
	return { launch: { command: process.execPath, args: [file] }, calls, most };
}
const auth = (s: { token: string }) => ({ "x-brij-token": s.token });
const state = async (s: { port: number; token: string }) => JSON.parse((await call(s.port, "GET", "/api/state", auth(s))).body);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const changed = { event: "changed", katy: null };

test("a plain conversation change reads katy's efforts no more: only katy's effort event does (a sweep's 2 changes a second for 3 s: 0 reads)", async () => {
	// After the first read: six changes half a second apart, then katy's effort event at 5 s.
	const events: [number, Record<string, unknown>][] = Array.from({ length: 6 }, (_, i) => [500 + i * 500, changed]);
	events.push([5000, { event: "effort", effort: "brij-ui", branch: "effort/brij-ui", via: "katy" }]);
	const katy = countingKaty({ events });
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

test("katy's efforts are read one at a time: a burst of effort events while one read runs is one more read", async () => {
	// Six effort events within 100 ms, while a read (600 ms) runs.
	const events: [number, Record<string, unknown>][] = Array.from({ length: 6 }, (_, i) => [100 + i * 20, { event: "effort", effort: null, branch: "main", via: "head" }]);
	const katy = countingKaty({ effortsMs: 600, events });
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

test("/katy keeps katy:status's answer for statusCacheMs and shares one read: three loads at once, then one more, are one status call", async () => {
	const katy = countingKaty({ statusMs: 300 });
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
			await call(s.port, "GET", "/katy", cookie);
			assert.equal(katy.calls("status"), 2, "past statusCacheMs: read again");
		},
		{ katy: katy.launch, syncMs: false, statusCacheMs: 1000 },
	);
});
