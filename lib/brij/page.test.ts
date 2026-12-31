import assert from "node:assert/strict";
import { test } from "node:test";
import { FIND_WORK_AGENTS, findWorkIdle, findWorkWho, findWorkWhy, rosterFull, suggestName } from "./agents.ts";
import { supports } from "./chat.ts";
import { BUSY_NOTE } from "./katy.ts";
import { brainsSection, FEAT_LINE, KATY_AGE_TICK_MS, KATY_JS, KATY_RELOAD_MS, KATY_SLOTS, katyClose, katyFill, katyScript, katyPage, katyShell, page, poolSection, RICH, THREAD_SEARCH, TOAST, TOAST_MS } from "./page.ts";
import { THREAD_NAME } from "./thread-name.ts";

// Ported from the earlier bridge cape's page tests with brij's names.

/** The page's ask about a secret in the pilot's words, which every send of them goes through. */
const secretAskOf = (html: string) => html.slice(html.indexOf("var secretAsk = Promise.resolve();"), html.indexOf("// The send cooldown: sending locks the box"));

test("page carries its nonce on its one script, and the script compiles", () => {
	const html = page("abc123");
	const scripts = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)];
	assert.equal(scripts.length, 1);
	assert.equal(scripts[0]![1], ' nonce="abc123"');
	assert.doesNotThrow(() => new Function(scripts[0]![2]!));
});

test("page is a header, the left frame and the chat: the session chip, the feed and the composer, and nothing else", () => {
	const html = page("n");
	for (const id of ["session", "feed", "composer", "text", "send"]) assert.ok(html.includes(`id="${id}"`), id);
	for (const gone of ["v-today", "v-feats", "v-tree", "pushdlg", "<nav", "Take back", "autonomy"]) assert.ok(!html.includes(gone), `no ${gone}`);
	assert.ok(html.includes("disconnected: commands won't be heard"));
	assert.ok(html.includes("prefers-color-scheme:dark"), "dark and light");
	assert.ok(!/\bsrc="https?:/.test(html), "no external scripts");
});

test("page sends on Enter, keeps Shift+Enter for a newline, and offers Undo and Retract", () => {
	const html = page("n");
	assert.ok(html.includes('ev.key === "Enter" && !ev.shiftKey'));
	assert.ok(html.includes('"/api/message"') && html.includes('"/api/undo"') && html.includes('"/api/retract"'));
	// The old UI's endpoints, exactly (the Push button's /api/push-plan and /api/push-request are new).
	for (const gone of ['"/api/prompt"', '"/api/push"', '"/api/mode"', '"/api/pick"']) assert.ok(!html.includes(gone), gone);
});

test("draft threads carry a Draft badge and a page-only Send to katy action", () => {
	const html = page("n", "page-key");
	assert.match(html, /el\("span", "draftchip", "Draft"\)/);
	assert.match(html, /el\("button", "", "Send to katy"\)/);
	assert.ok(html.includes('api("/api/send-draft", { thread: t.id, key: APPROVER })'));
});

test("page shows its connection plainly, reconnects with backoff, and queues messages while disconnected", () => {
	const html = page("n");
	for (const id of ["bar", "conn"]) assert.ok(html.includes(`id="${id}"`), id);
	for (const text of ["connected: listening", "reconnecting in ", "Retry now", "queued: sends when brij is back", "localStorage", "this link's token no longer works: open the link brij:status prints"]) assert.ok(html.includes(text), text);
	assert.ok(html.includes("Math.min(15000, 1000 * Math.pow(2"), "backoff up to 15 s");
	assert.ok(!/disabled = [^;]*connected\(\)/.test(html), "the composer stays usable while disconnected (only katy's conversation not served yet disables it)");
});

// nosedive-brij#100: disconnected, the message and Retry squeezed into the header row and broke its layout.
test("page: lost brij shows one full-width strip above the header, the header unchanged, and clears it on reconnect", () => {
	const html = page("n");
	const css = html.match(/<style>([\s\S]*?)<\/style>/)![1]!;
	assert.ok(html.includes('<body>\n<div id="connstrip" role="alert" data-testid="conn-strip" hidden><span id="conntext"><b id="connmsg"></b><span id="conndetail" aria-live="off"></span></span><button type="button" id="connretry" data-testid="conn-retry">Retry now</button></div>\n<header id="bar">'), "above the header, an alert, the countdown not read out every second, Retry a real button at its end");
	assert.ok(css.includes("#connstrip{display:flex;") && css.includes("#connstrip[hidden]{display:none}"), "full width");
	assert.ok(css.includes("#conntext{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}"), "one line, truncating on a narrow window");
	assert.ok(css.includes("#connretry:focus-visible{outline:"), "Retry shows focus");
	assert.ok(html.includes('$("connretry").onclick = retryNow;'));
	type Fake = { hidden: boolean; title: string; className: string; kids: string[]; attrs: Record<string, string>; text: string; textContent: string; appendChild(k: string): void; setAttribute(k: string, v: string): void; removeAttribute(k: string): void };
	const nodes: Record<string, Fake> = {};
	const $ = (id: string): Fake => (nodes[id] ??= {
		hidden: id === "connstrip", title: "", className: "", kids: [], attrs: {}, text: "",
		get textContent() { return this.text; },
		set textContent(v: string) { this.text = v; this.kids = []; },
		appendChild(k: string) { this.kids.push(k); },
		setAttribute(k: string, v: string) { this.attrs[k] = v; },
		removeAttribute(k: string) { delete this.attrs[k]; if (k === "title") this.title = ""; },
	});
	const made: string[] = [];
	const el = (tag: string, _cls: string, text: string) => { made.push(tag); return `${tag}:${text}`; };
	const S = { conn: "connected", brij: null, nextAt: 0, attempt: 0, why: "", authLost: false, outbox: [] as unknown[] };
	const start = html.indexOf("function renderHeader() {");
	const end = html.indexOf("// The pilot's presence, held by katy", start);
	const connected = () => S.conn === "connected";
	const renderHeader = new Function("S", "$", "el", "connected", "listening", "katyText", "sessionText", "katyLevel", "renderPresence", "renderPresenceNow", "renderBanner", `${html.slice(start, end)}; return renderHeader;`)(S, $, el, connected, connected, () => "", () => "s", () => "ok", () => {}, () => {}, () => {}) as () => void;
	renderHeader();
	const strip = $("connstrip"), conn = $("conn"), bar = $("bar");
	assert.deepEqual([strip.hidden, conn.kids, bar.className], [true, [], "ok"], "connected and listening: no strip, nothing spelled out in the header");
	Object.assign(S, { conn: "disconnected", attempt: 3, nextAt: Date.now() + 3500, why: "no word from brij for 12 s", outbox: [{}] });
	made.length = 0;
	renderHeader();
	const detail = "no word from brij for 12 s; reconnecting in 4 s (attempt 3); messages wait here until then";
	assert.equal(strip.hidden, false, "disconnected: the strip shows");
	assert.deepEqual([$("connmsg").textContent, $("conndetail").textContent], ["disconnected: commands won't be heard", detail]);
	assert.equal($("conntext").title, `disconnected: commands won't be heard; ${detail}`, "the full text is the tooltip");
	assert.deepEqual([conn.kids, made], [[], []], "the header is unchanged: no message or Retry squeezed into it, and no Retry rebuilt (it keeps focus)");
	assert.equal(bar.className, "bad", "only the header's border turns red");
	S.authLost = true;
	renderHeader();
	assert.ok($("conndetail").textContent.endsWith("; this link's token no longer works: open the link brij:status prints"));
	S.conn = "connected";
	renderHeader();
	assert.deepEqual([strip.hidden, $("connmsg").textContent, $("conndetail").textContent, $("conntext").title, conn.kids], [true, "", "", "", []], "reconnected: the strip clears");
});

test("page groups the chat into Open and Closed threads: reply within one, close it, reopen or delete it there", () => {
	const html = page("n");
	assert.ok(html.includes('id="views"'));
	for (const text of ['"/api/reopen"', '"/api/delete"', '"Reply"', '"Wrap up"', '"Reopen"', '"Delete"', "Open (", "Closed (", '"No closed threads."', "thread: thread", "askPilot("]) assert.ok(html.includes(text), text);
	for (const gone of ['"Resolve"', "Resolved (", '"No resolved threads."', '"resolved " +']) assert.ok(!html.includes(gone), `the page says closed, not resolved: ${gone}`);
});

test("page asks for mounted actions once per open thread and opens returned buttons in the left view", () => {
	const html = page("n");
	assert.ok(html.includes('fetch("/api/thread-actions/" + encodeURIComponent(t.id)'));
	assert.ok(html.includes('data-testid", "thread-mount-actions"') && html.includes('data-testid", "thread-mount-action"'));
	assert.ok(html.includes('setLeft(a.href); if (narrow()) sheet(true);'));
	assert.ok(html.indexOf("hr.appendChild(threadMountActions(t))") < html.indexOf('hr.appendChild(helpButton(t.id, null, "thread"))'), "the mount buttons sit beside Help");
});

test("page has a folded mount context panel below the iframe and remembers its open state per mount", () => {
	const html = page("n");
	assert.ok(html.indexOf('id="left" data-testid="left-frame"') < html.indexOf('id="leftcontext" data-testid="pane-context" hidden'), "the context panel follows the pane iframe and starts absent/folded");
	assert.ok(html.includes('summary.setAttribute("data-testid", "pane-context-summary")'));
	assert.ok(html.includes('body.setAttribute("data-testid", "pane-context-body")'));
	assert.ok(html.includes('fetch("/api/context?href=" + encodeURIComponent(href)'));
	assert.ok(html.includes('localStorage.getItem(contextOpenKey(mount)) === "1"'), "open is restored per mount");
	assert.ok(html.includes('localStorage.setItem(contextOpenKey(mount), panel.open ? "1" : "0")'), "folded/open is remembered per mount");
	assert.ok(html.includes('try { open = localStorage.getItem') && html.includes('try { localStorage.setItem(contextOpenKey(mount)'), "storage failures are contained");
	assert.ok(html.includes('if (!mount || !context || typeof context.title !== "string") { panel.hidden = true; return; }'), "null has no panel");
	assert.ok(html.includes('panel.open = open;') && html.includes('panel.hidden = false;'), "an answer renders folded or open from the saved state");
	assert.ok(html.includes("loadMountContext(u);"), "changing the iframe href refreshes context");
});

/** Runs the page's rich-text renderer against a tiny fake DOM, and prints what it built as a compact tree. */
function rich(text: string): string {
	type Node = { tag?: string; text?: string; className?: string; href?: string; target?: string; rel?: string; textContent?: string; children: Node[]; appendChild: (c: Node) => Node };
	const node = (tag?: string, text?: string): Node => ({ tag, text, children: [], appendChild(c) { this.children.push(c); return c; } });
	const document = { createElement: (tag: string) => node(tag), createTextNode: (t: string) => node(undefined, t) };
	const render = new Function("document", `${RICH}; return rich;`)(document) as (t: string) => Node;
	const show = (n: Node): string =>
		n.tag === undefined ? JSON.stringify(n.text) : `<${n.tag}${n.className ? `.${n.className}` : ""}${n.href ? ` href=${n.href} ${n.target} ${n.rel}` : ""}>${n.textContent !== undefined ? JSON.stringify(n.textContent) : n.children.map(show).join("")}`;
	return show(render(text));
}

test("page renders a safe subset of markdown, as text nodes and elements, never HTML", () => {
	assert.equal(rich("hello\nworld"), '<div.text><div.p>"hello""\\n""world"');
	assert.equal(rich("run `npx -y nosedive@dev land` now, **carefully**"), '<div.text><div.p>"run "<code>"npx -y nosedive@dev land"" now, "<strong>"carefully"');
	assert.equal(rich("see https://dev.azure.com/x/pullrequest/1."), '<div.text><div.p>"see "<a href=https://dev.azure.com/x/pullrequest/1 _blank noopener noreferrer>"https://dev.azure.com/x/pullrequest/1""."');
	assert.equal(rich("Plan:\n- one\n* two\n\nafter"), '<div.text><div.p>"Plan:"<ul><li>"one"<li>"two"<div.p>"after"');
	assert.equal(rich("```\n<b>x</b>\n```"), '<div.text><div.code><pre><code>"<b>x</b>"<button.codecopy>"Copy"<span.sr>', "code is text, never markup; it comes with a Copy button");
	assert.equal(rich("## Done"), '<div.text><div.h>"Done"');
	assert.equal(rich('put "PR <num>" up & a > b'), '<div.text><div.p>"put \\"PR <num>\\" up & a > b"', "<, > and & show as typed, as text");
	assert.equal(rich("<img src=x onerror=alert(1)>"), '<div.text><div.p>"<img src=x onerror=alert(1)>"', "HTML stays text");
	assert.equal(rich("javascript:alert(1)"), '<div.text><div.p>"javascript:alert(1)"', "only http(s) links");
});

// The pilot: "when you show me scripts, they need to be in an md fence with a copy button".
test("a code block's Copy button copies its code, says Copied on itself and to a screen reader, keeps it through a redraw, then goes back", async () => {
	type El = {
		tagName: string; className: string; textContent: string; type?: string; value?: string; style: Record<string, string>; attrs: Record<string, string>; children: El[];
		parentNode: El | null; nextSibling: El | null; onclick?: () => void; setAttribute(k: string, v: string): void; appendChild(c: El): El; removeChild(c: El): El; focus(): void; select(): void;
	};
	const make = (tag: string): El => ({
		tagName: tag, className: "", textContent: "", style: {}, attrs: {}, children: [], parentNode: null, nextSibling: null,
		setAttribute(k, v) { this.attrs[k] = v; },
		appendChild(c) { const last = this.children[this.children.length - 1]; if (last) last.nextSibling = c; this.children.push(c); c.parentNode = this; return c; },
		removeChild(c) { this.children.splice(this.children.indexOf(c), 1); c.parentNode = null; return c; },
		focus() { document.activeElement = this; },
		select() { document.activeElement = this; },
	});
	const copied: string[] = [];
	const timers: (() => void)[] = [];
	const on: El[] = [];
	const document = { activeElement: null as El | null, body: make("body"), createElement: make, createTextNode: (t: string) => ({ text: t }), querySelectorAll: () => on };
	const navigator = { clipboard: { writeText: (t: string) => (copied.push(t), Promise.resolve()) } };
	const f = new Function("document", "navigator", "setTimeout", `${RICH}; return { rich: rich, codeCopy: codeCopy };`)(document, navigator, (fn: () => void) => timers.push(fn)) as { rich: (t: string) => El; codeCopy: (b: El, t: string) => void };
	const block = () => { const b = make("div"); f.codeCopy(b, "npm ci\nnpm test"); on.splice(0, on.length, b.children[0]!); return b; };
	const first = block();
	const [button, say] = first.children as [El, El];
	assert.deepEqual([button.tagName, button.type, button.textContent, button.attrs["aria-label"], say.className, say.attrs.role], ["button", "button", "Copy", "Copy the code", "sr", "status"], "a real button (Tab, Enter, Space), named, with a status line");
	assert.match(button.attrs["data-focus"]!, /^code-/, "keeps the keyboard focus through a redraw");
	button.onclick!();
	await new Promise((r) => setImmediate(r));
	assert.deepEqual(copied, ["npm ci\nnpm test"], "the code only, not the button's word");
	assert.deepEqual([button.textContent, button.className, say.textContent], ["Copied", "codecopy done", "Copied the code to the clipboard"]);
	const [redrawn, redrawnSay] = block().children as [El, El];
	assert.deepEqual([redrawn.textContent, redrawn.className, redrawnSay.textContent], ["Copied", "codecopy done", "Copied the code to the clipboard"], "a redraw within 2 s keeps Copied, on the button and in its status line");
	assert.equal(timers.length, 1);
	const realNow = Date.now;
	Date.now = () => realNow() + 2500;
	try { timers[0]!(); } finally { Date.now = realNow; }
	assert.deepEqual([redrawn.textContent, redrawn.className, redrawnSay.textContent, say.textContent], ["Copy", "codecopy", "", ""], "then back to Copy");
	// No clipboard API (or it refuses): the textarea fallback, which hands the focus back to the button; failing that, it says so.
	for (const works of [true, false]) {
		const legacy = new Function("document", "navigator", "setTimeout", `${RICH}; return codeCopy;`)({ ...document, execCommand: () => works }, {}, () => {}) as (b: El, t: string) => void;
		const fb = make("div");
		legacy(fb, "x");
		const [b, s] = fb.children as [El, El];
		b.focus();
		b.onclick!();
		assert.equal(document.activeElement, b, "the focus is back on the button, not lost with the textarea");
		assert.equal(document.body.children.length, 0, "the textarea is gone");
		assert.deepEqual([b.textContent, b.className, s.textContent], works ? ["Copied", "codecopy done", "Copied the code to the clipboard"] : ["Not copied", "codecopy failed", "Couldn't copy: select the code instead"]);
	}
});

// The pilot: "i get halfway through a line and suddenly everything above it gets selected". renderFeed rebuilds every card
// (each second while a message of theirs is unheard, and on katy's events), and a drag whose start node is gone re-anchors
// at the feed's top.
type Selection = { isCollapsed: boolean; rangeCount: number; anchorNode: unknown; focusNode: unknown };
const IN_FEED: Selection = { isCollapsed: false, rangeCount: 1, anchorNode: "in-feed", focusNode: "in-feed" };
/** The page's selection hold, run against a fake feed, selection, timers and redraw counter. */
function selectHold(html = page("n")) {
	const src = html.slice(html.indexOf("var SELECT_HOLD_MS = 15000;"), html.indexOf("function queue("));
	const handlers: Record<string, () => void> = {};
	const feedHandlers: Record<string, (ev: { button: number }) => void> = {};
	const feed = { contains: (n: unknown) => n === "in-feed", addEventListener: (k: string, fn: (ev: { button: number }) => void) => (feedHandlers[k] = fn) };
	const h = {
		selection: { isCollapsed: true, rangeCount: 0, anchorNode: null, focusNode: null } as Selection,
		timers: [] as (() => void)[],
		redraws: 0,
		handlers,
		feedHandlers,
		liveFeed: () => {},
		hold: { down: false, pending: false, at: 0, timer: null as unknown },
	};
	const on = (k: string, fn: () => void) => (handlers[k] = fn);
	const deps: Record<string, unknown> = {
		$: () => feed, window: { getSelection: () => h.selection, addEventListener: on }, document: { addEventListener: on },
		renderFeed: () => { h.redraws++; h.hold.pending = false; }, renderHeader() {}, renderApprovals() {}, setTimeout: (fn: () => void) => (h.timers.push(fn), h.timers.length),
	};
	Object.assign(h, new Function(...Object.keys(deps), `${src}; return { liveFeed: liveFeed, hold: selHold };`)(...Object.values(deps)));
	return h;
}

test("page holds the feed's background redraws while a selection is being made in it, and catches up once it's done", () => {
	const html = page("n");
	const f = selectHold(html);
	f.liveFeed();
	assert.equal(f.redraws, 1, "nothing selected: it redraws");
	f.feedHandlers.mousedown!({ button: 0 });
	f.liveFeed();
	f.liveFeed();
	assert.deepEqual([f.redraws, f.hold.pending], [1, true], "the mouse is down in the feed: held");
	f.selection = IN_FEED;
	f.handlers.mouseup!();
	assert.deepEqual([f.redraws, f.hold.pending], [1, true], "released with text selected in the feed: still held, to copy it");
	f.selection = { ...IN_FEED, isCollapsed: true };
	f.handlers.selectionchange!();
	assert.equal(f.redraws, 2, "the selection is gone: it catches up at once");
	f.selection = { ...IN_FEED, anchorNode: "elsewhere", focusNode: "elsewhere" };
	f.liveFeed();
	assert.equal(f.redraws, 3, "a selection outside the feed holds nothing");
	f.selection = IN_FEED;
	f.handlers.selectionchange!();
	f.liveFeed();
	assert.deepEqual([f.redraws, f.timers.length], [3, 1], "held, with a timer for the hold's end");
	f.hold.at = Date.now() - 16000;
	f.timers[0]!();
	assert.equal(f.redraws, 4, "a selection left alone holds it 15 s at most");
	// Only the redraws nobody asked for wait: the 1 s tick and katy's events.
	for (const text of ['S.brij = JSON.parse(ev.data).brij; up(); liveRender(); });', "sessionClosed(before); up(); liveRender(); showClosed(); });", "renderApprovals(); cardsArrived(S.approvals); liveFeed(); if (d.note)", "delete S.threadMountActionsLoading[t.id];\n\t\t// A background redraw: it waits for a selection in the feed like the others.\n\t\tliveFeed();", 'm.state === "queued"; })) liveFeed();', "KEPT_MS; })) liveFeed();"]) assert.ok(html.includes(text), text);
	assert.ok(html.includes(".codecopy{position:absolute;top:4px;right:4px;padding:2px 8px;font-size:12px;user-select:none;"), "the button's word never joins a selection");
});

test("page's selection hold: katy's words arriving mid-drag, with the selection kept after the mouseup, still show within 15 s", () => {
	const f = selectHold();
	f.feedHandlers.mousedown!({ button: 0 });
	f.liveFeed();
	assert.deepEqual([f.redraws, f.hold.pending, f.timers.length], [0, true, 0], "held mid-drag; no timer while the mouse is down");
	f.selection = IN_FEED;
	f.handlers.mouseup!();
	assert.deepEqual([f.redraws, f.timers.length], [0, 1], "the mouseup leaves a selection: still held, and the hold's end is set");
	f.hold.at = Date.now() - 16000;
	f.timers[0]!();
	assert.equal(f.redraws, 1, "the hold ends on its own, with no new event to retry it");
});

test("page's selection hold ends when an HTML5 drag (a link, an image) or a lost focus swallows the mouseup", () => {
	for (const ev of ["dragstart", "dragend", "blur"]) {
		const f = selectHold();
		f.feedHandlers.mousedown!({ button: 0 });
		f.liveFeed();
		assert.deepEqual([f.redraws, f.hold.down], [0, true], ev);
		f.handlers[ev]!();
		assert.deepEqual([f.redraws, f.hold.down, f.hold.pending], [1, false, false], `${ev}: the mouse counts as up, and the held redraw happens`);
		f.liveFeed();
		assert.equal(f.redraws, 2, `${ev}: later redraws aren't held`);
	}
	const f = selectHold();
	f.feedHandlers.mousedown!({ button: 0 });
	f.liveFeed();
	f.selection = IN_FEED;
	f.handlers.dragstart!();
	assert.deepEqual([f.redraws, f.hold.down, f.timers.length], [0, false, 1], "dragging the selection itself: held, to its end at most");
});

test("page's other background redraws (a close countdown, a sent outbox, a queued message) go through the selection hold too", () => {
	const html = page("n");
	const body = (name: string) => {
		const start = html.indexOf(`function ${name}(`);
		assert.ok(start >= 0, name);
		return html.slice(start, html.indexOf("\n}\n", start));
	};
	for (const name of ["armClosed", "tickClose", "flush", "queue"]) {
		const b = body(name);
		assert.ok(!/\brenderFeed\(\)|\brender\(\)/.test(b), `${name} doesn't redraw the feed around the hold`);
		assert.ok(/\bliveFeed\(\)|\bliveRender\(\)/.test(b), `${name} redraws through the hold`);
	}
	assert.ok(html.includes("Fold.restore(l, ui.seen);\n\tliveFeed();"), "and brij's copy of the UI state, arriving late");
});

/** The rich renderer's reader links: each `a.readlink` as `[text](href)`, in order, with `HERO` set as the page sets it. */
function readLinks(text: string, hero = "/home/pilot/hero"): string[] {
	type Node = { tag?: string; text?: string; className?: string; href?: string; textContent?: string; children: Node[]; appendChild: (c: Node) => Node };
	const node = (tag?: string, t?: string): Node => ({ tag, text: t, children: [], appendChild(c) { this.children.push(c); return c; } });
	const document = { createElement: (tag: string) => node(tag), createTextNode: (t: string) => node(undefined, t) };
	const render = new Function("document", "HERO", `${RICH}; return rich;`)(document, hero) as (t: string) => Node;
	const all = (n: Node): Node[] => [n, ...n.children.flatMap(all)];
	const label = (n: Node): string => n.textContent ?? n.children.map(label).join("");
	return all(render(text)).filter((n) => n.className === "readlink").map((n) => `[${label(n)}](${n.href})`);
}

test("page: a hero .md in the chat links to the reader, /read/<path>, bare, quoted, as a markdown link or under the hero's path", () => {
	assert.deepEqual(readLinks("see kb/01a25ba0-0000-7000-8000-000000000002.md and ORCHESTRATION.md."), ["[kb/01a25ba0-0000-7000-8000-000000000002.md](/read/kb/01a25ba0-0000-7000-8000-000000000002.md)", "[ORCHESTRATION.md](/read/ORCHESTRATION.md)"]);
	assert.deepEqual(readLinks("in `efforts/some-team/x.md` now"), ["[efforts/some-team/x.md](/read/efforts/some-team/x.md)"], "inline code that is a path links, its code kept");
	assert.deepEqual(readLinks("[the chat goal](kb/a.md) and [docs](https://example.com/a.md)"), ["[the chat goal](/read/kb/a.md)"], "an http(s) link stays external");
	assert.deepEqual(readLinks("/home/pilot/hero/capes/brij/README.md and /etc/x.md"), ["[/home/pilot/hero/capes/brij/README.md](/read/capes/brij/README.md)"], "an absolute path only under the hero");
	assert.deepEqual(readLinks("./AGENTS.md ../up.md a/../b.md"), ["[./AGENTS.md](/read/AGENTS.md)"], "no climbing out");
	assert.deepEqual(readLinks("https://dev.azure.com/x/README.md"), [], "a URL ending in .md stays a plain external link");
	assert.deepEqual(readLinks("```\nkb/a.md\n```"), [], "fenced code stays text");
	const html = page("n", "", { hero: "/h</script>" });
	assert.ok(html.includes('var HERO = "/h\\u003c/script>"'), "the hero path is escaped into the script");
	assert.ok(html.includes("window.brijOpenRead = function (u) { setLeft(u); if (narrow()) sheet(true); };") && html.includes("window.brijLeftAt = function (u)"), "a reader link opens in the left frame, and the frame reports where it moved");
	assert.ok(html.includes("if (!/^[a-z][a-z0-9+.-]*:/i.test(u) && u.charAt(0) !== \"/\" && heroMd(u)) u = heroMd(u);"), "the URL bar takes /read/… and bare hero paths");
});

// The difit links katy gives (one on every thread it believes done and ready for review) open in the left frame by default.
test("page: a link to a local difit (another localhost port) opens in the left frame; others, and brij's own port, stay new tabs", () => {
	type Node = { tag?: string; text?: string; className?: string; href?: string; textContent?: string; onclick?: (ev: object) => void; children: Node[]; appendChild: (c: Node) => Node };
	const node = (tag?: string, t?: string): Node => ({ tag, text: t, children: [], appendChild(c) { this.children.push(c); return c; } });
	const document = { createElement: (tag: string) => node(tag), createTextNode: (t: string) => node(undefined, t) };
	const opened: string[] = [];
	const render = new Function("document", "HERO", "location", "brijOpenRead", `${RICH}; return rich;`)(document, "/h", { port: "47862" }, (u: string) => opened.push(u)) as (t: string) => Node;
	const all = (n: Node): Node[] => [n, ...n.children.flatMap(all)];
	const frames = (text: string) => all(render(text)).filter((n) => n.className === "framelink").map((n) => n.href);
	assert.deepEqual(frames("review: http://localhost:4966 and [the diff](http://127.0.0.1:4967/#x)"), ["http://localhost:4966", "http://127.0.0.1:4967/#x"]);
	assert.deepEqual(frames("http://localhost:47862/katy http://localhost/x https://example.com:4966 http://localhost.evil.com:4966"), [], "brij's own port, no port, another host");
	const a = all(render("http://localhost:4966")).find((n) => n.className === "framelink")!;
	let prevented = false;
	a.onclick!({ button: 0, preventDefault: () => (prevented = true) });
	assert.deepEqual([opened, prevented], [["http://localhost:4966"], true], "a plain click opens it in the frame");
	a.onclick!({ button: 0, ctrlKey: true, preventDefault: () => assert.fail("Ctrl+click keeps the new tab") });
	assert.deepEqual(opened, ["http://localhost:4966"]);
});

// The left frame is a small browser, so it gets a Back button.
test("page's left frame has a Back button: a page-kept stack of what the frame showed, disabled when empty", () => {
	const html = page("n");
	assert.ok(html.includes('id="leftback" data-testid="left-back"') && html.includes('aria-label="Back" disabled>\u2190</button>'), "a disabled \u2190 first in the bar");
	// The stack itself, against a fake frame: Go, a reader link and a redirect, then Back to the start.
	const start = html.indexOf("var leftBack = [];");
	const end = html.indexOf("$(\"leftback\").onclick", start);
	const els: Record<string, { disabled?: boolean; src?: string; value?: string; href?: string; on?: Record<string, () => void>; addEventListener?: (e: string, f: () => void) => void }> = {};
	const $ = (id: string) => (els[id] ??= { on: {}, addEventListener(e, f) { this.on![e] = f; } });
	const win: Record<string, (u: string) => void> = {};
	const f = new Function("$", "window", "heroMd", "keepLeft", "leftLoading", "leftLoaded", `${html.slice(start, end)}; $("leftback").onclick = function () { if (leftBack.length) showLeft(leftBack.pop()); }; return { setLeft: setLeft, back: $("leftback").onclick };`)($, win, () => null, (u: string) => ($("lefturl").value = u), () => {}, () => {}) as { setLeft: (u: string) => void; back: () => void };
	const load = () => $("left").on!.load!();
	f.setLeft("/katy");
	load();
	assert.equal($("leftback").disabled, true, "nothing to go back to");
	f.setLeft("/read/01a2");
	win.brijLeftAt!("/read/kb/01a2.md");
	load();
	assert.deepEqual([$("leftback").disabled, $("lefturl").value], [false, "/read/kb/01a2.md"], "a redirect replaces, not pushes");
	win.brijOpenRead = (u: string) => f.setLeft(u);
	win.brijOpenRead("/read/kb/other.md");
	win.brijLeftAt!("/read/kb/other.md");
	load();
	f.back();
	assert.equal($("left").src, "/read/kb/01a2.md");
	win.brijLeftAt!("/read/kb/01a2.md");
	load();
	f.back();
	assert.deepEqual([$("left").src, $("leftback").disabled], ["/katy", true], "back to the start, then disabled");
});

// nosedive-brij#164: the frame said /katy for seconds while it still showed the page before, with no sign of loading.
test("page shows the frame loading from the moment it navigates: a bar, a placeholder over the old page, busy and said politely, cleared as the page comes", () => {
	const html = page("n");
	const css = html.match(/<style>([\s\S]*?)<\/style>/)![1]!;
	assert.ok(/id="leftbar"[\s\S]*<div id="leftload" class="leftload" data-testid="left-loading-bar" hidden>[\s\S]*<div id="leftwait" data-testid="left-wait" hidden><p>Loading <code id="leftwaiturl"><\/code>…<\/p><\/div>[\s\S]*<iframe id="left"/.test(html), "the bar under the address bar, the placeholder where the frame shows");
	assert.ok(html.includes('<span id="leftsay" class="sr" role="status" aria-live="polite" data-testid="left-say"></span>'), "a polite live region");
	assert.ok(css.includes("#left.waiting{display:none}") && css.includes("@media (prefers-reduced-motion:reduce){.leftload span{animation:none"), "the old page hidden; the bar still under reduced motion");
	assert.ok(html.includes("leftLoading(u);\n\t$(\"left\").src = u;") && html.includes("leftPending = false;\n\tleftLoaded();"), "every navigation of the frame (setLeft, Back) starts it; the frame's load ends it");
	const start = html.indexOf("var leftWait = null;");
	const end = html.indexOf("// Back (the frame's own back button)", start);
	type Node = { hidden?: boolean; textContent?: string; attrs: Record<string, string>; classes: Set<string>; setAttribute(k: string, v: string): void; removeAttribute(k: string): void; classList: { add(c: string): void; remove(c: string): void }; contentDocument?: unknown };
	const els: Record<string, Node> = {};
	const $ = (id: string): Node => {
		if (els[id]) return els[id]!;
		const n: Node = { hidden: true, textContent: "", attrs: {}, classes: new Set(), setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; }, classList: { add: (c) => void n.classes.add(c), remove: (c) => void n.classes.delete(c) } };
		return (els[id] = n);
	};
	const ticks: (() => void)[] = [];
	const f = new Function("$", "setInterval", "clearInterval", "location", `${html.slice(start, end)}; return { loading: leftLoading, loaded: leftLoaded };`)(
		$,
		(fn: () => void) => ticks.push(fn) - 1,
		(i: number) => { if (i !== undefined && i !== null) ticks[i] = () => {}; },
		{ href: "http://localhost:4000/", origin: "http://localhost:4000" },
	) as { loading: (u: string) => void; loaded: () => void };
	const old = { body: {}, URL: "http://localhost/brij" };
	$("left").contentDocument = old;
	f.loading("/katy");
	assert.deepEqual([$("leftload").hidden, $("leftwait").hidden, $("leftwaiturl").textContent, $("left").classes.has("waiting"), $("main").attrs["aria-busy"], $("leftsay").textContent], [false, false, "/katy", true, "true", "Loading /katy"], "at once: the bar, the placeholder naming the URL in place of the old page, busy, said");
	ticks.forEach((t) => t());
	assert.equal($("leftwait").hidden, false, "the old page still in the frame: the placeholder stays");
	$("left").contentDocument = { body: null, URL: "http://localhost/katy" };
	ticks.forEach((t) => t());
	assert.equal($("leftwait").hidden, false, "the new document has no body yet: still the placeholder");
	$("left").contentDocument = { body: {}, URL: "http://localhost/katy" };
	ticks.forEach((t) => t());
	assert.deepEqual([$("leftwait").hidden, $("left").classes.has("waiting"), $("leftload").hidden, $("main").attrs["aria-busy"]], [true, false, false, "true"], "the new page painted (its top streamed): it shows, the bar and busy stay till it loads");
	f.loaded();
	assert.deepEqual([$("leftload").hidden, $("main").attrs["aria-busy"], $("leftsay").textContent], [true, undefined, "Loaded /katy"], "loaded: no bar, not busy, said");
	$("leftsay").textContent = "";
	f.loaded();
	assert.equal($("leftsay").textContent, "", "a load the page didn't start (the frame's own reload) says nothing");
	// A pasted link's token is never shown or said.
	f.loading("/katy?t=dummy-token-123&x=1");
	assert.deepEqual([$("leftwaiturl").textContent, $("leftsay").textContent], ["/katy?x=1", "Loading /katy?x=1"]);
	f.loaded();
	assert.equal($("leftsay").textContent, "Loaded /katy?x=1");
	f.loading("https://example.com/p?t=dummy-token-123");
	assert.ok(!$("leftsay").textContent!.includes("dummy-token-123") && !$("leftwaiturl").textContent!.includes("dummy-token-123"));
	f.loaded();
	// A jump to a fragment of the page the frame shows: no new document and no load, so no loading state.
	(($("left") as unknown) as { contentWindow: unknown }).contentWindow = { location: { origin: "http://localhost:4000", pathname: "/read/kb/a.md", search: "" } };
	$("leftsay").textContent = "";
	f.loading("/read/kb/a.md#usage");
	assert.deepEqual([$("leftwait").hidden, $("leftload").hidden, $("main").attrs["aria-busy"], $("leftsay").textContent], [true, true, undefined, ""], "a fragment jump: nothing shown");
	f.loading("/read/kb/b.md#usage");
	assert.equal($("leftwait").hidden, false, "another page's fragment is a new document: loading");
	f.loaded();
	// A cross-origin page: its document can't be read, so the placeholder stays until its load.
	Object.defineProperty($("left"), "contentDocument", { get() { throw new Error("cross-origin"); }, configurable: true });
	f.loading("https://example.com/");
	ticks.forEach((t) => t());
	assert.equal($("leftwait").hidden, false);
	f.loaded();
	assert.deepEqual([$("leftwait").hidden, $("leftload").hidden, $("left").classes.has("waiting")], [true, true, false]);
});

test("/katy streamed: its top and a busy placeholder per section first, each section moved in as it comes, then the page's script and close", () => {
	const shell = katyShell("n1", null, 0);
	assert.ok(shell.startsWith("<!doctype html>") && shell.includes("<h1>Katy is ") && !shell.includes("</body>"), "the top, the document left open");
	assert.deepEqual(KATY_SLOTS.map((s) => s.key), ["pool", "jobs", "prefs", "watches", "brains"]);
	for (const s of KATY_SLOTS) assert.ok(shell.includes(`<div class="slot" id="slot-${s.key}" data-testid="katy-slot-${s.key}" aria-busy="true"><section><p class="mute loading" data-testid="katy-loading">Reading ${s.label.replace("'", "&#39;")}…</p></section></div>`), s.key);
	assert.ok(shell.indexOf("slot-pool") < shell.indexOf("slot-jobs") && shell.indexOf("slot-jobs") < shell.indexOf("slot-prefs") && shell.indexOf("slot-prefs") < shell.indexOf("slot-watches") && shell.indexOf("slot-watches") < shell.indexOf("slot-brains"), "in the page's order");
	assert.ok(shell.includes('<div class="pbody" id="b-team"><div class="slot" id="slot-pool"'), "each placeholder in its pane");
	assert.ok(shell.includes("<noscript><style>.slot{display:none}.fill[hidden]{display:block!important}</style></noscript>"), "without script the sections show as they come");
	assert.ok(shell.includes("@media (prefers-reduced-motion:reduce){.slot[aria-busy=true] .loading{animation:none;opacity:1}}"));
	const scripts = (html: string) => [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)];
	assert.deepEqual(scripts(shell).map((m) => m[1]), [' nonce="n1"', ' nonce="n1"'], "brijFill, then the layout's script, under this response's nonce");
	assert.ok(shell.indexOf("</main>") < shell.lastIndexOf("<script"), "the layout's script right after the panes, before any section comes");
	assert.ok(scripts(shell)[0]![2]!.includes('if(typeof window.brijSum==="function")window.brijSum(k);'), "each fill's summary goes into its pane's heading");
	const fill = katyFill("n1", "brains", "<section>B</section>");
	assert.equal(fill, '<div class="fill" id="fill-brains" hidden><section>B</section></div><script nonce="n1">brijFill("brains")</script>\n');
	assert.ok(katyScript("n1").includes('<script nonce="n1">') && katyScript("n1").includes('id="copysay"') && !katyScript("n1").includes("</body>"));
	assert.equal(katyClose(), "</body>\n</html>\n");
	// A kept brains answer shown while brij reads it again says how old it is; a fresh one says nothing.
	const rows = { rows: [], why: null } as unknown as Parameters<typeof brainsSection>[0];
	assert.ok(brainsSection(rows, 5 * 60_000, 0).includes('<p class="mute lead" data-testid="katy-brains-age">As Katy listed them 5 min ago; brij is reading them again for the next load.</p>'));
	assert.ok(!brainsSection(rows, 5 * 60_000).includes("katy-brains-age"));
	// brijFill against a fake document: the block's nodes go into the placeholder, which is busy no more.
	const fillJs = scripts(shell)[0]![2]!;
	const kids = ["<section>B</section>"];
	const block = { get firstChild() { return kids[0] ?? null; }, parentNode: { removeChild: (n: unknown) => void (removed = n) } };
	let removed: unknown = null;
	const slot = { textContent: "Reading…", got: [] as string[], busy: true, appendChild(k: string) { kids.shift(); this.got.push(k); }, removeAttribute(a: string) { if (a === "aria-busy") this.busy = false; } };
	const doc = { getElementById: (id: string) => (id === "fill-brains" ? block : id === "slot-brains" ? slot : null) };
	const win: Record<string, unknown> = {};
	new Function("document", "window", `${fillJs}; brijFill("brains"); brijFill("pool");`)(doc, win);
	assert.deepEqual([slot.textContent, slot.got, slot.busy, removed === block], ["", ["<section>B</section>"], false, true], "filled, the block gone, not busy; a key with no block is left alone");
	// nosedive-brij#169: a roster event before the page's script is kept for it; one before the pool's own section isn't.
	const early: Record<string, unknown> = {};
	const poolKids = ["<section>P</section>"];
	const poolBlock = { get firstChild() { return poolKids[0] ?? null; }, parentNode: { removeChild() {} } };
	const poolSlot = { textContent: "", appendChild() { poolKids.shift(); }, removeAttribute() {} };
	new Function("document", "window", `${fillJs}; window.brijRoster("<pool older>"); brijFill("pool"); window.brijRoster("<pool newer>");`)({ getElementById: (id: string) => (id === "fill-pool" ? poolBlock : id === "slot-pool" ? poolSlot : null) }, early);
	assert.equal(early.brijRosterEarly, "<pool newer>", "an event after the pool's section is kept; the one before it, older than the section, was dropped");
	// Copilot on nosedive-brij#219: a jobs event before the Jobs section may be newer than it, so it is kept (the Jobs
	// script draws it only if read after the section); with the Jobs script in already, brijFill hands it over at once.
	const jobsWin: Record<string, unknown> = {};
	const jobsKids = ["<section>J</section>"];
	const jobsDoc = { getElementById: (id: string) => (id === "fill-jobs" ? { get firstChild() { return jobsKids[0] ?? null; }, parentNode: { removeChild() {} } } : id === "slot-jobs" ? { textContent: "", appendChild() { jobsKids.shift(); }, removeAttribute() {} } : null) };
	new Function("document", "window", `${fillJs}; window.brijJobs("<jobs event>"); brijFill("jobs");`)(jobsDoc, jobsWin);
	assert.equal(jobsWin.brijJobsEarly, "<jobs event>", "a jobs event before the section is kept for the Jobs script");
	const live: string[] = [];
	const liveJobs = Object.assign((h: string) => live.push(h), { live: true });
	jobsKids.push("<section>J</section>");
	new Function("document", "window", `${fillJs}; window.brijJobsEarly = "<jobs event>"; window.brijJobs = liveJobs; brijFill("jobs");`.replace("liveJobs", "window.liveJobs"))(jobsDoc, Object.assign(jobsWin, { liveJobs }));
	assert.deepEqual([live, jobsWin.brijJobsEarly], [["<jobs event>"], null], "the Jobs script in: the kept event goes to it after the section");
	// The sections are katyPage's own.
	const pool = { agents: [{ name: "ada-voss", busy: false, worktree: null, branch: null, repo: null, pr: null, feat: null, dive: null, since: null, activeAt: null }] } as unknown as NonNullable<Parameters<typeof katyPage>[0]>;
	const whole = katyPage(pool, 0, "n1", null, true, { rows: [], why: null } as unknown as Parameters<typeof katyPage>[5]);
	assert.ok(whole.includes(poolSection(pool, 0, true)) && whole.includes(brainsSection({ rows: [], why: null } as unknown as Parameters<typeof brainsSection>[0], 0)));
	assert.ok(whole.includes('<div class="slot" id="slot-pool" data-testid="katy-slot-pool"><section data-testid="katy-pool"'), "in its pane's slot, as the streamed page fills it");
});

test("page cools a send down: the box locks with a countdown, a second Enter or Send sends now, Esc unlocks, then it sends", () => {
	const html = page("n");
	assert.ok(html.includes("var COOL_MS = 10000;") && html.includes("var AGAIN_MS = 500;"));
	assert.ok(html.includes('id="cool"') && !html.includes("replyCool"), "one countdown, under the composer: no reply box (brij#160)");
	assert.ok(html.includes("box.readOnly = Boolean(c);"), "the box locks, its text kept");
	assert.ok(!html.includes("hurry(") && !html.includes("/ 2;"), "Enter no longer halves the time left");
	assert.ok(html.includes('": Enter or Send sends now, Esc to edit"'), "the hint");
	assert.ok(html.includes('endsAt: now ? 0 : Date.now() + COOL_MS'), "the Send button skips the countdown");
	assert.ok(html.includes('$("composer").addEventListener("submit", function (ev) { ev.preventDefault(); sendText($("text"), S.replyTo, true); $("text").focus({ preventScroll: true }); });'), "the composer's Send sends at once, to its tab's thread, the keyboard left in the box");
	assert.ok(html.includes('if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); sendText($("text"), S.replyTo, false, ev.repeat); }'), "the composer's Enter counts down, a repeat flagged");
	assert.ok(html.includes('id="send" type="submit" title="Send now, no countdown"'));
	assert.ok(html.includes('if (ev.key === "Escape" && (ev.repeat || composerEsc())) ev.preventDefault();') && html.includes("if (S.cool[key]) { cancelCool(key); return true; }"), "Esc in the composer cancels first");
	assert.ok(html.includes("deliver(c.text, c.pics, c.thread);"), "the countdown's end sends, images included");
	assert.ok(html.includes("it's about to send: Esc to edit it first"), "no attaching to a locked box");
});

/** The page's send countdown (sendText to fireCool), run with a fake clock and boxes; deliver only records. */
function countdown(o: { searching?: boolean } = {}) {
	const html = page("n");
	const src = html.slice(html.indexOf("var COOL_MS = 10000;"), html.indexOf("function deliver("));
	const dom = fakeDom();
	const box = () => Object.assign(dom.el("textarea"), { readOnly: false, placeholder: "", classList: { toggle: () => {}, remove: () => {} } });
	const boxes: Record<string, ReturnType<typeof box>> = { text: box(), cool: dom.el("div") as ReturnType<typeof box> };
	const clock = { t: 1_000_000 };
	const sent: unknown[] = [];
	// What happened, in order: a search cleared, a redraw, a send.
	const log: string[] = [];
	let on = o.searching ?? false;
	const S: { cool: Record<string, { endsAt: number }>; replyTo: string | null; lastReply?: string | null } = { cool: {}, replyTo: null };
	const deps: Record<string, unknown> = {
		S, $: (id: string) => boxes[id], el: dom.el, Date: { now: () => clock.t }, setInterval: () => 0,
		boxKey: (t: string | null) => t || "main", attached: () => [], setAttached: () => {}, cmdKnown: () => true, commands: () => [], CMD: {}, renderCmds: () => {}, notify: () => {},
		saveDraft: () => {}, renderAttach: () => {}, grow: () => {}, closeTab: (id: string) => log.push(`close:${id}`), replyable: (id: string) => id !== "closed",
		deliver: (text: string, _pics: unknown, thread: string | null) => { sent.push(text); log.push(`send:${thread ?? "new"}`); },
		searching: () => on, clearSearch: () => { on = false; log.push("clear"); }, renderFeed: () => log.push("redraw"), toBottomNext: false,
	};
	const fns = new Function(...Object.keys(deps), `${src}; return { sendText, cancelCool, tickCool };`)(...Object.values(deps)) as {
		sendText: (box: unknown, thread: string | null, now?: boolean, repeat?: boolean) => void; cancelCool: (key: string) => void; tickCool: () => void;
	};
	const text = boxes.text!;
	text.value = "hello";
	return {
		...fns, S, sent, log, clock, text, note: () => boxes.cool!.textContent, search: (v: boolean) => { on = v; },
		enter: (repeat = false) => fns.sendText(text, null, false, repeat), send: () => fns.sendText(text, null, true),
		wait: (ms: number) => { clock.t += ms; fns.tickCool(); },
	};
}

test("page's countdown: a fresh second Enter sends at once, and the hint says so", () => {
	const c = countdown();
	c.enter();
	assert.ok(c.S.cool.main && c.text.readOnly, "the first Enter starts the countdown and locks the box");
	assert.match(c.note(), /^Sending in 10\.0 s: Enter or Send sends now, Esc to edit$/);
	c.wait(800);
	assert.deepEqual(c.sent, [], "nothing sent yet");
	c.enter();
	assert.deepEqual([c.sent, c.S.cool.main, c.text.value, c.text.readOnly], [["hello"], undefined, "", false], "sent now, the box emptied and unlocked");
});

test("page's countdown: a repeated Enter (held) never counts, and holding Enter no longer sends early", () => {
	const c = countdown();
	c.enter();
	const endsAt = c.S.cool.main!.endsAt;
	// A held Enter: the browser repeats it about every 33 ms for 9 s.
	for (let ms = 0; ms < 9000; ms += 33) { c.wait(33); c.enter(true); }
	assert.deepEqual([c.sent, c.S.cool.main?.endsAt], [[], endsAt], "still counting down, its end unmoved");
	c.wait(1000);
	assert.deepEqual(c.sent, ["hello"], "it sends when the 10 s are up, not before");
	const d = countdown();
	d.enter(true);
	assert.equal(d.S.cool.main, undefined, "a repeat doesn't start a countdown either");
});

test("page's countdown: a second Enter within 500 ms of the first is ignored, so a double tap keeps the undo window", () => {
	const c = countdown();
	c.enter();
	c.wait(120);
	c.enter();
	c.wait(370);
	c.enter();
	assert.deepEqual(c.sent, [], "both presses inside 500 ms ignored");
	assert.ok(c.S.cool.main, "still counting down");
	c.wait(10);
	c.enter();
	assert.deepEqual(c.sent, ["hello"], "at 500 ms a press counts");
});

test("page's countdown: Send during the countdown sends at once; Send with none running skips it", () => {
	const c = countdown();
	c.enter();
	c.wait(100);
	c.send();
	assert.deepEqual([c.sent, c.S.cool.main], [["hello"], undefined], "Send counts at once, even inside 500 ms");
	const d = countdown();
	d.send();
	assert.deepEqual(d.sent, ["hello"], "no countdown at all");
});

test("page's countdown: Esc still undoes: no send, the box editable with its text", () => {
	const c = countdown();
	c.enter();
	c.wait(2000);
	c.cancelCool("main");
	assert.deepEqual([c.S.cool.main, c.text.readOnly, c.text.value, c.note()], [undefined, false, "hello", ""], "unlocked, the text kept");
	c.wait(20000);
	assert.deepEqual(c.sent, [], "never sent");
	c.enter();
	assert.ok(c.S.cool.main, "Enter starts a new countdown");
	c.wait(100);
	c.enter();
	assert.deepEqual(c.sent, [], "a fresh countdown has its own 500 ms");
});

test("page makes typing pleasant: Esc or Undo cancels a pending send back into its box, drafts persist, boxes grow", () => {
	const html = page("n");
	assert.ok(html.includes("if (escUndo(S.replyTo)) return true;"), "Esc in the composer undoes a held send, in any tab");
	assert.ok(html.includes("closeTab(S.replyTo, true);"), "Esc in an empty reply tab closes it");
	assert.ok(html.includes("u.onclick = function () { undoInto(m); };"), "the card's Undo puts the text back too");
	for (const text of ["putBack(", "S.inflight[key]", "brij-draft-", "function grow(", '"/" anywhere']) assert.ok(html.includes(text), text);
	assert.ok(!html.includes("alert("), "no popups: notes are toasts");
});

test("page keeps the chat in a resizable right panel, with a URL-driven frame on the left defaulting to /katy", () => {
	const html = page("n");
	assert.ok(/<main id="main"[^>]*>[\s\S]*id="leftbar"[\s\S]*<iframe id="left" data-testid="left-frame"[\s\S]*<\/main>\s*<div id="grip"[^>]*><\/div>\s*<aside id="panel"[^>]*>[\s\S]*id="views"[\s\S]*id="feed"[\s\S]*id="composer"[\s\S]*<\/aside>/.test(html));
	assert.ok(html.includes('return localStorage.getItem(LEFT_KEY) || "/katy"'), "/katy by default, the choice kept");
	assert.ok(html.includes('var WIDTH_KEY = "brij-panel-w-"') && html.includes('addEventListener("pointerdown"'), "the grip resizes, kept");
	assert.ok(html.includes("Math.max(340, Math.min(window.innerWidth * 0.75, window.innerWidth - e.clientX))"), "between 340 px and 75%");
	assert.ok(html.includes('grip.addEventListener("dblclick"'), "a double-click resets it");
	assert.ok(html.includes("#panel{width:var(--panel-w,560px);min-width:340px;max-width:75vw;"), "560 px by default");
	assert.ok(html.includes("@media (max-width:900px){#main,#grip{display:none}#panel{width:100%;min-width:0;max-width:none}}"), "below 900 px only the chat, and the Katy button, with no 340 px floor: a 320 px screen fits");
	// The Agents and open buttons are icons, and Agents sits in the top bar.
	const header = html.match(/<header id="bar">[\s\S]*?<\/header>/)![0];
	assert.match(header, /<button type="button" class="glyph" id="leftkaty" data-testid="left-katy" title="Katy: connecting\.\.\." aria-label="Katy \(connecting\.\.\.\)"><svg [^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/svg><span class="dot" id="session" data-testid="katy-status"><\/span><\/button>/, "Katy is a people icon in the header, carrying katy's status dot");
	const bar = html.match(/<form id="leftbar"[\s\S]*?<\/form>/)![0];
	assert.ok(!bar.includes("leftkaty") && !/>Katy</.test(bar), "no Katy in the URL bar");
	assert.match(bar, /<a id="lefthero" data-testid="left-hero" href="\/hero" title="The hero: hero\. Opens \/hero">hero<\/a>/, "the hero name, for the phone sheet's top line");
	assert.match(bar, /<button type="submit" data-testid="left-go">Go<\/button>/);
	assert.match(bar, /<a id="leftopen" class="glyph" data-testid="left-open" target="_blank" rel="noopener noreferrer" title="Open in a new tab" aria-label="Open in a new tab"><svg [^>]*>[\s\S]*?<\/svg><\/a>/, "Open is the external-link icon");
	assert.ok(html.includes('$("leftkaty").onclick = function () { setLeft("/katy"); if (narrow()) sheet(true, "leftkaty"); };'), "Katy loads /katy on the left (a sheet on a phone)");
	assert.ok(!html.includes("This space is kept"), "no placeholder");
	assert.ok(html.includes(".threadbar{display:flex;gap:6px;align-items:center;justify-content:flex-end"), "thread buttons sit with their cards");
	assert.ok(!html.includes('"/agents"'), "no /agents: its roster is /katy, its worktrees /overview");
});

test("page collapses threads to one line each, all at once or one by one, kept in this browser", () => {
	const html = page("n");
	for (const text of ['"Collapse all"', '"Expand all"', 'data-testid", "fold-all"', 'data-testid", "thread-line"', '"brij-fold-all-"', '"brij-fold-"', "Fold.set(t.id, false)", "Fold.set(t.id, true)"]) assert.ok(html.includes(text), text);
	assert.ok(html.includes('S.view !== "approvals" && Fold.folded(t.id)'), "approval records and pinned cards are left alone");
	// On a phone the line has no room for its chips, gist, state, replies and time: it wraps, keeping at least 8em of
	// gist, so the gist never shrinks to nothing and the time is never cut off at the right edge.
	assert.ok(html.includes(".thread.folded>button.line{flex-wrap:wrap;row-gap:2px}.thread.folded>button.line .gist{flex:1 1 8em}"), "a narrow line wraps");
});

test("page: the fold-all toggle reads Collapse all while any thread in the tab is expanded, Expand all once none is", () => {
	const html = page("n");
	assert.ok(html.includes('var open = anyExpanded(list.filter(function (t) { return inFeed(t, S.view); }));'), "counted in the current tab only");
	assert.ok(html.includes('var f = el("button", "fold", open ? "Collapse all" : "Expand all");'));
	assert.ok(!html.includes('Fold.all ? "Expand all" : "Collapse all"'), "no longer the global setting alone");
	const start = html.indexOf("function anyExpanded(");
	const anyExpanded = (folded: Record<string, boolean>) => new Function("Fold", `${html.slice(start, html.indexOf("\n", start))}; return anyExpanded;`)({ folded: (id: string) => folded[id] ?? true }) as (ts: { id: string }[]) => boolean;
	const ts = [{ id: "a" }, { id: "b" }];
	assert.equal(anyExpanded({})(ts), false, "every thread collapsed: Expand all");
	assert.equal(anyExpanded({ b: false })(ts), true, "one expanded (after Collapse all): Collapse all");
	assert.equal(anyExpanded({ a: false, b: false })(ts), true);
	assert.equal(anyExpanded({ a: false })([{ id: "b" }]), false, "an expanded thread in the other tab doesn't count");
});

test("page: the pilot's collapse always wins: an open reply box, menu or close countdown never holds a thread open; a reply meanwhile marks it new", () => {
	const html = page("n");
	// The bug: a thread whose reply box was open stayed open through Collapse all and its own Collapse.
	assert.ok(html.includes('if (S.view !== "approvals" && Fold.folded(t.id)) {'), "folded means folded");
	assert.ok(!html.includes("S.replyTo !== t.id && !S.closing[t.id]"), "no rule overrides the pilot's collapse");
	assert.ok(html.includes("fo.onclick = function () { stowThread(t.id); Fold.set(t.id, true); seen(t.id); holdOn(t.id); renderFeed(); };"), "Collapse puts the menu away");
	assert.ok(html.includes("f.onclick = function () { if (open) stowThread(null); Fold.setAll(open); renderFeed(); };"), "so does Collapse all");
	assert.ok(!html.includes("S.replyTo = null;"), "a collapse leaves the composer's reply tab and its draft alone (brij#160)");
	assert.ok(html.includes("if (Fold.folded(id)) Fold.set(id, false);\n\tshowTab(id);"), "an undo into a collapsed thread's tab expands it");
	// Fold itself, against a fake localStorage: when a thread was collapsed is kept, so a later reply reads as new.
	const start = html.indexOf("var Fold = (function () {");
	const end = html.indexOf("})();", start) + 5;
	const store: Record<string, string> = {};
	const localStorage = { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => (store[k] = v) };
	const pushed: Record<string, any>[] = [];
	const Fold = new Function("localStorage", "location", "uiPush", `${html.slice(start, end)}; return Fold;`)(localStorage, { port: "1" }, (p: Record<string, any>) => pushed.push(p)) as { set: (id: string, v: boolean) => void; setAll: (v: boolean) => void; folded: (id: string) => boolean; since: (id: string) => string };
	assert.equal(Fold.since("a"), "");
	Fold.set("a", true);
	assert.ok(Fold.folded("a") && Fold.since("a") > "2026", "collapsing one records when");
	assert.deepEqual(pushed.at(-1)!.layout, { foldAll: false, fold: { a: true } }, "brij keeps this device's copy (ui.json)");
	assert.ok(pushed.at(-1)!.seen.a > "2026");
	Fold.set("a", false);
	assert.equal(Fold.since("a"), "");
	Fold.setAll(true);
	assert.ok(Fold.folded("b") && Fold.since("b") > "2026", "Collapse all records when, for every thread");
	Fold.setAll(false);
	assert.ok(!Fold.folded("b") && Fold.since("b") === "");
	assert.ok(html.includes('nw.setAttribute("data-testid", "thread-new");') && html.includes("if (since && lastAt && lastAt > since) {"), "a reply after the collapse shows new on the line, never reopens it");
});

test("page's approval card puts who asks first, then what, with the hook's one-line hint, so the pilot can tell what is happening", () => {
	const html = page("n");
	for (const text of ['" wants to " + (a.summary || a.label)', 'var what = whatLine(a)', 'var text = wantsText(a);', 'data-testid", "approval-hint"', ".approval .hint{"]) assert.ok(html.includes(text), text);
	assert.ok(!html.includes('"Approve " + (a.summary'), "no bare 'Approve <summary>?' line");
});

test("page shows Approve and Decline on a pending find-work proposal, page-only, and the outcome after", () => {
	const html = page("abc", "k3y");
	assert.ok(html.includes('api("/api/proposal", { id: p.id, decision: decision, key: APPROVER })'));
	for (const id of ["proposal", "proposal-approve", "proposal-decline"]) assert.ok(html.includes(`"data-testid", "${id}"`), id);
	assert.ok(html.includes("if (rp.proposal) r.appendChild(proposalStatus(rp.proposal));"));
	assert.ok(html.includes('"Reload to decide"'), "a stale page can't decide");
});

test("page's header says Brij, and shows katy as a status dot with a tooltip: listening and busy are the dot alone, anything else is spelled out", () => {
	const html = page("n");
	assert.ok(html.includes('<span class="brand">Brij</span>') && html.includes("<title>Brij</title>"));
	assert.ok(!/>Bridge</.test(html), "never Bridge (the word is overloaded)");
	assert.ok(html.includes('$("leftkaty").title = "Katy: " + status') && html.includes('$("leftkaty").setAttribute("aria-label", "Katy: " + status);'), "katy's session in full is the Katy button's tooltip and label");
	assert.ok(html.includes("if (!listening() && !katyBusy()) conn.appendChild(el(\"span\", \"\", katyText()));"), "no 'connected: listening' text when listening, and no busy text when busy");
	const start = html.indexOf("function katy() {");
	const end = html.indexOf("function renderHeader() {", start);
	const S = { brij: { katy: null as null | Record<string, string>, conversation: { state: "starting" } } };
	const f = new Function("S", "connected", `${html.slice(start, end)}; return { listening: listening, text: katyText, name: katyName, busy: katyBusy, level: katyLevel, tooltip: sessionText };`)(S, () => true) as { listening: () => boolean; text: () => string; name: () => string; busy: () => boolean; level: () => string; tooltip: () => string };
	assert.equal(f.text(), "starting katy...");
	S.brij.conversation.state = "missing";
	assert.equal(f.text(), "no katy cape: no chat until this hero wears it", "a missing katy cape is not a missing katy session");
	S.brij.conversation.state = "ready";
	assert.deepEqual([f.listening(), f.text(), f.name()], [false, "no katy: messages wait for the next katy", "katy"], "with no katy, brij works and says so");
	S.brij.katy = { state: "disconnected", name: "katy" };
	assert.equal(f.text(), "no katy: messages wait for the next katy");
	S.brij.katy = { state: "listening", name: "KATY", session: "s1" };
	assert.deepEqual([f.listening(), f.text(), f.name()], [true, "connected: listening", "KATY"]);
	S.brij.katy = { state: "busy", name: "KATY" };
	assert.deepEqual([f.listening(), f.text(), f.busy()], [false, "KATY is busy: messages wait for its next wait", true], "busy: the header shows the dot alone, the tooltip says busy");
	assert.deepEqual([f.level(), f.tooltip()], ["warn", "KATY: not here (connected, KATY is busy: messages wait for its next wait)"], "the dot stays amber, its tooltip says busy");
	S.brij.conversation.state = "starting";
	assert.deepEqual([f.busy(), f.text()], [false, "starting katy..."], "starting is still spelled out");
	S.brij.conversation.state = "ready";
	S.brij.katy = { state: "stale", name: "KATY" };
	assert.deepEqual([f.text(), f.busy()], ["KATY has gone quiet (stale)", false]);
});

test("page: until katy serves the conversation, the feed says where it comes from and the composer waits, disabled", () => {
	const html = page("n");
	assert.ok(html.includes('"waiting for katy"') && html.includes("No katy is connected: it waits in katy's queue and reaches the next katy, in order"), "a message no katy has yet shows as waiting for katy");
	assert.ok(html.includes('m.state === "sent" || m.state === "queued"') && html.includes('Retract'), "retract until katy heard it, queued or sent");
	assert.ok(html.includes("idem: q.id") && html.includes("queue(text, thread, images, body.idem)"), "a resend keeps its key");
	assert.ok(html.includes("if (!conversationReady()) {") && html.includes('w.setAttribute("data-testid", "conversation-katy");'));
	assert.ok(html.includes('$("text").disabled = !ready;') && html.includes('$("send").disabled = !ready;'));
	assert.ok(html.includes('"The conversation comes from katy"'));
	assert.ok(html.includes("var COMPOSER_HINT = $(\"text\").placeholder;"), "the composer's own hint comes back once it's ready");
});

test("page carries its brij's boot and version, and shows New version, a restart reload, and Brij update banners", () => {
	const html = page("n", "key", { boot: "B00T", version: "abc1234" });
	assert.ok(html.includes('var BOOT = "B00T";var VERSION = "abc1234";'));
	for (const text of ['"New version"', '"Brij restarted"', '"Reload"', '"Brij update"', ": restart brij to get it", "brij:stop, then brij:serve", '"Reload to decide"']) assert.ok(html.includes(text), text);
	assert.ok(html.includes("S.brij.boot !== BOOT"), "a stale approver key is caught by the boot id");
});

// Closing a thread only asks the session to close it if it's done; that action is now Wrap up, in the thread's
// quick actions.
test("page's Wrap up asks the session to close it if done (page-only, with the key), shows '<name> is checking…' and is disabled meanwhile", () => {
	const html = page("n", "KEY");
	assert.ok(html.includes('add("wrap", "Wrap up", k + " gives its finding, then closes the thread; work it started carries on", function () { requestClose(id); }, checking);'));
	assert.ok(html.includes('api("/api/close-request", { thread: id, key: APPROVER })'));
	assert.ok(html.includes('" is checking\\u2026"'));
	assert.ok(html.includes("S.threads[t.id].checking"), "checking comes from the thread's stored state");
});

// A quick action picker replaces Close on a thread: Close was mostly clicked to ask where a thread was at, and Close anyway
// went unused, so it is gone.
test("page's thread Actions popover: two clicks to Where's this at?, Explain / help, Go with your recommendation (only with one), Snooze, Wrap up or Drop it; keyboard and touch; no Close anyway", () => {
	const html = page("n", "KEY");
	for (const label of ['"Where\'s this at?"', '"Explain / help"', '"Go with your recommendation: " + rec.label', '"Snooze 1 hour"', '"Snooze until tomorrow"', '"Wrap up"', '"Drop it"']) assert.ok(html.includes(label), label);
	assert.ok(html.includes('k + " stops the work this thread started (nothing is deleted), gives its finding, then closes the thread"'), "Drop it says what it does");
	assert.ok(html.includes("if (rec) add(\"proceed\""), "only when katy's open question has a recommendation");
	assert.ok(html.includes('api("/api/thread-request", body)') && html.includes("var body = { thread: id, kind: kind, key: APPROVER };"), "page-only, with the approver key");
	assert.ok(html.includes('b.setAttribute("aria-haspopup", "menu");') && html.includes('m.setAttribute("role", "menu");') && html.includes('x.setAttribute("role", "menuitem");'));
	assert.ok(html.includes("x.title = hint;"), "each item's hint is its tooltip");
	assert.ok(html.includes('var h = el("span", "", hint);') && html.includes("h.hidden = true;") && html.includes('x.setAttribute("aria-describedby", h.id);'), "and its accessible description, from a hidden span: no line under the label, so the menu stays short");
	assert.ok(!html.includes('var h = el("span", "hint", hint);'), "no visible hint line under each item");
	assert.ok(html.includes('ev.key === "ArrowDown" || ev.key === "ArrowUp"') && html.includes('ev.key !== "Escape" || ev.defaultPrevented || S.actions === null'), "arrows move, Esc closes and refocuses");
	assert.ok(html.includes("@media (pointer:coarse){.tmenuwrap .menu button{min-height:44px}}"), "44 px items on touch");
	assert.ok(html.includes("var first = actionsShown !== id;") && html.includes("placeMenu(m, first);\n"), "placed as the thread menu is: upward when there's no room below");
	for (const gone of ['"Close anyway"', '"close-anyway"', "startClose(", "S.closing", 'act("/api/resolve"']) assert.ok(!html.includes(gone), `no ${gone}`);
	assert.ok(html.includes("var ASKED = {") && html.includes('" is checking where it\'s at\\u2026"'), "what katy is doing meanwhile");
	assert.ok(html.includes('"snoozed until " + snoozeWhen(snoozed)'));
	assert.ok(html.includes('threadAct(id, "proceed", { message: rec.id })'), "Go with your recommendation names the question the pilot saw");
	assert.ok(html.includes('x.setAttribute("data-focus", "act:" + id + ":" + key);') && html.includes("var focusK = ae && ae.getAttribute ? ae.getAttribute(\"data-focus\") : null;"), "the keyboard focus survives a redraw");
});

// When the session closes a thread, it closes after a countdown, so the pilot can read the closing notes.
test("page counts the session's close down: seen live, the thread stays open and expanded with Keep (n); Keep or Esc reopens it, 0 collapses it", () => {
	const html = page("n");
	assert.ok(html.includes("var before = {}; threadList().forEach(function (t) { before[t.id] = t.state; });") && html.includes("sessionClosed(before); up(); liveRender(); showClosed();"), "on each messages event, against the threads before it");
	assert.ok(html.includes('if (S.closed[t.id]) return view === "open";'), "it stays in Open meanwhile");
	assert.ok(html.includes("var c = S.closed[id];"), "the Keep (n) button");
	assert.ok(/if \(S\.closed\[id\]\) \{[\s\S]*?act\("\/api\/reopen", \{ thread: id \}\);/.test(html), "Keep (a click or Esc) reopens it on brij");
	assert.ok(html.includes('bar.scrollIntoView({ block: "end", behavior: "smooth" })'), "scrolled to its latest reply");
	assert.equal(html.match(/act\("\/api\/resolve"/g), null, "the page never resolves it again");
	// sessionClosed itself: only a live open-to-closed change by the session starts a countdown.
	const start = html.indexOf("function sessionClosed(before) {");
	const end = html.indexOf("\n}\n", start) + 3;
	const folds: [string, boolean][] = [];
	const S = { threads: {} as Record<string, { state: string; closedBy?: string }>, closed: {} as Record<string, { endsAt: number }>, view: "approvals" };
	const run = new Function("S", "Fold", "CLOSE_MS", `var closeOrder = []; ${html.slice(start, end)}; return function (b) { sessionClosed(b); return closeOrder; };`)(S, { set: (id: string, v: boolean) => folds.push([id, v]) }, 10000) as (b: Record<string, string>) => string[];
	S.threads = { a: { state: "resolved", closedBy: "session" }, b: { state: "resolved", closedBy: "pilot" }, c: { state: "resolved", closedBy: "session" }, d: { state: "resolved", closedBy: "session" } };
	const order = run({ a: "open", b: "open", c: "resolved" });
	assert.deepEqual(Object.keys(S.closed), ["a"], "the session's live close only: not the pilot's, not one already closed, not one first seen closed (a page loaded later)");
	assert.deepEqual(order, ["a"]);
	assert.deepEqual(folds, [["a", false]], "expanded");
	assert.equal(S.view, "open", "shown in Open");
	S.threads = { a: { state: "open" } };
	run({ a: "resolved" });
	assert.deepEqual(Object.keys(S.closed), [], "reopened elsewhere: the countdown goes");
});

// The close timer starts only once katy's finding is rendered, so the pilot has time to read it.
test("page starts katy's close countdown only once its finding is on screen and the page visible, marks the finding, and says when katy kept a thread open", () => {
	const html = page("n");
	assert.ok(html.includes("S.closed[id] = { endsAt: 0, seenAt: Date.now(), show: true };"), "no clock when the close arrives");
	assert.ok(html.includes(`if (f && document.querySelector('[data-thread="' + id + '"] [data-word="' + f.id + '"]')) { c.finding = f.id; c.endsAt = now + readMs(f.text); armed = true; }`), "the clock starts once the finding is drawn");
	assert.ok(html.includes("else if (now - c.seenAt > 30000) { c.none = true; c.endsAt = now + CLOSE_MS; armed = true; }"), "no finding 30 s on: it counts down anyway, saying so");
	assert.ok(html.includes('if (document.visibilityState === "hidden") {') && html.includes("S.closed[id].endsAt += paused;"), "paused while the page is hidden");
	assert.ok(html.includes("if (!S.closed[id].endsAt || S.closed[id].endsAt > now) return;"), "an unarmed countdown never ends");
	assert.ok(html.includes('" closed it: waiting for its finding"') && html.includes('" closed it: its finding is above; it collapses when this reaches 0"'));
	assert.ok(html.includes('data-testid", "close-kept"') && html.includes('" kept it open: why is above"'), "a declined close says so");
	const fn = (name: string) => { const s = html.indexOf(`function ${name}(`); return html.slice(s, html.indexOf("\n}\n", s) + 3); };
	const katyFinding = new Function(`${fn("katyFinding")}; return katyFinding;`)() as (t: unknown) => { id: string } | null;
	const readMs = new Function("CLOSE_MS", `${fn("readMs")}; return readMs;`)(10000) as (s: string) => number;
	assert.equal(katyFinding({ messages: [{ from: "pilot", id: "p1", replies: [{ id: "r1", text: "Done." }] }] })?.id, "r1", "katy's reply under the pilot's message");
	assert.equal(katyFinding({ messages: [{ from: "pilot", id: "p1", replies: [{ id: "r1" }] }, { from: "pilot", id: "p2", replies: [] }] }), null, "the pilot spoke last: no finding");
	assert.equal(katyFinding({ messages: [{ from: "session", id: "s1", text: "note" }] })?.id, "s1", "katy's own message");
	assert.deepEqual([readMs("short"), readMs("x".repeat(400)), readMs("x".repeat(5000))], [10000, 20000, 30000], "10 s, more for a long one, at most 30 s");
	// A declined close: checking ended and the thread still open KEPT_MS later. katy's finding before its close clears
	// checking too, so the close that follows (and a reopen after it) shows no kept note.
	const kept: Record<string, { shown: boolean }> = {};
	const S = { threads: {} as Record<string, { state: string; checking?: boolean }> };
	const keptRun = new Function("S", "kept", "Fold", "threadList", "katyFinding", `var wasChecking = {}; var KEPT_MS = 60000; ${fn("sessionKept")}; return sessionKept;`)(S, kept, { folded: () => false, set: () => undefined }, () => [], () => null) as (now: number) => void;
	S.threads = { a: { state: "open", checking: true }, b: { state: "open", checking: true } };
	keptRun(0);
	S.threads = { a: { state: "open" }, b: { state: "open" } };
	keptRun(1000);
	assert.deepEqual([kept.a?.shown, kept.b?.shown], [false, false], "katy's reply cleared checking: nothing shown yet");
	S.threads = { a: { state: "resolved" }, b: { state: "open" } };
	keptRun(2000);
	assert.equal(kept.a, undefined, "katy's close after its finding: no kept note");
	S.threads = { a: { state: "open" }, b: { state: "open" } };
	keptRun(70000);
	assert.equal(kept.a, undefined, "reopened: still none");
	assert.equal(kept.b?.shown, true, "still open 60 s after checking ended: katy kept it open");
});

// Specific options for the pilot are buttons to click, not words to type.
test("page shows a reply's options as buttons, the recommended first and tagged; a click posts /api/choose with the key; then disabled, the pick marked", () => {
	const html = page("n", "KEY");
	assert.ok(html.includes("if (rp.options) r.appendChild(optionsBox(rp.options));"));
	assert.ok(html.includes('api("/api/choose", { options: o.id, choice: it.key, key: APPROVER })'), "page-only, with the approver key");
	assert.ok(html.includes('if (rec) b.appendChild(el("span", "tag", "Recommended"));') && html.includes('el("button", (rec ? "rec" : "")'), "the recommended one is tagged Recommended");
	assert.ok(html.includes("items.sort(function (a, b) { return (b.key === o.recommended) - (a.key === o.recommended); });"), "recommended first");
	assert.ok(html.includes('var live = o.state === "pending" && !stale();') && html.includes("b.disabled = !live;"), "only pending ones can be clicked");
	assert.ok(html.includes('"Expired: ask " + katyName() + " again"') && html.includes('"Picked at "'));
});

// A question for the pilot goes in a thread (a new one or the most relevant one), marked new.
test("page marks a thread the session asked in New, in its place by activity with the tab counting them; opening it posts /api/seen", () => {
	const html = page("n", "KEY");
	assert.ok(html.includes('function isNew(t) { return Boolean(S.threads[t.id] && S.threads[t.id].new) && t.state !== "resolved"; }'));
	assert.ok(!html.includes("shown.filter(isNew).concat("), "not pinned first: new ones sit at the bottom of the list");
	assert.ok(html.includes('(fresh ? ", " + fresh + " new" : "")'), "the tab counts them");
	assert.ok(html.includes("if (isNew(t)) line.insertBefore(askedBadge(), line.firstChild);") && html.includes('box.appendChild(askedBadge());'), "the badge, collapsed or expanded");
	assert.ok(html.includes("line.onclick = function () { var f = document.activeElement === line; Fold.set(t.id, false); seen(t.id); holdOn(t.id); renderFeed(); refocus(t.id, f); showMatch(t.id); };"), "expanding it marks it seen");
	assert.ok(html.includes('box.addEventListener("click", function () { seen(t.id); });'), "so does a click in it");
	assert.ok(html.includes('api("/api/seen", { thread: id, key: APPROVER })'), "page-only, with the key");
});

// The pilot's quick actions are exposed in the chat box as /katy:<name> commands, kept in katy.commands.
test("page: typing / in the composer lists the pilot's /katy:<name> commands with their instructions; an unknown one is refused inline", () => {
	const html = page("n");
	assert.ok(html.includes('id="cmds" role="listbox" aria-label="Commands" data-testid="commands" hidden'));
	const start = html.indexOf("function commands() {");
	const end = html.indexOf("function renderCmds() {", start);
	const S = { brij: { commands: [{ name: "sleep", instruction: "Pack up. Then, sleep my CDE" }, { name: "standup", instruction: "Write my standup" }] } as { commands?: unknown[] } | null };
	const f = new Function("S", `${html.slice(start, end)}; return { m: cmdMatches, k: cmdKnown };`)(S) as { m: (v: string) => { name: string }[] | null; k: (t: string) => boolean };
	const names = (v: string) => f.m(v)?.map((c) => c.name) ?? null;
	assert.deepEqual(names("/"), ["sleep", "standup"], "/ lists them all");
	assert.deepEqual(names("/kat"), ["sleep", "standup"]);
	assert.deepEqual(names("/katy:s"), ["sleep", "standup"]);
	assert.deepEqual(names("/katy:sl"), ["sleep"]);
	assert.deepEqual(names("/katy:x"), [], "none match: says so");
	assert.equal(names("/read"), null, "other slashes aren't commands");
	assert.equal(names("hi /katy:"), null);
	assert.equal(names("/katy:sleep now"), null);
	assert.ok(f.k("/katy:sleep") && !f.k("/katy:nap") && f.k("hello") && f.k("/katy:sleep now"), "only an unknown /katy:<name> alone is refused");
	S.brij = {};
	assert.deepEqual(names("/"), [], "no commands, nothing listed");
	assert.ok(html.includes("if (!cmdKnown(text)) {"), "refused before any countdown");
});

test("page attaches pasted or dropped images, with thumbnails and a remove button, and sends their names", () => {
	const html = page("n");
	for (const text of ['addEventListener("paste"', 'addEventListener("drop"', '"/api/image"', 'id="attach"', '"Remove this image"', "images: images", "an image (not on this machine)", '"image/png", "image/jpeg", "image/gif", "image/webp"']) assert.ok(html.includes(text), text);
});

test("page keeps this device's UI state in brij too (POST /api/ui, batched): drafts, layout, collapse; a cleared browser gets them back, never over what it has", () => {
	const html = page("n");
	assert.ok(html.includes('var DEVICE = (function () {') && html.includes('"brij-device-" + location.port'));
	assert.ok(html.includes('api("/api/ui", body)') && html.includes("uiPush({ drafts: d });") && html.includes("uiPush({ layout: { left: u } });") && html.includes("uiPush({ layout: { panelWidth: pw } });"));
	assert.ok(html.includes('fetch("/api/ui?device=" + encodeURIComponent(DEVICE)') && html.includes("if (!localStorage.getItem(draftKey(k)))") && html.includes("if (had || !layout) return;"));
});

test("the composer's placeholder is short enough not to be cut off; the full help is its tooltip", () => {
	const html = page("n");
	const box = html.match(/<textarea id="text"[^>]*>/)![0];
	const ph = box.match(/placeholder="([^"]*)"/)![1]!;
	assert.ok(ph.length <= 55, `${ph.length} chars: ${ph}`);
	assert.match(box, /title="Enter sends after a 10 s countdown[^"]*Paste or drop a screenshot/);
	const reply = html.match(/var REPLY_HINT = "([^"]*)"/)![1]!;
	assert.ok(reply.length <= 55, reply);
});

/** Runs the client's toast code against a tiny fake DOM, a parent window optional, with mocked timers. */
function toasts(parentToast?: (text: string, kind?: string) => unknown) {
	type El = { tag: string; className: string; id?: string; title?: string; type?: string; textContent?: string; attrs: Record<string, string>; children: El[]; parentNode: El | null; on: Record<string, () => void>; close?: () => void; arm?: () => void; classList: { add: (c: string) => void; contains: (c: string) => boolean }; setAttribute: (k: string, v: string) => void; getAttribute: (k: string) => string | null; appendChild: (c: El) => El; removeChild: (c: El) => void; addEventListener: (e: string, f: () => void) => void };
	const make = (tag: string): El => {
		const e: El = {
			tag, className: "", attrs: {}, children: [], parentNode: null, on: {},
			classList: { add: (c) => { e.className = `${e.className} ${c}`.trim(); }, contains: (c) => e.className.split(" ").includes(c) },
			setAttribute: (k, v) => { e.attrs[k] = v; }, getAttribute: (k) => e.attrs[k] ?? null,
			appendChild: (c) => { e.children.push(c); c.parentNode = e; return c; },
			removeChild: (c) => { e.children.splice(e.children.indexOf(c), 1); c.parentNode = null; },
			addEventListener: (ev, f) => { e.on[ev] = f; },
		};
		return e;
	};
	const body = make("body");
	const document = { body, createElement: make, getElementById: (id: string) => body.children.find((c) => c.id === id) ?? null };
	const win: Record<string, unknown> = {};
	win.parent = parentToast ? { brijToast: parentToast } : win;
	// The page's fetch boundary (api) with it, over a fetch that answers `answer` (status and JSON body).
	const html = page("n");
	const apiSrc = html.slice(html.indexOf("function api(path, body) {"), html.indexOf("// A time as the feed shows it"));
	let answer = { status: 200, body: {} as unknown };
	const fetch = () => Promise.resolve({ ok: answer.status < 400, status: answer.status, json: () => Promise.resolve(answer.body) });
	const api = new Function("document", "window", "fetch", `${TOAST}; var APPROVER = "k"; ${apiSrc}; return { toast: toast, brijToast: brijToast, api: api };`)(document, win, fetch) as { toast: (t: string, k?: string) => El | null; api: (path: string, body?: unknown) => Promise<{ ok: boolean; status: number; body: Record<string, unknown> }> };
	const box = () => body.children.find((c) => c.id === "toasts")!;
	const answers = (status: number, b: unknown) => void (answer = { status, body: b });
	return { toast: api.toast, api: api.api, answers, live: () => (box()?.children ?? []).filter((c) => !c.classList.contains("out")), box, win };
}

test("toasts: bottom-left, stacking upward; info fades after about 5 s or on a click, polite; errors stay until dismissed, assertive", (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const { toast, live, box, win } = toasts();
	assert.equal(typeof win.brijToast, "function", "the page offers its stack to its frame");
	assert.equal(TOAST_MS, 5000);
	const info = toast("Asked KATY to find work for vera-quinn: Your pick (see the chat)")!;
	assert.equal(info.attrs["data-kind"], "info");
	assert.equal(info.attrs.role, "status");
	assert.equal(info.attrs["aria-live"], "polite");
	const err = toast("brij isn't answering", "error")!;
	assert.equal(err.attrs.role, "alert");
	assert.equal(err.attrs["aria-live"], "assertive");
	assert.ok(err.children.some((c) => c.attrs["data-testid"] === "toast-dismiss"), "an error has a dismiss button");
	assert.deepEqual(live(), [info, err], "newest last, at the bottom: the stack grows upward");
	t.mock.timers.tick(TOAST_MS - 1);
	assert.equal(live().length, 2);
	t.mock.timers.tick(1);
	assert.deepEqual(live(), [err], "info fades after 5 s");
	t.mock.timers.tick(300);
	assert.ok(!box().children.includes(info), "and leaves the DOM");
	t.mock.timers.tick(60_000);
	assert.deepEqual(live(), [err], "an error stays");
	err.on.click!();
	assert.deepEqual(live(), [], "until clicked");
	const again = toast("Hired ada-voss")!;
	again.on.click!();
	assert.deepEqual(live(), [], "a click closes info at once");
	const a = toast("Fired milo-hart")!;
	t.mock.timers.tick(4000);
	assert.equal(toast("Fired milo-hart"), a, "the same note again restarts its timer, no copy");
	t.mock.timers.tick(4000);
	assert.deepEqual(live(), [a]);
	a.on.mouseenter!();
	t.mock.timers.tick(60_000);
	assert.deepEqual(live(), [a], "hovering holds it");
	a.on.mouseleave!();
	t.mock.timers.tick(TOAST_MS);
	assert.deepEqual(live(), []);
	for (let i = 0; i < 7; i++) toast(`note ${i}`);
	assert.equal(live().length, 5, "at most five at once, the oldest going first");
	assert.equal(live()[0]!.attrs["data-text"], "note 2");
});

test("toasts: a view in the brij page's frame shows its toasts on the brij page's stack", () => {
	const seen: [string, string | undefined][] = [];
	const { toast, box } = toasts((text, kind) => { seen.push([text, kind]); return null; });
	toast("Hired ada-voss");
	toast("no such name", "error");
	assert.deepEqual(seen, [["Hired ada-voss", undefined], ["no such name", "error"]]);
	assert.equal(box(), undefined, "none of its own");
});

test("toasts: a busy refusal (code busy, status 503) at the page's fetch boundary is one soft note that fades, whatever its words", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	for (const words of [BUSY_NOTE, "Katy is swamped; try again in a bit", "constructor"]) {
		const { toast, api, answers, live } = toasts();
		assert.equal(toast(words, "error")!.attrs["data-kind"], "error", `before any refusal, ${words} is an error like any`);
		live()[0]!.on.click!();
		answers(503, { error: words, code: "busy" });
		const r = await api("/api/message", { text: "hi" });
		assert.deepEqual([r.ok, r.status, r.body.error], [false, 503, words], "the caller gets the refusal as it was");
		const a = toast(r.body.error as string, "error")!;
		assert.equal(a.attrs["data-kind"], "info", `soft (${words}): polite, no dismiss button`);
		assert.ok(!a.children.some((c) => c.attrs["data-testid"] === "toast-dismiss"));
		assert.equal(toast(words, "error"), a, "a second busy refusal is the same one note");
		t.mock.timers.tick(TOAST_MS);
		assert.deepEqual(live(), [], "and it fades");
	}
	// Not the lock: a 409 busy (an agent at work) and any other 503 stay errors.
	const { toast, api, answers } = toasts();
	answers(409, { error: "ada-voss is busy until its subagent stops.", code: "busy" });
	await api("/api/fire", { name: "ada-voss" });
	assert.equal(toast("ada-voss is busy until its subagent stops.", "error")!.attrs["data-kind"], "error");
	answers(503, { error: "katy isn't serving brij", code: "no-katy" });
	await api("/api/message", { text: "hi" });
	assert.equal(toast("katy isn't serving brij", "error")!.attrs["data-kind"], "error");
});

test("a send katy stayed busy for: the soft note shows, and the composer keeps the pilot's unsent draft", async () => {
	const html = page("n");
	const src = html.slice(html.indexOf("function putBack("), html.indexOf("// Undo a pending send")) + html.slice(html.indexOf("function deliver("), html.indexOf('$("composer").addEventListener')) + secretAskOf(html);
	const box = { value: "", focus: () => {}, setSelectionRange: () => {} };
	const drafts: Record<string, string> = {};
	const notes: string[] = [];
	const S = { outbox: [] as unknown[], lastSent: {} as Record<string, string>, inflight: {} as Record<string, Promise<unknown>> };
	const deps: Record<string, unknown> = {
		S, $: () => box, boxKey: (t: string | null) => t || "main", connected: () => true, selectedEffort: () => "hero",
		api: () => Promise.resolve({ ok: false, status: 503, body: { error: "Katy is busy for a moment; nothing was sent, try again shortly.", code: "busy" } }),
		notify: (t: string) => notes.push(t), queue: () => assert.fail("not queued: brij answered"), flush: () => {}, lost: () => assert.fail("not lost"),
		Fold: { folded: () => false, set: () => {} }, renderFeed: () => {}, replyText: box, setAttached: () => {}, imagesOf: () => [], attached: () => [],
		saveDraft: (k: string, v: string) => void (drafts[k] = v), grow: () => {},
	};
	const deliver = new Function(...Object.keys(deps), `${src}; return deliver;`)(...Object.values(deps)) as (text: string, pics: unknown[], thread: string | null) => void;
	// The countdown emptied the box as it sent; the pilot started typing the next one.
	box.value = "and another";
	deliver("ship the fix", [], null);
	await S.inflight.main;
	assert.equal(box.value, "ship the fix\nand another", "the unsent draft is back in the composer, ahead of what came after");
	assert.equal(drafts.main, "ship the fix\nand another", "and kept as the box's draft");
	assert.deepEqual(notes, ["Katy is busy for a moment; nothing was sent, try again shortly."], "one note");
});

/** The composer's send and the outbox, against a katy that refuses `text` until it's removed or confirmed with `good`. */
function secretPage(answers: Array<boolean | "alt">, good = "c1") {
	const html = page("n");
	const src = html.slice(html.indexOf("function putBack("), html.indexOf("// Undo a pending send")) + html.slice(html.indexOf("function queue("), html.indexOf("// The send cooldown: sending locks the box")) + html.slice(html.indexOf("function deliver("), html.indexOf('$("composer").addEventListener'));
	const picked: number[][] = [];
	const box = { value: "", focus: () => {}, setSelectionRange: (a: number, b: number) => void picked.push([a, b]) };
	const sent: Record<string, any>[] = [];
	const asked: Record<string, any>[] = [];
	const saved: string[] = [];
	const S = { cool: {} as Record<string, unknown>, outbox: [] as Record<string, unknown>[], flushing: false, lastSent: {} as Record<string, string>, inflight: {} as Record<string, Promise<unknown>> };
	const hooks: { sending?: () => void; asking?: () => void } = {};
	const details = { matches: [{ kind: "password or key", level: "maybe", start: 14, end: 19 }], confirm: "c1" };
	const deps: Record<string, unknown> = {
		S, $: () => box, boxKey: (t: string | null) => t || "main", connected: () => true, selectedEffort: () => "hero",
		api: (_path: string, body: Record<string, any>) => {
			sent.push({ ...body });
			hooks.sending?.();
			const ok = body.secrets === "remove" || body.confirm === good;
			if (!ok && body.confirm) good = "c1";
			return Promise.resolve(ok ? { ok, status: 200, body: { id: "m1" } } : { ok, status: 422, body: { error: "a secret", code: "secret", details } });
		},
		askPilot: (o: Record<string, any>) => { asked.push(o); hooks.asking?.(); return Promise.resolve(answers.shift()); },
		notify: (t: string) => assert.fail(t), lost: () => assert.fail("not lost"), syncLocks: () => {}, liveRender: () => {},
		Fold: { folded: () => false, set: () => {} }, renderFeed: () => {}, liveFeed: () => {}, saveOutbox: () => void saved.push(JSON.stringify(S.outbox)), setAttached: () => {}, imagesOf: () => [], attached: () => [], saveDraft: () => {}, grow: () => {},
	};
	const f = new Function(...Object.keys(deps), `${src}; return { deliver, flush };`)(...Object.values(deps)) as { deliver: (text: string, pics: unknown[], thread: string | null) => void; flush: () => void };
	return { ...f, S, box, picked, sent, asked, saved, hooks };
}
/** Past every promise in flight. */
const rest = () => new Promise((ok) => setTimeout(ok, 0));
const SAID = "The password: field is empty";

test("a secret in a message: the pilot is asked, shown where, and each button does what it says", async () => {
	const remove = secretPage([true]);
	remove.deliver(SAID, [], null);
	await rest();
	assert.deepEqual(remove.asked[0]!.found, [{ before: "The password: ", hit: "field", after: " is empty" }]);
	assert.deepEqual([remove.asked[0]!.yes, remove.asked[0]!.alt, remove.asked[0]!.no], ["Remove it and send", "It isn't a secret, send it", "Edit"]);
	assert.deepEqual(remove.sent.map((b) => [b.secrets, b.confirm]), [["ask", undefined], ["ask", undefined], ["remove", undefined]], "refused, it waits in the outbox, which asks");
	assert.equal(new Set(remove.sent.map((b) => b.idem)).size, 1, "one message, whatever the answer");
	assert.equal(remove.S.lastSent.main, "m1");

	const keep = secretPage(["alt"]);
	keep.deliver(SAID, [], null);
	await rest();
	assert.deepEqual(keep.sent.map((b) => [b.text, b.secrets, b.confirm]), [[SAID, "ask", undefined], [SAID, "ask", undefined], [SAID, "ask", "c1"]]);

	const edit = secretPage([false]);
	edit.deliver(SAID, [], null);
	await rest();
	assert.equal(edit.sent.length, 2, "nothing is sent after the answer");
	assert.deepEqual(edit.S.outbox, []);
	assert.deepEqual([edit.box.value, edit.picked.at(-1)], [SAID, [14, 19]], "back in the box, the match selected");
});

test("a confirm katy no longer knows (she restarted) asks again, and never sends on its own", async () => {
	const again = secretPage(["alt", "alt"], "other");
	again.deliver(SAID, [], null);
	await rest();
	assert.equal(again.asked.length, 2);
	assert.equal(again.S.lastSent.main, "m1");
});

test("a secret in a message: a reload while the question is open loses nothing, every match is shown, and Undo or a countdown can't lose or repeat it", async () => {
	const open = secretPage([true]);
	let kept = "";
	open.hooks.asking = () => void (kept = open.saved.at(-1) ?? "");
	open.deliver(SAID, [], null);
	await rest();
	assert.equal(JSON.parse(kept)[0].text, SAID, "in the saved outbox while the pilot is asked");
	assert.equal(open.saved.at(-1), "[]", "and out of it once sent");

	// Undone while katy looks at it: no question, nothing sent after.
	const undone = secretPage([true]);
	undone.S.outbox = [{ id: "q1", text: SAID, thread: null, images: [] }];
	undone.hooks.sending = () => void (undone.S.outbox = []);
	undone.flush();
	await rest();
	assert.deepEqual([undone.asked.length, undone.sent.length], [0, 1]);

	// Another message counts down in the box it comes back to: that send stops, and both texts are there.
	const locked = secretPage([false]);
	locked.S.outbox = [{ id: "q1", text: SAID, thread: null, images: [] }];
	locked.S.cool.main = { text: "next" };
	locked.box.value = "next";
	locked.flush();
	await rest();
	assert.deepEqual([locked.box.value, locked.S.cool], [`${SAID}\nnext`, {}]);

	const html = page("n");
	const src = html.slice(html.indexOf("function foundLines("), html.indexOf("function askSecret("));
	const lines = (new Function(`${src}; return foundLines;`)() as (s: string, m: unknown[]) => unknown[])("x".repeat(90), Array.from({ length: 9 }, (_, i) => ({ start: i * 10, end: i * 10 + 5 })));
	assert.equal(lines.length, 9, "what they let through is what they saw");
});

test("a message that waited in the outbox is asked about too: edited, it leaves the outbox for its box; the next one still goes", async () => {
	const out = secretPage([false, true]);
	out.S.outbox = [{ id: "q1", text: SAID, thread: null, images: [] }, { id: "q2", text: SAID, thread: null, images: [] }];
	out.flush();
	await rest();
	assert.deepEqual(out.S.outbox, []);
	assert.equal(out.box.value, SAID);
	assert.deepEqual(out.sent.map((b) => [b.idem, b.secrets]), [["q1", "ask"], ["q2", "ask"], ["q2", "remove"]]);
});

test("the page carries the toast corner and routes every transient note through it; banners stay", () => {
	const html = page("n");
	assert.ok(html.includes('<div id="toasts" data-testid="toasts"></div>'));
	assert.ok(html.includes("#toasts{position:fixed;left:16px;bottom:16px;") && html.includes("flex-direction:column"), "bottom-left, a column");
	assert.doesNotThrow(() => new Function(html.match(/<script[^>]*>([\s\S]*?)<\/script>/)![1]!));
	assert.ok(!html.includes('id="notice"') && !html.includes("noticeTimer"), "no note under the composer");
	assert.ok(html.includes('function notify(text, kind) { toast(text, kind || "error"); }'));
	assert.ok(html.includes('notify(decision === "approve" ? "Approved: the session assigns it"'), "a proposal decision toasts");
	assert.ok(html.includes('notify((decision === "approve" ? "Approved: " : "Denied: ")'), "an approval decision toasts");
	for (const text of ['id="banner"', '"New version"', "disconnected: commands won't be heard"]) assert.ok(html.includes(text), `banner stays: ${text}`);
});

test("/katy, the left frame's default, shows katy's agent pool: busy first with worktree, branch, feat and dive; idle after; one nonce'd script", () => {
	const now = Date.parse("2026-12-09T22:30:00Z");
	const html = katyPage({
		why: null,
		agents: [
			{ name: "milo-hart", busy: true, worktree: "/w/feat-a", branch: "work/<a>", repo: null, pr: null, external: false, since: "2026-12-09T22:00:00Z", activeAt: "2026-12-09T22:25:00Z", feat: { id: "01a25ba0-0000-7000-8000-0000000000f1", name: "chat.brij", href: "/read/kb/01a25ba0-0000-7000-8000-0000000000f1.md" }, dive: { id: "01a25ba0-0000-7000-8000-0000000000d1", name: null, href: null } },
			{ name: "ada-voss", busy: false, worktree: null, branch: null, repo: null, pr: null, external: false, since: null, activeAt: null, feat: null, dive: null },
		],
	}, now, "N0NCE");
	assert.ok(html.includes('data-testid="katy-pool"') && html.includes("<title>Katy - Brij</title>"));
	assert.deepEqual([...html.matchAll(/<script([^>]*)>/g)].map((m) => m[1]), [' nonce="N0NCE"', ' nonce="N0NCE"'], "the layout's script and the page's, each with the response's nonce");
	assert.ok(html.includes('<section data-testid="katy-pool" data-sum="2 agents: 1 busy, 1 idle">'), "Team's summary");
	assert.equal(KATY_RELOAD_MS, 60_000);
	assert.ok(html.includes('<noscript><meta http-equiv="refresh" content="60"></noscript>') && html.includes("function idle() { return !busy && !asking && !dragging() && !(waitIn && (document.activeElement === waitIn || waitIn.value !== waitIn.getAttribute(\"data-was\"))) && !(waitSay && waitSay.textContent) && !(input && (document.activeElement === input || input.value !== input.defaultValue)) && !(say && say.textContent) && !(findSay && findSay.textContent) && !(wurl && (document.activeElement === wurl || wurl.value)) && !(wthread && (document.activeElement === wthread || wthread.selectedIndex > 0)) && !(wsay && wsay.textContent); }") && html.includes("if (idle()) location.reload(); }, 60000);"), "it reloads itself every 60 s, not while the pilot types a name, a wait or a PR watch's URL, a request runs, a Fire question is open or a word shows");
	assert.ok(html.includes("2 agents, 1 busy: katy runs up to 2 at once"));
	assert.ok(html.indexOf('data-agent="milo-hart" data-busy="true"') < html.indexOf('data-agent="ada-voss" data-busy="false"'), "katy's order kept");
	assert.ok(html.includes("<code>/w/feat-a</code>") && html.includes("<code>work/&lt;a&gt;</code>"), "worktree and branch, escaped");
	assert.ok(html.includes(`<a href="/read/kb/01a25ba0-0000-7000-8000-0000000000f1.md" title="Open the feat's doc in the reader">chat.brij</a>`), "the feat by name (no title), linked");
	assert.ok(html.includes('data-copy="01a25ba0-0000-7000-8000-0000000000f1" data-kind="feat"') && html.includes('aria-label="Copy feat quid"'), "its quid behind a copy button");
	assert.ok(html.includes('title="brij finds no dive doc with this quid in this hero">not in this hero</span>') && html.includes('data-copy="01a25ba0-0000-7000-8000-0000000000d1" data-kind="dive"'), "an unresolved dive says so, its quid behind a copy button");
	assert.ok(!html.includes(">01a25ba0-0000-7000-8000-0000000000d1<") && !html.includes(">0000f1<"), "no quid shown as text");
	assert.ok(html.includes("since 30 min ago, active 5 min ago"));
	const why = katyPage({ agents: null, why: "this hero doesn't wear the <katy> cape" });
	assert.ok(why.includes('data-testid="katy-pool-why"') && why.includes("the &lt;katy&gt; cape"), "why it can't, escaped");
	assert.ok(katyPage({ agents: [], why: null }).includes("roster is empty"));
});

test("page: katy's titled thread reads as its title, collapsed and expanded; katy's lone note says it's katy's, not 0 replies", () => {
	const html = page("n");
	assert.ok(html.includes("line.appendChild(gistLine(t, threadName(t)));"), "collapsed: the title");
	assert.ok(html.includes('h.appendChild(el("span", "gist", threadName(t)));'), "expanded: the same name heads it, so an untitled thread's head is never blank (brij#157)");
	assert.ok(!html.includes(".msg>.title"), "no dead title CSS");
	assert.ok(html.includes('if (first.from === "session" && !replies) line.appendChild(el("span", "n from", "from " + katyName()));'));
});

test("page lists Open and Closed threads by their last word, the newest last, as each line's time shows, New ones too", () => {
	const html = page("n");
	assert.ok(html.includes('if (S.view !== "approvals") shown.sort(byActivity);'));
	assert.ok(!html.includes("shown.filter(isNew).concat("), "New threads too, in their place");
	// Opening a new thread must not jump the feed to the bottom when it is marked read: a redraw keeps the view;
	// only new words move it to the bottom, while the pilot follows it (the check on #15: a katy message right after an
	// expand at the bottom must still be followed, and later ones too).
	assert.ok(html.includes("var plan = scrollPlan(grew, follow, toBottom, below(feed), feed.clientHeight, Date.now() - scrolledAt < SCROLL_QUIET_MS);"));
	assert.ok(html.includes('if (plan === "bottom") { setScroll(feed, feed.scrollHeight); follow = true; }'));
	assert.ok(html.includes("if (back) setScroll(feed, feed.scrollTop + back.getBoundingClientRect().top - feed.getBoundingClientRect().top - off);"), "else the card on top of the view stays put");
	assert.ok(html.includes("var anchor = heldAnchor(feed) || feedAnchor(feed);") && html.includes("function holdOn(id) { holdAt('[data-thread=\"' + id + '\"]'); }"), "the thread the pilot clicked, its top in view");
	assert.ok(html.includes('$("feed").addEventListener("scroll", feedScrolled, { passive: true });') && html.includes("if (Math.abs(feed.scrollTop - ourTop) < 1) return;"), "following is the pilot's scroll, not brij's");
	assert.ok(!html.includes("heldAt < 3000;\n\tholdScroll"), "no time window suppressing the follow");
	const plan = scrollFns(html).scrollPlan;
	assert.equal(plan(true, true, false, 120, 500, false), "bottom", "katy's message right after the pilot expanded at the bottom: followed");
	assert.equal(plan(false, true, false, 0, 500, false), "keep", "New's clearing (no new words): nothing moves, even at the bottom");
	assert.equal(plan(true, false, false, 3000, 500, false), "keep", "scrolled up reading: a new message doesn't yank the view");
	assert.equal(plan(false, false, true, 3000, 500, false), "bottom", "a tab switch");
});

/** A feed of threads and cards laid out top to bottom (px), scrolled by scrollTop, with the page's real scroll code on it. */
type Card = { id: string; h: number; word?: boolean };
type Thread = { id: string; cards: Card[] };
type Box = { key: string; attrs: Record<string, string>; id: string; y: number; h: number; parent: Box | null; getAttribute(k: string): string | null; contains(o: Box): boolean; getBoundingClientRect(): { top: number; bottom: number } };
function scrollFns(html: string) {
	const cut = (from: string, to: string) => { const a = html.indexOf(from); assert.ok(a >= 0, from); return html.slice(a, html.indexOf(to, a)); };
	const src = cut("var follow = true;", "// After a redraw, the focus goes back") + cut("// The innermost thread, message card or reply", "// An open thread's gist heads it") + cut("function placeFeed(", "\nfunction queuedCard(");
	const VIEW_TOP = 100;
	let boxes: Box[] = [];
	const feed = {
		clientHeight: 500,
		top: 0,
		get scrollHeight() { return Math.max(this.clientHeight, boxes.reduce((n, b) => Math.max(n, b.y + b.h), 0) + 12); },
		get scrollTop() { return this.top; },
		set scrollTop(v: number) { this.top = Math.max(0, Math.min(v, this.scrollHeight - this.clientHeight)); },
		getBoundingClientRect: () => ({ top: VIEW_TOP, bottom: VIEW_TOP + 500 }),
		querySelectorAll: () => boxes,
		querySelector: (k: string) => boxes.find((b) => b.key === k) ?? null,
	};
	// More below: its words (what it says) and its label, as the page sets them.
	const chip = { hidden: true, title: "", label: "", words: "", getAttribute(k: string) { return k === "aria-label" ? this.label : null; }, setAttribute(k: string, v: string) { if (k === "aria-label") this.label = v; }, set textContent(v: string) { this.words = v; }, appendChild(n: { t: string }) { this.words += n.t; } };
	const doc = { activeElement: null as unknown, createTextNode: (t: string) => ({ t }) };
	const el = (_tag: string, _cls: string, t: string) => ({ t, setAttribute() {} });
	const text = { focused: null as unknown, focus(o: unknown) { this.focused = o; doc.activeElement = this; } };
	const $ = (id: string) => (id === "feed" ? feed : id === "newbelow" ? chip : id === "text" ? text : null);
	const S = { messages: [] as { replies?: unknown[] }[], outbox: [] as unknown[] };
	const fns = new Function("$", "S", "document", "searching", "el", `${src}; return { toThreadEnd, threadBelow, scrollPlan, feedScrolled, feedAnchor, heldAnchor, placeFeed, holdOn, holdAt, toNewest, below, wordCount, state: function () { return { follow: follow, heldKey: heldKey, words: words }; }, setWords: function (n) { words = n; theirs = wordCount(true); }, setScrolledAt: function (t) { scrolledAt = t; } };`)($, S, doc, () => false, el) as {
		toThreadEnd: (id: string) => boolean; threadBelow: (f: unknown) => string | null;
		scrollPlan: (g: boolean, f: boolean, b: boolean, below: number, view: number, scrolling: boolean) => string;
		feedScrolled: () => void; feedAnchor: (f: unknown) => { key: string; off: number } | null; heldAnchor: (f: unknown) => { key: string; off: number } | null; placeFeed: (f: unknown, plan: string, a: unknown, grew: boolean) => void;
		holdOn: (id: string) => void; holdAt: (key: string) => void; toNewest: () => void; below: (f: unknown) => number;
		state: () => { follow: boolean; heldKey: string; words: number }; setWords: (n: number) => void; wordCount: (katyOnly?: boolean) => number; setScrolledAt: (t: number) => void;
	};
	/** Lays the threads out: each thread a 30 px head, its cards, 10 px gaps. */
	const layout = (threads: Thread[]) => {
		const out: Box[] = [];
		const box = (key: string, attrs: Record<string, string>, id: string, y: number, h: number, parent: Box | null): Box => ({
			key, attrs, id, y, h, parent,
			getAttribute(k) { return this.attrs[k] ?? null; },
			contains(o) { for (let p: Box | null = o; p; p = p.parent) if (p === this) return true; return false; },
			getBoundingClientRect() { return { top: VIEW_TOP + this.y - feed.top, bottom: VIEW_TOP + this.y + this.h - feed.top }; },
		});
		let y = 12;
		for (const t of threads) {
			const h = 30 + t.cards.reduce((n, c) => n + c.h + 10, 0);
			const tb = box(`[data-thread="${t.id}"]`, { "data-thread": t.id }, "", y, h, null);
			out.push(tb);
			let cy = y + 30;
			for (const c of t.cards) {
				out.push(c.word ? box(`[data-word="${c.id}"]`, { "data-word": c.id }, `m-${c.id}`, cy, c.h, tb) : box(`[id="m-${c.id}"]`, {}, `m-${c.id}`, cy, c.h, tb));
				cy += c.h + 10;
			}
			y += h + 10;
		}
		boxes = out;
	};
	/** renderFeed's scroll steps, in its order: the words (S, already in), the plan and the anchor before the feed is rebuilt, then placeFeed. */
	const redraw = (threads: Thread[], toBottom = false) => {
		S.messages = threads.flatMap((t) => t.cards.map(() => ({})));
		const n = fns.wordCount();
		const grew = n > fns.state().words;
		fns.setWords(n);
		const plan = fns.scrollPlan(grew, fns.state().follow, toBottom, fns.below(feed), feed.clientHeight, Date.now() - scrolledAt() < 1000);
		const anchor = fns.heldAnchor(feed) ?? fns.feedAnchor(feed);
		layout(threads);
		fns.placeFeed(feed, plan, anchor, grew);
	};
	let at = 0;
	const scrolledAt = () => at;
	/** The pilot's wheel: the feed scrolls, then its scroll event. `quiet`: they stopped a while ago. */
	const wheel = (top: number, quiet = false) => { feed.scrollTop = top; fns.feedScrolled(); at = quiet ? 0 : Date.now(); fns.setScrolledAt(at); };
	/** What the pilot sees at the top of the view: the card there and its offset. */
	const seen = () => { const a = fns.feedAnchor(feed)!; return `${a.key} ${Math.round(a.off)}`; };
	return { ...fns, feed, chip, doc, text, layout, redraw, wheel, seen };
}
const longThread = (n: number, grow: Record<number, number> = {}): Thread => ({ id: "long", cards: Array.from({ length: n }, (_, i) => ({ id: `c${i}`, h: 150 + (grow[i] ?? 0), word: i % 2 === 0 })) });

test("page: a long thread scrolled to the middle holds through a poll update and a new message, with New below (#68)", () => {
	const html = page("n");
	assert.ok(html.includes("\tplaceFeed(feed, plan, anchor, grew);\n\tarmClosed();\n}"), "renderFeed places the feed with the plan and anchor taken before its rebuild");
	const f = scrollFns(html);
	const other = { id: "other", cards: [{ id: "o1", h: 80 }] };
	f.redraw([other, longThread(40)]);
	assert.equal(f.below(f.feed), 0, "the feed opens at the bottom");
	f.wheel(3000, true);
	const before = f.seen();
	assert.match(before, /^\[(id|data-word)=/, "the anchor is the card at the top of the view, not its thread");
	// A poll update: the same words, a card above the view inside the long thread now 40 px taller.
	f.redraw([other, longThread(40, { 5: 40 })]);
	assert.equal(f.seen(), before, "a poll update: the card the pilot reads stays put");
	assert.equal(f.feed.scrollTop, 3040, "the view moved with the content above it, not back up");
	assert.deepEqual([f.chip.hidden, f.chip.words, f.chip.label], [false, "More below \u2193", "More below: go to the end of this thread"], "no new words, but more of the long thread below: More below, to its end (brij#160)");
	f.redraw([other, longThread(41, { 5: 40 })]);
	assert.equal(f.seen(), before, "a new message: the position holds");
	assert.deepEqual([f.chip.hidden, f.chip.words, f.chip.label], [false, "1 new below \u2193", "1 new message below: go to the newest"], "a new message: it says how many");
	f.toNewest();
	assert.deepEqual([f.below(f.feed), f.chip.hidden, f.state().follow], [0, true, true], "its click goes to the newest");
	f.redraw([other, longThread(42, { 5: 40 })]);
	assert.deepEqual([f.below(f.feed), f.chip.hidden], [0, true], "at the bottom: a new message is followed");
	f.wheel(2000, true);
	f.redraw([other, longThread(43, { 5: 40 })]);
	assert.equal(f.chip.hidden, false);
	f.wheel(f.feed.scrollHeight);
	assert.equal(f.chip.hidden, true, "scrolled down to the newest: the chip goes");
});

test("page: the thread just opened pins the view only until the pilot scrolls, and a stale follow never yanks a reader down (#68)", () => {
	const f = scrollFns(page("n"));
	f.redraw([longThread(40)]);
	f.holdOn("long");
	f.wheel(1500);
	assert.equal(f.state().heldKey, "", "the pilot's scroll ends the opened thread's hold");
	const before = f.seen();
	f.redraw([longThread(40)]);
	assert.deepEqual([f.seen(), f.feed.scrollTop], [before, 1500], "a redraw right after: no jump back to the thread's top");
	// At the bottom, the pilot expands a long thread: its top in view, follow still true from their last scroll.
	const g = scrollFns(page("n"));
	g.redraw([longThread(40)]);
	g.feed.scrollTop = 0; // brij's own placing (the expand's hold), not the pilot's scroll
	assert.equal(g.state().follow, true);
	g.redraw([longThread(41)]);
	assert.deepEqual([g.feed.scrollTop, g.chip.hidden], [0, false], "katy's message while they read its top: kept, New below");
	// The #15 case: an expand at the bottom with less than a view below it still follows.
	const h = scrollFns(page("n"));
	h.redraw([longThread(40)]);
	h.feed.scrollTop = h.feed.scrollTop - 200;
	h.redraw([longThread(41)]);
	assert.equal(h.below(h.feed), 0, "followed");
	// Mid-scroll near the bottom: nothing moves under the wheel.
	const k = scrollFns(page("n"));
	k.redraw([longThread(40)]);
	k.wheel(k.feed.scrollTop - 40);
	const top = k.feed.scrollTop;
	k.redraw([longThread(41)]);
	assert.deepEqual([k.feed.scrollTop, k.chip.hidden], [top, false], "the pilot mid-scroll: held, New below");
});

test("page: ticking Include parked, or unticking it, keeps the thread at the view's top where it was", () => {
	const html = page("n");
	assert.ok(html.includes('cb.setAttribute("data-focus", "include-parked");'), "the box keeps the keyboard focus through the redraw");
	assert.ok(html.includes("cb.onchange = function () { S.includeParked = cb.checked; S.parkedByLink = false; saveIncludeParked(); renderFeed(); };"), "no hold of its own: the feed's anchor keeps the view");
	const f = scrollFns(html);
	const t = (id: string): Thread => ({ id, cards: [{ id: `${id}c`, h: 120 }] });
	const open = Array.from({ length: 8 }, (_, i) => t(`t${i}`));
	f.redraw(open);
	f.wheel(400, true);
	const before = f.seen();
	// On: the parked threads go in by time, some above the thread at the view's top, some below it.
	f.redraw([open[0]!, t("p0"), open[1]!, open[2]!, t("p1"), ...open.slice(3, 6), t("p2"), ...open.slice(6)]);
	assert.equal(f.seen(), before, "the thread the pilot was reading stays put");
	f.redraw(open);
	assert.equal(f.seen(), before, "and off again");
});

test("page: New below is a button over the composer; a session's close scrolls to its thread only for a pilot at the bottom (#68)", () => {
	const html = page("n");
	assert.ok(html.includes('<button type="button" id="newbelow" class="newbelow" data-testid="new-below"'));
	assert.ok(html.includes('>More below <span aria-hidden="true">&#8595;</span></button>') && html.includes('aria-label="More below: go to the newest"'), "its accessible name is the words, not the arrow");
	assert.ok(html.includes('$("newbelow").onclick = toNewest;'));
	assert.ok(html.includes(".newbelow[hidden],#composer .box:has(.cmds:not([hidden])) .newbelow{display:none}"), "hidden, and under an open commands list it gives way");
	assert.ok(html.includes("@media (pointer:coarse){.newbelow{min-height:44px;min-width:44px}}"), "a 44 px touch target");
	assert.ok(html.includes("if (!atBottomLast || Date.now() - scrolledAt < SCROLL_QUIET_MS) return;\n\t\tif (bar) bar.scrollIntoView("), "a reader isn't pulled to a closing thread");
	assert.ok(!html.includes("replyForm") && !html.includes("replyText"), "no reply box in the feed for a redraw to scroll to (brij#160)");
});

// brij#160: "when i open a long thread that scrolls off screen, i need a 'scroll to bottom' button".
test("page: More below shows whenever more is under the view, goes to the end of the thread running off it, then to the newest", () => {
	const f = scrollFns(page("n"));
	const after = { id: "after", cards: [{ id: "a1", h: 200 }] };
	f.redraw([longThread(20), after]);
	assert.equal(f.chip.hidden, true, "at the bottom: no button");
	// The pilot goes up into the long thread: more below, no new words.
	f.wheel(600, true);
	assert.deepEqual([f.chip.hidden, f.threadBelow(f.feed), f.chip.label], [false, "long", "More below: go to the end of this thread"]);
	f.doc.activeElement = f.chip;
	f.toNewest();
	const end = f.feed.getBoundingClientRect().bottom - 12;
	const long = f.feed.querySelector('[data-thread="long"]')!;
	assert.equal(long.getBoundingClientRect().bottom, end, "the long thread's end sits just above the composer");
	assert.deepEqual([f.chip.hidden, f.chip.label, f.doc.activeElement === f.chip], [false, "More below: go to the end of this thread", true], "the next thread runs off the view now: the button stays, with the focus");
	f.toNewest();
	assert.deepEqual([f.below(f.feed), f.chip.hidden, f.doc.activeElement === f.text], [0, true, true], "then the newest; gone, it hands the focus to the composer");
	// A little below (under MORE_PX) and nothing new: no button.
	f.wheel(f.feed.scrollTop - 40, true);
	assert.equal(f.chip.hidden, true);
	assert.ok(page("n").includes("(katyOnly && m.from === \"pilot\" ? 0 : 1)"), "only katy's words count as new: the pilot's own reply never does");
	// toThreadEnd, as Reply uses it: a thread not in the feed moves nothing.
	assert.equal(f.toThreadEnd("gone"), false);
});

test("page: New below's click hands the keyboard focus to the composer, not the page's body (#68)", () => {
	const f = scrollFns(page("n"));
	f.redraw([longThread(40)]);
	f.wheel(1500, true);
	f.redraw([longThread(41)]);
	assert.equal(f.chip.hidden, false);
	f.toNewest();
	assert.equal(f.text.focused, null, "a mouse click (focus elsewhere): the focus is left alone");
	f.wheel(1500, true);
	f.redraw([longThread(42)]);
	f.doc.activeElement = f.chip;
	f.toNewest();
	assert.deepEqual([f.chip.hidden, f.doc.activeElement === f.text, f.text.focused], [true, true, { preventScroll: true }], "the chip had the focus: the composer takes it, without a scroll");
	assert.equal(f.below(f.feed), 0);
});

test("page: a card folded away under the view (Collapse all, a close countdown) leaves its thread's line at the view's top (#68)", () => {
	const tail = (n: number): Thread[] => Array.from({ length: n }, (_, i) => ({ id: `t${i}`, cards: [{ id: `t${i}c`, h: 120 }] }));
	const other = { id: "other", cards: [{ id: "o1", h: 80 }] };
	const f = scrollFns(page("n"));
	f.redraw([other, longThread(40), ...tail(40)]);
	f.wheel(3000, true);
	assert.match(f.seen(), /^\[(id|data-word)=/, "a card of the long thread tops the view");
	f.redraw([other, { id: "long", cards: [] }, ...tail(40)]);
	assert.equal(f.seen(), '[data-thread="long"] 0', "folded: its line at the view's top, its old offset (far above) clamped to 0");
	// The thread gone too: nothing to hold, the view stays where it was.
	const g = scrollFns(page("n"));
	g.redraw([other, longThread(40), ...tail(40)]);
	g.wheel(3000, true);
	g.redraw([other, ...tail(40)]);
	assert.equal(g.feed.scrollTop, 3000);
});

// A second click on a thread's gist (what the collapsed view shows) collapses it again.
test("page: an open thread is headed by its gist, a button: a click (or Enter, Space) collapses it, aria-expanded says which", () => {
	const html = page("n");
	assert.ok(html.includes('line.setAttribute("aria-expanded", "false");'), "the collapsed line");
	assert.ok(html.includes('h.setAttribute("aria-expanded", "true");') && html.includes('h.setAttribute("data-testid", "thread-head");'), "the open thread's head");
	assert.ok(html.includes('var h = el("button", "line head");') && html.includes('h.type = "button";'), "a real button: Enter and Space work");
	assert.ok(html.includes("h.onclick = function (ev) { ev.stopPropagation(); var f = document.activeElement === h; stowThread(t.id); Fold.set(t.id, true); seen(t.id); holdOn(t.id); renderFeed(); refocus(t.id, f); };"), "collapses in place, clears New, keeps the keyboard focus on the toggle");
	assert.ok(html.includes('if (S.view !== "approvals") {') && html.includes("hr.appendChild(S.editTitle === t.id ? renameForm(t) : threadHead(t));"), "every open thread but approval records");
	assert.ok(html.includes("var lastAt = activeAt(t);"), "the line's time is the same last word");
	assert.ok(html.includes("(m.replies || []).forEach(function (r) { if (r.at > at) at = r.at; });"), "replies count");
});

test("page's approval card links the asker's feat, and a land's dive by its doc's name (short id on hover when unresolved)", () => {
	const html = page("n");
	assert.ok(html.includes('if (a.feat && a.feat.url) {'));
	assert.ok(html.includes('el("a", "", "feat " + (a.feat.name || a.feat.id))'));
	assert.ok(html.includes('data-testid", "approval-feat"'));
	assert.ok(html.includes('var what = whatLine(a);'));
	assert.ok(html.includes('var sp = el("span", "", d.short || d.ref);') && html.includes("sp.title = d.id || d.ref;"));
	assert.ok(html.includes('data-testid", "approval-dive"'));
});

// katy-rpc 1.26.48: katy's recommendation on a card, under the call; advice only.
test("page's approval card shows katy's recommendation under the call: a chip (glyph, word and colour), the reason and the rule; live, in place; none as before", () => {
	const html = page("n");
	const css = html.match(/<style>([\s\S]*?)<\/style>/)![1]!;
	for (const rule of [".approval .recchip.approve{color:var(--ok)", ".approval .recchip.deny{color:var(--bad)", ".approval .recchip.ask{color:var(--warn)", ".approval .rec[hidden]{display:none}"]) assert.ok(css.includes(rule), rule);
	// Never styled as the Approve or Deny button: outlined and dashed, no fill.
	const chipCss = /\.approval \.recchip\{([^}]*)\}/.exec(css)![1]!;
	assert.ok(chipCss.includes("border:1px dashed") && chipCss.includes("background:none"), chipCss);
	assert.ok(css.includes("button.approve{background:var(--ok)"), "the Approve button is filled");
	// Under the call line: right after the row, before the hint, on a stale card too.
	assert.ok(html.indexOf("card.appendChild(row);\n\tcard.appendChild(rec);\n\tif (a.hint) {") > 0, "under the call, above the hint");
	assert.ok(html.includes("card.appendChild(row);\n\t\tcard.appendChild(rec);\n\t\treturn { card: card, left: left, rec: rec, a: a, stale: true };"));
	const dom = fakeDom();
	const src = html.slice(html.indexOf("var RECS = "), html.indexOf("function renderApprovals()"));
	const RS = { approvalReview: false };
	const fillRec = new Function("el", "S", `${src}; return { fillRec, recOf };`)(dom.el, RS).fillRec as (rec: FakeEl, a: Record<string, unknown>) => void;
	const show = (a: Record<string, unknown>) => {
		const rec = dom.el("div", "rec");
		fillRec(rec, a);
		const kid = (id: string) => rec.childNodes.find((c) => c.attrs["data-testid"] === id);
		const chip = kid("approval-rec-chip");
		return { hidden: rec.hidden, chip: chip ? [chip.className, chip.textContent] : null, title: chip?.title, reason: kid("approval-rec-reason")?.textContent ?? null, rule: kid("approval-rec-rule")?.textContent ?? null };
	};
	assert.deepEqual(show({ recommendation: "approve", reason: "Reads the log, as you asked.", recommendedBy: "katy" }), { hidden: false, chip: ["recchip approve", "Katy: ✓ approve"], title: "Katy recommends: Approve (advice only: your Approve or Deny decides)", reason: "Reads the log, as you asked.", rule: null });
	assert.deepEqual(show({ recommendation: "deny", reason: "Pushes to main; you asked for a PR.", rule: "Bash(git push:*)", recommendedBy: "katy" }).chip, ["recchip deny", "Katy: ✕ deny"]);
	assert.equal(show({ recommendation: "deny", reason: "x", rule: "Bash(git push:*)" }).rule, "rule: Bash(git push:*)");
	assert.deepEqual(show({ recommendation: "ask", reason: "Not what you asked for.", recommendedBy: "katy" }).chip, ["recchip ask", "Katy: ? ask"]);
	// Who recommended: only katy's own reads as Katy's; anything else, a missing recommendedBy included, katy can't vouch
	// for: "Unverified", in a neutral grey.
	assert.deepEqual(show({ recommendation: "approve", reason: "x", recommendedBy: "katy" }).chip, ["recchip approve", "Katy: ✓ approve"]);
	for (const recommendedBy of ["unverified", "someone-else", undefined, null]) {
		const shown = show({ recommendation: "approve", reason: "Looks fine.", ...(recommendedBy === undefined ? {} : { recommendedBy }) });
		assert.deepEqual(shown.chip, ["recchip approve unverified", "Unverified: ✓ approve"], String(recommendedBy));
		assert.match(String(shown.title), /^A recommendation Katy can't vouch for/);
		assert.equal(shown.reason, "Looks fine.");
	}
	assert.deepEqual(show({ recommendation: "deny", reason: "x", recommendedBy: "unverified" }).chip, ["recchip deny unverified", "Unverified: ✕ deny"]);
	assert.ok(css.includes(".approval .recchip.unverified{color:var(--mute);border-color:var(--mute)"), "neutral");
	assert.ok(css.indexOf(".approval .recchip.unverified{") > css.indexOf(".approval .recchip.ask{"), "after the coloured chips, so it wins");
	// None, an older katy's card, or a value off the contract (an inherited key included): hidden and empty, the card as before.
	for (const a of [{}, { recommendation: null, reason: null, rule: null }, { recommendation: "allow", reason: "x" }, { recommendation: "toString", reason: "x" }, { recommendation: "__proto__", reason: "x" }, { recommendation: "constructor", reason: "x" }, { recommendation: ["approve"], reason: "x" }]) assert.deepEqual(show(a), { hidden: true, chip: null, title: undefined, reason: null, rule: null }, JSON.stringify(a));

	// Live: the approvals event again with katy's recommendation fills the card on screen in place; it is never rebuilt.
	const render = html.slice(html.indexOf("function renderApprovals()"), html.indexOf("// The close countdown"));
	const S = { approvals: [] as Record<string, unknown>[], approvalReview: false, deciding: {} as Record<string, boolean> };
	const box = dom.el("div");
	let built = 0;
	const card = (a: Record<string, unknown>) => {
		built++;
		const rec = dom.el("div", "rec");
		fillRec(rec, a);
		return { card: Object.assign(dom.el("div", "approval"), { remove: () => {} }), left: dom.el("span", "left"), rec, a };
	};
	const doc = { title: "" };
	const notes: string[] = [];
	const recOf = (x: Record<string, unknown>) => typeof x.recommendation === "string" && ["approve", "deny", "ask"].includes(x.recommendation);
	const run = new Function("S", "$", "approvalCard", "fillRec", "stale", "sheet", "leftText", "document", "reviewedOf", "notify", "cardBadge", "notifyState", `var cards = {}; ${render}; return function () { renderApprovals(); return cards; };`)(S, () => box, card, fillRec, () => false, () => {}, () => "5 min left", doc, (x: Record<string, unknown>) => x.reviewed === true || recOf(x), (t: string) => notes.push(t), () => {}, () => "default") as () => Record<string, { rec: FakeEl }>;
	const a = { id: "c1", summary: "run `git push origin main`", expiresAt: new Date(Date.now() + 60_000).toISOString() };
	S.approvals = [a];
	const first = run().c1!.rec;
	assert.equal(first.hidden, true, "no recommendation yet");
	S.approvals = [{ ...a, recommendation: "deny", reason: "Pushes to main; you asked for a PR.", rule: "Bash(git push:*)", recommendedBy: "katy" }];
	const second = run().c1!.rec;
	assert.equal(second, first, "the same card");
	assert.equal(built, 1, "not rebuilt");
	assert.deepEqual([second.hidden, second.textContent], [false, "Katy: ✕ denyPushes to main; you asked for a PR.rule: Bash(git push:*)"]);

	// Approval review on (katy-rpc 1.28.12): a card with no recommendation yet shows "Katy reviewing…", replaced in place
	// once katy recommends; off (or an older katy), nothing, as before.
	RS.approvalReview = true;
	const waiting = dom.el("div", "rec");
	fillRec(waiting, {});
	assert.deepEqual([waiting.hidden, waiting.childNodes[0]?.className, waiting.textContent], [false, "recchip reviewing", "Katy reviewing…"]);
	fillRec(waiting, { recommendation: "ask", reason: "Not asked for.", recommendedBy: "katy" });
	assert.equal(waiting.textContent, "Katy: ? askNot asked for.");
	RS.approvalReview = false;
	assert.equal(show({}).hidden, true);
	assert.ok(css.includes(".approval .recchip.reviewing{color:var(--mute)"));
	// A card gone at its expiry with no recommendation, review on: a toast says so; reviewed (katy's `reviewed`, else a recommendation), a decision in flight here, still
	// in time, or review off: nothing.
	S.approvalReview = true;
	const gone = (over: Record<string, unknown>, decided = false) => {
		const b = { id: `g${notes.length}${built}`, summary: "run `npm publish`", expiresAt: new Date(Date.now() - 1_000).toISOString(), ...over };
		S.approvals = [b];
		run();
		if (decided) S.deciding[b.id] = true;
		S.approvals = [];
		run();
	};
	gone({});
	assert.deepEqual(notes, ["Expired before Katy reviewed it: run `npm publish`"]);
	gone({ recommendation: "deny", reason: "x", recommendedBy: "katy" });
	gone({}, true);
	gone({ reviewed: true });
	gone({ expiresAt: new Date(Date.now() + 1_000).toISOString() });
	S.approvalReview = false;
	gone({});
	assert.equal(notes.length, 1);
});

// Threads by effort: the effort picker filters the chat's threads by the effort katy tagged each with.
/** A tiny fake DOM for the effort picker's code: elements with children, attributes, text and handlers. */
type FakeEl = {
	tagName: string; className: string; hidden: boolean; disabled: boolean; title: string; type: string; value: string; selected: boolean; id: string; checked?: boolean; tabIndex?: number;
	attrs: Record<string, string>; childNodes: FakeEl[]; parentNode: FakeEl | null; own: string;
	onclick?: (ev?: unknown) => void; onchange?: () => void; oninput?: () => void; onkeydown?: (ev: { key: string; repeat?: boolean; stopPropagation: () => void; preventDefault?: () => void }) => void;
	listeners: Record<string, (ev: unknown) => void>; addEventListener(type: string, f: (ev: unknown) => void): void;
	textContent: string; setAttribute(k: string, v: string): void; getAttribute(k: string): string | null;
	appendChild(c: FakeEl): FakeEl; insertBefore(c: FakeEl, ref: FakeEl): FakeEl; removeChild(c: FakeEl): FakeEl; focus(): void;
};
function fakeDom() {
	const make = (tag: string): FakeEl => {
		const e = {
			tagName: tag.toUpperCase(), className: "", hidden: false, disabled: false, title: "", type: "", value: "", selected: false, id: "",
			attrs: {} as Record<string, string>, childNodes: [] as FakeEl[], parentNode: null as FakeEl | null, own: "",
			get textContent(): string { return e.own + e.childNodes.map((c) => c.textContent).join(""); },
			set textContent(v: string) { for (const c of e.childNodes) c.parentNode = null; e.childNodes = []; e.own = v; },
			setAttribute(k: string, v: string) { e.attrs[k] = v; },
			getAttribute(k: string) { return e.attrs[k] ?? null; },
			appendChild(c: FakeEl) { if (c.parentNode) c.parentNode.removeChild(c); e.childNodes.push(c); c.parentNode = e as FakeEl; return c; },
			insertBefore(c: FakeEl, ref: FakeEl) { if (c.parentNode) c.parentNode.removeChild(c); e.childNodes.splice(e.childNodes.indexOf(ref), 0, c); c.parentNode = e as FakeEl; return c; },
			removeChild(c: FakeEl) { e.childNodes.splice(e.childNodes.indexOf(c), 1); c.parentNode = null; return c; },
			focus() { dom.focused = e as FakeEl; },
			listeners: {} as Record<string, (ev: unknown) => void>,
			addEventListener(type: string, f: (ev: unknown) => void) { e.listeners[type] = f; },
		};
		return e as FakeEl;
	};
	const dom = { focused: null as FakeEl | null };
	const ids: Record<string, FakeEl> = { efforts: make("div"), newin: make("div"), focuswrap: make("span"), focus: make("button"), focushelp: make("span"), focusname: make("span"), focuspop: make("div") };
	const all = (n: FakeEl): FakeEl[] => [n, ...n.childNodes.flatMap(all)];
	// The panel's efforts box, then the header's focus popover (Focus moved there).
	const find = (id: string) => [...all(ids.efforts!), ...all(ids.focuspop!)].find((n) => n.attrs["data-testid"] === id);
	const el = (tag: string, cls?: string, text?: string) => { const e = make(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
	// querySelector('[data-testid="x"]') finds by test id, so the page's focus moves can be checked.
	const querySelector = (sel: string) => { const m = /^\[data-testid="([^"]+)"\]$/.exec(sel); return (m && find(m[1]!)) || null; };
	return { box: ids.efforts!, find, el, $: (id: string) => ids[id] ?? null, focused: () => dom.focused, document: { querySelector, createElementNS: (_ns: string, tag: string) => make(tag) } };
}
// brij#44: a Decide's chip should go once it is answered.
test("page drops an answered Decide's chip for a quiet Answered mark with the choice, and an answered Decide marks no folded line", () => {
	const html = page("n");
	const src = html.slice(html.indexOf("function kindChip(k, n, answered)"), html.indexOf("function messageCard(m)"));
	const dom = fakeDom();
	const kindChip = new Function("el", `${src}; return kindChip;`)(dom.el) as (k: string, n?: number, a?: unknown) => FakeEl;
	const open = kindChip("decide");
	assert.deepEqual([open.className, open.textContent, open.attrs["data-testid"]], ["kind decide", "Decide", "kind-decide"]);
	assert.equal(kindChip("decide", 3).textContent, "3 decisions", "the folded line's count, as before");
	const picked = kindChip("decide", 0, { choice: "Merge" });
	assert.deepEqual([picked.className, picked.textContent, picked.attrs["data-testid"]], ["kind answered", "Answered: Merge", "kind-answered"]);
	assert.equal(kindChip("decide", 0, { choice: null }).textContent, "Answered", "katy took the pilot's word: no option to name");
	assert.equal(kindChip("look", 0, { choice: "x" }).textContent, "Look", "only a Decide is answered");
	assert.ok(html.includes("if (m.kind) mw.appendChild(kindChip(m.kind, 0, m.answered));") && html.includes("if (rp.kind) who.appendChild(kindChip(rp.kind, 0, rp.answered));"), "katy's cards and replies");
	assert.ok(html.includes('function asks(x) { if (x.kind && !(x.kind === "decide" && x.answered)) kinds.push(x.kind); }'), "the folded line skips an answered Decide");
	assert.ok(html.includes(".kind.answered{background:none;color:var(--mute)"), "quiet: no fill");
});

// brij#44: the text box should grow as lines are added, up to a limit.
test("page's boxes grow with their text up to 10 lines or 40% of the window, whichever is smaller, then scroll; emptied, they shrink back", () => {
	const html = page("n");
	const src = html.slice(html.indexOf("var GROW_LINES = 10;"), html.indexOf("function boxKey(thread)"));
	const win = { innerHeight: 1000 };
	const style = { lineHeight: "20px", fontSize: "14px", paddingTop: "8px", paddingBottom: "8px", borderTopWidth: "1px", borderBottomWidth: "1px" };
	const grow = new Function("getComputedStyle", "window", `${src}; return grow;`)(() => style, win) as (b: unknown) => void;
	// A fake textarea: its scrollHeight is its lines' height plus padding.
	const box = (lines: number) => ({ style: { height: "", overflowY: "" }, get scrollHeight() { return lines * 20 + 16; } });
	const short = box(2);
	grow(short);
	assert.deepEqual([short.style.height, short.style.overflowY], ["58px", "hidden"], "two lines: their height, no scrollbar");
	const long = box(30);
	grow(long);
	assert.deepEqual([long.style.height, long.style.overflowY], ["218px", "auto"], "capped at 10 lines (200 + 18), scrolling inside");
	win.innerHeight = 400;
	grow(long);
	assert.deepEqual([long.style.height, long.style.overflowY], ["160px", "auto"], "a short window caps it at 40% instead");
	const sent = box(0);
	grow(sent);
	assert.equal(sent.style.overflowY, "hidden", "emptied after a send: back to its smallest");
	assert.ok(html.includes("textarea{flex:1;min-height:44px;max-height:40vh;"), "the CSS cap matches");
	assert.ok(html.includes(".box>textarea{flex:none}"), "in the column, its height sizes it: flex:1 had pinned it at two lines");
	// Every fill grows the box: typing and paste (input), a sent box emptied, a draft, a command picked, a resize.
	for (const text of ['$("text").addEventListener("input", function () { S.lastReply = null; saveDraft(boxKey(S.replyTo), $("text").value); grow($("text"));', 'if (box) { box.value = ""; grow(box); }', '$("text").value = "/katy:" + name;\n\tgrow($("text"));', 'window.addEventListener("resize", function () { grow($("text")); syncBelow(); });', 'box.value = S.cool[key] ? S.cool[key].text : loadDraft(key);']) assert.ok(html.includes(text), text);
});
/** The page's effort picker, Check out… and switch notes, run against the fake DOM. */
function picker(S: Record<string, unknown>, o: { ready?: boolean } = {}) {
	// The focus popover open, as the pilot's click on the header's Focus opens it: the Focus row and Check out… are in it.
	if (S.focusOpen === undefined) S.focusOpen = true;
	const html = page("n");
	const src = html.slice(html.indexOf("function effortsInfo()"), html.indexOf("// A transient note is a toast"));
	const dom = fakeDom();
	const said: string[] = [];
	const asked: unknown[] = [];
	const deps: Record<string, unknown> = {
		S, $: dom.$, el: dom.el, document: dom.document, threadList: () => [], isApproval: () => false, conversationReady: () => o.ready ?? true, stale: () => false,
		toast: (t: string) => said.push(`toast:${t}`), notify: (t: string) => said.push(`notify:${t}`),
		api: (path: string, body: unknown) => { asked.push([path, body]); return new Promise(() => {}); }, APPROVER: "key", renderFeed: () => {}, Fold: undefined, setTimeout,
	};
	const fns = new Function(...Object.keys(deps), `${src}; return { inEffort, renderEfforts, noteSwitch, checkoutTargets, switchFailedText, filterEffort, selectedEffort, askEffort, switchOf, followEffort };`)(...Object.values(deps)) as {
		switchOf: (t: unknown) => unknown; followEffort: () => void; checkoutTargets: (info: unknown) => { key: string; label: string }[]; inEffort: (t: unknown) => boolean; renderEfforts: () => void; noteSwitch: (sw: unknown) => void; switchFailedText: (sw: unknown) => string; filterEffort: () => string; selectedEffort: () => string; askEffort: () => string;
	};
	return { ...fns, dom, said, asked };
}
const EFFORTS = [{ name: "audit-log", stage: "design", branch: "nosedive/effort/audit-log", heroPr: null }, { name: "reader-search", stage: "design", branch: "nosedive/effort/reader-search", heroPr: 12 }];
/** The View menu's rows: group headings as "# <group>", options by their text. */
const viewRows = (p: ReturnType<typeof picker>) => p.dom.find("effort-options")!.childNodes.map((n) => (n.className === "grp" ? `# ${n.textContent}` : n.textContent));

// Switching katy's focus to another effort and switching only the chat's view are distinct, so Focus and View are
// two controls, each with its indicator.
test("page's View menu filters the threads (No effort: untagged; All: every one), pins the focused effort with each New count, and never moves the checkout", () => {
	const html = page("n");
	assert.ok(html.includes('<div id="efforts" role="toolbar" aria-label="Efforts" data-testid="efforts" hidden></div>'), "the controls, hidden with no efforts");
	assert.ok(html.includes("var list = threadList().filter(inEffort).filter(shownInSearch);"), "the chat and its tab counts show the filtered threads only");
	assert.ok(html.includes("S.newByEffort = d.newByEffort || {};"), "from katy's newByEffort");
	assert.ok(html.includes("else body.effort = selectedEffort();") && html.includes("else body.effort = q.effort || selectedEffort();"), "a new thread, sent or queued, carries its effort; a reply doesn't");
	assert.ok(html.includes('<div class="newin" id="newin" data-testid="new-thread-in" aria-live="polite" hidden></div>'), "the composer says where a new thread goes");
	assert.ok(!html.includes('el("div", "pills")'), "no pills: one dropdown");
	const S: Record<string, unknown> = { brij: { efforts: { current: "audit-log", mode: "effort", branch: "audit-log", efforts: EFFORTS } }, threads: { a: { effort: "reader-search", updatedAt: "2026-12-10T10:00:00Z" }, b: {} }, newByEffort: { "reader-search": 2 }, effort: null };
	const p = picker(S);
	p.renderEfforts();
	const view = p.dom.find("effort-view")!;
	assert.equal(view.textContent, "audit-log2 new▾", "View: what the chat shows, tagged focused (an icon), with the New threads elsewhere");
	assert.equal(view.attrs["aria-expanded"], "false");
	assert.equal(p.dom.find("effort-menu")!.hidden, true);
	assert.match(p.dom.find("effort-where")!.textContent, /^FocusOn audit-logeffort audit-log · no PR yetFocus on…$/, "Focus: its own label, the branch and Check out…");
	view.onclick!();
	assert.equal(view.attrs["aria-expanded"], "true");
	assert.equal(p.dom.find("effort-menu")!.hidden, false);
	assert.deepEqual(viewRows(p), ["# Focused", "audit-log · design", "# Recent", "reader-search · design2 new", "# Everything", "All2 new", "Hero (no effort)"], "the focused effort pinned, then recent, then All and Hero (no effort); each with its New count");
	assert.equal(p.dom.find("effort-audit-log")!.attrs["aria-selected"], "true");
	p.dom.find("effort-reader-search")!.onclick!();
	assert.deepEqual([S.effort, S.viewOpen, p.asked.length], ["reader-search", false, 0], "a pick only filters: nothing asked of katy");
	p.renderEfforts();
	assert.equal(p.dom.find("effort-view")!.textContent, "reader-search▾", "viewing another effort: no focused tag, its New not counted elsewhere");
	assert.match(p.dom.find("effort-where")!.textContent, /^FocusOn audit-logeffort audit-log/, "the focus stays where it was");
	const t = (id: string) => ({ id, state: "open", messages: [{ text: "x" }] });
	S.effort = null;
	assert.deepEqual([p.inEffort(t("a")), p.inEffort(t("b"))], [false, false], "on audit-log: neither");
	S.effort = "hero";
	assert.deepEqual([p.inEffort(t("a")), p.inEffort(t("b"))], [false, true], "Hero (no effort): the untagged thread");
	S.effort = "*";
	assert.deepEqual([p.inEffort(t("a")), p.inEffort(t("b"))], [true, true], "All: every thread");
	// A switch (through brij or katy's session) moves the view back to follow katy.
	p.followEffort();
	S.brij = { efforts: { current: "reader-search", mode: "effort", branch: "reader-search", efforts: EFFORTS } };
	p.followEffort();
	assert.equal(S.effort, null, "katy moved: the view follows it");
	assert.equal(p.filterEffort(), "reader-search");
});

// katy#301 / brij#177: the Focus popover links the effort's PR with its state, and after an iteration's close (katy-rpc
// 1.28.17) says there is no PR for the new iteration yet, linking the last merged one.
test("page's Focus links the effort's PR with its state, and with none says no PR yet for the iteration, the last merged one linked", () => {
	const url = "https://github.com/example/team-test/pull/12";
	const where = (efforts: Record<string, unknown>) => {
		const p = picker({ brij: { efforts: { current: "reader-search", mode: "effort", branch: "nosedive/effort/reader-search.3", ...efforts } }, threads: {}, effort: null });
		p.renderEfforts();
		return p.dom;
	};
	const open = where({ efforts: [{ ...EFFORTS[1]!, heroPrUrl: url }], heroPrState: { effort: "reader-search", number: 12, state: "draft" } });
	assert.match(open.find("effort-where")!.textContent, /effort reader-search · PR #12 \(draft\)Focus on…$/);
	const link = open.find("effort-pr") as unknown as { tagName: string; href: string; target: string; rel: string };
	assert.deepEqual([link.tagName, link.href, link.target, link.rel], ["A", url, "_blank", "noopener noreferrer"], "a link to the PR, in a new tab");
	assert.match(where({ efforts: [{ ...EFFORTS[1]!, heroPrUrl: url }], heroPrState: { effort: "reader-search", number: 7, state: "open" } }).find("effort-where")!.textContent, /PR #12Focus on…$/, "a state read for another PR isn't this one's");
	const last = { number: 11, url: "https://github.com/example/team-test/pull/11", iteration: 2 };
	const closed = where({ iteration: { n: 3, branch: "nosedive/effort/reader-search.3" }, efforts: [{ ...EFFORTS[1]!, heroPr: null, lastPr: last }] });
	assert.match(closed.find("effort-where")!.textContent, /effort reader-search · no PR yet for iteration 3 · last PR #11 \(merged\)Focus on…Close iteration 3…$/);
	assert.equal((closed.find("effort-last-pr") as unknown as { href: string }).href, last.url, "the last merged PR linked");
	assert.match(where({ efforts: [{ ...EFFORTS[1]!, heroPr: null, lastPr: last }] }).find("effort-no-pr")!.textContent, /^no PR yet for iteration 3$/, "no checkout iteration: the one after the last merged PR's");
	assert.match(where({ efforts: [{ ...EFFORTS[1]!, heroPr: null }] }).find("effort-where")!.textContent, /effort reader-search · no PR yetFocus on…$/, "an older katy: no PR yet, as before");
});

// Batch 2: "new threads go where you're looking": the effort in view; under All, the focused one; under Hero (no
// effort), no effort (#63).
test("page sends a new thread to the effort in view, no effort under Hero (no effort), the focused one under All, and the composer says which", () => {
	const S: Record<string, unknown> = { brij: { efforts: { current: "audit-log", mode: "effort", branch: "audit-log", efforts: EFFORTS } }, threads: {}, effort: null };
	const p = picker(S);
	const newIn = () => { p.renderEfforts(); const n = p.dom.$("newin")!; return n.hidden ? null : n.textContent; };
	const tip = () => p.dom.$("newin")!.title;
	assert.deepEqual([p.selectedEffort(), newIn()], ["audit-log", "New thread in audit-log"]);
	S.effort = "reader-search";
	assert.deepEqual([p.selectedEffort(), newIn()], ["reader-search", "New thread in reader-search"], "viewing an effort: there");
	assert.equal(tip(), "A new thread goes to reader-search, the effort you're viewing. Replies stay in their thread.");
	assert.equal(p.askEffort(), "reader-search", "a sweep or restart ask: the effort in view");
	S.effort = "*";
	assert.deepEqual([p.selectedEffort(), newIn()], ["audit-log", "New thread in audit-log (focused; you're viewing All)"], "All: the focused effort");
	assert.equal(tip(), "A new thread goes to audit-log, the focused effort, as you're viewing All. Replies stay in their thread.");
	assert.equal(p.askEffort(), "audit-log");
	S.effort = "hero";
	assert.deepEqual([p.selectedEffort(), newIn()], ["hero", "New thread in Hero (no effort)"], "Hero (no effort): no effort, not the focused one (#63)");
	assert.equal(tip(), "A new thread goes to Hero (no effort), as you're viewing Hero (no effort). Replies stay in their thread.");
	assert.equal(p.askEffort(), "audit-log", "a sweep or restart ask under Hero (no effort) still goes where Katy is working");
	// Focused on the trunk (or a branch no effort records to), All and No effort file new threads under no effort.
	S.brij = { efforts: { current: null, mode: "none", branch: "brij", efforts: EFFORTS } };
	S.effort = "*";
	assert.deepEqual([p.selectedEffort(), newIn()], ["hero", "New thread in Hero (no effort) (nothing is focused; you're viewing All)"], "on a branch no effort records to, nothing is focused");
	assert.equal(tip(), "A new thread goes to Hero (no effort), as you're viewing All and nothing is focused. Replies stay in their thread.");
	S.effort = "audit-log";
	assert.deepEqual([p.selectedEffort(), newIn()], ["audit-log", "New thread in audit-log"]);
	// No efforts: no filter, no line (katy files it under the checkout's effort).
	S.brij = { efforts: { current: null, mode: "hero", branch: "main", efforts: [] } };
	assert.equal(newIn(), null);
});

// Batch 2: usable with 10 or more efforts: a search, recent ones near the top, every one reachable by keyboard.
test("page's View menu with 12 efforts: focused pinned, the 3 most recent next, then the rest by name; a search narrows it; arrows, Enter and Esc work it", () => {
	const names = ["web-shell", "audit-log", "reader-search", "katy-core", "brij-ui", "billing", "search-index", "mobile", "onboarding", "perf", "docs-site", "some-team"];
	const efforts = names.map((name) => ({ name, stage: "build", branch: `nosedive/effort/${name}`, heroPr: null }));
	const threads: Record<string, unknown> = {
		t1: { effort: "billing", updatedAt: "2026-12-10T10:00:00Z", state: "open" },
		t2: { effort: "perf", updatedAt: "2026-12-10T12:00:00Z", state: "open" },
		t3: { effort: "docs-site", updatedAt: "2026-12-10T11:00:00Z", state: "resolved" },
		t4: { effort: "mobile", updatedAt: "2026-12-10T09:00:00Z", state: "open" },
		t5: { effort: "katy-core", updatedAt: "2026-12-10T13:00:00Z", state: "open" },
		t6: { effort: "web-shell", updatedAt: "2026-12-10T14:00:00Z", state: "deleted" },
		t7: { effort: null, updatedAt: "2026-12-10T15:00:00Z", state: "open" },
	};
	const S: Record<string, unknown> = { brij: { efforts: { current: "katy-core", mode: "effort", branch: "nosedive/effort/katy-core", efforts } }, threads, newByEffort: { mobile: 3, perf: 1 }, effort: null };
	const p = picker(S);
	p.renderEfforts();
	p.dom.find("effort-view")!.onclick!();
	assert.deepEqual(viewRows(p), [
		"# Focused", "katy-core · build",
		"# Recent", "perf · build1 new", "docs-site · build", "billing · build",
		"# Everything", "All4 new", "Hero (no effort)",
		"# Efforts", "audit-log · build", "brij-ui · build", "mobile · build3 new", "onboarding · build", "reader-search · build", "search-index · build", "some-team · build", "web-shell · build",
	], "every effort once; a deleted thread doesn't make one recent");
	const search = p.dom.find("effort-search")!;
	assert.equal(search.attrs.role, "combobox");
	assert.equal(search.attrs["aria-activedescendant"], "effort-opt-katy-core", "the view starts active");
	const key = (k: string) => search.onkeydown!({ key: k, preventDefault() {}, stopPropagation() {} });
	key("ArrowDown");
	key("ArrowDown");
	assert.equal(search.attrs["aria-activedescendant"], "effort-opt-docs-site");
	key("End");
	assert.equal(search.attrs["aria-activedescendant"], "effort-opt-web-shell");
	key("Home");
	assert.equal(search.attrs["aria-activedescendant"], "effort-opt-katy-core");
	for (let i = 0; i < 4; i++) key("ArrowDown");
	assert.equal(search.attrs["aria-activedescendant"], "effort-opt-_all", "All's id can't clash with an effort named all");
	key("Home");
	search.value = "SEARCH";
	search.oninput!();
	assert.deepEqual(viewRows(p), ["# Efforts", "reader-search · build", "search-index · build"], "a search narrows every group, any case");
	key("ArrowDown");
	key("Enter");
	assert.deepEqual([S.effort, S.viewOpen, S.viewQuery], ["search-index", false, ""], "Enter picks the active one and closes");
	p.renderEfforts();
	assert.equal(p.dom.find("effort-menu")!.hidden, true);
	assert.equal(p.dom.find("effort-view")!.textContent, "search-index4 new▾");
	p.dom.find("effort-view")!.onclick!();
	search.value = "zzz";
	search.oninput!();
	assert.equal(p.dom.find("effort-nomatch")!.textContent, "No effort matches “zzz”");
	key("Enter");
	assert.equal(S.effort, "search-index", "Enter with no match picks nothing");
	key("Escape");
	assert.deepEqual([S.viewOpen, p.dom.find("effort-menu")!.hidden, S.effort], [false, true, "search-index"], "Esc closes, the view unchanged");
});

// The view read as if the checkout were on main while git was on another branch, so the filter never moves the
// checkout; the real branch is a chip; Check out… is apart and confirmed.
test("page on a branch no effort records to: Hero (no effort) is only the view, the chip names the real branch, and no effort is focused", () => {
	const S: Record<string, unknown> = { brij: { efforts: { current: null, mode: "none", branch: "brij", efforts: EFFORTS } }, threads: {}, effort: null };
	const p = picker(S);
	p.renderEfforts();
	assert.equal(p.dom.find("effort-view")!.textContent, "Hero (no effort)\u25be", "Hero (no effort) is the view (threads in no effort)");
	p.dom.find("effort-view")!.onclick!();
	assert.equal(p.dom.find("effort-hero")!.className, "opt active on");
	assert.ok(!p.dom.box.textContent.includes("focused") && !p.dom.box.textContent.includes("Focused"), "no effort claims the checkout");
	assert.equal(p.dom.find("effort-branch")!.textContent, "On brij");
	assert.match(p.dom.find("effort-where")!.textContent, /^FocusOn brijno effort · no PR \(no effort records to this branch\)Focus on…$/);
	assert.ok(!/Switch to/.test(p.dom.box.textContent), "no Switch beside the view");
	// Picking a view only filters: still no checkout action beside it.
	p.dom.find("effort-reader-search")!.onclick!();
	p.renderEfforts();
	assert.equal(p.dom.find("effort-view")!.textContent, "reader-search\u25be");
	assert.ok(!/Switch to/.test(p.dom.box.textContent) && p.dom.find("checkout") === undefined, "filtering offers no checkout");
});

test("page's Check out… names the branch it leaves and the one it goes to, asks katy only on confirm, and leaves the dirty check to the switch", () => {
	const S: Record<string, unknown> = { brij: { efforts: { current: null, mode: "none", branch: "brij", efforts: EFFORTS }, pilot: "ada" }, threads: {}, effort: "reader-search" };
	const p = picker(S);
	p.renderEfforts();
	p.dom.find("checkout-open")!.onclick!();
	const target = p.dom.find("checkout-target")!;
	assert.deepEqual(target.childNodes.map((o) => [o.value, o.textContent, o.selected]), [
		["audit-log", "audit-log (nosedive/effort/audit-log)", false],
		["reader-search", "reader-search (nosedive/effort/reader-search)", true],
		["hero", "Hero (no effort): the trunk, main", false],
	], "every effort and the hero; the filtered effort first picked");
	assert.equal(p.dom.find("checkout-say")!.textContent, "Katy moves your main checkout from brij to nosedive/effort/reader-search, the reader-search effort's branch. Katy checks for uncommitted changes first; if there are any, Katy stops and changes nothing.");
	assert.equal(p.asked.length, 0, "opening asks nothing");
	// A redraw (an SSE update) keeps the same panel node, so its select keeps its focus.
	const panel = p.dom.find("checkout");
	p.renderEfforts();
	assert.equal(p.dom.find("checkout"), panel);
	target.value = "hero";
	target.onchange!();
	assert.match(p.dom.find("checkout-say")!.textContent, /^Katy moves your main checkout from brij to main, the hero's trunk: no effort, outside any effort\. Katy checks/);
	// Two steps, so an accidental click never moves the checkout: the first click only reveals the confirm.
	assert.equal(p.dom.find("checkout-go"), undefined, "no confirm yet");
	const target2 = p.dom.find("checkout-target")!;
	let stopped = false;
	target2.onkeydown!({ key: "Enter", preventDefault: () => {}, stopPropagation: () => { stopped = true; } });
	assert.deepEqual([stopped, p.asked.length, p.dom.find("checkout-go")], [true, 0, undefined], "Enter on the list never switches, nor arms");
	assert.equal(p.dom.find("checkout-review")!.textContent, "Focus on the hero…", "Focus on <effort>, never Check out or switch to");
	p.dom.find("checkout-review")!.onclick!();
	assert.equal(p.asked.length, 0, "the first click asks nothing");
	assert.equal(p.dom.find("checkout-go")!.textContent, "Yes, focus on the hero");
	assert.equal(p.dom.find("checkout-confirm")!.textContent, "Move your main checkout to main?");
	p.dom.find("checkout-go")!.onclick!();
	assert.equal(p.asked.length, 0, "a click within half a second of arming (a double click) does nothing");
	(S.checkout as { armed: number }).armed = Date.now() - 1000;
	p.dom.find("checkout-go")!.onclick!();
	assert.deepEqual(p.asked.map((a) => (a as [string, { to: string }])[0] + " " + (a as [string, { to: string }])[1].to), ["/api/effort-switch hero"]);
	assert.equal(p.dom.find("checkout"), undefined, "the confirm closes");
	// Cancel and Esc close it without asking.
	assert.equal(S.focusOpen, false, "the confirm closes the focus popover too");
	const q = picker({ ...S, switchAsking: false, focusOpen: true });
	q.renderEfforts();
	q.dom.find("checkout-open")!.onclick!();
	q.dom.find("checkout")!.onkeydown!({ key: "Escape", stopPropagation: () => {} });
	assert.equal(q.dom.find("checkout"), undefined);
	assert.equal(q.asked.length, 0);
	// On an effort: it isn't a target; the hero is. With no katy serving, confirm is disabled and says what to run.
	const r = picker({ brij: { efforts: { current: "audit-log", mode: "effort", branch: "nosedive/effort/audit-log", efforts: EFFORTS }, pilot: "test-pilot" }, threads: {}, effort: null }, { ready: false });
	r.renderEfforts();
	assert.match(r.dom.find("effort-where")!.textContent, /^FocusOn nosedive\/effort\/audit-logeffort audit-log · no PR yet/);
	r.dom.find("checkout-open")!.onclick!();
	assert.deepEqual(r.dom.find("checkout-target")!.childNodes.map((o) => o.value), ["reader-search", "hero"]);
	assert.equal(r.dom.find("checkout-review")!.disabled, true);
	assert.match(r.dom.find("checkout-review")!.title, /^katy isn't serving brij: run nosedive katy:effort-switch reader-search --pilot test-pilot/);
	// The hero, named as this katy takes it: main when brij doesn't know katy's version, hero from katy-rpc 1.26.22.
	for (const [heroName, named] of [[undefined, "main"], ["main", "main"], ["hero", "hero"]] as const) {
		const h = picker({ brij: { efforts: { current: "audit-log", mode: "effort", branch: "nosedive/effort/audit-log", efforts: EFFORTS }, pilot: "test-pilot", ...(heroName ? { heroName } : {}) }, threads: {}, effort: "hero" }, { ready: false });
		h.renderEfforts();
		h.dom.find("checkout-open")!.onclick!();
		assert.match(h.dom.find("checkout-review")!.title, new RegExp(`^katy isn't serving brij: run nosedive katy:effort-switch ${named} --pilot test-pilot`), String(heroName));
	}
	// The pick stops being a target (katy's session switched there meanwhile): the confirm closes, never names another.
	const moved: Record<string, unknown> = { brij: { efforts: { current: null, mode: "none", branch: "brij", efforts: EFFORTS } }, threads: {}, effort: null };
	const m2 = picker(moved);
	m2.renderEfforts();
	m2.dom.find("checkout-open")!.onclick!();
	m2.dom.find("checkout-target")!.value = "reader-search";
	m2.dom.find("checkout-target")!.onchange!();
	moved.brij = { efforts: { current: "reader-search", mode: "effort", branch: "reader-search", efforts: EFFORTS } };
	m2.renderEfforts();
	assert.equal(m2.dom.find("checkout"), undefined);
	// An open confirm while a switch katy runs starts: Check out is disabled there too.
	const open: Record<string, unknown> = { brij: { efforts: { current: "audit-log", mode: "effort", branch: "audit-log", efforts: EFFORTS } }, threads: {}, effort: null };
	const m3 = picker(open);
	m3.renderEfforts();
	m3.dom.find("checkout-open")!.onclick!();
	(open.brij as Record<string, unknown>).switching = { thread: "tk", to: "hero", state: "preparing" };
	open.switchSeen = "tk:preparing";
	m3.renderEfforts();
	assert.deepEqual([m3.dom.find("checkout-review")!.disabled, m3.dom.find("checkout-review")!.title], [true, "Katy is still moving the checkout to the hero: see its thread"]);
	// While katy switches: Check out… says so, disabled.
	const busy = picker({ brij: { efforts: { current: "audit-log", mode: "effort", branch: "audit-log", efforts: EFFORTS }, switching: { thread: "t1", to: "reader-search", state: "preparing" } }, threads: {}, effort: null, switchSeen: "t1:preparing" });
	busy.renderEfforts();
	assert.deepEqual([busy.dom.find("checkout-open")!.textContent, busy.dom.find("checkout-open")!.disabled], ["Focusing on reader-search…", true]);
});

// #11: the first switch after a page load said nothing when it ended. A failed switch says which branch is still
// checked out and what to do next.
test("page says how the first switch after a load ended, never again an ending from before the load, and a failure says where you are and what next", () => {
	const make = () => {
		const S: Record<string, unknown> = { brij: null, switchSeen: undefined };
		return { S, p: picker(S) };
	};
	for (const first of [null, { thread: "t1", to: "katy-core", state: "preparing" }]) {
		const { S, p } = make();
		p.noteSwitch(first); // before brij's state arrives
		S.brij = {};
		p.noteSwitch(first);
		p.noteSwitch({ thread: "t1", to: "katy-core", state: "preparing" });
		S.effort = "katy-core"; // Check out had selected the target
		const failed = { thread: "t1", to: "katy-core", state: "failed", error: "/h has uncommitted changes", code: "dirty", branch: "brij" };
		p.noteSwitch(failed);
		p.noteSwitch(failed);
		assert.deepEqual(p.said, ["notify:Couldn't focus on katy-core: /h has uncommitted changes. You're still on brij. Next: commit your changes on brij (or set them aside yourself; katy's thread lists the files), then Focus on… again."], JSON.stringify(first));
		assert.equal(S.effort, null, "a failed switch puts the picker back on katy's effort");
	}
	const fresh = make();
	fresh.S.brij = {};
	fresh.p.noteSwitch(null);
	fresh.p.noteSwitch({ thread: "t2", to: "brij-ui", state: "ready", branch: "effort/brij-ui" });
	assert.deepEqual(fresh.p.said, ["toast:Checked out brij-ui (effort/brij-ui)"]);
	const late = make();
	late.S.brij = {};
	late.p.noteSwitch({ thread: "t3", to: "brij-ui", state: "ready" });
	assert.deepEqual(late.p.said, []);
	// No branch in katy's word (brij's own timeout): the bar's branch, else say brij can't tell.
	const p = picker({ brij: { efforts: { current: "a", mode: "effort", branch: "effort/a", efforts: [] } } });
	assert.equal(p.switchFailedText({ to: "hero", state: "failed", error: "no word from katy in 900 s", code: "timeout" }), "Couldn't focus on the hero: no word from katy in 900 s. You're still on effort/a. Next: katy's thread says what happened and what to do; then Focus on… again.");
	assert.match(picker({ brij: {} }).switchFailedText({ to: "x", state: "failed" }), /brij can't tell which branch is checked out: see katy's thread\./);
	assert.match(picker({ brij: { efforts: { current: null, mode: "none", branch: null, efforts: [] } } }).switchFailedText({ to: "x", state: "failed", code: "dirty" }), /You're still on a detached HEAD\. Next: commit your changes on a detached HEAD/);
});

test("/katy shows the repo and PR of an agent working outside the hero, and a hero worktree's PR", async () => {
	const { poolView, prLabel, repoName } = await import("./agents.ts");
	const agents = poolView("/nowhere", {
		roster: [
			{ name: "nico-lark", busy: true, activeAt: null, worktree: { path: "/s/brij", branch: "work/some-branch", repo: "git@github.com:KnowBoss/nosedive-brij.git", pr: "https://github.com/KnowBoss/nosedive-brij/pull/16", external: true, since: null } },
			{ name: "ada-voss", busy: true, activeAt: null, worktree: { path: "/w/feat-a", branch: "a", repo: null, pr: "javascript:alert(1)", external: false } },
			{ name: "milo-hart", busy: true, activeAt: null, worktree: { path: "/w/feat-b", branch: "b" } },
		],
	});
	assert.deepEqual(agents.map((a) => [a.repo, a.pr, a.external]), [["git@github.com:KnowBoss/nosedive-brij.git", "https://github.com/KnowBoss/nosedive-brij/pull/16", true], [null, null, false], [null, null, false]], "a non-http PR is dropped; an older katy's answer has neither");
	const html = katyPage({ why: null, agents });
	assert.ok(html.includes('<dt>repo</dt><dd><code title="git@github.com:KnowBoss/nosedive-brij.git">KnowBoss/nosedive-brij</code></dd>'), "the repo by its short name");
	assert.ok(html.includes('<dt>PR</dt><dd><a href="https://github.com/KnowBoss/nosedive-brij/pull/16" target="_blank" rel="noopener noreferrer" title="https://github.com/KnowBoss/nosedive-brij/pull/16">#16</a></dd>'), "the PR, linked");
	assert.equal(html.split("<dt>repo</dt>").length, 2, "no repo row for a hero worktree");
	assert.ok(!html.includes("javascript:"));
	assert.equal(repoName("https://github.com/KnowBoss/nosedive-katy.git"), "KnowBoss/nosedive-katy");
	assert.equal(repoName("ssh://git@host:2222/team/app"), "team/app");
	assert.equal(repoName("/srv/git/app.git"), "/srv/git/app.git");
	assert.equal(prLabel("https://dev.azure.com/o/p/_git/r/pullrequest/7"), "https://dev.azure.com/o/p/_git/r/pullrequest/7");
});

// A busy agent's card shows what katy thinks it is doing (or what katy told it), makes clear more will
// come when it reports, and links its feat by title (falling back to its name) to open the doc.
test("/katy says what a busy agent is on: Katy's task and its brief's line, expandable, a quiet note until it reports; feat and dive by title", async (t) => {
	const { mkdirSync, writeFileSync } = await import("node:fs");
	const { join } = await import("node:path");
	const { poolView } = await import("./agents.ts");
	const { tempDir } = await import("./test-hero.ts");
	const main = tempDir("brij-pool-", t);
	const clone = tempDir("brij-clone-", t);
	mkdirSync(join(main, "kb"));
	mkdirSync(join(clone, "kb"));
	const FEAT = "01a26133-0000-7000-8000-0000000000f1", NAMED = "01a26133-0000-7000-8000-0000000000f2", OUT = "01a26133-0000-7000-8000-0000000000f3", NONE = "01a26133-0000-7000-8000-0000000000f4";
	writeFileSync(join(main, "kb", `${FEAT}.md`), `---\nkind: goal\nid: ${FEAT}\nname: some-goal\n---\n\n# Some goal\n\nBody.\n`);
	writeFileSync(join(main, "kb", `${NAMED}.md`), `---\nkind: goal\nid: ${NAMED}\nname: no-title\n---\n\nNo heading.\n`);
	writeFileSync(join(clone, "kb", `${OUT}.md`), `---\nkind: goal\nid: ${OUT}\nname: outside\n---\n\n# Outside <goal>\n`);
	const link = (id: string) => (id === FEAT || id === NAMED ? `/read/kb/${id}.md` : null);
	const now = Date.parse("2026-12-10T18:30:00Z");
	const agents = poolView(main, {
		roster: [
			{ name: "remy-calder", busy: true, activeAt: null, worktree: null, started: { description: "Spec brij <sweep>", brief: "Your job: spec Sweep, then build it as draft PRs.", type: "general-purpose", agentId: "a1", since: "2026-12-10T18:20:00Z" } },
			{ name: "nell-yates", busy: true, activeAt: null, worktree: { path: clone, branch: "work/x", repo: "https://github.com/o/r.git", external: true, feat: OUT, dive: NONE }, started: { description: "Old katy", type: "Explore", agentId: null, since: "2026-12-10T18:25:00Z" } },
			{ name: "ada-voss", busy: true, activeAt: null, worktree: { path: "/w/feat-a", branch: "a", feat: FEAT, dive: NAMED, pr: "https://github.com/o/r/pull/9" }, started: null },
			{ name: "milo-hart", busy: true, activeAt: null, worktree: null, started: null },
			{ name: "bo-reed", busy: false, activeAt: null, worktree: null, started: null },
		],
	}, link);
	assert.deepEqual(agents[0]!.task, { title: "Spec brij <sweep>", brief: "Your job: spec Sweep, then build it as draft PRs.", type: "general-purpose", since: "2026-12-10T18:20:00Z" });
	assert.equal(agents[0]!.since, "2026-12-10T18:20:00Z", "no worktree: busy since Katy started it");
	assert.equal(agents[1]!.task?.brief, "", "a Katy before 1.24.0: the title alone");
	assert.deepEqual([agents[2]!.feat, agents[2]!.dive], [{ id: FEAT, name: "some-goal", title: "Some goal", href: `/read/kb/${FEAT}.md` }, { id: NAMED, name: "no-title", title: null, href: `/read/kb/${NAMED}.md` }]);
	assert.deepEqual([agents[1]!.feat, agents[1]!.dive], [{ id: OUT, name: "outside", title: "Outside <goal>", href: null }, { id: NONE, name: null, title: null, href: null }], "in the agent's own clone: titled, unlinked; nowhere: nothing");
	assert.equal(agents[3]!.task, null);
	const html = katyPage({ why: null, agents }, now, "n");
	const card = (name: string) => html.slice(html.indexOf(`data-agent="${name}"`), html.indexOf("</li>", html.indexOf(`data-agent="${name}"`)));
	const remy = card("remy-calder");
	assert.ok(remy.includes('<details class="task" data-task="remy-calder" data-testid="katy-task"><summary><span class="ttl">Spec brij &lt;sweep&gt;</span><span class="brief" data-testid="katy-brief">Your job: spec Sweep, then build it as draft PRs.</span></summary>'), "the task's title and brief line, escaped, in a disclosure");
	assert.ok(remy.includes("general-purpose subagent, started by Katy 10 min ago."), "expanded: its type and start");
	assert.ok(remy.includes('<p class="note mute" data-testid="katy-note">Details arrive as it reports back.</p>'), "the quiet note, no worktree or PR yet");
	assert.ok(remy.includes("since 10 min ago"));
	const nell = card("nell-yates");
	assert.ok(nell.includes('<span class="ttl">Old katy</span></summary>') && !nell.includes("katy-brief"), "no brief line: the title alone");
	assert.ok(!nell.includes("katy-note"), "a worktree landed: no note");
	assert.ok(nell.includes(`<span title="The doc is only in this agent's own clone, which brij's reader doesn't open">Outside &lt;goal&gt;</span>`), "an outside clone's doc by title, unlinked");
	const ada = card("ada-voss");
	assert.ok(ada.includes(`<a href="/read/kb/${FEAT}.md" title="Open the feat's doc in the reader">Some goal</a>`), "the feat by title, linked to the reader");
	assert.ok(ada.includes(`<a href="/read/kb/${NAMED}.md" title="Open the dive's doc in the reader">no-title</a>`), "the dive by name when it has no title");
	assert.ok(ada.includes(`title="Copy the quid ${FEAT}" aria-label="Copy feat quid"`) && ada.includes(`aria-label="Copy dive quid"`));
	assert.ok(!ada.includes("katy-task") && !ada.includes("katy-note"), "no task held, a PR: neither");
	assert.ok(card("milo-hart").includes("Katy hasn't said what it's on: details arrive as it reports back."), "busy with nothing known");
	assert.ok(!card("bo-reed").includes("katy-note") && !card("bo-reed").includes("katy-task"), "idle: neither");
	assert.ok(html.includes('<span class="sr" id="copysay" role="status" aria-live="polite"></span>'), "a copy is announced");
	assert.ok(html.includes("@media (pointer:coarse){button.copy{width:44px;height:44px}}") && html.includes("button:focus-visible,summary:focus-visible,a:focus-visible{outline:2px solid var(--accent)"), "44 px on touch, a visible focus ring");
	assert.ok(KATY_JS.includes("navigator.clipboard.writeText(id).then(ok, fallback)") && KATY_JS.includes('document.execCommand("copy")'), "copies, with a fallback off a secure origin");
	assert.ok(KATY_JS.includes('var OPEN = "brij.katy.open";') && KATY_JS.indexOf("data-copy") < KATY_JS.indexOf("if (!host)"), "an expanded task stays open across reloads; copy works standalone too");
	assert.doesNotThrow(() => new Function(KATY_JS));
});

test("/katy's Team: a seat a katydid job holds shows busy with the job's title, harness and thread link, live as on load", async () => {
	const { poolView } = await import("./agents.ts");
	const now = Date.parse("2026-12-28T18:30:00Z");
	const agents = poolView("/nowhere", {
		roster: [
			{ name: "lena-hart", busy: true, activeAt: "2026-12-28T18:20:00Z", worktree: null, unplaced: false, started: { description: "build: jobs fill <seats>", type: "katydid-job", agentId: "j-1", since: "2026-12-28T18:20:00Z", job: { id: "j-1", title: "build: jobs fill <seats>", thread: "thr-seats", harness: "codex", pid: 4242 } } },
			{ name: "tess-ashby", busy: true, activeAt: null, worktree: null, started: { description: "audit", type: "katydid-job", agentId: "j-2", since: "2026-12-28T18:25:00Z", job: { id: "j-2", title: "audit", thread: "bad thread id!", harness: "claude", pid: 4242 } } },
			{ name: "bo-reed", busy: false, activeAt: null, worktree: null, started: null },
		],
	});
	assert.deepEqual(agents[0]!.task, { title: "build: jobs fill <seats>", brief: "", type: "katydid-job", since: "2026-12-28T18:20:00Z", job: { id: "j-1", thread: "thr-seats", harness: "codex" } });
	assert.equal(agents[1]!.task?.job?.thread, null, "a thread id brij can't link is dropped");
	const names = { "thr-seats": "Jobs fill seats" };
	for (const html of [katyPage({ why: null, agents }, now, "n", null, false, null, null, [], names), poolSection({ why: null, agents }, now, false, names)]) {
		const card = (name: string) => html.slice(html.indexOf(`data-agent="${name}"`), html.indexOf("</li>", html.indexOf(`data-agent="${name}"`)));
		const lena = card("lena-hart");
		assert.ok(lena.includes('data-busy="true"') && lena.includes('<span class="st">busy</span>'));
		assert.ok(lena.includes('data-testid="katy-seat-job" data-job="j-1"><span class="ttl">build: jobs fill &lt;seats&gt;</span>'), "the job's title, escaped");
		assert.ok(lena.includes('<span class="hn">codex</span>') && lena.includes("katydid job, started 10 min ago"));
		assert.ok(lena.includes('<a href="/" data-thread="thr-seats" data-testid="katy-seat-thread" title="Open in the chat (thread thr-seats)">Jobs fill seats</a>'), "its thread by its chat name, a link the page opens in the chat");
		assert.ok(!lena.includes("katy-note") && !lena.includes("katy-task\""), "no subagent disclosure, no details-arrive note");
		assert.ok(card("tess-ashby").includes('<span class="mute">no thread</span>'));
	}
});

// A switch's thread is filed under its target. The latest one shows in every effort while it
// runs or after it failed (the check on #11: the pilot sees katy's word); a ready one, or an older one, never leaks.
test("a switch's thread: the latest in flight or failed shows in every effort; a settled or older one only under its target", () => {
	const efforts = { current: "brij-ui", mode: "effort", branch: "brij-ui", efforts: [{ name: "brij-ui" }, { name: "katy-core" }, { name: "audit-log" }] };
	const sw = (id: string, state: string, to = "katy-core") => ({ id, state: "open", messages: [{ id, request: "effort-switch", text: `Switching to ${to}`, switch: { to, state } }] });
	const plain = { id: "t2", state: "open", messages: [{ text: "a thread in katy-core" }] };
	const threads = { t1: { effort: "katy-core" }, t2: { effort: "katy-core" }, t0: { effort: "audit-log" } };
	const messages = (ids: string[]) => ids.map((id) => ({ id, request: "effort-switch" }));
	const at = (S: Record<string, unknown>) => picker({ threads, effort: null, messages: messages(["t0", "t1"]), ...S }).inEffort;
	assert.equal(at({ brij: { efforts } })(sw("t1", "failed")), true, "the latest failed switch's thread shows on brij-ui");
	assert.equal(at({ brij: { efforts } })(sw("t1", "preparing")), true, "in flight: everywhere");
	assert.equal(at({ brij: { efforts } })(plain), false, "other katy-core threads stay filtered");
	assert.equal(at({ brij: { efforts } })({ ...sw("t1", "failed"), state: "resolved" }), false, "closed: back to its effort");
	assert.equal(at({ brij: { efforts } })(sw("t0", "failed", "audit-log")), false, "an older failed switch: under its target only");
	assert.equal(at({ brij: { efforts } })(sw("t0", "preparing", "audit-log")), false, "an older one that never said: under its target only");
	assert.equal(at({ brij: { efforts: { ...efforts, current: "audit-log" } } })(sw("t1", "ready")), false, "ready: under its target only, even once katy moved on (threads must not seem lost)");
	assert.equal(at({ brij: { efforts: { ...efforts, current: "katy-core" } }, effort: "brij-ui" })(sw("t1", "failed")), false, "katy on its target: in its effort only");
	// No katy outcome: brij's own ending (its timeout) settles it; a request nobody runs, after a minute, is stale.
	const now = new Date().toISOString();
	const old = "2026-12-01T00:00:00.000Z";
	const pending = (when: string) => ({ id: "t1", state: "open", messages: [{ id: "t1", at: when, request: "effort-switch", switch: { to: "katy-core", state: "preparing" } }] });
	const timedOut = picker({ brij: { efforts, switching: { thread: "t1", to: "katy-core", state: "failed", error: "no word from katy in 900 s", code: "timeout" } }, threads, effort: null, messages: messages(["t1"]) });
	assert.deepEqual(timedOut.switchOf(pending(old)), { to: "katy-core", state: "failed", branch: undefined, error: "no word from katy in 900 s", code: "timeout" }, "brij's timeout: failed");
	assert.equal(timedOut.inEffort(pending(old)), true, "the latest failed one shows everywhere, as katy's would");
	const nobody = picker({ brij: { efforts, switching: null }, threads, effort: null, messages: messages(["t1"]) });
	assert.equal((nobody.switchOf(pending(old)) as { state: string }).state, "stale");
	assert.equal(nobody.inEffort(pending(old)), false, "stale: under its target only, never stuck everywhere");
	assert.equal(nobody.inEffort(pending(now)), true, "just asked (brij's state not in yet): in flight");
	const running = picker({ brij: { efforts, switching: { thread: "t1", to: "katy-core", state: "preparing" } }, threads, effort: null, messages: messages(["t1"]) });
	assert.equal(running.inEffort(pending(old)), true, "a long switch katy still runs: in flight");
	assert.equal(at({ brij: { efforts: null } })(plain), true, "efforts unread: everything shows");
	assert.equal(at({ brij: { efforts: { ...efforts, efforts: [] } } })(plain), true, "no effort roots: everything shows");
	const html = page("n");
	assert.ok(html.includes('why.setAttribute("data-testid", "effort-unfiltered");'), "the page says why it doesn't filter");
	// A request has no Retract, and its chip reads as the switchover, never "sent, not heard yet".
	assert.ok(html.includes('} else if ((m.state === "sent" || m.state === "queued") && !m.request && !m.findWork) {'));
	const start = html.indexOf("function stateChip(m) {");
	const chip = new Function("el", "katyHere", "switchOf", `${html.slice(start, html.indexOf("function threadOf(m)"))}; return stateChip;`)(
		(tag: string, cls: string, text: string) => ({ tag, className: cls, textContent: text, setAttribute() {} }),
		() => true,
		running.switchOf,
	) as (m: unknown) => { className: string; textContent: string };
	assert.deepEqual(["preparing", "ready", "failed"].map((state) => chip({ id: "t1", request: "effort-switch", state: "sent", at: old, switch: { to: "x", state } }).textContent), ["switching…", "ready", "failed"]);
	const chipNobody = new Function("el", "katyHere", "switchOf", `${html.slice(start, html.indexOf("function threadOf(m)"))}; return stateChip;`)((tag: string, cls: string, text: string) => ({ tag, className: cls, textContent: text, setAttribute() {} }), () => true, nobody.switchOf) as (m: unknown) => { textContent: string };
	assert.equal(chipNobody({ id: "t1", request: "effort-switch", state: "sent", at: old, switch: { to: "x", state: "preparing" } }).textContent, "no word from katy", "never \"switching…\" forever");
	assert.equal(chip({ state: "sent", at: old }).textContent, "sent, not heard yet", "a plain message still says so");
});

// A filter that hid every thread looked like losing them, so the filter says what it hides, with Show all, and the
// Decide tab stays while any effort has a Decide.
test("page says how many threads the effort filter hides, with Show all, and keeps Decide with its count in all efforts", () => {
	const html = page("n");
	const src = html.slice(html.indexOf("function isApproval(t)"), html.indexOf("// Whether any of these threads is expanded"));
	const dom = fakeDom();
	const views = dom.el("div");
	const note = dom.el("div");
	const t = (id: string, effort: string, state = "open") => ({ id, state, effort, messages: [{ text: id }] });
	const all = [t("a", "audit-log"), t("b", "reader-search"), t("c", "hero"), t("d", "hero", "resolved")];
	const S: Record<string, unknown> = { view: "open", effort: null, approvals: [], closed: {}, decisions: [{ thread: "b" }, { thread: "c" }] };
	const inEffort = (x: { effort: string }) => S.effort === "*" || x.effort === (S.effort ?? "audit-log");
	let redraws = 0;
	const matches = new Function(`${THREAD_SEARCH}; return threadMatches;`)() as (t: unknown, info: unknown, decisions: unknown, q: unknown) => boolean;
	const inSearch = (x: unknown) => matches(x, undefined, S.decisions, S.search);
	const deps: Record<string, unknown> = {
		S, $: (id: string) => (id === "viewsnote" ? note : views), el: dom.el, isNew: () => false, threadList: () => all, inEffort, filterEffort: () => S.effort ?? "audit-log",
		effortLabel: (k: string) => (k === "hero" ? "Hero (no effort)" : k === "*" ? "All" : k), anyExpanded: () => false, Fold: { setAll() {} }, stowThread() {}, renderFeed: () => redraws++, toBottomNext: false, renderSweep() {},
		inSearch, searching: () => Boolean(String(S.search ?? "").trim()), isParked: () => false, saveView() {}, parkedInEffort: () => [], inFeed: (x: { state: string }, v: string) => (v === "resolved" ? x.state === "resolved" : x.state !== "resolved"),
	};
	const renderViews = new Function(...Object.keys(deps), `${src}; return renderViews;`)(...Object.values(deps)) as (list: unknown[]) => void;
	// The note is its own line under the tabs (#viewsnote), so the phone's one scrolling tab row can't hide it.
	const draw = () => { views.textContent = ""; renderViews(all.filter(inEffort).filter(inSearch)); return [...views.childNodes, ...note.childNodes]; };
	let kids = draw();
	assert.deepEqual(kids.map((k) => k.textContent), ["Open (1)", "Closed (0)", "Decide (0 here, 2 in all)", "Expand all", "2 more threads are in other efforts or none, not shown under audit-log.Show all"]);
	const hidden = kids.at(-1)!;
	// A phone shows each tab's short label (data-short) in its one chip row; the full words stay its text and name.
	assert.deepEqual(kids.slice(0, 3).map((k) => [k.attrs["data-short"], k.attrs["aria-label"]]), [["Open 1", "Open (1)"], ["Closed 0", "Closed (0)"], ["Decide 0/2", "Decide (0 here, 2 in all)"]]);
	const showAll = hidden.childNodes[1]!;
	assert.deepEqual([showAll.attrs["data-short"], showAll.attrs["aria-label"]], ["+2", "Show all: 2 more threads are in other efforts or none, not shown under audit-log."], "the note folds into a +N chip on a phone");
	assert.equal(hidden.attrs["data-testid"], "effort-hidden");
	hidden.childNodes[1]!.onclick!();
	assert.deepEqual([S.effort, redraws], ["*", 1], "Show all: every effort's threads");
	kids = draw();
	assert.deepEqual(kids.map((k) => k.textContent), ["Open (3)", "Closed (1)", "Decide (2)", "Expand all"], "nothing hidden: no note");
	S.effort = "hero";
	S.view = "resolved";
	kids = draw();
	assert.equal(kids.at(-1)!.textContent, "Expand all", "Hero's one closed thread: nothing hidden");
	S.view = "open";
	kids = draw();
	assert.equal(kids.at(-1)!.textContent, "2 more threads are in efforts, not shown under Hero (no effort).Show all");
	// Decide with none here opens on All.
	S.effort = null;
	kids = draw();
	kids[2]!.onclick!();
	assert.deepEqual([S.view, S.effort], ["decisions", "*"]);
	// A search narrows the tabs, their counts and the note to the matching threads, under any effort filter.
	Object.assign(S, { view: "open", effort: null, search: "B" });
	kids = draw();
	assert.deepEqual(kids.map((k) => k.textContent), ["Open (0)", "Closed (0)", "Decide (0 here, 1 in all)", "Expand all", "1 more matching thread is in other efforts or none, not shown under audit-log.Show all"], "the match in another effort is said, with Show all");
	S.effort = "*";
	kids = draw();
	assert.deepEqual(kids.map((k) => k.textContent), ["Open (1)", "Closed (0)", "Decide (1)", "Expand all"], "under All, the one match");
	Object.assign(S, { view: "decisions", search: "zzz" });
	kids = draw();
	assert.deepEqual([S.view, kids.map((k) => k.textContent)], ["decisions", ["Open (0)", "Closed (0)", "Decide (0)", "Expand all"]], "no match keeps the tab, at 0, not dropping the pilot on Open");
	S.search = "";
	kids = draw();
	assert.deepEqual(kids.map((k) => k.textContent), ["Open (3)", "Closed (1)", "Decide (2)", "Expand all"], "cleared: every thread again");
});

// Phone layout, the minimum: on a phone the chrome took 40% of the screen, and
// nothing reached the agent pool or the reader.
test("page on a phone: a one-line header, the tabs in one scrolling row, and Katy and reader links opening the left frame as a sheet", () => {
	const html = page("n");
	const css = html.match(/<style>([\s\S]*?)<\/style>/)![1]!;
	const phone = css.match(/@media \(max-width:900px\)\{header\{[^\n]*\n/)![0];
	assert.ok(phone.includes("header{display:flex;") && phone.includes("header #conn{display:none}") && phone.includes("#home .brand,header .sep,#heroname{display:none}"), "one line: the icon without the word, the hero name in the sheet; katy's status stays on the Katy button");
	assert.ok(!phone.includes("header.bad{flex-wrap:wrap}") && !phone.includes("header.bad #hr"), "disconnected: the header keeps its one line; the strip above it says why, with Retry");
	assert.ok(phone.includes("#views{flex-wrap:nowrap;overflow-x:auto;"), "tabs and Collapse all in one row; the efforts are the View and Focus rows");
	assert.ok(html.includes('<div id="views" role="toolbar" aria-label="Threads"></div>\n<div id="viewsnote" data-testid="views-note"></div>') && html.includes('var note = $("viewsnote");\n\trenderHidden(note);\n\tif (byLink) note.appendChild(parkedWhyLine());'), "what the filter hides, and why parked threads show, stay on their own line, not off screen in the row");
	assert.ok(html.includes('if (!cards[a.id]) { cards[a.id] = approvalCard(a); sheet(false); }'), "a new approve card closes the sheet");
	assert.ok(html.includes('window.matchMedia("(max-width:900px)").addEventListener("change", function (ev) { if (!ev.matches) sheet(false); });'), "so does a window widened past 900 px");
	assert.ok(phone.includes("body.sheet #main{display:flex;position:fixed;inset:0;"), "the left frame as a full-screen sheet");
	assert.ok(css.includes("#leftclose{display:none}") && phone.includes("body.sheet #leftclose{display:inline-flex}"), "Close only in the sheet");
	assert.match(html.match(/<form id="leftbar"[\s\S]*?<\/form>/)![0], /<button type="button" id="leftclose" data-testid="left-close" title="Back to the chat">Close<\/button>/);
	assert.ok(html.includes("window.brijOpenRead = function (u) { setLeft(u); if (narrow()) sheet(true); };"), "a reader link opens it too");
	// sheet() itself, against a fake page.
	const start = html.indexOf("function narrow() {");
	const end = html.indexOf("$(\"leftclose\").onclick");
	const classes = new Set<string>();
	const els: Record<string, { inert?: boolean; attrs: Record<string, string>; focused?: boolean; setAttribute: (k: string, v: string) => void; focus: () => void }> = {};
	let focused = "";
	const $ = (id: string) => (els[id] ??= { attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, focus() { focused = id; } });
	const document = { body: { classList: { contains: (c: string) => classes.has(c), toggle: (c: string, on: boolean) => (on ? classes.add(c) : classes.delete(c)) } } };
	let wide = false;
	const window = { matchMedia: () => ({ matches: !wide }) };
	const api = new Function("$", "document", "window", `${html.slice(start, end)}; return { narrow: narrow, sheet: sheet };`)($, document, window) as { narrow: () => boolean; sheet: (on: boolean) => void };
	assert.equal(api.narrow(), true);
	api.sheet(true);
	assert.ok(classes.has("sheet"));
	assert.deepEqual([$("bar").inert, $("banner").inert, $("panel").inert], [true, true, true], "the chat behind it is inert");
	assert.equal($("leftkaty").attrs["aria-expanded"], "true");
	assert.equal(focused, "leftclose");
	api.sheet(false);
	assert.ok(!classes.has("sheet"));
	assert.deepEqual([$("bar").inert, $("banner").inert, $("panel").inert], [false, false, false]);
	assert.equal(focused, "leftkaty", "focus back on the Katy button");
	wide = true;
	assert.equal(api.narrow(), false, "on a desktop the frame is already there: no sheet");
	assert.ok(html.includes('if (ev.key !== "Escape" || !document.body.classList.contains("sheet")) return;') && html.includes("}, true);"), "Esc closes it, before the page's other Esc handlers");
});

// Contrast: text on the state fills and the state colours as text reach WCAG
// AA (4.5:1) in light and dark mode. The fills are light in dark mode, so text on them is --on: white in light, dark ink in dark.
test("page's colours reach WCAG AA: text on every state fill, and every state colour as text, in light and dark mode", () => {
	const html = page("n");
	const lum = (hex: string) => {
		const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
		return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
	};
	const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
	const full = (v: string) => (v.length === 4 ? `#${v[1]}${v[1]}${v[2]}${v[2]}${v[3]}${v[3]}` : v);
	const tokens = (block: string) => Object.fromEntries([...block.matchAll(/--([a-z-]+):(#[0-9a-f]{3,6})/g)].map((m) => [m[1]!, full(m[2]!)]));
	const light = tokens(html.match(/:root\{([^}]*)\}/)![1]!);
	const dark = { ...light, ...tokens(html.match(/@media \(prefers-color-scheme:dark\)\{:root\{([^}]*)\}\}/)![1]!) };
	for (const [scheme, t] of [["light", light], ["dark", dark]] as const) {
		for (const fill of ["ok", "warn", "bad", "accent", "mute", "new"]) assert.ok(ratio(t.on!, t[fill]!) >= 4.5, `${scheme}: --on on --${fill} is ${ratio(t.on!, t[fill]!).toFixed(2)}`);
		for (const ink of ["ok", "warn", "bad", "accent", "mute", "ink"]) for (const bg of ["bg", "panel", "chip", "mine"]) assert.ok(ratio(t[ink]!, t[bg]!) >= 4.5, `${scheme}: --${ink} on --${bg} is ${ratio(t[ink]!, t[bg]!).toFixed(2)}`);
	}
	// No white text on a fill is left, outside the variables themselves; faded threads no longer fade their text.
	const css = html.match(/<style>([\s\S]*?)<\/style>/)![1]!.replace(/:root\{[^}]*\}/g, "");
	// The effort picker's line is left as it was (the picker is being reworked apart from this); the last line overrides it.
	assert.ok(css.includes("#efforts button.on,#efforts button.on .cur{color:var(--on)}#efforts .badge{background:var(--new);color:var(--on)}#efforts .where{color:var(--mute)}"));
	assert.ok(!/color:#fff\b/.test(css.replace(/^#efforts\{display:flex;[^\n]*\n/m, "")), "text on fills is var(--on)");
	assert.ok(!/\.(thread|msg)[.a-z]*\{[^}]*opacity/.test(css), "closed, closing, queued and retracted threads and messages keep full contrast");
	const pool = katyPage({ agents: [], why: null });
	const pl = tokens(pool.match(/:root\{([^}]*)\}/)![1]!);
	const pd = { ...pl, ...tokens(pool.match(/@media \(prefers-color-scheme:dark\)\{:root\{([^}]*)\}\}/)![1]!) };
	for (const t of [pl, pd]) assert.ok(ratio(t.on!, t.busy!) >= 4.5, "/katy's busy chip");
	assert.ok(pool.includes(".agent.busy .st{color:var(--on);"));
});

// Screen readers: the feed is no live region (every redraw was read again); katy's new words are read once each.
test("page reads katy's new words once each through a small live region, not the whole feed; approvals stay assertive", () => {
	const html = page("n");
	assert.ok(html.includes('<div id="feed"></div>'), "no aria-live on the feed");
	assert.ok(html.includes('<div id="approvals" aria-live="assertive"></div>'), "approve cards are still announced");
	assert.ok(html.includes('<div id="announce" class="sr" role="status" aria-live="polite" data-testid="announce"></div>'));
	assert.ok(html.includes("S.messages = d.messages; if (!heardWords) announceNew();"), "the first messages event notes what's there");
	assert.ok(html.includes("if (selHold) selHold.pending = false;\n\t// katy's new words are said as they are drawn: never while a selection holds them off screen.\n\tif (heardWords) announceNew();"), "later ones are said as the feed draws them, so a held redraw holds them too");
	const start = html.indexOf("var heardWords = null;");
	const end = html.indexOf("function isNew(t)");
	const box = { textContent: "" };
	const S = { messages: [] as unknown[] };
	const announce = new Function("S", "$", "katyName", `${html.slice(start, end)}; return announceNew;`)(S, () => box, () => "katy") as () => void;
	S.messages = [{ id: "p1", from: "pilot", text: "hi", replies: [{ id: "r1", text: "old reply" }] }];
	announce();
	assert.equal(box.textContent, "", "the first list is only noted");
	S.messages = [{ id: "p1", from: "pilot", text: "hi", replies: [{ id: "r1", text: "old reply" }, { id: "r2", text: "new reply" }] }, { id: "p2", from: "pilot", text: "mine", replies: [] }];
	announce();
	assert.equal(box.textContent, "katy: new reply", "a new reply; not the pilot's own message");
	box.textContent = "";
	S.messages = [...S.messages, { id: "s1", from: "session", text: "a note", replies: [] }, { id: "s2", from: "session", text: "x".repeat(300), replies: [] }, { id: "a1", from: "session", approval: {}, text: "approve?", replies: [] }];
	announce();
	assert.equal(box.textContent, `katy: ${"x".repeat(200)}\u2026 (and 1 more)`, "the newest, cut at 200 characters, with a count; approval notes are the approvals' to announce");
	box.textContent = "";
	announce();
	assert.equal(box.textContent, "", "nothing new: nothing read");
});

// The last thread's menu fell behind the composer, hiding Close anyway.
test("page's thread menu opens upward only where all of it can be seen, and scrolls into view", () => {
	const html = page("n");
	assert.ok(html.includes("requestAnimationFrame(function () { placeMenu(m, first); });"), "placed before it is painted");
	assert.ok(html.includes("var first = menuShown !== id;") && html.includes("menuShown = null; renderFeed();"), "scrolled to only when it opens, not on each redraw");
	assert.ok(html.includes(".tmenuwrap .menu.up{top:auto;bottom:calc(100% + 4px)}"));
	const start = html.indexOf("var menuTop = 0;");
	const end = html.indexOf("\n}\n", html.indexOf("function menuUp(feed, at, height, scrollTop) {")) + 3;
	const fn = html.slice(start, end);
	let feed = { top: 100, bottom: 700 };
	let scrollTop = 0;
	const $ = () => ({ getBoundingClientRect: () => feed, get scrollTop() { return scrollTop; } });
	const place = new Function("$", `${fn}; return placeMenu;`)($) as (m: unknown, scroll: boolean) => void;
	// The button is 24 px tall and the menu, measured where it first lands (below the button), is `height` tall, or its
	// max-height when that is less.
	const menu = (btnTop: number, height: number, scroll = true) => {
		const top = btnTop + 28;
		const wrap = { scrolled: null as unknown, getBoundingClientRect: () => ({ top: btnTop, bottom: btnTop + 24 }), scrollIntoView(o: unknown) { this.scrolled = o; } };
		const m = {
			isConnected: true, className: "menu", scrolled: null as unknown, scrollTop: 0, onscroll: null as null | (() => void), style: { maxHeight: "" }, parentNode: wrap,
			getBoundingClientRect: () => ({ top, bottom: top + Math.min(height, parseFloat(m.style.maxHeight) || Infinity) }), scrollIntoView(o: unknown) { this.scrolled = o; },
		};
		place(m, scroll);
		return m;
	};
	assert.equal(menu(660, 72).className, "menu up", "the last thread's, by the composer: no room below, room above");
	assert.equal(menu(300, 72).className, "menu", "room below: it opens down");
	assert.equal(menu(130, 602).className, "menu", "a short feed with less room above: down, scrolled into view");
	assert.equal(menu(120, 300).className, "menu", "a single thread at the feed's top: down");
	assert.deepEqual(menu(660, 72).scrolled, { block: "nearest" });
	assert.equal(menu(660, 72, false).scrolled, null, "a redraw while open: flipped again, not scrolled");
	// The top thread's menu was clipped at the feed's top: a 608 px menu, a 340 px feed, its button 257 px down and the
	// feed scrolled to its top. Up, 351 px of it sat above the feed, where no scroll reaches; down, the feed scrolls to it.
	feed = { top: 216, bottom: 556 };
	assert.equal(menu(473, 608).className, "menu", "the top thread's: taller than the room above, so down");
	assert.equal(menu(500, 250).className, "menu up", "fits above in view, not below: up");
	// The same button lower in a feed scrolled down: what hangs above the feed's top is reachable by scrolling up.
	scrollTop = 800;
	assert.equal(menu(473, 608).className, "menu up", "fits above by scrolling the feed up, more room there: up");
	assert.equal(menu(250, 608).className, "menu", "more room below: down");
	scrollTop = 0;
	feed = { top: 100, bottom: 700 };
});

// In a short window (1280x640) the ~608 px Actions menu was taller than the ~340 px feed: its last items needed the feed
// scrolled, and opening it scrolled its button away.
test("page's thread menu is no taller than the feed less its button, scrolls inside itself, and keeps its button and its scroll in view", () => {
	const html = page("n");
	assert.ok(html.includes("box-shadow:0 6px 24px rgba(0,0,0,.18);overflow-y:auto;overscroll-behavior:contain}"), "it scrolls inside itself, not the feed past its end");
	const start = html.indexOf("var menuTop = 0;");
	const end = html.indexOf("\n}\n", html.indexOf("function menuUp(feed, at, height, scrollTop) {")) + 3;
	const fn = html.slice(start, end);
	let scrollTop = 0;
	const feed = { top: 216, bottom: 556 };
	const $ = () => ({ getBoundingClientRect: () => feed, get scrollTop() { return scrollTop; } });
	const place = new Function("$", `${fn}; return placeMenu;`)($) as (m: unknown, scroll: boolean) => void;
	const menu = (btnTop: number, height: number, scroll = true) => {
		const top = btnTop + 28;
		const wrap = { scrolled: null as unknown, getBoundingClientRect: () => ({ top: btnTop, bottom: btnTop + 24 }), scrollIntoView(o: unknown) { this.scrolled = o; } };
		const m = {
			isConnected: true, className: "menu", scrolled: null as unknown, scrollTop: 0, onscroll: null as null | (() => void), style: { maxHeight: "" }, parentNode: wrap,
			getBoundingClientRect: () => ({ top, bottom: top + Math.min(height, parseFloat(m.style.maxHeight) || Infinity) }), scrollIntoView(o: unknown) { this.scrolled = o; },
		};
		place(m, scroll);
		return m;
	};
	// The 340 px feed less the 24 px button, its 4 px gap and 4 px to spare: the menu and its button both fit in it.
	const top = menu(473, 608);
	assert.equal(top.style.maxHeight, "308px");
	assert.ok(308 + 4 + 24 <= feed.bottom - feed.top, "button and menu fit in the feed together");
	assert.deepEqual(top.parentNode.scrolled, { block: "nearest" }, "its button, if partly out of view, comes into view as it opens");
	assert.equal(menu(473, 608, false).parentNode.scrolled, null, "not on a redraw: the pilot may scroll away");
	assert.equal(menu(300, 72).style.maxHeight, "308px", "a short menu is as tall as it is");
	// With the cap, the bottom thread's menu fits above its button once the feed scrolls up a little (the scroll-up
	// branch of menuUp), rather than hanging below the feed's end.
	scrollTop = 800;
	assert.equal(menu(500, 608).className, "menu up");
	scrollTop = 0;
	// A redraw makes a new menu every few seconds: it keeps where the pilot scrolled it; a new opening starts at its top.
	const first = menu(473, 608);
	first.scrollTop = 150;
	first.onscroll!();
	assert.equal(menu(473, 608, false).scrollTop, 150, "a redraw keeps the menu's scroll");
	assert.equal(menu(473, 608).scrollTop, 0, "opened again: at its top");
});

test("page's Actions menu takes the focus once placed, without scrolling the feed: its button stays in view", () => {
	const html = page("n", "KEY");
	assert.ok(!html.includes("live[actionsFocus].focus();"), "no plain focus that centres the item");
	const dom = fakeDom();
	const frames: (() => void)[] = [];
	const log: string[] = [];
	const S = { actions: "t1", brij: {}, parking: {}, threads: { t1: { state: "open" } } };
	const deps = (focus: number): Record<string, unknown> => ({
		S, el: dom.el, katyName: () => "Katy", openRecommendation: () => null, clock: () => "9:00", tomorrowAt9: () => new Date(), stale: () => false, threadAct() {}, askHelp() {}, requestClose() {},
		Fold: { set() {} }, parkThread() {}, isParked: () => false, isSnoozed: () => false,
		requestAnimationFrame: (f: () => void) => frames.push(f), renderFeed() {}, refocusActions() {}, placeMenu: (_m: unknown, scroll: boolean) => log.push(`place ${scroll}`), actionsShown: null, actionsFocus: focus, document: dom.document,
	});
	const open = (focus: number) => {
		const d = deps(focus);
		const menu = new Function(...Object.keys(d), `${html.slice(html.indexOf("function actionsMenu(t, checking)"), html.indexOf("var actionsFocus = -1;"))}; return actionsMenu;`)(...Object.values(d)) as (t: unknown, checking: boolean) => FakeEl;
		const m = menu({ id: "t1", state: "open", messages: [] }, false).childNodes[1]! as FakeEl & { isConnected: boolean };
		m.isConnected = true;
		for (const x of m.childNodes as (Omit<FakeEl, "focus"> & { focus: (o: unknown) => void; scrollIntoView?: (o: unknown) => void })[]) {
			const key = x.attrs["data-action"];
			x.focus = (o: unknown) => log.push(`focus ${key} ${JSON.stringify(o)}`);
			x.scrollIntoView = (o: unknown) => log.push(`show ${key} ${JSON.stringify(o)}`);
		}
		log.length = 0;
		frames.splice(0).forEach((f) => f());
		return log.slice();
	};
	assert.deepEqual(open(0), ['focus status {"preventScroll":true}', "place true", 'show status {"block":"nearest"}'], "clicked open: the first item, after nothing scrolled");
	assert.deepEqual(open(-2), ['focus drop {"preventScroll":true}', "place true", 'show drop {"block":"nearest"}'], "ArrowUp: the last item, the menu scrolled to it");
	assert.deepEqual(open(-1), ["place true"], "a redraw (no focus asked for): placed only");
});

// A destructive action needs a confirm or undo: Delete no longer sits beside Reopen.
test("page's closed thread offers Reopen on its bar and Delete in its menu, after a confirm", () => {
	const html = page("n");
	const closed = html.slice(html.indexOf('} else if (t.state === "resolved") {'), html.indexOf("} else {", html.indexOf('} else if (t.state === "resolved") {')));
	assert.ok(closed.includes('"Reopen"') && !closed.includes('"Delete"'), "no Delete button on the bar");
	assert.ok(closed.includes("bar.appendChild(threadMenu(t.id, true));"), "the menu instead");
	assert.ok(html.includes('dl.setAttribute("data-testid", "thread-delete");'));
	assert.ok(html.includes('askPilot({ title: "Delete this closed thread?", text: "It goes from the chat and the saved state for good.", yes: "Delete", danger: true }).then(function (yes) { if (yes) act("/api/delete", { thread: id }); });'), "asks first, in the page");
});

// A filled recommended option read as already picked.
test("page's recommended option is outlined and tagged, not filled", () => {
	const html = page("n");
	const box = html.slice(html.indexOf("function optionsBox(o) {"), html.indexOf("function proposalStatus(p) {"));
	assert.ok(!box.includes('"primary"'), "no filled button among the options");
	assert.ok(html.includes(".options button.rec{border-color:var(--accent)}.options button.rec.picked{border-color:var(--ok)}"), "picked, it looks like any picked one");
});

/** The page's option buttons and folded thread line, run against the fake DOM. */
function decides(S: Record<string, unknown>, over: { document?: Record<string, unknown>; [dep: string]: unknown } = {}) {
	const { document: doc, ...rest } = over;
	const html = page("n", "KEY");
	const cut = (from: string, to: string) => html.slice(html.indexOf(from), html.indexOf(to, html.indexOf(from)));
	const src = [THREAD_SEARCH, cut("function kindChip(k, n, answered) {", "function messageCard(m) {"), cut("function optionsBox(o) {", "// An answer katy settled"), THREAD_NAME, cut("// firstLine, threadTitleOf and threadNameOf come from THREAD_NAME", "// An approval note's live line")].join("\n");
	const dom = fakeDom();
	const asked: unknown[] = [];
	const deps: Record<string, unknown> = {
		S, el: dom.el, document: { ...dom.document, createElement: (tag: string) => dom.el(tag), createTextNode: (text: string) => dom.el("#text", "", text), ...doc }, stale: () => false, APPROVER: "KEY", notify: () => {}, clock: (t: string) => t, katyName: () => "katy", settledNote: () => dom.el("span"),
		api: (path: string, body: unknown) => { asked.push([path, body]); return new Promise(() => {}); },
		activeAt: () => "2026-12-10T16:41:00.000Z", Fold: { since: () => null, set: () => {} }, stateChip: () => dom.el("span"), isNew: () => false, askedBadge: () => dom.el("span"), seen: () => {}, holdOn: () => {}, renderFeed: () => {}, refocus: () => {}, isParked: () => false, isSnoozed: () => false, parkChip: () => dom.el("span", "parkchip", "Parked"), threadList: () => [],
		...rest,
	};
	const fns = new Function(...Object.keys(deps), `${src}; return { optionsBox, foldedLine };`)(...Object.values(deps)) as { optionsBox: (o: unknown) => FakeEl; foldedLine: (t: unknown) => FakeEl };
	return { ...fns, asked };
}
const buttonsOf = (box: FakeEl) => box.childNodes.filter((n) => n.tagName === "BUTTON");
const optionsOf = (id: string, state = "pending") => ({ id, items: [{ key: `${id}-a`, label: "A" }, { key: `${id}-b`, label: "B" }], recommended: null, state, chosen: null, decidedAt: null });

// brij#101: a second open Decide in a thread spent the first one's buttons, though katy still held it open.
test("page: two open questions in a thread are both clickable; a click on one leaves the other live; an expired one is spent", () => {
	const d = decides({ decisions: [] });
	const [older, newer] = [d.optionsBox(optionsOf("qa")), d.optionsBox(optionsOf("qb"))];
	assert.deepEqual([...buttonsOf(older!), ...buttonsOf(newer!)].map((b) => b.disabled), [false, false, false, false], "both live");
	buttonsOf(newer!)[0]!.onclick!();
	assert.deepEqual(d.asked, [["/api/choose", { options: "qb", choice: "qb-a", key: "KEY" }]]);
	assert.deepEqual(buttonsOf(newer!).map((b) => b.disabled), [true, true], "the clicked one waits for katy");
	assert.deepEqual(buttonsOf(older!).map((b) => b.disabled), [false, false], "the other stays live");
	const expired = d.optionsBox(optionsOf("qc", "expired"));
	assert.deepEqual(buttonsOf(expired).map((b) => b.disabled), [true, true], "an expired one's buttons are spent");
	assert.ok(expired.textContent.includes("Expired: ask katy again"));
	assert.ok(!expired.textContent.includes("Replaced"), "never 'replaced by newer options'");
});

test("page: a folded thread's chip counts its open Decides (\"2 decisions\"); one reads Decide, none falls back to the latest kind", () => {
	const msg = (id: string, kind?: string) => ({ id, from: kind ? "session" : "pilot", text: id, replies: [], ...(kind ? { kind } : {}) });
	const t = { id: "T", messages: [msg("hi"), msg("qa", "decide"), msg("qb", "decide")] };
	const chip = (decisions: unknown[]) => decides({ decisions, closed: {} }).foldedLine(t).childNodes.find((n) => n.className.startsWith("kind "))?.textContent;
	assert.equal(chip([{ id: "qa", thread: "T" }, { id: "qb", thread: "T" }]), "2 decisions");
	assert.equal(chip([{ id: "qb", thread: "T" }, { id: "x", thread: "U" }]), "Decide", "one open here; another thread's don't count");
	assert.equal(chip([]), "Decide", "no open Decide: the latest kind, as before");
	// brij#44: answered Decides ask nothing, so the line falls back to the latest kind that still asks.
	const answered = { id: "T", messages: [msg("hi"), { ...msg("lk", "look") }, { ...msg("qa", "decide"), answered: { choice: "A" } }] };
	assert.equal(decides({ decisions: [], closed: {} }).foldedLine(answered).childNodes.find((n) => n.className.startsWith("kind "))?.textContent, "Look");
});

// Search: the pilot was told a PR needed their approval but couldn't find the thread; a number typed in the Comms
// header's box finds every thread that mentions it.
const search = new Function(`${THREAD_SEARCH}; return { threadMatches, matchSnippet };`)() as {
	threadMatches: (t: unknown, info: unknown, decisions: unknown, q: string) => boolean;
	matchSnippet: (t: unknown, info: unknown, decisions: unknown, q: string, shown: string) => string;
};
const searchThreads = {
	body: { id: "B", messages: [{ id: "b1", from: "session", text: "The merge of PR 215 needs your approval.", replies: [] }] },
	reply: { id: "R", messages: [{ id: "r1", from: "pilot", text: "status?", replies: [{ id: "r2", text: "Waiting on katy 215 to land" }] }] },
	option: { id: "O", messages: [{ id: "o1", from: "session", text: "Which first?", options: { id: "q", items: [{ key: "a", label: "Merge #215" }, { key: "b", label: "Hold" }], state: "pending" }, replies: [] }] },
	replyOption: { id: "P", messages: [{ id: "p1", from: "pilot", text: "go", replies: [{ id: "p2", text: "Pick one", options: { id: "q2", items: [{ key: "a", label: "Ship it", hint: "lands 215 now" }], state: "pending" } }] }] },
	titled: { id: "T", messages: [{ id: "t1", from: "session", title: "Review 215 before Friday", text: "details", replies: [] }] },
	other: { id: "X", messages: [{ id: "x1", from: "pilot", text: "Nothing to see", replies: [] }] },
};

test("page: thread search matches a message body, a reply, a card option's label or hint, and a title, case-insensitive", () => {
	const hit = (t: unknown, q: string, info?: unknown, decisions?: unknown) => search.threadMatches(t, info, decisions ?? [], q);
	assert.equal(hit(searchThreads.body, "215"), true, "a message body: PR 215");
	assert.equal(hit(searchThreads.reply, "215"), true, "a reply: katy 215");
	assert.equal(hit(searchThreads.option, "215"), true, "a card's option label");
	assert.equal(hit(searchThreads.option, "hold"), true, "case-insensitive");
	assert.equal(hit(searchThreads.replyOption, "LANDS 215"), true, "an option's hint, on a reply's card");
	assert.equal(hit(searchThreads.titled, "review 215"), true, "the title");
	assert.equal(hit(searchThreads.other, "215", { title: "Ship 215" }), true, "katy's thread title (katy:thread)");
	assert.equal(hit(searchThreads.other, "215", { feat: { id: "f", name: "fix-215" } }), true, "its feat's name");
	assert.equal(hit(searchThreads.other, "215", undefined, [{ thread: "X", text: "Approve 215?" }, { thread: "Y", text: "nope" }]), true, "its open Decide's question");
	assert.equal(hit(searchThreads.other, "215", undefined, [{ thread: "Y", text: "Approve 215?" }]), false, "another thread's Decide doesn't count");
	assert.equal(hit(searchThreads.other, "215"), false, "no match");
	assert.equal(hit(searchThreads.other, "  "), true, "an empty or blank query filters nothing");
	assert.equal(hit(searchThreads.body, " 215 "), true, "the query is trimmed");
	assert.equal(hit(searchThreads.body, "<b>"), false, "text, not markup");
});

// A cache keyed on a thread's counts and title kept an edited message matching its old text.
test("page: thread search follows an edited message's text, its counts and title unchanged", () => {
	const t = { id: "E", messages: [{ id: "e1", from: "pilot", title: "Plan", text: "Draft for PR 215", replies: [{ id: "e2", text: "ok" }] }] };
	assert.equal(search.threadMatches(t, undefined, [], "215"), true, "before the edit: its old text");
	t.messages[0]!.text = "Draft for PR 216";
	assert.equal(search.threadMatches(t, undefined, [], "215"), false, "the old text no longer matches");
	assert.equal(search.threadMatches(t, undefined, [], "216"), true, "the new text does");
	t.messages[0]!.replies[0]!.text = "ok, 217";
	assert.equal(search.threadMatches(t, undefined, [], "217"), true, "an edited reply too");
});

test("page: a folded thread under a search marks the match in its gist, or shows the words around a match its gist hasn't", () => {
	const fold = (t: unknown, q: string) => decides({ decisions: [], closed: {}, threads: {}, search: q }).foldedLine(t).childNodes.find((n) => n.className === "gist")!;
	const marks = (n: FakeEl): string[] => [...(n.tagName === "MARK" ? [n.textContent] : []), ...n.childNodes.flatMap(marks)];
	const titled = fold(searchThreads.titled, "215");
	assert.equal(titled.textContent, "Review 215 before Friday", "the gist reads as before");
	assert.deepEqual(marks(titled), ["215"], "the match is marked");
	const body = fold({ id: "B2", messages: [{ id: "x", from: "pilot", text: "Merge it", replies: [{ id: "y", text: "The merge of PR 215 needs your approval, and then the rest of this long reply goes on." }] }] }, "pr 215");
	const snip = body.childNodes.find((n) => n.attrs["data-testid"] === "search-snippet")!;
	assert.ok(snip, "the gist hasn't it: a snippet follows");
	assert.equal(snip.textContent, " — The merge of PR 215 needs your approval, and then…", "the words around it, cut with an ellipsis");
	assert.deepEqual(marks(body), ["PR 215"], "marked as written, matched case-insensitive");
	const off = fold(searchThreads.titled, "");
	assert.deepEqual([off.textContent, off.childNodes.length], ["Review 215 before Friday", 0], "no search: the plain gist, as before");
	assert.equal(search.matchSnippet(searchThreads.titled, undefined, [], "215", "Review 215 before Friday"), "", "the gist has it: no snippet");
	const md = { id: "M", messages: [{ id: "m", from: "session", text: "1 Decide waiting on you in **health-page** and `x`", replies: [] }] };
	assert.equal(search.matchSnippet(md, undefined, [], "health", "Morning"), "…iting on you in health-page and x", "markdown's marks out; little before the match, so the row shows it");
	assert.equal(search.matchSnippet(md, undefined, [], "**health", "Morning"), "…iting on you in **health-page** and `x`", "a query with the marks still finds it");
});

// A query with doubled whitespace, a tab or an nbsp threw in matchSnippet (the excerpt's whitespace collapsed, the
// query's not, so no range) and blanked the feed.
test("page: a search with doubled whitespace, a tab or an nbsp finds its snippet and marks it, never throws", () => {
	const fold = (t: unknown, q: string) => decides({ decisions: [], closed: {}, threads: {}, search: q }).foldedLine(t).childNodes.find((n) => n.className === "gist")!;
	const marks = (n: FakeEl): string[] => [...(n.tagName === "MARK" ? [n.textContent] : []), ...n.childNodes.flatMap(marks)];
	const t = (text: string) => ({ id: "W-" + JSON.stringify(text), messages: [{ id: "w1", from: "pilot", text: "Merge it", replies: [{ id: "w2", text }] }] });
	for (const [q, text, why] of [
		["PR  215", "The merge of PR  215 needs your approval.", "two spaces"],
		["PR\t215", "The merge of PR\t215 needs your approval.", "a tab"],
		["PR\u00a0215", "The merge of PR\u00a0215 needs your approval.", "an nbsp"],
	]) {
		assert.equal(search.threadMatches(t(text!), undefined, [], q!), true, `${why}: it matches`);
		assert.equal(search.matchSnippet(t(text!), undefined, [], q!, "Merge it"), "The merge of PR 215 needs your approval.", `${why}: the snippet, its whitespace collapsed`);
		const gist = fold(t(text!), q!);
		const snip = gist.childNodes.find((n) => n.attrs["data-testid"] === "search-snippet")!;
		assert.ok(snip, `${why}: a snippet follows the gist`);
		assert.deepEqual(marks(snip), ["PR 215"], `${why}: the match in it is marked`);
	}
});

test("page: under a search, opening a folded thread scrolls its first marked match into view, after the redraw", () => {
	const steps: unknown[] = [];
	const open = (search: string, mark: boolean) => {
		steps.length = 0;
		const document = {
			querySelector: (sel: string) => { steps.push(["find", sel]); return mark ? { scrollIntoView: (o: unknown) => steps.push(["scroll", o]) } : null; },
		};
		const d = decides({ decisions: [], closed: {}, threads: {}, search }, { renderFeed: () => steps.push("redraw"), refocus: () => {}, document });
		d.foldedLine({ id: "L", messages: [{ id: "l1", from: "pilot", text: "Merge it", replies: [{ id: "l2", text: "PR 215 is ready" }] }] }).onclick!();
	};
	open("215", true);
	assert.deepEqual(steps, ["redraw", ["find", '[data-thread="L"] .msg .text mark'], ["scroll", { block: "center" }]], "the redraw first, then the first match in that thread, centred");
	open("215", false);
	assert.deepEqual(steps, ["redraw", ["find", '[data-thread="L"] .msg .text mark']], "no mark in its cards (a title's match): it stays where it opened");
	open("", true);
	assert.deepEqual(steps, ["redraw"], "no search: no scroll, as before");
});

test("page: the search box replaces the Comms subheader, counts its matches, says when none match, Esc clears it and / focuses it", () => {
	const html = page("n");
	const head = html.match(/<div id="commshead"[^\n]*<\/div>/)![0];
	assert.ok(!head.includes("threads, Decides and approvals"), "the subheader's words make room for it");
	assert.ok(head.includes('<input type="search" id="tsearch" data-testid="thread-search" placeholder="Search threads (/)" aria-label="Search threads: titles, messages and Decide options"'), "a labelled search box in the header");
	assert.ok(head.includes('<span id="tsearchn" data-testid="search-count" aria-live="polite" hidden></span>'), "its count, said politely");
	assert.ok(html.includes("var list = threadList().filter(inEffort).filter(shownInSearch);"), "it narrows the effort-filtered threads, so groups and filters still apply");
	assert.ok(html.includes("renderSearchCount(shown.filter(inSearch).length, hiddenParked.filter(inSearch).length);"), "the count is the matches shown in this tab");
	assert.ok(html.includes('se.setAttribute("data-testid", "search-empty");') && html.includes('"No " + sv + " threads match \\u201c" + S.search.trim() + "\\u201d"'), "an empty result says so");
	// The count, against a fake.
	const count = { hidden: true, textContent: "" };
	const S = { search: "" };
	const renderSearchCount = new Function("S", "$", `${THREAD_SEARCH}${html.slice(html.indexOf("function searching()"), html.indexOf("function foldedLine(t)"))}; return renderSearchCount;`)(S, () => count) as (n: number) => void;
	renderSearchCount(3);
	assert.deepEqual([count.hidden, count.textContent], [true, ""], "no search: no count");
	S.search = "215";
	renderSearchCount(1);
	assert.deepEqual([count.hidden, count.textContent], [false, "1 match"]);
	renderSearchCount(0);
	assert.equal(count.textContent, "0 matches");
	// The keys: Esc in the box clears it, then leaves it; / anywhere but a box focuses it.
	const src = html.slice(html.indexOf('$("tsearch").addEventListener("input"'), html.indexOf("function up() {"));
	const on: Record<string, (ev: unknown) => void> = {};
	const box = { value: "215", focused: 0, selected: 0, blurred: 0, addEventListener(k: string, f: (ev: unknown) => void) { on[k] = f; }, focus() { this.focused++; }, select() { this.selected++; }, blur() { this.blurred++; } };
	let doc: ((ev: unknown) => void) | null = null;
	const set: string[] = [];
	new Function("$", "document", "searchSoon", "searchNow", src)(() => box, { addEventListener: (_k: string, f: (ev: unknown) => void) => { doc = f; } }, (q: string) => set.push(`soon:${q}`), (q: string) => set.push(`now:${q}`));
	on.input!({ isComposing: true });
	assert.deepEqual(set, [], "mid-composition (an IME), no search yet");
	on.compositionend!({});
	on.input!({});
	assert.deepEqual(set, ["soon:215", "soon:215"], "typing filters after a pause; so does a composition's end");
	set.length = 0;
	let prevented = 0, stopped = 0;
	const key = (k: string, target: unknown = {}) => ({ key: k, target, preventDefault: () => prevented++, stopPropagation: () => stopped++ });
	on.keydown!({ ...key("Escape"), isComposing: true });
	assert.deepEqual([box.value, set, prevented], ["215", [], 0], "Esc mid-composition is the IME's");
	on.keydown!(key("Escape"));
	assert.deepEqual([box.value, set, prevented, stopped], ["", ["now:"], 1, 1], "Esc clears it and refilters at once, without closing a menu behind it");
	on.keydown!(key("Escape"));
	assert.deepEqual([box.blurred, set.length], [1, 1], "Esc in an empty box leaves it");
	on.keydown!(key("a"));
	assert.equal(set.length, 1, "other keys are the input's");
	doc!(key("/", { tagName: "BUTTON" }));
	assert.deepEqual([box.focused, box.selected], [1, 1], "/ jumps to the box, its text selected");
	for (const tagName of ["TEXTAREA", "INPUT", "SELECT"]) doc!(key("/", { tagName }));
	doc!(key("/", { tagName: "DIV", isContentEditable: true }));
	doc!({ ...key("/", { tagName: "BUTTON" }), ctrlKey: true });
	assert.equal(box.focused, 1, "not while typing in a box, nor with a modifier");
});

test("page: search marks land on the match where lowercasing grows a character (İ), and in an expanded card's text", () => {
	const dom = fakeDom();
	const fns = new Function("document", `${THREAD_SEARCH}; return { matchRanges, markMatches, threadMatches };`)({ createElement: (tag: string) => dom.el(tag), createTextNode: (text: string) => dom.el("#text", "", text) }) as {
		matchRanges: (text: string, q: string) => number[][]; markMatches: (text: string, q: string) => FakeEl; threadMatches: (t: unknown, info: unknown, d: unknown, q: string) => boolean;
	};
	const text = "İstanbul İzmir PR 215";
	assert.equal("İ".toLowerCase().length, 2, "the case this guards: one character, two lowercased");
	assert.deepEqual(fns.matchRanges(text, "215"), [[18, 21]], "the offsets are the original text's");
	const marks = (n: FakeEl): string[] => [...(n.tagName === "MARK" ? [n.textContent] : []), ...n.childNodes.flatMap(marks)];
	assert.deepEqual(marks(fns.markMatches(text, "215")), ["215"], "the mark is on 215, not shifted onto \"15\"");
	assert.deepEqual(marks(fns.markMatches(text, "İZMIR")), ["İzmir"], "a match that starts on the grown character takes it whole");
	assert.deepEqual(marks(fns.markMatches(text, "zmir pr")), ["zmir PR"], "one right after it lands right too");
	assert.equal(fns.markMatches(text, "pr 215").textContent, text, "the text reads the same, marks and all");
	assert.deepEqual(marks(fns.markMatches("a215b215", "215")), ["215", "215"], "every match");
	assert.equal(fns.threadMatches({ id: "I", messages: [{ text, replies: [] }] }, undefined, [], "İZMIR"), true);
	const html = page("n");
	assert.ok(html.includes('if (searching()) Array.prototype.forEach.call(feed.querySelectorAll(".msg .text"), function (n) { markIn(n, S.search); });'), "an expanded card's text is marked too");
});

test("page: typing waits for a pause before it searches; clearing it puts the feed back where the pilot was", () => {
	const html = page("n");
	const block = html.slice(html.indexOf("function searching()"), html.indexOf("function renderSearchCount("));
	let pending: (() => void) | null = null;
	const feed = { scrollTop: 300, scrollHeight: 2000, clientHeight: 500 };
	const box = { value: "" };
	const S = { search: "", threads: {}, decisions: [], outbox: [] };
	let renders = 0;
	// renderFeed's scroll, as far as this needs: a search goes to the bottom (toBottomNext), else it keeps the view.
	const draw = () => { renders++; if (f.toBottom()) feed.scrollTop = feed.scrollHeight - feed.clientHeight; };
	const f = new Function("S", "$", "renderFeed", "setTimeout", "clearTimeout",
		`${THREAD_SEARCH}var follow = false, toBottomNext = false, atBottomLast = false; function below(feed) { return Math.max(0, feed.scrollHeight - feed.scrollTop - feed.clientHeight); } function setScroll(feed, top) { feed.scrollTop = top; }
		${block}; return { searchSoon: searchSoon, searchNow: searchNow, clearSearch: clearSearch, toBottom: function () { var b = toBottomNext; toBottomNext = false; return b; }, follow: function (v) { if (v !== undefined) follow = v; return follow; } };`,
	)(S, (id: string) => (id === "feed" ? feed : id === "tsearch" ? box : null), () => draw(), (fn: () => void) => { pending = fn; return 1; }, () => { pending = null; }) as {
		searchSoon: (q: string) => void; searchNow: (q: string) => void; clearSearch: () => void; toBottom: () => boolean; follow: (v?: boolean) => boolean;
	};
	f.searchSoon("2");
	f.searchSoon("21");
	f.searchSoon("215");
	assert.deepEqual([S.search, renders], ["", 0], "nothing while the pilot types");
	pending!();
	assert.deepEqual([S.search, renders, feed.scrollTop], ["215", 1, 1500], "one search after the pause, at the newest matches");
	f.searchNow("");
	assert.deepEqual([S.search, renders, feed.scrollTop, f.follow()], ["", 2, 300, false], "cleared: back where the pilot was reading, not the bottom");
	f.follow(true);
	feed.scrollTop = 1500;
	f.searchNow("x");
	feed.scrollTop = 0;
	f.searchNow("");
	assert.equal(feed.scrollTop, 1500, "a pilot who was following goes back to the bottom");
	f.searchSoon("y");
	box.value = "y";
	f.clearSearch();
	assert.deepEqual([pending, S.search, box.value], [null, "", ""], "clearSearch drops a pending search too, and empties the box");
});

test("page: under a search, only words in matching threads count as growth, and a thread with a queued message always shows", () => {
	const html = page("n");
	const wc = html.slice(html.indexOf("function wordCount(katyOnly) {"), html.indexOf("// What a redraw does with the scroll"));
	const S: Record<string, unknown> = { search: "", threads: {}, decisions: [], outbox: [] as unknown[], messages: [] as unknown[] };
	const threads = () => {
		const by: Record<string, { id: string; messages: unknown[] }> = {};
		for (const m of S.messages as { thread: string }[]) (by[m.thread] ??= { id: m.thread, messages: [] }).messages.push(m);
		return Object.values(by);
	};
	const fns = new Function("S", "threadList", "threadOf", `${THREAD_SEARCH}${html.slice(html.indexOf("function searching()"), html.indexOf("function gistLine("))}${wc}; return { wordCount: wordCount, inSearch: inSearch, shownInSearch: shownInSearch };`)(
		S, threads, (m: { thread: string }) => m.thread,
	) as { wordCount: () => number; inSearch: (t: unknown) => boolean; shownInSearch: (t: unknown) => boolean };
	S.messages = [{ thread: "A", text: "PR 215", replies: [] }, { thread: "B", text: "other", replies: [] }];
	assert.equal(fns.wordCount(), 2, "no search: every word");
	S.search = "215";
	assert.equal(fns.wordCount(), 1, "only the matching thread's");
	(S.messages as unknown[]).push({ thread: "B", text: "more", replies: [{ text: "and more" }] });
	assert.equal(fns.wordCount(), 1, "a new message in a thread out of view is no growth");
	(S.messages as unknown[]).push({ thread: "A", text: "merged", replies: [] });
	assert.equal(fns.wordCount(), 2, "one in a matching thread is");
	S.outbox = [{ thread: "B", text: "queued" }];
	assert.equal(fns.shownInSearch({ id: "B", messages: [{ text: "other", replies: [] }] }), true, "a thread with a queued message shows whatever the search");
	assert.equal(fns.inSearch({ id: "B", messages: [{ text: "other", replies: [] }] }), false, "but it is no match");
	assert.ok(html.includes('if (S.view === "open") {\n\t\tS.outbox.filter(function (q) { return !q.thread; })'), "a queued new thread shows under a search too");
});

test("page: under a search, a thread with a queued message and no match shows, but isn't in the match count, the effort note or a Sweep", () => {
	const html = page("n");
	const cut = (a: string, b: string) => html.slice(html.indexOf(a), html.indexOf(b));
	const t = (id: string, effort: string, text: string) => ({ id, state: "open", effort, at: 0, messages: [{ id: id + "1", from: "pilot", text, replies: [] }] });
	// A matches; B (here) and D (elsewhere) only have a queued message; C matches in another effort.
	const all = [t("A", "x", "PR 215"), t("B", "x", "other"), t("C", "y", "215 elsewhere"), t("D", "y", "nothing")];
	const S: Record<string, unknown> = { view: "open", search: "215", threads: {}, decisions: [], outbox: [{ thread: "B", text: "queued" }, { thread: "D", text: "queued" }] };
	const inEffort = (x: { effort: string }) => x.effort === "x";
	const inView = (x: { state: string }, v: string) => (v === "resolved" ? x.state === "resolved" : x.state !== "resolved");
	const src = `${THREAD_SEARCH}${cut("function searching()", "function gistLine(")}${cut("function hiddenCount(view)", "function renderHidden(")}${cut("var SWEPT_MS", "// What the threads weigh")}`;
	const f = new Function("S", "threadList", "inEffort", "inView", "byActivity", "localStorage", "location", "inFeed", `${src}; return { inSearch, shownInSearch, hiddenCount, sweepScope };`)(
		S, () => all, inEffort, inView, () => 0, fakeStorage(), { port: "1" }, inView,
	) as { inSearch: (t: unknown) => boolean; shownInSearch: (t: unknown) => boolean; hiddenCount: (v: string) => number; sweepScope: () => { id: string }[] };
	const shown = all.filter(inEffort).filter(f.shownInSearch);
	assert.deepEqual(shown.map((x) => x.id), ["A", "B"], "the queued thread shows beside the match");
	assert.ok(html.includes("renderSearchCount(shown.filter(inSearch).length, hiddenParked.filter(inSearch).length);"), "the box counts real matches only");
	assert.equal(shown.filter(f.inSearch).length, 1, "one match, not two");
	assert.equal(f.hiddenCount("open"), 1, "the note counts the match in another effort, not its queued thread");
	assert.deepEqual(f.sweepScope().map((x) => x.id), ["A"], "a Sweep sends the match only");
	S.search = "";
	assert.deepEqual([all.filter(inEffort).filter(f.inSearch).length, f.hiddenCount("open"), f.sweepScope().length], [2, 2, 2], "no search: every thread counts");
});

test("page: a new thread sent from the composer clears the search first, so it shows; a reply leaves the search alone", () => {
	const c = countdown({ searching: true });
	c.enter();
	c.wait(10_000);
	assert.deepEqual(c.log, ["clear", "redraw", "send:new"]);
	const r = countdown({ searching: true });
	r.sendText(r.text, "T", true);
	assert.deepEqual([r.log, r.S.lastReply], [["send:T", "close:T"], "T"], "a reply stays in its matching thread; its tab closes once sent, Esc still able to bring it back (brij#160)");
	const off = countdown();
	off.enter();
	off.wait(10_000);
	assert.deepEqual(off.log, ["send:new"], "no search: nothing to clear");
});

// Hire and Fire: the pilot can hire a new agent and fire idle ones from /katy.
test("/katy offers Hire with a suggested name, and Fire on idle cards while more than one agent is left; both go through brij's page", () => {
	const agent = (name: string, busy: boolean) => ({ name, busy, worktree: null, branch: null, repo: null, pr: null, external: false, since: null, activeAt: null, feat: null, dive: null });
	const html = katyPage({ why: null, agents: [agent("milo-hart", true), agent("ada-voss", false), agent("bo-reed", false)] }, 0, "n");
	assert.ok(html.includes('<form class="hire" id="hire" data-testid="katy-hire" novalidate>'), "the script checks the name, so its message shows");
	const sugg = (names: string[]) => katyPage({ why: null, agents: names.map((n) => agent(n, false)) }).match(/id="hirename" name="name" value="([^"]*)"/)![1];
	assert.equal(sugg(["ada-voss", "bo-reed"]), sugg(["ada-voss", "bo-reed"]), "the same roster suggests the same name, so a reload doesn't change it");
	const value = html.match(/id="hirename" name="name" value="([^"]*)"/)![1]!;
	assert.match(value, /^[a-z]+-[a-z]+$/, "a first-last suggestion");
	assert.ok(!["milo-hart", "ada-voss", "bo-reed"].includes(value), "not one already on the roster");
	const fires = [...html.matchAll(/data-testid="katy-fire" data-fire="([^"]+)"/g)].map((m) => m[1]);
	assert.deepEqual(fires, ["ada-voss", "bo-reed"], "idle ones only");
	assert.ok(html.includes("3 agents, 1 busy: katy runs up to 3 at once (hiring adds one, firing takes one off)."), "the roster's length is katy's limit");
	const last = katyPage({ why: null, agents: [agent("ada-voss", false)] });
	assert.ok(!last.includes('data-testid="katy-fire"'), "never the last one");
	assert.ok(katyPage({ why: null, agents: [] }).includes('data-testid="katy-hire"'), "an empty roster can hire");
	assert.ok(!katyPage({ agents: null, why: "no katy" }).includes('data-testid="katy-hire"'), "no katy: nothing to hire with");
	assert.equal(suggestName(["ada-voss"], () => 0), "ada-hart", "a taken pick is skipped");
	// The script: through the parent's brijHire and brijFire only; standalone, the controls hide.
	assert.ok(KATY_JS.includes('typeof window.parent.brijHire === "function"') && KATY_JS.includes("host.brijHire(name)") && KATY_JS.includes("host.brijFire(name)"));
	assert.ok(KATY_JS.includes('askPilot({ title: "Fire " + name + "?"') && KATY_JS.includes("if (!yes || busy) return;"), "Fire asks first, in the page");
	assert.ok(!KATY_JS.includes("fetch(") && !KATY_JS.includes("APPROVER"), "no request of its own, no key");
	assert.doesNotThrow(() => new Function(KATY_JS));
	// brij's page: page-only posts with the approver key.
	const p = page("n", "KEY");
	const ros = p.slice(p.indexOf("function roster(path, name, verb) {"), p.indexOf("window.brijHire"));
	assert.ok(ros.includes('notify((r.body && r.body.error) || "refused");'), "a refusal toasts too");
	assert.ok(p.includes('return api(path, { name: name, key: APPROVER })') && p.includes('window.brijHire = function (name) { return roster("/api/hire", String(name || ""), "Hired"); };') && p.includes('window.brijFire = function (name) { return roster("/api/fire", String(name || ""), "Fired"); };'));
});

test("/katy's script: standalone it hides Hire and Fire; in brij's frame Hire calls the page and reloads, a refusal shows katy's reason", async () => {
	type El = { hidden?: boolean; disabled?: boolean; value?: string; defaultValue?: string; className?: string; textContent?: string; attrs: Record<string, string>; on: Record<string, (ev?: unknown) => void>; addEventListener: (e: string, f: (ev?: unknown) => void) => void; getAttribute: (k: string) => string | null };
	const mk = (attrs: Record<string, string> = {}): El => ({ attrs, on: {}, addEventListener(e, f) { this.on[e] = f; }, getAttribute(k) { return this.attrs[k] ?? null; } });
	const run = (parent: unknown) => {
		const els: Record<string, El> = { hire: mk(), hirename: { ...mk({ pattern: "^[a-z][a-z0-9]*(-[a-z0-9]+)+$" }), value: "ada-voss", defaultValue: "ada-voss" }, hiresay: { ...mk(), textContent: "" }, standalone: { ...mk(), hidden: true } };
		const fire = mk({ "data-fire": "ada-voss" });
		let reloads = 0;
		const confirms: string[] = [];
		const location = { origin: "http://localhost:1", reload: () => reloads++ };
		const win: Record<string, unknown> = { parent: parent && { ...(parent as object), location } };
		if (parent === undefined) win.parent = win;
		const document = { getElementById: (id: string) => els[id] ?? null, querySelectorAll: () => [fire], activeElement: null as unknown };
		let tick = () => {};
		new Function("window", "document", "location", "setInterval", "askPilot", KATY_JS)(win, document, location, (f: () => void, ms: number) => void (ms === KATY_RELOAD_MS && (tick = f)), (o: { title: string; text: string }) => (confirms.push(`${o.title} ${o.text}`), Promise.resolve(true)));
		return { els, fire, document, tick: () => tick(), reloads: () => reloads, confirms };
	};
	const lone = run(undefined);
	assert.deepEqual([lone.els.hire!.hidden, lone.fire.hidden, lone.els.standalone!.hidden], [true, true, false], "standalone: no controls, and it says where they are");
	const calls: string[] = [];
	let answer: { ok: boolean; error?: string } = { ok: true };
	const host = { brijHire: (n: string) => (calls.push(`hire ${n}`), Promise.resolve(answer)), brijFire: (n: string) => (calls.push(`fire ${n}`), Promise.resolve(answer)) };
	const framed = run(host);
	framed.tick();
	assert.equal(framed.reloads(), 1, "idle: the 10 s reload runs");
	framed.document.activeElement = framed.els.hirename;
	framed.tick();
	framed.document.activeElement = null;
	framed.els.hirename!.value = "cy-mo";
	framed.tick();
	assert.equal(framed.reloads(), 1, "not while the pilot types a name, nor once they've changed it");
	framed.els.hirename!.value = "Not A Name";
	framed.els.hire!.on.submit!({ preventDefault() {} });
	assert.match(framed.els.hiresay!.textContent!, /first-last/, "brij's own message for a bad name");
	assert.deepEqual(calls, []);
	framed.els.hiresay!.textContent = "";
	framed.els.hirename!.value = " Cy-Moss ";
	framed.els.hire!.on.submit!({ preventDefault() {} });
	await new Promise((r) => setTimeout(r, 0));
	assert.deepEqual(calls, ["hire cy-moss"]);
	assert.equal(framed.reloads(), 2, "done: the frame reloads");
	answer = { ok: false, error: "The roster keeps at least one subagent." };
	framed.fire.on.click!();
	await new Promise((r) => setTimeout(r, 0));
	assert.deepEqual(calls, ["hire cy-moss", "fire ada-voss"]);
	assert.match(framed.confirms[0]!, /^Fire ada-voss\?/);
	assert.equal(framed.els.hiresay!.textContent, "The roster keeps at least one subagent.", "katy's reason, shown");
	framed.els.hirename!.value = framed.els.hirename!.defaultValue!;
	framed.tick();
	assert.equal(framed.reloads(), 2, "and kept: no reload while it shows");
	const old = run({});
	assert.match(old.els.standalone!.textContent ?? "", /Reload brij/, "framed by a brij page from before Hire: reload it");
});

// Each /katy load asks katy:status, which is costly: a /katy no one can see never reloads.
test("/katy's script doesn't reload while hidden (its tab, or brij's frame), every 60 s while shown, and at once when its tab shows after a skipped tick", () => {
	const run = (opts: { visibility: string; rects: number }) => {
		let tick = () => {};
		let every = 0;
		let reloads = 0;
		const on: Record<string, () => void> = {};
		const location = { origin: "http://localhost:1", reload: () => reloads++ };
		const frameElement = { getClientRects: () => ({ length: opts.rects }) };
		const win = { parent: { location, brijHire() {}, brijFire() {} }, frameElement };
		const document = {
			getElementById: () => null,
			querySelectorAll: () => [],
			activeElement: null,
			get visibilityState() { return opts.visibility; },
			addEventListener: (e: string, f: () => void) => { on[e] = f; },
		};
		new Function("window", "document", "location", "setInterval", "askPilot", KATY_JS)(win, document, location, (f: () => void, ms: number) => { if (ms !== KATY_AGE_TICK_MS) { tick = f; every = ms; } }, () => Promise.resolve(true));
		return { tick: () => tick(), every: () => every, reloads: () => reloads, show: () => on.visibilitychange?.() };
	};
	const shown = { visibility: "visible", rects: 1 };
	const frame = run(shown);
	assert.equal(frame.every(), 60_000, "every 60 s");
	frame.tick();
	assert.equal(frame.reloads(), 1, "shown and idle: it reloads");
	frame.show();
	assert.equal(frame.reloads(), 1, "no tick skipped: showing again is no reload");
	const tab = { visibility: "hidden", rects: 1 };
	const hiddenTab = run(tab);
	hiddenTab.tick();
	hiddenTab.tick();
	assert.equal(hiddenTab.reloads(), 0, "its tab hidden: no reload, so no katy:status");
	tab.visibility = "visible";
	hiddenTab.show();
	assert.equal(hiddenTab.reloads(), 1, "its tab shows again after a skipped tick: it reloads then");
	const sheet = { visibility: "visible", rects: 0 };
	const hiddenFrame = run(sheet);
	hiddenFrame.tick();
	assert.equal(hiddenFrame.reloads(), 0, "brij's page hides the frame (no box): no reload");
	sheet.rects = 1;
	hiddenFrame.tick();
	assert.equal(hiddenFrame.reloads(), 1, "shown again: the next tick reloads");
});

// brij#58: one click asks katy to find work for the idle agents, in the effort the pilot is focused on.
test("/katy's Find work for idle agents: on while katy serves and a roster slot is free, else off with why; it asks through brij's page with the Focus chip's effort", () => {
	const agent = (name: string, busy: boolean) => ({ name, busy, worktree: null, branch: null, repo: null, pr: null, external: false, since: null, activeAt: null, feat: null, dive: null });
	const btn = (html: string) => html.match(/<button type="button" id="findwork"[^>]*>Find work for idle agents<\/button>/)?.[0] ?? "";
	const on = btn(katyPage({ why: null, agents: [agent("milo-hart", true), agent("ada-voss", false), agent("bo-reed", false)] }, 0, "n", null, true));
	assert.ok(on.includes('data-testid="katy-find-work"'), "the button renders");
	assert.ok(!on.includes("disabled"), "serving, two idle: on");
	assert.match(on, /title="Ask Katy to find work for the 2 idle agents, in the effort you&#39;re focused on"/);
	const offWhy = (pool: Parameters<typeof katyPage>[0], serving: boolean) => {
		const b = btn(katyPage(pool, 0, "n", null, serving));
		assert.ok(b.includes(" disabled data-off"), `off: ${b}`);
		return b.match(/title="([^"]*)"/)![1];
	};
	assert.equal(offWhy({ why: null, agents: [agent("ada-voss", false)] }, false), "Katy isn&#39;t serving brij yet");
	assert.equal(offWhy({ why: null, agents: [agent("ada-voss", true), agent("bo-reed", true)] }, true), "Every agent is busy: no free roster slot");
	assert.equal(offWhy({ why: null, agents: [] }, true), "Katy&#39;s roster is empty: hire an agent first");
	assert.equal(offWhy({ agents: null, why: "no katy" }, true), "brij couldn&#39;t read Katy&#39;s agent pool");
	const dflt = btn(katyPage({ why: null, agents: [agent("ada-voss", false)] }, 0, "n", { state: "listening", session: "s1" }));
	assert.ok(dflt && !dflt.includes("disabled"), "serving follows katy's session by default");
	assert.equal(findWorkWhy(true, { why: null, agents: [agent("ada-voss", false)] }), null);
	// The request: the first idle name, Your pick when the effort offers it, the focused effort, and the idle slots named.
	const cats = [{ key: "finish", hint: "Packed dives" }, { key: "pick", hint: "Katy chooses the most useful thing" }];
	const ask = findWorkIdle([agent("milo-hart", true), agent("ada-voss", false), agent("bo-reed", false)], "brij-polish", cats);
	assert.deepEqual(ask, { agent: "ada-voss", category: "pick", effort: "brij-polish", idle: ["ada-voss", "bo-reed"], hint: "Fill the idle roster slots: find work related to the brij-polish effort for each idle agent (ada-voss, bo-reed). Katy chooses the most useful thing" });
	const main = findWorkIdle([agent("ada-voss", false)], "hero", [{ key: "tidy", hint: "Stale docs" }]);
	assert.deepEqual(["category" in main && main.category, "effort" in main && main.effort], ["tidy", "hero"], "the hero mode offers tidy only");
	assert.ok("hint" in main && main.hint.startsWith("Fill the idle roster slots: find work on the hero's trunk (no effort)"));
	assert.ok("why" in findWorkIdle([agent("ada-voss", true)], "hero", cats), "no idle agent: nothing to ask");
	const many = findWorkIdle(Array.from({ length: 40 }, (_, i) => agent(`ada-n${i}`, false)), "hero", cats);
	assert.ok("hint" in many && many.hint.length <= 300, "within katy's hint limit");
	// The frame asks through brij's page (brijFindWork), which sends the Focus chip's effort with the approver key and opens the thread.
	assert.ok(KATY_JS.includes("host.brijFindWork(findIdem).then("));
	const p = page("n", "KEY");
	const fw = p.slice(p.indexOf("window.brijFindWork = function (idem) {"), p.indexOf("// This device's UI state"));
	assert.ok(fw.includes("var effort = katyEffort();") && fw.includes('api("/api/find-work", { effort: effort, idem: idem, key: APPROVER })'), "the focused effort, page-only");
	assert.ok(fw.includes('window.brijFindWork = function (idem) {') && fw.includes('idem = typeof idem === "string" && idem ? idem :'), "the /katy page's key, else one of its own");
	assert.ok(fw.includes("window.brijOpenThread(r.body.thread)"), "the thread katy answers in opens");
	assert.doesNotThrow(() => new Function(KATY_JS));
});

// katy-rpc 1.26.38 adds `full` on katy:agents (every roster name busy): /katy says so rather than show nothing.
test("/katy says Roster full when katy:agents says full, and, from an older katy with no full, when every agent is busy", () => {
	const agent = (name: string, busy: boolean) => ({ name, busy, worktree: null, branch: null, repo: null, pr: null, external: false, since: null, activeAt: null, feat: null, dive: null });
	const note = (pool: Parameters<typeof katyPage>[0]) => katyPage(pool, 0, "n").match(/<p class="full" data-testid="katy-full" role="status">([^<]*)<\/p>/)?.[1] ?? null;
	const allBusy = [agent("ada-voss", true), agent("bo-reed", true)];
	const oneIdle = [agent("ada-voss", true), agent("bo-reed", false)];
	const said = "Roster full: hire one or wait. Every agent is busy, so katy starts no new subagent until one is free.";
	// katy's own word wins.
	assert.equal(note({ why: null, agents: allBusy, full: true }), said);
	assert.equal(note({ why: null, agents: oneIdle, full: false }), null);
	assert.equal(note({ why: null, agents: oneIdle, full: true }), said, "katy counts holds brij can't see");
	// An older katy (no full): derived as katy does, every name busy.
	assert.equal(note({ why: null, agents: allBusy }), said);
	assert.equal(note({ why: null, agents: oneIdle }), null);
	// Nothing to be full: an empty roster has its own note, and no pool says why.
	assert.equal(note({ why: null, agents: [], full: true }), null);
	assert.equal(note({ agents: null, why: "no katy" }), null);
	assert.equal(rosterFull({ why: null, agents: allBusy, full: false }), false, "katy says not full: brij doesn't second-guess it");
	// katy's `limit`: soft still starts the subagent, nameless; hard (or unsaid) holds it back.
	const soft = "Roster full: every agent is busy; new subagents run without a roster name until one is free.";
	assert.equal(note({ why: null, agents: allBusy, full: true, limit: "soft" }), soft);
	assert.equal(note({ why: null, agents: allBusy, full: true, limit: "hard" }), said);
	assert.equal(note({ why: null, agents: oneIdle, full: false, limit: "soft" }), null);
	// It sits above the roster's count, under Hire.
	const html = katyPage({ why: null, agents: allBusy, full: true }, 0, "n");
	assert.ok(html.indexOf('data-testid="katy-hire"') < html.indexOf('data-testid="katy-full"') && html.indexOf('data-testid="katy-full"') < html.indexOf('data-testid="katy-limit"'));
});

// brij#61: a katy that takes `agents` (katy-rpc 1.26.11) is asked for every idle agent; an older one, the first, as before.
test("Find work for idle agents: every idle agent as agents for katy-rpc 1.26.11 and later, the first as agent before", () => {
	const agent = (name: string, busy: boolean) => ({ name, busy, worktree: null, branch: null, repo: null, pr: null, external: false, since: null, activeAt: null, feat: null, dive: null });
	const ask = findWorkIdle([agent("milo-hart", true), agent("ada-voss", false), agent("bo-reed", false)], "hero", [{ key: "tidy" }]);
	assert.ok(!("why" in ask));
	const who = (version: string | null) => findWorkWho(ask, supports(version, ...FIND_WORK_AGENTS));
	for (const v of ["1.26.11", "1.26.12", "1.27.0", "2.0.0"]) assert.deepEqual(who(v), { agents: ["ada-voss", "bo-reed"] }, v);
	for (const v of ["1.26.10", "1.26.0", "1.26", "1.20.0", "0.99.99", null, "", "x"]) assert.deepEqual(who(v), { agent: "ada-voss" }, String(v));
	// supports' patch is optional, so its major.minor callers read as before.
	assert.equal(supports("1.13.0", 1, 13), true);
	assert.equal(supports("1.12.9", 1, 13), false);
});

// /katy's Find work script in a stand-in frame: its elements, the auto-reload's tick, and how often it reloaded.
type FindEl = { hidden?: boolean; disabled?: boolean; title?: string; className?: string; textContent?: string; parentNode?: { title?: string }; attrs: Record<string, string>; on: Record<string, (ev?: unknown) => void>; addEventListener: (e: string, f: (ev?: unknown) => void) => void; getAttribute: (k: string) => string | null; setAttribute: (k: string, v: string) => void };
function findWorkFrame(parent: unknown) {
	const mk = (attrs: Record<string, string> = {}): FindEl => ({ attrs, on: {}, parentNode: {}, addEventListener(e, f) { this.on[e] = f; }, getAttribute(k) { return this.attrs[k] ?? null; }, setAttribute(k, v) { this.attrs[k] = v; } });
	let tick = () => {};
	let reloads = 0;
	const els: Record<string, FindEl> = { findwork: { ...mk(), disabled: false }, findsay: { ...mk(), textContent: "" } };
	const location = { origin: "http://localhost:1", reload: () => { reloads++; } };
	const win: Record<string, unknown> = { parent: parent && { ...(parent as object), location } };
	if (parent === undefined) win.parent = win;
	const document = { getElementById: (id: string) => els[id] ?? null, querySelectorAll: (q: string) => (q === "[data-fire]" ? [] : [els.findwork]), activeElement: null };
	new Function("window", "document", "location", "setInterval", "askPilot", KATY_JS)(win, document, location, (f: () => void, ms: number) => { if (ms === KATY_RELOAD_MS) tick = f; }, () => Promise.resolve(true));
	return { els, tick: () => tick(), reloads: () => reloads };
}
const settle = () => new Promise((r) => setTimeout(r, 0));

test("/katy's Find work script: framed, a click calls brij's page and says where Katy answers; standalone or an older page, it stays off", async () => {
	const lone = findWorkFrame(undefined).els;
	assert.equal(lone.findwork!.disabled, true, "standalone: off");
	assert.match(lone.findwork!.title!, /left frame/);
	const old = findWorkFrame({ brijHire: () => Promise.resolve({ ok: true }) }).els;
	assert.deepEqual([old.findwork!.disabled, /Reload brij/.test(old.findwork!.title!)], [true, true], "a brij page from before the button: reload it");
	let calls = 0;
	let answer: Record<string, unknown> = { ok: false, error: "Every agent is busy: no free roster slot" };
	const { els } = findWorkFrame({ brijHire: () => Promise.resolve({ ok: true }), brijFindWork: () => (calls++, Promise.resolve(answer)) });
	assert.equal(els.findwork!.disabled, false);
	els.findwork!.on.click!();
	await settle();
	assert.deepEqual([els.findsay!.className, els.findsay!.textContent], ["say err", "Every agent is busy: no free roster slot"], "katy's or brij's reason, shown");
	assert.equal(els.findwork!.disabled, false, "refused: on again, to ask again");
	answer = { ok: true, effort: "brij-polish", thread: "t1" };
	els.findwork!.on.click!();
	await settle();
	assert.equal(calls, 2);
	assert.equal(els.findsay!.textContent, "Asked Katy to find work in the brij-polish effort: Katy answers in the thread now open in the chat.");
});

test("/katy's Find work script: once Katy is asked, the button stays off until the page reloads, and every ask from one page load carries one key", async () => {
	const idems: unknown[] = [];
	let answer: Record<string, unknown> = { ok: false, error: "brij isn't answering: nothing was sent" };
	const parent = { brijHire: () => Promise.resolve({ ok: true }), brijFindWork: (idem: unknown) => (idems.push(idem), Promise.resolve(answer)) };
	const { els } = findWorkFrame(parent);
	els.findwork!.on.click!();
	await settle();
	answer = { ok: true, effort: "hero", thread: "t1" };
	els.findwork!.on.click!();
	await settle();
	assert.equal(idems.length, 2);
	assert.ok(typeof idems[0] === "string" && /^fw[a-z0-9]+$/.test(idems[0]), "a key brij takes");
	assert.equal(idems[1], idems[0], "one key per page load: a retry is the same request, so katy keeps it once");
	assert.equal(els.findwork!.disabled, true, "off after asking");
	els.findwork!.on.click!();
	els.findwork!.on.click!();
	await settle();
	assert.equal(idems.length, 2, "repeat clicks send nothing, so open no more threads");
	const again: unknown[] = [];
	const next = findWorkFrame({ ...parent, brijFindWork: (idem: unknown) => (again.push(idem), Promise.resolve(answer)) }).els;
	assert.equal(next.findwork!.disabled, false, "a reload: on again");
	next.findwork!.on.click!();
	await settle();
	assert.ok(typeof again[0] === "string" && again[0] !== idems[0], "a new load, a new key");
});

test("/katy's Find work script: the confirmation under the button stays, as Hire's word does: no auto-reload while it shows", async () => {
	const frame = findWorkFrame({ brijHire: () => Promise.resolve({ ok: true }), brijFindWork: () => Promise.resolve({ ok: true, effort: "brij-polish", thread: "t1" }) });
	frame.tick();
	assert.equal(frame.reloads(), 1, "idle, nothing showing: it reloads itself");
	frame.els.findwork!.on.click!();
	await settle();
	assert.match(frame.els.findsay!.textContent!, /^Asked Katy to find work in the brij-polish effort/);
	frame.tick();
	frame.tick();
	assert.deepEqual([frame.reloads(), Boolean(frame.els.findsay!.textContent)], [1, true], "kept past the 10 s reload");
});

// nosedive-brij#169: /katy in brij's frame, its pool redrawn in place from brij's roster event. A stand-in DOM: elements
// with ids, attributes, children and listeners, enough for KATY_JS's queries.
type PoolEl = { tagName: string; id: string; attrs: Record<string, string>; children: PoolEl[]; parentNode: PoolEl | null; open?: boolean; hidden?: boolean; disabled?: boolean; value?: string; defaultValue?: string; textContent: string; className: string; title?: string; on: Record<string, (ev?: unknown) => void>; focused?: unknown; addEventListener: (e: string, f: (ev?: unknown) => void) => void; getAttribute: (k: string) => string | null; setAttribute: (k: string, v: string) => void; contains: (e: unknown) => boolean; querySelector: (q: string) => PoolEl | null; querySelectorAll: (q: string) => PoolEl[]; replaceChild: (a: PoolEl, b: PoolEl) => void; focus: (o?: unknown) => void };
function poolEl(tagName: string, attrs: Record<string, string> = {}, children: PoolEl[] = [], extra: Partial<PoolEl> = {}): PoolEl {
	const e: PoolEl = {
		tagName, id: attrs.id ?? "", attrs, children, parentNode: null, textContent: "", className: "", on: {}, ...extra,
		addEventListener(ev, f) { this.on[ev] = f; },
		getAttribute(k) { return this.attrs[k] ?? null; },
		setAttribute(k, v) { this.attrs[k] = v; },
		contains(x) { return x === this || this.children.some((c) => c.contains(x)); },
		querySelectorAll(q) { return all(this).filter((x) => x !== this && matches(x, q)); },
		querySelector(q) { return this.querySelectorAll(q)[0] ?? null; },
		replaceChild(a, b) { this.children[this.children.indexOf(b)] = a; a.parentNode = this; b.parentNode = null; },
		focus(o) { this.focused = o ?? true; },
	};
	for (const c of children) c.parentNode = e;
	return e;
}
const all = (e: PoolEl): PoolEl[] => [e, ...e.children.flatMap(all)];
// The selectors KATY_JS asks: [attr], [attr="v"], details[data-task], details[data-task="v"] > summary, #id, a tag.
function matches(e: PoolEl, q: string): boolean {
	const child = /^details\[data-task="(.+)"\] > summary$/.exec(q);
	if (child) return e.tagName === "SUMMARY" && e.parentNode?.attrs["data-task"] === child[1];
	if (q.startsWith("#")) return e.id === q.slice(1);
	const m = /^(\w*)\[([\w-]+)(?:="(.*)")?\]$/.exec(q);
	if (m) return (!m[1] || e.tagName === m[1].toUpperCase()) && m[2]! in e.attrs && (m[3] === undefined || e.attrs[m[2]!] === m[3]);
	return e.tagName === q.toUpperCase();
}
/** A pool section as poolSection draws it, in the stand-in DOM: Find work, Hire, a busy agent's task, a Fire and a copy. */
function poolTree(busy: string, idle: string) {
	const summary = poolEl("SUMMARY");
	return poolEl("SECTION", { "data-testid": "katy-pool" }, [
		poolEl("BUTTON", { id: "findwork" }, [], { disabled: false }),
		poolEl("SPAN", { id: "findsay" }),
		poolEl("FORM", { id: "hire" }, [poolEl("INPUT", { id: "hirename", pattern: "^[a-z][a-z0-9]*(-[a-z0-9]+)+$" }, [], { value: "cy-moss", defaultValue: "cy-moss" }), poolEl("BUTTON", { id: "hiresubmit" }), poolEl("SPAN", { id: "hiresay" })]),
		poolEl("LI", { "data-agent": busy }, [poolEl("DETAILS", { "data-task": busy }, [summary], { open: false }), poolEl("BUTTON", { "data-copy": "01a25ba0-0000-7000-8000-0000000000f1" })]),
		poolEl("LI", { "data-agent": idle }, [poolEl("BUTTON", { "data-fire": idle })]),
	]);
}
function rosterFrame(early?: { html: string; tree: () => PoolEl }) {
	const body = poolEl("BODY", {}, [poolTree("milo-hart", "ada-voss"), poolEl("SECTION", { "data-testid": "katy-brains" })]);
	const store: Record<string, string> = {};
	const sessionStorage = { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => void (store[k] = v) };
	const parsed: Record<string, PoolEl> = early ? { [early.html]: early.tree() } : {};
	const timers: (() => void)[] = [];
	const scrolls: [number, number][] = [];
	const document = {
		activeElement: null as unknown,
		visibilityState: "visible",
		getElementById: (id: string) => all(body).find((e) => e.id === id) ?? null,
		querySelector: (q: string) => body.querySelector(q),
		querySelectorAll: (q: string) => body.querySelectorAll(q),
		createElement: () => { const t = { content: null as PoolEl | null, set innerHTML(h: string) { t.content = poolEl("FRAGMENT", {}, [parsed[h]!]); } }; return t; },
		addEventListener() {},
	};
	const location = { origin: "http://localhost:1", reload() {} };
	const win: Record<string, unknown> = { scrollX: 0, scrollY: 420, scrollTo: (x: number, y: number) => scrolls.push([x, y]) };
	win.parent = { location, brijHire: () => Promise.resolve({ ok: true }), brijFire: () => Promise.resolve({ ok: true }), brijFindWork: () => Promise.resolve({ ok: true, effort: "hero" }) };
	if (early) win.brijRosterEarly = early.html;
	new Function("window", "document", "location", "setInterval", "askPilot", "sessionStorage", "setTimeout", "navigator", KATY_JS)(win, document, location, () => 0, () => Promise.resolve(true), sessionStorage, (f: () => void) => (timers.push(f), timers.length), {});
	/** brij's page hands /katy a new pool (`html` stands for the section brij drew). */
	const roster = (html: string, tree: PoolEl) => {
		parsed[html] = tree;
		(win.brijRoster as (h: string) => void)(html);
	};
	return { body, document, win, roster, timers, scrolls, store, pool: () => body.querySelector('[data-testid="katy-pool"]')! };
}

test("/katy redraws its pool in place on brij's roster event: no reload, the scroll, an expanded task, the focus and Find work's word kept", async () => {
	const f = rosterFrame();
	const old = f.pool();
	// The pilot expands milo-hart's task, scrolls down, and has a Fire button focused; Find work has been asked.
	old.querySelector("details")!.open = true;
	old.querySelector("details")!.on.toggle!();
	assert.deepEqual(JSON.parse(f.store["brij.katy.open"]!), ["milo-hart"]);
	f.document.getElementById("findwork")!.on.click!();
	await settle();
	assert.match(f.document.getElementById("findsay")!.textContent, /^Asked Katy to find work in the hero/);
	f.document.activeElement = old.querySelector('[data-fire="ada-voss"]');
	const fresh = poolTree("milo-hart", "ada-voss");
	fresh.children.push(poolEl("LI", { "data-agent": "bo-reed" }, [poolEl("BUTTON", { "data-fire": "bo-reed" })]));
	const sums: string[] = [];
	f.win.brijSum = (k: string) => sums.push(k);
	f.roster("<pool 2>", fresh);
	assert.equal(f.pool(), fresh, "the pool section replaced, in place");
	assert.deepEqual(sums, ["pool"], "its summary into the Team pane's heading (brij#192)");
	assert.equal(f.body.children[0], fresh, "where it was: above the other sections");
	assert.equal(f.body.querySelector('[data-testid="katy-brains"]')!.parentNode, f.body, "the other sections untouched");
	assert.equal(fresh.querySelector("details")!.open, true, "the expanded task stays expanded");
	assert.ok(fresh.querySelector("details")!.on.toggle, "and its toggle is kept again");
	assert.deepEqual(f.scrolls, [[0, 420]], "the scroll put back where it was");
	assert.deepEqual(fresh.querySelector('[data-fire="ada-voss"]')!.focused, { preventScroll: true }, "the focus back on the same control");
	assert.match(fresh.querySelector("#findsay")!.textContent, /^Asked Katy to find work in the hero/, "Find work's word kept");
	assert.equal(fresh.querySelector("#findwork")!.disabled, true, "asked once: Find work stays off");
	assert.ok(fresh.querySelector('[data-fire="bo-reed"]')!.on.click && fresh.querySelector("#hire")!.on.submit && fresh.querySelector("[data-copy]")!.on.click, "the new pool's controls are wired");
});

test("/katy holds a pool redraw while the pilot is in Hire or has typed a name there, then draws the newest one", () => {
	const f = rosterFrame();
	const input = f.document.getElementById("hirename")!;
	f.document.activeElement = input;
	f.roster("<pool 2>", poolTree("milo-hart", "ada-voss"));
	const latest = poolTree("milo-hart", "bo-reed");
	f.roster("<pool 3>", latest);
	assert.notEqual(f.pool(), latest, "not under the pilot's typing");
	assert.equal(f.timers.length, 1, "one wait, however many come");
	f.document.activeElement = null;
	input.value = "zed-quill";
	f.timers.shift()!();
	assert.notEqual(f.pool(), latest, "nor once they've typed a name");
	input.value = input.defaultValue;
	f.timers.shift()!();
	assert.equal(f.pool(), latest, "then the newest pool, at once");
	assert.equal(f.timers.length, 0);
});

test("/katy puts the focus back on Hire's button after a redraw, and draws a roster event that came before its script", () => {
	const f = rosterFrame();
	f.document.activeElement = f.document.getElementById("hiresubmit");
	const fresh = poolTree("milo-hart", "ada-voss");
	f.roster("<pool 2>", fresh);
	assert.equal(f.pool(), fresh);
	assert.deepEqual(fresh.querySelector("#hiresubmit")!.focused, { preventScroll: true }, "Hire's button keeps the keyboard's place");
	// The streamed page's shell kept an event that came after the pool's section but before the script.
	const kept = poolTree("milo-hart", "bo-reed");
	const g = rosterFrame({ html: "<pool kept>", tree: () => kept });
	assert.equal(g.pool(), kept, "drawn as the script starts");
	assert.equal(g.win.brijRosterEarly, null, "and taken");
});

test("brij's page hands a roster event to /katy in its left frame, and to nothing else", () => {
	const p = page("n", "KEY");
	const on = p.slice(p.indexOf('src.addEventListener("roster"'), p.indexOf('src.addEventListener("ping"'));
	assert.ok(on.includes('w = $("left").contentWindow; if (!w || w.location.pathname !== "/katy" || typeof w.brijRoster !== "function") return;'), "only a frame showing /katy, not another same-origin page that has a brijRoster (a cross-origin view throws, and is left)");
	assert.ok(on.includes("w.brijRoster(JSON.parse(ev.data).html);"));
	assert.ok(on.includes("if (es !== src) return;"), "a stream it replaced says nothing");
	assert.ok(KATY_JS.includes("window.brijRoster = function (html) {") && KATY_JS.indexOf("window.brijRoster") < KATY_JS.indexOf("if (!host) return;"), "/katy takes it");
	assert.ok(KATY_JS.includes('if (typeof window.brijSum === "function") window.brijSum("pool");'), "and its summary goes into the Team pane's heading (brij#192)");
	for (const call of ['prefSum(rtoggle, rtoggle.getAttribute(on ? "data-sum-on" : "data-sum-off"));', 'prefSum(waitIn, "cards wait " + r.wait.seconds + " s");', 'prefSum(stoggle, stoggle.checked ? "sound on" : "sound off");', 'prefSum(nsay, st === "granted" ? "notifications on"']) assert.ok(KATY_JS.includes(call), `each setting's switch updates Preferences' summary: ${call}`);
	assert.ok(KATY_JS.includes('sec.setAttribute("data-sum", all.join(" · ") || "none");'), "from every part's words");
});

// nosedive-brij#192, moot round 1: a request turns the page's buttons off and on again, but never the layout's own.
test("/katy's requests leave the layout's buttons alone: the ↑ at the top stays off after Find work answers", async () => {
	const f = rosterFrame();
	const up = poolEl("BUTTON", { "data-testid": "katy-up-team" }, [], { className: "mv up", disabled: true });
	const down = poolEl("BUTTON", {}, [], { className: "mv down", disabled: false });
	const disc = poolEl("BUTTON", {}, [], { className: "disc", disabled: false });
	const reset = poolEl("BUTTON", { id: "resetlayout" }, [], { className: "lay", hidden: true, disabled: false });
	for (const b of [up, down, disc, reset]) { f.body.children.push(b); b.parentNode = f.body; }
	f.document.getElementById("findwork")!.on.click!();
	assert.deepEqual([up.disabled, down.disabled, disc.disabled], [true, false, false], "the request didn't turn them off");
	await settle();
	assert.match(f.document.getElementById("findsay")!.textContent, /^Asked Katy to find work/);
	assert.deepEqual([up.disabled, down.disabled, disc.disabled, reset.disabled], [true, false, false, false], "nor back on: ↑ at the top stays off");
	assert.equal(f.document.querySelector('[data-fire="ada-voss"]')!.disabled, false, "the pool's own buttons come back");
});

test("/katy: Preferences' toggles come disabled until the script wires them; a drag holds the 60 s reload; a Drop rebuilds the watches' summary", () => {
	const html = katyPage({ agents: [], why: null }, 0, "n", null, true, null, null, [], {}, false, { on: true });
	assert.match(html, /id="reviewtoggle"[^>]* disabled>/, "the review toggle, until wired");
	assert.match(html, /id="soundtoggle" data-testid="katy-sound-toggle" disabled>/);
	assert.match(html, /id="soundtest" data-testid="katy-sound-test" disabled data-off>/, "Test sound, and the request loops leave it off");
	assert.ok(KATY_JS.includes('if (host && typeof host.brijApprovalReview === "function") rtoggle.disabled = false;'));
	assert.ok(KATY_JS.includes('stoggle.disabled = false;') && KATY_JS.includes('stest.removeAttribute("data-off");'));
	assert.ok(KATY_JS.includes("function idle() { return !busy && !asking && !dragging() && "), "no reload under a drag");
	assert.ok(KATY_JS.includes('function dragging() { return Boolean(typeof document.querySelector === "function" && document.querySelector(".pane.dragging")); }'));
	assert.ok(KATY_JS.includes("if (row && row.parentNode) row.parentNode.removeChild(row);\n\t\t\t\twatchSum();"), "a Drop rebuilds the summary");
	const rows = katyPage({ agents: [], why: null }, 0, "n", null, true, null, { rows: [{ id: "01a2861c-0000-7000-8000-00000000000a", pr: "https://github.com/acme/widgets/pull/42", host: "github", number: 42, thread: null, threadUrl: "https://github.com/acme/widgets/pull/42", katyThread: null, katyThreadTitle: null, asked: null, lastCheckedAt: null, expiresAt: null, replies: 3, lastError: "boom" }], why: null }, []);
	assert.match(rows, /data-watch="01a2861c-0000-7000-8000-00000000000a" data-replies="3" data-failing>/, "each row carries what its summary counts");
	// watchSum against a stand-in section: two rows, one dropped.
	const start = KATY_JS.indexOf("function watchSum() {");
	const body = KATY_JS.slice(start, KATY_JS.indexOf("\n\t}\n", start) + 3);
	const attrs: Record<string, string> = { "data-sum": "2 PR threads, 4 replies", "data-hot": "1 failing" };
	const row = (r: string, bad: boolean) => ({ getAttribute: (k: string) => (k === "data-replies" ? r : k === "data-failing" && bad ? "" : null) });
	let left = [row("3", true), row("1", false)];
	const sec = { querySelectorAll: () => left, setAttribute: (k: string, v: string) => void (attrs[k] = v), removeAttribute: (k: string) => void delete attrs[k] };
	const sums: string[] = [];
	const run = new Function("document", "window", `${body}; return watchSum;`)({ getElementById: (id: string) => (id === "slot-watches" ? { querySelector: () => sec } : null) }, { brijSum: (k: string) => sums.push(k) }) as () => void;
	left = [row("1", false)];
	run();
	assert.deepEqual([attrs["data-sum"], attrs["data-hot"], sums], ["1 PR thread, 1 reply", undefined, ["watches"]]);
	left = [];
	run();
	assert.equal(attrs["data-sum"], "none", "the last one dropped: none");
});

// A Help button on messages has katy explain the thing and recommend how to proceed safely.
test("page: a labelled ? Help button on katy's messages, questions and each thread's head asks katy page-only, and the thread says '<name> is explaining…' meanwhile", () => {
	const html = page("n", "KEY");
	assert.ok(html.includes('mw.appendChild(helpButton(threadOf(m), m.id, m.options ? "question" : "message"))'), "katy's message or question card");
	assert.ok(html.includes('who.appendChild(helpButton(threadOf(m), rp.id, rp.options ? "question" : "message"))'), "each katy reply, a question's included");
	assert.ok(html.includes('hr.appendChild(helpButton(t.id, null, "thread"))'), "the thread's head");
	assert.ok(html.includes('var b = el("button", "help", "?");') && html.includes('b.type = "button";'), "a real button, keyboard-usable");
	assert.ok(html.includes('b.setAttribute("aria-label", "Help: explain " + what);'), "an accessible name");
	assert.ok(html.includes("@media (pointer:coarse){button.help{min-width:44px;min-height:44px}}"), "a 44 px target on touch");
	assert.ok(html.includes('api("/api/help-request", id ? { thread: thread, message: id, key: APPROVER } : { thread: thread, key: APPROVER })'), "page-only, with the approver key");
	assert.ok(html.includes('help: " is explaining\\u2026"') && html.includes('ex.setAttribute("role", "status");'));
	assert.ok(html.includes("(S.threads[id] && S.threads[id].asked)"), "what katy owes comes from katy's thread state");
	const closed = html.slice(html.indexOf('} else if (t.state === "resolved") {'), html.indexOf("} else {", html.indexOf('} else if (t.state === "resolved") {')));
	assert.ok(closed.includes("askedNote(bar, t.id);"), "a closed thread says so too: Help there leaves it closed");
});

// When katy settles a decision from the pilot's typed message, the original button is marked as though it was clicked.
test("page: an answer katy settled from the pilot's message reads 'Picked by your message' (linked), the other buttons spent, with Undo (page-only)", () => {
	const html = page("n", "KEY");
	assert.ok(html.includes('else if (o.state === "chosen" && o.settled) box.appendChild(settledNote(o));'));
	assert.ok(html.includes('a.href = "#m-" + o.settled.message;') && html.includes('card.id = "m-" + m.id;'), "the link finds the message's card");
	assert.ok(html.includes('api("/api/unsettle", { options: o.id, key: APPROVER })'));
	assert.doesNotThrow(() => new Function([...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)][0]![1]!));
});

// The header reads [bridge icon] Brij · <hero name>, and katy's status rides the Katy button (the
// session info pill is gone, to win back header space; its status indicator rolled into the button that goes to /katy).
test("page's header: the bridge icon and Brij are one Home button, then the hero name linking to /hero, then presence and Katy with katy's dot", () => {
	const html = page("n", "", { heroName: "team-<x>" });
	const header = html.match(/<header id="bar">[\s\S]*?<\/header>/)![0];
	assert.match(header, /^<header id="bar"><div id="hl" class="hside"><button type="button" id="home" data-testid="home" aria-label="Brij home" title="Home: where things stand"><svg [^>]*stroke="currentColor"[^>]*aria-hidden="true" focusable="false">[\s\S]*?<\/svg><span class="brand">Brij<\/span><\/button>/, "icon and word, one button, drawn in currentColor");
	assert.ok(header.includes('<a id="heroname" data-testid="hero-name" href="/hero" title="The hero: team-&lt;x&gt;. Opens /hero">team-&lt;x&gt;</a>'), "the hero name, escaped, linking to /hero");
	assert.ok(header.indexOf('id="heroname"') < header.indexOf('id="presencenow"') && header.indexOf('id="presencenow"') < header.indexOf('id="leftkaty"'), "[icon] Brij · hero … [presence] [katy●]");
	assert.ok(!header.includes('id="presence"') && !header.includes('role="radiogroup"'), "the Ship/Tidy/Rest switch is in /katy, not the header");
	assert.ok(!header.includes('class="pill"'), "no session pill: its text is the Katy button's tooltip, and /katy's top line");
	assert.ok(html.includes("<title>Brij</title>"), "the page title keeps Brij");
	assert.ok(!/<img|url\(http/.test(header), "no external asset (brij's CSP allows none)");
	const css = html.match(/<style>([\s\S]*?)<\/style>/)![1]!;
	assert.ok(css.includes("@media (pointer:coarse){#home{min-width:44px;min-height:44px;"), "a 44×44 target on touch");
	assert.ok(css.includes("#home:focus-visible,#heroname:focus-visible"), "focus visible");
	assert.ok(css.includes("#heroname{min-width:0;max-width:28ch;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"), "a long name is truncated (in full in its tooltip)");
	assert.ok(html.includes('$("home").onclick = function () { setLeft("/brij"); if (narrow()) sheet(true, "home"); };'), "the icon opens /brij in the left frame, the sheet on a phone");
	assert.ok(html.includes('$("heroname").onclick = function (ev) { if (!plainClick(ev)) return; ev.preventDefault(); setLeft("/hero");'), "the name opens /hero there; a modified click opens it as a page");
	assert.ok(html.includes("body.sheet #lefthero,body.sheet #leftdash{display:inline-block;"), "on a phone the name moves to the sheet's top line");
});

test("page: katy's status as the Katy button's dot: green listening, amber busy or starting, red stale or disconnected, grey with no session", () => {
	const html = page("n");
	const start = html.indexOf("function katy() {");
	const end = html.indexOf("function renderHeader() {", start);
	const S: { conn: string; brij: { katy: null | Record<string, string>; conversation: { state: string } } } = { conn: "connected", brij: { katy: null, conversation: { state: "ready" } } };
	const f = new Function("S", "clock", `function connected() { return S.conn === "connected"; } ${html.slice(start, end)}; return { level: katyLevel, text: sessionText };`)(S, () => "15:40") as { level: () => string; text: () => string };
	assert.deepEqual([f.level(), f.text()], ["off", "katy: not here (connected, no katy: messages wait for the next katy)"]);
	S.brij.katy = { state: "listening", name: "katy", session: "abcdef0123", harness: "claude-code", since: "x" };
	assert.deepEqual([f.level(), f.text()], ["ok", "katy · claude-code session abcdef01, since 15:40 (connected: listening)"], "the session in full, for the tooltip");
	S.brij.katy = { state: "busy", name: "katy" };
	assert.equal(f.level(), "warn");
	S.brij.katy = { state: "stale", name: "katy" };
	assert.equal(f.level(), "bad");
	S.brij.conversation.state = "starting";
	assert.equal(f.level(), "warn");
	S.conn = "down";
	assert.equal(f.level(), "bad");
	assert.ok(html.includes('dot.className = "dot " + katyLevel();'));
	const css = html.match(/<style>([\s\S]*?)<\/style>/)![1]!;
	assert.ok(css.includes("#leftkaty .dot{position:absolute;"), "the dot sits on the button's corner");
});

test("page: a view in the frame opens a thread in the chat (brijOpenThread): every effort, an open thread as a reply tab, a closed one unfolded and scrolled to, the sheet closed", () => {
	const html = page("n");
	const start = html.indexOf("window.brijOpenThread = function (id) {");
	const end = html.indexOf("};", start) + 2;
	const S: Record<string, unknown> = { effort: "alpha", view: "resolved", replyTo: null, search: "215", closed: {} };
	const unfolded: string[] = [];
	const opened: unknown[] = [];
	let rendered = 0;
	let closed = false;
	const Fold = { folded: () => true, set: (id: string, on: boolean) => { if (!on) unfolded.push(id); } };
	const window: Record<string, (id: unknown) => void> = {};
	const document = { body: { classList: { contains: () => true } }, querySelector: () => null };
	// With the page's own clearSearch: a search would hide the thread it opens.
	const box = { value: "215" };
	const clear = html.slice(html.indexOf("var searchFrom = null;"), html.indexOf("function renderSearchCount("));
	const threads = [{ id: "t-1", state: "open", messages: [{}] }, { id: "p-1", state: "open", messages: [{}] }, { id: "c-1", state: "resolved", messages: [{}] }, { id: "a-1", state: "open", messages: [{ approval: {} }] }, { id: "z-1", state: "open", messages: [{}] }];
	const saved: unknown[] = [];
	const deps = { window, document, S, Fold, sheet: (on: boolean) => { closed = !on; }, renderFeed: () => rendered++, setTimeout: (fn: () => void) => fn(), clearTimeout: () => {}, $: (id: string) => (id === "tsearch" ? box : null), threadList: () => threads, isParked: (t: { id: string }) => t.id === "p-1", isSnoozed: (t: { id: string }) => t.id === "z-1", saveIncludeParked: () => saved.push(S.includeParked), feedAnchor: () => "where the feed was", isApproval: (t: { messages: { approval?: unknown }[] }) => Boolean(t.messages[0]!.approval), openTab: (id: string, back: unknown) => opened.push([id, back]), showTab: () => {} };
	new Function(...Object.keys(deps), `${clear}${html.slice(start, end)}`)(...Object.values(deps));
	window.brijOpenThread!("t-1");
	assert.deepEqual([S.effort, S.view, opened, unfolded, rendered, closed], ["*", "open", [["t-1", "where the feed was"]], [], 0, true], "an open thread opens as a reply tab (brij#160), where the feed was kept for Esc");
	assert.deepEqual([S.search, box.value], ["", ""], "the search is cleared, box and all, so the thread shows");
	assert.deepEqual([S.includeParked, saved], [undefined, []], "an open thread leaves Include parked as it was");
	window.brijOpenThread!('x"]{}');
	assert.equal(opened.length, 1, "only a thread id");
	window.brijOpenThread!("c-1");
	assert.equal(S.view, "resolved", "a closed thread opens on the Closed tab, where it shows with its Reopen (brij#176)");
	window.brijOpenThread!("a-1");
	assert.deepEqual([opened.length, unfolded, rendered], [1, ["c-1", "a-1"], 2], "a closed thread or an approval only shows, unfolded: nothing to reply to");
	window.brijOpenThread!("p-1");
	assert.deepEqual([S.includeParked, S.parkedByLink, saved, opened.length], [true, true, [true], 2], "a parked one ticks Include parked, so it shows, and the box will say a link ticked it");
	assert.equal(S.view, "open");
	// A snoozed thread opens on the Snoozed tab, where it shows (brij#91), as a reply tab; the next link goes back to Open.
	window.brijOpenThread!("z-1");
	assert.deepEqual([S.view, opened.at(-1)], ["snoozed", ["z-1", "where the feed was"]]);
	window.brijOpenThread!("t-1");
	assert.equal(S.view, "open");
	// A thread the session just closed still counts as open (its countdown runs there): it opens on Open, shown, no tab.
	(S.closed as Record<string, unknown>)["c-1"] = { endsAt: 0 };
	window.brijOpenThread!("c-1");
	assert.deepEqual([S.view, opened.length, unfolded.at(-1)], ["open", 4, "c-1"]);
	// One brij hasn't heard of yet (a thread just made) opens on Open, shown once it comes.
	S.view = "resolved";
	window.brijOpenThread!("n-1");
	assert.deepEqual([S.view, opened.length], ["open", 4]);
});

test("page: the sheet gives focus back to what opened it: the Home button, or Katy", () => {
	const html = page("n");
	const start = html.indexOf("function narrow() {");
	const end = html.indexOf("$(\"leftclose\").onclick");
	const classes = new Set<string>();
	const els: Record<string, { inert?: boolean; attrs: Record<string, string>; setAttribute: (k: string, v: string) => void; focus: () => void }> = {};
	let focused = "";
	const $ = (id: string) => (els[id] ??= { attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, focus() { focused = id; } });
	const document = { body: { classList: { contains: (c: string) => classes.has(c), toggle: (c: string, on: boolean) => (on ? classes.add(c) : classes.delete(c)) } } };
	const api = new Function("$", "document", "window", `${html.slice(start, end)}; return { sheet: sheet };`)($, document, { matchMedia: () => ({ matches: true }) }) as { sheet: (on: boolean, from?: string) => void };
	api.sheet(true, "home");
	assert.equal($("home").attrs["aria-expanded"], "true");
	api.sheet(false);
	assert.equal(focused, "home");
	api.sheet(true, "leftkaty");
	api.sheet(false);
	assert.equal(focused, "leftkaty");
	api.sheet(true, "home");
	api.sheet(false);
	api.sheet(true);
	api.sheet(false);
	assert.equal(focused, "leftkaty", "a reader link's sheet goes back to Katy, not to whatever opened the last one");
});

test("/katy's one-line header: Katy is <state>, with the session faded beside it; away, gone quiet or not connected", () => {
	const now = Date.parse("2026-12-10T16:00:00Z");
	const top = (s: Parameters<typeof katyPage>[3]) => {
		const html = katyPage({ agents: [], why: null }, now, "n", s);
		return html.slice(html.indexOf('<div id="top">'), html.indexOf("</div>", html.indexOf('<div id="top">')) + 6);
	};
	const who = { session: "abcdef0123456", harness: "claude-code", host: "devbox", since: "2026-12-10T15:00:00Z", mode: "hook" };
	assert.ok(top({ state: "listening", ...who }).startsWith('<div id="top"><h1>Katy is <span class="st listening" data-testid="katy-state">listening</span></h1><span class="sess mute" data-testid="katy-session">claude-code session <code>abcdef01</code>, connected 1 h ago · hook mode</span>'), top({ state: "listening", ...who }));
	assert.ok(top({ state: "busy", ...who }).includes('<h1>Katy is <span class="st busy" data-testid="katy-state">busy</span></h1><span class="sess mute" data-testid="katy-session">claude-code session <code>abcdef01</code>, connected 1 h ago · hook mode · messages queue until it is free</span>'));
	assert.ok(top({ state: "stale", ...who }).includes('<h1>Katy has <span class="st stale" data-testid="katy-state">gone quiet</span></h1>') && top({ state: "stale", ...who }).includes("· not heard from lately</span>"));
	assert.ok(top({ state: "disconnected" }).includes('<h1>Katy is <span class="st" data-testid="katy-state">away</span></h1><span class="sess mute" data-testid="katy-session">no katy session: messages wait for the next Katy</span>'));
	assert.ok(top(null).includes('<h1>Katy is <span class="st" data-testid="katy-state">not connected</span></h1><span class="sess mute" data-testid="katy-session">katy:rpc isn\'t serving brij yet</span>'));
	assert.ok(top(null).includes('<button type="button" class="lay" id="resetlayout" data-testid="katy-reset-layout" title="Put every section back in its first place, Preferences shut" hidden>Reset layout</button><div id="presencerow" data-testid="katy-presence" hidden>'), "Reset layout, hidden until the layout isn't the default; then the presence row, hidden until brij's page mounts its switch");
	assert.ok(katyPage({ agents: [], why: null }, now, "n").includes("<title>Katy - Brij</title>"));
});

// The current-effort pill is an icon showing the effort katy has in focus, and it says that this is mechanical, from the
// current git branch.
test("page marks katy's focused effort with a crosshair icon, named and titled with the checkout's branch and the effort's, and says it is mechanical", () => {
	const S: Record<string, unknown> = { brij: { efforts: { current: "audit-log", mode: "effort", branch: "brij", efforts: EFFORTS } }, threads: {}, newByEffort: {}, effort: null };
	const p = picker(S);
	p.renderEfforts();
	const icon = p.dom.find("effort-focus")!;
	const tip = "katy's focus: the main checkout is on brij → nosedive/effort/audit-log. Mechanical: katy:efforts reads it from the main checkout's git branch";
	assert.deepEqual([icon.className, icon.attrs.role, icon.attrs["aria-label"], icon.title, icon.textContent], ["cur", "img", tip, tip, ""], "an icon, no text pill");
	const svg = icon.childNodes[0]!;
	assert.deepEqual([svg.tagName, svg.attrs.stroke, svg.attrs["aria-hidden"]], ["SVG", "currentColor", "true"], "drawn in currentColor, hidden from the accessibility tree (the span names it)");
	S.brij = { efforts: { current: "audit-log", mode: "effort", branch: "nosedive/effort/audit-log", efforts: EFFORTS } };
	p.renderEfforts();
	assert.equal(p.dom.find("effort-focus")!.attrs["aria-label"], "katy's focus: the main checkout is on nosedive/effort/audit-log. Mechanical: katy:efforts reads it from the main checkout's git branch", "no arrow when the branch is the effort's own");
	S.brij = { efforts: { current: null, mode: "none", branch: "feat-x", efforts: EFFORTS } };
	p.renderEfforts();
	assert.equal(p.dom.find("effort-focus"), undefined, "on a branch no effort records to, nothing is focused");
	const css = page("n").match(/<style>([\s\S]*?)<\/style>/)![1]!;
	assert.ok(css.includes("#efforts .cur{display:inline-flex;align-items:center;flex:none;color:var(--accent);line-height:0}") && css.includes("#efforts button.on,#efforts button.on .cur{color:var(--on)}"), "accent, and --on on a selected button");
});

// A header above the threads makes clear this is the comms panel; without it a "View" picker was ambiguous (a view
// of what?).
test("page heads the chat panel as Comms with katy, names the panel by it, and labels the picker Threads", () => {
	const html = page("n");
	const panel = html.match(/<aside id="panel"[^>]*>\n<div id="commshead"[^\n]*\n/)![0];
	assert.ok(panel.startsWith('<aside id="panel" aria-labelledby="comms-title">'), "the panel's accessible name is its header");
	assert.ok(panel.includes('<h2 id="comms-title">Comms <span class="with">with katy</span></h2>'), "a heading, first in the panel, above approvals, efforts and threads");
	assert.ok(html.indexOf('id="commshead"') < html.indexOf('id="approvals"') && html.indexOf('id="approvals"') < html.indexOf('id="efforts"'));
	assert.ok(html.includes('var lab = el("span", "lbl", "Threads");') && !html.includes('el("span", "lbl", "View")'), "the picker says what it filters");
	const css = html.match(/<style>([\s\S]*?)<\/style>/)![1]!;
	assert.ok(css.includes("#commshead h2{margin:0;font-size:14px;font-weight:700;color:var(--ink)}") && css.includes("#commshead .with{font-weight:400;color:var(--mute)}"), "theme colours (AA in light and dark)");
	assert.ok(css.includes("@media (max-width:600px){#commshead{padding:6px 10px 4px}#commshead .tsearch{max-width:none}}"), "one short line on a phone");
});

// Sweep, with a broom icon.
test("page: Sweep, a broom button in the Comms header, covers the threads in view and asks Katy page-only; disabled, it says why", () => {
	const html = page("n");
	const head = html.match(/<div id="commshead"[^\n]*<\/div>/)![0];
	assert.match(head, /<button type="button" id="sweep" class="sweep" data-testid="sweep" disabled title="Sweep: Katy isn't serving the chat yet" aria-label="Sweep"><svg [^>]*stroke="currentColor"[^>]*aria-hidden="true" focusable="false">[\s\S]*?<\/svg><span>Sweep<\/span><\/button>/);
	assert.ok(!html.includes("sweep-n") && !html.includes("sweep-count"), "the button shows no count of its own");
	assert.ok(html.includes("var SWEEP_MAX = 60;"), "the cap, from chat.ts");
	assert.ok(html.includes('var SWEEP_TIP = "Katy reviews the threads in view and proposes keep or close; you can push back before Katy cleans up";'));
	assert.ok(html.includes('api("/api/sweep", { threads: ts.map(function (t) { return t.id; }), scope: sweepLabel(), effort: askEffort(), idem: idem, key: APPROVER })'), "page-only: the approver key");
	const css = html.match(/<style>([\s\S]*?)<\/style>/)![1]!;
	assert.ok(css.includes("@media (pointer:coarse){#commshead .sweep{min-height:44px;min-width:44px}}") && css.includes("#commshead .sweep:focus-visible{outline:2px solid var(--accent)"));
	// renderSweep against a fake button.
	const start = html.indexOf("var SWEEP_TIP");
	const end = html.indexOf("function sweep() {");
	const b = { disabled: false, title: "", className: "sweep", attrs: {} as Record<string, string>, setAttribute(k: string, v: string) { this.attrs[k] = v; } };
	const S: Record<string, unknown> = { view: "open" };
	let ready = true;
	const all = [{ id: "a", state: "open", effort: "x" }, { id: "b", state: "open", effort: "y" }, { id: "c", state: "resolved", effort: "x" }];
	let q = "";
	const f = new Function("S", "$", "threadList", "inEffort", "inView", "effortLabel", "filterEffort", "conversationReady", "stale", "SWEEP_MAX", "byActivity", "localStorage", "location", "inSearch", "searching", `${html.slice(start, end)}; return { renderSweep: renderSweep, sweepScope: sweepScope };`)(
		S, (id: string) => (id === "sweep" ? b : null), () => all, (t: { effort: string }) => t.effort === "x", (t: { state: string }, v: string) => (v === "resolved" ? t.state === "resolved" : t.state !== "resolved"), (k: string) => k, () => "x", () => ready, () => false, 60, () => 0, fakeStorage(), { port: "1" },
		(t: { id: string }) => !q || t.id === q, () => Boolean(q),
	) as { renderSweep: () => void; sweepScope: () => { id: string }[] };
	f.renderSweep();
	assert.deepEqual([b.disabled, b.title, b.attrs["aria-label"], b.className], [false, "1 open threads in x. Katy reviews the threads in view and proposes keep or close; you can push back before Katy cleans up", "Sweep: ask Katy to review the 1 open threads in x", "sweep"], "this tab under the Threads filter only");
	S.view = "approvals";
	f.renderSweep();
	assert.deepEqual([b.disabled, b.title], [true, "Sweep: approvals aren't swept"]);
	S.view = "open";
	ready = false;
	f.renderSweep();
	assert.deepEqual([b.disabled, b.title, b.className], [true, "Sweep: Katy isn't serving the chat yet", "sweep"]);
	// A search narrows the Sweep to the threads in view: the matching ones, and it says so.
	ready = true;
	q = "a";
	f.renderSweep();
	assert.deepEqual([f.sweepScope().map((t) => t.id), b.attrs["aria-label"]], [["a"], "Sweep: ask Katy to review the 1 matching open threads in x"], "only the matches");
	q = "b";
	f.renderSweep();
	assert.deepEqual([f.sweepScope().length, b.disabled, b.title], [0, true, "Sweep: no threads in view"], "a match in another effort is not in view");
});

/** A localStorage for a page slice under test. */
function fakeStorage() {
	const m = new Map<string, string>();
	return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k), m };
}

/** renderSweep, sweepScope and sweep() from the page against fakes: `all` threads (each with its activity `at`), an api that takes the sweep. */
function sweepPage(opts: { stale?: () => boolean } = {}) {
	const html = page("n");
	const start = html.indexOf("var SWEEP_TIP");
	const end = html.indexOf('$("sweep").onclick = sweep;');
	const b = { disabled: false, title: "", className: "sweep", attrs: {} as Record<string, string>, setAttribute(k: string, v: string) { this.attrs[k] = v; } };
	const S: Record<string, unknown> = { view: "open" };
	const st = { all: [] as { id: string; state: string; at: number }[], ready: true, sent: [] as string[][], storage: fakeStorage(), cleared: 0 };
	const api = (_path: string, body: { threads: string[] }) => {
		st.sent.push(body.threads);
		return Promise.resolve({ ok: true, body: { thread: "sw", threads: Math.min(body.threads.length, 60) } });
	};
	const f = new Function("S", "$", "threadList", "inEffort", "inView", "effortLabel", "filterEffort", "conversationReady", "stale", "SWEEP_MAX", "byActivity", "localStorage", "location", "api", "askEffort", "APPROVER", "renderFeed", "toast", "notify", "document", "setTimeout", "PARKED_SWEEP_WEIGHT", "inSearch", "searching", "clearSearch",
		`${html.slice(start, end)}; return { renderSweep: renderSweep, sweepLoad: sweepLoad, sweepScope: sweepScope, sweep: sweep };`)(
		S, (id: string) => (id === "sweep" ? b : null), () => st.all, () => true, (t: { state: string }) => t.state !== "resolved", (k: string) => k, () => "x", () => st.ready, opts.stale ?? (() => false), 60,
		(x: { at: number }, y: { at: number }) => x.at - y.at, st.storage, { port: "1" }, api, () => "x", "k", () => {}, () => {}, () => {}, { querySelector: () => ({ scrollIntoView() {} }) }, () => 0, 0.1,
		() => true, () => false, () => { st.cleared++; },
	) as { renderSweep: () => void; sweepLoad: (n: number) => string; sweepScope: () => { id: string }[]; sweep: () => void };
	return { html, b, S, st, f };
}

test("page: Sweep near its cap: normal under 75% of SWEEP_MAX, amber (near) from there to the cap, red (over) past it, bold with a mark, said in its tooltip and label", () => {
	let stale = false;
	const { html, b, st, f } = sweepPage({ stale: () => stale });
	const css = html.match(/<style>([\s\S]*?)<\/style>/)![1]!;
	assert.ok(css.includes("#commshead .sweep.near{border-color:var(--warn);color:var(--warn);font-weight:700}") && css.includes("#commshead .sweep.over{border-color:var(--bad);color:var(--bad);font-weight:700}"), "the theme's warn and bad colours, light and dark");
	assert.ok(css.includes('#commshead .sweep.near::after{content:"\\2022"}') && css.includes('#commshead .sweep.over::after{content:"!"}'), "not colour alone: a dot when near, ! when over");
	assert.deepEqual([0, 1, 44, 45, 59, 60, 61, 78].map(f.sweepLoad), ["", "", "", "near", "near", "near", "over", "over"], "45 is 75% of 60; 60 itself is still near");
	const at = (n: number) => {
		st.all = Array.from({ length: n }, (_, i) => ({ id: `t${i}`, state: "open", at: i }));
		f.renderSweep();
		return [b.className, b.attrs["data-load"], b.title, b.attrs["aria-label"]];
	};
	const tip = "Katy reviews the threads in view and proposes keep or close; you can push back before Katy cleans up";
	assert.deepEqual(at(44), ["sweep", "normal", `44 open threads in x. ${tip}`, "Sweep: ask Katy to review the 44 open threads in x"]);
	assert.deepEqual(at(45), ["sweep near", "near", `45 open threads in x. ${tip}`, "Sweep: ask Katy to review the 45 open threads in x, close to the cap of 60"]);
	assert.deepEqual(at(60), ["sweep near", "near", `60 open threads in x. ${tip}`, "Sweep: ask Katy to review the 60 open threads in x, close to the cap of 60"]);
	assert.deepEqual(at(78), ["sweep over", "over", `78 open threads in x. Sweep takes 60 at a time; run it again for the rest. ${tip}`, "Sweep: ask Katy to review the 78 open threads in x, past the cap of 60: Sweep takes the first 60; run it again for the rest"]);
	stale = true;
	assert.deepEqual([...at(78).slice(0, 2), b.disabled], ["sweep", "normal", true], "disabled while stale, no highlight");
	stale = false;
	st.ready = false;
	assert.deepEqual(at(78).slice(0, 2), ["sweep", "normal"], "disabled, no highlight: it says why instead");
});

test("page: Sweep sends the threads in the feed's order, and a second Sweep sends the ones not yet swept first (remembered a day)", async () => {
	const { st, f } = sweepPage();
	// threadList() is by first message; the feed (and Sweep) go by activity: t77 was active first, t0 last.
	st.all = Array.from({ length: 78 }, (_, i) => ({ id: `t${i}`, state: "open", at: 78 - i }));
	const feed = st.all.map((t) => t.id).reverse();
	assert.deepEqual(f.sweepScope().map((t) => t.id), feed);
	f.sweep();
	await new Promise((r) => setImmediate(r));
	assert.deepEqual(st.sent[0]!.slice(0, 60), feed.slice(0, 60), "the first 60 the pilot sees");
	assert.equal(st.cleared, 1, "its thread opens with the search cleared, so it shows");
	// Nothing closed: the second Sweep leads with the 18 it didn't reach, then the swept ones in the feed's order.
	f.sweep();
	await new Promise((r) => setImmediate(r));
	assert.deepEqual(st.sent[1], [...feed.slice(60), ...feed.slice(0, 60)]);
	assert.deepEqual(st.sent[1]!.slice(0, 18), feed.slice(60));
	const kept = JSON.parse(st.storage.m.get("brij-swept-1")!) as Record<string, number>;
	assert.equal(Object.keys(kept).length, 78);
	// Past a day, forgotten: the feed's order again.
	const old = Date.now() - 25 * 60 * 60 * 1000;
	st.storage.setItem("brij-swept-1", JSON.stringify(Object.fromEntries(Object.keys(kept).map((k) => [k, old]))));
	assert.deepEqual(f.sweepScope().map((t) => t.id), feed);
});

// The pilot gets a control in brij for "Brij update: restart brij to get it" on a preview build (or can ask Katy to do it),
// and can collapse that banner.
test("page: a preview says its branch and commit; the preview and update lines collapse, kept per commit until a newer one; Ask Katy to restart sends a message", () => {
	const html = page("n");
	assert.ok(html.includes('if (b && b.preview) box.appendChild(previewLine(b.preview));') && html.includes("if (b && b.update && !pinsNameBrij(b.pins)) box.appendChild(updateLine(b, b.update));"), "the update line, unless the pins say brij's restart already");
	assert.ok(html.includes('t.appendChild(el("b", "", "Preview"));') && html.includes("not the hero's pinned brij"), "preview <branch> <sha>, not the pin");
	assert.ok(html.includes('up.preview ? "Preview update" : "Brij update"'), "a preview's update is its checkout's, never the pin's");
	assert.ok(html.includes('api("/api/message", { text: text, effort: askEffort(), key: APPROVER })') && html.includes('"Ask Katy to restart"'));
	// The fold, per update and per preview commit, against a fake localStorage.
	const start = html.indexOf("var BANNER_KEY");
	const end = html.indexOf("function foldButton(");
	const store: Record<string, string> = {};
	const localStorage = { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; }, removeItem: (k: string) => { delete store[k]; } };
	let redraws = 0;
	const f = new Function("localStorage", "location", "renderBanner", `${html.slice(start, end)}; return { bannerFolded: bannerFolded, foldBanner: foldBanner };`)(localStorage, { port: "47870" }, () => redraws++) as { bannerFolded: (k: { kind: string; id: string }) => boolean; foldBanner: (k: { kind: string; id: string }, on: boolean) => void };
	const u1 = { kind: "update", id: "f745289" };
	assert.equal(f.bannerFolded(u1), false);
	f.foldBanner(u1, true);
	assert.deepEqual([f.bannerFolded(u1), redraws], [true, 1]);
	assert.equal(f.bannerFolded({ kind: "update", id: "c47756a" }), false, "a newer update opens it again");
	assert.equal(f.bannerFolded({ kind: "preview", id: "x@1" }), false, "the preview line folds on its own");
	f.foldBanner(u1, false);
	assert.equal(f.bannerFolded(u1), false);
	const css = html.match(/<style>([\s\S]*?)<\/style>/)![1]!;
	assert.ok(css.includes("@media (pointer:coarse){.bannerline button{min-height:44px}}"));
});

test("Ask Katy to restart names the port brij listens on, not the page's (a forwarded port or a proxy differs)", () => {
	const html = page("n");
	const s = html.indexOf("function restartText(");
	const restartText = new Function(`${html.slice(s, html.indexOf("\n}\n", s) + 3)}; return restartText;`)() as (b: Record<string, unknown>, up: Record<string, unknown>, pagePort: string) => string;
	const preview = { branch: "fix/thing", dir: "/tmp/brij-checkout" };
	const text = restartText({ port: 41234, preview }, { preview: true, from: "aaa1111", to: "bbb2222" }, "52345");
	assert.equal(text, "Restart brij to get fix/thing bbb2222 (from the preview checkout /tmp/brij-checkout): brij:stop, then start it again on port 41234, the same token, so my open page reloads.");
	assert.match(restartText({ port: 41234 }, { from: "aaa1111", to: "bbb2222" }, "52345"), /^Restart brij to get bbb2222 \(from aaa1111\): brij:stop, then start it again on port 41234,/);
	assert.match(restartText({}, { from: "aaa1111", to: "bbb2222" }, "52345"), /on port 52345,/, "no port in the state: the page's");
	assert.ok(html.includes("var text = restartText(b, up, location.port);"), "the button sends it");
});

// Focus moves from the panel into the header, next to the Katy button.
test("page: Focus is in the header beside Katy (focus ⌖ <effort>, icon only on a phone); its popover holds the branch, PR and Check out…; the panel keeps only Threads", () => {
	const html = page("n");
	const header = html.match(/<header id="bar">[\s\S]*?<\/header>/)![0];
	// The chip sits to the left of Katy.
	assert.ok(header.indexOf('id="presencenow"') < header.indexOf('id="focuswrap"') && header.indexOf('id="focuswrap"') < header.indexOf('id="leftkaty"'), "[presence] [⌖ effort] [katy●]");
	// The crosshair and the effort's name, with no "focus" word.
	assert.match(header, /<button type="button" id="focus" data-testid="focus" aria-haspopup="dialog" aria-expanded="false" aria-controls="focuspop"><svg [^>]*stroke="currentColor"[^>]*aria-hidden="true"[^>]*><circle cx="8" cy="8" r="5"\/><circle cx="8" cy="8" r="1.6" fill="currentColor" stroke="none"\/><path d="M8 \.8v2\.6M8 12\.6v2\.6M\.8 8h2\.6M12\.6 8h2\.6"\/><\/svg><span class="helper" id="focushelp" data-testid="focus-helper" aria-hidden="true" hidden>🤝<\/span><span class="fname" id="focusname"><\/span><\/button>/, "[crosshair] <effort>: no word (the handshake hidden but when helping)");
	assert.ok(!header.includes('class="flabel"'), "no 'focus' word");
	const css = html.match(/<style>([\s\S]*?)<\/style>/)![1]!;
	assert.ok(css.includes("@media (max-width:900px){#focus .fname{display:none}"), "icon only on a phone");
	assert.ok(css.includes("@media (pointer:coarse){#focus{min-height:44px;min-width:44px;"), "44 px on touch");
	// Closed: no Focus row anywhere; open: the Focus row and Check out… in the header's popover, none in the panel.
	const S: Record<string, unknown> = { brij: { efforts: { current: "audit-log", mode: "effort", branch: "brij", efforts: EFFORTS } }, threads: {}, newByEffort: {}, effort: null, focusOpen: false };
	const p = picker(S);
	p.renderEfforts();
	assert.equal(p.dom.find("effort-where"), undefined);
	assert.equal(p.dom.$("focusname")!.textContent, "audit-log");
	assert.equal(p.dom.$("focus")!.attrs["aria-expanded"], "false");
	assert.match(p.dom.$("focus")!.title, /^Katy's focus: audit-log\. katy's focus: the main checkout is on brij → nosedive\/effort\/audit-log/);
	assert.match(p.dom.$("focus")!.attrs["aria-label"]!, /^Katy's focus: audit-log\./);
	S.focusOpen = true;
	p.renderEfforts();
	assert.equal(p.dom.$("focus")!.attrs["aria-expanded"], "true");
	const all = (n: { childNodes: unknown[] }): { attrs: Record<string, string> }[] => [n as never, ...(n.childNodes as { childNodes: unknown[] }[]).flatMap(all)];
	assert.ok(all(p.dom.$("focuspop")!).some((n) => n.attrs?.["data-testid"] === "effort-where"), "the Focus row in the popover");
	assert.ok(!all(p.dom.box).some((n) => n.attrs?.["data-testid"] === "effort-where"), "not in the panel");
	assert.ok(all(p.dom.box).some((n) => n.attrs?.["data-testid"] === "effort-viewpick"), "the Threads picker stays in the panel");
	// On a branch no effort records to, the focus says none.
	const q = picker({ brij: { efforts: { current: null, mode: "none", branch: "feat-x", efforts: EFFORTS } }, threads: {}, newByEffort: {}, effort: null, focusOpen: false });
	q.renderEfforts();
	assert.deepEqual([q.dom.$("focusname")!.textContent, q.dom.$("focus")!.className], ["no effort", "none"]);
	// On the trunk it says so in words, not only by colour and case against "no effort": Hero (work on the hero's trunk, outside any effort).
	const t = picker({ brij: { efforts: { current: null, mode: "hero", branch: "main", efforts: EFFORTS } }, threads: {}, newByEffort: {}, effort: null, focusOpen: false });
	t.renderEfforts();
	assert.deepEqual([t.dom.$("focusname")!.textContent, t.dom.$("focus")!.className], ["Hero", ""]);
	assert.match(t.dom.$("focus")!.attrs["aria-label"]!, /^Katy's focus: Hero\./);
	assert.match(t.dom.$("focus")!.title, /katy's focus: the hero, work on the hero's trunk, outside any effort; the main checkout is on main/, "its tooltip says what it means");
});

// Helping on another pilot's effort (katy-rpc 1.26.65): a handshake on the focus pill, its pilot named in the tooltip only.
test("page: on another pilot's effort the focus pill shows a handshake, and only its tooltip names whose effort it is", () => {
	const rows = [{ ...EFFORTS[0]!, lead: "pilot-b", mine: false }, { ...EFFORTS[1]!, lead: "pilot-a", mine: true }];
	const S: Record<string, unknown> = { brij: { efforts: { current: "audit-log", mode: "effort", branch: "nosedive/effort/audit-log", efforts: rows } }, threads: {}, newByEffort: {}, effort: null, focusOpen: false };
	const p = picker(S);
	p.renderEfforts();
	const focus = p.dom.$("focus")!;
	assert.equal(p.dom.$("focushelp")!.hidden, false, "the handshake shows");
	assert.equal(p.dom.$("focusname")!.textContent, "audit-log", "the pill's text is the effort alone: no pilot name");
	assert.match(focus.title, /^Helping on audit-log: pilot-b's effort\. Katy's focus: audit-log\. /);
	assert.match(focus.attrs["aria-label"]!, /^Helping on audit-log: pilot-b's effort\. Katy's focus: audit-log\./, "said to a screen reader too (the emoji is aria-hidden)");
	assert.equal(focus.className, "", "the pill looks as it does otherwise");
	assert.equal(p.dom.find("effort-helping"), undefined, "the dialog closed");
	// The dialog says it too, beside the effort's name; Focus on… names another pilot's effort's pilot.
	S.focusOpen = true;
	p.renderEfforts();
	const where = p.dom.find("effort-where")!;
	const helping = p.dom.find("effort-helping")!;
	assert.equal(helping.textContent, "🤝 Helping on audit-log: pilot-b's effort");
	assert.equal(helping.parentNode, where, "in the Focus row");
	assert.equal(where.childNodes.indexOf(helping), where.childNodes.findIndex((n) => n.className === "about") + 1, "right after the effort's name and PR");
	assert.equal(helping.title, "This effort is pilot-b's: you're helping on it, and it stays theirs");
	S.brij = { efforts: { current: "reader-search", mode: "effort", branch: "nosedive/effort/reader-search", efforts: rows } };
	p.renderEfforts();
	assert.equal(p.dom.find("effort-helping"), undefined, "not on the pilot's own effort");
	const labels = p.checkoutTargets((S.brij as { efforts: unknown }).efforts).map((t) => t.label);
	assert.ok(labels.includes("audit-log (nosedive/effort/audit-log) · pilot-b's"), "Focus on… names whose another pilot's effort is");
	assert.ok(!labels.some((l) => l.includes("pilot-a")), "never the pilot's own");
	S.focusOpen = false;
	// The pilot's own effort: no handshake, no Helping.
	S.brij = { efforts: { current: "reader-search", mode: "effort", branch: "nosedive/effort/reader-search", efforts: rows } };
	p.renderEfforts();
	assert.equal(p.dom.$("focushelp")!.hidden, true);
	assert.ok(!focus.title.includes("Helping"));
	// The handshake shows whenever mine is false; a row with no mine, or a non-boolean one, marks nothing.
	for (const row of [{ ...EFFORTS[0]!, lead: "pilot-b" }, { ...EFFORTS[0]!, lead: "pilot-b", mine: "false" }, { ...EFFORTS[0]!, lead: "pilot-b", mine: 0 }] as { lead: string; mine?: unknown }[]) {
		S.brij = { efforts: { current: "audit-log", mode: "effort", branch: "nosedive/effort/audit-log", efforts: [row] } };
		p.renderEfforts();
		assert.equal(p.dom.$("focushelp")!.hidden, true, `mine ${JSON.stringify(row.mine)}: nothing marked`);
		assert.match(focus.title, /^Katy's focus: audit-log\./);
	}
	// The hero, and a branch no effort records to, are no one's effort.
	S.brij = { efforts: { current: null, mode: "hero", branch: "main", efforts: rows } };
	p.renderEfforts();
	assert.equal(p.dom.$("focushelp")!.hidden, true);
	const css = page("n").match(/<style>([\s\S]*?)<\/style>/)![1]!;
	assert.ok(css.includes("#focus .helper[hidden]{display:none}"), "hidden stays hidden");
});

// Another pilot's effort worked on the trunk (its branch is the trunk): katy's helper marker keeps it current, mode effort.
test("page: helping on another pilot's effort that records to the trunk shows the handshake and the dialog's Helping line", () => {
	const rows = [{ name: "shaping", stage: "design", branch: "main", heroPr: null, lead: "pilot-b", mine: false }, { ...EFFORTS[0]!, lead: "pilot-a", mine: true }];
	const S: Record<string, unknown> = { brij: { efforts: { current: "shaping", mode: "effort", branch: "shaping", trunk: "main", efforts: rows } }, threads: {}, newByEffort: {}, effort: null, focusOpen: true };
	const p = picker(S);
	p.renderEfforts();
	assert.equal(p.dom.$("focushelp")!.hidden, false);
	assert.equal(p.dom.$("focusname")!.textContent, "shaping");
	assert.match(p.dom.$("focus")!.title, /^Helping on shaping: pilot-b's effort\. Katy's focus: shaping\. katy's focus: the main checkout is on shaping → main/);
	assert.equal(p.dom.find("effort-helping")!.textContent, "🤝 Helping on shaping: pilot-b's effort");
	// On the trunk's own name too.
	S.brij = { efforts: { current: "shaping", mode: "effort", branch: "main", trunk: "main", efforts: rows } };
	p.renderEfforts();
	assert.equal(p.dom.$("focushelp")!.hidden, false);
	assert.match(p.dom.$("focus")!.title, /^Helping on shaping: pilot-b's effort\./);
});

// A row with mine: false but no lead still says it is someone else's: "another pilot".
test("page: another pilot's effort with no pilot named says 'another pilot' on the pill, in the dialog and in Focus on…", () => {
	const rows = [{ ...EFFORTS[0]!, mine: false }, { ...EFFORTS[1]!, mine: false, lead: "" }];
	const S: Record<string, unknown> = { brij: { efforts: { current: "audit-log", mode: "effort", branch: "nosedive/effort/audit-log", efforts: rows } }, threads: {}, newByEffort: {}, effort: null, focusOpen: true };
	const p = picker(S);
	p.renderEfforts();
	assert.equal(p.dom.$("focushelp")!.hidden, false);
	assert.match(p.dom.$("focus")!.title, /^Helping on audit-log: another pilot's effort\./);
	assert.equal(p.dom.find("effort-helping")!.textContent, "🤝 Helping on audit-log: another pilot's effort");
	const labels = p.checkoutTargets((S.brij as { efforts: unknown }).efforts).map((t) => t.label);
	assert.ok(labels.includes("reader-search (nosedive/effort/reader-search) · another pilot's"), "an empty pilot reads as none");
});

test("page: a held Enter never confirms Focus on: arming puts the focus on Cancel, and a repeated key in the confirm does nothing", () => {
	const S: Record<string, unknown> = { brij: { efforts: { current: "audit-log", mode: "effort", branch: "nosedive/effort/audit-log", efforts: EFFORTS }, pilot: "test-pilot" }, threads: {}, effort: null };
	const p = picker(S);
	p.renderEfforts();
	p.dom.find("checkout-open")!.onclick!();
	p.dom.find("checkout-review")!.onclick!();
	assert.ok(p.dom.find("checkout-go"), "armed");
	assert.equal(p.dom.focused(), p.dom.find("checkout-cancel"), "the focus goes to Cancel, not Yes");
	(S.checkout as { armed: number }).armed = Date.now() - 1000;
	let prevented = false, stopped = false;
	p.dom.find("checkout")!.onkeydown!({ key: "Enter", repeat: true, preventDefault: () => { prevented = true; }, stopPropagation: () => { stopped = true; } });
	assert.deepEqual([prevented, stopped, p.asked.length], [true, true, 0], "a repeated Enter is swallowed past the half second");
	assert.ok(p.dom.find("checkout-go"), "still armed: the repeat neither confirmed nor cancelled");
	p.dom.find("checkout")!.onkeydown!({ key: " ", repeat: true, preventDefault: () => {}, stopPropagation: () => {} });
	assert.equal(p.asked.length, 0);
});

test("page: Esc anywhere in the focus chip or its popover closes it, focus back on the chip", () => {
	const S: Record<string, unknown> = { brij: { efforts: { current: "audit-log", mode: "effort", branch: "nosedive/effort/audit-log", efforts: EFFORTS }, pilot: "test-pilot" }, threads: {}, effort: null, focusOpen: true };
	const p = picker(S);
	p.renderEfforts();
	const esc = p.dom.$("focuswrap")!.listeners.keydown!;
	assert.ok(esc, "the listener is on the wrap (the chip and the popover), not the popover alone");
	let stopped = false;
	// From the new-effort field, the branch row or the chip itself: the event reaches the wrap.
	esc({ key: "Escape", stopPropagation: () => { stopped = true; }, preventDefault: () => {} });
	assert.deepEqual([S.focusOpen, stopped, p.dom.focused()], [false, true, p.dom.$("focus")], "closed, focus on the chip");
	assert.equal(p.dom.$("focuspop")!.hidden, true);
	// Closed, Esc on the chip is left to the page.
	stopped = false;
	esc({ key: "Escape", stopPropagation: () => { stopped = true; }, preventDefault: () => {} });
	assert.equal(stopped, false);
	// Even with the Focus on… panel open, Esc from outside it (the new-effort field) closes the popover.
	S.focusOpen = true;
	p.renderEfforts();
	p.dom.find("checkout-open")!.onclick!();
	assert.ok(p.dom.find("checkout"));
	esc({ key: "Escape", stopPropagation: () => {}, preventDefault: () => {} });
	assert.deepEqual([S.focusOpen, p.dom.find("checkout"), p.asked.length], [false, undefined, 0]);
});

// Close iteration (katy-rpc 1.27.1): on an iteration of the focused effort, an in-page choice of what follows the merge,
// then one page-only request; nothing on the hero, off an iteration, or before a choice.
test("page: Close iteration offers Start iteration N+1 or The effort is done in the popover, asks Katy page-only, and Esc cancels it", () => {
	const html = page("n");
	assert.ok(html.includes('api("/api/close-iteration", { effort: it.effort, branch: it.branch, iteration: it.n, next: next, idem: idem, key: APPROVER })'), "page-only, idempotent, naming the iteration it showed");
	const on = { current: "audit-log", mode: "effort", branch: "audit-log", iteration: { n: 2, branch: "nosedive/effort/audit-log.2" }, efforts: EFFORTS };
	const S: Record<string, unknown> = { brij: { efforts: on }, threads: {}, newByEffort: {}, effort: null, focusOpen: true };
	const p = picker(S);
	p.renderEfforts();
	const open = p.dom.find("close-iteration-open")!;
	assert.equal(open.textContent, "Close iteration 2…");
	assert.equal(open.attrs["aria-expanded"], "false");
	open.onclick!();
	const panel = p.dom.find("close-iteration")!;
	assert.ok(panel, "the choice, in the page");
	assert.equal(p.dom.focused(), p.dom.find("close-iteration-next-iteration"), "the focus on the first choice");
	assert.match(panel.textContent, /pushes it.*force-push and the merge wait for your word.*Start iteration 3.*Katy cuts iteration 3 from the trunk.*The effort is done.*Katy retires audit-log/);
	assert.equal(p.dom.find("close-iteration-go")!.disabled, true, "nothing to ask before a choice");
	const done = p.dom.find("close-iteration-next-done")!;
	done.checked = true;
	done.onchange!();
	assert.equal(p.dom.find("close-iteration"), panel, "the same node across a redraw");
	assert.equal(p.dom.find("close-iteration-go")!.disabled, false);
	// Esc cancels the choice, not the popover; nothing asked.
	let stopped = false;
	p.dom.find("close-iteration")!.onkeydown!({ key: "Escape", stopPropagation: () => { stopped = true; }, preventDefault: () => {} });
	assert.deepEqual([stopped, p.dom.find("close-iteration"), S.focusOpen, p.asked.length], [true, undefined, true, 0]);
	assert.equal(p.dom.focused(), p.dom.find("close-iteration-open"));
	// Chosen and asked: one request, the panel gone.
	p.dom.find("close-iteration-open")!.onclick!();
	const it = p.dom.find("close-iteration-next-iteration")!;
	it.checked = true;
	it.onchange!();
	p.dom.find("close-iteration-go")!.onclick!();
	assert.deepEqual(p.asked, [["/api/close-iteration", { effort: "audit-log", branch: "nosedive/effort/audit-log.2", iteration: 2, next: "iteration", idem: (p.asked[0] as [string, { idem: string }])[1].idem, key: "key" }]]);
	assert.equal(p.dom.find("close-iteration"), undefined);
	assert.equal(p.dom.find("close-iteration-open")!.disabled, true, "one request at a time");
	// Off an iteration, or on the hero: no Close iteration.
	// Off an iteration, on the hero, or helping on another pilot's effort (katy:push refuses a helper): no Close iteration.
	for (const efforts of [{ ...on, iteration: undefined }, { ...on, current: null, mode: "hero" }, { ...on, efforts: [{ ...EFFORTS[0]!, mine: false, lead: "sam" }, EFFORTS[1]!] }]) {
		const q = picker({ brij: { efforts }, threads: {}, newByEffort: {}, effort: null, focusOpen: true });
		q.renderEfforts();
		assert.equal(q.dom.find("close-iteration-open"), undefined, JSON.stringify(efforts.mode));
	}
});

// "Focus on <effort>", never "switch to"; and the popover lets the pilot say in words what Katy should focus on, so Katy
// starts a new effort with the pilot as lead.
test("page: the focus popover offers Focus on something new…, page-only to Katy (new-effort); its words survive a redraw", () => {
	const html = page("n");
	assert.ok(html.includes('input.setAttribute("placeholder", "Focus on something new\\u2026");'));
	assert.ok(html.includes('askingSecrets("/api/new-effort", { words: words, idem: "ne"') && html.includes("key: APPROVER })"), "page-only, idempotent");
	assert.ok(html.includes("nothing is created or switched until you say yes"));
	const S: Record<string, unknown> = { brij: { efforts: { current: "audit-log", mode: "effort", branch: "brij", efforts: EFFORTS } }, threads: {}, newByEffort: {}, effort: null, focusOpen: true };
	const p = picker(S);
	p.renderEfforts();
	const form = p.dom.find("focus-new")!;
	assert.ok(form, "in the popover");
	const input = p.dom.find("focus-new-text")!;
	input.value = "the telemetry dashboards";
	p.renderEfforts();
	assert.equal(p.dom.find("focus-new"), form, "the same node across a redraw");
	assert.equal(p.dom.find("focus-new-text")!.value, "the telemetry dashboards");
	for (const gone of ["Check out\\u2026\"", "\"Check out \"", "switching to"]) assert.ok(!html.includes(gone), `no ${gone}`);
});

test("page: Focus on… lists no retired effort and says which are stale; the Threads menu tags them", () => {
	const efforts = [
		{ name: "audit-log", stage: "design", branch: "nosedive/effort/audit-log", heroPr: null, quietDays: 1 },
		{ name: "old-pr", stage: "evaluate", branch: "nosedive/effort/old-pr", heroPr: 3, retired: true, quietDays: 30 },
		{ name: "dusty", stage: "design", branch: "nosedive/effort/dusty", heroPr: null, quietDays: 20 },
	];
	const S: Record<string, unknown> = { brij: { efforts: { current: "audit-log", mode: "effort", branch: "brij", efforts } }, threads: {}, newByEffort: {}, effort: null, focusOpen: true };
	const p = picker(S);
	const labels = p.checkoutTargets({ efforts, branch: "brij" }).map((t: { label: string }) => t.label);
	assert.deepEqual(labels, ["dusty (nosedive/effort/dusty) · stale, 20 days quiet", "Hero (no effort): the trunk, main"], "no retired effort; stale says so");
	p.renderEfforts();
	p.dom.find("effort-view")!.onclick!();
	assert.equal(p.dom.find("effort-old-pr")!.textContent, "old-pr · evaluateretired");
	assert.equal(p.dom.find("effort-dusty")!.textContent, "dusty · designstale");
});

// Branch only (katy-rpc 1.26.56): katy's established: false marks the effort; true, none (an older katy) or a
// non-boolean marks nothing.
test("page: the Threads menu and Focus on… mark a branch-only effort (established: false) in words, with a tooltip; true, missing or a non-boolean marks nothing", () => {
	const efforts = [
		{ name: "audit-log", stage: "design", branch: "nosedive/effort/audit-log", heroPr: null, established: true },
		{ name: "fresh", stage: "design", branch: "nosedive/effort/fresh", heroPr: null, established: false },
		{ name: "older", stage: "design", branch: "nosedive/effort/older", heroPr: null },
		{ name: "odd", stage: "design", branch: "nosedive/effort/odd", heroPr: null, established: "false" },
		{ name: "dusty", stage: "design", branch: "nosedive/effort/dusty", heroPr: null, established: false, quietDays: 20 },
		{ name: "done", stage: "evaluate", branch: "nosedive/effort/done", heroPr: null, established: false, retired: true },
	];
	const S: Record<string, unknown> = { brij: { efforts: { current: "audit-log", mode: "effort", branch: "brij", efforts } }, threads: {}, newByEffort: {}, effort: null, focusOpen: true };
	const p = picker(S);
	const labels = p.checkoutTargets({ efforts, branch: "brij" }).map((t: { label: string }) => t.label);
	assert.deepEqual(labels, [
		"fresh (nosedive/effort/fresh) · branch only",
		"older (nosedive/effort/older)",
		"odd (nosedive/effort/odd)",
		"dusty (nosedive/effort/dusty) · branch only · stale, 20 days quiet",
		"Hero (no effort): the trunk, main",
	]);
	p.renderEfforts();
	p.dom.find("effort-view")!.onclick!();
	assert.equal(p.dom.find("effort-audit-log")!.textContent.includes("branch only"), false, "established: true");
	assert.equal(p.dom.find("effort-fresh")!.textContent, "fresh · designbranch only");
	const tag = p.dom.find("effort-branch-only-fresh")!;
	assert.equal(tag.textContent, "branch only", "in words, not colour alone");
	assert.match(String(tag.title), /root is on its effort branch, not on the trunk/);
	assert.match(String(p.dom.find("effort-fresh")!.title), /Branch only: /);
	assert.equal(p.dom.find("effort-older")!.textContent, "older · design", "no established: an older katy");
	assert.ok(!p.dom.find("effort-branch-only-older"));
	assert.equal(p.dom.find("effort-odd")!.textContent, "odd · design", "a non-boolean is ignored");
	assert.equal(p.dom.find("effort-dusty")!.textContent, "dusty · designbranch onlystale");
	assert.equal(p.dom.find("effort-done")!.textContent, "done · evaluateretired", "retired says retired only");
});

/** The page's presence switch, run against a stand-in DOM: render it from `S.brij.presence` and read its buttons. */
function presenceSwitch(withSvg = true) {
	const html = page("n");
	const start = html.indexOf("function presence() {");
	const end = html.indexOf("// This page's brij and version", start);
	type Node = { tag: string; className: string; textContent: string; title?: string; type?: string; attrs: Record<string, string>; setAttribute: (k: string, v: string) => void; onclick?: () => void; kids: Node[]; appendChild: (n: Node) => void };
	const node = (tag: string, cls = "", text = ""): Node => ({ tag, className: cls, textContent: text, attrs: {}, kids: [], setAttribute(k, v) { this.attrs[k] = v; }, appendChild(n) { this.kids.push(n); } });
	const box = node("div");
	Object.defineProperty(box, "textContent", { get: () => "", set: () => { box.kids = []; } });
	const opened: string[] = [];
	const posted: unknown[] = [];
	const confirms: string[] = [];
	const S: { brij: { presence: Record<string, unknown> | null } } = { brij: { presence: null } };
	const window = { brijOpenThread: (id: string) => opened.push(id) };
	const document = withSvg ? { createElementNS: (_ns: string, tag: string) => node(tag) } : undefined;
	const f = new Function("S", "$", "el", "window", "api", "askPilot", "APPROVER", "toast", "document", `${html.slice(start, end)}; return { render: renderPresence, label: stopLabel };`)(
		S, () => box, (tag: string, cls?: string, text?: string) => node(tag, cls, text), window,
		(path: string, body: unknown) => { posted.push([path, body]); return Promise.resolve({ body: {} }); }, (o: { title: string; text: string }) => { confirms.push(`${o.title} ${o.text}`); return Promise.resolve(true); }, "key", () => undefined, document,
	) as { render: () => void; label: () => { text: string; title: string; thread: string | null; state: string | null } };
	const buttons = () => { f.render(); return box.kids; };
	const button = (value: string) => buttons().find((k) => k.attrs["data-testid"] === "presence-" + value)!;
	/** The shapes of a button's icon: its svg's children, tag and the first attribute that draws it. */
	const shape = (b: Node) => b.kids.filter((k) => k.tag === "svg").flatMap((svg) => svg.kids.map((k) => `${k.tag}:${k.attrs.d ?? k.attrs.width}`));
	/** The words beside the icon (Rest winding down or safe to switch). */
	const words = (b: Node) => b.kids.filter((k) => k.tag === "span").map((k) => k.textContent).join("");
	return { html, S, f, buttons, button, shape, words, opened, posted, confirms };
}

// Ship / Tidy / Rest (katy#154): the presence switch shows an icon per state, each with its own colour and shape, a
// tooltip with its name and meaning (katy's presence labels when it sends them, else the page's own), and an aria-label.
test("page: the presence switch shows Ship, Tidy and Rest as icons with colours, tooltips and aria-labels; the stored values are unchanged", async () => {
	const p = presenceSwitch();
	p.S.brij.presence = { presence: "here", since: "x", by: "test-pilot" };
	const all = p.buttons();
	assert.deepEqual(all.map((b) => b.attrs["data-testid"]), ["presence-here", "presence-away", "presence-stop"], "the stored values, in order");
	assert.deepEqual(all.map((b) => b.attrs["aria-label"]), ["Ship", "Tidy", "Rest"]);
	assert.deepEqual(all.map((b) => b.attrs["aria-checked"]), ["true", "false", "false"]);
	assert.deepEqual(all.map((b) => b.className), ["here on", "away", "stop"], "each state's class carries its colour");
	assert.deepEqual(all.map((b) => p.words(b)), ["", "", ""], "icons, not words");
	// A distinct shape each: a rocket, a sparkle (Sweep has the broom), a moon.
	const shapes = all.map((b) => p.shape(b).join(" "));
	assert.ok(shapes.every((s) => s.length > 0) && new Set(shapes).size === 3, "three distinct icons");
	assert.ok(/^path:M8 1\.3c2\.1 1\.5/.test(shapes[0]!) && /^path:M6\.5 2\.2 7\.8 6/.test(shapes[1]!) && /^path:M13\.2 9\.6A5\.6 5\.6/.test(shapes[2]!), "rocket, sparkle, moon");
	assert.match(all[0]!.title!, /^Ship: You're watching: katy's team builds and lands, and approvals come to you$/);
	assert.match(all[1]!.title!, /^Tidy: You're not watching: katy carries on within your rules and its asks wait for you\. Anything you do here returns you to Ship$/, "a katy that sends no presence labels: no low-risk-only promise");
	assert.match(all[2]!.title!, /^Rest: katy winds its team down/);
	// Colour is never the only cue, and each state has its own: green, blue, purple; the chosen one filled.
	for (const css of ["#presence button.here{color:var(--ok)}", "#presence button.away{color:var(--accent)}", "#presence button.stop{color:var(--rest)}", "#presence button.on.here{background:var(--ok)", "#presence button.on.away{background:var(--accent)", "#presence button.on.stop{background:var(--rest)", "--rest:#6b46c1", "--rest:#b197fc", "@media (pointer:coarse){#presence button{min-width:44px;min-height:44px;justify-content:center}}"]) assert.ok(katyPage().includes(css), css);
	// The switch is drawn into /katy (its CSS is there); the top bar keeps a read-only indicator in the same colours.
	for (const css of ["#presencenow.here{color:var(--ok)}", "#presencenow.away{color:var(--accent)}", "#presencenow.stop{color:var(--rest)}", "@media (pointer:coarse){#presencenow{width:44px;height:44px}}"]) assert.ok(p.html.includes(css), css);
	// A click sets the stored value; Rest asks first, by its name.
	p.button("away").onclick!();
	p.button("stop").onclick!();
	await new Promise((r) => setTimeout(r, 0));
	assert.deepEqual(p.posted, [["/api/presence", { presence: "away", key: "key" }], ["/api/presence", { presence: "stop", key: "key" }]]);
	assert.match(p.confirms[0]!, /^Rest\? katy winds its team down: .* until you choose Ship or Tidy\.$/);
	// No SVG support: the buttons still carry their names for assistive tech and tooltips.
	const bare = presenceSwitch(false);
	bare.S.brij.presence = { presence: "away", since: "x", by: "test-pilot" };
	assert.deepEqual(bare.buttons().map((b) => [b.attrs["aria-label"], b.kids.length]), [["Ship", 0], ["Tidy", 0], ["Rest", 0]]);
});

test("page: the presence switch takes katy's names and meanings when katy sends labels, and its own with a katy that sends none", () => {
	const p = presenceSwitch();
	const labels = { here: { name: "Graft", meaning: "the team grafts" }, away: { name: "Roam", meaning: "the team roams" }, stop: { name: "Nap", meaning: "the team naps" } };
	p.S.brij.presence = { presence: "away", since: "x", by: "test-pilot", labels };
	assert.deepEqual(p.buttons().map((b) => [b.attrs["aria-label"], b.title]), [["Graft", "Graft: the team grafts"], ["Roam", "Roam: the team roams"], ["Nap", "Nap: the team naps"]]);
	// A malformed label falls back to the page's own for that state.
	p.S.brij.presence = { presence: "away", since: "x", by: "test-pilot", labels: { here: { name: "" }, away: { name: "Roam", meaning: "the team roams" } } };
	assert.deepEqual(p.buttons().map((b) => b.attrs["aria-label"]), ["Ship", "Roam", "Rest"]);
	// A katy that sends no presence labels: the built-in names.
	p.S.brij.presence = { presence: "stop", since: "x", by: "test-pilot" };
	assert.deepEqual(p.buttons().map((b) => b.attrs["aria-label"]), ["Ship", "Tidy", "Rest"]);
	assert.equal(p.button("stop").attrs["aria-checked"], "true");
});

// Rest winds down (katy-rpc 1.26.37): katy's `windDown` on the pilot's presence drives the Rest button: Winding down…,
// then Safe to switch, beside its moon, each opening katy's Winding down thread; leaving Rest clears both.
test("page: the Rest button shows Winding down… and Safe to switch from katy's windDown, each opening its thread; an older katy's Rest is as before", async () => {
	const p = presenceSwitch();
	const { S, opened, posted } = p;

	// An older katy (no windDown), resting: the moon alone, and a click on it does nothing.
	S.brij.presence = { presence: "stop", since: "x", by: "test-pilot" };
	let b = p.button("stop");
	assert.deepEqual([p.words(b), b.className, b.attrs["data-wind-down"], b.attrs["aria-checked"], b.attrs["aria-label"]], ["", "stop on", undefined, "true", "Rest"]);
	assert.match(b.title!, /^Rest: katy winds its team down/);
	b.onclick!();
	assert.deepEqual([opened, posted], [[], []]);

	// Winding down: the words beside the moon, and a click opens the thread.
	S.brij.presence = { presence: "stop", since: "x", by: "test-pilot", windDown: { state: "winding-down", thread: "t-wind", reported: [], safeAt: null } };
	b = p.button("stop");
	assert.deepEqual([p.words(b), b.className, b.attrs["data-wind-down"], b.attrs["aria-label"]], ["Winding down…", "stop on winding-down", "winding-down", "Rest: Winding down…"]);
	assert.equal(p.shape(b).length, 1, "the moon stays");
	assert.match(b.title!, /Winding down thread/);
	b.onclick!();
	assert.deepEqual(opened, ["t-wind"]);
	assert.deepEqual(posted, [], "no presence write: it only opens the thread");

	// Safe to switch: the words say so, and a click opens the thread's steps.
	S.brij.presence = { presence: "stop", since: "x", by: "test-pilot", windDown: { state: "safe", thread: "t-wind", reported: ["ada-voss"], safeAt: "y" } };
	b = p.button("stop");
	assert.deepEqual([p.words(b), b.className, b.attrs["data-wind-down"]], ["Safe to switch", "stop on safe", "safe"]);
	assert.match(b.title!, /safe to start a new chat.*choose Ship or Tidy to resume/);
	b.onclick!();
	assert.deepEqual(opened, ["t-wind", "t-wind"]);

	// Left Rest (Ship): katy sends no windDown, and a stale one is never shown outside Rest.
	S.brij.presence = { presence: "here", since: "z", by: "test-pilot", windDown: { state: "safe", thread: "t-wind", reported: [], safeAt: "y" } };
	b = p.button("stop");
	assert.deepEqual([p.words(b), b.className, b.attrs["aria-checked"]], ["", "stop", "false"]);
	assert.deepEqual(p.f.label(), { text: "Rest", title: b.title, thread: null, state: null });
	b.onclick!();
	await new Promise((r) => setTimeout(r, 0));
	assert.deepEqual(posted, [["/api/presence", { presence: "stop", key: "key" }]], "outside Rest, Rest still sets stop");

	// A malformed windDown (no thread) is ignored.
	S.brij.presence = { presence: "stop", since: "x", by: "test-pilot", windDown: { state: "safe" } };
	assert.equal(p.words(p.button("stop")), "");

	// The Rest banner links the thread too, only with a wind-down, and names the states by katy's labels.
	assert.ok(p.html.includes('wb.setAttribute("data-testid", "wind-down-link");') && p.html.includes('"Safe to switch: see how"') && p.html.includes('"Winding down: see the thread"'));
	assert.ok(p.html.includes('sl.appendChild(el("b", "", presenceLabel(2).name + "."));') && p.html.includes('al.appendChild(el("b", "", presenceLabel(1).name + "."));'));
});

// An expanded thread shows its feat (katy-rpc 1.26.15): its name under the title, a reader link to the doc.
test("page: an expanded thread with a feat shows its name under the title, and a click opens the doc in the reader; no feat or an older katy, no line", () => {
	type Node = { tag?: string; text?: string; className?: string; href?: string; title?: string; textContent?: string; attrs: Record<string, string>; onclick?: (ev: object) => void; children: Node[]; appendChild: (c: Node) => Node; setAttribute: (k: string, v: string) => void };
	const node = (tag?: string, t?: string): Node => ({ tag, text: t, attrs: {}, children: [], appendChild(c) { this.children.push(c); return c; }, setAttribute(k, v) { this.attrs[k] = v; } });
	const document = { createElement: (tag: string) => node(tag), createTextNode: (t: string) => node(undefined, t) };
	const opened: string[] = [];
	const featLine = new Function("document", "HERO", "location", "brijOpenRead", `${RICH}${FEAT_LINE}; return featLine;`)(document, "/h", { port: "47862" }, (u: string) => opened.push(u)) as (info: unknown) => Node | null;
	const FEAT = "01a25000-0000-7000-8000-0000000f0001";
	const line = featLine({ state: "open", feat: { id: FEAT, name: "Threads carry a feat" } })!;
	assert.deepEqual([line.tag, line.className, line.attrs["data-testid"]], ["div", "featline", "thread-feat"]);
	const a = line.children[0]!;
	assert.deepEqual([a.tag, a.className, a.textContent, a.href], ["a", "readlink", "Threads carry a feat", `/read/${FEAT}`]);
	let prevented = false;
	a.onclick!({ button: 0, preventDefault: () => (prevented = true) });
	assert.deepEqual([opened, prevented], [[`/read/${FEAT}`], true], "a plain click opens the doc in the left frame's reader");
	a.onclick!({ button: 0, metaKey: true, preventDefault: () => assert.fail("a modified click keeps the browser's own") });
	const hostile = featLine({ feat: { id: FEAT, name: "<img src=x onerror=alert(1)>" } })!.children[0]!;
	assert.deepEqual([hostile.textContent, hostile.children.length], ["<img src=x onerror=alert(1)>", 0], "the name is text, never HTML");
	for (const none of [undefined, {}, { state: "open" }, { feat: null }, { feat: FEAT }, { feat: { id: "../../etc/passwd", name: "x" } }]) assert.equal(featLine(none), null, JSON.stringify(none));
	const html = page("n");
	assert.ok(html.includes("var fl = featLine(S.threads[t.id]);\n\t\t\tif (fl) box.appendChild(fl);"), "the page puts it under an expanded thread's head row");
	assert.ok(html.includes("function featLine(info)"), "the page's script carries it");
});

// Tidy auto-assign (a katy that answers find-work with `auto`): brij passes katy's `auto` on, and its Find work says katy starts the work itself.
test("page: Find work in Tidy says katy starts low-risk work itself and notes each start; in Ship it still says katy proposes and waits", () => {
	const html = page("n");
	const start = html.indexOf("window.brijFindWork = function");
	const end = html.indexOf("// This device's UI state", start);
	const toasts: string[] = [];
	const opened: string[] = [];
	const run = (body: Record<string, unknown>) => {
		const f = new Function("S", "katyEffort", "api", "notify", "toast", "window", "location", "APPROVER", "presenceLabel", `${html.slice(start, end)}; return window.brijFindWork;`)(
			{}, () => "alpha", () => Promise.resolve({ ok: true, body }), () => undefined, (text: string) => toasts.push(text), { brijOpenThread: (id: string) => opened.push(id) }, {}, "key",
			(i: number) => ({ name: ["Ship", "Tidy", "Rest"][i], meaning: "m" }),
		) as () => Promise<Record<string, unknown>>;
		return f();
	};
	return run({ idle: ["ada-ash", "bo-reed"], effort: "alpha", thread: "t1", auto: true }).then((r) => {
		assert.equal(r.auto, true);
		assert.equal(toasts.at(-1), "Katy is filling 2 idle slots in the alpha effort with low-risk work itself (Tidy): each start is noted in the new thread, and anything that needs your word waits for Ship");
		return run({ idle: ["ada-ash"], effort: "alpha", thread: "t2" });
	}).then((r) => {
		assert.equal(r.auto, false);
		assert.equal(toasts.at(-1), "Asked Katy to find work for 1 idle agent in the alpha effort: Katy proposes in the new thread, and nothing starts until you approve");
		assert.deepEqual(opened, ["t1", "t2"]);
		assert.ok(KATY_JS.includes('(r.auto ? " itself (Tidy): each start is noted in the thread now open in the chat."'), "the /katy view says so too");
	});
});

// A katy that sends no presence labels works on in away as its own rules say, building and merging where
// allowed: brij promises low-risk-only Tidy only in katy's own labels, never in its built-in words.
test("page: without katy's labels Tidy promises nothing low-risk; with them, katy's words say so", () => {
	const p = presenceSwitch();
	p.S.brij.presence = { presence: "away", since: "x", by: "test-pilot" };
	const bare = p.button("away").title!;
	assert.doesNotMatch(bare, /low-risk/);
	assert.match(p.html, /if \(labelled\(\)\) said = "katy's team does only low-risk work and never blocks on you: "/);
	assert.match(p.html, /said = "katy carries on within your rules and never blocks on you: "/);
	const told = { here: { name: "Ship", meaning: "s" }, away: { name: "Tidy", meaning: "You're not watching: the team does only low-risk work." }, stop: { name: "Rest", meaning: "r" } };
	p.S.brij.presence = { presence: "away", since: "x", by: "test-pilot", labels: told };
	assert.equal(p.button("away").title, "Tidy: You're not watching: the team does only low-risk work.");
});

// Tidy's low-risk work merges nothing, so its banner counts no PRs; the away of a katy that sends no presence labels still counts them.
test("page: the Tidy banner counts no PRs, only decisions; without katy's labels the away banner still counts PRs", () => {
	const html = page("n");
	const start = html.indexOf("function presence() {");
	const end = html.indexOf("// A preview (", start);
	type Node = { className: string; textContent: string; attrs: Record<string, string>; setAttribute: (k: string, v: string) => void; kids: Node[]; appendChild: (n: Node) => void };
	const node = (cls = "", text = ""): Node => ({ className: cls, textContent: text, attrs: {}, kids: [], setAttribute(k, v) { this.attrs[k] = v; }, appendChild(n) { this.kids.push(n); } });
	const box = node();
	Object.defineProperty(box, "textContent", { get: () => "", set: () => { box.kids = []; } });
	const look = { from: "session", kind: "look", at: "2026-01-02T00:00:00Z" };
	const S: Record<string, unknown> = { brij: { presence: null }, messages: [look, { ...look }], decisions: [{ thread: "t1" }], approvals: [] };
	const render = new Function("S", "$", "el", "BOOT", "VERSION", "document", `${html.slice(start, end)}; return renderBanner;`)(
		S, () => box, (_tag: string, cls?: string, text?: string) => node(cls, text), "boot", "v", undefined,
	) as () => void;
	const said = () => { render(); const b = box.kids.find((k) => k.attrs["data-testid"] === "away-banner")!; return b.kids.map((k) => k.textContent).join(" "); };
	const told = { here: { name: "Ship", meaning: "s" }, away: { name: "Tidy", meaning: "the team does only low-risk work" }, stop: { name: "Rest", meaning: "r" } };
	S.brij = { presence: { presence: "away", since: "2026-01-01T00:00:00Z", by: "test-pilot", labels: told } };
	assert.equal(said(), "Tidy. katy's team does only low-risk work and never blocks on you: 1 decision waiting. Do anything here to come back to Ship.");
	assert.doesNotMatch(said(), /PR/);
	S.brij = { presence: { presence: "away", since: "2026-01-01T00:00:00Z", by: "test-pilot" } };
	assert.equal(said(), "Tidy. katy carries on within your rules and never blocks on you: 2 PRs for you so far, 1 decision waiting. Do anything here to come back to Ship.");
});

// An agent whose approval card has waited over 2 minutes is `blocked` on katy's roster, when katy sends it; /katy says so.
test("/katy shows a blocked agent (its card waiting over 2 minutes); a roster without blocked or a malformed one shows none", async () => {
	const { poolView } = await import("./agents.ts");
	const since = new Date(Date.now() - 180_000).toISOString();
	const agents = poolView("/nowhere", {
		roster: [
			{ name: "ada-voss", busy: true, activeAt: null, worktree: { path: "/w/feat-a", branch: "a" }, blocked: { card: "c1", since } },
			{ name: "milo-hart", busy: true, activeAt: null, worktree: { path: "/w/feat-b", branch: "b" } },
			{ name: "kit-lane", busy: true, activeAt: null, worktree: { path: "/w/feat-c", branch: "c" }, blocked: { card: 7 } },
		],
	});
	assert.deepEqual(agents.map((a) => a.blocked), [{ card: "c1", since }, null, null]);
	const html = katyPage({ why: null, agents });
	assert.equal(html.split('data-testid="katy-blocked"').length, 2, "one blocked chip");
	assert.match(html, /data-agent="ada-voss"[^]*?<span class="st blocked" data-testid="katy-blocked" title="Its approval card has waited since 3 min ago: it waits for you; in Tidy katy fills a free slot meanwhile">blocked<\/span>/);
});

/**
 * The first element in `html` whose start tag has `attr="value"`, wherever the attribute sits in the tag (nosedive-brij#187):
 * its tag, its attributes (as written, still escaped), its content and the whole of it, the end found by counting the
 * same tag's nesting. Null when there's none.
 */
function tagged(html: string, attr: string, value: string): { tag: string; attrs: Record<string, string>; inner: string; outer: string } | null {
	const starts = /<([a-z][a-z0-9]*)\b([^>]*)>/g;
	for (let m = starts.exec(html); m; m = starts.exec(html)) {
		const attrs = Object.fromEntries([...m[2]!.matchAll(/([\w-]+)="([^"]*)"/g)].map((a) => [a[1]!, a[2]!]));
		if (attrs[attr] !== value) continue;
		const tag = m[1]!;
		const open = m.index + m[0].length;
		const edges = new RegExp(`<(/?)${tag}\\b[^>]*>`, "g");
		edges.lastIndex = open;
		let depth = 1;
		for (let e = edges.exec(html); e; e = edges.exec(html)) {
			depth += e[1] ? -1 : 1;
			if (!depth) return { tag, attrs, inner: html.slice(open, e.index), outer: html.slice(m.index, e.index + e[0].length) };
		}
		return null;
	}
	return null;
}

// A busy agent waiting on background work of its own carries `waiting` (katy-rpc 1.27.5, nosedive-brij#153); an idle one
// whose wait timed out carries `staleWait`. /katy shows a chip and a quiet note, their state in their text.
test("/katy shows a waiting agent's chip with what and age, an idle one's stale wait as a note, and neither without them", async () => {
	const { poolView } = await import("./agents.ts");
	const now = Date.now();
	const since = new Date(now - 4 * 60_000 - 5_000).toISOString();
	const at = new Date(now - 30 * 60_000).toISOString();
	const agents = poolView("/nowhere", {
		roster: [
			{ name: "ada-voss", busy: true, activeAt: null, worktree: { path: "/w/feat-a", branch: "a" }, waiting: { what: "CI on 1c4dcf6", since } },
			{ name: "milo-hart", busy: true, activeAt: null, worktree: { path: "/w/feat-b", branch: "b" }, waiting: null },
			{ name: "iris-quill", busy: false, activeAt: null, worktree: null, waiting: null, staleWait: { agent: "iris-quill", what: "VM <booting>", since, at } },
			{ name: "otto-marsh", busy: false, activeAt: null, worktree: null },
			// Malformed, or not as katy sends them: a wait on an idle agent, a stale wait on a busy one, a wait missing its since.
			{ name: "nell-keane", busy: false, activeAt: null, worktree: null, waiting: { what: "CI", since } },
			{ name: "felix-lund", busy: true, activeAt: null, worktree: { path: "/w/feat-f", branch: "f" }, staleWait: { what: "CI", since, at } },
			{ name: "june-pryce", busy: true, activeAt: null, worktree: { path: "/w/feat-j", branch: "j" }, waiting: { what: "CI" } },
		],
	});
	assert.deepEqual(agents.map((a) => a.waiting), [{ what: "CI on 1c4dcf6", since }, null, null, null, null, null, null]);
	assert.deepEqual(agents.map((a) => a.staleWait), [null, null, { what: "VM <booting>", since, at }, null, null, null, null]);
	const html = katyPage({ why: null, agents });
	assert.equal(html.split('data-testid="katy-waiting"').length, 2, "one waiting chip");
	assert.equal(html.split('data-testid="katy-stale-wait"').length, 2, "one stale-wait note");
	const utc = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
	const text = (inner: string) => inner.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
	// An element's accessible name, as accname computes it for these: a role that can be named (a generic span or a p
	// can't), then its aria-labelledby, here its own id, so the text of its own content (hidden `.sr` text counts, a title
	// doesn't).
	const accName = (el: { attrs: Record<string, string>; inner: string }) => {
		const role = el.attrs.role;
		assert.ok(role && ["note", "group", "status", "region"].includes(role), `a nameable role, not ${role}`);
		assert.equal(el.attrs["aria-labelledby"], el.attrs.id, "named by aria-labelledby, its own id");
		return text(el.inner);
	};
	const row = (name: string) => tagged(html, "data-agent", name)!.outer;
	const chip = tagged(row("ada-voss"), "id", "katy-wait-ada-voss")!;
	assert.ok(chip, "ada-voss's row has the chip");
	assert.deepEqual([chip.tag, chip.attrs.class, chip.attrs["data-testid"]], ["span", "st waiting", "katy-waiting"]);
	// Readable without colour: it names itself from its own content, the state, what, age and since when, visible but for
	// the start (`.sr`); the age never wraps away from its dot, and /katy's script moves it on (data-since); the tooltip
	// words since when as the accessible name does, never a raw ISO string.
	assert.equal(accName(chip), `waiting: CI on 1c4dcf6 · 4m, since ${utc(since)}`);
	const chipAge = tagged(chip.inner, "class", "age")!;
	assert.deepEqual([chipAge.attrs["data-since"], chipAge.attrs["data-age"], text(chipAge.inner)], [since, "chip", "· 4m"]);
	assert.equal(text(tagged(chip.inner, "class", "sr")!.inner), `, since ${utc(since)}`);
	assert.equal(tagged(chip.inner, "datetime", since)?.tag, "time");
	assert.equal(text(chip.attrs.title!), `Waiting on CI on 1c4dcf6, since ${utc(since)}: background work of its own; Katy counts it busy until that work ends`);
	const note = tagged(row("iris-quill"), "id", "katy-stale-iris-quill")!;
	assert.ok(note, "iris-quill's row has the note");
	assert.deepEqual([note.tag, note.attrs.class, note.attrs["data-testid"]], ["p", "note mute", "katy-stale-wait"]);
	// On a touch screen too (no tooltip): when it went stale is in plain sight, with its age, and moves on.
	assert.equal(accName(note), `wait went stale: VM <booting> · 30m ago, waiting since ${utc(since)}, stale since ${utc(at)}`);
	assert.equal(text(note.inner.replace(tagged(note.inner, "class", "sr")!.outer, "")), "wait went stale: VM <booting> · 30m ago", "visible text");
	const noteAge = tagged(note.inner, "class", "age")!;
	assert.deepEqual([noteAge.attrs["data-since"], noteAge.attrs["data-age"]], [at, "note"]);
	assert.equal(text(note.attrs.title!), `It waited on VM <booting> since ${utc(since)}, until Katy's waiting timeout turned it idle at ${utc(at)}`);
	for (const t of [chip.attrs.title!, note.attrs.title!]) assert.doesNotMatch(t, /\d{4}-\d\d-\d\dT/, "no raw ISO in a tooltip");
	// Neither in any other row.
	for (const n of ["milo-hart", "otto-marsh", "nell-keane", "felix-lund", "june-pryce"]) assert.doesNotMatch(row(n), /katy-waiting|katy-stale-wait/, n);
	// An older katy (no waiting field): no chip, no note.
	const old = katyPage({ why: null, agents: poolView("/nowhere", { roster: [{ name: "ada-voss", busy: true, activeAt: null, worktree: { path: "/w/a", branch: "a" } }] }) });
	assert.doesNotMatch(old, /data-testid="katy-waiting"|data-testid="katy-stale-wait"/);
});

test("shortAge says a chip's age: <1m, minutes, hours, days, and nothing for a date that doesn't parse", async () => {
	const { shortAge } = await import("./page.ts");
	const now = Date.parse("2026-01-02T00:00:00Z");
	assert.equal(shortAge(new Date(now - 20_000).toISOString(), now), "<1m");
	assert.equal(shortAge(new Date(now - 40_000).toISOString(), now), "1m");
	assert.equal(shortAge(new Date(now - 4 * 60_000).toISOString(), now), "4m");
	assert.equal(shortAge(new Date(now - 4 * 60_000 - 20_000).toISOString(), now), "4m");
	assert.equal(shortAge(new Date(now - 3 * 3_600_000 - 20 * 60_000).toISOString(), now), "3h");
	assert.equal(shortAge(new Date(now - 3 * 86_400_000).toISOString(), now), "3d");
	assert.equal(shortAge(new Date(now + 60_000).toISOString(), now), "<1m");
	assert.equal(shortAge("not a date", now), "");
	assert.equal(shortAge(null, now), "");
});

// nosedive-brij#187: between roster draws and reloads (a reload waits while the pilot types; roster events may stop),
// /katy's script moves each waiting chip's and stale note's age on, counted as shortAge counts, while it is shown.
test("/katy's script moves a waiting chip's and a stale note's age on between roster draws, as shortAge counts, only while shown", async () => {
	const { shortAge } = await import("./page.ts");
	const now = Date.now();
	// Off each rounding edge by 20 s, so the few ms the test takes can't tip one.
	const offsets = [20_000, 50_000, 7 * 60_000 + 20_000, 59 * 60_000 + 20_000, 2 * 3_600_000 + 20_000, 47 * 3_600_000, 3 * 86_400_000];
	const iso = (ms: number) => new Date(now - ms).toISOString();
	const spans = offsets.flatMap((ms) => [poolEl("SPAN", { "data-since": iso(ms), "data-age": "chip" }, [], { textContent: "· stale" }), poolEl("SPAN", { "data-since": iso(ms), "data-age": "note" }, [], { textContent: "· stale" })]);
	const odd = poolEl("SPAN", { "data-since": "not a date", "data-age": "chip" }, [], { textContent: "· 4m" });
	// Some other element with a data-since but no data-age: not an age the tick draws, so it keeps its text.
	const other = poolEl("TIME", { "data-since": iso(50_000) }, [], { textContent: "kept" });
	const body = poolEl("BODY", {}, [...spans, odd, other]);
	const document = { visibilityState: "visible", activeElement: null, getElementById: () => null, querySelector: (q: string) => body.querySelector(q), querySelectorAll: (q: string) => body.querySelectorAll(q), addEventListener() {} };
	const intervals: [() => void, number][] = [];
	new Function("window", "document", "location", "setInterval", "askPilot", "sessionStorage", "setTimeout", "navigator", KATY_JS)({}, document, { reload() {} }, (f: () => void, ms: number) => intervals.push([f, ms]), () => Promise.resolve(true), { getItem: () => null, setItem() {} }, () => 0, {});
	const tick = intervals.find(([, ms]) => ms === KATY_AGE_TICK_MS)?.[0];
	assert.ok(tick && KATY_AGE_TICK_MS < KATY_RELOAD_MS, "a tick of its own, more often than the reload");
	document.visibilityState = "hidden";
	tick!();
	assert.ok(spans.every((s) => s.textContent === "· stale"), "hidden: nothing moves");
	document.visibilityState = "visible";
	tick!();
	const t = Date.now();
	const want = offsets.flatMap((ms) => {
		const s = shortAge(iso(ms), t);
		return [`· ${s}`, `· ${s === "<1m" ? "just now" : `${s} ago`}`];
	});
	assert.deepEqual(spans.map((s) => s.textContent), want);
	assert.deepEqual(want.slice(0, 6), ["· <1m", "· just now", "· 1m", "· 1m ago", "· 7m", "· 7m ago"]);
	assert.equal(odd.textContent, "· 4m", "a since that doesn't parse is left as drawn");
	assert.equal(other.textContent, "kept", "only the age spans move");
});

// Parked threads (katy-rpc 1.26.68): ideas or specs kept for later, out of the sweep's way.
/** The page's own parkedInEffort: the one filter for the open parked threads in this effort. */
const parkedInEffortSrc = (html: string) => /function parkedInEffort\(list\) \{[^\n]*\}/.exec(html)![0];
/** The Open tab's views row and Include parked box, against the fake DOM. */
function parkedViews(S: Record<string, any>, threads: { id: string; state: string }[], fresh: Set<string> = new Set()) {
	const html = page("n");
	const src = html.slice(html.indexOf("// A parked thread's mark"), html.indexOf("// An approval note's live line")) + html.slice(html.indexOf("function renderViews(list) {"), html.indexOf("// What the effort filter hides from this tab"));
	const dom = fakeDom();
	const views = dom.el("div");
	const note = dom.el("div");
	const log: string[] = [];
	const kindChip = (k: string, n: number) => { const c = dom.el("span", `kind ${k}`, n > 1 ? `${n} decisions` : "Decide"); c.setAttribute("data-testid", `kind-${k}`); return c; };
	const deps: Record<string, unknown> = {
		S, $: (id: string) => (id === "views" ? views : id === "viewsnote" ? note : null), el: dom.el, threadList: () => threads, inEffort: () => true, inSearch: () => true, searching: () => false,
		inView: (t: { state: string }, v: string) => (v === "open" ? t.state === "open" : v === "resolved" ? t.state === "resolved" : false), isApproval: () => false,
		isParked: (t: { id: string }) => Boolean(S.threads[t.id]?.parked), isSnoozed: () => false, saveView() {}, armSnoozes() {}, isNew: (t: { id: string }) => fresh.has(t.id), kindChip, katyName: () => "Katy",
		saveIncludeParked: () => log.push(`save:${S.includeParked}`), renderFeed: () => log.push("redraw"), anyExpanded: () => false, Fold: {}, stowThread() {},
		renderHidden: (b: FakeEl) => { b.textContent = ""; }, renderSweep() {}, toBottomNext: false,
	};
	const f = new Function(...Object.keys(deps), `${src}; return { renderViews, inFeed };`)(...Object.values(deps)) as { renderViews: (l: unknown[]) => void; inFeed: (t: unknown, v: string) => boolean };
	const draw = () => { f.renderViews(threads); return views; };
	const box = () => draw().childNodes.find((c) => c.attrs["data-testid"] === "include-parked");
	const why = () => { draw(); return note.childNodes.find((c) => c.attrs["data-testid"] === "parked-why"); };
	return { ...f, draw, box, why, log };
}
const parkedState = (ids: string[], extra: Record<string, unknown> = {}): Record<string, any> => ({ view: "open", decisions: [], approvals: [], includeParked: false, threads: Object.fromEntries(ids.map((id) => [id, id.startsWith("p") ? { parked: { at: null, by: "pilot" } } : {}])), ...extra });

test("page: Include parked (N) is a checkbox on the Open tab's row, off by default, its count, New and Decide on its label; the Open count is what the list shows", () => {
	const html = page("n");
	assert.ok(html.includes("includeParked: loadIncludeParked()"), "read from this browser on each load");
	assert.ok(html.includes('function isParked(t) { return t.state !== "resolved" && Boolean(S.threads && S.threads[t.id] && S.threads[t.id].parked); }'), "no parked from an older katy: none is parked");
	assert.ok(!html.includes("parkedHead") && !html.includes("parkedOpen") && !html.includes("parked-group"), "no Parked (N) group line");
	const css = html.match(/<style>([\s\S]*?)<\/style>/)![1]!;
	assert.ok(css.includes("#views label.inclparked:focus-within{outline:2px solid var(--accent)") && css.includes("@media (pointer:coarse){#views label.inclparked{min-height:44px}}"));
	const threads = [{ id: "t1", state: "open" }, { id: "p1", state: "open" }, { id: "t2", state: "open" }, { id: "p2", state: "open" }, { id: "p3", state: "open" }, { id: "c1", state: "resolved" }];
	const S = parkedState(threads.map((t) => t.id));
	const v = parkedViews(S, threads);
	const lb = v.box()!;
	const cb = lb.childNodes[0]! as FakeEl & { checked: boolean };
	assert.deepEqual([lb.tagName, lb.textContent, cb.tagName, cb.type, cb.checked, cb.attrs["aria-label"]], ["LABEL", "Include parked (3)", "INPUT", "checkbox", false, "Include parked (3)"]);
	assert.match(lb.title, /^Show the parked threads, in time order among the open ones/);
	assert.equal(v.draw().childNodes[0]!.textContent, "Open (2)", "off: the Open count leaves out the parked threads it hides");
	// A tick: on, remembered, redrawn; the Open count takes them in.
	cb.checked = true;
	cb.onchange!();
	assert.deepEqual([S.includeParked, v.log], [true, ["save:true", "redraw"]]);
	assert.equal(v.draw().childNodes[0]!.textContent, "Open (5)");
	const on = v.box()!;
	assert.deepEqual([(on.childNodes[0] as FakeEl & { checked: boolean }).checked, on.textContent], [true, "Include parked (3)"]);
	assert.match(on.title, /^Hide/);
	// Katy's word leaves a thread parked but New, and a parked thread may hold an open Decide: the label says both, off or on.
	S.includeParked = false;
	S.decisions = [{ thread: "p3" }, { thread: "p3" }, { thread: "t1" }];
	const busy = parkedViews(S, threads, new Set(["p2", "t2"]));
	const b = busy.box()!;
	assert.equal(b.textContent, "Include parked (3, 1 new)2 decisions");
	assert.equal(b.childNodes.find((c) => c.attrs["data-testid"] === "parked-decide")?.textContent, "2 decisions", "only the parked threads' Decides");
	assert.equal((b.childNodes[0] as FakeEl).attrs["aria-label"], "Include parked (3), 2 decisions, 1 new");
	assert.equal(busy.draw().childNodes[0]!.textContent, "Open (2, 1 new)", "the Open tab's New leaves out the hidden parked one: it's on the box");
	// Other tabs, or no parked thread: no box.
	S.view = "resolved";
	assert.equal(parkedViews(S, threads).box(), undefined, "only the Open tab has it");
	S.view = "open";
	const none = threads.filter((t) => !t.id.startsWith("p"));
	assert.equal(parkedViews(parkedState(none.map((t) => t.id)), none).box(), undefined, "nothing parked: no box");
	// inFeed: off hides parked threads from the Open tab only.
	assert.deepEqual([v.inFeed({ id: "p1", state: "open" }, "open"), v.inFeed({ id: "t1", state: "open" }, "open")], [false, true]);
	S.includeParked = true;
	assert.equal(v.inFeed({ id: "p1", state: "open" }, "open"), true);
	assert.ok(!css.includes(".inclparked .asked"), "no dead rule: the label's New count sits in its text span");
});

test("page: ticked by a link (a parked thread opened from elsewhere), the box says why parked threads show, till the pilot unticks it", () => {
	const threads = [{ id: "t1", state: "open" }, { id: "p1", state: "open" }];
	const S = parkedState(threads.map((t) => t.id), { includeParked: true, parkedByLink: true });
	const v = parkedViews(S, threads);
	const lb = v.box()!;
	const cb = lb.childNodes[0]! as FakeEl & { checked: boolean };
	// One wording, PARKED_WHY, for the tooltip, the aria-label and the touch line, so they can't drift apart.
	const reason = "ticked when you opened a parked thread; untick it to hide them again";
	assert.ok(page("n").includes(`var PARKED_WHY = "T${reason.slice(1)}";`), "the reason is written once");
	assert.ok(lb.title.startsWith(`T${reason.slice(1)}. Hide the parked threads`), lb.title);
	assert.equal(lb.attrs["data-by-link"], "1");
	assert.equal(cb.attrs["aria-label"], `Include parked (1), ${reason}`);
	assert.equal(lb.textContent, "Include parked (1)", "the row stays as short as before: the why is on its tooltip and its label");
	// A touch screen has no tooltip: the why is also a muted line under the tabs (out of the row, which scrolls sideways).
	const why = v.why()!;
	assert.deepEqual([why.className, why.textContent], ["hidden-note parkedwhy", `Include parked: ${reason}.`]);
	const css = page("n").match(/<style>([\s\S]*?)<\/style>/)![1]!;
	// Two rules, not one selector list: a browser without :has() drops only the empty-gap guard, and the line stays
	// hidden for a mouse there too.
	assert.ok(css.includes("@media (hover:hover){.hidden-note.parkedwhy{display:none}#viewsnote:has(>.parkedwhy:only-child){display:none}}"), "with a mouse the tooltip says it: no line, and no empty gap under the tabs");
	// The pilot's own untick, or tick, is theirs: the why goes.
	cb.checked = false;
	cb.onchange!();
	assert.deepEqual([S.includeParked, S.parkedByLink], [false, false]);
	assert.equal(v.why(), undefined, "unticked: no line");
	cb.checked = true;
	cb.onchange!();
	const mine = v.box()!;
	assert.match(mine.title, /^Hide the parked threads/);
	assert.equal(mine.attrs["data-by-link"], undefined);
	assert.equal(v.why(), undefined, "ticked by the pilot: no line");
	// Off, a stale parkedByLink says nothing.
	const stale = parkedViews(parkedState(["t1", "p1"], { parkedByLink: true }), threads);
	assert.match(stale.box()!.title, /^Show the parked threads/);
	assert.equal(stale.why(), undefined);
	// Another tab, or no parked thread left in this effort: no line.
	S.includeParked = true;
	S.parkedByLink = true;
	S.view = "resolved";
	assert.equal(v.why(), undefined, "only the Open tab");
	S.view = "open";
	const none = [{ id: "t1", state: "open" }];
	assert.equal(parkedViews(parkedState(["t1"], { includeParked: true, parkedByLink: true }), none).why(), undefined, "nothing parked here");
});

test("page: one filter, parkedInEffort, counts the open parked threads in this effort for the box, the hidden ones' notes and Park's toast", () => {
	const html = page("n");
	const S: Record<string, any> = { closed: {}, threads: { p1: { parked: {} }, p2: { parked: {} }, p3: { parked: {} }, t1: {} } };
	const threads = [
		{ id: "p1", state: "open", effort: "a", messages: [{}] },
		{ id: "p2", state: "open", effort: "b", messages: [{}] },
		{ id: "p3", state: "open", effort: "a", messages: [{ approval: {} }] },
		{ id: "t1", state: "open", effort: "a", messages: [{}] },
	];
	const src = html.slice(html.indexOf("function isApproval(t)"), html.indexOf("function renderViews(list)")) + parkedInEffortSrc(html) + html.slice(html.indexOf("function isParked(t)"), html.indexOf("// What the threads weigh toward Sweep's marks"));
	const parkedInEffort = new Function("S", "threadList", "inEffort", `${src}; return parkedInEffort;`)(S, () => threads, (t: { effort: string }) => t.effort === "a") as (list?: unknown[]) => { id: string }[];
	assert.deepEqual(parkedInEffort().map((t) => t.id), ["p1"], "this effort's, open, not an approval card");
	assert.deepEqual(parkedInEffort(threads).map((t) => t.id), ["p1"], "of a given list (renderFeed's, searched), still this effort's: another effort's parked thread never counts (#139)");
	assert.deepEqual(parkedInEffort([threads[1], threads[3]]).map((t) => t.id), [], "a list of only another effort's parked thread and an open one: none");
	assert.ok(html.includes("\t\tvar parked = parkedInEffort();"), "the box");
	assert.ok(html.includes('var hiddenParked = S.view === "open" && !S.includeParked ? parkedInEffort(list) : [];'), "the hidden ones' notes");
	assert.ok(html.includes('Include parked (" + parkedInEffort().length + ")'), "Park's toast");
	assert.ok(!html.includes("filter(inEffort).filter(isParked)") && html.split('inView(t, "open") && isParked(t)').length === 2, "no filter of its own anywhere else");
});

test("page: Include parked is remembered in this browser, per brij; a broken storage reads as off", () => {
	const html = page("n");
	const src = html.slice(html.indexOf("// Include parked (the Open tab's checkbox)"), html.indexOf("// Every write from this page carries"));
	const store = new Map<string, string>();
	const localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
	const S: Record<string, unknown> = {};
	const make = (ls: unknown) => new Function("S", "localStorage", "location", `${src}; return { loadIncludeParked, loadParkedByLink, saveIncludeParked };`)(S, ls, { port: "4100" }) as { loadIncludeParked: () => boolean; loadParkedByLink: () => boolean; saveIncludeParked: () => void };
	const f = make(localStorage);
	assert.deepEqual([f.loadIncludeParked(), f.loadParkedByLink()], [false, false], "off by default");
	S.includeParked = true;
	f.saveIncludeParked();
	assert.deepEqual([...store], [["brij-include-parked-4100", "1"]]);
	assert.deepEqual([f.loadIncludeParked(), f.loadParkedByLink()], [true, false]);
	// Ticked by a link: on, and a reload still says why.
	S.parkedByLink = true;
	f.saveIncludeParked();
	assert.deepEqual([...store], [["brij-include-parked-4100", "link"]]);
	assert.deepEqual([f.loadIncludeParked(), f.loadParkedByLink()], [true, true]);
	S.includeParked = false;
	f.saveIncludeParked();
	assert.deepEqual([store.size, f.loadIncludeParked(), f.loadParkedByLink()], [0, false, false]);
	assert.ok(page("n").includes("includeParked: loadIncludeParked(), parkedByLink: loadParkedByLink()"));
	const broken = make({ getItem() { throw new Error("denied"); }, setItem() { throw new Error("denied"); }, removeItem() { throw new Error("denied"); } });
	assert.deepEqual([broken.loadIncludeParked(), broken.loadParkedByLink()], [false, false]);
	assert.doesNotThrow(() => broken.saveIncludeParked());
});

test("page: off, the Open list hides parked threads; on, they keep their place by time among the open ones, each marked Parked; a search counts the hidden ones that match", () => {
	const html = page("n");
	const body = html.slice(html.indexOf("\tvar list = threadList().filter(inEffort).filter(shownInSearch);"), html.indexOf("\tfunction drawThread(t) {"));
	const inFeedSrc = /function inFeed\(t, view\) \{[^\n]*\}/.exec(html)![0];
	const dom = fakeDom();
	const feed = dom.el("div");
	const threads = [
		{ id: "t1", state: "open", at: 1, title: "alpha open" },
		{ id: "p1", state: "open", at: 2, title: "alpha parked" },
		{ id: "t2", state: "open", at: 3, title: "beta open" },
		{ id: "p2", state: "open", at: 4, title: "beta parked" },
	];
	const S: Record<string, any> = { ...parkedState(threads.map((t) => t.id)), search: "", outbox: [] };
	const isParked = (t: { id: string }) => Boolean(S.threads[t.id].parked);
	const inSearch = (t: { title: string }) => S.search === "" || t.title.includes(S.search);
	const counts: unknown[] = [];
	const drawThread = (t: { id: string }) => { const d = dom.el("div", isParked(t) ? "thread open parked" : "thread open"); d.setAttribute("data-thread", t.id); feed.appendChild(d); };
	const deps: Record<string, unknown> = {
		S, feed, el: dom.el, drawThread, isParked, isSnoozed: () => false, inSearch, shownInSearch: inSearch, threadList: () => threads, inEffort: () => true, inView: () => true,
		byActivity: (a: { at: number }, b: { at: number }) => a.at - b.at, renderViews() {}, renderSearchCount: (...a: unknown[]) => counts.push(a), conversationReady: () => true, conversationWhy: () => "",
		syncComposer() {}, searching: () => S.search !== "", katyName: () => "Katy", effortLabel: (x: string) => x, filtering: () => false, filterEffort: () => "*",
	};
	const draw = () => {
		feed.textContent = "";
		counts.length = 0;
		new Function(...Object.keys(deps), `${inFeedSrc}\n${parkedInEffortSrc(html)}\n${body}`)(...Object.values(deps));
		return feed.childNodes.map((c) => c.attrs["data-thread"] ?? c.textContent);
	};
	assert.deepEqual(draw(), ["t1", "t2"], "off: no parked thread, and no line for them");
	S.includeParked = true;
	assert.deepEqual(draw(), ["t1", "p1", "t2", "p2"], "on: in time order among the open ones, not a block");
	S.search = "beta";
	assert.deepEqual([draw(), counts], [["t2", "p2"], [[2, 0]]], "on, under a search: the parked ones that match count and show");
	S.includeParked = false;
	assert.deepEqual([draw(), counts], [["t2"], [[1, 1]]], "off, under a search: the count says one parked thread also matches");
	S.search = "parked";
	assert.deepEqual(draw(), ["No open threads match “parked”. 2 parked threads match but are hidden: tick Include parked to see them. Esc clears the search."]);
	S.search = "";
	S.threads.t1.parked = S.threads.t2.parked = { at: null, by: "katy" };
	assert.deepEqual(draw(), ["No open threads. 4 parked threads are hidden: tick Include parked to see them. Say something to Katy."], "only parked threads, off: the empty line says they're there");
	// The marks: a Parked chip on its row and its head, the thread muted.
	assert.ok(html.includes("if (isParked(t)) line.appendChild(parkChip());"), "on its row");
	assert.ok(html.includes("if (pkc) hr.appendChild(parkChip());"), "on its head, expanded");
	assert.ok(html.includes('var fb = el("div", "thread folded " + t.state + pkc);') && html.includes('var box = el("div", "thread " + t.state + pkc + (isNew(t) ? " asknew" : ""));'), "muted, folded or not");
	const css = html.match(/<style>([\s\S]*?)<\/style>/)![1]!;
	assert.ok(css.includes(".thread.parked{border-style:dotted}") && css.includes(".thread.parked .line .gist{color:var(--mute)}") && css.includes(".parkchip{"));
	const chip = new Function("el", `${html.slice(html.indexOf("function parkChip()"), html.indexOf("// Include parked (N): the Open tab's checkbox"))}; return parkChip;`)(dom.el)() as FakeEl;
	assert.deepEqual([chip.textContent, chip.attrs["data-testid"], chip.className], ["Parked", "parked-chip", "parkchip"]);
});

// Snoozed threads (brij#91): Open leaves them out while they're snoozed; the Snoozed tab lists only them, the soonest first.
/** The tabs row, inFeed, inView and the snooze helpers, against the fake DOM, a clock the test moves and a fake timer. */
function snoozedViews(S: Record<string, any>, threads: { id: string; state: string }[], at: { now: number }) {
	const html = page("n");
	const inFeedSrc = /function inFeed\(t, view\) \{[^\n]*\}/.exec(html)![0];
	const src = `${inFeedSrc}\n${html.slice(html.indexOf("function isApproval(t)"), html.indexOf("// Whether any of these threads is expanded"))}`;
	const dom = fakeDom();
	const views = dom.el("div");
	const note = dom.el("div");
	const timers: { fn: () => void; ms: number }[] = [];
	const log = { redraws: 0, saves: 0 };
	class Clock extends Date { static now() { return at.now; } }
	const deps: Record<string, unknown> = {
		S, Date: Clock, $: (id: string) => (id === "viewsnote" ? note : views), el: dom.el, isNew: () => false, threadList: () => threads, inEffort: () => true, filterEffort: () => "*", effortLabel: (k: string) => k,
		anyExpanded: () => false, Fold: { setAll() {} }, stowThread() {}, renderFeed: () => log.redraws++, toBottomNext: false, renderSweep() {}, inSearch: () => true, searching: () => false,
		isParked: () => false, parkedInEffort: () => [], saveView: () => log.saves++,
		setTimeout: (fn: () => void, ms: number) => timers.push({ fn, ms }), clearTimeout: (n: number | null) => { if (n) timers[n - 1]!.fn = () => {}; },
	};
	const f = new Function(...Object.keys(deps), `${src}; return { renderViews, inFeed, inView, isSnoozed, bySnooze };`)(...Object.values(deps)) as {
		renderViews: (l: unknown[]) => void; inFeed: (t: unknown, v: string) => boolean; inView: (t: unknown, v: string) => boolean; isSnoozed: (t: unknown) => boolean; bySnooze: (a: unknown, b: unknown) => number;
	};
	const draw = () => { f.renderViews(threads); return views.childNodes; };
	return { ...f, draw, tabs: () => draw().map((b) => b.textContent), timers, log };
}

test("page: a Snoozed (N) tab beside Open lists only the snoozed threads, soonest first; Open leaves them out, and one whose snooze ends rejoins Open with no reload", () => {
	const t0 = Date.parse("2026-12-18T10:00:00.000Z");
	const at = { now: t0 };
	const threads = [["t1", "open"], ["s1", "open"], ["s2", "open"], ["s3", "open"], ["c1", "resolved"]].map(([id, state]) => ({ id: id!, state: state!, messages: [{}] }));
	const S: Record<string, any> = {
		view: "open", closed: {}, decisions: [], approvals: [], includeParked: false,
		// s3's snooze ran out (katy hasn't woken it yet), and a closed thread's snooze counts for nothing.
		threads: { t1: {}, s1: { snoozed: "2026-12-18T11:00:00.000Z" }, s2: { snoozed: "2026-12-18T10:30:00.000Z" }, s3: { snoozed: "2026-12-18T09:00:00.000Z" }, c1: { snoozed: "2026-12-18T12:00:00.000Z" } },
	};
	const v = snoozedViews(S, threads, at);
	assert.deepEqual(v.tabs(), ["Open (2)", "Snoozed (2)", "Closed (1)", "Expand all"], "Open leaves out the two snoozed threads; Snoozed counts them");
	assert.deepEqual(threads.filter((t) => v.inFeed(t, "open")).map((t) => t.id), ["t1", "s3"]);
	assert.deepEqual(threads.filter((t) => v.inFeed(t, "snoozed")).map((t) => t.id), ["s1", "s2"], "only the threads snoozed till a time still to come");
	assert.deepEqual(threads.filter((t) => v.isSnoozed(t)).sort(v.bySnooze).map((t) => t.id), ["s2", "s1"], "the soonest to wake first");
	const tab = v.draw()[1]!;
	assert.equal(tab.attrs["data-testid"], "view-snoozed");
	assert.match(tab.title, /rejoins Open when its snooze ends or you write in it/);
	tab.onclick!();
	assert.deepEqual([S.view, v.log.redraws], ["snoozed", 1]);
	assert.equal(v.draw()[1]!.className, "on");
	assert.ok(v.log.saves > 0, "each draw of the tabs saves the tab");
	// The soonest snooze's end is armed; once it passes, the redraw puts s2 back in Open.
	const timer = v.timers.at(-1)!;
	assert.equal(timer.ms, 30 * 60000 + 100);
	at.now = Date.parse("2026-12-18T10:30:00.200Z");
	timer.fn();
	assert.equal(v.log.redraws, 2, "the list redraws when the snooze ends");
	assert.deepEqual(v.tabs(), ["Open (3)", "Snoozed (1)", "Closed (1)", "Expand all"]);
	assert.equal(v.timers.at(-1)!.ms, Date.parse("2026-12-18T11:00:00.000Z") - at.now + 100, "then the next one");
	// The pilot's word (katy clears the snooze) or the last snooze ending: the tab stays at 0 while it's on, and goes after.
	delete S.threads.s1.snoozed;
	const armed = v.timers.length;
	assert.deepEqual(v.tabs(), ["Open (4)", "Snoozed (0)", "Closed (1)", "Expand all"]);
	assert.equal(v.timers.length, armed, "nothing snoozed: no timer");
	S.view = "open";
	assert.deepEqual(v.tabs(), ["Open (4)", "Closed (1)", "Expand all"], "nothing snoozed: no Snoozed tab");
	// An older katy sends no snoozed: nothing changes.
	assert.equal(v.isSnoozed({ id: "zz", state: "open" }), false);
	const html = page("n");
	assert.ok(html.includes('if (S.view === "snoozed") shown.sort(bySnooze);'), "the feed lists them soonest first");
	assert.ok(html.includes('S.view === "snoozed" ? "No snoozed threads: each is back in Open."'), "an empty Snoozed tab says where they went");
});

test("page: the Snoozed tab is remembered in this browser, per brij, across a reload; any other tab reloads on Open; a broken storage reads as Open", () => {
	const html = page("n");
	assert.ok(html.includes("view: loadView(), replyTo"), "read from this browser on each load");
	const src = html.slice(html.indexOf("// Include parked (the Open tab's checkbox)"), html.indexOf("// Every write from this page carries"));
	const store = new Map<string, string>();
	let writes = 0;
	const localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { writes++; store.set(k, v); }, removeItem: (k: string) => { writes++; store.delete(k); } };
	const S: Record<string, unknown> = { view: "open" };
	const make = (ls: unknown) => new Function("S", "localStorage", "location", `${src}; return { loadView, saveView };`)(S, ls, { port: "4100" }) as { loadView: () => string; saveView: () => void };
	const f = make(localStorage);
	assert.equal(f.loadView(), "open", "Open by default");
	f.saveView();
	assert.deepEqual([store.size, writes], [0, 0], "on Open, nothing to write");
	S.view = "snoozed";
	f.saveView();
	f.saveView();
	assert.deepEqual([[...store], writes], [[["brij-view-4100", "snoozed"]], 1], "written once, not on every draw");
	assert.equal(f.loadView(), "snoozed");
	S.view = "decisions";
	f.saveView();
	assert.deepEqual([store.size, f.loadView()], [0, "open"], "another tab reloads on Open");
	const broken = make({ getItem() { throw new Error("denied"); }, setItem() { throw new Error("denied"); }, removeItem() { throw new Error("denied"); } });
	assert.equal(broken.loadView(), "open");
	assert.doesNotThrow(() => broken.saveView());
});

test("page: a snoozed thread's row says till when, its Actions offer Wake now (Where's this at?, which wakes it) and a new snooze", () => {
	const html = page("n", "KEY");
	// The folded row: Snooze collapses a thread, so its row carries the time.
	const S = { decisions: [], closed: {}, threads: { s1: { snoozed: "2026-12-18T11:00:00.000Z" } } };
	const row = decides(S, { isSnoozed: () => true, snoozeWhen: (iso: string) => `when ${iso}` }).foldedLine({ id: "s1", state: "open", messages: [{ id: "m1", from: "pilot", text: "Ship it", at: "2026-12-18T09:00:00.000Z", replies: [] }] });
	const chip = row.childNodes.find((c) => c.attrs["data-testid"] === "thread-snoozed")!;
	assert.equal(chip.textContent, "snoozed until when 2026-12-18T11:00:00.000Z");
	const plain = decides(S).foldedLine({ id: "t1", state: "open", messages: [{ id: "m2", from: "pilot", text: "Hi", at: "2026-12-18T09:00:00.000Z", replies: [] }] });
	assert.equal(plain.childNodes.find((c) => c.attrs["data-testid"] === "thread-snoozed"), undefined, "a thread not snoozed: no time");
	// Another day's snooze names its weekday once (clock already says it).
	const times = new Function(`${html.slice(html.indexOf("function clock(iso) {"), html.indexOf("function when(iso) {"))}${html.slice(html.indexOf("function snoozeWhen(iso)"), html.indexOf("// When a thread was parked"))}; return { clock, snoozeWhen };`)() as { clock: (iso: string) => string; snoozeWhen: (iso: string) => string };
	const later = new Date(Date.now() + 3 * 24 * 3600000).toISOString();
	const day = new Date(later).toLocaleDateString([], { weekday: "short" });
	assert.equal(times.snoozeWhen(later), times.clock(later));
	assert.equal(times.snoozeWhen(later).split(day).length, 2, `"${times.snoozeWhen(later)}" names ${day} once`);
	// Actions: Wake now before the snoozes, which change the snooze; it asks Where's this at?.
	const dom = fakeDom();
	const acts: unknown[] = [];
	const deps: Record<string, unknown> = {
		S: { actions: "s1", brij: {}, parking: {}, threads: S.threads }, el: dom.el, katyName: () => "Katy", openRecommendation: () => null, clock: () => "9:00", tomorrowAt9: () => new Date(), stale: () => false,
		threadAct: (...a: unknown[]) => acts.push(a), askHelp() {}, requestClose() {}, Fold: { set() {} }, parkThread() {}, isParked: () => false, isSnoozed: () => true,
		requestAnimationFrame() {}, setTimeout() {}, renderFeed() {}, refocusActions() {}, placeMenu() {}, actionsShown: null, actionsFocus: -1, document: dom.document,
	};
	const menu = new Function(...Object.keys(deps), `${html.slice(html.indexOf("function actionsMenu(t, checking)"), html.indexOf("var actionsFocus = -1;"))}; return actionsMenu;`)(...Object.values(deps)) as (t: unknown, checking: boolean) => FakeEl;
	const items = menu({ id: "s1", state: "open", messages: [] }, false).childNodes[1]!.childNodes;
	assert.deepEqual(items.map((x) => x.attrs["data-action"]), ["status", "help", "wake", "snooze-hour", "snooze-tomorrow", "wrap", "drop"]);
	const wake = items[2]!;
	assert.match(wake.textContent, /^Wake now/);
	assert.match(wake.title, /^Back in Open now: Katy recaps where it's at, here/);
	wake.onclick!({ stopPropagation() {} });
	assert.deepEqual(acts, [["s1", "status"]]);
	// katy wakes a thread on any ask in it but a snooze: the page clears it at once, so the thread rejoins Open.
	assert.ok(html.includes("else if (S.threads[id]) { S.threads[id].asked = S.threads[id].asked || kind; S.threads[id].snoozed = null; }"));});

test("page: a parked thread's time reads as a snooze's within the week and as a full date past it; a malformed one says no time", () => {
	const html = page("n");
	const now = Date.parse("2026-12-16T12:00:00.000Z");
	const parkedWhen = new Function("snoozeWhen", `${html.slice(html.indexOf("function parkedWhen(iso, now)"), html.indexOf("function tomorrowAt9()"))}; return parkedWhen;`)((iso: string) => `snooze:${iso}`) as (iso: string, now: number) => string;
	assert.equal(parkedWhen("2026-12-15T09:00:00.000Z", now), "snooze:2026-12-15T09:00:00.000Z");
	const old = parkedWhen("2026-11-02T09:00:00.000Z", now);
	assert.ok(old.includes("2026") && !old.startsWith("snooze:"), `a full date: ${old}`);
	for (const bad of ["not a date", "", "2026-13-45"]) assert.equal(parkedWhen(bad, now), "", JSON.stringify(bad));
	assert.ok(html.includes('var pw = pk.at ? parkedWhen(pk.at) : "";') && html.includes('(pw ? " " + pw : "")'), "no Invalid Date on the bar");
});

/** The thread's Actions menu, open, against the fake DOM: its items' keys and labels, and what each asks. */
function actionsMenuOf(S: Record<string, unknown>, t: { id: string; state: string }) {
	const html = page("n", "KEY");
	const dom = fakeDom();
	const parked: [string, boolean][] = [];
	const deps: Record<string, unknown> = {
		S, el: dom.el, katyName: () => "Katy", openRecommendation: () => null, clock: () => "9:00", tomorrowAt9: () => new Date(), stale: () => false, threadAct() {}, askHelp() {}, requestClose() {},
		Fold: { set() {} }, parkThread: (id: string, on: boolean) => parked.push([id, on]), isSnoozed: () => false, isParked: (x: { id: string }) => Boolean((S.threads as Record<string, { parked?: unknown }>)[x.id]?.parked),
		requestAnimationFrame() {}, setTimeout() {}, renderFeed() {}, refocusActions() {}, placeMenu() {}, actionsShown: null, actionsFocus: -1, document: dom.document,
	};
	const menu = new Function(...Object.keys(deps), `${html.slice(html.indexOf("function actionsMenu(t, checking)"), html.indexOf("var actionsFocus = -1;"))}; return actionsMenu;`)(...Object.values(deps)) as (t: unknown, checking: boolean) => FakeEl;
	const items = menu({ ...t, messages: [] }, false).childNodes[1]!.childNodes;
	return { items, keys: items.map((x) => x.attrs["data-action"]), parked };
}

test("page: each open thread's Actions offers Park, or Unpark once parked, with a katy that parks threads; an older katy's menu is as before", () => {
	const t = { id: "t1", state: "open" };
	const S = (brij: Record<string, unknown> | null, parked?: unknown) => ({ actions: "t1", brij, parking: {}, threads: { t1: { state: "open", ...(parked ? { parked } : {}) } } });
	const older = actionsMenuOf(S({}), t);
	assert.deepEqual(older.keys, ["status", "help", "snooze-hour", "snooze-tomorrow", "wrap", "drop"], "no parking from katy: no Park");
	const park = actionsMenuOf(S({ parking: true }), t);
	assert.deepEqual(park.keys, ["status", "help", "snooze-hour", "snooze-tomorrow", "park", "wrap", "drop"]);
	const item = park.items[4]!;
	assert.match(item.textContent, /^Park/);
	assert.match(item.title, /out of the sweep's way, until you unpark it or say something here/);
	item.onclick!({ stopPropagation() {} });
	assert.deepEqual(park.parked, [["t1", true]]);
	const unpark = actionsMenuOf(S({ parking: true }, { at: null, by: "pilot" }), t);
	assert.deepEqual(unpark.keys, ["status", "help", "snooze-hour", "snooze-tomorrow", "unpark", "wrap", "drop"]);
	unpark.items[4]!.onclick!({ stopPropagation() {} });
	assert.deepEqual(unpark.parked, [["t1", false]]);
	const busy = actionsMenuOf({ ...S({ parking: true }), parking: { t1: true } }, t);
	assert.equal(busy.items[4]!.disabled, true, "one ask at a time");
});

test("page: each open thread's Actions offers Rename with a katy that retitles threads (katy-rpc 1.27.6); an older katy's menu is as before", () => {
	const t = { id: "t1", state: "open" };
	const S = (brij: Record<string, unknown>, renaming: Record<string, boolean> = {}) => ({ actions: "t1", brij, parking: {}, renaming, threads: { t1: { state: "open" } } });
	assert.deepEqual(actionsMenuOf(S({ parking: true }), t).keys, ["status", "help", "snooze-hour", "snooze-tomorrow", "park", "wrap", "drop"], "no retitling from katy: no Rename");
	const html = page("n", "KEY");
	const dom = fakeDom();
	const started: unknown[] = [];
	const deps: Record<string, unknown> = {
		S: S({ parking: true, retitling: true }), el: dom.el, katyName: () => "Katy", openRecommendation: () => null, clock: () => "9:00", tomorrowAt9: () => new Date(), stale: () => false, threadAct() {}, askHelp() {}, requestClose() {},
		Fold: { set() {} }, parkThread() {}, isParked: () => false, isSnoozed: () => false, startRename: (x: { id: string }) => started.push(x.id),
		requestAnimationFrame() {}, setTimeout() {}, renderFeed() {}, refocusActions() {}, placeMenu() {}, actionsShown: null, actionsFocus: -1, document: dom.document,
		UNSORTED_THREAD: "00000000-0000-4000-8000-000000000c4a",
	};
	const menu = new Function(...Object.keys(deps), `${html.slice(html.indexOf("function actionsMenu(t, checking)"), html.indexOf("var actionsFocus = -1;"))}; return actionsMenu;`)(...Object.values(deps)) as (t: unknown, checking: boolean) => FakeEl;
	assert.ok(html.includes('var UNSORTED_THREAD = "00000000-0000-4000-8000-000000000c4a";') && html.includes("var TITLE_MAX = 120;"), "katy's Chat (unsorted) id, and the longest title from chat.ts");
	(deps.S as { actions: string }).actions = "00000000-0000-4000-8000-000000000c4a";
	const unsorted = menu({ id: "00000000-0000-4000-8000-000000000c4a", state: "open", messages: [] }, false).childNodes[1]!.childNodes;
	assert.ok(!unsorted.some((x) => x.attrs["data-action"] === "rename"), "no Rename on katy's Chat (unsorted) thread, which keeps its title");
	(deps.S as { actions: string }).actions = "t1";
	const items = menu({ ...t, messages: [] }, false).childNodes[1]!.childNodes;
	assert.deepEqual(items.map((x) => x.attrs["data-action"]), ["status", "help", "snooze-hour", "snooze-tomorrow", "park", "rename", "wrap", "drop"]);
	const rename = items[5]!;
	assert.match(rename.textContent, /^Rename/);
	assert.match(rename.title, /Enter saves it, Esc keeps the old one/);
	const hint = rename.childNodes[0]!;
	assert.deepEqual([hint.hidden, rename.attrs["aria-describedby"], hint.id], [true, "act-rename-t1", "act-rename-t1"], "a label only, as every item: its description is its tooltip and accessible description");
	rename.onclick!({ stopPropagation() {} });
	assert.deepEqual(started, ["t1"]);
});

/** The page's Rename, against the fake DOM: startRename, its form, and renameThread, with what they asked and said. */
function renamePage(S: Record<string, any>, answer: () => Promise<{ ok: boolean; body: Record<string, unknown> }>) {
	const html = page("n", "KEY");
	const dom = fakeDom();
	const said: string[] = [];
	const asked: unknown[] = [];
	const drawn: number[] = [];
	const list = Object.keys(S.threads).map((id) => ({ id, state: "open", messages: [{ text: `${id}'s first line\nmore` }] }));
	const deps: Record<string, unknown> = {
		S, el: dom.el, document: dom.document, stale: () => false, threadList: () => list, TITLE_MAX: 120,
		renderFeed: () => drawn.push(1), refocusActions() {}, setTimeout() {}, location: {}, APPROVER: "KEY",
		api: (path: string, body: unknown) => { asked.push([path, body]); return answer(); },
		toast: (x: string) => said.push(`toast:${x}`), notify: (x: string) => said.push(`notify:${x}`),
	};
	const start = html.indexOf("// A thread's title: the one katy lists for it");
	const title = html.slice(start, html.indexOf("function foldedLine(t)", start));
	const from = html.indexOf("// Rename (page-only, katy-rpc 1.27.6)");
	const src = html.slice(from, html.indexOf("// Park or Unpark a thread (page-only)", from)) + secretAskOf(html);
	const f = new Function(...Object.keys(deps), `${THREAD_NAME}\n${title}\n${src}; return { threadTitle, threadName, startRename, renameForm, renameThread, cancelRename };`)(...Object.values(deps)) as {
		threadTitle: (t: unknown) => string; threadName: (t: unknown) => string; startRename: (t: unknown) => void; renameForm: (t: unknown) => FakeEl & { maxLength?: number; onsubmit?: (ev: unknown) => void }; renameThread: (id: string, text: string) => void; cancelRename: () => void;
	};
	return { f, list, said, asked, drawn };
}

test("page: a thread's title is katy's for the thread (a rename's) before its first message's", () => {
	const S = { threads: { t1: { title: "Renamed" }, t2: {} } };
	const { f } = renamePage(S, () => Promise.resolve({ ok: true, body: {} }));
	assert.equal(f.threadTitle({ id: "t1", messages: [{ title: "Old" }] }), "Renamed");
	assert.equal(f.threadTitle({ id: "t2", messages: [{ title: "Katy's" }] }), "Katy's");
	assert.equal(f.threadTitle({ id: "t2", messages: [{ text: "untitled" }] }), "");
	// Its name (brij#157): the title, else the first message's first line (katy's question, for a Decide's thread).
	assert.equal(f.threadName({ id: "t1", messages: [{ text: "first" }] }), "Renamed");
	assert.equal(f.threadName({ id: "t2", messages: [{ text: "## **Which** way?\nmore" }] }), "Which way?");
	assert.equal(f.threadName({ id: "t2", messages: [{ text: "" }] }), "(an image)");
	// An untitled thread's first line, cut to its first 6 words; a word more while another open thread's reads the same.
	assert.equal(f.threadName({ id: "t2", messages: [{ text: "Please check why the nightly build keeps failing on arm" }] }), "Please check why the nightly build…");
	assert.equal(f.threadName({ id: "t1", messages: [{ text: "first" }] }), "Renamed", "a set title: never cut");
	const html = page("n");
	assert.ok(html.includes("openNames = null;\n\tvar list = threadList()"), "each redraw works the open threads' names out afresh");
	assert.ok(html.includes('h.appendChild(el("span", "gist", threadName(t)));') && html.includes("line.appendChild(gistLine(t, threadName(t)));"), "the head and the folded line show the same name");
	assert.ok(html.includes("hr.appendChild(S.editTitle === t.id ? renameForm(t) : threadHead(t));"), "the head turns into the form while renaming");
});

test("page: Rename turns the head into the title, typed into; Enter saves through page-only /api/rename with the key, Esc cancels; a refusal keeps what was typed", async () => {
	let answer: { ok: boolean; body: Record<string, unknown> } = { ok: true, body: { thread: "t1", title: "Clear title", changed: true } };
	const S: Record<string, any> = { editTitle: null, editTitleText: "", renaming: {}, threads: { t1: { state: "open" }, t2: { state: "open", title: "Katy's title" } } };
	const { f, list, said, asked } = renamePage(S, () => Promise.resolve(answer));
	// An untitled thread starts from its first line; a titled one from its title.
	f.startRename(list[0]);
	assert.deepEqual([S.editTitle, S.editTitleText], ["t1", "t1's first line"]);
	const form = f.renameForm(list[0]);
	const [input, save, cancel] = form.childNodes as [FakeEl & { maxLength?: number }, FakeEl, FakeEl];
	assert.deepEqual([form.tagName, input.value, input.maxLength, input.attrs["data-focus"], input.attrs["aria-label"], save.type, save.textContent, cancel.textContent], ["FORM", "t1's first line", 120, "rename:t1", "New title for this thread", "submit", "Save", "Cancel"]);
	input.value = "  Clear\n  title ";
	input.oninput!();
	assert.equal(S.editTitleText, "  Clear\n  title ", "a redraw keeps what was typed");
	form.onsubmit!({ preventDefault() {}, stopPropagation() {} });
	form.onsubmit!({ preventDefault() {}, stopPropagation() {} });
	await new Promise((r) => setImmediate(r));
	assert.deepEqual(asked, [["/api/rename", { thread: "t1", title: "Clear title", key: "KEY", secrets: "ask" }]], "one line, trimmed; one ask while one is in flight");
	assert.deepEqual([S.threads.t1.title, S.editTitle, S.editTitleText], ["Clear title", null, ""]);
	assert.equal(said.at(-1), "toast:Renamed: Clear title");
	// A long first line is clipped to katy's longest title.
	f.startRename({ id: "t3", state: "open", messages: [{ text: "y".repeat(300) }] });
	assert.equal(S.editTitleText.length, 120);
	f.cancelRename();
	// Esc cancels and asks nothing.
	f.startRename(list[1]);
	assert.equal(S.editTitleText, "Katy's title");
	let stopped = false;
	f.renameForm(list[1]).childNodes[0]!.onkeydown!({ key: "Escape", preventDefault() {}, stopPropagation() { stopped = true; } });
	assert.deepEqual([S.editTitle, stopped, asked.length], [null, true, 1]);
	// The same title, or none, asks nothing.
	f.startRename(list[1]);
	f.renameThread("t2", "Katy's title");
	assert.deepEqual([S.editTitle, asked.length], [null, 1]);
	f.startRename(list[1]);
	f.renameThread("t2", "   ");
	assert.deepEqual([S.editTitle, asked.length, said.at(-1)], ["t2", 1, "notify:give the thread a title"]);
	// A refusal says katy's reason and keeps the form open with what was typed.
	answer = { ok: false, body: { error: "this katy predates renaming threads (katy-rpc 1.27.6): update the katy cape", code: "unsupported" } };
	S.editTitleText = "New one";
	f.renameThread("t2", "New one");
	await new Promise((r) => setImmediate(r));
	assert.deepEqual([S.editTitle, S.editTitleText, S.threads.t2.title, S.renaming.t2], ["t2", "New one", "Katy's title", undefined]);
	assert.equal(said.at(-1), "notify:this katy predates renaming threads (katy-rpc 1.27.6): update the katy cape");
});

test("page: a rename in flight locks its box (no edit, Esc or Cancel), and its answer closes only its own box: a rename started meanwhile keeps its text", async () => {
	let settle: (v: { ok: boolean; body: Record<string, unknown> }) => void = () => {};
	const S: Record<string, any> = { editTitle: null, editTitleText: "", renaming: {}, threads: { t1: { state: "open" }, t2: { state: "open" } } };
	const { f, list, asked, said } = renamePage(S, () => new Promise((r) => { settle = r; }));
	f.startRename(list[0]);
	f.renameThread("t1", "First");
	const locked = f.renameForm(list[0]);
	const [input, save, cancel] = locked.childNodes as [FakeEl & { readOnly?: boolean }, FakeEl, FakeEl];
	assert.deepEqual([input.readOnly, save.disabled, cancel.disabled, save.textContent], [true, true, true, "Saving…"]);
	input.onkeydown!({ key: "Escape", preventDefault() {}, stopPropagation() {} });
	cancel.onclick!({ stopPropagation() {} });
	assert.equal(S.editTitle, "t1", "Esc and Cancel can't outrun the write");
	// The pilot moves on to rename t2 while t1's save is in flight; t1's answer leaves t2's box as it is.
	f.startRename(list[1]);
	S.editTitleText = "Half typed";
	settle({ ok: true, body: { thread: "t1", title: "First", changed: true } });
	await new Promise((r) => setImmediate(r));
	assert.deepEqual([S.threads.t1.title, S.editTitle, S.editTitleText, asked.length, said.at(-1)], ["First", "t2", "Half typed", 1, "toast:Renamed: First"]);
});

test("page: Park asks brij's page-only /api/park with the key, collapses the thread, marks it parked at once and says where it went; a refusal says katy's reason", async () => {
	const html = page("n", "KEY");
	const said: string[] = [];
	const asked: unknown[] = [];
	const folded: unknown[] = [];
	let answer: { ok: boolean; body: Record<string, unknown> } = { ok: true, body: { thread: "t1", parked: true, at: "2026-12-16T10:00:00.000Z", changed: true } };
	const S: Record<string, any> = { parking: {}, threads: { t1: { state: "open" }, t2: { state: "open", parked: { at: null, by: "katy" } } } };
	const list = [{ id: "t1", state: "open" }, { id: "t2", state: "open" }];
	const deps: Record<string, unknown> = {
		S, Fold: { set: (...a: unknown[]) => folded.push(a) }, api: (path: string, body: unknown) => { asked.push([path, body]); return Promise.resolve(answer); }, APPROVER: "KEY", renderFeed() {},
		toast: (t: string) => said.push(`toast:${t}`), notify: (t: string) => said.push(`notify:${t}`), threadList: () => list, inEffort: () => true, isParked: (t: { id: string }) => Boolean(S.threads[t.id].parked), setTimeout() {}, location: {},
		inView: () => true,
	};
	const start = html.indexOf("function parkThread(id, on)");
	const parkThread = new Function(...Object.keys(deps), `${parkedInEffortSrc(html)}\n${html.slice(start, html.indexOf('document.addEventListener("click"', start))}; return parkThread;`)(...Object.values(deps)) as (id: string, on: boolean) => void;
	parkThread("t1", true);
	parkThread("t1", true);
	await new Promise((r) => setImmediate(r));
	assert.deepEqual(asked, [["/api/park", { thread: "t1", parked: true, key: "KEY" }]], "one ask while one is in flight");
	assert.deepEqual(folded, [["t1", true]]);
	assert.deepEqual(S.threads.t1.parked, { at: "2026-12-16T10:00:00.000Z", by: "pilot" });
	assert.deepEqual(said, ["toast:Parked: out of the sweep's way, hidden until you tick Include parked (2)"]);
	answer = { ok: true, body: { thread: "t2", parked: false, changed: true } };
	parkThread("t2", false);
	await new Promise((r) => setImmediate(r));
	assert.equal("parked" in S.threads.t2, false);
	assert.equal(said.at(-1), "toast:Unparked: it's back among the open threads");
	answer = { ok: false, body: { error: "this katy predates parked threads (katy-rpc 1.26.68): update the katy cape", code: "unsupported" } };
	parkThread("t2", true);
	await new Promise((r) => setImmediate(r));
	assert.equal(said.at(-1), "notify:this katy predates parked threads (katy-rpc 1.26.68): update the katy cape");
	assert.equal("parked" in S.threads.t2, false, "refused: not marked");
});

test("page: Sweep weighs a parked thread at PARKED_SWEEP_WEIGHT toward its near and over marks, and sends parked threads last", () => {
	const { html, b, S, st, f } = sweepPage();
	assert.ok(html.includes("var PARKED_SWEEP_WEIGHT = 0.1;"), "katy's weight, from chat.ts");
	const scope = html.slice(html.indexOf("function sweepScope() {"), html.indexOf("// Parked (katy-rpc 1.26.68): an open thread kept for later"));
	assert.ok(scope.includes("inView(t, S.view)") && !scope.includes("inFeed") && !scope.includes("includeParked"), "Include parked off or on, Sweep sends the parked threads, last");
	const parked = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, state: "open", at: 1000 + i }));
	const open = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `t${i}`, state: "open", at: i }));
	const threads = (ids: { id: string }[]) => Object.fromEntries(ids.map((t) => [t.id, t.id.startsWith("p") ? { parked: { at: null, by: "pilot" } } : {}]));
	st.all = [...open(40), ...parked(30)];
	S.threads = threads(st.all);
	f.renderSweep();
	assert.deepEqual([b.className, b.attrs["data-load"]], ["sweep", "normal"], "40 open and 30 parked weigh 43: under 45");
	assert.match(b.title, /^70 open threads in x\./, "the tooltip still counts every thread in view");
	st.all = [...parked(30), ...open(45)];
	S.threads = threads(st.all);
	f.renderSweep();
	assert.equal(b.attrs["data-load"], "near", "45 open: near, as before");
	assert.deepEqual(f.sweepScope().slice(44, 47).map((t) => t.id), ["t44", "p0", "p1"], "parked threads after the open ones, though newer");
	st.all = open(45);
	S.threads = {};
	f.renderSweep();
	assert.equal(b.attrs["data-load"], "near", "an older katy (no parked): unchanged");
	// The cap is on the count: 50 open and 20 parked weigh 52 (near, not over), but Sweep still takes 60 at a time.
	st.all = [...open(50), ...parked(20)];
	S.threads = threads(st.all);
	f.renderSweep();
	assert.deepEqual([b.className, b.attrs["data-load"]], ["sweep near", "near"]);
	assert.match(b.title, /^70 open threads in x\. Sweep takes 60 at a time; run it again for the rest\. /);
	assert.equal(b.attrs["aria-label"], "Sweep: ask Katy to review the 70 open threads in x, past the cap of 60: Sweep takes the first 60; run it again for the rest");
	st.all = [...open(20), ...parked(50)];
	S.threads = threads(st.all);
	f.renderSweep();
	assert.equal(b.attrs["data-load"], "normal", "weight 25: no mark");
	assert.match(b.title, /Sweep takes 60 at a time/, "the cap still said");
});

/** The composer's tabs (brij#160), the page's own code, on a fake DOM: a composer box, a tab strip, a feed. */
function composerTabs() {
	const html = page("n");
	const a = html.indexOf("// The composer's tabs (brij#160)");
	const src = html.slice(a, html.indexOf("// Typing is activity", a));
	const dom = fakeDom();
	const store = new Map<string, string>();
	const localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) };
	const all = (n: FakeEl): FakeEl[] => [n, ...n.childNodes.flatMap(all)];
	const tabs = Object.assign(dom.el("div"), { hidden: true, contains: (n: unknown) => all(tabs).includes(n as FakeEl) });
	const text = dom.el("textarea");
	const doc = { get activeElement() { return dom.focused(); }, querySelector: (sel: string) => (sel === '#tabs [aria-selected="true"]' ? all(tabs).find((n) => n.attrs["aria-selected"] === "true") ?? null : null) };
	// The feed: the card the pilot was reading when a tab opened sits 150 px down a view whose top is at 100.
	const feed = { scrollTop: 500, getBoundingClientRect: () => ({ top: 100 }), querySelector: (k: string) => (k === "[data-word=w1]" ? { getBoundingClientRect: () => ({ top: 150 }) } : null) };
	const drafts = new Map<string, string>();
	const pics: Record<string, unknown[]> = {};
	const folded = new Set(["b"]);
	const pending = new Set<string>();
	const log: string[] = [];
	const S = {
		tabs: [] as string[], tabTrail: [] as string[], tabBack: {} as Record<string, unknown>, lastReply: null as string | null, replyTo: null as string | null, cool: {} as Record<string, unknown>,
		messages: [{ id: "a", title: "Fix the flaky test", text: "Fix it" }, { id: "b", text: "**Pick** the cache size\nmore" }],
		threads: { a: { title: "Fix the flaky test" } } as Record<string, { title?: string; state?: string }>,
	};
	const deps: Record<string, unknown> = {
		S, el: dom.el, document: doc, location: { port: "4000" }, localStorage,
		$: (id: string) => ({ tabs, text, feed } as Record<string, unknown>)[id] ?? null,
		threadOf: (m: { thread?: string; id: string }) => m.thread || m.id, boxKey: (t: string | null) => t || "main",
		loadDraft: (k: string) => drafts.get(k) ?? "", saveDraft: (k: string, v: string) => drafts.set(k, v),
		attached: (k: string) => pics[k] ?? [], setAttached: (k: string, l: unknown[]) => { pics[k] = l; },
		CMD: { err: "" }, renderAttach: () => {}, syncLocks: () => {}, syncComposer: () => {}, renderNewIn: () => {}, renderCmds: () => {}, grow: () => {},
		feedAnchor: () => ({ key: "[data-word=w1]", off: 20 }),
		Fold: { folded: (id: string) => folded.has(id), set: (id: string, f: boolean) => { if (f) folded.add(id); else folded.delete(id); log.push(`unfold:${id}`); } },
		renderFeed: () => log.push("feed"), toThreadEnd: (id: string) => { log.push(`end:${id}`); return true; },
		setScroll: (_f: unknown, top: number) => log.push(`scroll:${top}`), below: () => 0, follow: true, syncBelow: () => {},
		escUndo: (t: string | null) => { if (!pending.has(t ?? "")) return false; log.push(`undo:${t ?? "new"}`); return true; },
		cancelCool: (k: string) => { delete S.cool[k]; log.push(`cancel:${k}`); },
		threadState: (id: string) => S.threads[id]?.state ?? "open", notify: (m: string) => log.push(`note:${m}`),
	};
	const fns = new Function(...Object.keys(deps), `${THREAD_NAME}\n${src}; return { openTab, showTab, pickTab, closeTab, composerEsc, renderTabs, renderTabNames, loadTabs };`)(...Object.values(deps)) as {
		openTab: (id: string, back?: unknown) => void; showTab: (id: string | null) => void; pickTab: (id: string | null, focus: boolean) => void; closeTab: (id: string, snap?: boolean) => void;
		composerEsc: () => boolean; renderTabs: () => void; renderTabNames: () => void; loadTabs: () => string[];
	};
	/** The strip as it reads: each tab's words, the one on show in [brackets]. */
	const strip = () => (tabs.hidden ? "(hidden)" : tabs.childNodes.map((w) => { const b = w.childNodes[0]!; return b.attrs["aria-selected"] === "true" ? `[${b.textContent}]` : b.textContent; }).join(" | "));
	const tab = (id: string | null) => tabs.childNodes.map((w) => w.childNodes[0]!).find((b) => b.attrs["data-tab"] === (id ?? ""))!;
	const key = (k: string, on: FakeEl) => { let stopped = false; tabs.listeners.keydown!({ key: k, target: { closest: () => on }, preventDefault: () => { stopped = true; } }); return stopped; };
	return { ...fns, S, text, tabs, drafts, pics, folded, pending, log, store, strip, tab, key, focused: () => dom.focused() };
}

test("page: Reply opens a composer tab \"Replying to <name>\", its thread brought to its end above the composer; a second keeps the first's draft (brij#160)", () => {
	const t = composerTabs();
	assert.equal(t.strip(), "(hidden)", "no reply tab: no strip, the composer as it was");
	t.drafts.set("main", "a new thread, half written");
	t.openTab("a");
	assert.deepEqual([t.S.tabs, t.S.replyTo, t.strip(), t.text.attrs["aria-label"], t.text.value], [["a"], "a", "New thread | [Replying to Fix the flaky test]", "Reply to Fix the flaky test", ""]);
	assert.deepEqual(t.log, ["feed", "end:a"], "the feed redrawn, then the thread's end just above the composer");
	assert.equal(t.focused(), t.text, "the box has the focus");
	assert.equal(t.store.get("brij-tabs-4000"), '["a"]', "the tabs are kept in this browser");
	t.text.value = "half a reply";
	t.drafts.set("a", t.text.value);
	t.log.length = 0;
	t.openTab("b");
	assert.deepEqual([t.strip(), t.text.value, t.log], ["New thread | Fix the flaky test | [Replying to Pick the cache size]", "", ["unfold:b", "feed", "end:b"]], "an untitled thread reads its first line; a collapsed one expands");
	t.tab("a").onclick!();
	assert.deepEqual([t.S.replyTo, t.text.value], ["a", "half a reply"], "back on the first tab, its draft as it was");
	t.tab(null).onclick!();
	assert.deepEqual([t.S.replyTo, t.text.value, t.text.attrs["aria-label"]], [null, "a new thread, half written", "New thread"], "the base tab keeps its own");
	t.openTab("a");
	assert.deepEqual([t.S.tabs, t.text.value], [["a", "b"], "half a reply"], "Reply on a thread with a tab shows that tab: no second one");
	assert.deepEqual(t.loadTabs(), ["a", "b"], "a reload finds them");
	t.store.set("brij-tabs-4000", '["a","a",7,"x\\"]"]');
	assert.deepEqual(t.loadTabs(), ["a"], "only thread ids, once each");
});

test("page: Esc in a reply tab clears its draft, then closes the tab back to the one before and where the feed was; Send's close leaves the feed (brij#160)", () => {
	const t = composerTabs();
	t.openTab("b");
	t.openTab("a");
	t.text.value = "not this";
	t.drafts.set("a", "not this");
	t.pics.a = [{ name: "x.png" }];
	assert.equal(t.composerEsc(), true);
	assert.deepEqual([t.S.replyTo, t.text.value, t.drafts.get("a"), t.pics.a], ["a", "", "", []], "first Esc: the draft and its images go, the tab stays");
	t.log.length = 0;
	assert.equal(t.composerEsc(), true);
	assert.deepEqual([t.S.tabs, t.S.replyTo, t.strip()], [["b"], "b", "New thread | [Replying to Pick the cache size]"], "second Esc: the tab closes, back to the tab before it");
	assert.deepEqual(t.log, ["scroll:530"], "and the feed back where it was when the tab opened (500 + 150 - 100 - 20)");
	assert.equal(t.composerEsc(), true);
	assert.deepEqual([t.S.tabs, t.S.replyTo, t.strip()], [[], null, "(hidden)"], "the last reply tab closes to the base tab, the strip gone");
	assert.equal(t.composerEsc(), false, "the base tab, empty: Esc does nothing here (the page's other Esc uses go on)");
	t.drafts.set("main", "keep me");
	t.showTab(null);
	assert.deepEqual([t.composerEsc(), t.text.value], [false, "keep me"], "the base tab's draft is never cleared by Esc");
	// A countdown stops first; a held send comes back before anything clears.
	t.openTab("a");
	t.text.value = "typed";
	t.S.cool.a = { endsAt: 1 };
	t.pending.add("a");
	t.log.length = 0;
	t.composerEsc();
	t.composerEsc();
	assert.deepEqual([t.log, t.text.value], [["cancel:a", "undo:a"], "typed"], "Esc: the countdown stops, then the held send is undone, the draft untouched");
	// After a reply was sent (its tab closed), Esc in the tab it went back to brings that reply back first.
	t.pending.clear();
	t.closeTab("a");
	t.S.lastReply = "a";
	t.pending.add("a");
	t.log.length = 0;
	assert.deepEqual([t.composerEsc(), t.log, t.S.lastReply], [true, ["undo:a"], null]);
	// Send's close: back to the tab before, the feed left alone so the reply just sent stays in view.
	t.openTab("b");
	t.log.length = 0;
	t.closeTab("b");
	assert.deepEqual([t.S.replyTo, t.log], [null, []]);
	// A countdown in a tab closed by its close button stops, unsent.
	t.openTab("a");
	t.S.cool.a = { endsAt: 1 };
	const x = t.tabs.childNodes[1]!.childNodes[1]!;
	assert.deepEqual([x.textContent, x.attrs["aria-label"], x.tabIndex], ["×", "Close the reply to Fix the flaky test", -1], "a labelled close button, out of the Tab order (Delete on the tab does it)");
	x.onclick!();
	assert.deepEqual([t.S.tabs, t.S.cool.a, t.focused()], [[], undefined, t.text]);
});

test("page: the composer's tab strip is a tablist the keyboard works: arrows, Home and End move, Delete closes a reply tab (brij#160)", () => {
	const t = composerTabs();
	t.openTab("a");
	t.openTab("b");
	assert.ok(page("n").includes('<div class="tabs" id="tabs" role="tablist" aria-label="Composer tabs" data-testid="composer-tabs" hidden></div>'), "a labelled tablist in the composer, hidden till a reply tab opens");
	assert.deepEqual([t.tab(null).attrs.role, t.tab("b").attrs["aria-controls"], t.tab("b").attrs["aria-selected"], t.tab("a").attrs["aria-label"]], ["tab", "text", "true", "Replying to Fix the flaky test"], "a tab not on show reads only its name, to fit, but says what it is");
	assert.deepEqual([t.tab("b").tabIndex, t.tab("a").tabIndex, t.tab(null).tabIndex], [0, -1, -1], "only the tab on show is in the Tab order");
	t.key("ArrowRight", t.tab("b"));
	assert.deepEqual([t.S.replyTo, t.focused()?.attrs["data-tab"]], [null, ""], "ArrowRight from the last wraps to the base tab, the focus with it");
	t.key("ArrowLeft", t.tab(null));
	assert.equal(t.S.replyTo, "b");
	t.key("Home", t.tab("b"));
	assert.equal(t.S.replyTo, null);
	t.key("End", t.tab(null));
	assert.equal(t.S.replyTo, "b");
	assert.equal(t.key("Delete", t.tab("b")), true);
	assert.deepEqual([t.S.tabs, t.S.replyTo, t.focused()?.attrs["data-tab"]], [["a"], null, ""], "Delete closes it, back to the tab shown before it (the base, from Home), the focus on it");
	assert.equal(t.key("Delete", t.tab(null)), false, "the base tab never closes");
	assert.equal(t.key("x", t.tab("a")), false, "other keys are the browser's");
	// A rename shows in the strip after the next redraw.
	t.S.threads.a = { title: "Flaky test fixed" };
	t.text.focus();
	t.renderTabNames();
	assert.equal(t.strip(), "[New thread] | Flaky test fixed");
});

const KNOWN_THREAD = "0193f6a2-7c1e-7b40-9a3d-5e8f1c2b4d60";
const runThreadLinks = (opener: unknown, knows: unknown = (id: string) => id === KNOWN_THREAD, parent: unknown = null) => {
	const dom = fakeDom();
	const doc = { createElement: (tag: string) => dom.el(tag), createTextNode: (t: string) => Object.assign(dom.el("#text"), { own: t }) };
	const inline = new Function("document", "brijOpenThread", "brijKnowsThread", "window", `${RICH}; return inline;`)(doc, opener, knows, { parent }) as (p: FakeEl, t: string) => void;
	return (text: string) => { const p = dom.el("div"); inline(p, text); return p; };
};

test("page: a [title](brij:thread/<id>) link in the chat opens its thread through brijOpenThread; with no opener it reads as its title (brij#160)", () => {
	const opened: string[] = [];
	const p = runThreadLinks((id: string) => opened.push(id))(`1. [Fix the flaky test](brij:thread/${KNOWN_THREAD}): fixed. And [bad](brij:thread/x y) stays.`);
	const a = p.childNodes[1]!;
	assert.deepEqual([a.tagName, a.textContent, a.attrs["data-open-thread"], a.className], ["A", "Fix the flaky test", KNOWN_THREAD, "threadlink"]);
	let prevented = false;
	a.onclick!({ button: 0, preventDefault: () => { prevented = true; } });
	assert.deepEqual([opened, prevented], [[KNOWN_THREAD], true], "a plain click opens the thread in brij");
	a.onclick!({ button: 0, ctrlKey: true, preventDefault: () => {} });
	assert.equal(opened.length, 1, "a modified click is the browser's");
	assert.ok(p.textContent.endsWith("And bad stays."), "no id, no link: its text, never its markup (brij#185)");
	assert.ok(p.childNodes.slice(2).every((n) => n.tagName !== "A"));
	assert.equal(runThreadLinks((id: string) => opened.push(id))("see [x](a b) now").textContent, "see [x](a b) now", "any other link with a space in its target is plain text, as before");
	const q = runThreadLinks(undefined)(`[Fix the flaky test](brij:thread/${KNOWN_THREAD})`);
	assert.deepEqual([q.childNodes.length, q.textContent], [1, "Fix the flaky test"], "no opener (outside brij's chat): the title, as text");
	// In brij's frame, the parent's opener and knower.
	const framed: string[] = [];
	const top = { brijOpenThread: (id: string) => framed.push(id), brijKnowsThread: (id: string) => id === KNOWN_THREAD };
	const f = runThreadLinks(undefined, undefined, top)(`[Fix the flaky test](brij:thread/${KNOWN_THREAD}) and [Gone](brij:thread/0193f6a2-0000-7000-8000-000000000000)`);
	f.childNodes[0]!.onclick!({ button: 0, preventDefault: () => {} });
	assert.deepEqual([f.childNodes[0]!.tagName, framed, f.childNodes.length, f.textContent], ["A", [KNOWN_THREAD], 3, "Fix the flaky test and Gone"], "the frame links only the thread its parent knows");
});

test("page: a malformed, forged or unknown brij:thread/ target opens nothing and reads as its link text (brij#185)", () => {
	const opened: string[] = [];
	const asked: string[] = [];
	const render = runThreadLinks((id: string) => opened.push(id), (id: string) => { asked.push(id); return id === KNOWN_THREAD; });
	for (const target of [
		"abc",
		"01a2-b_c.d:e",
		`${KNOWN_THREAD}x`,
		`${KNOWN_THREAD}/../x`,
		`${KNOWN_THREAD.slice(0, -1)}`,
		`${KNOWN_THREAD}%22onclick`,
		"javascript:void0",
		"",
		"x y",
		`${KNOWN_THREAD} x`,
		"0193f6a2-0000-7000-8000-000000000000", // well formed, but no thread brij knows
	]) {
		const p = render(`see [the plan](brij:thread/${target}) now`);
		assert.deepEqual([p.childNodes.length, p.textContent], [3, "see the plan now"], `brij:thread/${target}: the link text, plain`);
		assert.ok(p.childNodes.every((n) => n.tagName !== "A" && !n.onclick), `brij:thread/${target}: nothing to click`);
	}
	assert.equal(opened.length, 0, "nothing opened");
	assert.deepEqual(asked, ["0193f6a2-0000-7000-8000-000000000000"], "only a well-formed id is looked up; an unknown one stays text");
	// An opener with no way to tell which threads brij knows (an older parent page) links nothing.
	const blind = runThreadLinks((id: string) => opened.push(id), null)(`[the plan](brij:thread/${KNOWN_THREAD})`);
	assert.deepEqual([blind.childNodes.length, blind.childNodes[0]!.tagName, blind.textContent, opened], [1, "#TEXT", "the plan", []]);
});

test("page: a thread link's label is text only, so the row's one link is to the thread (brij#190)", () => {
	const opened: string[] = [];
	const render = runThreadLinks((id: string) => opened.push(id));
	const links = (p: FakeEl): FakeEl[] => p.childNodes.flatMap((n) => [...(n.tagName === "A" ? [n] : []), ...links(n)]);
	const labels = [
		'<https://example.org> and <a href="https://example.org">site</a>', // an autolink and an HTML link in one label
		"<https://example.org>",
		'<a href="https://example.org">site</a>',
		"see https://example.org",
		"**kb/a.md** and `kb/b.md`",
		"a [b](https://example.org) c", // a markdown link in the label
	];
	for (const label of labels) {
		const p = render(`1. [${label}](brij:thread/${KNOWN_THREAD}): done`);
		const all = links(p);
		assert.deepEqual(all.map((a) => [a.className, a.attrs["data-open-thread"], a.textContent, a.childNodes.length]), [["threadlink", KNOWN_THREAD, label, 0]], `${label}: one link, to the thread, its label as text`);
		assert.equal(p.textContent, `1. ${label}: done`);
		all[0]!.onclick!({ button: 0, preventDefault: () => {} });
	}
	assert.deepEqual(opened, Array(labels.length).fill(KNOWN_THREAD));
	const unknown = render(`[<https://example.org>](brij:thread/0193f6a2-0000-7000-8000-000000000000)`);
	assert.deepEqual([links(unknown).length, unknown.textContent], [0, "<https://example.org>"], "unlinked, the label is still text");
});

test("page: a thread link's label may hold balanced brackets and backslash escapes, shown unescaped (brij#190)", () => {
	const render = runThreadLinks(() => {});
	for (const [label, shown] of [
		["[CI] Fix build", "[CI] Fix build"],
		["\\[CI\\] Fix build", "[CI] Fix build"], // as katy escapes a title's brackets
		["a \\<b\\> \\\\ c", "a <b> \\ c"],
		["x [y] and [z]", "x [y] and [z]"],
	]) {
		const p = render(`see [${label}](brij:thread/${KNOWN_THREAD}) now`);
		assert.deepEqual(p.childNodes.map((n) => [n.tagName, n.textContent]), [["#TEXT", "see "], ["A", shown], ["#TEXT", " now"]], label);
	}
	// An unbalanced bracket is no thread link's label: no link.
	assert.ok(render(`[a]b](brij:thread/${KNOWN_THREAD})`).childNodes.every((n) => n.tagName !== "A"));
});

test("page: a brij:thread/ target with parentheses reads as its link text, with no reader link inside it; other links as before (brij#191)", () => {
	const opened: string[] = [];
	const asked: string[] = [];
	const render = runThreadLinks((id: string) => opened.push(id), (id: string) => { asked.push(id); return id === KNOWN_THREAD; });
	for (const target of ["foo(1)", "notes(draft.md)", "a(b(c))", "a(b(c(draft.md)))", "x(((((y)))))", `${KNOWN_THREAD}(x)`, `(${KNOWN_THREAD})`]) {
		const p = render(`see [Plan](brij:thread/${target}) now`);
		assert.deepEqual([p.childNodes.length, p.textContent], [3, "see Plan now"], `brij:thread/${target}: the link text, plain`);
		assert.ok(p.childNodes.every((n) => n.tagName === "#TEXT"), `brij:thread/${target}: no anchor, no reader link`);
	}
	assert.deepEqual([opened, asked], [[], []], "none is an id, so none is looked up");
	// The link ends at its balanced closing parenthesis: what follows is the message's text.
	const after = render(`[Plan](brij:thread/foo(1)) (see notes) and [Go](brij:thread/${KNOWN_THREAD}).`);
	assert.deepEqual([after.textContent, after.childNodes.map((n) => n.tagName)], ["Plan (see notes) and Go.", ["#TEXT", "#TEXT", "A", "#TEXT"]]);
	// Unbalanced, it ends at the line's last ")", else at the line's end; never past the line.
	for (const [text, shown] of [
		["see [Plan](brij:thread/a((draft.md) now", "see Plan now"],
		["see [Plan](brij:thread/a(draft.md now\nnext draft.md", "see Plan\nnext draft.md"],
	]) {
		const p = render(text);
		assert.equal(p.textContent, shown, text);
		assert.deepEqual(p.childNodes.filter((n) => n.tagName === "A").map((n) => n.textContent), text.includes("\n") ? ["draft.md"] : [], `${text}: no link inside the target`);
	}
	// An unclosed link never links, even to a known thread: its id counts only when the link closes.
	asked.length = 0;
	for (const text of [`[Plan](brij:thread/${KNOWN_THREAD}`, `[Plan](brij:thread/${KNOWN_THREAD}\nnext`, `[Plan](brij:thread/${KNOWN_THREAD}((x)`]) {
		const p = render(text);
		assert.ok(p.childNodes.every((n) => n.tagName === "#TEXT"), `${text}: no link`);
		assert.ok(p.textContent.startsWith("Plan"), text);
	}
	assert.deepEqual([opened, asked], [[], []], "nothing opened or looked up");
	// A brij:thread/ target never reaches the other links' branch as a reader link, even where an escaped "]" ends the label early.
	for (const text of ["[Plan\\](brij:thread/notes.md)", `[Plan\\](brij:thread/${KNOWN_THREAD})`]) {
		const p = render(text);
		assert.ok(p.childNodes.every((n) => n.tagName === "#TEXT"), `${text}: no anchor`);
		assert.equal(p.textContent, "Plan\\", text);
	}
	assert.deepEqual([opened, asked], [[], []], "nothing opened or looked up");
	// Other links and bare .md paths, as before.
	const other = render("[x](kb/a.md) and [y](https://example.org/a) and draft.md");
	assert.deepEqual(other.childNodes.map((n) => [n.tagName, n.className, n.textContent]), [["A", "readlink", "x"], ["#TEXT", "", " and "], ["A", "", "y"], ["#TEXT", "", " and "], ["A", "readlink", "draft.md"]]);
});

test("page: the thread id rule is lowercase, as brijKnowsThread matches ids (brij#191)", () => {
	const asked: string[] = [];
	const render = runThreadLinks(() => {}, (id: string) => { asked.push(id); return id.toLowerCase() === KNOWN_THREAD; });
	const p = render(`[Plan](brij:thread/${KNOWN_THREAD.toUpperCase()})`);
	assert.deepEqual([p.childNodes.length, p.childNodes[0]!.tagName, p.textContent, asked], [1, "#TEXT", "Plan", []], "an uppercase id is never looked up: it names no thread brij knows");
	assert.equal(render(`[Plan](brij:thread/${KNOWN_THREAD})`).childNodes[0]!.tagName, "A");
});

test("page: brijKnowsThread knows a thread brij has state or messages for, and nothing else (brij#185)", () => {
	const html = page("n");
	const src = html.slice(html.indexOf("// Whether brij knows a thread with this id"), html.indexOf("// Below 900 px the left frame is hidden"));
	const S = { threads: { [KNOWN_THREAD]: { state: "resolved" } } as Record<string, unknown> };
	const win: Record<string, (id: unknown) => boolean> = {};
	new Function("window", "S", "threadList", `${src}`)(win, S, () => [{ id: "0193f6a2-1111-7000-8000-000000000001" }]);
	assert.deepEqual([KNOWN_THREAD, "0193f6a2-1111-7000-8000-000000000001", "0193f6a2-0000-7000-8000-000000000000", "__proto__", 42].map((id) => win.brijKnowsThread!(id)), [true, true, false, false, false]);
});

// Moot fixes on PR 163: a reply never goes to a thread that closed meanwhile, and a closed thread takes its tab with it.
test("page: a reply whose thread closed during its countdown isn't sent, its text kept as the draft (brij#160)", () => {
	const c = countdown();
	c.sendText(c.text, "closed", false);
	c.wait(10_000);
	assert.deepEqual([c.sent, c.log, c.S.cool.closed], [[], [], undefined], "nothing sent, its tab left open, the countdown over");
	assert.equal(c.text.value, "hello", "the text stays where the pilot typed it");
});

test("page: a reply tab whose thread closes closes too, its draft kept; a tab picked again re-anchors Esc's way back (brij#160)", () => {
	const t = composerTabs();
	t.openTab("b");
	t.openTab("a");
	t.drafts.set("a", "half a reply");
	t.S.threads.a = { title: "Fix the flaky test", state: "resolved" };
	t.renderTabNames();
	assert.deepEqual([t.S.tabs, t.S.replyTo, t.drafts.get("a")], [["b"], "b", "half a reply"], "back to the tab before, the draft kept for a reopen");
	assert.ok(t.log.some((l) => l.startsWith("note:That thread closed")), "and the pilot is told");
	t.S.threads.a = { title: "Fix the flaky test" };
	t.openTab("a");
	assert.equal(t.text.value, "half a reply", "reopened, Reply finds the draft");
});

// nosedive-brij: the Comms view on a phone (375 px). Two short rows above the threads, the chip row scrolling on its own,
// the header tucking away while the pilot reads, 16 px body text, AA muted text and 44 px targets.
test("page on a phone: Comms is two short rows (search and a broom icon, then Threads beside the tabs), and nothing overflows the page", () => {
	const html = page("n");
	const css = html.match(/<style>([\s\S]*?)<\/style>/)![1]!;
	const phone = css.slice(css.indexOf("@media (max-width:600px){\n#panel{"));
	assert.ok(phone.startsWith("@media (max-width:600px){\n#panel{display:grid;grid-template-columns:auto minmax(0,1fr) auto;"), "the panel is a grid on a phone");
	assert.ok(phone.includes("#panel>*{grid-column:1/-1;min-width:0}"), "every row may shrink to the page's width");
	assert.ok(phone.includes("#commshead{grid-row:1;flex-wrap:nowrap;"), "Comms with katy, search and Sweep: one row");
	assert.ok(phone.includes("#commshead .sweep{flex:none;position:relative;margin-left:0;justify-content:center;width:44px;height:44px;") && phone.includes("#commshead .sweep>span{position:absolute;width:1px;"), "Sweep is its broom, 44 px, its word kept for assistive tech");
	assert.ok(phone.includes("#efforts{grid-row:3;grid-column:1;") && phone.includes("#views{grid-row:3;grid-column:2;flex-wrap:nowrap;overflow-x:auto;"), "the Threads picker and the tabs share one row; the tabs scroll sideways inside it");
	assert.ok(phone.includes("#views button[data-short]::after{content:attr(data-short);"), "the tabs' short labels");
	assert.ok(phone.includes("#viewsnote:has(>.hidden-note:only-child>button[data-short]){grid-row:3;grid-column:3;"), "the effort note is a +N chip in the same row");
	assert.ok(phone.includes("#views button,#views label.inclparked{min-height:44px;") && phone.includes("#efforts .viewbtn{max-width:44vw;min-height:44px;") && phone.includes("#commshead .tsearch input{font-size:16px;min-height:44px}"), "44 px targets");
	assert.ok(phone.includes("#feed .text{font-size:16px;"), "16 px body text");
	assert.ok(css.includes("@media (max-width:600px){:root{--mute:#585d68}}") && css.includes("@media (max-width:600px) and (prefers-color-scheme:dark){:root{--mute:#a9b0bb}}"), "muted text a shade stronger on a phone, light and dark");
	assert.ok(phone.includes("body.tucked header#bar,body.tucked #commshead,body.tucked #efforts,body.tucked #views,body.tucked #viewsnote{display:none!important}"), "the header tucks away");
});

/** Relative luminance contrast of two #rrggbb colours (WCAG 2). */
function contrast(a: string, b: string): number {
	const lum = (h: string) => {
		const [r, g, bl] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
		return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
	};
	const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
	return (x! + 0.05) / (y! + 0.05);
}
test("page on a phone: muted text meets WCAG AA (4.5:1) on every panel colour, light and dark", () => {
	const css = page("n").match(/<style>([\s\S]*?)<\/style>/)![1]!;
	const token = (block: string, name: string) => { const h = block.match(new RegExp(`--${name}:#([0-9a-f]{6}|[0-9a-f]{3})[;}]`))![1]!; return `#${h.length === 3 ? [...h].map((c) => c + c).join("") : h}`; };
	const light = css.match(/^:root\{[^}]*\}/m)![0];
	const dark = css.match(/@media \(prefers-color-scheme:dark\)\{:root\{[^}]*\}/)![0];
	for (const [mute, block] of [["#585d68", light], ["#a9b0bb", dark]] as const) {
		for (const bg of ["bg", "panel", "chip", "mine"]) assert.ok(contrast(mute, token(block, bg)) >= 4.5, `${mute} on --${bg} ${token(block, bg)}: ${contrast(mute, token(block, bg)).toFixed(2)}`);
	}
});

test("page on a phone: the header tucks away while the pilot scrolls down, and comes back on a scroll up, at the top or on /", () => {
	const html = page("n");
	const src = html.slice(html.indexOf("var TUCK_UP_PX"), html.indexOf("function feedScrolled() {"));
	let clock = 0;
	const classes = new Set<string>();
	const keys: ((ev: { key: string }) => void)[] = [];
	const document = { body: { classList: { contains: (c: string) => classes.has(c), toggle: (c: string, on: boolean) => { if (on) classes.add(c); else classes.delete(c); } } }, addEventListener: (_k: string, f: (ev: { key: string }) => void) => keys.push(f) };
	let narrow = true;
	const window = { matchMedia: (q: string) => ({ matches: q === "(max-width:600px)" && narrow }) };
	const f = new Function("document", "window", "Date", `${src}; return tuckHead;`)(document, window, { now: () => clock }) as (feed: { scrollTop: number }, ours: boolean) => void;
	const feed = { scrollTop: 0 };
	const to = (top: number, ours = false) => { clock += 1000; feed.scrollTop = top; f(feed, ours); return classes.has("tucked"); };
	assert.equal(to(30), false, "a little way down: not yet");
	assert.equal(to(400, true), false, "brij's own scroll (opening a thread) never tucks it");
	assert.equal(to(460), true, "the pilot scrolls down to read: tucked");
	assert.equal(to(440), true, "a small scroll up keeps it tucked");
	assert.equal(to(400), false, "a scroll up of 32 px or more: back");
	assert.equal(to(500), true);
	feed.scrollTop = 450; f(feed, false); feed.scrollTop = 420; f(feed, false);
	assert.equal(classes.has("tucked"), true, "within the settle time after a change, the feed's own reflow doesn't count");
	assert.equal(to(4), false, "at the top: back");
	to(600);
	assert.equal(classes.has("tucked"), true);
	keys.forEach((k) => k({ key: "/" }));
	assert.equal(classes.has("tucked"), false, "/ brings it back for the search");
	to(700);
	narrow = false;
	assert.equal(to(800), false, "wider than a phone: never tucked");
	assert.ok(html.includes("tuckHead(feed, Math.abs(feed.scrollTop - ourTop) < 1);"), "the feed's scroll handler feeds it");
});

// "Consider moving Katy mode buttons into /katy for all layouts": the Ship/Tidy/Rest switch is in /katy, drawn there by
// brij's page (which holds the approver key); the top bar keeps a read-only indicator that opens /katy.
test("presence: the switch lives in /katy (mounted by brij's page), and the top bar shows the current one, read-only, opening /katy", () => {
	const html = page("n");
	const header = html.match(/<header id="bar">[\s\S]*?<\/header>/)![0];
	assert.ok(header.includes('<button type="button" id="presencenow" class="glyph" data-testid="presence-now" hidden></button>'), "an indicator, hidden until katy reports a presence");
	assert.ok(html.includes('$("presencenow").onclick = function () { setLeft("/katy"); if (narrow()) sheet(true, "presencenow"); };'), "it opens /katy, the sheet on a phone");
	const katy = katyPage({ agents: [], why: null }, Date.now(), "n");
	assert.ok(katy.includes('<div id="presencerow" data-testid="katy-presence" hidden><span class="lbl" id="presencelbl">Your presence</span><span id="presence" role="radiogroup" aria-labelledby="presencelbl" data-testid="presence"></span><span class="say mute" id="presencesay"></span></div>'), "/katy's top holds the switch's box, a labelled radiogroup");
	assert.ok(KATY_JS.includes('if (prow && host && typeof host.brijPresenceMount === "function") { prow.hidden = false; host.brijPresenceMount(document.getElementById("presence")); }'), "framed by brij, /katy hands its box to brij's page; standalone it stays hidden");
	assert.ok(katy.includes("#presence button:not([data-wind-down])::after{content:attr(data-name)}"), "on /katy each button shows its name beside its icon");
	// The mount and the indicator, against stand-ins.
	const start = html.indexOf("function presence() {");
	const end = html.indexOf("function stale()", start);
	type Node = { tag: string; className: string; textContent: string; title?: string; hidden?: boolean; attrs: Record<string, string>; setAttribute: (k: string, v: string) => void; kids: Node[]; appendChild: (n: Node) => void; ownerDocument?: unknown };
	const node = (tag: string, cls = "", text = ""): Node => ({ tag, className: cls, textContent: text, attrs: {}, kids: [], setAttribute(k, v) { this.attrs[k] = v; }, appendChild(n) { this.kids.push(n); } });
	const say = node("span");
	const frameDoc: { defaultView: unknown; getElementById: (id: string) => Node | null } = { defaultView: {}, getElementById: (id) => (id === "presencesay" ? say : null) };
	const box = node("span");
	box.ownerDocument = frameDoc;
	Object.defineProperty(box, "textContent", { get: () => "", set: () => { box.kids = []; } });
	const now = node("button");
	Object.defineProperty(now, "textContent", { get: () => "", set: () => { now.kids = []; } });
	const S = { brij: { presence: { presence: "away", since: "x", by: "test-pilot" } as Record<string, unknown> } };
	const window: Record<string, unknown> = {};
	const f = new Function("S", "$", "el", "window", "api", "askPilot", "APPROVER", "toast", "document", `${html.slice(start, end)}; return { render: renderPresence, now: renderPresenceNow };`)(
		S, (id: string) => (id === "presencenow" ? now : null), (tag: string, cls?: string, text?: string) => node(tag, cls, text), window, () => Promise.resolve({ body: {} }), () => Promise.resolve(true), "key", () => undefined, { createElementNS: (_ns: string, tag: string) => node(tag) },
	) as { render: () => void; now: () => void };
	f.render();
	assert.equal(box.kids.length, 0, "no box mounted (the header has none): nothing drawn");
	(window.brijPresenceMount as (b: Node) => boolean)(box);
	assert.deepEqual(box.kids.map((b) => [b.attrs["data-testid"], b.attrs["aria-checked"], b.attrs["data-name"]]), [["presence-here", "false", "Ship"], ["presence-away", "true", "Tidy"], ["presence-stop", "false", "Rest"]], "/katy's box gets the three buttons, Tidy checked");
	assert.match(say.textContent, /^You're not watching/, "and the chosen one's meaning under them");
	frameDoc.defaultView = null;
	S.brij.presence = { presence: "here", since: "y", by: "test-pilot" };
	box.kids = [];
	f.render();
	assert.equal(box.kids.length, 0, "a box whose frame moved on is dropped");
	f.now();
	assert.deepEqual([now.hidden, now.className, now.attrs["aria-label"], now.attrs["data-presence"]], [false, "glyph here", "Your presence: Ship. Change it in Katy", "here"], "the indicator: Ship, read-only, saying where to change it");
	assert.deepEqual(now.kids.map((k) => k.tag), ["svg"], "the state's icon");
	S.brij.presence = null as unknown as Record<string, unknown>;
	f.now();
	assert.equal(now.hidden, true, "no presence from katy: hidden");
});
