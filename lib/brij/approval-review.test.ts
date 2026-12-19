import assert from "node:assert/strict";
import { test } from "node:test";
import { APPROVAL_REVIEW, reviewOf, reviewPref } from "./approval-review.ts";
import { katyPrefs, page } from "./page.ts";
import { prefsSection } from "./katy-layout.ts";
import { call, katyRpcAtLeast, until, withServer } from "./test-hero.ts";

// /katy's "Katy reviews approval cards" (nosedive-katy#292): katy keeps the setting and does the reviewing
// (katy:approval-review, katy-rpc 1.28.12); brij shows the toggle, sets it over its rpc, and marks the cards.

test("reviewPref: the toggle, checked as katy says, and its words in Preferences' summary; nothing from a katy without it", () => {
	assert.equal(reviewPref(null), null);
	const on = reviewPref({ on: true })!;
	assert.match(on.html, /<input type="checkbox" id="reviewtoggle" data-testid="katy-review-toggle" checked/);
	assert.match(on.html, /Katy reviews approval cards/);
	assert.match(on.html, /<p class="mute" id="reviewsay"[^>]*>On: Katy recommends/);
	assert.match(on.html, /data-sum-on="Katy reviews cards" data-sum-off="Katy doesn&#39;t review cards"/, "the script swaps the summary's words as it switches");
	assert.equal(on.sum, "Katy reviews cards");
	const off = reviewPref({ on: false })!;
	assert.doesNotMatch(off.html, / checked/);
	assert.match(off.html, />Off: cards still reach Katy/);
	assert.equal(off.sum, "Katy doesn't review cards");
	// In Preferences, under its Approval cards sub-heading, its words the pane's summary.
	const prefs = katyPrefs({ on: false });
	assert.ok(prefs.startsWith(`<section data-testid="katy-prefs" data-sum="Katy doesn&#39;t review cards · sound off"><h3 class="sub" data-testid="katy-prefs-cards">Approval cards</h3><div class="pref" data-pref-sum="Katy doesn&#39;t review cards"><div data-testid="katy-review">`), prefs);
	assert.ok(!katyPrefs(null).includes("Approval cards"), "a group with nothing in it is left out");
	assert.match(prefsSection({ cards: [null], browser: [] }), /data-sum="none"><p class="mute" data-testid="katy-prefs-none">Nothing to set here yet/);
	assert.deepEqual([reviewOf({ approvalReview: { on: false, pending: [] } }), reviewOf({ approvalReview: { on: "yes" } }), reviewOf(null)], [{ on: false }, null, null]);
	assert.deepEqual(APPROVAL_REVIEW, [1, 28, 12]);
});

test("the page: a card with no recommendation shows Katy reviewing… while review is on; one gone unreviewed at its expiry says so", () => {
	const p = page("n", "k");
	assert.ok(p.includes('function reviewing(a) { return S.approvalReview === true && !reviewedOf(a); }') && p.includes('function reviewedOf(a) { return a.reviewed === true || Boolean(recOf(a)); }'), "katy's own reviewed, else a recommendation");
	assert.ok(p.includes('el("span", "recchip reviewing", "Katy reviewing…")'));
	assert.ok(p.includes('S.approvalReview = d.approvalReview === true;'), "an older katy (no approvalReview) marks nothing");
	assert.ok(p.includes('notify("Expired before Katy reviewed it: "'));
	assert.ok(p.includes("renderApprovals(); delete S.deciding[a.id];"), "a card the pilot decided here says nothing as it goes: its decision is in flight until its removal renders");
	assert.ok(p.includes('window.brijApprovalReview = function (on) {') && p.includes('api("/api/approval-review", { on: Boolean(on), key: APPROVER })'));
});

type Served = { port: number; token: string };
const auth = (s: Served) => ({ "x-brij-token": s.token });
const post = async (s: Served, path: string, body: unknown, headers: Record<string, string> = {}) => {
	const r = await call(s.port, "POST", path, { ...auth(s), ...headers }, body);
	return { status: r.status, body: JSON.parse(r.body || "{}") };
};
async function pageOf(s: Served) {
	const html = (await call(s.port, "GET", "/", auth(s))).body;
	const key = JSON.parse(html.match(/var APPROVER = ("[^"]*");/)![1]!) as string;
	const headers = { origin: `http://localhost:${s.port}`, "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors" };
	return (path: string, body: Record<string, unknown>) => post(s, path, { ...body, key }, headers);
}
const ready = (s: Served) => until(async () => JSON.parse((await call(s.port, "GET", "/api/state", auth(s))).body), (v) => v.brij.conversation.ready, 8000, "katy:rpc's ready");

test("approval review over brij: a katy before katy-rpc 1.28.12 is said so, and /katy shows no toggle", { skip: katyRpcAtLeast(...APPROVAL_REVIEW) && "this katy has approval review" }, async () => {
	await withServer(async (s) => {
		await ready(s);
		const page = await pageOf(s);
		assert.equal((await post(s, "/api/approval-review", { on: false })).status, 403, "the token alone can't");
		const old = await page("/api/approval-review", { on: false });
		assert.deepEqual([old.status, old.body.code], [409, "katy-version"]);
		assert.doesNotMatch((await call(s.port, "GET", "/katy", auth(s))).body, /katy-review-toggle/);
	});
});

test("approval review over brij: page-only; /katy shows the toggle as katy has it, and the switch reaches katy", { skip: !katyRpcAtLeast(...APPROVAL_REVIEW) && "needs katy-rpc 1.28.12 (nosedive-katy#292)" }, async () => {
	await withServer(async (s) => {
		await ready(s);
		const page = await pageOf(s);
		const shown = await until(async () => (await call(s.port, "GET", "/katy", auth(s))).body, (html) => html.includes("katy-review-toggle"), 5000, "the toggle");
		assert.match(shown, /id="reviewtoggle" data-testid="katy-review-toggle" checked/, "on by default");
		assert.equal((await post(s, "/api/approval-review", { on: false })).status, 403, "the token alone can't");
		assert.equal((await page("/api/approval-review", { on: "off" })).status, 400);
		const off = await page("/api/approval-review", { on: false });
		assert.deepEqual([off.status, off.body.on], [200, false]);
		assert.doesNotMatch((await call(s.port, "GET", "/katy", auth(s))).body, /data-testid="katy-review-toggle" checked/);
		const on = await page("/api/approval-review", { on: true });
		assert.deepEqual([on.status, on.body.on], [200, true]);
		assert.match((await call(s.port, "GET", "/katy", auth(s))).body, /data-testid="katy-review-toggle" checked/);
	});
});
