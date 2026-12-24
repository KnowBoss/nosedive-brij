import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { git, readText } from "./hero.ts";
import { HERO_LABEL, HERO_MEANS, isHero } from "./hero-mode.ts";
import { prLabel, repoName, type PoolAgent } from "./agents.ts";
import { parseWorktrees, readFile } from "./read.ts";
import type { MountRow } from "./mount.ts";
import { cacheKey, commitUrl, mirrorOf, type Pin, pinOf, prSearchUrl } from "./pins.ts";
import { READ_HREF } from "./reader.ts";
import { type EffortsView, heroPrRef, type LastPr } from "./view.ts";
import type { PresenceLabels } from "./katy.ts";

// The header's two targets (the word "bridge" became an icon reminiscent of a spaceship's bridge
// that opens its own view, and the name of the hero katy ships from follows Brij and opens /hero, a view of the hero).
// Two views, both in the left frame:
// - `/brij` (was `/home`), the pilot's: what waits on them now (presence, the effort and its PR, Decides, the agents, open PRs), from
//   katy's own commands, reloaded in place;
// - `/hero`, the team's: the hero root, its efforts, repos and capes, pilots, KATY.md's rules and the latest quality
//   report, read from the hero's files (no katy needed).

// ---- the hero's files

/** A front matter block's lines, or "" with none. */
export const frontOf = (text: string | null) => (text ?? "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").match(/^---\n([\s\S]*?)\n---(?:\n|$)/)?.[1] ?? "";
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
export const top = (fm: string, key: string): string | null => {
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
export type HeroEffort = { name: string; path: string | null; gist: string | null; leads: string[]; branch: string | null; heroPr: number | null; pr: string | null; stage: string | null; current: boolean; lastPr?: LastPr };
export type HeroRepo = { id: string | null; name: string; gist: string | null; path: string; origin: string | null };
/**
 * A cape the hero wears: its link's ref and pinned commit, where that pin is on the ref in the cape's cached mirror (null:
 * no mirror, or it lacks the ref or the commit), and what the running brij serves when it is this cape off its pin.
 */
export type HeroCape = HeroRepo & { ref: string | null; commit: string | null; pin: Pin | null; serving: { branch: string | null; sha: string } | null };
/** What the running brij serves, when it runs from a checkout of its repo: branch (null when detached), sha and origin. */
export type Serving = { branch: string | null; sha: string; origin: string };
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
export type KatyEfforts = { current: string | null; efforts: { name: string; stage: string | null; branch: string | null; heroPr: number | null; heroPrUrl?: string | null; lastPr?: LastPr }[] } | null;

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
 * root wears (`.cape` links, their ref and commit, and where the pin is in the cape's mirror), the `pilot` docs, KATY.md
 * and the newest quality report. `serving` is the checkout the running brij serves, said on its cape when off the pin;
 * `env` finds nosedive's cache (`NOSEDIVE_USER_DIR`).
 */
export function heroFacts(main: string, katy: KatyEfforts = null, opts: { serving?: Serving | null; env?: NodeJS.ProcessEnv } = {}): HeroFacts {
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
		// Its lead: katy's `meta.lead` (katy-rpc 1.26.81), else an older `pilots` list, else the deprecated `meta.pilot`.
		const lead = meta(fm, "lead");
		const leads = lead ? [lead] : metaList(fm, "pilots");
		const one = meta(fm, "pilot");
		if (!leads.length && one) leads.push(one);
		// katy's effort meta: `hero-branch` (`branch` deprecated), `hero-pr` the PR's URL (a bare number deprecated).
		const { heroPr, url } = heroPrRef(meta(fm, "hero-pr"));
		efforts.push({ name, path, gist: top(fm, "gist"), leads, branch: meta(fm, "hero-branch") ?? meta(fm, "branch"), heroPr, pr: url, stage: meta(fm, "stage"), current: false });
	}
	for (const k of katy?.efforts ?? []) {
		const e = efforts.find((x) => x.name === k.name);
		if (e) {
			// The root file still names as hero-pr the PR katy says merged last (an iteration's close moved it out on
			// another branch): /hero shows it as merged, as katy:efforts does, not as the effort's PR.
			if (k.lastPr && k.heroPr === null && e.heroPr === k.lastPr.number) {
				e.heroPr = null;
				e.pr = null;
			}
			e.branch ??= k.branch;
			e.heroPr ??= k.heroPr;
			e.pr ??= k.heroPrUrl ?? null;
			e.stage ??= k.stage;
			if (k.lastPr) e.lastPr = k.lastPr;
		} else efforts.push({ name: k.name, path: null, gist: null, leads: [], branch: k.branch, heroPr: k.heroPr, pr: k.heroPrUrl ?? null, stage: k.stage, current: false, ...(k.lastPr ? { lastPr: k.lastPr } : {}) });
	}
	// No URL recorded: build one from the hero's origin and the number.
	for (const e of efforts) e.pr ??= prUrl(heroOrigin, e.heroPr);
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
			const ref = l.fields.ref ?? null;
			const commit = l.fields.commit ?? null;
			const mirror = repo?.origin ? mirrorOf(repo.origin, main, repo.id, opts.env) : null;
			const s = opts.serving;
			const serving = s && repo?.origin && commit && cacheKey(s.origin) === cacheKey(repo.origin) && s.sha !== commit ? { branch: s.branch, sha: s.sha } : null;
			capes.push({ ...(repo ?? { id: local ? top(local, "id") : null, name: (local && top(local, "name")) || l.key, gist: local ? top(local, "gist") : null, path: l.key, origin: null }), ref, commit, pin: mirror && ref && commit ? pinOf(mirror, ref, commit) : null, serving });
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
const ext = (href: string, label: string, title = href, aria?: string) => `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer" title="${esc(title)}"${aria ? ` aria-label="${esc(aria)}"` : ""}>${label}</a>`;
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
:root{--bg:#f7f7f5;--panel:#fff;--ink:#1d1f23;--mute:#666b75;--line:#e3e3df;--accent:#2563eb;--ok:#17703d;--warn:#8a5a00;--bad:#c53030;--chip:#eef0f3;--rest:#6b46c1;--on:#fff;color-scheme:light}
@media (prefers-color-scheme:dark){:root{--bg:#111316;--panel:#191c21;--ink:#e4e6ea;--mute:#9aa1ad;--line:#2a2e35;--accent:#7aa7ff;--ok:#3fbf73;--warn:#e0a640;--bad:#f06a6a;--chip:#252a31;--rest:#b197fc;--on:#111316;color-scheme:dark}}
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
.chip.ok{background:var(--ok);border-color:var(--ok);color:var(--on)}.chip.warn{background:var(--warn);border-color:var(--warn);color:var(--on)}.chip.bad{background:var(--bad);border-color:var(--bad);color:var(--on)}.chip.rest{background:var(--rest);border-color:var(--rest);color:var(--on)}.chip.accent{background:var(--accent);border-color:var(--accent);color:var(--on)}
.big{font-size:22px;font-weight:700;line-height:1}
code{font:12.5px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;overflow-wrap:anywhere}
dl.facts{display:grid;grid-template-columns:max-content 1fr;gap:2px 12px;margin:0}dl.facts dt{color:var(--mute)}dl.facts dd{margin:0;overflow-wrap:anywhere}
#rules{overflow-wrap:break-word}#rules h1{font-size:1.2em}#rules h2{font-size:1.08em;margin:1em 0 .4em;border-bottom:1px solid var(--line)}#rules h3{font-size:1em}#rules code{background:var(--chip);padding:1px 4px;border-radius:4px}#rules pre{white-space:pre-wrap}
.prs{display:grid;grid-template-columns:auto minmax(0,1fr) auto auto;column-gap:10px;align-items:center}
.prs>h3{grid-column:1/-1;font-size:12px;font-weight:600;color:var(--mute);margin:10px 0 2px}.prs>h3:first-child{margin-top:0}.prs>h3 .mute{font-weight:400}
.prs>ul{display:contents}
.prs li{grid-column:1/-1;display:grid;grid-template-columns:subgrid;align-items:center;min-height:26px}
.pr-tag{grid-column:1;justify-self:start;font-size:11px;line-height:18px;border-radius:999px;padding:0 7px;background:var(--chip);color:var(--mute);white-space:nowrap}
.pr-what{grid-column:2;display:flex;gap:6px;align-items:baseline;min-width:0}
.pr-title{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pr-wi{flex:none;font-size:12px}.pr-wi a{color:inherit}
.pr-id{grid-column:3;justify-self:end;font:12.5px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-variant-numeric:tabular-nums}
.pr-st{grid-column:4}.pr-st .chip{display:block;text-align:center}
@media (pointer:coarse){main a,#top a{display:inline-block;min-height:32px;line-height:32px;min-width:32px}}
@media (max-width:600px){main{padding:8px 8px 24px}section{padding:8px 10px}}
@media (max-width:480px){.prs{grid-template-columns:minmax(0,1fr) auto auto;column-gap:8px}.pr-tag{display:none}.pr-what{grid-column:1}.pr-id{grid-column:2}.pr-st{grid-column:3}}
`;

/** How often `/brij` reads itself again while visible: each read asks katy:agents and runs brij's own git. */
export const HOME_REFRESH_MS = 30_000;
/**
 * The views' script: links marked `data-left` open through brij's page (its URL bar and Back follow; on a phone, in its
 * sheet), a Decide's link opens its thread in the chat, and, in brij's frame, the bar follows this page. `/brij` also
 * reloads its content in place every 30 s (HOME_REFRESH_MS) while visible (a fetch, not a meta refresh).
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
	// An Open PRs title is served with its full text in data-title, and gets a tooltip only while the pointer rests on it
	// cut off; a title that fits is never touched. Delegated, so it survives the reload below, which compares the markup
	// as served (served()), so a tooltip being shown is no change.
	document.addEventListener("mouseover", function (ev) {
		var t = ev.target && ev.target.closest ? ev.target.closest(".pr-title") : null;
		var full = t ? t.getAttribute("data-title") : null;
		if (full && t.scrollWidth > t.clientWidth) t.setAttribute("title", full);
	});
	document.addEventListener("mouseout", function (ev) {
		var t = ev.target && ev.target.closest ? ev.target.closest(".pr-title") : null;
		if (t && t.hasAttribute("title") && !t.contains(ev.relatedTarget)) t.removeAttribute("title");
	});
	function served(html) { return html.replace(/( data-title="([^"]*)") title="\2"/g, "$1"); }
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
			if (next && next.innerHTML !== served(box.innerHTML) && !box.contains(document.activeElement)) box.innerHTML = next.innerHTML;
		}, function () { busy = false; });
	}, ${HOME_REFRESH_MS});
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

/**
 * /brij's effort bar from katy's efforts answer: the current effort (in effort mode) with its PR's link, katy's
 * `heroPrUrl` as recorded when it has one, else built from the hero's origin and the number; and the hero PR's row.
 * With no PR, `lastPr` is the effort's last merged one (katy-rpc 1.28.17) and `iteration` the one it is on: the
 * checkout's, else the one after the last merged PR's.
 */
export function homeEffort(efforts: EffortsView, origin: string | null, prs: PrRow[] | null): NonNullable<HomeView["effort"]> {
	const cur = efforts.mode === "effort" && efforts.current ? efforts.efforts.find((e) => e.name === efforts.current) ?? null : null;
	const last = cur?.lastPr ?? null;
	return { mode: efforts.mode, name: cur?.name ?? null, branch: efforts.branch, heroPr: cur?.heroPr ?? null, prUrl: cur?.heroPrUrl ?? prUrl(origin, cur?.heroPr ?? null), pr: prs?.find((r) => r.kind === "hero") ?? null, lastPr: last, iteration: cur ? (efforts.iteration?.n ?? (last?.iteration ? last.iteration + 1 : null)) : null };
}

/**
 * An effort's PR as /brij's Focus says it: the open PR linked with its state (draft or open), else, once an iteration's
 * close moved the merged one out, "No PR yet for iteration <n>" with the last merged PR linked, else "no PR yet".
 */
export function effortPrHtml(e: Pick<NonNullable<HomeView["effort"]>, "pr" | "prUrl" | "heroPr" | "lastPr" | "iteration">): string {
	const open = e.pr && e.pr.status === "open" ? e.pr : null;
	const url = open?.url ?? e.prUrl;
	const label = url ? prLabel(url) : e.heroPr ? `#${e.heroPr}` : null;
	if (label) {
		const state = open ? (open.draft ? "draft" : "open") : null;
		return `${url ? ext(url, `PR ${esc(label)}`) : `<span>PR ${esc(label)}</span>`}${state ? `<span class="chip${state === "open" ? " accent" : ""}" data-testid="effort-pr-state">${state}</span>` : ""}`;
	}
	const none = `<span class="mute" data-testid="effort-no-pr">No PR yet${e.lastPr ? ` for ${e.iteration ? `iteration ${e.iteration}` : "this iteration"}` : ""}</span>`;
	return e.lastPr ? `${none}<span class="mute">last:</span>${ext(e.lastPr.url, `PR ${esc(prLabel(e.lastPr.url))}`)}<span class="chip" data-testid="effort-pr-state">merged</span>` : none;
}

/** What `/brij` shows: katy's word where katy serves brij, else brij's own (the checkout's branch, the worktrees). */
export type HomeView = {
	/** Whether katy serves brij (its rpc is ready); `why` says why not. */
	katy: { serving: boolean; why: string | null; state: string | null; session: string | null; harness: string | null; since: string | null };
	presence: { presence: string; since: string | null; by: string | null; labels?: PresenceLabels } | null;
	effort: { mode: string; name: string | null; branch: string | null; pr: PrRow | null; heroPr: number | null; prUrl: string | null; lastPr?: LastPr | null; iteration?: number | null } | null;
	decisions: { thread: string; title: string | null; text: string; at: string; effort: string | null }[];
	/**
	 * Where `decisions` come from (brij#119): katy's word now (`live`); brij's last read of it while katy isn't serving brij
	 * (`stale`, `at` when); or nothing read yet (`unknown`), never a count of 0. Absent: live while katy serves brij, else
	 * no Decides shown (a hero that doesn't wear katy).
	 */
	decidesFrom?: { state: "live" } | { state: "stale"; at: string } | { state: "unknown" };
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
	/** The pages the hero's capes mount (`<cape>:brij-mount`), served or refused with the reason. */
	mounts?: MountRow[];
};

/**
 * Each presence by the name and colour the header's switch shows (Ship, Tidy, Rest), with katy's meaning when it sent one.
 * The built-in meanings promise no more than a katy that sends no presence labels does: only katy's own say Tidy is low-risk only.
 */
const PRESENCE: Record<string, [string, string, string]> = {
	here: ["Ship", "ok", "you're watching: katy's team builds and lands, and approvals come to you"],
	away: ["Tidy", "accent", "you're not watching: katy carries on within your rules, and its asks wait for you; anything you do here returns to Ship"],
	stop: ["Rest", "rest", "katy winds its team down: it starts nothing new and publishes nothing until you choose Ship or Tidy"],
};
/**
 * A presence's meaning with where to switch it, as one reading: a meaning that ends a sentence (katy's own end with a
 * full stop) gets the hint as a sentence of its own; one that doesn't (the built-in ones) takes it after a semicolon,
 * any trailing comma, colon or semicolon dropped first.
 */
export function presenceMeaning(meaning: string): string {
	const m = meaning.trim();
	if (/[.!?]["')\]]*$/.test(m)) return `${m} Switch it in the header.`;
	const bare = m.replace(/[\s,;:]+$/, "");
	return bare ? `${bare}; switch it in the header` : "Switch it in the header.";
}
const KATY_STATE: Record<string, [string, string]> = { listening: ["listening", "ok"], busy: ["busy", "warn"], stale: ["stale", "bad"], disconnected: ["no session", ""] };

/**
 * A PR title split for scanning: a conventional-commit prefix (`type(scope)!: `, the scope and `!` optional, the type
 * lowercase) comes off first, its `tag` the prefix as written less the colon; then a trailing work item reference
 * (` #123`), unless taking it would leave one word (`Closes #12`) or a text ending in `:`.
 */
export function prTitle(title: string): { type: string | null; scope: string | null; tag: string | null; text: string; workItem: string | null } {
	const all = title.trim();
	const cc = /^([a-z]+)(?:\(([^()]+)\))?(!)?:\s+(\S.*)$/.exec(all);
	let text = cc ? cc[4]! : all;
	let workItem: string | null = null;
	const wi = /^(.*\S)\s+#(\d+)$/.exec(text);
	if (wi && /\s/.test(wi[1]!) && !wi[1]!.endsWith(":")) [text, workItem] = [wi[1]!, wi[2]!];
	return cc ? { type: cc[1]!, scope: cc[2]?.trim() || null, tag: `${cc[1]}${cc[2] === undefined ? "" : `(${cc[2]})`}${cc[3] ?? ""}`, text, workItem } : { type: null, scope: null, tag: null, text, workItem };
}

/** A PR's number: its `id`, else read from its URL (`/pull/<n>`, `/pullrequest/<n>`); null when neither says. */
export function prNumber(p: Pick<PrRow, "id" | "url">): string | null {
	return p.id ?? (p.url ? /\/pull(?:request)?\/(\d+)(?:[/?#].*)?$/.exec(p.url)?.[1] ?? null : null);
}

/** A work item's link in the Azure DevOps org and project of the PR at `prUrl`; null for any other host. */
export function workItemUrl(prUrl: string | null, n: string): string | null {
	const ado = prUrl ? /^https:\/\/dev\.azure\.com\/([^/?#]+)\/([^/_?#][^/?#]*)\//.exec(prUrl) : null;
	if (ado) return `https://dev.azure.com/${ado[1]}/${ado[2]}/_workitems/edit/${n}`;
	const vs = prUrl ? /^https:\/\/([\w-]+)\.visualstudio\.com\/(?:DefaultCollection\/)?([^/_?#][^/?#]*)\//.exec(prUrl) : null;
	return vs ? `https://${vs[1]}.visualstudio.com/${vs[2]}/_workitems/edit/${n}` : null;
}

/**
 * The Open PRs card's groups: the hero's first (told by its `kind`, not a name), then each repo's by name, then the rows
 * with no repo (`name` null), every group's rows in the order katy gave them.
 */
export function prGroups(rows: PrRow[]): { name: string | null; hero: boolean; rows: PrRow[] }[] {
	const hero = rows.filter((r) => r.kind === "hero");
	const byRepo = new Map<string, PrRow[]>();
	for (const r of rows) if (r.kind !== "hero") byRepo.set(r.repo ?? "", [...(byRepo.get(r.repo ?? "") ?? []), r]);
	const repos = [...byRepo].filter(([name]) => name).sort(([a], [b]) => a.localeCompare(b)).map(([name, rows]) => ({ name: name as string | null, hero: false, rows }));
	const none = byRepo.get("");
	return [...(hero.length ? [{ name: "hero", hero: true, rows: hero }] : []), ...repos, ...(none ? [{ name: null, hero: false, rows: none }] : [])];
}

/** One Open PRs row on the card's grid: tag | title (and work item) | number | state, one line. */
function prLine(p: PrRow): string {
	const full = p.title?.trim() || null;
	const t = full ? prTitle(full) : null;
	const tag = t?.tag ? `<span class="pr-tag">${esc(t.tag)}</span>` : "";
	const wiHref = t?.workItem ? workItemUrl(p.url, t.workItem) : null;
	const wi = t?.workItem ? `<span class="pr-wi mute">${wiHref ? ext(wiHref, `#${esc(t.workItem)}`, `Work item ${t.workItem}`) : `#${esc(t.workItem)}`}</span>` : "";
	// Served with `data-title` only: the views' script adds `title` while the pointer rests on one cut off, and takes it off after.
	const what = t ? `<span class="pr-title" data-title="${esc(full!)}">${esc(t.text)}</span>${wi}` : `<span class="pr-title mute" data-title="${esc(p.hint ?? p.branch ?? "")}">${esc(p.hint ?? p.branch ?? "")}</span>`;
	const n = prNumber(p);
	// The link's tooltip and name carry the full title, for keyboard and touch, where a cut-off title has no hover.
	const num = p.url ? ext(p.url, n ? esc(n) : "PR", full ?? p.url, `PR${n ? ` ${n}` : ""}${full ? `: ${full}` : ""}`) : n ? esc(n) : "";
	const chip = p.status === "open" ? (p.draft ? `<span class="chip">draft</span>` : `<span class="chip accent">open</span>`) : `<span class="chip">${esc(p.status === "none" ? "none yet" : p.status)}</span>`;
	return `<li role="listitem" data-testid="home-pr" data-kind="${esc(p.kind)}">${tag}<span class="pr-what">${what}</span><span class="pr-id">${num}</span><span class="pr-st">${chip}</span></li>`;
}

/** The Open PRs card: one grid for every group, so the columns line up across them, a small heading per group. */
function prCard(rows: PrRow[]): string {
	return `<div class="prs">${prGroups(rows).map((g) => {
		const efforts = [...new Set(g.rows.map((r) => r.effort).filter(Boolean))];
		const head = g.hero ? `hero${efforts.length ? ` <span class="mute">${esc(efforts.join(", "))}</span>` : ""}` : g.name === null ? `<span class="mute">no repo</span>` : esc(g.name);
		// `role="list"`: the ul is `display:contents` for the grid, which drops its list role in some browsers.
		return `<h3>${head}</h3><ul role="list">${g.rows.map(prLine).join("")}</ul>`;
	}).join("")}</div>`;
}

/** `/brij`: the pilot's view of what waits on them, each line linking to where it is acted on. */
export function homePage(v: HomeView, now = Date.now(), nonce = ""): string {
	const parts: string[] = [];
	parts.push(waiting(v, now));
	// Presence, and katy.
	const builtIn = v.presence ? PRESENCE[v.presence.presence] : null;
	const told = v.presence?.labels?.[v.presence.presence as keyof PresenceLabels];
	const p = builtIn && told ? [told.name, builtIn[1], told.meaning] : builtIn;
	const ks = v.katy.state ? KATY_STATE[v.katy.state] : null;
	const katyLine = !v.katy.serving
		? `<span class="chip bad">katy is not here</span><span class="mute">${esc(v.katy.why ?? "brij can't reach katy")}</span>`
		: `<span>katy</span><span class="chip ${ks?.[1] ?? ""}">${esc(ks?.[0] ?? v.katy.state ?? "starting")}</span>${v.katy.session ? `<span class="mute">${esc(v.katy.harness ?? "")} session <code>${esc(v.katy.session.slice(0, 8))}</code>${v.katy.since ? `, connected ${esc(ago(v.katy.since, now))}` : ""}</span>` : `<span class="mute">messages wait for the next katy</span>`}`;
	parts.push(`<section data-testid="home-presence"><h2>Presence</h2><ul class="rows">${p ? `<li class="row"><span>katy's team:</span><span class="chip ${p[1]}">${esc(p[0])}</span>${v.presence!.since ? `<span class="mute">since ${esc(ago(v.presence!.since, now))}</span>` : ""}<span class="grow mute">${esc(presenceMeaning(p[2]))}</span></li>` : ""}<li class="row">${katyLine}</li></ul></section>`);
	if (v.katy.serving) {
		// The effort and its PR.
		const e = v.effort;
		let eff: string;
		if (!e) eff = `<p class="mute">katy hasn't said which effort yet.</p>`;
		else if (isHero(e.mode)) eff = `<p class="row"><span class="chip">${HERO_LABEL}</span><span class="mute">Focus on the hero: ${HERO_MEANS}, no PR in context.</span> ${left("/hero#efforts", "Efforts")}</p>`;
		else if (!e.name) eff = `<p class="row"><span class="chip">no effort</span><span class="mute">The checkout is on ${e.branch ? `<code>${esc(e.branch)}</code>` : "a detached HEAD"}, which records to no effort: no PR in context.</span> ${left("/hero#efforts", "Efforts")}</p>`;
		else {
			eff = `<p class="row"><span>Effort</span>${left(`/hero#effort-${encodeURIComponent(e.name)}`, `<b>${esc(e.name)}</b>`, ` title="This effort on /hero"`)}${e.branch ? `<code>${esc(e.branch)}</code>` : ""}${effortPrHtml(e)}</p>`;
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
		const prs = v.prs ? (v.prs.length ? prCard(v.prs) : `<p class="mute">No open PRs.</p>`) : `<p class="mute">${esc(v.prsWhy ?? "katy is reading the open PRs")}</p>`;
		parts.push(`<section data-testid="home-prs"><h2>Open PRs</h2>${prs}</section>`);
	} else {
		// No katy: only what brij reads itself.
		const c = v.checkout;
		parts.push(`<section data-testid="home-checkout"><h2>The checkout</h2><dl class="facts"><dt>branch</dt><dd>${c.branch ? `<code>${esc(c.branch)}</code>` : `<span class="mute">detached</span>`}</dd><dt>worktrees</dt><dd>${c.worktrees.length ? `<ul class="rows">${c.worktrees.map((w) => `<li><code>${esc(w.path)}</code>${w.branch ? ` <span class="mute">on</span> <code>${esc(w.branch)}</code>` : ""}</li>`).join("")}</ul>` : `<span class="mute">none</span>`}</dd></dl></section>`);
	}
	if (v.mounts?.length) {
		const rows = v.mounts.map((m) =>
			m.refused
				? `<li class="row" data-testid="home-mount" data-refused="1"><span class="chip bad">refused</span><b>${esc(m.cape)}</b>${m.path ? `<code>${esc(m.path)}</code>` : ""}<span class="grow mute">${esc(m.refused)}</span></li>`
				: `<li class="row" data-testid="home-mount"${m.demo ? ` data-demo="1"` : ""}><span class="chip ok">mounted</span>${m.demo ? `<span class="chip warn">${m.forcedDemo ? "forced demo" : "demo"}</span>` : ""}<b>${esc(m.cape)}</b>${left(`${m.path}/`, `<code>${esc(m.path ?? "")}</code>`, ` title="Opens ${esc(m.path ?? "")} here"`)}<span class="grow mute">${esc(m.title ?? "")}${m.hero ? ` for ${esc(m.hero.name)}` : ""}, contract v${m.version ?? "?"}${m.commit ? ` @ ${esc(m.commit.slice(0, 7))}` : ""}</span></li>`,
		);
		parts.push(`<section data-testid="home-mounts"><h2>Mounted pages</h2><ul class="rows">${rows.join("")}</ul></section>`);
	}
	const body = `<main id="content" data-live="1" data-testid="home" aria-live="off">${parts.join("\n")}</main>`;
	return shell("Home", "Where things stand", left("/hero", "The hero"), body, nonce);
}

/**
 * "Waiting on you", first on `/brij`, outstanding diffs included: the open Decides across all efforts (each opens its
 * thread), the diffs whose difit runs (each opens in the left frame), and brij's own PRs waiting on the pilot's
 * preview. A count up top, each row linked.
 */
function waiting(v: HomeView, now: number): string {
	const rows: string[] = [];
	const from = v.decidesFrom ?? (v.katy.serving ? { state: "live" as const } : null);
	const d = from && from.state !== "unknown" ? v.decisions : [];
	const byEffort = new Map<string, number>();
	for (const x of d) byEffort.set(x.effort ?? "no effort", (byEffort.get(x.effort ?? "no effort") ?? 0) + 1);
	const split = byEffort.size > 1 ? ` <span class="mute">(${[...byEffort].map(([k, n]) => `${esc(k)} ${n}`).join(", ")})</span>` : "";
	const sub = (id: string, title: string, n: number | null, body: string, extra = "") => `<div class="sub" data-testid="${id}"><h3>${title}${n === null ? "" : ` <span class="n" data-testid="${id}-count">${n}</span>`}${extra}</h3>${body}</div>`;
	const list = d.length
		? `<ul class="rows">${d.map((x) => `<li class="row" data-testid="home-decide"><span class="chip bad">Decide</span><span class="grow">${esc(gistOf(x.title ?? x.text))}${x.effort ? ` <span class="mute">${esc(x.effort)}</span>` : ""}</span><a href="/" data-thread="${esc(x.thread)}" aria-label="Open in the chat: ${esc(gistOf(x.title ?? x.text, 60))}">Open</a></li>`).join("")}</ul>`
		: null;
	const asOf = from?.state === "stale" ? ago(from.at, now) || "a while ago" : "";
	if (from?.state === "live") rows.push(sub("home-decides", "Decides", d.length, list ?? `<p class="mute">No open Decides.</p>`, split));
	else if (from?.state === "stale") {
		// katy isn't serving brij (a restart, the link down): the Decides brij last read, marked as such, never a bare 0.
		const note = `<p class="mute" data-testid="home-decides-stale">katy isn't here: ${d.length ? "these are" : "there were none of"} the open Decides as brij last read them, ${esc(asOf)}. They may have changed since.</p>`;
		rows.push(sub("home-decides", "Decides", d.length, `${note}${list ?? ""}`, `${split} <span class="chip warn" title="As brij last read them, ${esc(asOf)}">stale</span>`));
	} else if (from?.state === "unknown") {
		rows.push(sub("home-decides", "Decides", null, `<p class="mute" data-testid="home-decides-unknown">${v.katy.serving ? "brij is reading katy's Decides: they show on the next reload." : "katy isn't here, and brij hasn't read katy's Decides since it started: how many wait on you is unknown."}</p>`, ` <span class="n" data-testid="home-decides-count" title="Unknown until brij reads katy's conversation">?</span>`));
	}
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
	const total = d.length + (v.katy.serving ? v.previews.length : 0) + v.diffs.length;
	// Decides unknown: the total is at least what brij knows ("2+"), or "?" with nothing known; stale Decides mark it stale, even none (a bare 0 would read as known).
	const count = from?.state === "unknown"
		? `<span class="n" data-testid="home-waiting-count" title="The Decides are unknown until brij reads katy's conversation">${total ? `${total}+` : "?"}</span>`
		: `<span class="n" data-testid="home-waiting-count">${total}</span>${from?.state === "stale" ? ` <span class="chip warn" data-testid="home-waiting-stale" title="Counts the Decides as brij last read them, ${esc(asOf)}">stale</span>` : ""}`;
	return `<section data-testid="home-waiting"><h2>Waiting on you ${count}</h2>${rows.join("")}</section>`;
}

/**
 * A cape's version on /hero: `main @ 9a3b6a3`, then where the pin is on main (nothing at its tip, "N behind", or "off
 * main" with the commit and the PRs holding it linked), then what the running brij serves when that isn't the pin.
 */
function capeVersion(c: HeroCape): string {
	const short = c.commit?.slice(0, 7);
	const out = [`<span class="chip" data-testid="hero-cape-pin" title="${esc(c.commit ?? "")}">${esc([c.ref, short].filter(Boolean).join(" @ ") || "local")}</span>`];
	const p = c.pin;
	// A pin brij couldn't place (no mirror, a mirror lacking the ref or commit, git failing) says so, so a bare
	// `main @ <sha>` always means main's tip.
	if (!p && c.ref && c.commit) out.push(`<span class="mute" data-testid="hero-cape-unchecked" title="brij found no cached mirror holding ${esc(c.ref)} and this commit, so it can't say where the pin is; a dock or jump of this repo fetches one">unchecked</span>`);
	if (p?.at === "behind") out.push(`<span class="chip warn" data-testid="hero-cape-flag" title="The pin is on ${esc(c.ref ?? "")}, ${p.behind} commit${p.behind === 1 ? "" : "s"} back from its tip in the cached mirror">${p.behind} behind</span>`);
	if (p?.at === "off" && c.commit) {
		out.push(`<span class="chip bad" data-testid="hero-cape-flag" title="The pin isn't on ${esc(c.ref ?? "")} in the cached mirror">off ${esc(c.ref ?? "")}</span>`);
		const cu = commitUrl(c.origin, c.commit);
		if (cu) out.push(ext(cu, `<code>${esc(short!)}</code>`, `The pinned commit ${c.commit}`));
		if (p.branches.length) out.push(`<span class="mute">tip of ${p.branches.map((b) => `<code>${esc(b)}</code>`).join(", ")}</span>`);
		const pu = prSearchUrl(c.origin, c.commit);
		if (pu) out.push(ext(pu, "its PR", `The pull requests holding ${c.commit}`));
	}
	if (c.serving) out.push(`<span class="chip warn" data-testid="hero-cape-serving" title="This brij runs ${esc(c.serving.sha)}, not the hero's pin">serving ${c.serving.branch ? `<code>${esc(c.serving.branch)}</code> @ ` : ""}<code>${esc(c.serving.sha.slice(0, 7))}</code></span>`);
	return out.join("");
}

/** `/hero`: the team's view of the hero, from its files. `vendor` names the reader's scripts, to render KATY.md. */
export function heroPage(f: HeroFacts, nonce = "", vendor: { marked: string | null; purify: string | null } = { marked: null, purify: null }): string {
	const parts: string[] = [];
	const r = f.root;
	parts.push(`<section data-testid="hero-root"><h2>The hero</h2>${r ? `<p class="row">${left(readHref(r.path), `<b>${esc(r.name ?? r.title ?? r.path)}</b>`)}${r.title && r.title !== r.name ? `<span class="mute">${esc(r.title)}</span>` : ""}</p>${r.gist ? `<p>${esc(r.gist)}</p>` : ""}` : `<p class="mute">brij found no hero root in .nosedive/config.yaml.</p>`}</section>`);
	const eff = f.efforts.length
		? `<ul class="rows">${f.efforts.map((e) => `<li id="effort-${esc(e.name)}" data-testid="hero-effort"><p class="row">${e.path ? left(readHref(e.path), `<b>${esc(e.name)}</b>`) : `<b>${esc(e.name)}</b>`}${e.current ? `<span class="chip accent">focused</span>` : ""}${e.stage ? `<span class="chip">${esc(e.stage)}</span>` : ""}</p><dl class="facts"><dt>branch</dt><dd>${e.branch ? `<code>${esc(e.branch)}</code>` : `<span class="mute">none</span>`}</dd><dt>PR</dt><dd>${e.pr ? ext(e.pr, esc(prLabel(e.pr))) : e.heroPr ? `#${e.heroPr}` : e.lastPr ? `<span class="mute">none yet${e.lastPr.iteration ? ` for iteration ${e.lastPr.iteration + 1}` : ""}; last</span> ${ext(e.lastPr.url, esc(prLabel(e.lastPr.url)))} <span class="chip">merged</span>` : `<span class="mute">none yet</span>`}</dd><dt>lead</dt><dd>${e.leads.length ? e.leads.map(esc).join(", ") : `<span class="mute">nobody named</span>`}</dd>${e.gist ? `<dt>about</dt><dd>${esc(e.gist)}</dd>` : ""}</dl></li>`).join("")}</ul>`
		: `<p class="mute">No effort roots: everything is on the hero's trunk.</p>`;
	parts.push(`<section id="efforts" data-testid="hero-efforts"><h2>Efforts</h2>${eff}</section>`);
	const repo = (x: HeroRepo, version = "") => `<li class="row" data-testid="hero-repo">${left(readHref(x.path), `<b>${esc(x.name)}</b>`)}${version}${x.origin ? `<code class="mute" title="${esc(x.origin)}">${esc(repoName(x.origin))}</code>` : ""}${x.gist ? `<span class="grow mute">${esc(x.gist)}</span>` : ""}</li>`;
	parts.push(`<section data-testid="hero-repos"><h2>Repos</h2>${f.repos.length ? `<ul class="rows">${f.repos.map((x) => repo(x)).join("")}</ul>` : `<p class="mute">No implementation repos in .nosedive/repos.</p>`}</section>`);
	parts.push(`<section data-testid="hero-capes"><h2>Capes it wears</h2>${f.capes.length ? `<ul class="rows">${f.capes.map((c) => repo(c, capeVersion(c))).join("")}</ul>` : `<p class="mute">No capes on the hero root.</p>`}</section>`);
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
