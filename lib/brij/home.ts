import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { git, readText } from "./hero.ts";
import { prLabel, repoName, type PoolAgent } from "./agents.ts";
import { parseWorktrees, readFile } from "./read.ts";
import { READ_HREF } from "./reader.ts";
import type { Ready } from "./ready.ts";

// The header's two targets (goal brij-bridge-icon, nosedive-dev 01a260c3; Dan Stace, 2026-12-08: "can we turn the bridge
// word in the header into an icon reminiscent of a spaceship's bridge ... and have it render a new view in the iframe
// /bridge"; 2026-12-10: "consider if we should have <hero name katy is shipping from> in the header, after Brij, and
// clicking it goes to /hero where you can see some stuff about the hero"). Two views, both in the left frame:
// - `/brij` (was `/home`), the pilot's: what waits on them now (presence, the effort and its PR, Decides, the agents, open PRs), from
//   katy's own commands, reloaded in place;
// - `/hero`, the team's: the hero root, its efforts, repos and capes, pilots, KATY.md's rules and the latest quality
//   report, read from the hero's files (no katy needed).

// ---- the hero's files

/** A front matter block's lines, or "" with none. */
const frontOf = (text: string | null) => (text ?? "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").match(/^---\n([\s\S]*?)\n---(?:\n|$)/)?.[1] ?? "";
const unq = (v: string) => {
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
/** A top-level key's scalar (`name: x`). */
const top = (fm: string, key: string): string | null => {
	const v = fm.match(new RegExp(`^${key}:[ \\t]*(.*)$`, "m"))?.[1];
	return v !== undefined && v.trim() ? unq(v) : null;
};
/** A `meta:` key's scalar (`  key: x`, two spaces in). */
const meta = (fm: string, key: string): string | null => {
	const block = fm.match(/^meta:[ \t]*\n((?:[ \t]+.*(?:\n|$))*)/m)?.[1] ?? "";
	const v = block.match(new RegExp(`^ {2}${key}:[ \\t]*(.*)$`, "m"))?.[1];
	return v !== undefined && v.trim() ? unq(v) : null;
};
/** A `meta:` key's list: block (`  key:` then `    - a`) or flow (`  key: [a, b]`). */
const metaList = (fm: string, key: string): string[] => {
	const block = fm.match(/^meta:[ \t]*\n((?:[ \t]+.*(?:\n|$))*)/m)?.[1] ?? "";
	const flow = block.match(new RegExp(`^ {2}${key}:[ \\t]*\\[([^\\]]*)\\][ \\t]*$`, "m"))?.[1];
	if (flow !== undefined) return flow.split(",").map(unq).filter(Boolean);
	const items = block.match(new RegExp(`^ {2}${key}:[ \\t]*\\n((?: {4}-.*(?:\\n|$))*)`, "m"))?.[1] ?? "";
	return [...items.matchAll(/^ {4}-[ \t]+(.+)$/gm)].map((m) => unq(m[1]!)).filter(Boolean);
};
/** A doc's first `# ` heading, outside its front matter. */
const heading = (text: string) => text.replace(/^---\r?\n[\s\S]*?\r?\n---/, "").match(/^#[ \t]+(.+?)[ \t]*$/m)?.[1] ?? null;

/** The `roots:` entries of `.nosedive/config.yaml`, block or flow style. */
export function configRoots(config: string): string[] {
	const text = config.replace(/\r\n/g, "\n");
	const flow = text.match(/^roots:[ \t]*\[([^\]]*)\][ \t]*$/m);
	if (flow) return flow[1]!.split(",").map(unq).filter(Boolean);
	const block = text.match(/^roots:[ \t]*\n((?:[ \t]+-[^\n]*\n?)*)/m)?.[1] ?? "";
	return [...block.matchAll(/^[ \t]+-[ \t]*(\S+)[ \t]*$/gm)].map((m) => unq(m[1]!));
}

/** A front matter's `links:` as kb docs write them: each key with its fields (`rel`, `ref`, `commit`, …). */
export function linkFields(fm: string): { key: string; fields: Record<string, string> }[] {
	const block = fm.match(/^links:[ \t]*\n((?:[ \t]+.*(?:\n|$)|-.*(?:\n|$))*)/m)?.[1] ?? "";
	const out: { key: string; fields: Record<string, string> }[] = [];
	for (const line of block.split("\n")) {
		const k = line.match(/^\s*-\s+(.+?):\s*(\{.*\})?\s*$/);
		if (k) {
			const fields: Record<string, string> = {};
			for (const m of (k[2] ?? "").matchAll(/(\w[\w-]*):\s*([^,}]+)/g)) fields[m[1]!] = unq(m[2]!);
			out.push({ key: unq(k[1]!), fields });
			continue;
		}
		const f = line.match(/^\s+(\w[\w-]*):\s*(.+)$/);
		if (f && out.length) out[out.length - 1]!.fields[f[1]!] = unq(f[2]!);
	}
	return out;
}

/** A hero pull request's URL from the hero's origin (GitHub or Azure DevOps) and its number; null when it can't say. */
export function prUrl(origin: string | null, n: number | null): string | null {
	if (!origin || !n) return null;
	const gh = /^(?:git@github\.com:|(?:https?|ssh):\/\/(?:[^@/]+@)?github\.com\/)([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(origin);
	if (gh) return `https://github.com/${gh[1]}/${gh[2]}/pull/${n}`;
	const ado = /^https:\/\/(?:[^@/]+@)?dev\.azure\.com\/([^/]+)\/([^/]+)\/_git\/([^/]+?)\/?$/.exec(origin) ?? /^(?:ssh:\/\/)?[^@]+@(?:ssh\.)?dev\.azure\.com:v3\/([^/]+)\/([^/]+)\/([^/]+?)\/?$/.exec(origin) ?? /^(?:ssh:\/\/)?[^@]+@vs-ssh\.visualstudio\.com(?::22)?\/?v3\/([^/]+)\/([^/]+)\/([^/]+?)\/?$/.exec(origin);
	if (ado) return `https://dev.azure.com/${ado[1]}/${ado[2]}/_git/${ado[3]}/pullrequest/${n}`;
	return null;
}

export type HeroRoot = { path: string; id: string | null; name: string | null; title: string | null; gist: string | null };
export type HeroEffort = { name: string; path: string | null; gist: string | null; pilots: string[]; branch: string | null; heroPr: number | null; pr: string | null; stage: string | null; current: boolean };
export type HeroRepo = { id: string | null; name: string; gist: string | null; path: string; origin: string | null };
export type HeroCape = HeroRepo & { ref: string | null; commit: string | null };
export type HeroPilot = { name: string; gist: string | null; path: string };
export type HeroQuality = { path: string; name: string | null; gist: string | null; assessed: string };
export type HeroFacts = {
	root: HeroRoot | null;
	efforts: HeroEffort[];
	repos: HeroRepo[];
	capes: HeroCape[];
	pilots: HeroPilot[];
	/** The hero's KATY.md, as text, or null with none. */
	rules: string | null;
	quality: HeroQuality | null;
};

/** What katy's `efforts` says on top of the files: the current effort, and efforts on branches the checkout lacks. */
export type KatyEfforts = { current: string | null; efforts: { name: string; stage: string | null; branch: string | null; heroPr: number | null }[] } | null;

const isEffort = (fm: string) => /^kind:\s*(?:(?:katy|bridge):)?effort\s*$/m.test(fm);
const mdFiles = (dir: string) => {
	try {
		return readdirSync(dir).filter((f) => f.endsWith(".md")).sort();
	} catch {
		return [];
	}
};

/** The hero root: the `roots:` entry of kind hero, else the first, else `kb/<id>.md`. */
export function heroRoot(main: string): HeroRoot | null {
	const config = readText(join(main, ".nosedive", "config.yaml")) ?? "";
	const roots = configRoots(config);
	const id = config.match(/^id:[ \t]*(\S+)/m)?.[1] ?? null;
	const tries = [...roots, ...(id ? [`kb/${id}.md`] : [])];
	const docs = tries.map((path) => ({ path, text: readFile(main, path) ? readText(join(main, path)) : null })).filter((d) => d.text);
	const doc = docs.find((d) => /^kind:\s*hero\s*$/m.test(frontOf(d.text))) ?? docs[0];
	if (!doc) return null;
	const fm = frontOf(doc.text);
	return { path: doc.path, id: top(fm, "id"), name: top(fm, "name"), title: heading(doc.text!), gist: top(fm, "gist") };
}

/** The hero's name for brij's header: its root's `name` (else its title, else the checkout's folder). */
export function heroName(main: string): string {
	const r = heroRoot(main);
	return r?.name ?? r?.title ?? basename(main);
}

/** The newest `katy:assessment` doc in the hero's kb, by `meta.assessed`; null with none (the hero hasn't opted in). */
function newestQuality(main: string): HeroQuality | null {
	const r = spawnSync("git", ["-C", main, "grep", "-l", "-E", "^kind:[[:space:]]*(katy:)?assessment[[:space:]]*$", "HEAD", "--", "kb"], { encoding: "utf8", windowsHide: true });
	const hits = new Set((r.status === 0 ? r.stdout : "").split("\n").filter(Boolean).map((h) => h.replace(/^HEAD:/, "")));
	// Written but not committed yet counts too: the working tree is what brij serves.
	const g = spawnSync("git", ["-C", main, "grep", "-l", "--untracked", "-E", "^kind:[[:space:]]*(katy:)?assessment[[:space:]]*$", "--", "kb"], { encoding: "utf8", windowsHide: true });
	for (const h of (g.status === 0 ? g.stdout : "").split("\n").filter(Boolean)) hits.add(h);
	let best: HeroQuality | null = null;
	for (const path of hits) {
		const text = readFile(main, path) ? readText(join(main, path)) : null;
		const fm = frontOf(text);
		const assessed = meta(fm, "assessed");
		if (!assessed || !/^\d{4}-\d{2}-\d{2}$/.test(assessed) || (best && best.assessed >= assessed)) continue;
		best = { path, name: top(fm, "name"), gist: top(fm, "gist"), assessed };
	}
	return best;
}

/**
 * The hero as `/hero` shows it, from its files: the root, the effort roots `roots:` lists (with katy's word on the current
 * one and efforts only on other branches), the repos in `.nosedive/repos` split into implementation repos and the capes the
 * root wears (`.cape` links, their ref and commit), the `pilot` docs, KATY.md and the newest quality report.
 */
export function heroFacts(main: string, katy: KatyEfforts = null): HeroFacts {
	const config = readText(join(main, ".nosedive", "config.yaml")) ?? "";
	const root = heroRoot(main);
	const origin = git(main, "remote", "get-url", "origin");
	const heroOrigin = origin.ok && origin.out ? origin.out : null;
	const efforts: HeroEffort[] = [];
	for (const path of configRoots(config)) {
		const text = readFile(main, path) ? readText(join(main, path)) : null;
		const fm = frontOf(text);
		if (!isEffort(fm)) continue;
		const name = top(fm, "name");
		if (!name) continue;
		const pilots = metaList(fm, "pilots");
		const one = meta(fm, "pilot");
		if (!pilots.length && one) pilots.push(one);
		const n = Number(meta(fm, "hero-pr"));
		const heroPr = Number.isInteger(n) && n > 0 ? n : null;
		efforts.push({ name, path, gist: top(fm, "gist"), pilots, branch: meta(fm, "branch"), heroPr, pr: prUrl(heroOrigin, heroPr), stage: meta(fm, "stage"), current: false });
	}
	for (const k of katy?.efforts ?? []) {
		const e = efforts.find((x) => x.name === k.name);
		if (e) {
			e.branch ??= k.branch;
			e.heroPr ??= k.heroPr;
			e.pr ??= prUrl(heroOrigin, e.heroPr);
			e.stage ??= k.stage;
		} else efforts.push({ name: k.name, path: null, gist: null, pilots: [], branch: k.branch, heroPr: k.heroPr, pr: prUrl(heroOrigin, k.heroPr), stage: k.stage, current: false });
	}
	for (const e of efforts) e.current = e.name === katy?.current;
	efforts.sort((a, b) => Number(b.current) - Number(a.current) || a.name.localeCompare(b.name));

	const repos: HeroRepo[] = [];
	for (const f of mdFiles(join(main, ".nosedive", "repos"))) {
		const path = `.nosedive/repos/${f}`;
		const fm = frontOf(readFile(main, path) ? readText(join(main, path)) : null);
		if (!fm) continue;
		const remotes = fm.match(/^ {4}origin:[ \t]*(\S+)/m)?.[1] ?? meta(fm, "url");
		repos.push({ id: top(fm, "id"), name: top(fm, "name") ?? f.replace(/\.md$/, ""), gist: top(fm, "gist"), path, origin: remotes ? unq(remotes) : null });
	}
	const capes: HeroCape[] = [];
	const worn = new Set<string>();
	if (root) {
		const rootText = readText(join(main, root.path));
		for (const l of linkFields(frontOf(rootText))) {
			if (!/(^|\.)cape$/.test(l.fields.rel ?? "")) continue;
			const repo = repos.find((r) => r.path === l.key);
			if (repo) worn.add(repo.path);
			const local = repo ? null : readFile(main, l.key) ? frontOf(readText(join(main, l.key))) : "";
			capes.push({ ...(repo ?? { id: local ? top(local, "id") : null, name: (local && top(local, "name")) || l.key, gist: local ? top(local, "gist") : null, path: l.key, origin: null }), ref: l.fields.ref ?? null, commit: l.fields.commit ?? null });
		}
	}
	capes.sort((a, b) => a.name.localeCompare(b.name));

	// The pilot docs, found by git grep (the kb may hold thousands of docs), then read through the reader's guard.
	const pilots: HeroPilot[] = [];
	const found = spawnSync("git", ["-C", main, "grep", "-l", "--untracked", "-E", "^kind:[[:space:]]*pilot[[:space:]]*$", "--", "kb/*.md"], { encoding: "utf8", windowsHide: true });
	for (const path of (found.status === 0 ? found.stdout : "").split("\n").filter((p) => /^kb\/[^/]+\.md$/.test(p))) {
		const fm = frontOf(readFile(main, path) ? readText(join(main, path)) : null);
		if (!/^kind:\s*pilot\s*$/m.test(fm)) continue;
		pilots.push({ name: top(fm, "name") ?? basename(path, ".md"), gist: top(fm, "gist"), path });
	}
	pilots.sort((a, b) => a.name.localeCompare(b.name));
	return { root, efforts, repos: repos.filter((r) => !worn.has(r.path)).sort((a, b) => a.name.localeCompare(b.name)), capes, pilots, rules: readFile(main, "KATY.md") ? readText(join(main, "KATY.md")) : null, quality: newestQuality(main) };
}

/** The main checkout's branch and its worktrees, as brij reads them itself (git): what `/brij` shows with no katy. */
export function checkoutFacts(main: string): { branch: string | null; worktrees: { path: string; branch: string | null }[] } {
	const b = git(main, "symbolic-ref", "-q", "--short", "HEAD");
	const r = spawnSync("git", ["-C", main, "worktree", "list", "--porcelain"], { encoding: "utf8", windowsHide: true });
	const worktrees = r.status === 0 ? parseWorktrees(r.stdout).filter((w) => !w.prunable).map(({ path, branch }) => ({ path, branch })) : [];
	return { branch: b.ok && b.out ? b.out : null, worktrees };
}

// ---- the pages

const esc = (v: string) => v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const readHref = (path: string) => `/read/${path.split("/").map(encodeURIComponent).join("/")}`;
const ext = (href: string, label: string, title = href) => `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer" title="${esc(title)}">${label}</a>`;
/** A link that opens in brij's left frame (the views' script routes it through the page, so the URL bar follows). */
const left = (href: string, label: string, extra = "") => `<a href="${esc(href)}" data-left="1"${extra}>${label}</a>`;
/** How long ago `iso` was, from `now`: "just now", "12 min ago", "3 h ago", "2 d ago". */
function ago(iso: string | null | undefined, now: number): string {
	const t = iso ? Date.parse(iso) : NaN;
	if (!Number.isFinite(t)) return "";
	const m = Math.max(0, Math.round((now - t) / 60_000));
	return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
}
const gistOf = (text: string, n = 120) => {
	const g = text.replace(/\s+/g, " ").trim();
	return g.length > n ? `${g.slice(0, n - 1)}\u2026` : g;
};

/** The views' shared look: /katy's palette (AA in both themes), cards per section, 44 px links on touch. */
const VIEW_CSS = String.raw`
:root{--bg:#f7f7f5;--panel:#fff;--ink:#1d1f23;--mute:#666b75;--line:#e3e3df;--accent:#2563eb;--ok:#17703d;--warn:#8a5a00;--bad:#c53030;--chip:#eef0f3;--on:#fff;color-scheme:light}
@media (prefers-color-scheme:dark){:root{--bg:#111316;--panel:#191c21;--ink:#e4e6ea;--mute:#9aa1ad;--line:#2a2e35;--accent:#7aa7ff;--ok:#3fbf73;--warn:#e0a640;--bad:#f06a6a;--chip:#252a31;--on:#111316;color-scheme:dark}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.45 system-ui,-apple-system,Segoe UI,sans-serif}
#top{display:flex;gap:10px;align-items:baseline;flex-wrap:wrap;padding:10px 16px;border-bottom:1px solid var(--line);background:var(--panel)}#top h1{font-size:15px;margin:0}#top .other{margin-left:auto;font-size:13px}
main{padding:10px 16px 32px;display:grid;gap:12px;max-width:980px}
section{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:10px 14px}
section .sub+.sub{margin-top:10px}section h3{font-size:13px;margin:0 0 4px;display:flex;gap:6px;align-items:baseline}.n{display:inline-block;min-width:1.6em;text-align:center;font-size:12px;font-weight:700;border-radius:999px;padding:0 6px;background:var(--chip);color:var(--ink)}
section>h2{font-size:13px;margin:0 0 6px;text-transform:uppercase;letter-spacing:.04em;color:var(--mute)}
.mute{color:var(--mute)}a{color:var(--accent)}a:focus-visible{outline:2px solid var(--accent);outline-offset:2px;border-radius:3px}
ul.rows{list-style:none;margin:0;padding:0;display:grid;gap:6px}ul.rows li{overflow-wrap:anywhere}
.row{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap}.row .grow{flex:1 1 14em;min-width:0}
.chip{display:inline-block;font-size:11.5px;font-weight:600;border-radius:999px;padding:0 8px;border:1px solid var(--line);color:var(--mute);white-space:nowrap}
.chip.ok{background:var(--ok);border-color:var(--ok);color:var(--on)}.chip.warn{background:var(--warn);border-color:var(--warn);color:var(--on)}.chip.bad{background:var(--bad);border-color:var(--bad);color:var(--on)}.chip.accent{background:var(--accent);border-color:var(--accent);color:var(--on)}
.big{font-size:22px;font-weight:700;line-height:1}button.land{font:inherit;font-size:13px;font-weight:600;padding:2px 14px;border-radius:7px;border:1px solid var(--ok);background:var(--ok);color:var(--on);cursor:pointer}button.land:disabled{opacity:.6;cursor:default}button.land:focus-visible{outline:2px solid var(--accent);outline-offset:2px}@media (pointer:coarse){button.land{min-height:44px;min-width:64px}}
code{font:12.5px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;overflow-wrap:anywhere}
dl.facts{display:grid;grid-template-columns:max-content 1fr;gap:2px 12px;margin:0}dl.facts dt{color:var(--mute)}dl.facts dd{margin:0;overflow-wrap:anywhere}
#rules{overflow-wrap:break-word}#rules h1{font-size:1.2em}#rules h2{font-size:1.08em;margin:1em 0 .4em;border-bottom:1px solid var(--line)}#rules h3{font-size:1em}#rules code{background:var(--chip);padding:1px 4px;border-radius:4px}#rules pre{white-space:pre-wrap}
@media (pointer:coarse){main a,#top a{display:inline-block;min-height:32px;line-height:32px;min-width:32px}}
@media (max-width:600px){main{padding:8px 8px 24px}section{padding:8px 10px}}
`;

/**
 * The views' script: links marked `data-left` open through brij's page (its URL bar and Back follow; on a phone, in its
 * sheet), a Decide's link opens its thread in the chat, and, in brij's frame, the bar follows this page. `/brij` also
 * reloads its content in place every 10 s while visible (a fetch, not a meta refresh: ux-polish M17).
 */
export const VIEW_JS = String.raw`
(function () {
	var host = null;
	try { if (window.parent !== window && window.parent.location.origin === location.origin && typeof window.parent.brijOpenRead === "function") host = window.parent; } catch (e) {}
	if (host && typeof host.brijLeftAt === "function") host.brijLeftAt(location.pathname + location.hash);
	document.addEventListener("click", function (ev) {
		var a = ev.target && ev.target.closest ? ev.target.closest("a") : null;
		if (!a || !host || ev.button !== 0 || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
		var thread = a.getAttribute("data-thread");
		if (thread && typeof host.brijOpenThread === "function") { ev.preventDefault(); host.brijOpenThread(thread); return; }
		if (a.getAttribute("data-left")) { ev.preventDefault(); host.brijOpenRead(a.getAttribute("href")); }
	});
	// Land (goal brij-land-on-review): the pilot's word, for the reviewed commit only, through brij's page (it holds the
	// approver key); standalone, the buttons hide and say where they work.
	function lands() {
		document.querySelectorAll("button[data-land]").forEach(function (b) {
			if (!host || typeof host.brijLand !== "function") { b.hidden = true; var n = document.querySelector(".standalone"); if (n) n.hidden = false; return; }
			b.onclick = function () {
				var what = b.getAttribute("data-what"), sha = b.getAttribute("data-sha");
				if (!confirm("Land " + what + " at " + sha.slice(0, 7) + "? Katy has its subagent land this commit only; a changed diff isn't landed.")) return;
				b.disabled = true;
				host.brijLand(b.getAttribute("data-land"), sha).then(function (r) { if (!r || !r.ok) b.disabled = false; else b.textContent = "Landing\u2026"; });
			};
		});
	}
	lands();
	var box = document.getElementById("content");
	if (!box || !box.hasAttribute("data-live")) return;
	var busy = false;
	setInterval(function () {
		if (busy || document.hidden) return;
		busy = true;
		fetch(location.pathname, { cache: "no-store", credentials: "same-origin" }).then(function (r) { return r.ok ? r.text() : null; }).then(function (html) {
			busy = false;
			if (!html) return;
			var next = new DOMParser().parseFromString(html, "text/html").getElementById("content");
			// Never under the pilot's keyboard focus: the next reload brings it.
			if (next && next.innerHTML !== box.innerHTML && !box.contains(document.activeElement)) { box.innerHTML = next.innerHTML; lands(); }
		}, function () { busy = false; });
	}, 10000);
})();
`;

function shell(title: string, h1: string, other: string, body: string, nonce: string, extra = ""): string {
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} - Brij</title>
<style>${VIEW_CSS}</style>
</head>
<body>
<div id="top"><h1>${h1}</h1><span class="other">${other}</span></div>
${body}
${extra}<script nonce="${esc(nonce)}">${VIEW_JS}</script>
</body>
</html>
`;
}

/** A PR as katy's `pr --list` gives it (the hero's, then each open dive's work branch). */
export type PrRow = { kind: string; url: string | null; id: string | null; title: string | null; draft: boolean; status: string; repo: string | null; effort: string | null; branch: string | null; hint: string | null };

/** katy's `pr --list` answer as rows, the hero PR first; open ones only, plus the hero's whatever its state (it says why). */
export function prRows(raw: Record<string, unknown> | null): PrRow[] {
	const list = Array.isArray(raw?.prs) ? (raw!.prs as Record<string, unknown>[]) : [];
	const s = (v: unknown) => (typeof v === "string" && v ? v : null);
	const rows = list.map((p): PrRow => ({ kind: s(p.kind) ?? "feat", url: s(p.url) && /^https?:\/\//.test(String(p.url)) ? String(p.url) : null, id: p.id === undefined || p.id === null ? null : String(p.id), title: s(p.title), draft: p.draft === true, status: s(p.status) ?? "unknown", repo: s(p.repo), effort: s(p.effort), branch: s(p.branch), hint: s(p.hint) }));
	return [...rows.filter((r) => r.kind === "hero"), ...rows.filter((r) => r.kind !== "hero" && r.status === "open")];
}

/** What `/brij` shows: katy's word where katy serves brij, else brij's own (the checkout's branch, the worktrees). */
export type HomeView = {
	/** Whether katy serves brij (its rpc is ready); `why` says why not. */
	katy: { serving: boolean; why: string | null; state: string | null; session: string | null; harness: string | null; since: string | null };
	presence: { presence: string; since: string | null; by: string | null } | null;
	effort: { mode: string; name: string | null; branch: string | null; pr: PrRow | null; heroPr: number | null; prUrl: string | null } | null;
	decisions: { thread: string; title: string | null; text: string; at: string; effort: string | null }[];
	agents: PoolAgent[] | null;
	agentsWhy: string | null;
	prs: PrRow[] | null;
	prsWhy: string | null;
	checkout: { branch: string | null; worktrees: { path: string; branch: string | null }[] };
	/** The difits running for the hero's worktrees (difit.ts), with the worktree's branch and agent; `why`: none can be found. */
	diffs: { url: string; port: number; worktree: string; branch: string | null; compares: string; agent: string | null; feat: { name: string | null; href: string | null } | null }[];
	diffsWhy: string | null;
	/** brij's own PRs an agent is on, waiting on the pilot's preview; and the branch this brij runs from, if a checkout's. */
	previews: { agent: string; pr: string; branch: string | null }[];
	previewing: { branch: string; sha: string } | null;
	/** Worktrees marked ready for review (ready.ts), each with its running difit and agent, when brij finds them. */
	ready?: (Ready & { difit: string | null; agent: string | null; asked?: boolean })[];
};

const PRESENCE: Record<string, [string, string, string]> = {
	here: ["Here", "ok", "katy serves your Decides as they come"],
	away: ["Away", "warn", "katy ships within your rules and queues its Decides"],
	stop: ["Stop", "bad", "katy starts nothing new and publishes nothing until you leave Stop"],
};
const KATY_STATE: Record<string, [string, string]> = { listening: ["listening", "ok"], busy: ["busy", "warn"], stale: ["stale", "bad"], disconnected: ["no session", ""] };

function prLine(p: PrRow): string {
	const label = p.url ? prLabel(p.url) : p.id ? `#${p.id}` : "no PR";
	const what = p.kind === "hero" ? `hero${p.effort ? ` (${esc(p.effort)})` : ""}` : esc(p.repo ?? "repo");
	const link = p.url ? ext(p.url, esc(label)) : `<span>${esc(label)}</span>`;
	const chips = `${p.status === "open" ? (p.draft ? `<span class="chip">draft</span>` : `<span class="chip accent">open</span>`) : `<span class="chip">${esc(p.status === "none" ? "none yet" : p.status)}</span>`}`;
	return `<li class="row" data-testid="home-pr" data-kind="${esc(p.kind)}"><span>${what}</span>${link}${chips}<span class="grow mute">${esc(p.title ?? p.hint ?? p.branch ?? "")}</span></li>`;
}

/** `/brij`: the pilot's view of what waits on them, each line linking to where it is acted on. */
export function homePage(v: HomeView, now = Date.now(), nonce = ""): string {
	const parts: string[] = [];
	parts.push(waiting(v));
	// Presence, and katy.
	const p = v.presence ? PRESENCE[v.presence.presence] : null;
	const ks = v.katy.state ? KATY_STATE[v.katy.state] : null;
	const katyLine = !v.katy.serving
		? `<span class="chip bad">katy is not here</span><span class="mute">${esc(v.katy.why ?? "brij can't reach katy")}</span>`
		: `<span>katy</span><span class="chip ${ks?.[1] ?? ""}">${esc(ks?.[0] ?? v.katy.state ?? "starting")}</span>${v.katy.session ? `<span class="mute">${esc(v.katy.harness ?? "")} session <code>${esc(v.katy.session.slice(0, 8))}</code>${v.katy.since ? `, connected ${esc(ago(v.katy.since, now))}` : ""}</span>` : `<span class="mute">messages wait for the next katy</span>`}`;
	parts.push(`<section data-testid="home-presence"><h2>Presence</h2><ul class="rows">${p ? `<li class="row"><span>You're</span><span class="chip ${p[1]}">${p[0]}</span>${v.presence!.since ? `<span class="mute">since ${esc(ago(v.presence!.since, now))}</span>` : ""}<span class="grow mute">${esc(p[2])}; switch it in the header</span></li>` : ""}<li class="row">${katyLine}</li></ul></section>`);
	if (v.katy.serving) {
		// The effort and its PR.
		const e = v.effort;
		let eff: string;
		if (!e) eff = `<p class="mute">katy hasn't said which effort yet.</p>`;
		else if (e.mode === "main") eff = `<p class="row"><span class="chip">main</span><span class="mute">No effort is focused: no PR in context.</span> ${left("/hero#efforts", "Efforts")}</p>`;
		else if (!e.name) eff = `<p class="row"><span class="chip">no effort</span><span class="mute">The checkout is on ${e.branch ? `<code>${esc(e.branch)}</code>` : "a detached HEAD"}, which records to no effort: no PR in context.</span> ${left("/hero#efforts", "Efforts")}</p>`;
		else {
			const pr = e.pr?.url ?? e.prUrl;
			const label = pr ? prLabel(pr) : e.heroPr ? `#${e.heroPr}` : null;
			eff = `<p class="row"><span>Effort</span>${left(`/hero#effort-${encodeURIComponent(e.name)}`, `<b>${esc(e.name)}</b>`, ` title="This effort on /hero"`)}${e.branch ? `<code>${esc(e.branch)}</code>` : ""}${pr ? ext(pr, `PR ${esc(label!)}`) : label ? `<span>PR ${esc(label)}</span>` : `<span class="mute">no PR yet</span>`}${e.pr?.draft ? `<span class="chip">draft</span>` : ""}</p>`;
		}
		parts.push(`<section data-testid="home-effort"><h2>Focus</h2>${eff}</section>`);
		// The agents.
		let ag: string;
		if (!v.agents) ag = `<p class="mute">${esc(v.agentsWhy ?? "brij couldn't read katy's agents")}</p>`;
		else {
			const busy = v.agents.filter((a) => a.busy);
			const rows = busy.map((a) => `<li class="row" data-testid="home-agent"><b>${esc(a.name)}</b><span class="grow">${a.feat ? (a.feat.href ? left(a.feat.href, esc(a.feat.name ?? a.feat.id.slice(-6))) : esc(a.feat.name ?? a.feat.id.slice(-6))) : a.repo ? `<code>${esc(repoName(a.repo))}</code>` : a.branch ? `<code>${esc(a.branch)}</code>` : `<span class="mute">no feat named</span>`}</span>${a.pr ? ext(a.pr, esc(prLabel(a.pr))) : ""}${a.activeAt ? `<span class="mute">active ${esc(ago(a.activeAt, now))}</span>` : ""}</li>`);
			ag = `<p class="row"><span class="big" data-testid="home-busy">${busy.length}</span><span>busy, ${v.agents.length - busy.length} idle</span>${left("/katy", "All agents")}</p>${rows.length ? `<ul class="rows">${rows.join("")}</ul>` : ""}`;
		}
		parts.push(`<section data-testid="home-agents"><h2>Agents</h2>${ag}</section>`);
		// Open PRs.
		const prs = v.prs ? (v.prs.length ? `<ul class="rows">${v.prs.map(prLine).join("")}</ul>` : `<p class="mute">No open PRs.</p>`) : `<p class="mute">${esc(v.prsWhy ?? "katy is reading the open PRs")}</p>`;
		parts.push(`<section data-testid="home-prs"><h2>Open PRs</h2>${prs}</section>`);
	} else {
		// No katy: only what brij reads itself.
		const c = v.checkout;
		parts.push(`<section data-testid="home-checkout"><h2>The checkout</h2><dl class="facts"><dt>branch</dt><dd>${c.branch ? `<code>${esc(c.branch)}</code>` : `<span class="mute">detached</span>`}</dd><dt>worktrees</dt><dd>${c.worktrees.length ? `<ul class="rows">${c.worktrees.map((w) => `<li><code>${esc(w.path)}</code>${w.branch ? ` <span class="mute">on</span> <code>${esc(w.branch)}</code>` : ""}</li>`).join("")}</ul>` : `<span class="mute">none</span>`}</dd></dl></section>`);
	}
	const body = `<main id="content" data-live="1" data-testid="home" aria-live="off">${parts.join("\n")}</main>`;
	return shell("Home", "Where things stand", left("/hero", "The hero"), body, nonce);
}

/**
 * "Waiting on you", first on `/brij` (Dan Stace, 2026-12-10: "can we add something to /home that shows outstanding diffs.
 * maybe in waiting on you?"): the open Decides across all efforts (each opens its thread), the diffs whose difit runs (each
 * opens in the left frame), and brij's own PRs waiting on the pilot's preview. A count up top, each row linked.
 */
function waiting(v: HomeView): string {
	const rows: string[] = [];
	const d = v.decisions;
	const byEffort = new Map<string, number>();
	for (const x of d) byEffort.set(x.effort ?? "no effort", (byEffort.get(x.effort ?? "no effort") ?? 0) + 1);
	const split = byEffort.size > 1 ? ` <span class="mute">(${[...byEffort].map(([k, n]) => `${esc(k)} ${n}`).join(", ")})</span>` : "";
	const sub = (id: string, title: string, n: number | null, body: string, extra = "") => `<div class="sub" data-testid="${id}"><h3>${title}${n === null ? "" : ` <span class="n" data-testid="${id}-count">${n}</span>`}${extra}</h3>${body}</div>`;
	if (v.katy.serving) {
		rows.push(sub("home-decides", "Decides", d.length, d.length
			? `<ul class="rows">${d.map((x) => `<li class="row" data-testid="home-decide"><span class="chip bad">Decide</span><span class="grow">${esc(gistOf(x.title ?? x.text))}${x.effort ? ` <span class="mute">${esc(x.effort)}</span>` : ""}</span><a href="/" data-thread="${esc(x.thread)}" aria-label="Open in the chat: ${esc(gistOf(x.title ?? x.text, 60))}">Open</a></li>`).join("")}</ul>`
			: `<p class="mute">No open Decides.</p>`, split));
	}
	const ready = v.ready ?? [];
	if (ready.length) rows.push(sub("home-ready", "Ready for review", ready.length, `<ul class="rows">${ready.map((r) => {
		const what = r.dive?.name ?? r.dive?.id.slice(-6) ?? r.branch ?? r.worktree.split("/").pop() ?? r.worktree;
		const act = r.asked && !r.changed
			? `<span class="chip accent" title="You asked Katy to land this commit: its thread says how it goes">Land asked</span>`
			: r.changed
			? `<span class="chip warn" title="HEAD moved from ${esc(r.sha.slice(0, 7))} to ${esc(r.head?.slice(0, 7) ?? "?")} since it was marked ready">changed since review</span>`
			: `<button type="button" class="land" data-land="${esc(r.worktree)}" data-sha="${esc(r.sha)}" data-what="${esc(what)}" aria-label="Land ${esc(what)} at ${esc(r.sha.slice(0, 7))}">Land</button>`;
		return `<li class="row" data-testid="home-ready-row" data-changed="${r.changed}"><span class="chip ok">Ready</span><span class="grow"><b>${esc(what)}</b>${r.agent ? ` <span class="mute">${esc(r.agent)}</span>` : ""} <code class="mute" title="${esc(r.worktree)}">${esc(r.branch ?? "")} ${esc(r.sha.slice(0, 7))}</code></span>${r.difit ? left(r.difit, "Review", ` aria-label="Review the diff of ${esc(what)} in difit"`) : `<span class="mute">no difit running</span>`}${act}</li>`;
	}).join("")}</ul><p class="mute standalone" hidden>Open this in brij's left frame to land.</p>`));
	rows.push(sub("home-diffs", "Diffs to review", v.diffsWhy ? null : v.diffs.length, v.diffsWhy
		? `<p class="mute">${esc(v.diffsWhy)}</p>`
		: v.diffs.length
			? `<ul class="rows">${v.diffs.map((x) => `<li class="row" data-testid="home-diff"><span class="chip accent">Diff</span><span class="grow"><b>${esc(x.feat?.name ?? x.branch ?? x.worktree.split("/").pop() ?? x.worktree)}</b>${x.agent ? ` <span class="mute">${esc(x.agent)}</span>` : ""} <code class="mute" title="${esc(x.worktree)}">${esc(x.compares)}</code></span>${left(x.url, "Review", ` aria-label="Review the diff of ${esc(x.feat?.name ?? x.branch ?? x.worktree)} in difit"`)}</li>`).join("")}</ul>`
			: `<p class="mute">No difit is running for the hero's worktrees.</p>`));
	const pv = v.previewing ? `<p class="row" data-testid="home-previewing"><span class="chip warn">preview</span><span class="grow">This brij runs <code>${esc(v.previewing.branch)}</code> <code class="mute">${esc(v.previewing.sha)}</code>, not the hero's pinned brij</span></p>` : "";
	rows.push(sub("home-previews", "Brij PRs to preview", v.katy.serving ? v.previews.length : null, `${pv}${!v.katy.serving
		? `<p class="mute">katy names them: not here.</p>`
		: v.previews.length
			? `<ul class="rows">${v.previews.map((x) => `<li class="row" data-testid="home-preview"><span class="chip">Preview</span><span class="grow">${x.branch ? `<code>${esc(x.branch)}</code>` : ""} <span class="mute">${esc(x.agent)}</span></span>${ext(x.pr, esc(prLabel(x.pr)), `${x.pr}: try it, then say merge`)}</li>`).join("")}</ul>`
			: `<p class="mute">No brij PR is waiting on your preview.</p>`}`));
	const total = (v.katy.serving ? d.length + v.previews.length : 0) + v.diffs.length + ready.filter((r) => !r.changed && !r.asked).length;
	return `<section data-testid="home-waiting"><h2>Waiting on you <span class="n" data-testid="home-waiting-count">${total}</span></h2>${rows.join("")}</section>`;
}

/** `/hero`: the team's view of the hero, from its files. `vendor` names the reader's scripts, to render KATY.md. */
export function heroPage(f: HeroFacts, nonce = "", vendor: { marked: string | null; purify: string | null } = { marked: null, purify: null }): string {
	const parts: string[] = [];
	const r = f.root;
	parts.push(`<section data-testid="hero-root"><h2>The hero</h2>${r ? `<p class="row">${left(readHref(r.path), `<b>${esc(r.name ?? r.title ?? r.path)}</b>`)}${r.title && r.title !== r.name ? `<span class="mute">${esc(r.title)}</span>` : ""}</p>${r.gist ? `<p>${esc(r.gist)}</p>` : ""}` : `<p class="mute">brij found no hero root in .nosedive/config.yaml.</p>`}</section>`);
	const eff = f.efforts.length
		? `<ul class="rows">${f.efforts.map((e) => `<li id="effort-${esc(e.name)}" data-testid="hero-effort"><p class="row">${e.path ? left(readHref(e.path), `<b>${esc(e.name)}</b>`) : `<b>${esc(e.name)}</b>`}${e.current ? `<span class="chip accent">focused</span>` : ""}${e.stage ? `<span class="chip">${esc(e.stage)}</span>` : ""}</p><dl class="facts"><dt>branch</dt><dd>${e.branch ? `<code>${esc(e.branch)}</code>` : `<span class="mute">none</span>`}</dd><dt>PR</dt><dd>${e.pr ? ext(e.pr, esc(prLabel(e.pr))) : e.heroPr ? `#${e.heroPr}` : `<span class="mute">none yet</span>`}</dd><dt>on it</dt><dd>${e.pilots.length ? e.pilots.map(esc).join(", ") : `<span class="mute">nobody named</span>`}</dd>${e.gist ? `<dt>about</dt><dd>${esc(e.gist)}</dd>` : ""}</dl></li>`).join("")}</ul>`
		: `<p class="mute">No effort roots: everything is on main.</p>`;
	parts.push(`<section id="efforts" data-testid="hero-efforts"><h2>Efforts</h2>${eff}</section>`);
	const repo = (x: HeroRepo, version = "") => `<li class="row" data-testid="hero-repo">${left(readHref(x.path), `<b>${esc(x.name)}</b>`)}${version}${x.origin ? `<code class="mute" title="${esc(x.origin)}">${esc(repoName(x.origin))}</code>` : ""}${x.gist ? `<span class="grow mute">${esc(x.gist)}</span>` : ""}</li>`;
	parts.push(`<section data-testid="hero-repos"><h2>Repos</h2>${f.repos.length ? `<ul class="rows">${f.repos.map((x) => repo(x)).join("")}</ul>` : `<p class="mute">No implementation repos in .nosedive/repos.</p>`}</section>`);
	parts.push(`<section data-testid="hero-capes"><h2>Capes it wears</h2>${f.capes.length ? `<ul class="rows">${f.capes.map((c) => repo(c, `<span class="chip" title="${esc(c.commit ?? "")}">${esc([c.ref, c.commit?.slice(0, 7)].filter(Boolean).join(" @ ") || "local")}</span>`)).join("")}</ul>` : `<p class="mute">No capes on the hero root.</p>`}</section>`);
	parts.push(`<section data-testid="hero-pilots"><h2>Pilots</h2>${f.pilots.length ? `<ul class="rows">${f.pilots.map((p) => `<li class="row" data-testid="hero-pilot">${left(readHref(p.path), `<b>${esc(p.name)}</b>`)}${p.gist ? `<span class="grow mute">${esc(p.gist)}</span>` : ""}</li>`).join("")}</ul>` : `<p class="mute">No pilot docs.</p>`}</section>`);
	const rules = f.rules === null
		? `<p class="mute">This hero has no KATY.md.</p>`
		: `<p class="row mute">The hero's own rules for katy, for every pilot: ${left("/read/KATY.md", "open in the reader")}</p><div id="rules" data-testid="hero-rules-body"><pre>${esc(f.rules)}</pre></div><script type="application/json" id="rules-src">${JSON.stringify(f.rules).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029")}</script>`;
	parts.push(`<section data-testid="hero-rules"><h2>KATY.md</h2>${rules}</section>`);
	if (f.quality) parts.push(`<section data-testid="hero-quality"><h2>Quality</h2><p class="row">${left(readHref(f.quality.path), `<b>${esc(f.quality.name ?? f.quality.path)}</b>`)}<span class="mute">assessed ${esc(f.quality.assessed)}</span></p>${f.quality.gist ? `<p>${esc(f.quality.gist)}</p>` : ""}</section>`);
	const body = `<main id="content" data-testid="hero">${parts.join("\n")}</main>`;
	// KATY.md as the reader renders it: marked, then DOMPurify, the links rewritten by the reader's rules (READ_HREF).
	const script = (src: string | null) => (src ? `<script nonce="${esc(nonce)}" src="${esc(src)}"></script>\n` : "");
	const render = f.rules !== null && vendor.marked && vendor.purify
		? `${script(vendor.purify)}${script(vendor.marked)}<script nonce="${esc(nonce)}">${READ_HREF}
(function () {
	var box = document.getElementById("rules");
	var src = JSON.parse(document.getElementById("rules-src").textContent);
	if (!box || typeof marked === "undefined" || typeof DOMPurify === "undefined") return;
	box.innerHTML = DOMPurify.sanitize(marked.parse(src, { gfm: true }));
	box.querySelectorAll("a[href]").forEach(function (a) {
		var r = readHref(a.getAttribute("href"), "KATY.md");
		if (!r) { a.removeAttribute("href"); return; }
		a.setAttribute("href", r.href);
		if (r.external) { a.setAttribute("target", "_blank"); a.setAttribute("rel", "noopener noreferrer"); } else if (r.href.charAt(0) === "/") a.setAttribute("data-left", "1");
	});
})();
</script>\n`
		: "";
	return shell("Hero", `The hero${r?.name ? `: ${esc(r.name)}` : ""}`, left("/brij", "Your home"), body, nonce, render);
}
