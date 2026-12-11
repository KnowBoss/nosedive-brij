import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { brainHref, brainsView, LEFTOVER_TITLE, OLDER_KATY, ORPHANED_TITLE, size } from "./brains.ts";
import { katyPage } from "./page.ts";
import { call, until, withServer } from "./test-hero.ts";

// /katy's Brains (nosedive-brij#65): katy's local brains as katy:status lists them (nosedive-katy#101), each opening
// read-only from katy:brain. brij reads no brain file itself.

const A = "01a26000-0000-7000-8000-00000000000a";
const B = "01a26000-0000-7000-8000-00000000000b";
const NOW = Date.parse("2026-12-11T12:00:00Z");
const BRAINS = [
	{ key: "main", effortId: null, effort: "main", current: true, orphaned: false, path: ".nosedive/local/katy/efforts/main/BRAIN.md", changedAt: "2026-12-11T11:58:00Z", bytes: 812 },
	{ key: A, effortId: A, effort: "brij-ui", current: false, orphaned: false, path: `.nosedive/local/katy/efforts/${A}/BRAIN.md`, changedAt: "2026-12-11T09:00:00Z", bytes: 3482 },
	// An older katy parked it by name: listed under the id (`legacy`), read where it lies.
	{ key: B, effortId: B, effort: "katy-core", current: false, orphaned: false, leftover: false, legacy: true, path: ".nosedive/local/katy/efforts/katy-core/BRAIN.md", changedAt: "2026-12-09T12:00:00Z", bytes: 2048 },
	// A copy left under the effort's old name, beside the effort's own brain.
	{ key: "brij-ui", effortId: A, effort: "brij-ui", current: false, orphaned: false, leftover: true, legacy: false, path: ".nosedive/local/katy/efforts/brij-ui/BRAIN.md", changedAt: "2026-12-05T12:00:00Z", bytes: 640 },
	{ key: "old-name", effortId: null, effort: null, current: false, orphaned: true, path: ".nosedive/local/katy/efforts/old-name/BRAIN.md", changedAt: "2026-11-30T12:00:00Z", bytes: 120 },
];

test("brainsView keeps katy's order and fields; an orphan has no effort name; a leftover and a legacy one are flagged; junk rows drop", () => {
	const v = brainsView({ ok: true, brains: [...BRAINS, { effort: "no key" }, null] });
	assert.equal(v.why, null);
	assert.deepEqual(v.rows!.map((b) => [b.key, b.effort, b.current, b.orphaned, b.leftover, b.legacy]), [
		["main", "main", true, false, false, false],
		[A, "brij-ui", false, false, false, false],
		[B, "katy-core", false, false, false, true],
		["brij-ui", "brij-ui", false, false, true, false],
		["old-name", null, false, true, false, false],
	]);
	assert.equal(v.rows![1]!.effortId, A);
	assert.equal(v.rows![1]!.bytes, 3482);
	assert.equal(v.rows![3]!.effortId, A, "a leftover names its effort");
	// Were both set, orphaned wins: there is no effort to name.
	assert.deepEqual(brainsView({ brains: [{ key: "x", orphaned: true, leftover: true, effort: "x" }] }).rows!.map((b) => [b.orphaned, b.leftover, b.effort]), [[true, false, null]]);
});

test("brainsView: katy's brainsError with no brains is the reason, not an empty list", () => {
	assert.deepEqual(brainsView({ brains: [], brainsError: "katy can't read x (EACCES)" }), { rows: null, why: "katy couldn't read them (katy can't read x (EACCES))" });
	assert.deepEqual(brainsView({ brains: [] }), { rows: [], why: null });
});

test("brainsView: katy:status without brains (an older katy) is a note, never an error", () => {
	assert.deepEqual(brainsView({ ok: true, state: "listening" }), { rows: null, why: OLDER_KATY });
	assert.deepEqual(brainsView(null), { rows: null, why: OLDER_KATY });
	assert.deepEqual(brainsView({ brains: "nope" }), { rows: null, why: OLDER_KATY });
});

test("size reads bytes, KB and MB", () => {
	assert.deepEqual([size(812), size(3482), size(5 * 1024 * 1024), size(null)], ["812 B", "3.4 KB", "5.0 MB", ""]);
});

test("/katy lists the brains: current first and tagged, parked ones by effort name, a leftover and an orphan tagged apart, each with when and size, linked read-only", () => {
	const html = katyPage({ agents: [], why: null }, NOW, "n", null, false, brainsView({ brains: BRAINS }));
	const rows = [...html.matchAll(/<li class="brain" data-testid="katy-brain" data-key="([^"]+)" data-current="(\w+)" data-orphaned="(\w+)" data-leftover="(\w+)" data-legacy="(\w+)">([\s\S]*?)<\/li>/g)];
	assert.deepEqual(rows.map((r) => [r[1], r[2], r[3], r[4], r[5]]), [
		["main", "true", "false", "false", "false"],
		[A, "false", "false", "false", "false"],
		[B, "false", "false", "false", "true"],
		["brij-ui", "false", "false", "true", "false"],
		["old-name", "false", "true", "false", "false"],
	]);
	const [main, a, legacy, leftover, orphan] = rows.map((r) => r[6]!);
	assert.ok(legacy.includes(`<a href="/katy/brain/${B}"`) && legacy.includes('<span class="name">katy-core</span>') && !legacy.includes("tag"), "a legacy one links by its effort's id and looks like any other");
	assert.ok(leftover.includes('<a href="/katy/brain/brij-ui"') && leftover.includes(`<span class="name">brij-ui</span><span class="tag leftover" title="${LEFTOVER_TITLE.replace(/'/g, "&#39;")}">leftover</span>`), leftover);
	assert.ok(!leftover.includes("orphaned"), "a leftover is not an orphan");
	assert.ok(orphan.includes(`title="${ORPHANED_TITLE.replace(/'/g, "&#39;")}"`), orphan);
	assert.ok(main.includes('<span class="name">main</span><span class="tag current">current</span>'), main);
	assert.ok(main.includes("changed 2 min ago · 812 B"), main);
	assert.ok(a.includes(`<a href="/katy/brain/${A}"`) && a.includes('<span class="name">brij-ui</span>') && !a.includes("tag"), a);
	assert.ok(a.includes("changed 3 h ago · 3.4 KB"), a);
	assert.ok(orphan.includes('<span class="name">old-name</span><span class="tag orphaned"'), "an orphan shows its folder, tagged, never hidden");
	assert.ok(orphan.includes("changed 11 d ago · 120 B"), orphan);
	assert.equal(brainHref("a b/c"), "/katy/brain/a%20b%2Fc");
});

test("/katy's Brains: an older katy gets a short note, no katy no section, none yet says so; names are escaped", () => {
	const older = katyPage({ agents: [], why: null }, NOW, "n", null, false, brainsView({ ok: true }));
	assert.ok(older.includes(`data-testid="katy-brains-why">Katy's brains: ${OLDER_KATY.replace(/'/g, "&#39;")}.</p>`), older);
	assert.ok(!older.includes('data-testid="katy-brain"'));
	assert.ok(!katyPage({ agents: [], why: null }, NOW, "n", null, false, null).includes("katy-brains"), "no katy: no Brains section");
	assert.ok(katyPage({ agents: [], why: null }, NOW, "n", null, false, { rows: [], why: null }).includes("Katy keeps no brains yet."));
	const evil = katyPage({ agents: [], why: null }, NOW, "n", null, false, brainsView({ brains: [{ ...BRAINS[1], effort: "<b>x</b>" }] }));
	assert.ok(evil.includes("&lt;b&gt;x&lt;/b&gt;") && !evil.includes("<b>x</b>"));
});

// A stand-in katy:rpc serving the brains contract: katy:status with (or, `older`, without) `brains`, and katy:brain.
const dirs: string[] = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
function standIn(older = false) {
	const dir = mkdtempSync(join(tmpdir(), "brij-brains-"));
	dirs.push(dir);
	const file = join(dir, "katy-standin.mjs");
	const texts = { main: "# Brain\n\nOn main.", [A]: "# Brain\n\n## Waiting on the pilot\n\n- **review** the <b>brij</b> PR\n" };
	writeFileSync(file, `
import { createInterface } from "node:readline";
const out = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
out({ event: "ready", protocol: "1", version: "1.30.0", katy: null, hero: null });
const brains = ${JSON.stringify(older ? null : BRAINS)};
const texts = ${JSON.stringify(texts)};
createInterface({ input: process.stdin }).on("line", (line) => {
	const m = JSON.parse(line);
	if (m.method === "status") return out({ id: m.id, ok: true, result: brains ? { state: "listening", brains } : { state: "listening" } });
	if (m.method === "brain") {
		// As katy: the brain is params.brain; params.key is the call's idempotency key, never a brain.
		const b = brains && typeof m.params.brain === "string" && brains.find((x) => x.key === m.params.brain);
		if (!b) return out({ id: m.id, ok: false, error: "no brain " + m.params.brain, code: "no-brain", status: 404 });
		return out({ id: m.id, ok: true, result: { key: b.key, effort: b.effort, text: texts[b.key] ?? "" } });
	}
	if (m.method === "agents") return out({ id: m.id, ok: true, result: { roster: [] } });
	if (m.method === "thread") return out({ id: m.id, ok: true, result: { threads: [], items: [] } });
	out({ id: m.id, ok: true, result: {} });
});
`);
	return { command: process.execPath, args: [file] };
}

test("GET /katy shows katy's brains from katy:status, and /katy/brain/<key> opens one read-only from katy:brain", async () => {
	await withServer(
		async (s) => {
			const cookie = `brij_t_${s.port}=${s.token}`;
			const k = await until(() => call(s.port, "GET", "/katy", { cookie }), (r) => r.body.includes('data-testid="katy-brain"'), 10_000, "the brains");
			assert.ok(k.body.includes(`data-key="${A}"`) && k.body.includes('<span class="name">katy-core</span>') && k.body.includes('data-orphaned="true"'), "the list");
			assert.equal((await call(s.port, "GET", `/katy/brain/${A}`)).status, 401, "behind the token");
			const r = await call(s.port, "GET", `/katy/brain/${A}`, { cookie });
			assert.equal(r.status, 200, r.body);
			assert.match(String(r.headers["content-security-policy"]), /script-src 'nonce-[^']+'; .*frame-ancestors 'self'/);
			assert.equal(r.headers["x-frame-options"], "SAMEORIGIN");
			const src = JSON.parse(/<script type="application\/json" id="src">([\s\S]*?)<\/script>/.exec(r.body)![1]!);
			assert.equal(src.source, "brain brij-ui");
			assert.equal(src.front.name, "brij-ui", "the card names its effort");
			assert.ok(src.front.body.includes("## Waiting on the pilot"), "katy:brain's text");
			assert.ok(!r.body.includes("<b>brij</b>"), "the text is data, never markup");
			const none = await call(s.port, "GET", "/katy/brain/nope", { cookie });
			assert.equal(none.status, 404);
			assert.ok(none.body.includes("katy keeps no brain by that key") && none.body.includes('href="/katy"'), none.body);
			// A malformed name is katy's no-brain too: the same 404 page.
			const bad = await call(s.port, "GET", `/katy/brain/${encodeURIComponent("../a b")}`, { cookie });
			assert.equal(bad.status, 404);
			assert.ok(bad.body.includes("katy keeps no brain by that key"), bad.body);
			// A leftover opens by its folder's name.
			assert.equal((await call(s.port, "GET", "/katy/brain/brij-ui", { cookie })).status, 200);
		},
		{ katy: standIn() },
	);
});

test("GET /katy with an older katy (no brains in katy:status) says it needs a newer katy, never an error", async () => {
	await withServer(
		async (s) => {
			const cookie = `brij_t_${s.port}=${s.token}`;
			const k = await until(() => call(s.port, "GET", "/katy", { cookie }), (r) => r.body.includes("katy-brains-why"), 10_000, "the note");
			assert.equal(k.status, 200);
			assert.ok(k.body.includes("needs a newer katy"));
		},
		{ katy: standIn(true) },
	);
});
