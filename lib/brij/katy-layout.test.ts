import assert from "node:assert/strict";
import { test } from "node:test";
import { KATY_LAYOUT_CSS, KATY_LAYOUT_JS, KATY_PANES, katyPanes, LAYOUT_KEY, orEmpty, prefsSection, sumAttrs } from "./katy-layout.ts";
import { katyPage, poolSum } from "./page.ts";

// /katy's layout (nosedive-brij#192), run against a stand-in DOM built from the panes' own markup: collapse, ↑/↓,
// Alt+↑/↓, the grip, this browser's copy of the layout, and Reset layout.

type Ev = { key?: string; altKey?: boolean; clientY?: number; button?: number; pointerId?: number; prevented?: boolean; preventDefault?: () => void };
class El {
	tagName: string;
	attrs: Record<string, string> = {};
	children: El[] = [];
	parentNode: El | null = null;
	text = "";
	disabled = false;
	on: Record<string, ((e: Ev) => void)[]> = {};
	rect = { top: 0, height: 40 };
	captured: number | null = null;
	constructor(tag: string) {
		this.tagName = tag.toUpperCase();
	}
	get id() { return this.attrs.id ?? ""; }
	get className() { return this.attrs.class ?? ""; }
	set className(v: string) { this.attrs.class = v; }
	get hidden() { return "hidden" in this.attrs; }
	set hidden(v: boolean) { if (v) this.attrs.hidden = ""; else delete this.attrs.hidden; }
	get classList() {
		const list = () => this.className.split(/\s+/).filter(Boolean);
		const set = (l: string[]) => (this.className = l.join(" "));
		return {
			contains: (c: string) => list().includes(c),
			add: (c: string) => { if (!list().includes(c)) set([...list(), c]); },
			remove: (c: string) => set(list().filter((x) => x !== c)),
			toggle: (c: string, on: boolean) => (on ? this.classList.add(c) : this.classList.remove(c)),
		};
	}
	get textContent(): string { return this.tagName === "#TEXT" ? this.text : this.children.map((c) => c.textContent).join(""); }
	set textContent(v: string) { this.children = []; if (v) this.appendChild(text(v)); }
	get nextSibling(): El | null { const s = this.parentNode?.children ?? []; return s[s.indexOf(this) + 1] ?? null; }
	getAttribute(k: string) { return k in this.attrs ? this.attrs[k]! : null; }
	setAttribute(k: string, v: string) { this.attrs[k] = v; }
	appendChild(c: El) { return this.insertBefore(c, null); }
	insertBefore(c: El, ref: El | null) {
		if (c.parentNode) c.parentNode.children.splice(c.parentNode.children.indexOf(c), 1);
		const i = ref ? this.children.indexOf(ref) : -1;
		if (i < 0) this.children.push(c); else this.children.splice(i, 0, c);
		c.parentNode = this;
		// As a browser does, moving a node takes the focus off it.
		if (doc?.activeElement && c.contains(doc.activeElement)) doc.activeElement = null;
		return c;
	}
	contains(x: El | null): boolean { return x === this || this.children.some((c) => c.contains(x)); }
	addEventListener(e: string, f: (e: Ev) => void) { (this.on[e] ??= []).push(f); }
	removeEventListener(e: string, f: (e: Ev) => void) { this.on[e] = (this.on[e] ?? []).filter((g) => g !== f); }
	fire(e: string, ev: Ev = {}) { ev.preventDefault = () => (ev.prevented = true); for (const f of [...(this.on[e] ?? [])]) f(ev); return ev; }
	focus() { doc.activeElement = this; }
	getBoundingClientRect() { return this.rect; }
	setPointerCapture(id: number) { this.captured = id; }
	all(): El[] { return this.children.flatMap((c) => [c, ...c.all()]); }
	querySelectorAll(q: string) { return this.all().filter((e) => matches(e, q)); }
	querySelector(q: string) { return this.querySelectorAll(q)[0] ?? null; }
}
const text = (t: string) => Object.assign(new El("#text"), { text: t });
// The selectors the layout's script asks: .a, .a.b, [attr], #id.
function matches(e: El, q: string): boolean {
	if (e.tagName === "#TEXT") return false;
	if (q.startsWith("#")) return e.id === q.slice(1);
	const attr = /^\[([\w-]+)\]$/.exec(q);
	if (attr) return attr[1]! in e.attrs;
	return q.split(".").filter(Boolean).every((c) => e.classList.contains(c));
}
const VOID = new Set(["path", "input", "br"]);
const unesc = (s: string) => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
/** Parses the markup the layout draws (well-formed, its own) into the stand-in DOM. */
function parse(html: string, into: El): El {
	let at = into;
	for (const m of html.matchAll(/<(\/?)([\w-]+)([^>]*?)(\/?)>|([^<]+)/g)) {
		if (m[5] !== undefined) { if (m[5].trim()) at.appendChild(text(unesc(m[5]))); continue; }
		if (m[1]) { at = at.parentNode!; continue; }
		const el = new El(m[2]!);
		for (const a of m[3]!.matchAll(/([\w-]+)(?:="([^"]*)")?/g)) el.attrs[a[1]!] = unesc(a[2] ?? "");
		at.appendChild(el);
		if (!m[4] && !VOID.has(m[2]!)) at = el;
	}
	return into;
}

let doc: ReturnType<typeof frame>["document"];
/** A /katy with its panes (each slot holding `bodies[slot]`), this browser's storage, and the layout's script run. */
function frame(stored: Record<string, string> = {}, bodies: Record<string, string> = {}, opts: { storageThrows?: boolean; provider?: string } = {}) {
	const body = new El("body");
	const reset = parse('<button type="button" class="lay" id="resetlayout" hidden>Reset layout</button>', new El("div")).children[0]!;
	body.appendChild(reset);
	parse(katyPanes((p) => `<div class="slot" id="slot-${p.slot}">${bodies[p.slot] ?? ""}</div>`, opts.provider), body);
	const store = { ...stored };
	const localStorage = {
		getItem: (k: string) => { if (opts.storageThrows) throw new Error("denied"); return store[k] ?? null; },
		setItem: (k: string, v: string) => { if (opts.storageThrows) throw new Error("denied"); store[k] = v; },
		removeItem: (k: string) => { delete store[k]; },
	};
	const document = {
		activeElement: null as El | null,
		getElementById: (id: string) => body.all().find((e) => e.id === id) ?? null,
		createElement: (t: string) => new El(t),
		createTextNode: text,
	};
	doc = document;
	const window: Record<string, unknown> = {};
	new Function("document", "window", "location", "localStorage", KATY_LAYOUT_JS)(document, window, { port: "4123" }, localStorage);
	const box = document.getElementById("panes")!;
	const pane = (k: string) => box.children.find((p) => p.getAttribute("data-pane") === k)!;
	return {
		document, window, store, reset, box, pane,
		order: () => box.children.map((p) => p.getAttribute("data-pane")),
		open: (k: string) => pane(k).querySelector(".disc")!.getAttribute("aria-expanded") === "true",
		say: () => document.getElementById("movesay")!.textContent,
		saved: () => (store[`${LAYOUT_KEY}4123`] === undefined ? null : JSON.parse(store[`${LAYOUT_KEY}4123`]!)),
		el: (k: string, q: string) => pane(k).querySelector(q)!,
	};
}

test("katy layout: the default is Team, Jobs, Preferences, PR watches, Brains, Preferences shut; nothing kept, Reset hidden", () => {
	assert.deepEqual(KATY_PANES.map((p) => [p.key, p.slot, p.title, p.shut]), [["team", "pool", "Team", false], ["jobs", "jobs", "Jobs", false], ["prefs", "prefs", "Preferences", true], ["watches", "watches", "PR watches", false], ["brains", "brains", "Brains", false]]);
	const f = frame();
	assert.deepEqual(f.order(), ["team", "jobs", "prefs", "watches", "brains"]);
	assert.deepEqual(["team", "jobs", "prefs", "watches", "brains"].map(f.open), [true, true, false, true, true]);
	assert.equal(f.document.getElementById("b-prefs")!.hidden, true, "a shut pane's body is hidden");
	assert.ok(f.pane("prefs").classList.contains("shut") && !f.pane("team").classList.contains("shut"));
	assert.deepEqual([f.el("team", ".mv.up").disabled, f.el("team", ".mv.down").disabled, f.el("brains", ".mv.up").disabled, f.el("brains", ".mv.down").disabled], [true, false, false, true], "↑ off at the top, ↓ at the bottom");
	assert.equal(f.reset.hidden, true);
	assert.equal(f.saved(), null);
});

test("katy layout markup: each heading a disclosure button with aria-expanded and aria-controls, ↑/↓ labelled, the grip hidden from AT", () => {
	const html = katyPanes(() => "");
	assert.ok(html.includes('<section class="pane" data-pane="team" data-slot="pool" data-title="Team" data-testid="katy-pane-team" aria-labelledby="h-team"><div class="phead"><h2><button type="button" class="disc" id="h-team" aria-expanded="true" aria-controls="b-team" data-testid="katy-disc-team">'));
	assert.ok(html.includes('<section class="pane shut" data-pane="prefs"') && html.includes('<div class="pbody" id="b-prefs" hidden>'), "Preferences shut by default");
	assert.ok(html.includes('<button type="button" class="mv up" aria-label="Move PR watches up" data-testid="katy-up-watches">&#8593;</button><button type="button" class="mv down" aria-label="Move PR watches down" data-testid="katy-down-watches">&#8595;</button><span class="grip" title="Drag to move PR watches" aria-hidden="true"'));
	assert.ok(html.includes('<span class="sum mute always" id="sum-team"') && html.includes('<span class="sum mute" id="sum-prefs"'), "Team's summary shows while it is open too");
	assert.ok(html.includes('<span class="sr" id="movesay" role="status" aria-live="polite"'), "a polite live region for moves");
	assert.ok(KATY_LAYOUT_CSS.includes(".pane:not(.shut) .sum:not(.always){display:none}"), "an open pane's summary hides, Team's stays");
	assert.ok(KATY_LAYOUT_CSS.includes("@media (prefers-reduced-motion:reduce){.pane .disc svg{transition:none}}"));
	assert.ok(KATY_LAYOUT_CSS.includes("@media (pointer:coarse),(max-width:520px){\n.pane .mv,.pane .grip{width:40px;height:40px;"), "touch-sized controls at 390 px");
	assert.ok(KATY_LAYOUT_CSS.includes("#top .lay{order:1}#top .sess{order:2;flex-basis:100%}"), "at 390 px, Reset layout stays on the first line beside the state; the session wraps under them");
	assert.ok(KATY_LAYOUT_CSS.includes(".pane .grip{cursor:grab;touch-action:none;"), "a finger drags the grip without scrolling the page");
	assert.doesNotThrow(() => new Function(KATY_LAYOUT_JS));
	assert.ok(!KATY_LAYOUT_JS.includes("uiPush") && !KATY_LAYOUT_JS.includes("fetch("), "kept in this browser only: never synced, never sent");
});

test("katy layout: a heading's button collapses and opens its pane, kept in this browser; back to the default, nothing is kept", () => {
	const f = frame();
	f.el("team", ".disc").fire("click");
	assert.equal(f.open("team"), false);
	assert.equal(f.document.getElementById("b-team")!.hidden, true);
	assert.ok(f.pane("team").classList.contains("shut"));
	assert.deepEqual(f.saved(), { v: 1, order: ["team", "jobs", "prefs", "watches", "brains"], closed: ["team", "prefs"] });
	assert.equal(f.reset.hidden, false, "Reset layout shows once the layout isn't the default");
	f.el("prefs", ".disc").fire("click");
	assert.deepEqual(f.saved().closed, ["team"]);
	f.el("team", ".disc").fire("click");
	f.el("prefs", ".disc").fire("click");
	assert.equal(f.saved(), null, "the default isn't kept");
	assert.equal(f.reset.hidden, true);
});

test("katy layout: ↑ and ↓ move a pane one place, announce it, keep the focus on the button (its twin at an end), and keep the order", () => {
	const f = frame();
	f.el("team", ".mv.down").fire("click");
	assert.deepEqual(f.order(), ["jobs", "team", "prefs", "watches", "brains"]);
	assert.equal(f.say(), "Team moved to 2 of 5");
	assert.equal(f.document.activeElement, f.el("team", ".mv.down"), "the focus stays on ↓");
	assert.deepEqual(f.saved(), { v: 1, order: ["jobs", "team", "prefs", "watches", "brains"], closed: ["prefs"] });
	assert.equal(f.reset.hidden, false);
	f.el("team", ".mv.up").fire("click");
	assert.deepEqual(f.order(), ["team", "jobs", "prefs", "watches", "brains"]);
	assert.equal(f.say(), "Team moved to 1 of 5");
	assert.equal(f.document.activeElement, f.el("team", ".mv.down"), "↑ is off at the top, so the focus goes to ↓");
	assert.deepEqual([f.el("team", ".mv.up").disabled, f.el("prefs", ".mv.up").disabled], [true, false]);
	assert.equal(f.saved(), null, "back to the default");
	f.el("team", ".mv.up").fire("click");
	assert.deepEqual(f.order(), ["team", "jobs", "prefs", "watches", "brains"], "nothing above the top");
});

test("katy layout: Alt+↑/↓ on a heading's button moves its pane and keeps the focus there; a plain arrow doesn't", () => {
	const f = frame();
	const disc = f.el("brains", ".disc");
	const plain = disc.fire("keydown", { key: "ArrowUp" });
	assert.deepEqual([f.order(), plain.prevented], [["team", "jobs", "prefs", "watches", "brains"], undefined], "a plain arrow is the page's");
	const alt = disc.fire("keydown", { key: "ArrowUp", altKey: true });
	assert.deepEqual(f.order(), ["team", "jobs", "prefs", "brains", "watches"]);
	assert.equal(alt.prevented, true);
	assert.equal(f.say(), "Brains moved to 4 of 5");
	assert.equal(f.document.activeElement, disc, "the focus stays on the heading");
	disc.fire("keydown", { key: "ArrowUp", altKey: true });
	disc.fire("keydown", { key: "ArrowUp", altKey: true });
	disc.fire("keydown", { key: "ArrowUp", altKey: true });
	assert.deepEqual(f.order(), ["brains", "team", "jobs", "prefs", "watches"]);
	disc.fire("keydown", { key: "ArrowDown", altKey: true });
	assert.deepEqual(f.order(), ["team", "brains", "jobs", "prefs", "watches"]);
	assert.deepEqual(f.saved().order, ["team", "brains", "jobs", "prefs", "watches"]);
});

test("katy layout: the grip drags a pane over another's upper half to land above it, or past the last; a cancelled drag moves nothing", () => {
	const f = frame();
	f.box.children.forEach((p, i) => (p.rect = { top: i * 100, height: 100 }));
	const grip = f.el("brains", ".grip");
	grip.fire("pointerdown", { button: 0, pointerId: 7, clientY: 350 });
	assert.equal(grip.captured, 7, "the pointer is captured, so a finger keeps it");
	assert.ok(f.pane("brains").classList.contains("dragging"));
	grip.fire("pointermove", { clientY: 120 });
	assert.ok(f.pane("jobs").classList.contains("drop-before"), "the bar marks where it lands");
	grip.fire("pointerup", { clientY: 40 });
	assert.deepEqual(f.order(), ["brains", "team", "jobs", "prefs", "watches"]);
	assert.equal(f.say(), "Brains moved to 1 of 5");
	assert.ok(!f.box.children.some((p) => /dragging|drop-/.test(p.className)), "no mark left");
	assert.deepEqual(f.saved().order, ["brains", "team", "jobs", "prefs", "watches"]);
	assert.equal(grip.on.pointermove!.length, 0, "its listeners go with the drag");
	// Past the last pane's middle: to the end.
	f.box.children.forEach((p, i) => (p.rect = { top: i * 100, height: 100 }));
	const tg = f.el("team", ".grip");
	tg.fire("pointerdown", { button: 0, pointerId: 8 });
	tg.fire("pointermove", { clientY: 490 });
	assert.ok(f.pane("watches").classList.contains("drop-after"), "under the last one");
	tg.fire("pointerup", { clientY: 490 });
	assert.deepEqual(f.order(), ["brains", "jobs", "prefs", "watches", "team"]);
	// A cancelled drag, and a right button, move nothing.
	const wg = f.el("watches", ".grip");
	wg.fire("pointerdown", { button: 0, pointerId: 9 });
	wg.fire("pointermove", { clientY: 0 });
	wg.fire("pointercancel", { clientY: 0 });
	wg.fire("pointerdown", { button: 2, pointerId: 10 });
	assert.deepEqual(f.order(), ["brains", "jobs", "prefs", "watches", "team"]);
	assert.ok(!f.pane("watches").classList.contains("dragging"));
});

test("katy layout: a kept layout is applied as the page loads, per hero; unknown keys dropped, a pane it doesn't know added in its default place and state", () => {
	const key = `${LAYOUT_KEY}4123`;
	const f = frame({ [key]: JSON.stringify({ v: 1, order: ["watches", "brains", "team", "prefs"], closed: ["brains"] }) });
	assert.deepEqual(f.order(), ["watches", "brains", "team", "jobs", "prefs"], "Jobs, new to it, under Team as by default");
	assert.deepEqual(["team", "jobs", "prefs", "watches", "brains"].map(f.open), [true, true, true, true, false], "Preferences was open when this was kept");
	assert.equal(f.reset.hidden, false);
	const g = frame({ [key]: JSON.stringify({ v: 1, order: ["brains", "gone", "team", "brains"], closed: ["team", "gone", "prefs"] }) });
	assert.deepEqual(g.order(), ["brains", "team", "jobs", "prefs", "watches"], "unknown and repeated keys dropped; Jobs, Preferences and PR watches go where they'd be by default");
	assert.deepEqual(["team", "jobs", "prefs", "watches", "brains"].map(g.open), [false, true, false, true, true], "Preferences, new to it, shut as by default");
	for (const bad of ["{", JSON.stringify({ v: 2, order: ["brains"] }), JSON.stringify({ v: 1, order: "brains" }), "null"]) {
		assert.deepEqual(frame({ [key]: bad }).order(), ["team", "jobs", "prefs", "watches", "brains"], `the default for ${bad}`);
	}
	assert.deepEqual(frame({ [`${LAYOUT_KEY}9999`]: JSON.stringify({ v: 1, order: ["brains"], closed: [] }) }).order(), ["team", "jobs", "prefs", "watches", "brains"], "another hero's (port's) layout isn't this one's");
	const locked = frame({}, {}, { storageThrows: true });
	assert.deepEqual(locked.order(), ["team", "jobs", "prefs", "watches", "brains"], "no storage: the default");
	locked.el("team", ".mv.down").fire("click");
	assert.deepEqual(locked.order(), ["jobs", "team", "prefs", "watches", "brains"], "and it still moves");
});

test("katy layout: Reset layout puts the default back, forgets the kept one, says so, hides itself and leaves the focus on the first heading", () => {
	const key = `${LAYOUT_KEY}4123`;
	const f = frame({ [key]: JSON.stringify({ v: 1, order: ["brains", "watches", "prefs", "team"], closed: ["team"] }) });
	assert.deepEqual(f.order(), ["brains", "watches", "prefs", "team", "jobs"]);
	f.reset.fire("click");
	assert.deepEqual(f.order(), ["team", "jobs", "prefs", "watches", "brains"]);
	assert.deepEqual(["team", "jobs", "prefs", "watches", "brains"].map(f.open), [true, true, false, true, true]);
	assert.equal(f.saved(), null);
	assert.equal(f.say(), "Layout reset");
	assert.equal(f.reset.hidden, true);
	assert.equal(f.document.activeElement, f.el("team", ".disc"));
});

test("katy layout: each section's summary goes into its pane's heading, the part that wants the pilot in --warn", () => {
	const pool = `<section data-testid="katy-pool"${sumAttrs("2 agents: 1 busy, 1 idle", "1 waiting")}></section>`;
	const f = frame({}, { pool, brains: `<section${sumAttrs("3 brains, current: garden-path")}></section>` });
	const team = f.el("team", ".sum");
	assert.equal(team.textContent, "2 agents: 1 busy, 1 idle · 1 waiting");
	assert.equal(team.querySelector(".hot")!.textContent, "1 waiting");
	assert.equal(f.el("brains", ".sum").textContent, "3 brains, current: garden-path");
	assert.equal(f.el("watches", ".sum").textContent, "", "nothing yet: the section hasn't come");
	// A streamed fill (or the roster's redraw) calls it again with the new section.
	const slot = f.document.getElementById("slot-pool")!;
	slot.textContent = "";
	parse(`<section${sumAttrs("no agents")}></section>`, slot);
	(f.window.brijSum as (k: string) => void)("pool");
	assert.equal(team.textContent, "no agents");
	assert.equal(team.querySelector(".hot"), null);
});

test("katy summaries: Team counts busy and idle with waiting, blocked and roster full; Preferences, PR watches and Brains say theirs", () => {
	const agent = (name: string, busy: boolean, more: Record<string, unknown> = {}) => ({ name, busy, worktree: null, branch: null, repo: null, pr: null, external: false, since: null, activeAt: null, feat: null, dive: null, ...more });
	assert.deepEqual(poolSum({ agents: null, why: "x" } as never), { sum: "not read yet", hot: "" });
	assert.deepEqual(poolSum({ agents: [], why: null } as never), { sum: "no agents", hot: "" });
	assert.deepEqual(poolSum({ agents: [agent("a-b", true, { waiting: { what: "CI", since: "2026-01-01T00:00:00Z" } }), agent("c-d", false)], why: null } as never), { sum: "2 agents: 1 busy, 1 idle", hot: "1 waiting" });
	assert.deepEqual(poolSum({ agents: [agent("a-b", true, { blocked: { id: "x", since: "2026-01-01T00:00:00Z" } })], why: null } as never), { sum: "1 agent: 1 busy, 0 idle", hot: "1 blocked · roster full" });
	assert.equal(prefsSection({ cards: [{ html: "<p>A</p>", sum: "Katy reviews cards" }, { html: "<p>W</p>", sum: "cards wait 120 s" }], browser: [{ html: "<p>S</p>", sum: "sound off" }] }), '<section data-testid="katy-prefs" data-sum="Katy reviews cards · cards wait 120 s · sound off"><h3 class="sub" data-testid="katy-prefs-cards">Approval cards</h3><div class="pref" data-pref-sum="Katy reviews cards"><p>A</p></div><div class="pref" data-pref-sum="cards wait 120 s"><p>W</p></div><h3 class="sub" data-testid="katy-prefs-browser">This browser</h3><div class="pref" data-pref-sum="sound off"><p>S</p></div></section>', "parts slot in under their sub-heading");
	assert.equal(orEmpty("brains", "<section>x</section>"), "<section>x</section>");
	assert.match(orEmpty("brains", ""), /^<section data-testid="katy-empty-brains" data-sum="none"><p class="mute">Katy&#39;s brains show here once katy serves brij.<\/p><\/section>$/);
	const html = katyPage({ agents: [], why: null }, 0, "n", null, true, { rows: [{ key: "k", effort: "garden-path", current: true, orphaned: false, leftover: false, legacy: false, changedAt: null, bytes: 10 }, { key: "m", effort: null, current: false, orphaned: false, leftover: false, legacy: false, changedAt: null, bytes: 10 }], why: null } as never, null, [], {}, false, { on: true });
	assert.match(html, /<section data-testid="katy-brains" data-sum="2 brains, current: garden-path">/);
	assert.match(html, /<section data-testid="katy-prefs" data-sum="Katy reviews cards · sound off"><h3 class="sub" data-testid="katy-prefs-cards">Approval cards<\/h3><div class="pref" data-pref-sum="Katy reviews cards"><div data-testid="katy-review">/);
	assert.ok(html.indexOf('data-pane="team"') < html.indexOf('data-pane="jobs"') && html.indexOf('data-pane="jobs"') < html.indexOf('data-pane="prefs"') && html.indexOf('data-pane="prefs"') < html.indexOf('data-pane="watches"') && html.indexOf('data-pane="watches"') < html.indexOf('data-pane="brains"'));
	assert.ok(html.indexOf("</main>") < html.indexOf("brijSum = function"), "the layout's script after the panes");
});

test("the Provider pane, where katydid runs Katy: first, folds and moves and is remembered; elsewhere the layout never knows it", () => {
	const provider = '<section data-sum="Claude" data-hot="Weekly limit 92% used"></section>';
	const KEPT = { v: 1, order: ["jobs", "team", "prefs", "watches", "brains"], closed: ["prefs"] };
	const f = frame({ [`${LAYOUT_KEY}4123`]: JSON.stringify(KEPT) }, {}, { provider });
	assert.deepEqual(f.order(), ["provider", "jobs", "team", "prefs", "watches", "brains"], "a layout kept before it: added on top");
	assert.equal(f.el("provider", ".sum").textContent, "Claude · Weekly limit 92% used");
	f.el("provider", ".disc").fire("click");
	assert.equal(f.open("provider"), false);
	f.el("provider", ".mv.down").fire("click");
	assert.deepEqual(f.saved(), { v: 1, order: ["jobs", "provider", "team", "prefs", "watches", "brains"], closed: ["provider", "prefs"] });
	const again = frame(f.store, {}, { provider });
	assert.deepEqual([again.order(), again.open("provider")], [f.order(), false]);
	assert.equal(frame({}, {}, { provider }).reset.hidden, true, "its first place is the default");
	const without = frame({ [`${LAYOUT_KEY}4123`]: JSON.stringify(KEPT) });
	assert.deepEqual(without.order(), KEPT.order);
	// Asleep: a page with no Provider, or one that hid it, keeps its place and state through other changes.
	const asleep = frame(f.store);
	asleep.el("brains", ".disc").fire("click");
	assert.deepEqual(asleep.saved(), { v: 1, order: ["jobs", "provider", "team", "prefs", "watches", "brains"], closed: ["prefs", "brains", "provider"] });
	const live = frame({}, {}, { provider });
	live.pane("provider").hidden = true;
	(live.window.brijSum as (k: string) => void)("provider");
	assert.deepEqual([live.el("team", ".mv.up").disabled, live.reset.hidden], [true, true], "the first one shown can't go up past a hidden one");
	live.el("team", ".mv.down").fire("click");
	assert.match(live.say(), /moved to 2 of 5/);
	assert.equal(frame().reset.hidden, true);
});
