// `/katy`'s layout (nosedive-brij#192): its sections, Team, Jobs, Preferences, PR watches and Brains, each a pane whose
// heading is a disclosure button, with a one-line summary while it is shut (Team's always), and ↑/↓ buttons, Alt+↑/↓
// on the heading and a grip to drag it into another place. The layout is kept in this browser only, per brij port (one
// per hero, as brij's other UI keys are kept), and applied by a script right after the panes, before the first paint,
// so a streamed page never jumps; Reset layout puts the default back. Moving a pane moves its DOM node, so the Tab
// order is always the order on screen.

import type { PrefPart, PrefParts } from "./pref-part.ts";

const esc = (v: string) => v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/**
 * The panes in their default order: each its layout key, the slot its section streams into (server.ts reads each on its
 * own), its heading, and whether it starts shut (Preferences changes rarely). `label` names the slot's read while it loads.
 */
export const KATY_PANES = [
	{ key: "team", slot: "pool", title: "Team", label: "Katy's agents", shut: false, always: true },
	{ key: "jobs", slot: "jobs", title: "Jobs", label: "katydid's jobs", shut: false, always: true },
	{ key: "prefs", slot: "prefs", title: "Preferences", label: "Katy's settings", shut: true, always: false },
	{ key: "watches", slot: "watches", title: "PR watches", label: "Katy's PR watches", shut: false, always: false },
	{ key: "brains", slot: "brains", title: "Brains", label: "Katy's brains", shut: false, always: false },
] as const;
/** Who Katy thinks with (provider.ts): a pane above the others, drawn only where katydid runs her, so no one else's layout knows it. */
export const PROVIDER_PANE = { key: "provider", slot: "provider", title: "Provider", label: "Katy's provider", shut: false, always: false } as const;
export type KatyPane = (typeof KATY_PANES)[number] | typeof PROVIDER_PANE;

/** Where this browser keeps the layout: one key per hero, by brij's port (as `brij-tabs-`, `brij-left-`, `brij-view-`). */
export const LAYOUT_KEY = "brij-katy-layout-";

/**
 * A section's summary, carried on its root as `data-sum` (and `data-hot`, the part that wants the pilot, in `--warn`),
 * so it travels with the section wherever it is drawn (a streamed fill, the roster's redraw); the layout script copies
 * it into the pane's heading.
 */
export function sumAttrs(sum: string, hot = ""): string {
	return ` data-sum="${esc(sum)}"${hot ? ` data-hot="${esc(hot)}"` : ""}`;
}

const TRIANGLE = `<svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true" focusable="false"><path d="M3 1.5 9 6l-6 4.5z" fill="currentColor"/></svg>`;

/** One pane around `body` (its slot), as the server draws it: open or shut by default; the script applies the layout. */
export function katyPane(p: KatyPane, body: string): string {
	const open = !p.shut;
	return `<section class="pane${open ? "" : " shut"}" data-pane="${p.key}" data-slot="${p.slot}" data-title="${esc(p.title)}" data-testid="katy-pane-${p.key}" aria-labelledby="h-${p.key}"><div class="phead"><h2><button type="button" class="disc" id="h-${p.key}" aria-expanded="${open}" aria-controls="b-${p.key}" data-testid="katy-disc-${p.key}">${TRIANGLE}${esc(p.title)}</button></h2><span class="sum mute${p.always ? " always" : ""}" id="sum-${p.key}" data-testid="katy-sum-${p.key}"></span><span class="tools"><button type="button" class="mv up" aria-label="Move ${esc(p.title)} up" data-testid="katy-up-${p.key}">&#8593;</button><button type="button" class="mv down" aria-label="Move ${esc(p.title)} down" data-testid="katy-down-${p.key}">&#8595;</button><span class="grip" title="Drag to move ${esc(p.title)}" aria-hidden="true" data-testid="katy-grip-${p.key}">&#10303;</span></span></div><div class="pbody" id="b-${p.key}"${open ? "" : " hidden"}>${body}</div></section>`;
}

/** The panes, each around the body `bodyOf` gives its slot, then the move announcer. `provider` (its section, "" for none) goes first. */
export function katyPanes(bodyOf: (p: (typeof KATY_PANES)[number]) => string, provider = ""): string {
	const first = provider ? `${katyPane(PROVIDER_PANE, `<div class="slot" id="slot-provider">${provider}</div>`)}\n` : "";
	return `<main id="panes">\n${first}${KATY_PANES.map((p) => katyPane(p, bodyOf(p))).join("\n")}\n</main><span class="sr" id="movesay" role="status" aria-live="polite" data-testid="katy-movesay"></span>`;
}


/** `/katy`'s Preferences: each group under its sub-heading, the summary its parts' words; with none, a line saying why. */
export function prefsSection(parts: PrefParts): string {
	const group = (title: string, id: string, list: (PrefPart | null)[]) => {
		const got = list.filter((p): p is PrefPart => Boolean(p));
		// Each part carries its words (data-pref-sum), so the page's script can change them as a setting switches.
		return got.length ? `<h3 class="sub" data-testid="katy-prefs-${id}">${esc(title)}</h3>${got.map((p) => `<div class="pref" data-pref-sum="${esc(p.sum)}">${p.html}</div>`).join("")}` : "";
	};
	const all = [...parts.cards, ...parts.browser].filter((p): p is PrefPart => Boolean(p));
	if (!all.length) return `<section data-testid="katy-prefs"${sumAttrs("none")}><p class="mute" data-testid="katy-prefs-none">Nothing to set here yet: Katy's settings show once a katy that has them serves brij.</p></section>`;
	return `<section data-testid="katy-prefs"${sumAttrs(all.map((p) => p.sum).filter(Boolean).join(" · ") || "none")}>${group("Approval cards", "cards", parts.cards)}${group("This browser", "browser", parts.browser)}</section>`;
}

const EMPTY: Record<string, string> = {
	watches: "Katy's PR watches show here once a katy that has them (katy-rpc 1.27.0) serves brij.",
	brains: "Katy's brains show here once katy serves brij.",
};
/** A section that has nothing to show (no katy, or one too old for it) still says so in its pane, summed up as "none". */
export function orEmpty(slot: string, html: string): string {
	if (html) return html;
	return `<section data-testid="katy-empty-${esc(slot)}"${sumAttrs("none")}><p class="mute">${esc(EMPTY[slot] ?? "Nothing to show here yet.")}</p></section>`;
}

/** The panes' styles, on top of KATY_CSS: no new colours. */
export const KATY_LAYOUT_CSS = String.raw`
#top{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 10px}
#top h1 .st{font-weight:600;font-size:13px;padding:0 8px}
#top .sess{font-size:12.5px;min-width:0;overflow-wrap:anywhere}#top .sess code{font-size:12px}
#top .lay{margin-left:auto;font-size:12px;padding:1px 10px;color:var(--mute)}
.pane{border-bottom:1px solid var(--line);padding:0 16px}.pane section{padding:0}
.pane .phead{display:flex;flex-wrap:wrap;align-items:center;gap:2px 8px;min-height:40px}
.pane h2{margin:0;font-size:14px}
.pane .disc{display:inline-flex;align-items:center;gap:6px;border:0;background:none;padding:6px 4px 6px 0;font-size:14px;font-weight:600;color:var(--ink)}
.pane .disc svg{transition:transform .12s;color:var(--mute)}.pane .disc[aria-expanded=true] svg{transform:rotate(90deg)}
@media (prefers-reduced-motion:reduce){.pane .disc svg{transition:none}}
.pane .sum{font-size:12.5px;min-width:0;overflow-wrap:anywhere}.pane .sum .hot{color:var(--warn)}
.pane:not(.shut) .sum:not(.always){display:none}
.pane .tools{margin-left:auto;display:inline-flex;align-items:center;gap:2px}
.pane .mv,.pane .grip{display:inline-grid;place-items:center;width:26px;height:26px;padding:0;border:1px solid transparent;border-radius:6px;background:none;color:var(--mute);font-size:13px}
.pane .mv:hover:not(:disabled){border-color:var(--line);color:var(--ink)}.pane .mv:disabled{opacity:.3}
.pane .grip{cursor:grab;touch-action:none;user-select:none;-webkit-user-select:none}.pane .grip:hover{color:var(--ink)}
.pane .pbody{padding:0 0 12px}.pane .lead{margin:0 0 8px}.pane section>p:first-child{margin-top:0}.pane section>p:last-child{margin-bottom:0}
.pane.dragging{opacity:.85;background:var(--panel);box-shadow:0 6px 18px rgba(0,0,0,.18);position:relative;z-index:2;border-radius:8px}.pane.dragging .grip{cursor:grabbing}
.pane.drop-before{box-shadow:inset 0 3px 0 var(--accent)}.pane.drop-after{box-shadow:inset 0 -3px 0 var(--accent)}
.pane .pref{margin:0 0 10px}.pane .pref p{margin:4px 0 0}
.pane .sub{font-size:13px;font-weight:600;margin:4px 0 6px;color:var(--mute)}.pane .sub ~ .sub{margin-top:12px}
@media (pointer:coarse),(max-width:520px){
.pane .mv,.pane .grip{width:40px;height:40px;font-size:15px}
.pane .sum{order:3;flex-basis:100%;margin:-6px 0 8px 22px}
#top .lay{order:1}#top .sess{order:2;flex-basis:100%}
}
`;

/** Without script the panes can't open or move: every body shows, and the controls go. */
export const KATY_LAYOUT_NOSCRIPT = `<noscript><style>.pane .pbody[hidden]{display:block!important}.pane .tools,.pane .disc svg{display:none}.pane .sum{display:none}</style></noscript>`;

/**
 * The layout's script, right after the panes: it applies the layout this browser keeps before the page paints, then
 * wires collapse, ↑/↓, Alt+↑/↓, the grip and Reset layout. `window.brijSum(slot)` copies a section's summary into its
 * pane's heading, for each streamed fill and the roster's redraw. The layout is `{"v":1,"order":[…],"closed":[…]}`:
 * unknown keys are dropped, and a pane it doesn't know yet is added in its default place and state, so a new section
 * never hides. The default layout isn't kept at all.
 */
export const KATY_LAYOUT_JS = String.raw`
(function () {
	var box = document.getElementById("panes"), say = document.getElementById("movesay"), reset = document.getElementById("resetlayout");
	if (!box) return;
	var KEYS = ${JSON.stringify([PROVIDER_PANE, ...KATY_PANES].map((p) => p.key))}, SHUT = ${JSON.stringify(KATY_PANES.filter((p) => p.shut).map((p) => p.key))};
	var STORE = ${JSON.stringify(LAYOUT_KEY)} + location.port;
	function panes() { return Array.prototype.slice.call(box.children).filter(function (p) { return p.getAttribute("data-pane") !== null && !p.hidden; }); }
	function key(p) { return p.getAttribute("data-pane"); }
	function pane(k) { return panes().filter(function (p) { return key(p) === k; })[0] || null; }
	function disc(p) { return p.querySelector(".disc"); }
	function open(p) { return disc(p).getAttribute("aria-expanded") === "true"; }
	function setOpen(p, on) {
		disc(p).setAttribute("aria-expanded", String(on));
		var b = document.getElementById(disc(p).getAttribute("aria-controls"));
		if (b) b.hidden = !on;
		p.classList.toggle("shut", !on);
	}
	function fallback() { return { order: KEYS.filter(pane), closed: SHUT.slice() }; }
	function clean(raw) {
		var v = null;
		try { v = JSON.parse(raw); } catch (e) {}
		if (!v || v.v !== 1 || !Array.isArray(v.order)) return null;
		var order = [], closed = [];
		v.order.forEach(function (k) { if (KEYS.indexOf(k) >= 0 && order.indexOf(k) < 0) order.push(k); });
		(Array.isArray(v.closed) ? v.closed : []).forEach(function (k) { if (order.indexOf(k) >= 0 && closed.indexOf(k) < 0) closed.push(k); });
		// A pane this layout doesn't know (added since it was kept) goes in its default place, open or shut as by default.
		KEYS.forEach(function (k, i) {
			if (order.indexOf(k) >= 0 || !pane(k)) return;
			var after = -1;
			for (var j = i - 1; j >= 0 && after < 0; j--) after = order.indexOf(KEYS[j]);
			order.splice(after + 1, 0, k);
			if (SHUT.indexOf(k) >= 0) closed.push(k);
		});
		return { order: order, closed: closed };
	}
	function kept() {
		var raw = null;
		try { raw = localStorage.getItem(STORE); } catch (e) {}
		return raw ? clean(raw) : null;
	}
	function read() { return kept() || fallback(); }
	// The layout as shown. A kept pane this page doesn't show (Provider, while katydid sleeps) keeps its place and state.
	function now() {
		var ps = panes(), l = { order: ps.map(key), closed: ps.filter(function (p) { return !open(p); }).map(key) }, was = kept();
		if (was) was.order.forEach(function (k, i) {
			if (l.order.indexOf(k) >= 0) return;
			var after = -1;
			for (var j = i - 1; j >= 0 && after < 0; j--) after = l.order.indexOf(was.order[j]);
			l.order.splice(after + 1, 0, k);
			if (was.closed.indexOf(k) >= 0) l.closed.push(k);
		});
		return l;
	}
	function isDefault(l) { return l.order.join() === KEYS.filter(function (k) { return l.order.indexOf(k) >= 0; }).join() && l.closed.slice().sort().join() === SHUT.slice().sort().join(); }
	function sync(l) {
		var ps = panes();
		ps.forEach(function (p, i) { p.querySelector(".mv.up").disabled = i === 0; p.querySelector(".mv.down").disabled = i === ps.length - 1; });
		if (reset) reset.hidden = isDefault(l);
	}
	function save() {
		var l = now();
		try { if (isDefault(l)) localStorage.removeItem(STORE); else localStorage.setItem(STORE, JSON.stringify({ v: 1, order: l.order, closed: l.closed })); } catch (e) {}
		sync(l);
	}
	function apply(l) {
		l.order.forEach(function (k) { var p = pane(k); if (p) box.appendChild(p); });
		panes().forEach(function (p) { setOpen(p, l.closed.indexOf(key(p)) < 0); });
		sync(l);
	}
	function announce(t) { if (say) say.textContent = t; }
	function moved(p) { var ps = panes(); announce(p.getAttribute("data-title") + " moved to " + (ps.indexOf(p) + 1) + " of " + ps.length); }
	// One place up (d -1) or down (d 1); the focus stays on the control that moved it, or its twin once it reaches an end.
	function move(p, d, focus) {
		var ps = panes(), i = ps.indexOf(p), j = i + d;
		if (j < 0 || j >= ps.length) return;
		box.insertBefore(p, d < 0 ? ps[j] : ps[j].nextSibling);
		save();
		moved(p);
		var f = p.querySelector(focus);
		if (f && f.disabled) f = p.querySelector(d < 0 ? ".mv.down" : ".mv.up");
		if (f) f.focus();
	}
	apply(read());
	panes().forEach(function (p) {
		var d = disc(p), grip = p.querySelector(".grip");
		d.addEventListener("click", function () { setOpen(p, !open(p)); save(); });
		d.addEventListener("keydown", function (e) {
			if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
			e.preventDefault();
			move(p, e.key === "ArrowUp" ? -1 : 1, ".disc");
		});
		p.querySelector(".mv.up").addEventListener("click", function () { move(p, -1, ".mv.up"); });
		p.querySelector(".mv.down").addEventListener("click", function () { move(p, 1, ".mv.down"); });
		// The grip: Pointer Events, so a finger drags it too. A bar marks where it lands: above the pane under the
		// pointer's upper half, or under the last one.
		grip.addEventListener("pointerdown", function (e) {
			if (e.button !== undefined && e.button !== 0) return;
			e.preventDefault();
			try { grip.setPointerCapture(e.pointerId); } catch (x) {}
			p.classList.add("dragging");
			var target = null;
			function clear() { panes().forEach(function (q) { q.classList.remove("drop-before"); q.classList.remove("drop-after"); }); }
			function mark(ev) {
				clear();
				var rest = panes().filter(function (q) { return q !== p; });
				target = rest.filter(function (q) { var r = q.getBoundingClientRect(); return ev.clientY < r.top + r.height / 2; })[0] || null;
				if (target) target.classList.add("drop-before");
				else if (rest.length) rest[rest.length - 1].classList.add("drop-after");
			}
			function end(ev, drop) {
				grip.removeEventListener("pointermove", mark);
				grip.removeEventListener("pointerup", up);
				grip.removeEventListener("pointercancel", cancel);
				if (drop) mark(ev);
				clear();
				p.classList.remove("dragging");
				if (!drop) return;
				var was = panes().indexOf(p);
				if (target) box.insertBefore(p, target); else box.appendChild(p);
				if (panes().indexOf(p) === was) return;
				save();
				moved(p);
			}
			function up(ev) { end(ev, true); }
			function cancel(ev) { end(ev, false); }
			grip.addEventListener("pointermove", mark);
			grip.addEventListener("pointerup", up);
			grip.addEventListener("pointercancel", cancel);
		});
	});
	if (reset) reset.addEventListener("click", function () {
		apply(fallback());
		try { localStorage.removeItem(STORE); } catch (e) {}
		announce("Layout reset");
		var first = panes()[0];
		if (first) disc(first).focus();
	});
	// A section's summary into its pane's heading: what it carries as data-sum, then its data-hot in --warn.
	window.brijSum = function (slot) {
		// A pane may have come or gone with its section: which one is first or last may be another now.
		sync(now());
		var p = panes().filter(function (q) { return q.getAttribute("data-slot") === slot; })[0];
		var s = p && p.querySelector(".sum");
		if (!s) return;
		var src = p.querySelector("[data-sum]");
		s.textContent = src ? src.getAttribute("data-sum") : "";
		var hot = src ? src.getAttribute("data-hot") : null;
		if (!hot) return;
		if (s.textContent) s.appendChild(document.createTextNode(" · "));
		var h = document.createElement("span");
		h.className = "hot";
		h.textContent = hot;
		s.appendChild(h);
	};
	panes().forEach(function (p) { window.brijSum(p.getAttribute("data-slot")); });
})();
`;
