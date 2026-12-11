// brij's Markdown reader, ported from team-nosedive's bridge cape with its behaviour kept (Dan Stace, 2026-12-08: "we
// need a markdown viewer and it should be used when i click on any md link that resides in the hero repo. we need to
// pick one that will be able to render mermaid charts. something off the shelf preferred"): `/read/<path>`'s page. The
// server parses the frontmatter; the browser renders the body with marked (GFM), sanitizes it with DOMPurify, then hands
// ```mermaid blocks to mermaid (securityLevel strict). The three are the cape's npm packages, served by brij itself from
// `/vendor/` (no CDN). The client is inline, under the nonce.
// Kept as String.raw so the client's regexes stay as written; the client avoids backticks and "${".

/** A doc's frontmatter fields the reader's card shows, its links (key and rel, in order), and its body. */
export type Front = { kind: string | null; name: string | null; gist: string | null; id: string | null; links: { key: string; rel: string }[]; body: string };

const unquote = (v: string) => {
	const t = v.trim();
	if (t.length >= 2 && t.startsWith('"') && t.endsWith('"')) {
		try {
			return JSON.parse(t) as string;
		} catch {
			return t.slice(1, -1);
		}
	}
	return t.length >= 2 && t.startsWith("'") && t.endsWith("'") ? t.slice(1, -1).replace(/''/g, "'") : t;
};

/**
 * Splits a Markdown file into its frontmatter (a leading `---` block) and body. Reads the top-level `kind`, `name`, `gist`
 * and `id`, and `links` as kb docs write them (`- <key>:` then `rel: <rel>`); anything else is left out. No frontmatter:
 * every field null, no links, the whole text as the body.
 */
export function frontmatter(text: string): Front {
	const src = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
	const m = src.match(/^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/);
	const none: Front = { kind: null, name: null, gist: null, id: null, links: [], body: src };
	if (!m) return none;
	const front = m[1]!;
	const field = (key: string) => {
		const v = front.match(new RegExp(`^${key}:[ \\t]*(.*)$`, "m"))?.[1];
		return v !== undefined && v.trim() ? unquote(v) : null;
	};
	const links: { key: string; rel: string }[] = [];
	const block = front.match(/^links:[ \t]*\n((?:[ \t]+.*(?:\n|$)|-.*(?:\n|$))*)/m)?.[1] ?? "";
	let key: string | null = null;
	for (const line of block.split("\n")) {
		const k = line.match(/^\s*-\s+(.+?):\s*(\S.*)?$/);
		if (k) {
			key = unquote(k[1]!);
			const inline = k[2]?.match(/rel:\s*([^,}\s]+)/)?.[1];
			if (inline) links.push({ key, rel: unquote(inline) }), (key = null);
			continue;
		}
		const r = line.match(/^\s+rel:\s*(.+)$/);
		if (r && key) {
			links.push({ key, rel: unquote(r[1]!) });
			key = null;
		}
	}
	return { kind: field("kind"), name: field("name"), gist: field("gist"), id: field("id"), links, body: src.slice(m[0].length) };
}

/** Whether a body holds a ```mermaid (or ~~~mermaid) fenced block, so the page loads mermaid. */
export const hasMermaid = (body: string) => /^[ \t]{0,3}(?:```|~~~)[ \t]*mermaid\b/im.test(body);

/**
 * The client's link rules, shared by the reader and its tests: `readHref(href, docPath)` gives `{ href, external }` for a
 * link in the doc at `docPath` (hero-relative), or null to drop the link (kept as text).
 * - `#anchor`: kept; http(s) and mailto: external (a new tab, no referrer); any other scheme: dropped.
 * - a bare uuid, or a path to a `.md` (relative to the doc's own folder; `/…` from the hero root): `/read/<path>`.
 * - in a local doc (`fromRoot`, one from `.nosedive/local`), `kb/…` is from the root, so it goes back through the
 *   reader's normal order (local, the hero, other roots, worktrees); other relative links stay relative to its folder.
 * - anything climbing out of the hero, or not a `.md`: dropped.
 */
export const READ_HREF = String.raw`
var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function readPath(p, base) {
	var parts = (base ? base.split("/") : []).concat(p.split("/"));
	var out = [];
	for (var i = 0; i < parts.length; i++) {
		var s = parts[i];
		if (s === "" || s === ".") continue;
		if (s === "..") { if (!out.length) return null; out.pop(); continue; }
		out.push(s);
	}
	return out.join("/");
}
function readHref(href, docPath, fromRoot) {
	var h = String(href || "").trim();
	if (!h) return null;
	if (h.charAt(0) === "#") return { href: h, external: false };
	if (/^https?:\/\//i.test(h) || /^mailto:/i.test(h)) return { href: h, external: true };
	if (/^[a-z][a-z0-9+.-]*:/i.test(h) || h.indexOf("//") === 0) return null;
	var hash = "";
	var at = h.search(/[?#]/);
	if (at >= 0) { if (h.charAt(at) === "#") hash = h.slice(h.indexOf("#")); h = h.slice(0, at); }
	try { h = decodeURIComponent(h); } catch (e) { return null; }
	if (UUID.test(h)) return { href: "/read/kb/" + h.toLowerCase() + ".md" + hash, external: false };
	var p;
	if (h.indexOf("/read/") === 0) p = readPath(h.slice(6), "");
	else if (h.charAt(0) === "/") p = readPath(h.slice(1), "");
	else if (fromRoot && /^kb\//.test(h)) p = readPath(h, "");
	else {
		var dir = String(docPath || "").split("/").slice(0, -1).join("/");
		p = readPath(h, dir);
	}
	if (!p || !/\.md$/i.test(p)) return null;
	return { href: "/read/" + p.split("/").map(encodeURIComponent).join("/") + hash, external: false };
}
// A frontmatter links key: "kb/<id>.md" is relative to the root this doc's kb folder sits in (the hero's, a cape's);
// a bare "<id>.md" to the doc's own folder.
function cardHref(key, docPath) {
	if (!/^kb\//.test(key)) return readHref(key, docPath);
	var base = String(docPath || "").split("/").slice(0, -2).join("/");
	return readHref("/" + (base ? base + "/" : "") + key, docPath);
}
`;

/**
 * The reader's client: renders `SRC.body` through marked then DOMPurify, rewrites its links (readHref), links bare uuids
 * in text, builds the frontmatter card, and turns ```mermaid code blocks into `div.mermaid` nodes for mermaid to render.
 */
export const READ_JS = String.raw`
"use strict";
var SRC = JSON.parse(document.getElementById("src").textContent);
function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
// Opens a reader link in the frame and keeps brij's URL bar in step (it is this page's parent, same origin).
function inFrame() { try { return window.parent !== window && typeof window.parent.brijLeftAt === "function"; } catch (e) { return false; } }
function setLink(a, r) {
	a.setAttribute("href", r.href);
	if (r.external) { a.setAttribute("target", "_blank"); a.setAttribute("rel", "noopener noreferrer"); }
	else { a.removeAttribute("target"); a.setAttribute("data-read", "1"); }
}
function card(f) {
	var c = el("header", "card");
	c.setAttribute("data-testid", "read-card");
	var top = el("div", "top");
	if (f.kind) { var k = el("span", "kind", f.kind); k.setAttribute("data-testid", "read-kind"); top.appendChild(k); }
	var n = el("span", "name", f.name || SRC.path);
	n.setAttribute("data-testid", "read-name");
	top.appendChild(n);
	var p = el("span", "path", SRC.path);
	top.appendChild(p);
	// Where the doc came from, when it isn't the hero's own tree: local (machine-only), a feat worktree, another root.
	if (SRC.source) {
		var s = el("span", "source", SRC.source);
		s.setAttribute("data-testid", "read-source");
		s.title = SRC.source === "local" ? "from .nosedive/local: this machine only, not in git" : /^brain /.test(SRC.source) ? "one of katy's brains, read-only, as katy:brain returns it" : /^worktree /.test(SRC.source) ? "only in this worktree of the hero, not yet on its branch here" : "from this root's kb";
		top.appendChild(s);
	}
	c.appendChild(top);
	if (f.gist) { var g = el("div", "gist", f.gist); g.setAttribute("data-testid", "read-gist"); c.appendChild(g); }
	if (f.links && f.links.length) {
		var ul = el("ul", "links");
		ul.setAttribute("data-testid", "read-links");
		f.links.forEach(function (l) {
			var li = el("li");
			li.appendChild(el("span", "rel", l.rel));
			var r = cardHref(l.key, SRC.path);
			if (r) { var a = el("a", "", l.key); setLink(a, r); li.appendChild(a); }
			else li.appendChild(el("span", "", l.key));
			ul.appendChild(li);
		});
		c.appendChild(ul);
	}
	return c;
}
// Bare uuids in text (not in code, pre or a link) link to their kb doc.
var UUIDS = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
function linkUuids(root) {
	var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
	var texts = [];
	for (var t = walker.nextNode(); t; t = walker.nextNode()) {
		if (t.parentElement && t.parentElement.closest("a,code,pre,.mermaid")) continue;
		UUIDS.lastIndex = 0;
		if (UUIDS.test(t.nodeValue)) texts.push(t);
	}
	texts.forEach(function (t) {
		var s = t.nodeValue, last = 0, m, frag = document.createDocumentFragment();
		UUIDS.lastIndex = 0;
		while ((m = UUIDS.exec(s))) {
			if (m.index > last) frag.appendChild(document.createTextNode(s.slice(last, m.index)));
			var a = el("a", "uuid", m[0]);
			setLink(a, readHref(m[0], SRC.path));
			frag.appendChild(a);
			last = m.index + m[0].length;
		}
		if (last < s.length) frag.appendChild(document.createTextNode(s.slice(last)));
		t.parentNode.replaceChild(frag, t);
	});
}
// Each mermaid fenced block (marked writes pre > code.language-mermaid) becomes a div.mermaid holding its source.
function markMermaid(root) {
	var out = [];
	var codes = root.querySelectorAll("pre > code.language-mermaid");
	for (var i = 0; i < codes.length; i++) {
		var pre = codes[i].parentNode;
		var d = document.createElement("div");
		d.className = "mermaid";
		d.setAttribute("data-testid", "read-mermaid");
		d.textContent = codes[i].textContent;
		pre.parentNode.replaceChild(d, pre);
		out.push(d);
	}
	return out;
}
function render() {
	var body = document.getElementById("doc");
	document.body.insertBefore(card(SRC.front), body);
	if (typeof marked === "undefined" || typeof DOMPurify === "undefined") {
		body.appendChild(el("p", "note", "The reader's packages aren't installed here: run npx -y nosedive@dev seed. The raw text:"));
		body.appendChild(el("pre", "raw", SRC.front.body));
		return;
	}
	var html = marked.parse(SRC.front.body, { gfm: true, async: false });
	body.innerHTML = DOMPurify.sanitize(html, { USE_PROFILES: { html: true } });
	var as = body.querySelectorAll("a[href]");
	for (var i = 0; i < as.length; i++) {
		var r = readHref(as[i].getAttribute("href"), SRC.path, SRC.source === "local");
		if (r) setLink(as[i], r);
		else { as[i].removeAttribute("href"); as[i].className = "dead"; as[i].title = "not a hero .md file"; }
	}
	linkUuids(body);
	var nodes = markMermaid(body);
	if (!nodes.length) return;
	if (typeof mermaid === "undefined") { nodes.forEach(function (n) { n.className = "mermaid failed"; n.title = "mermaid isn't installed here: run npx -y nosedive@dev seed"; }); return; }
	var dark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
	mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: dark ? "dark" : "default" });
	mermaid.run({ nodes: nodes, suppressErrors: true }).then(function () { document.body.setAttribute("data-mermaid", "done"); });
}
document.addEventListener("click", function (ev) {
	var a = ev.target && ev.target.closest ? ev.target.closest("a[data-read]") : null;
	if (!a || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
	if (!inFrame()) return;
	ev.preventDefault();
	window.parent.brijOpenRead(a.getAttribute("href"));
});
document.title = (SRC.front.name || SRC.path) + " - Brij";
render();
if (inFrame()) window.parent.brijLeftAt(location.pathname + location.hash);
`;

const CSS = String.raw`
:root{--bg:#f7f7f5;--panel:#fff;--ink:#1d1f23;--mute:#666b75;--line:#e3e3df;--accent:#2f6fde;--chip:#eef0f3;--bad:#c53030;color-scheme:light}
@media (prefers-color-scheme:dark){:root{--bg:#111316;--panel:#191c21;--ink:#e4e6ea;--mute:#9aa1ad;--line:#2a2e35;--accent:#6ea0ff;--chip:#252a31;--bad:#f06a6a;color-scheme:dark}}
*{box-sizing:border-box}
body{margin:0;padding:16px 24px 48px;background:var(--bg);color:var(--ink);font:15px/1.55 system-ui,-apple-system,Segoe UI,sans-serif}
a{color:var(--accent)}a.dead{color:inherit;text-decoration:underline dotted;cursor:help}a.uuid{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.9em}
.card{max-width:960px;margin:0 auto 16px;padding:10px 14px;border:1px solid var(--line);border-radius:10px;background:var(--panel);font-size:13px}
.card .top{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap}
.card .kind{padding:1px 8px;border-radius:999px;background:var(--chip);font-size:12px;font-weight:600}
.card .name{font-weight:700;font-size:14px}.card .path{color:var(--mute);font:12px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;margin-left:auto;overflow-wrap:anywhere}
.card .source{padding:1px 8px;border-radius:999px;border:1px solid var(--accent);color:var(--accent);font-size:12px}
.card .gist{margin-top:4px;color:var(--mute)}
.card .links{list-style:none;margin:6px 0 0;padding:0;display:flex;flex-direction:column;gap:2px}
.card .links li{display:flex;gap:8px;font:12px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;overflow-wrap:anywhere}.card .rel{color:var(--mute);min-width:12ch}
#doc{max-width:960px;margin:0 auto;overflow-wrap:break-word}
#doc h1,#doc h2,#doc h3{line-height:1.25;margin:1.2em 0 .5em}#doc h1{font-size:1.6em}#doc h2{font-size:1.3em;border-bottom:1px solid var(--line);padding-bottom:.2em}
#doc code{font:13px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;background:var(--chip);padding:1px 4px;border-radius:4px}
#doc pre{background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:10px 12px;overflow:auto}#doc pre code{background:none;padding:0}
#doc table{border-collapse:collapse;margin:1em 0;display:block;overflow:auto}#doc th,#doc td{border:1px solid var(--line);padding:4px 10px;text-align:left}#doc th{background:var(--chip)}
#doc blockquote{margin:0;padding:0 1em;border-left:3px solid var(--line);color:var(--mute)}
#doc img{max-width:100%}#doc li>input[type=checkbox]{margin-right:6px}
#doc .mermaid{margin:1em 0;text-align:center;overflow:auto}#doc .mermaid.failed{white-space:pre;text-align:left;font:13px ui-monospace,monospace;border:1px dashed var(--bad);padding:8px}
.note{color:var(--bad)}pre.raw{white-space:pre-wrap}
`;

/** The vendor scripts the page loads: their `/vendor/…` URLs, or null where the package isn't installed. */
export type ReadVendor = { marked: string | null; purify: string | null; mermaid: string | null };

/**
 * `/read/<path>`'s page for a hero `.md` file: the source as JSON in a data block (never markup), DOMPurify and marked,
 * mermaid when the body has a mermaid block, then the client; every script under the response's nonce. `source` is the
 * card's label for where the file was found (`local`, `worktree <name>`, another root's folder, `brain <effort>` for one
 * of katy's brains), null for the hero's own. `title` names a doc with no frontmatter `name` (a brain: its effort).
 */
export function readPage(nonce: string, path: string, text: string, vendor: ReadVendor, source: string | null = null, title: string | null = null): string {
	const front = frontmatter(text);
	if (title && !front.name) front.name = title;
	const data = JSON.stringify({ path, source, front }).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
	const script = (src: string | null) => (src ? `<script nonce="${nonce}" src="${src}"></script>\n` : "");
	const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(front.name ?? path)} - Brij</title>
<style>${CSS}</style>
</head>
<body data-testid="read">
<article id="doc" data-testid="read-body"></article>
<script type="application/json" id="src">${data}</script>
${script(vendor.purify)}${script(vendor.marked)}${hasMermaid(front.body) ? script(vendor.mermaid) : ""}<script nonce="${nonce}">${READ_HREF}${READ_JS}</script>
</body>
</html>
`;
}

/** A brain brij couldn't show (`/katy/brain/<key>`): its key and why, as text, and a way back to /katy. */
export function brainMissing(key: string, why: string): string {
	const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
	return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>no brain - Brij</title><style>${CSS}</style></head><body data-testid="brain-missing"><div class="card"><b>No brain to show:</b> <code>${esc(key || "(none)")}</code><div class="gist">${esc(why)}. <a href="/katy">Back to Katy</a></div></div></body></html>
`;
}

/** The reader's 404: the path asked for, as text. */
export function readMissing(path: string): string {
	const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
	return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>not found - Brij</title><style>${CSS}</style></head><body data-testid="read-missing"><div class="card"><b>No such doc in the hero:</b> <code>${esc(path)}</code><div class="gist">The reader shows .md files in .nosedive/local, then the hero (kb, efforts, capes and root docs), then, for a kb doc, other roots' kbs and the hero's worktrees; a dropped doc is gone from the kb.</div></div></body></html>
`;
}
