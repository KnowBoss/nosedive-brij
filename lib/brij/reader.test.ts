import assert from "node:assert/strict";
import { test } from "node:test";
import { frontmatter, hasMermaid, readPage, READ_HREF, READ_JS, readMissing } from "./reader.ts";

// Ported from team-nosedive's bridge cape (capes/bridge/src/i01a25721…test.ts, frozen 2026-12-09) with brij's names.

const DOC = `---
kind: goal
id: 01a24214-83bf-7339-a6c1-1f5480329875
name: chat.bridge.dev-workflow
gist: "the bridge is a \\"chat\\": token-guarded"
scopes:
  - 01a1b128-2c08-790f-80f4-e2c40a98bfcc:
      canonical: true
links:
  - kb/01a241da-91cd-7d92-b47f-12f8600e5c00.md:
      rel: parent.feat
  - kb/01a2571c-f7d8-7cd0-9e3c-a30fcda5b813.md:
      rel: jumped.dive
meta:
  name: not the doc's name
---

# Bridge chat

| a | b |
|---|---|
| 1 | 2 |
`;

test("reader: frontmatter gives kind, name, gist (quotes undone), id and links in order; the body follows", () => {
	const f = frontmatter(DOC);
	assert.equal(f.kind, "goal");
	assert.equal(f.name, "chat.bridge.dev-workflow", "a nested name under meta isn't the doc's");
	assert.equal(f.gist, 'the bridge is a "chat": token-guarded');
	assert.equal(f.id, "01a24214-83bf-7339-a6c1-1f5480329875");
	assert.deepEqual(f.links, [
		{ key: "kb/01a241da-91cd-7d92-b47f-12f8600e5c00.md", rel: "parent.feat" },
		{ key: "kb/01a2571c-f7d8-7cd0-9e3c-a30fcda5b813.md", rel: "jumped.dive" },
	]);
	assert.ok(f.body.startsWith("\n# Bridge chat\n"));
	assert.ok(!f.body.includes("kind: goal"));
});

test("reader: a file without frontmatter is all body; CRLF and a BOM are tolerated; single-quoted values unquote", () => {
	assert.deepEqual(frontmatter("# Readme\n\ntext\n"), { kind: null, name: null, gist: null, id: null, links: [], body: "# Readme\n\ntext\n" });
	const f = frontmatter("\uFEFF---\r\nkind: memo\r\nname: 'it''s'\r\n---\r\nbody\r\n");
	assert.equal(f.kind, "memo");
	assert.equal(f.name, "it's");
	assert.equal(f.body, "body\n");
	assert.deepEqual(frontmatter("---\nlinks:\n  - kb/a.md: { rel: child.feat }\n---\n").links, [{ key: "kb/a.md", rel: "child.feat" }], "a flow-style link");
	assert.equal(frontmatter("--- not frontmatter\n").kind, null);
});

const readHref = new Function(`${READ_HREF}; return readHref;`)() as (href: string, doc: string, fromRoot?: boolean) => { href: string; external: boolean } | null;

test("reader: links rewrite into the reader: relative .md against the doc's folder, kb/<id>.md and bare uuids, http(s) to a new tab", () => {
	const at = "capes/bridge/kb/01a242fb-2de1-7cdc-b7c3-9c3c19c1bd9f.md";
	assert.deepEqual(readHref("01a241e3-8f0b-7bd3-a746-1cf916351258.md", at), { href: "/read/capes/bridge/kb/01a241e3-8f0b-7bd3-a746-1cf916351258.md", external: false }, "a sibling in its own kb");
	assert.deepEqual(readHref("../../../kb/01a24214-83bf-7339-a6c1-1f5480329875.md", at), { href: "/read/kb/01a24214-83bf-7339-a6c1-1f5480329875.md", external: false }, "up to the hero's kb");
	assert.deepEqual(readHref("../README.md#usage", at), { href: "/read/capes/bridge/README.md#usage", external: false }, "the anchor is kept");
	assert.deepEqual(readHref("./ORCHESTRATION.md", "README.md"), { href: "/read/ORCHESTRATION.md", external: false });
	assert.deepEqual(readHref("/kb/x.md", at), { href: "/read/kb/x.md", external: false }, "/… is from the hero root");
	assert.deepEqual(readHref("/read/kb/x.md", at), { href: "/read/kb/x.md", external: false }, "a reader link stays one");
	assert.deepEqual(readHref("01A24214-83BF-7339-A6C1-1F5480329875", at), { href: "/read/kb/01a24214-83bf-7339-a6c1-1f5480329875.md", external: false }, "a bare uuid is a kb doc");
	assert.deepEqual(readHref("kb/my%20doc.md", "README.md"), { href: "/read/kb/my%20doc.md", external: false });
	assert.deepEqual(readHref("https://example.com/a.md", at), { href: "https://example.com/a.md", external: true });
	assert.deepEqual(readHref("#spec", at), { href: "#spec", external: false });
	for (const dead of ["../../../../x.md", "../src/i01a242fb2de17cdcb7c39c3c19c1bd9f.ts", "javascript:alert(1)", "data:text/html,x", "//evil.example/x.md", "", "file:///etc/x.md"])
		assert.equal(readHref(dead, at), null, `dropped: ${dead}`);
});

test("reader: in a local doc (.nosedive/local), relative links stay in its folder; kb/… goes from the root, back through the reader's order", () => {
	const at = "feats/f/notes/today.md";
	assert.equal(readHref("other.md", at, true)!.href, "/read/feats/f/notes/other.md", "relative to its own folder");
	assert.equal(readHref("../kb/a.md", at, true)!.href, "/read/feats/f/kb/a.md");
	assert.equal(readHref("kb/01a24214-83bf-7339-a6c1-1f5480329875.md", at, true)!.href, "/read/kb/01a24214-83bf-7339-a6c1-1f5480329875.md", "kb/… from the root");
	assert.equal(readHref("kb/a.md", at)!.href, "/read/feats/f/notes/kb/a.md", "a hero doc keeps kb/… relative, as before");
	assert.equal(readHref("kb/../../../x.md", at, true), null, "still no climbing out");
	assert.ok(READ_JS.includes('readHref(as[i].getAttribute("href"), SRC.path, SRC.source === "local")'));
	const html = readPage("n", "CONTEXT.md", "# C\n", { marked: null, purify: null, mermaid: null }, "local");
	assert.ok(html.includes('{"path":"CONTEXT.md","source":"local",'), "the source rides along for the card");
	assert.ok(READ_JS.includes('s.setAttribute("data-testid", "read-source");'));
	assert.ok(readPage("n", "a.md", "# A\n", { marked: null, purify: null, mermaid: null }).includes('"source":null'), "none: the hero's own");
});

test("reader: the card's frontmatter links: kb/<id>.md from the doc's root (the hero's or a cape's), a bare <id>.md beside the doc", () => {
	const cardHref = new Function(`${READ_HREF}; return cardHref;`)() as (key: string, doc: string) => { href: string } | null;
	assert.equal(cardHref("kb/b.md", "kb/a.md")!.href, "/read/kb/b.md");
	assert.equal(cardHref("kb/b.md", "capes/bridge/kb/a.md")!.href, "/read/capes/bridge/kb/b.md");
	assert.equal(cardHref("019f6307-833a-73e7-8633-c9a69c1ed04f.md", "kb/a.md")!.href, "/read/kb/019f6307-833a-73e7-8633-c9a69c1ed04f.md");
	assert.equal(cardHref("artifacts/x.sh", "kb/a.md"), null, "not a .md: shown as text");
});

test("reader: the page carries the source as a data block (never markup), nonce'd scripts, and mermaid only for a mermaid block", () => {
	const vendor = { marked: "/vendor/marked.js?v=1", purify: "/vendor/purify.js?v=1", mermaid: "/vendor/mermaid.js?v=1" };
	const html = readPage("N0nce", "kb/a.md", "---\nname: a</script><script>alert(1)</script>\n---\n\n# A\n", vendor);
	assert.ok(!html.includes("<script>alert(1)"), "the source can't close the data block");
	assert.ok(html.includes("\\u003c/script>"));
	assert.ok(html.includes('<title>a&#60;/script&#62;&#60;script&#62;alert(1)&#60;/script&#62; - Brij</title>'));
	const tags = [...html.matchAll(/<script([^>]*)>/g)].map((m) => m[1]!);
	assert.deepEqual(tags, [' type="application/json" id="src"', ' nonce="N0nce" src="/vendor/purify.js?v=1"', ' nonce="N0nce" src="/vendor/marked.js?v=1"', ' nonce="N0nce"']);
	const inline = html.match(/<script nonce="N0nce">([\s\S]*?)<\/script>/)![1]!;
	assert.doesNotThrow(() => new Function(inline), "the client compiles");
	assert.ok(hasMermaid("x\n```mermaid\nflowchart LR\n```\n") && hasMermaid("~~~ mermaid\n") && !hasMermaid("```js\nmermaid\n```"));
	const flow = readPage("n", "kb/f.md", "# F\n\n```mermaid\nflowchart LR\n  a --> b\n```\n", vendor);
	assert.ok(flow.includes('<script nonce="n" src="/vendor/mermaid.js?v=1"></script>'), "a mermaid block loads mermaid");
	const bare = readPage("n", "kb/f.md", "# F\n", { marked: null, purify: null, mermaid: null });
	assert.equal([...bare.matchAll(/<script nonce/g)].length, 1, "packages not installed: the client alone, which shows the raw text");
	assert.ok(READ_JS.includes("The reader's packages aren't installed here"));
	assert.ok(READ_JS.includes('securityLevel: "strict"'), "mermaid runs strict");
	assert.ok(READ_JS.includes("DOMPurify.sanitize(html"), "marked's HTML is sanitized before it's used");
	assert.ok(readMissing("kb/<x>.md").includes("kb/&#60;x&#62;.md"));
});

/** A small fake DOM: enough for markMermaid (querySelectorAll, parentNode, replaceChild). */
test("reader: a mermaid block (pre > code.language-mermaid) is marked for rendering: a div.mermaid holding its source", () => {
	type N = { tag: string; className: string; textContent: string; parentNode: N | null; children: N[]; attrs: Record<string, string>; setAttribute: (k: string, v: string) => void; replaceChild: (n: N, o: N) => void };
	const mk = (tag: string, cls = "", text = ""): N => {
		const n: N = { tag, className: cls, textContent: text, parentNode: null, children: [], attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, replaceChild(nw, old) { const i = this.children.indexOf(old); this.children[i] = nw; nw.parentNode = this; } };
		return n;
	};
	const add = (p: N, c: N) => { p.children.push(c); c.parentNode = p; return c; };
	const root = mk("article");
	const pre = add(root, mk("pre"));
	add(pre, mk("code", "language-mermaid", "flowchart LR\n  a --> b"));
	const other = add(root, mk("pre"));
	add(other, mk("code", "language-js", "x"));
	(root as unknown as { querySelectorAll: (s: string) => N[] }).querySelectorAll = (sel: string) => {
		assert.equal(sel, "pre > code.language-mermaid");
		return root.children.filter((p) => p.tag === "pre").flatMap((p) => p.children).filter((c) => c.className === "language-mermaid");
	};
	const document = { createElement: (tag: string) => mk(tag), getElementById: () => null };
	const start = READ_JS.indexOf("function markMermaid");
	const end = READ_JS.indexOf("function render()");
	const markMermaid = new Function("document", `${READ_JS.slice(start, end)}; return markMermaid;`)(document) as (r: N) => N[];
	const out = markMermaid(root);
	assert.equal(out.length, 1);
	assert.equal(root.children[0], out[0]);
	assert.equal(out[0]!.tag, "div");
	assert.equal(out[0]!.className, "mermaid");
	assert.equal(out[0]!.textContent, "flowchart LR\n  a --> b");
	assert.equal(out[0]!.attrs["data-testid"], "read-mermaid");
	assert.equal(root.children[1], other, "other code blocks stay");
});
