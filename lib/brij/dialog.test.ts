import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { DIALOG, DIALOG_CSS, KATY_JS, katyPage, page } from "./page.ts";

// brij asks in the page, never through the browser's own popups: Claude Code's browser (and other embedded ones) blocks
// them, so a click that asked first silently did nothing there.

/** A call to the browser's prompt, confirm or alert (bare or on window), not a method of something else. */
const POPUP = /(^|[^.\w$])(window\.)?(prompt|confirm|alert)\(/;

test("no prompt(, confirm( or alert( in brij's source or in the scripts its pages serve", () => {
	const dir = dirname(fileURLToPath(import.meta.url));
	// fixture.ts holds hostile HTML as data (a <script>alert(...)</script> the page must show as text), never a call.
	const sources = readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && f !== "fixture.ts");
	assert.ok(sources.includes("page.ts"), "the page's source is read");
	for (const f of sources) {
		const hit = readFileSync(join(dir, f), "utf8").split("\n").findIndex((line) => POPUP.test(line));
		assert.equal(hit, -1, `${f}:${hit + 1} calls a browser popup`);
	}
	const scripts = (html: string) => [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]!).join("\n");
	for (const [name, html] of [["the brij page", page("n")], ["/katy", katyPage(undefined, Date.now(), "n")]] as const) {
		const js = scripts(html);
		assert.ok(js.includes("function brijAsk(o)"), `${name} carries the in-page dialog`);
		assert.ok(!POPUP.test(js), `${name}'s scripts call no browser popup`);
	}
	assert.ok(page("n").includes(DIALOG_CSS) && katyPage(undefined, Date.now(), "n").includes(DIALOG_CSS), "and its styles");
	assert.ok(KATY_JS.includes("askPilot({ title: \"Fire \" + name + \"?\""), "/katy's Fire asks in the page");
});

type Ev = { type?: string; key?: string; target?: unknown; clientX?: number; clientY?: number; preventDefault?: () => void; stopPropagation?: () => void };
type Node = {
	tagName: string; id: string; className: string; type: string; textContent: string; open: boolean; attrs: Record<string, string>;
	children: Node[]; parentNode: Node | null; listeners: Record<string, ((ev: Ev) => void)[]>; cancelAsk?: () => void;
	setAttribute(k: string, v: string): void; appendChild(c: Node): Node; removeChild(c: Node): Node; focus(): void;
	addEventListener(type: string, f: (ev: Ev) => void): void; showModal?(): void; close?(): void; getBoundingClientRect?(): { left: number; right: number; top: number; bottom: number };
	fire(type: string, ev?: Ev): void;
};

/** Just enough DOM for the dialog: elements, listeners, a focus, and showModal on a dialog. */
function fakeDom(modal = true) {
	const doc = { activeElement: null as Node | null, body: null as unknown as Node & { contains(n: Node): boolean }, getElementById: (id: string) => all(doc.body).find((n) => n.id === id) ?? null, createElement: (tag: string) => make(tag) };
	const all = (n: Node): Node[] => [n, ...n.children.flatMap(all)];
	const make = (tag: string): Node => {
		const n: Node = {
			tagName: tag.toUpperCase(), id: "", className: "", type: "", textContent: "", open: false, attrs: {}, children: [], parentNode: null, listeners: {},
			setAttribute(k, v) { n.attrs[k] = v; if (k === "open") n.open = true; },
			appendChild(c) { if (c.parentNode) c.parentNode.removeChild(c); n.children.push(c); c.parentNode = n; return c; },
			removeChild(c) { n.children.splice(n.children.indexOf(c), 1); c.parentNode = null; return c; },
			focus() { doc.activeElement = n; },
			addEventListener(type, f) { (n.listeners[type] ??= []).push(f); },
			fire(type, ev = {}) { for (const f of n.listeners[type] ?? []) f({ type, target: n, preventDefault: () => {}, stopPropagation: () => {}, ...ev }); },
		};
		if (tag === "dialog" && modal) {
			n.showModal = () => { n.open = true; };
			n.close = () => { n.open = false; };
			n.getBoundingClientRect = () => ({ left: 100, right: 500, top: 100, bottom: 300 });
		}
		return n;
	};
	doc.body = Object.assign(make("body"), { contains: (x: Node) => all(doc.body).includes(x) });
	const win: Record<string, unknown> = {};
	win.parent = win;
	const run = new Function("document", "window", `${DIALOG}; return { brijAsk: brijAsk, askPilot: askPilot };`)(doc, win) as { brijAsk: (o: Record<string, unknown>) => Promise<boolean>; askPilot: (o: Record<string, unknown>) => Promise<boolean> };
	const dialog = () => doc.getElementById("brijask");
	const byTest = (id: string) => (dialog() ? all(dialog()!).find((n) => n.attrs["data-testid"] === id) : undefined);
	return { doc, win, dialog, byTest, ...run };
}

test("askPilot: a modal dialog, labelled and described, the focus on Cancel when destructive (on its confirm otherwise); the confirm resolves true, focus back where it was", async () => {
	const d = fakeDom();
	const opener = d.doc.createElement("button");
	d.doc.body.appendChild(opener);
	opener.focus();
	const asked = d.askPilot({ title: "Delete this closed thread?", text: "It goes for good.", yes: "Delete", danger: true });
	const box = d.dialog()!;
	assert.equal(box.tagName, "DIALOG");
	assert.equal(box.open, true, "shown modal");
	assert.deepEqual([box.attrs["aria-labelledby"], box.attrs["aria-describedby"]], ["brijask-title", "brijask-text"]);
	assert.deepEqual(box.children.map((c) => c.textContent || c.children.map((b) => b.textContent).join("|")), ["Delete this closed thread?", "It goes for good.", "Cancel|Delete"]);
	assert.equal(d.byTest("ask-yes")!.className, "yes danger");
	assert.equal(d.doc.activeElement, d.byTest("ask-no"), "a destructive ask (danger) starts on Cancel: a stray Enter never deletes");
	d.byTest("ask-yes")!.fire("click");
	assert.equal(await asked, true);
	assert.deepEqual([d.dialog(), box.open, d.doc.activeElement], [null, false, opener], "gone, the focus back on what opened it");
});

test("askPilot: Esc, the dialog's cancel, Cancel and a click on the backdrop each resolve false; Tab stays on its two buttons", async () => {
	for (const how of ["escape", "cancel", "no", "backdrop"] as const) {
		const d = fakeDom();
		const asked = d.askPilot({ title: "Fire ada-ash?" });
		assert.equal(d.doc.activeElement, d.byTest("ask-yes"), "not destructive: Enter confirms, as a native confirm's OK has the focus");
		const box = d.dialog()!;
		let stopped = false;
		if (how === "escape") box.fire("keydown", { key: "Escape", stopPropagation: () => { stopped = true; } });
		if (how === "cancel") box.fire("cancel");
		if (how === "no") d.byTest("ask-no")!.fire("click");
		if (how === "backdrop") {
			box.fire("click", { target: box, clientX: 200, clientY: 200 });
			assert.ok(d.dialog(), "a click inside the box keeps it");
			box.fire("click", { target: box, clientX: 20, clientY: 20 });
		}
		assert.equal(await asked, false, how);
		assert.equal(d.dialog(), null, how);
		if (how === "escape") assert.ok(stopped, "Esc stops there: the page's own Esc handlers don't also act");
	}
	const d = fakeDom();
	void d.askPilot({ title: "x" });
	const box = d.dialog()!;
	let prevented = false;
	box.fire("keydown", { key: "Tab", preventDefault: () => { prevented = true; } });
	assert.deepEqual([prevented, d.doc.activeElement], [true, d.byTest("ask-no")]);
	box.fire("keydown", { key: "Tab" });
	assert.equal(d.doc.activeElement, d.byTest("ask-yes"), "and back: never out to the page");
});

test("askPilot with a third button: it resolves \"alt\", Tab goes round all three, and what was found is shown as text, each hit marked", async () => {
	const d = fakeDom();
	const answer = d.askPilot({ title: "Is this a secret?", yes: "Remove it and send", alt: "It isn't a secret, send it", no: "Edit", found: [{ before: "password: ", hit: "<b>field</b>", after: " is empty" }] });
	assert.equal(d.doc.activeElement, d.byTest("ask-yes"), "Enter removes it: the safe answer");
	const line = d.byTest("ask-found")!.children[0]!;
	assert.deepEqual(line.children.map((c) => [c.tagName.toLowerCase(), c.textContent]), [["span", "password: "], ["mark", "<b>field</b>"], ["span", " is empty"]]);
	const box = d.dialog()!;
	const tab = (shiftKey = false) => { box.fire("keydown", { key: "Tab", shiftKey, preventDefault: () => {} } as Ev); return d.doc.activeElement; };
	assert.deepEqual([tab(), tab(), tab(), tab(true), tab(true)], ["ask-no", "ask-alt", "ask-yes", "ask-alt", "ask-no"].map((id) => d.byTest(id)));
	d.byTest("ask-alt")!.fire("click");
	assert.equal(await answer, "alt");
	void d.askPilot({ title: "plain" });
	assert.equal(d.byTest("ask-alt"), undefined, "no third button unless asked for");
});

test("askPilot: one at a time (a second ask cancels the first); with no showModal it still opens; in a frame it opens on brij's page", async () => {
	const d = fakeDom();
	const first = d.askPilot({ title: "one" });
	const second = d.askPilot({ title: "two" });
	assert.equal(await first, false);
	assert.equal(d.dialog()!.children[0]!.textContent, "two");
	d.byTest("ask-yes")!.fire("click");
	assert.equal(await second, true);
	const old = fakeDom(false);
	void old.askPilot({ title: "no showModal" });
	assert.equal(old.dialog()!.open, true, "open by its attribute");
	// In /katy's frame: the brij page's brijAsk, so the dialog covers the whole window.
	const framed = fakeDom();
	const parentAsks: unknown[] = [];
	framed.win.parent = { brijAsk: (o: unknown) => { parentAsks.push(o); return Promise.resolve(true); } };
	assert.equal(await framed.askPilot({ title: "Fire ada-ash?" }), true);
	assert.deepEqual([parentAsks, framed.dialog()], [[{ title: "Fire ada-ash?" }], null]);
});

test("/katy's Fire and a PR watch's Drop ask in the page: while the pilot reads the question the frame never reloads under it; once answered it does again", async () => {
	type El = { hidden?: boolean; value?: string; defaultValue?: string; textContent?: string; attrs: Record<string, string>; on: Record<string, (ev?: unknown) => void>; addEventListener: (e: string, f: (ev?: unknown) => void) => void; getAttribute: (k: string) => string | null };
	const mk = (attrs: Record<string, string> = {}): El => ({ attrs, on: {}, addEventListener(e, f) { this.on[e] = f; }, getAttribute(k) { return this.attrs[k] ?? null; } });
	const els: Record<string, El> = { hire: mk(), hirename: { ...mk(), value: "ada-voss", defaultValue: "ada-voss" }, hiresay: { ...mk(), textContent: "" }, standalone: { ...mk(), hidden: true } };
	const fire = mk({ "data-fire": "ada-voss" });
	const drop = mk({ "data-drop": "w1" });
	const dropped: string[] = [];
	let reloads = 0;
	const location = { origin: "http://localhost:1", reload: () => reloads++ };
	const host = { brijHire: () => Promise.resolve({ ok: true }), brijFire: () => Promise.resolve({ ok: false, error: "no" }), brijWatchPr: () => Promise.resolve({ ok: false, error: "no" }), brijUnwatchPr: (id: string) => (dropped.push(id), Promise.resolve({ ok: false, error: "no" })), location };
	const document = { getElementById: (id: string) => els[id] ?? null, querySelectorAll: (sel: string) => (sel === "[data-drop]" ? [drop] : sel === "[data-fire]" ? [fire] : sel === "button" ? [fire, drop] : []), activeElement: null as unknown };
	let tick = () => {};
	let answer: (yes: boolean) => void = () => {};
	new Function("window", "document", "location", "setInterval", "askPilot", KATY_JS)({ parent: host }, document, location, (f: () => void) => (tick = f), () => new Promise<boolean>((r) => (answer = r)));
	fire.on.click!();
	tick();
	assert.equal(reloads, 0, "the question is open: no reload");
	answer(false);
	await new Promise((r) => setTimeout(r, 0));
	tick();
	assert.equal(reloads, 1, "answered (Cancel): the reload runs again");
	// A PR watch's Drop asks the same way (katy-rpc 1.27.0): Cancel drops nothing, the confirm drops it.
	drop.on.click!();
	answer(false);
	await new Promise((r) => setTimeout(r, 0));
	assert.deepEqual(dropped, []);
	drop.on.click!();
	tick();
	assert.equal(reloads, 1, "no reload under Drop's question either");
	answer(true);
	await new Promise((r) => setTimeout(r, 0));
	assert.deepEqual(dropped, ["w1"]);
});
