import assert from "node:assert/strict";
import { request } from "node:http";
import { test } from "node:test";
import { page } from "./page.ts";
import { until, withServer } from "./test-hero.ts";

test("a page that asks for slow pings gets every fourth; one from before brij offered them keeps them all", async () => {
	await withServer(async (s) => {
		const open = (path: string) => {
			const seen = { pings: 0, state: false };
			const req = request({ host: "127.0.0.1", port: s.port, path, headers: { host: `localhost:${s.port}`, "x-brij-token": s.token } }, (res) => res.on("data", (d) => {
				seen.pings += String(d).split("event: ping\n").length - 1;
				seen.state ||= String(d).includes("event: state\n");
			}));
			req.on("error", () => undefined);
			req.end();
			return { seen, close: () => req.destroy() };
		};
		const old = open("/api/events"), slow = open("/api/events?ping=slow");
		try {
			await until(() => [old.seen.state, slow.seen.state], (v) => v.every(Boolean), 8000, "both pages' events");
			const from = { old: old.seen.pings, slow: slow.seen.pings };
			await until(() => old.seen.pings - from.old, (n) => n >= 12, 8000, "twelve pings on the old page");
			const got = slow.seen.pings - from.slow;
			assert.ok(got >= 2 && got <= 4, `about one in four on the new page (${got})`);
		} finally { old.close(); slow.close(); }
	}, { pingMs: 100 });
});

test("brij's own page asks for slow pings, and waits for more than two of them before it calls the connection lost", () => {
	const html = page("nonce");
	assert.ok(html.includes('new EventSource("/api/events?ping=slow")'));
	const wait = Number(html.match(/S\.lastPing > (\d+)\)/)![1]);
	assert.ok(wait > 2 * 4 * 5000, `${wait} ms`);
});
