import assert from "node:assert/strict";
import { test } from "node:test";
import { nextHoldEnd, THREAD_KINDS } from "./chat.ts";
import { page } from "./page.ts";
import { chatView } from "./view.ts";

// The pilot's ✓ and its hold (goal brij-thread-ack, katy-rpc 1.22.0; Dan Stace, 2026-12-10: "so maybe it's [checkmark]
// then you post what you'll do next and close it on the timer, and i see an icon that's like no-entry or something to
// hold it").
const T = "11111111-1111-4111-8111-111111111111";
const at = (n: number) => `2026-12-10T17:30:${String(n).padStart(2, "0")}.000Z`;
const told = { kind: "message", id: T, at: at(0), from: "pilot", text: "tidy the release notes", status: "answered" };
const carryOn = { kind: "request", id: "c1", at: at(1), thread: T, data: { action: "carry-on", about: "thread" }, status: "heard" };
const plan = { kind: "message", id: "p1", at: at(2), from: "katy", thread: T, replyTo: "c1", text: "1. Fix NOTES.md typos\n2. I'll ask you before I push", plan: { request: "c1", holdUntil: "2026-12-10T17:32:02.000Z" } };
const thread = (extra: Record<string, unknown> = {}) => ({ id: T, state: "open" as const, checking: false, new: false, at: at(0), updatedAt: at(2), ...extra });

test("view: the ✓ reads as the pilot's word, katy's plan hangs under it with its window, and carried comes from katy's thread", () => {
	const v = chatView({ threads: [thread({ carried: { id: "c1", at: at(1), state: "holding", plan: plan.text, holdUntil: plan.plan.holdUntil } })], items: [told, carryOn, plan] });
	const ack = v.messages.find((m) => m.id === "c1")!;
	assert.equal(ack.request, "carry-on");
	assert.match(ack.text, /^✓ Leave this to katy/);
	assert.deepEqual(ack.replies.map((r) => [r.id, r.plan]), [["p1", { holdUntil: plan.plan.holdUntil }]]);
	assert.deepEqual(v.threads[T]!.carried, { id: "c1", at: at(1), state: "holding", plan: plan.text, holdUntil: plan.plan.holdUntil });
	assert.equal(v.threads[T]!.left, null);
	assert.equal(nextHoldEnd(v), Date.parse(plan.plan.holdUntil), "brij reads again when the window runs out");
	// An older katy has no carried: null, and nothing to watch.
	const old = chatView({ threads: [thread()], items: [told] });
	assert.deepEqual([old.threads[T]!.carried, old.threads[T]!.left, nextHoldEnd(old)], [null, null, null]);
});

test("view: a hold is the pilot's word; katy's go has no bubble, and the close that came with it reads left to katy, on it until katy's finding", () => {
	const hold = { kind: "request", id: "h1", at: at(30), thread: T, data: { action: "hold", request: "c1" }, status: "queued" };
	const held = chatView({ threads: [thread({ carried: { id: "c1", at: at(1), state: "held", plan: plan.text } })], items: [told, carryOn, plan, hold] });
	assert.equal(held.messages.find((m) => m.id === "h1")!.text, "Hold: keep this open; don't do the plan");
	assert.equal(held.threads[T]!.carried!.state, "held");
	assert.equal(nextHoldEnd(held), null);

	const go = { kind: "request", id: "g1", at: "2026-12-10T17:32:02.100Z", thread: T, data: { action: "go", request: "c1", plan: "p1" }, status: "delivered" };
	const closed = { kind: "thread", id: "x1", at: go.at, thread: T, action: "closed", by: "katy" };
	const going = chatView({ threads: [thread({ state: "resolved", carried: { id: "c1", at: at(1), state: "going", plan: plan.text, holdUntil: plan.plan.holdUntil } })], items: [told, carryOn, plan, go, closed] });
	assert.ok(!going.messages.some((m) => m.id === "g1"), "no bubble for katy's clock");
	assert.deepEqual([going.threads[T]!.closedBy, going.threads[T]!.left], ["session", { at: go.at, working: true }]);
	const finding = { kind: "message", id: "f1", at: "2026-12-10T17:33:00.000Z", from: "katy", thread: T, replyTo: "g1", text: "Fixed 3 typos; the push waits for your word." };
	const done = chatView({ threads: [thread({ state: "resolved", carried: null })], items: [told, carryOn, plan, go, closed, finding] });
	assert.deepEqual(done.threads[T]!.left, { at: go.at, working: false });
	// Reopened and closed again by other means: no longer left to katy.
	const again = chatView({ threads: [thread({ state: "resolved" })], items: [told, carryOn, plan, go, closed, finding, { kind: "thread", id: "r1", at: at(59), thread: T, action: "reopened", by: "pilot" }, { kind: "thread", id: "x2", at: "2026-12-10T17:40:00.000Z", thread: T, action: "closed", by: "pilot" }] });
	assert.equal(again.threads[T]!.left, null);
	assert.ok(THREAD_KINDS.includes("carry-on") && THREAD_KINDS.includes("hold"));
});

const html = page("n", "KEY");
const fn = (name: string) => { const s = html.indexOf(`function ${name}(`); return html.slice(s, html.indexOf("\n}\n", s) + 3); };

test("page: the ✓ and the hold are icon buttons: inline SVG, named and tooltipped alike, the tooltip on hover and keyboard focus, 44 px on touch", () => {
	assert.ok(html.includes('var ACK_TIP = "Leave this to katy: it says what it will do, then closes this and does it; you can hold it until then";'));
	assert.ok(html.includes('var HOLD_TIP = "Hold: keep this open; katy doesn\'t do its plan";'));
	assert.ok(html.includes('b.setAttribute("aria-label", tip);') && html.includes('t.setAttribute("aria-hidden", "true");') && !html.includes('b.setAttribute("aria-describedby", t.id);'), "its accessible name says what the tooltip says, read once");
	assert.ok(html.includes(".tipwrap.tipoff .tip{display:none!important}"), "Esc dismisses it");
	assert.ok(html.includes("@media (max-width:600px){button.line.carried .gist{flex:1 0 100%}}"), "on a phone a closing thread's title gets a row of its own");
	assert.ok(html.includes(".tipwrap:hover .tip,.tipwrap:focus-within .tip{display:block}"), "readable on focus, not hover only");
	assert.ok(html.includes("@media (pointer:coarse){button.icon{width:44px;height:44px}"), "44 px on touch");
	assert.ok(html.includes("button.icon:focus-visible{outline:2px solid var(--accent)"), "a visible focus ring");
	assert.ok(html.includes('document.createElementNS(SVGNS, "svg")') && html.includes('s.setAttribute("aria-hidden", "true");'), "inline SVG, not an emoji");
	assert.ok(html.includes("button.icon.ack{color:var(--ok)}button.icon.hold{color:var(--bad);border-color:var(--bad)}"), "theme colours, light and dark");
	assert.ok(html.includes("bar.appendChild(ackButton(t.id));\n\t\t\t}\n\t\t\tbar.appendChild(actionsMenu(t, checking));"), "beside Actions, outside the popover");
});

/** The page's ✓ functions against a tiny fake DOM. */
function carry(S: Record<string, any>) {
	type N = { tag: string; className: string; type: string; title: string; disabled: boolean; id: string; attrs: Record<string, string>; kids: N[]; own: string; textContent: string; onclick?: (ev: unknown) => void; appendChild(c: N): N; setAttribute(k: string, v: string): void; getAttribute(k: string): string | null; classList: { toggle(): void } };
	const make = (tag: string): N => {
		const n: N = {
			tag, className: "", type: "", title: "", disabled: false, id: "", attrs: {}, kids: [], own: "",
			get textContent() { return n.own + n.kids.map((k) => k.textContent).join(""); },
			set textContent(v: string) { n.own = v; n.kids = []; },
			appendChild(c) { n.kids.push(c); return c; },
			setAttribute(k, v) { n.attrs[k] = v; },
			getAttribute(k) { return n.attrs[k] ?? null; },
			classList: { toggle() {} },
		};
		return n;
	};
	const el = (tag: string, cls?: string, text?: string) => { const n = make(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
	const focused: string[] = [];
	const document = {
		createElementNS: (_ns: string, tag: string) => make(tag), createTextNode: (t: string) => { const n = make("#text"); n.own = t; return n; },
		querySelector: (sel: string) => { const m = /data-focus="([^"]+)"/.exec(sel); return m ? { focus: () => focused.push(m[1]!) } : null; },
	};
	const announce = make("div");
	const calls: unknown[] = [];
	const said: string[] = [];
	const folds: [string, boolean][] = [];
	let answer: { ok: boolean; body: Record<string, unknown> } = { ok: true, body: { id: "c1" } };
	const deps: Record<string, unknown> = {
		S, el, document, $: (id: string) => (id === "announce" ? announce : null), katyName: () => "katy", stale: () => false, firstLine: (t: string) => String(t).split("\n")[0], APPROVER: "KEY",
		api: (path: string, body: unknown) => { calls.push([path, body]); return Promise.resolve(answer); },
		act: (path: string, body: unknown) => calls.push([path, body]), notify: (t: string) => said.push(t), renderFeed() {}, holdOn() {},
		Fold: { set: (id: string, v: boolean) => folds.push([id, v]) }, location: {}, setTimeout,
	};
	const src = html.slice(html.indexOf("var ACK_TIP"), html.indexOf("// The countdowns tick in place"));
	const helpers = ["carriedOf", "leftOf", "closingSoon", "openLabel"].map(fn).join("\n");
	const out = new Function(...Object.keys(deps), `${helpers}\n${src}; return { ackButton, holdButton, carryNote, heldNote, leftChip, tooLateNote, holdLeft, holdText, openLabel, closingSoon, carriedMoved, ackOn, noteServerTime };`)(...Object.values(deps)) as Record<string, (...a: any[]) => any>;
	return { ...out, calls, said, folds, focused, announce, answer: (a: typeof answer) => { answer = a; } } as Record<string, any>;
}
const tick = () => new Promise((resolve) => setImmediate(resolve));

test("page: the ✓ folds the thread at once and asks katy page-only (carry-on, with the key); the hold opens it; a stale page's too-late says katy is on it, with Reopen", async () => {
	const S: Record<string, any> = { threads: { [T]: { state: "open", carried: null } }, asking: {}, tooLate: {}, replyTo: T };
	const c = carry(S);
	const ack = c.ackButton(T);
	const button = ack.kids[0];
	assert.equal(button.tag, "button");
	assert.equal(button.className, "icon ack");
	assert.equal(button.attrs["aria-label"], "Leave this to katy: it says what it will do, then closes this and does it; you can hold it until then");
	assert.equal(ack.kids[1].textContent, button.attrs["aria-label"], "the tooltip says the same");
	assert.equal(ack.kids[1].attrs["aria-hidden"], "true", "read once, by its name");
	assert.equal(button.attrs["aria-describedby"], undefined);
	// Esc hides the tooltip (WCAG 1.4.13); leaving or blurring the button lets it show again.
	let tipoff = false;
	ack.classList = { contains: () => tipoff, add: () => { tipoff = true; }, remove: () => { tipoff = false; }, toggle() {} };
	let stopped = false;
	button.onkeydown!({ key: "Escape", preventDefault() {}, stopPropagation() { stopped = true; } });
	assert.deepEqual([tipoff, stopped], [true, true]);
	button.onblur!();
	assert.equal(tipoff, false);
	assert.equal(button.kids[0].tag, "svg");
	button.onclick!({ stopPropagation() {} });
	assert.deepEqual(c.folds, [[T, true]], "off the screen at once");
	assert.equal(S.asking[T], "carry-on", "katy is planning…");
	assert.equal(S.replyTo, null);
	assert.deepEqual(c.calls, [["/api/thread-request", { thread: T, kind: "carry-on", key: "KEY" }]]);
	await tick();
	assert.deepEqual(S.threads[T].carried, { id: "c1", state: "planning" });
	await new Promise((resolve) => setTimeout(resolve, 5));
	assert.deepEqual(c.focused, [`hold:${T}`], "the focus goes to the hold that took the ✓'s place");

	S.threads[T].carried = { id: "c1", state: "holding", plan: "Fix typos\nthen push", holdUntil: new Date(Date.now() + 90_500).toISOString() };
	const note = c.carryNote(S.threads[T].carried);
	assert.match(note.textContent, /^closes in 1:3[01]· Fix typos$/, "the countdown first, then the plan's first line");
	assert.equal(note.kids[0].attrs["data-hold-until"], S.threads[T].carried.holdUntil, "it ticks from katy's holdUntil");
	const hold = c.holdButton(T).kids[0];
	assert.equal(hold.attrs["aria-label"], "Hold: keep this open; katy doesn't do its plan");
	c.answer({ ok: true, body: { id: "h1", request: "c1" } });
	hold.onclick!({ stopPropagation() {} });
	await tick();
	assert.deepEqual(c.calls.at(-1), ["/api/thread-request", { thread: T, kind: "hold", key: "KEY" }]);
	assert.equal(S.threads[T].carried.state, "held");
	assert.deepEqual(c.folds.at(-1), [T, false], "held: open, the plan in view");
	await new Promise((resolve) => setTimeout(resolve, 5));
	assert.deepEqual(c.focused.at(-1), `ack:${T}`, "and back on the ✓");
	assert.match(c.heldNote().textContent, /^held: katy does none of its plan/);

	// A stale page: the window ran out before its hold arrived.
	c.answer({ ok: false, body: { error: "The hold window ran out", code: "too-late" } });
	c.holdButton(T).kids[0].onclick!({ stopPropagation() {} });
	await tick();
	assert.equal(S.tooLate[T], true);
	const late = c.tooLateNote(T);
	assert.equal(late.attrs.role, "status");
	assert.equal(late.kids[0].textContent, "Too late to hold: katy already closed it and is on it.");
	late.kids[1].onclick!({ stopPropagation() {} });
	assert.deepEqual(c.calls.at(-1), ["/api/reopen", { thread: T }], "Reopen");
	assert.equal(S.tooLate[T], undefined);
	assert.deepEqual(c.said, [], "no error toast for any of it");
});

test("page: Open counts the threads closing ('Open (n · m closing)'); closed threads read left to katy and on it; held threads open themselves", () => {
	const S: Record<string, any> = { threads: { a: { state: "open", carried: { state: "holding" } }, b: { state: "open", carried: { state: "planning" } }, c: { state: "open", carried: { state: "held" } }, d: { state: "resolved", carried: { state: "going" } } }, asking: {}, tooLate: {} };
	const c = carry(S);
	assert.deepEqual(["a", "b", "c", "d"].map((id) => c.closingSoon(id)), [true, true, false, false]);
	assert.equal(c.openLabel(4, 1, 2), "Open (4, 1 new · 2 closing)");
	assert.equal(c.openLabel(3, 0, 0), "Open (3)");
	assert.equal(c.holdLeft(0), "0:00");
	assert.equal(c.holdLeft(119_001), "2:00");
	assert.equal(c.holdLeft(61_000), "1:01");
	assert.equal(c.holdText(new Date(Date.now() - 1).toISOString()), "closing…");
	assert.equal(c.leftChip({ working: true }).textContent, "left to katy · katy is on it");
	assert.equal(c.leftChip({ working: false }).textContent, "left to katy");
	c.carriedMoved({ a: "holding", b: "planning", c: "holding", d: "going" });
	assert.deepEqual(c.folds, [["c", false]], "a hold from another device opens the thread too");
	// The live region says a plan arrived, and that katy closed a thread and is on it.
	S.messages = [{ id: "a", thread: "a", text: "Tidy the notes" }, { id: "d", thread: "d", text: "Stale previews" }];
	S.threads.a.carried = { state: "holding", holdUntil: new Date(Date.now() + 61_000).toISOString() };
	S.threads.d.left = { working: true };
	c.carriedMoved({ a: "planning", d: "holding" });
	assert.match(c.announce.textContent, /^katy posted its plan for “Tidy the notes”: it closes in 1:0[01] unless you hold it\. katy closed “Stale previews” and is on it$/);
	assert.ok(html.includes("var closing = list.filter(function (t) { return inView(t, \"open\") && closingSoon(t.id); }).length;"));
});

test("page: the countdown reads katy's holdUntil against brij's server time, not this device's clock; the ✓ needs katy-rpc 1.22.0, else Wrap up stays", () => {
	const S: Record<string, any> = { threads: {}, asking: {}, tooLate: {} };
	const c = carry(S);
	// This device runs 60 s slow: the server's now is 60 s ahead of it.
	c.noteServerTime(Date.now() + 60_000);
	assert.match(c.holdText(new Date(Date.now() + 90_000).toISOString()), /^closes in 0:3[01]$/, "30 s by the server's clock, not 1:30");
	assert.equal(c.ackOn(), false, "no word from katy yet");
	S.brij = { conversation: { ready: true, ack: true } };
	assert.equal(c.ackOn(), true);
	assert.ok(html.includes("if (ackOn()) bar.appendChild(ackButton(t.id));"));
	assert.ok(html.includes('if (!ackOn()) add("wrap", "Wrap up"') && html.includes("function requestClose("), "an older katy keeps Wrap up");
	assert.ok(html.includes("noteServerTime(d.now);"));
});

test("page: the go's close isn't counted down again (the window was the reading time); a hold from a stale page keeps the thread in Open until read", () => {
	const start = html.indexOf("function sessionClosed(before) {");
	const src = html.slice(start, html.indexOf("\n}\n", start) + 3);
	const S = { threads: { a: { state: "resolved", closedBy: "session", left: { at: "x", working: true } }, b: { state: "resolved", closedBy: "session", left: null } } as Record<string, unknown>, closed: {} as Record<string, unknown>, view: "open" };
	const run = new Function("S", "Fold", `var closeOrder = []; ${src}; return sessionClosed;`)(S, { set() {} }) as (b: Record<string, string>) => void;
	run({ a: "open", b: "open" });
	assert.deepEqual(Object.keys(S.closed), ["b"], "only katy's own close counts down");
	const inView = new Function("S", "isApproval", "decisionThreads", `${fn("inView")}; return inView;`)({ closed: {}, tooLate: { a: true } }, () => false, () => ({})) as (t: unknown, v: string) => boolean;
	assert.equal(inView({ id: "a", state: "resolved" }, "open"), true);
	assert.equal(inView({ id: "b", state: "resolved" }, "open"), false);
});

test("page: the folded line of a thread left to katy shows its word and the hold beside it, not inside it", () => {
	assert.ok(html.includes('var row = el("div", "foldrow");') && html.includes("row.appendChild(holdButton(t.id));"), "the hold is the line's sibling");
	assert.ok(html.includes('if (fc && t.state !== "resolved" && (fc.state === "planning" || fc.state === "holding")) line.appendChild(carryNote(fc));'));
	assert.ok(html.includes('"carry-on": " is planning\\u2026"'), "katy is planning… while it plans");
	assert.ok(html.includes("if (t.left) return;"));
});

test("page: the first messages update carries brij's time too, and each update clears the live region before saying anything", async () => {
	const { readFileSync } = await import("node:fs");
	const server = readFileSync(new URL("./server.ts", import.meta.url), "utf8");
	assert.ok(server.includes("res.write(`event: messages\\ndata: ${JSON.stringify({ ...feed.view(), now: Date.now() })}\\n\\n`);"), "a page's first update has brij's time");
	assert.ok(html.includes('noteServerTime(d.now); var said = $("announce"); if (said) said.textContent = ""; var before = {};'), "cleared, so an old line is never said again");
});
