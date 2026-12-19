import assert from "node:assert/strict";
import { test } from "node:test";
import { alertPrefs, APPROVE_WAIT, waitOf, waitPref } from "./card-alerts.ts";
import { katyPage, katyPrefs, page } from "./page.ts";
import { call, katyRpcAtLeast, until, withServer } from "./test-hero.ts";

// New approval cards, noticed (nosedive-brij#180): a notification once granted, a tab badge, an opt-in sound (off by
// default), and /katy's approve wait over katy:approve-wait (katy-rpc 1.28.19, nosedive-katy#305).

test("Preferences' alerts: the wait row under Approval cards from a katy that has it; the sound off and its test, and notifications' state, under This browser", () => {
	const none = katyPrefs(null, null);
	assert.doesNotMatch(none, /katy-wait/, "an older katy: no wait row");
	assert.equal(waitPref(null), null);
	assert.ok(!none.includes("Approval cards") && none.includes('<h3 class="sub" data-testid="katy-prefs-browser">This browser</h3>'), "no katy settings: only This browser");
	assert.match(none, /<section data-testid="katy-prefs" data-sum="sound off">/, "the sound's words in the summary; the script adds the notifications'");
	assert.deepEqual(alertPrefs().map((p) => p.sum), ["sound off", ""]);
	assert.match(none, /<input type="checkbox" id="soundtoggle" data-testid="katy-sound-toggle" disabled>/, "the sound is off unless the pilot turns it on (and disabled until the script wires it)");
	assert.doesNotMatch(none, /soundtoggle"[^>]* checked/);
	assert.match(none, /<button type="button" id="soundtest" data-testid="katy-sound-test" disabled data-off>Test sound<\/button>/);
	assert.match(none, /id="notifyask" data-testid="katy-notify-ask" hidden>Allow notifications/, "brij asks only when the pilot clicks");
	const wait = katyPrefs({ on: true }, { seconds: 120, minSeconds: 5, maxSeconds: 500, source: "katy-md" });
	assert.match(wait, /<section data-testid="katy-prefs" data-sum="Katy reviews cards · cards wait 120 s · sound off"><h3 class="sub" data-testid="katy-prefs-cards">Approval cards<\/h3><div class="pref" data-pref-sum="Katy reviews cards">.*<div class="pref" data-pref-sum="cards wait 120 s"><form class="wait"/);
	assert.ok(wait.indexOf("katy-wait-form") < wait.indexOf("This browser") && wait.indexOf("This browser") < wait.indexOf("soundtoggle"), "the wait under Approval cards, the sound under This browser");
	assert.match(wait, /<input type="number" id="waitsecs" data-testid="katy-wait" min="5" max="500" step="1" required value="120" data-was="120">/);
	assert.match(wait, /\(from your KATY\.md; 5 to 500\)/);
	assert.match(wait, /When an agent's permission request runs out of time unanswered, the agent is told to stop and report, and Katy keeps the ask for you to Allow or Deny\. A card made with katy:approval-request just expires\./, "only a hook's card is kept");
	assert.deepEqual([
		waitOf({ approveWait: { waitMs: 300_000, seconds: 300, source: "default", minSeconds: 5, maxSeconds: 500 } }),
		waitOf({ approveWait: { seconds: "300", minSeconds: 5, maxSeconds: 500 } }),
		waitOf(null),
	], [{ seconds: 300, minSeconds: 5, maxSeconds: 500, source: "default" }, null, null]);
	assert.deepEqual(APPROVE_WAIT, [1, 28, 19]);
});

test("the page: a new card notifies (once granted, while brij isn't in front), badges the tab, and chimes only when the pilot turned the sound on", () => {
	const p = page("n", "k");
	assert.ok(p.includes("cardsArrived(S.approvals);"), "each approvals event looks for new cards");
	// freshCards, run: the first list only marks; a new id is fresh once; only the ids waiting now are kept.
	const fresh = new Function(`${p.slice(p.indexOf("var cardsSeen = null;"), p.indexOf("function cardsArrived("))}; return { freshCards, seen: () => cardsSeen };`)() as { freshCards: (l: { id: string }[]) => { id: string }[]; seen: () => Record<string, true> };
	const ids = (l: { id: string }[]) => l.map((a) => a.id);
	assert.deepEqual(ids(fresh.freshCards([{ id: "a" }])), [], "already waiting at load");
	assert.deepEqual(ids(fresh.freshCards([{ id: "a" }, { id: "b" }])), ["b"]);
	assert.deepEqual(ids(fresh.freshCards([{ id: "b" }])), []);
	assert.deepEqual(Object.keys(fresh.seen()), ["b"], "a gone card's id is dropped");
	assert.deepEqual(ids(fresh.freshCards([{ id: "b" }, { id: "c" }, { id: "c" }])), ["c"]);
	assert.ok(p.includes('if (notifyState() !== "granted") return;'), "no notification without the pilot's grant");
	assert.ok(p.includes('tag: "brij-card-" + a.id, silent: true });'), "a silent notification: the opt-in chime is the only sound");
	// cardNotification, run: the body never names the call, whichever katy made the card.
	const shown: { title: string; body: string }[] = [];
	const notifyOf = (brij: Record<string, unknown>) => new Function("S", "Notification", "document", "window", "notifyState", `${p.slice(p.indexOf("function cardNotification("), p.indexOf("// The tab's icon"))}; return cardNotification;`)(
		{ brij }, function (this: unknown, title: string, o: { body: string }) { shown.push({ title, body: o.body }); return { close() {} }; }, { visibilityState: "hidden" }, { focus() {} }, () => "granted",
	) as (a: Record<string, unknown>) => void;
	notifyOf({ keepsExpired: true })({ id: "c1", askerShort: "ada", summary: "run `git push`" });
	notifyOf({})({ id: "c2", askerShort: "ada", summary: "run `curl https://bob:hunt`" });
	assert.deepEqual(shown, [{ title: "Approve? ada asks", body: "An approval card waits in brij" }, { title: "Approve? ada asks", body: "An approval card waits in brij" }]);
	assert.ok(!/Notification\.requestPermission/.test(p), "the main page never asks for notifications");
	assert.ok(p.includes("if (cardSoundOn()) cardChime();"), "the sound only when on");
	assert.ok(p.includes('function cardSoundOn() { try { return localStorage.getItem(cardSoundKey()) === "on"; } catch (e) { return false; } }'), "off by default: on only once set");
	assert.ok(p.includes('return "brij-card-sound-" + location.port + "-" + ((S.brij && S.brij.pilot) || "pilot");'), "kept per pilot");
	assert.ok(p.includes('cardBadge(notifyState() === "granted" ? S.approvals.length : 0);'), "the tab's icon counts the cards, once the pilot allowed notifications");
	assert.ok(p.includes('document.title = S.approvals.length ? "(" + S.approvals.length + ") approve? - Brij" : "Brij";'), "and its title");
	assert.ok(p.includes('window.brijApproveWait = function (seconds) {') && p.includes('api("/api/approve-wait", { seconds: Number(seconds), key: APPROVER })'));
	assert.ok(p.includes("window.brijCardSound = function (on) {") && p.includes("window.brijCardChime = function () { return cardChime(); };"));
});

test("the page: from a katy that keeps an unanswered ask (1.28.19), a hook card's time left says the agent stops and the ask becomes a Decide", () => {
	const p = page("n", "k");
	const end = (brij: Record<string, unknown> | null, via: string) => new Function("S", "clock", `${p.slice(p.indexOf("function cardEndText("), p.indexOf("function approvalCard("))}; return cardEndText;`)({ brij }, () => "10:05")({ via, expiresAt: "x" }) as string;
	assert.equal(end({ keepsExpired: true }, "hook"), "Unanswered by 10:05, its agent is told to stop and report, and Katy keeps the ask as an Allow or Deny for you");
	assert.match(end({ keepsExpired: true }, "command"), /^The terminal prompt is open alongside this card/, "a command's card has no hook to stop");
	assert.match(end({}, "hook"), /^The terminal prompt is open alongside this card; the card ends at 10:05$/, "an older katy");
	assert.match(end(null, "hook"), /^The terminal prompt/);
	assert.ok(p.includes("left.title = cardEndText(a);"));
});

test("/katy's script: the wait set through brij's page, the sound kept by it, and notifications asked for only on the pilot's click", () => {
	const k = katyPage(undefined, Date.now(), "n");
	assert.ok(k.includes("host.brijApproveWait(secs)"));
	assert.ok(k.includes('if (waitSrc) waitSrc.textContent = "(set here; " + min + " to " + max + ")";'), "a saved wait says it was set here");
	assert.ok(k.includes("stoggle.checked = host.brijCardSound() === true;"));
	assert.ok(k.includes("host.brijCardChime()"));
	assert.ok(k.includes('if (nask) nask.addEventListener("click", function () {') && k.includes("Notification.requestPermission(notifyShow)"));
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

test("a page that opens with no cards waiting gets an empty list once katy has sent one, so its first card is new to it", async () => {
	await withServer(async (s) => {
		await ready(s);
		const { request } = await import("node:http");
		const open = () => {
			const got = { text: "" };
			const req = request({ host: "127.0.0.1", port: s.port, path: "/api/events", headers: { host: `localhost:${s.port}`, "x-brij-token": s.token } }, (res) => res.on("data", (d) => (got.text += d)));
			req.on("error", () => undefined);
			req.end();
			return { got, close: () => req.destroy() };
		};
		const lists = (text: string) => [...text.matchAll(/event: approvals\ndata: (.*)\n/g)].map((m) => (JSON.parse(m[1]!).approvals as unknown[]).length);
		// The first page open: katy sends its cards (none) as it hears a page is open.
		const first = open();
		try {
			await until(async () => lists(first.got.text), (l) => l.length > 0, 8000, "katy's first list");
			assert.deepEqual(lists(first.got.text), [0]);
			// Another page opens meanwhile: it gets the empty list at once, not nothing.
			const second = open();
			try {
				await until(async () => second.got.text, (t) => t.includes("event: state"), 5000, "the second page's state");
				await until(async () => lists(second.got.text), (l) => l.length > 0, 5000, "the second page's list");
				assert.deepEqual(lists(second.got.text), [0]);
			} finally {
				second.close();
			}
		} finally {
			first.close();
		}
	});
});

test("approve wait over brij: a katy before katy-rpc 1.28.19 is said so; /katy shows the sound and notifications, no wait row", { skip: katyRpcAtLeast(...APPROVE_WAIT) && "this katy has the approve wait" }, async () => {
	await withServer(async (s) => {
		await ready(s);
		const page = await pageOf(s);
		assert.equal((await post(s, "/api/approve-wait", { seconds: 60 })).status, 403, "the token alone can't");
		const old = await page("/api/approve-wait", { seconds: 60 });
		assert.deepEqual([old.status, old.body.code], [409, "katy-version"]);
		const shown = await until(async () => (await call(s.port, "GET", "/katy", auth(s))).body, (html) => html.includes("katy-card-alerts"), 5000, "the section");
		assert.doesNotMatch(shown, /katy-wait"/);
		assert.match(shown, /katy-sound-toggle/);
	});
});

test("approve wait over brij: page-only; /katy shows katy's wait, and Save reaches katy", { skip: !katyRpcAtLeast(...APPROVE_WAIT) && "needs katy-rpc 1.28.19 (nosedive-katy#305)" }, async () => {
	await withServer(async (s) => {
		await ready(s);
		const page = await pageOf(s);
		const shown = await until(async () => (await call(s.port, "GET", "/katy", auth(s))).body, (html) => html.includes('data-testid="katy-wait"'), 5000, "the wait row");
		assert.match(shown, /data-testid="katy-wait" min="5" max="500" step="1" required value="300"/, "the default");
		assert.equal((await post(s, "/api/approve-wait", { seconds: 60 })).status, 403, "the token alone can't");
		assert.equal((await page("/api/approve-wait", { seconds: "60" })).status, 400);
		const low = await page("/api/approve-wait", { seconds: 4 });
		assert.deepEqual([low.status, low.body.seconds, low.body.source], [200, 5, "setting"], "katy keeps the bounds: the nearest one");
		const set = await page("/api/approve-wait", { seconds: 90 });
		assert.deepEqual([set.status, set.body.seconds, set.body.source], [200, 90, "setting"]);
		assert.match((await call(s.port, "GET", "/katy", auth(s))).body, /data-testid="katy-wait" min="5" max="500" step="1" required value="90"/);
	});
});
