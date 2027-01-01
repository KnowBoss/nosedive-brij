import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { test } from "node:test";
import { katyShell, page } from "./page.ts";
import { askSwitch, PROVIDER_JS, providerSection, providersOf, readProviders, watchProviders } from "./provider.ts";
import { call, tempDir, until, withServer } from "./test-hero.ts";

const NOW = Date.parse("2027-01-01T20:00:00Z");
const status = (extra: Record<string, unknown> = {}) => ({
	version: 1, pid: process.pid, at: new Date().toISOString(), active: "claude", switching: null, refused: null,
	harnesses: [
		{ harness: "claude", signedIn: true, session: true, model: "claude-opus-5-6", limits: [{ name: "Weekly limit", usedPercent: 92, resetsAt: "2027-01-01T23:00:00Z" }], checkedAt: "2027-01-01T19:59:00Z" },
		{ harness: "codex", signedIn: true, session: false, limits: [{ name: "5-hour limit", usedPercent: 26.4, resetsAt: "2027-01-01T19:00:00Z" }] },
	],
	...extra,
});
const folder = (hero: string) => join(hero, ".nosedive", "local", "katydid");
const put = (hero: string, value: unknown) => {
	mkdirSync(folder(hero), { recursive: true });
	writeFileSync(join(folder(hero), "harnesses.json"), JSON.stringify(value));
};
const asked = (hero: string) => JSON.parse(readFileSync(join(folder(hero), "switch.json"), "utf8"));

test("only katydid's own shape counts, and only while its process runs", () => {
	assert.equal(providersOf(status())?.active, "claude");
	assert.equal(providersOf(status(), () => false), null, "left behind by a crash");
	assert.equal(providersOf(status({ at: new Date(Date.now() - 86_400_000).toISOString() })), null, "its process id is another program's now");
	const no = (at: string) => providersOf(status({ refused: { harness: "codex", why: "limit", at } }));
	assert.notDeepEqual(no("2027-01-01T19:00:00Z"), no("2027-01-01T19:00:05Z"), "the same refusal again is news, so the page redraws");
	for (const bad of [null, [], "x", {}, status({ version: 2 }), status({ active: "other" }), status({ pid: "1" }), status({ harnesses: [] }), status({ harnesses: {} })]) assert.equal(providersOf(bad), null);
	const odd = providersOf(status({ harnesses: [{ harness: "claude", limits: [{ name: "x", usedPercent: 400, resetsAt: "never" }, { name: 3, usedPercent: 1 }] }, { harness: "claude" }, { harness: "evil" }] }));
	assert.deepEqual(odd?.rows, [{ harness: "claude", signedIn: false, session: false, model: null, limits: [{ name: "x", usedPercent: 100, resetsAt: null }], checkedAt: null }]);
});

test("the section: who is Katy, each one's usage, a button for the other; nothing without katydid", () => {
	assert.equal(providerSection(null, NOW), "");
	const html = providerSection(providersOf(status()), NOW);
	assert.match(html, /katy-provider-claude"><div class="head"><strong>Claude<\/strong><span class="st">Katy now<\/span><span class="mute">claude-opus-5-6<\/span><\/div>/);
	assert.match(html, /<li class="hot"><span>Weekly limit<\/span><meter[^>]*value="92"[^>]*>92%<\/meter><span>92% used<\/span><span class="mute">resets in 3h<\/span>/);
	assert.match(html, /has reset since the last check/, "a limit past its reset never shows the old figure");
	assert.ok(!html.includes("26% used"));
	const sum = (extra: Record<string, unknown>) => /data-sum="([^"]*)"(?: data-hot="([^"]*)")?/.exec(providerSection(providersOf(status(extra)), NOW))!.slice(1);
	assert.deepEqual(sum({}), ["Claude", "Weekly limit 92% used"]);
	assert.deepEqual(sum({ active: "codex" }), ["Codex", undefined], "a limit past its reset warns of nothing");
	assert.deepEqual(sum({ switching: "codex" }), ["Claude, moving to Codex", "Weekly limit 92% used"]);
	assert.deepEqual(sum({ refused: { harness: "codex", why: "limit" } }), ["Claude", "Codex couldn&#39;t take over, Weekly limit 92% used"]);
	assert.match(html, /data-switch="codex"[^>]*title="Katy starts a new Codex session">Switch to Codex</);
	assert.ok(!html.includes('data-switch="claude"'));
	const moving = providerSection(providersOf(status({ switching: "codex" })), NOW);
	assert.match(moving, /data-switch="codex"[^>]* disabled data-off>/, "off, and no other button's request turns it back on");
	assert.match(moving, /Moving Katy to Codex/);
	assert.match(providerSection(providersOf(status({ refused: { harness: "codex", why: "<b>limit</b>" } })), NOW), /Codex couldn&#39;t take over, so Katy stays on Claude: &lt;b&gt;limit&lt;\/b&gt;/);
	const out = status();
	out.harnesses[1]!.signedIn = false;
	assert.match(providerSection(providersOf(out), NOW), /not signed in<\/span><button[^>]* disabled data-off>/);
});

test("a switch is asked for once, and only of a provider that can take it", async (t) => {
	const hero = tempDir("brij-provider-", t);
	await assert.rejects(askSwitch(hero, "codex"), /isn't awake/);
	put(hero, status());
	assert.equal((await askSwitch(hero, "claude")).switching, null);
	assert.ok(!existsSync(join(folder(hero), "switch.json")), "she is on it already");
	assert.equal((await askSwitch(hero, "codex")).switching, "codex");
	const first = asked(hero);
	assert.deepEqual([first.harness, first.ifOther], ["codex", true]);
	assert.equal((await readProviders(hero))?.switching, "codex", "shown before katydid takes it");
	await askSwitch(hero, "codex");
	assert.deepEqual(asked(hero), first, "a second click asks nothing more");
	await assert.rejects(askSwitch(hero, "claude"), /moving to Codex/);
	rmSync(join(folder(hero), "switch.json"));
	const both = await Promise.all([askSwitch(hero, "codex"), askSwitch(hero, "codex"), askSwitch(hero, "codex")]);
	assert.deepEqual(both.map((p) => p.switching), ["codex", "codex", "codex"], "tabs at once: one request, the same answer");
	assert.deepEqual(readdirSync(folder(hero)).sort(), ["harnesses.json", "switch.json"], "nothing left over");
	rmSync(join(folder(hero), "switch.json"));
	const out = status();
	out.harnesses[1]!.signedIn = false;
	put(hero, out);
	await assert.rejects(askSwitch(hero, "codex"), /isn't signed in/);
});

test("the watcher pokes for its two files, also once the folder is made", async (t) => {
	const hero = tempDir("brij-provider-", t);
	mkdirSync(join(hero, ".nosedive", "local"), { recursive: true });
	let pokes = 0;
	const w = watchProviders(hero, () => pokes++);
	t.after(() => w.close());
	put(hero, status());
	await until(() => pokes, (n) => n > 0, 5000, "the folder's first poke");
	await new Promise((r) => setTimeout(r, 200));
	const before = pokes;
	writeFileSync(join(folder(hero), "katy.json"), "{}");
	await new Promise((r) => setTimeout(r, 200));
	assert.equal(pokes, before, "another file is not its business");
	put(hero, status({ active: "codex" }));
	await until(() => pokes, (n) => n > before, 5000, "a change's poke");
});

test("/katy's script: a click asks brij's page once and draws its answer, a refusal shows, and a redraw keeps the keyboard's place", async () => {
	const focused: string[] = [], sums: string[] = [], calls: string[] = [];
	const say = { textContent: "" }, announcer = { textContent: "" };
	const disc = { focus: () => focused.push("disc") };
	const button = { disabled: false, getAttribute: () => "codex", closest: () => button, focus: () => focused.push("codex") };
	const pane = { hidden: false, querySelector: () => disc };
	let html = "", click: (ev: unknown) => void = () => undefined, enabled = true;
	const slot = { contains: (n: unknown) => n === button, closest: () => pane, querySelector: () => (enabled ? button : null), addEventListener: (_: string, f: typeof click) => (click = f), set innerHTML(v: string) { html = v; say.textContent = v; } };
	const document = { activeElement: button as unknown, getElementById: (id: string) => ({ "slot-provider": slot, switchsay: say, movesay: announcer })[id] ?? null };
	let answer: Record<string, unknown> = { ok: true, html: "moving" };
	const window: Record<string, unknown> = { brijSum: (k: string) => sums.push(k), parent: { brijSwitch: async (to: string) => (calls.push(to), answer) } };
	new Function("window", "document", PROVIDER_JS)(window, document);
	const draw = window.brijProvider as (h: string) => void;
	draw("first");
	assert.deepEqual([focused, sums, pane.hidden, announcer.textContent], [["codex"], ["provider"], false, "first"]);
	enabled = false;
	click({ target: button });
	click({ target: button });
	await new Promise((r) => setImmediate(r));
	assert.deepEqual([calls, html, announcer.textContent], [["codex"], "moving", "moving"], "one request, and its answer drawn with no event");
	assert.equal(focused.at(-1), "disc", "no button to return to: the section's heading");
	draw("");
	assert.equal(pane.hidden, true, "katydid asleep: no empty pane");
	draw("back");
	assert.equal(pane.hidden, false);
	answer = { ok: false, error: "no seat" };
	click({ target: button });
	await new Promise((r) => setImmediate(r));
	assert.equal(say.textContent, "no seat");
	window.parent = window;
	click({ target: button });
	assert.match(say.textContent, /left frame/);
	assert.ok(page("n", "k").includes('api("/api/provider-switch", { harness: String(to || ""), key: APPROVER })'));
	const shell = katyShell("n", null, NOW, "<p>usage</p>");
	assert.ok(shell.includes("window.brijProvider = function") && shell.includes("#slot-provider{display:block}"), "its script comes with it, and it shows without script");
	assert.ok(!/slot-provider|brijProvider/.test(katyShell("n", null, NOW)));
});

test("over brij: a hero without katydid sees no section; with it, the page alone can switch, and a change is pushed", async () => {
	await withServer(async (s, _t, dir) => {
		const auth = { "x-brij-token": s.token };
		const katy = async () => (await call(s.port, "GET", "/katy", auth)).body;
		assert.ok((await katy()).includes('data-pane="team"') && !(await katy()).includes('data-pane="provider"'), "no pane at all");
		const key = JSON.parse((await call(s.port, "GET", "/", auth)).body.match(/var APPROVER = ("[^"]*");/)![1]!) as string;
		const same = { ...auth, origin: `http://localhost:${s.port}`, "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors" };
		const ask = (harness: string, headers: Record<string, string> = same) => call(s.port, "POST", "/api/provider-switch", headers, { harness, key });
		assert.equal((await ask("codex")).status, 409, "katydid isn't awake");
		put(dir, status());
		assert.ok((await katy()).includes('data-testid="katy-provider"'));
		assert.equal((await ask("codex", auth)).status, 403, "the token alone can't");
		assert.equal((await ask("gpt")).status, 400);
		let text = "";
		const req = request({ host: "127.0.0.1", port: s.port, path: "/api/events", headers: { host: `localhost:${s.port}`, ...auth } }, (res) => res.on("data", (d) => (text += d)));
		req.on("error", () => undefined);
		req.end();
		try {
			await until(() => text, (v) => v.includes("event: state"), 8000, "the page's events");
			const r = await ask("codex");
			assert.deepEqual([r.status, JSON.parse(r.body)], [200, { active: "claude", switching: "codex", html: providerSection((await readProviders(dir)), Date.now()) }]);
			assert.equal(asked(dir).harness, "codex");
			await until(() => text, (v) => /event: provider\ndata: .*Moving Katy to Codex/.test(v), 8000, "the switch under way");
			rmSync(join(folder(dir), "switch.json"));
			put(dir, status({ active: "codex" }));
			await until(() => text, (v) => /event: provider\ndata: [^\n]*data-switch=\\"claude\\"/.test(v), 8000, "Katy on Codex");
		} finally {
			req.destroy();
		}
	});
});
