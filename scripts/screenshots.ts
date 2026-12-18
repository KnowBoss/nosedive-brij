// `npm run screenshots -- <hero checkout> [--out <dir>] [--katy <katy checkout>] [--clip]`: the README's screenshots,
// taken from this checkout's brij.
//
// It clones the hero (a checkout of a demo hero, never yours: the clone gets invented local state) into a temp dir whose
// origin is a temp bare repo, so nothing it does reaches a real remote. There it runs this checkout's brij on a free port
// with katy from brij's pinned `nosedive-katy` (or `--katy`, a checkout of nosedive-katy), seeds an invented
// conversation (a pilot "Alex Example", three efforts, agents with made-up names, Decides open and answered, dives in the
// demo app's repos with open PRs that a `gh` stand-in on the PATH invents, so no real GitHub is asked, and, with a katy
// that has `watch-pr`, PR watches on them), drives headless Chromium over the DevTools protocol (no extra dependency:
// `CHROME` names the binary, else the first Chromium or Chrome on the PATH, else Playwright's cache) and saves PNGs to
// docs/screenshots/. `--clip` also records a short clip of answering a Decide and opening /katy, `flow.webm` and its
// poster `flow.png`, through ffmpeg with libvpx-vp9 (`FFMPEG`, else `ffmpeg` on the PATH, else Playwright's cache). It
// stops only the brij and Chromium it started, then removes the temp dir.
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { homedir, tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("..", import.meta.url));
const argv = process.argv.slice(2);
const flag = (name: string) => {
	const at = argv.indexOf(name);
	if (at < 0) return undefined;
	const v = argv[at + 1];
	argv.splice(at, 2);
	return v;
};
const OUT = resolve(flag("--out") ?? join(REPO, "docs", "screenshots"));
const KATY_FROM = resolve(flag("--katy") ?? join(REPO, "node_modules", "nosedive-katy"));
const KEEP = argv.includes("--keep") ? (argv.splice(argv.indexOf("--keep"), 1), true) : false;
const CLIP = argv.includes("--clip") ? (argv.splice(argv.indexOf("--clip"), 1), true) : false;
const SOURCE = argv[0] ? resolve(argv[0]) : process.env.DEMO_HERO ? resolve(process.env.DEMO_HERO) : "";
if (!SOURCE || !existsSync(join(SOURCE, ".nosedive", "config.yaml"))) {
	console.error("usage: npm run screenshots -- <hero checkout> [--out <dir>] [--katy <katy checkout>] [--clip] [--keep]\n  the hero is a seeded nosedive hero (a checkout of a demo hero; it is cloned, never changed)");
	process.exit(2);
}

const PILOT = { name: "alex-example", title: "Alex Example", email: "alex@example.com" };
const SESSION = "demo-session";
const ROSTER = ["wren-hale", "ivo-park", "juno-fern"];
const EFFORTS = ["health-page", "uptime-history", "status-badge"];
const FOCUS = "health-page";
const VIEW = { width: 1440, height: 860, scale: 2 };

// The hero's origin as katy reads it (git itself goes to the temp bare repo, by an insteadOf), and the open PRs the gh
// stand-in answers with: the hero PR of the focused effort, and one per dive's work branch in the demo app's repos.
const HERO_ORIGIN = "https://github.com/example/demo-hero.git";
type DemoPr = { number: number; title: string; draft?: boolean };
const HERO_PRS: Record<string, DemoPr> = { [FOCUS]: { number: 7, title: "feat(health-page): the health page stops polling while its tab is hidden" } };
const DIVES: { feat: string; gist: string; repo: string; branch: string; pr: DemoPr }[] = [
	{ feat: "pause-hidden-tab", gist: "The health page pauses its poll while the tab is hidden", repo: "nosedive-demo-frontend", branch: "pause-hidden-tab", pr: { number: 14, title: "fix(health): pause polling while the tab is hidden", draft: true } },
	{ feat: "uptime-chart", gist: "An uptime chart: one bar per hour for 7 days", repo: "nosedive-demo-frontend", branch: "uptime-chart", pr: { number: 12, title: "feat(uptime): a 7-day uptime chart, one bar per hour" } },
	{ feat: "uptime-store", gist: "The backend keeps 7 days of health checks", repo: "nosedive-demo-backend", branch: "uptime-store", pr: { number: 9, title: "feat(api)!: /uptime returns 7 days of checks, hourly" } },
];
// The PR comment threads katy watches (katy:watch-pr, katy-rpc 1.27.0), in the threads `seed` opens: a review thread the
// pilot opened, a whole PR, and the conversation after one comment. `anchor` is the comment that opens a named thread.
type DemoWatch = { pr: string; thread?: string; asked: string; on: "poll" | "history"; anchor?: { id: number; scope: "pulls" | "issues" } };
const WATCHES: DemoWatch[] = [
	{ pr: "https://github.com/KnowBoss/nosedive-demo-frontend/pull/14", thread: "discussion_r2001", asked: "riley-example", on: "poll", anchor: { id: 2001, scope: "pulls" } },
	{ pr: "https://github.com/KnowBoss/nosedive-demo-frontend/pull/12", asked: "sam-example", on: "history" },
	{ pr: "https://github.com/KnowBoss/nosedive-demo-backend/pull/9", thread: "issuecomment-3001", asked: "sam-example", on: "history", anchor: { id: 3001, scope: "issues" } },
];

const log = (line: string) => console.log(`screenshots: ${line}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Env without the caller's katy or hero: everything here runs against the scratch hero only, with the gh stand-in first. */
const cleanEnv = (extra: Record<string, string> = {}) => {
	const env: NodeJS.ProcessEnv = { ...process.env, PATH: `${join(TMP, "bin")}${delimiter}${process.env.PATH ?? ""}`, ...extra };
	for (const k of ["KATY_SESSION", "KATY_TOKEN", "NOSEDIVE_HERO", "BRIJ_DETACHED", "GH_TOKEN", "GITHUB_TOKEN"]) if (!(k in extra)) delete env[k];
	return env;
};
function sh(cwd: string, cmd: string, ...args: string[]): string {
	const r = spawnSync(cmd, args, { cwd, encoding: "utf8", env: cleanEnv() });
	if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} failed: ${r.stderr || r.stdout}`);
	return r.stdout.trim();
}

// ---- the scratch hero

// A fixed, neutral name: /katy shows the agents' worktree paths, so they read the same on every run.
const TMP = join(tmpdir(), "brij-demo");
if (existsSync(TMP)) {
	console.error(`screenshots: ${TMP} exists (a run still going, or one kept with --keep): remove it first`);
	process.exit(1);
}
mkdirSync(TMP);
const HERO = join(TMP, "hero");
const KATY = join(TMP, "katy");
const started: ChildProcess[] = [];

function scratchHero() {
	// The checkout's HEAD becomes main of a temp bare origin, and the hero is a clone of that: only main, and no real remote.
	const origin = join(TMP, "origin.git");
	sh(TMP, "git", "init", "-q", "--bare", "-b", "main", origin);
	sh(SOURCE, "git", "push", "-q", origin, "HEAD:refs/heads/main");
	sh(TMP, "git", "clone", "-q", origin, HERO);
	const git = (...args: string[]) => sh(HERO, "git", ...args);
	git("config", "user.name", PILOT.title);
	git("config", "user.email", PILOT.email);
	git("config", "extensions.worktreeConfig", "true");
	// The pilot's doc (brij and katy name the pilot by it), and katy's roster: local to the clone, never committed upstream.
	const pilotId = "01a26c00-0000-7000-8000-0000000000a1";
	writeFileSync(join(HERO, "kb", `${pilotId}.md`), `---\nkind: pilot\nid: ${pilotId}\nname: ${PILOT.name}\ngist: "${PILOT.title}, the demo's pilot"\nmeta:\n  git-email: ${PILOT.email}\n---\n\n# ${PILOT.title}\n`);
	// The dives in flight, each on a work branch in one of the demo app's repos (looked up by name in the hero's repo docs).
	const repoIds = new Map<string, string>();
	const reposDir = join(HERO, ".nosedive", "repos");
	for (const f of existsSync(reposDir) ? readdirSync(reposDir) : []) {
		const name = /^name: (\S+)/m.exec(readFileSync(join(reposDir, f), "utf8"))?.[1];
		if (name && f.endsWith(".md")) repoIds.set(name, f.slice(0, -3));
	}
	DIVES.forEach((d, i) => {
		const repo = repoIds.get(d.repo);
		if (!repo) return log(`no repo ${d.repo} in the hero: no dive for ${d.feat}`);
		const id = `01a26c00-0000-7000-8000-0000000000d${i + 1}`;
		writeFileSync(join(HERO, "kb", `${id}.md`), `---\nkind: dive\nid: ${id}\nname: ${d.feat}\ngist: "${d.gist}"\nscopes:\n  - ${repo}:\n      work-branch: ${d.branch}\nmeta:\n  feat: ${d.feat}\n---\n`);
	});
	git("add", "kb");
	git("commit", "-q", "-m", "demo: the pilot and the dives in flight");
	git("push", "-q", "origin", "main");
	// katy asks gh about the origin it reads (the raw URL), while git fetches and pushes go on to the temp bare repo.
	git("config", "remote.origin.url", HERO_ORIGIN);
	git("config", `url.${origin}.insteadOf`, HERO_ORIGIN);
	ghStandIn(repoIds);
	mkdirSync(join(HERO, ".nosedive", "local"), { recursive: true });
	writeFileSync(join(HERO, ".nosedive", "local", "config.yaml"), `orchestrator:\n  subagents: [${ROSTER.join(", ")}]\n`);
	// katy from brij's pinned dependency (or --katy), copied out (node strips types only outside node_modules).
	const from = KATY_FROM;
	if (!existsSync(join(from, "lib", "katy", "rpc-main.ts"))) throw new Error(`no katy in ${from}: npm ci first, or give --katy a checkout of nosedive-katy`);
	cpSync(join(from, "lib"), join(KATY, "lib"), { recursive: true });
	cpSync(join(from, "package.json"), join(KATY, "package.json"));
}

/**
 * A `gh` first on the PATH of everything this runs, so no real GitHub is asked: `gh pr list --state open` answers with the
 * invented PRs (the hero's by its effort branch, a dive's by its repo and work branch), anything else with none; and
 * katy's PR watches read through `gh api`: each invented PR is open, and its comments are the watches' anchors only.
 */
function ghStandIn(repoIds: Map<string, string>) {
	const prs = [
		...Object.entries(HERO_PRS).map(([effort, pr]) => ({ repo: HERO_ORIGIN.replace(/^https:\/\/github\.com\/|\.git$/g, ""), head: effort, pr })),
		...DIVES.filter((d) => repoIds.has(d.repo)).map((d) => ({ repo: d.repo, head: d.branch, pr: d.pr })),
	];
	// gh's --jq shape of each anchor comment (katy's GH_COMMENT), keyed by the API path that lists it.
	const comments = WATCHES.flatMap((w) => {
		const [, repo, number] = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)$/.exec(w.pr) ?? [];
		if (!w.anchor || !repo) return [];
		return [{ path: `repos/${repo}/${w.anchor.scope}/${number}/comments`, line: { id: w.anchor.id, user: PILOT.name, body: `@${w.asked} could you take a look?`, url: `${w.pr}#${w.thread}`, at: "2026-01-05T09:00:00Z", reply: null } }];
	});
	const bin = join(TMP, "bin");
	mkdirSync(bin);
	const code = `#!/usr/bin/env node
const a = process.argv.slice(2), at = (f) => a[a.indexOf(f) + 1] ?? "";
const prs = ${JSON.stringify(prs)};
const comments = ${JSON.stringify(comments)};
if (a[0] === "api") {
	const path = (a.find((x) => x.startsWith("repos/")) ?? "").split("?")[0];
	const pr = /^repos\\/[^/]+\\/([^/]+)\\/pulls\\/(\\d+)$/.exec(path);
	if (pr) {
		if (!prs.some((x) => (pr[1] === x.repo || x.repo.endsWith("/" + pr[1])) && String(x.pr.number) === pr[2])) { console.error("gh: Not Found (HTTP 404)"); process.exit(1); }
		console.log(JSON.stringify({ state: "open", merged: false }));
		process.exit(0);
	}
	if (/^repos\\/[^/]+\\/[^/]+\\/(issues|pulls)\\/\\d+\\/comments$/.test(path)) {
		for (const c of comments) if (c.path === path) console.log(JSON.stringify(c.line));
		process.exit(0);
	}
	console.error("gh: the screenshots' stand-in reads only PRs and their comments"); process.exit(1);
}
if (a[0] !== "pr" || a[1] !== "list") { console.error("gh: the screenshots' stand-in only lists PRs"); process.exit(1); }
const repo = at("--repo"), head = at("--head");
const p = at("--state") === "open" ? prs.find((x) => (repo === x.repo || repo.endsWith("/" + x.repo)) && (head === x.head || head.endsWith("/" + x.head))) : undefined;
console.log(JSON.stringify(p ? [{ number: p.pr.number, title: p.pr.title, body: "", isDraft: !!p.pr.draft, url: "https://github.com/" + repo + "/pull/" + p.pr.number }] : []));
`;
	writeFileSync(join(bin, "gh"), code, { mode: 0o755 });
}

/** One katy command as katy's session in the scratch hero. */
function katy(name: string, params: Record<string, unknown>): Record<string, any> {
	const r = spawnSync(process.execPath, [join(KATY, "lib", "katy", "cli-main.ts"), name, JSON.stringify(params)], { cwd: HERO, encoding: "utf8", env: cleanEnv({ KATY_SESSION: SESSION }) });
	const res = JSON.parse(r.stdout.trim().split("\n").pop() || "{}") as Record<string, any>;
	if (!res.ok) throw new Error(`katy ${name}: ${res.error ?? r.stderr}`);
	return res;
}

// ---- brij

type Brij = { port: number; pid: number; token: string; url: string; key: string };

async function startBrij(): Promise<Brij> {
	const child = spawn(process.execPath, [join(REPO, "lib", "brij", "serve-main.ts"), "--port", "0"], {
		cwd: HERO,
		env: cleanEnv({ BRIJ_KATY_RPC: JSON.stringify([process.execPath, join(KATY, "lib", "katy", "rpc-main.ts")]) }),
		stdio: ["ignore", "pipe", "pipe"],
	});
	started.push(child);
	child.stderr!.on("data", () => undefined);
	const line = await new Promise<string>((ok, fail) => {
		const t = setTimeout(() => fail(new Error("brij didn't start in 20 s")), 20_000);
		createInterface({ input: child.stdout! }).on("line", (l) => {
			if (l.startsWith("{")) (clearTimeout(t), ok(l));
		});
		child.once("exit", (code) => fail(new Error(`brij exited (${code})`)));
	});
	const j = JSON.parse(line) as { ok: boolean; port: number; pid: number; url: string; error?: string };
	if (!j.ok) throw new Error(`brij: ${j.error}`);
	if (j.pid !== child.pid) throw new Error(`brij's pid ${j.pid} isn't the one started (${child.pid})`);
	const token = new URL(j.url).searchParams.get("t") ?? "";
	const html = (await http(j.port, "GET", "/", token)).body;
	const key = /var APPROVER = "([^"]+)"/.exec(html)?.[1];
	if (!key) throw new Error("no approver key in brij's page");
	log(`brij ${j.pid} on port ${j.port}`);
	return { port: j.port, pid: j.pid, token, url: j.url, key };
}

function http(port: number, method: string, path: string, token: string, body?: unknown): Promise<{ status: number; body: string }> {
	return new Promise((done, fail) => {
		const data = body === undefined ? undefined : JSON.stringify(body);
		const host = `localhost:${port}`;
		const headers: Record<string, string> = { host, "x-brij-token": token };
		// A write comes from brij's page: a same-origin fetch carrying its approver key.
		if (data) Object.assign(headers, { "content-type": "application/json", origin: `http://${host}`, "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors" });
		const req = request({ host: "127.0.0.1", port, method, path, headers }, (res) => {
			let text = "";
			res.on("data", (d) => (text += d));
			res.on("end", () => done({ status: res.statusCode ?? 0, body: text }));
		});
		req.on("error", fail);
		req.end(data);
	});
}

async function pilotSays(b: Brij, path: string, body: Record<string, unknown>): Promise<Record<string, any>> {
	const r = await http(b.port, "POST", path, b.token, { ...body, key: b.key });
	if (r.status >= 300) throw new Error(`${path}: ${r.status} ${r.body}`);
	return JSON.parse(r.body) as Record<string, any>;
}

// ---- the invented conversation

/** katy reads what the pilot said and marks it heard, as a katy in hook mode does. */
function heard() {
	const ids = (katy("wait", { session: SESSION, timeout: 0 }).inbound as { id: string }[]).map((m) => m.id);
	if (ids.length) katy("ack", { session: SESSION, ids });
}

async function seed(b: Brij) {
	katy("connect", { session: SESSION, harness: "claude", mode: "hook" });
	for (const name of EFFORTS) katy("effort", { new: name, pilot: PILOT.name });
	sh(HERO, "git", "switch", "-q", FOCUS);
	// Two agents at work, each in a worktree of its effort; the third idle.
	const wt = (name: string, base: string) => {
		const dir = join(TMP, "worktrees", name);
		sh(HERO, "git", "worktree", "add", "-q", "-b", name, dir, base);
		return dir;
	};
	katy("agent", { name: "wren-hale", worktree: wt("pause-hidden-tab", FOCUS), pr: "https://github.com/KnowBoss/nosedive-demo-frontend/pull/14" });
	katy("agent", { name: "ivo-park", worktree: wt("uptime-chart", "uptime-history"), pr: "https://github.com/KnowBoss/nosedive-demo-frontend/pull/12" });

	const poll = await pilotSays(b, "/api/message", { text: "Should the health page keep polling every 10 seconds while its tab is hidden?", effort: "health-page" });
	const history = await pilotSays(b, "/api/message", { text: "How far back should the uptime chart go?", effort: "uptime-history" });
	heard();
	katy("say", { session: SESSION, text: "No need: a hidden tab shows nobody anything. **wren-hale** is on it in a worktree; one call for you first.", "reply-to": poll.id, effort: "health-page" });
	katy("ask", {
		session: SESSION,
		question: "While the tab is hidden, how should the page check /health?",
		options: ["Pause until visible", "Every 60 seconds", "Every 10 seconds, as now"],
		"hint:": { 1: "No requests nobody sees; checks again the moment it shows", 2: "Keeps the tab title's status fresh", 3: "Simplest; six requests a minute per open tab" },
		recommended: "Pause until visible",
		thread: poll.thread,
		effort: "health-page",
	});
	const q = katy("ask", {
		session: SESSION,
		question: "How much history should the backend keep for the uptime chart?",
		options: ["24 hours", "7 days", "30 days"],
		"hint:": { 1: "Small, but hides last week's outage", 2: "One bar per hour fits the page", 3: "Needs a store beyond memory" },
		recommended: "7 days",
		"reply-to": history.id,
		effort: "uptime-history",
	});
	await pilotSays(b, "/api/choose", { options: q.id, choice: (q.options as { id: string; label: string }[]).find((o) => o.label === "7 days")!.id });
	heard();
	katy("say", { session: SESSION, text: "7 days it is. **ivo-park** has the chart up for review: one bar per hour, red where a check failed.", thread: history.thread, effort: "uptime-history" });
	katy("say", { session: SESSION, text: "The status badge's spec is ready to read: an SVG at `/badge.svg`, green while the last check passed, red with the time it failed.", title: "Status badge: spec ready", effort: "status-badge" });
	katy("say", { session: SESSION, text: "Good morning. 3 efforts open, 2 agents busy, 1 Decide waiting on you in **health-page**.", title: "Morning summary", effort: "main" });
	THREADS.poll = poll.thread;
	// PR watches, with a katy whose command table has watch-pr (katy-rpc 1.27.0 or later): /katy lists them under the pool.
	try {
		katy("watch-pr", { list: true });
	} catch {
		return log("this katy has no PR watches (katy-rpc 1.27.0 or later): give --katy a newer checkout for them");
	}
	const threads = { poll: poll.thread as string, history: history.thread as string };
	for (const w of WATCHES) katy("watch-pr", { url: w.pr, "katy-thread": threads[w.on], ...(w.thread ? { thread: w.thread } : {}), asked: w.asked });
	THREADS.watching = true;
}
const THREADS: { poll?: string; watching?: boolean } = {};

// ---- Chromium over the DevTools protocol

function chromium(): string {
	const named = process.env.CHROME;
	if (named) return named;
	for (const dir of (process.env.PATH ?? "").split(delimiter))
		for (const name of ["chromium", "chromium-browser", "google-chrome", "google-chrome-stable", "chrome"]) if (existsSync(join(dir, name))) return join(dir, name);
	const cache = join(homedir(), ".cache", "ms-playwright");
	const builds = existsSync(cache) ? readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => Number(b.split("-")[1]) - Number(a.split("-")[1])) : [];
	for (const d of builds) for (const sub of ["chrome-linux64/chrome", "chrome-linux/chrome"]) if (existsSync(join(cache, d, sub))) return join(cache, d, sub);
	throw new Error("no Chromium: set CHROME to a Chromium or Chrome binary");
}

class Cdp {
	private next = 0;
	private waiting = new Map<number, { ok: (v: any) => void; fail: (e: Error) => void }>();
	private ws: WebSocket;
	/** Listeners for DevTools events, by method. */
	readonly events = new Map<string, (params: any) => void>();
	constructor(ws: WebSocket) {
		this.ws = ws;
		ws.addEventListener("message", (ev) => {
			const m = JSON.parse(String(ev.data)) as { id?: number; method?: string; params?: unknown; result?: unknown; error?: { message: string } };
			if (m.method) this.events.get(m.method)?.(m.params);
			const w = m.id === undefined ? undefined : this.waiting.get(m.id);
			if (!w) return;
			this.waiting.delete(m.id!);
			if (m.error) w.fail(new Error(m.error.message));
			else w.ok(m.result);
		});
	}
	static async open(url: string): Promise<Cdp> {
		const ws = new WebSocket(url);
		await new Promise((ok, fail) => (ws.addEventListener("open", ok), ws.addEventListener("error", () => fail(new Error("DevTools didn't connect")))));
		return new Cdp(ws);
	}
	send(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<any> {
		const id = ++this.next;
		return new Promise((ok, fail) => {
			this.waiting.set(id, { ok, fail });
			this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
		});
	}
	close() {
		this.ws.close();
	}
}

/** Chromium's DevTools URL once it listens, or null when it exits first. */
async function launch(bin: string, extra: string[]): Promise<string | null> {
	const profile = mkdtempSync(join(TMP, "chrome-"));
	const child = spawn(bin, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--hide-scrollbars", "--disable-gpu", "--disable-extensions", "--force-color-profile=srgb", "--lang=en-US", ...extra, "about:blank"], { stdio: "ignore" });
	started.push(child);
	const file = join(profile, "DevToolsActivePort");
	for (let i = 0; i < 200 && !existsSync(file) && child.exitCode === null && child.signalCode === null; i++) await sleep(100);
	if (!existsSync(file)) return null;
	const [port, path] = readFileSync(file, "utf8").trim().split("\n");
	log(`chromium ${child.pid} (${bin.replace(homedir(), "~")}${extra.length ? ` ${extra.join(" ")}` : ""})`);
	return `ws://127.0.0.1:${port}${path}`;
}

async function startChromium(): Promise<Cdp> {
	const bin = chromium();
	// Where unprivileged user namespaces are off (a container, some distros), Chromium's sandbox can't start: it only
	// ever opens this brij's own localhost page, so then it runs without one, as Playwright does by default.
	const url = (await launch(bin, [])) ?? (await launch(bin, ["--no-sandbox"]));
	if (!url) throw new Error(`${bin} didn't start`);
	return Cdp.open(url);
}

async function shoot(b: Brij) {
	const cdp = await startChromium();
	const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
	const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
	const s = (method: string, params: Record<string, unknown> = {}) => cdp.send(method, params, sessionId);
	const js = async <T>(expression: string): Promise<T> => {
		const r = await s("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
		if (r.exceptionDetails) throw new Error(`page: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
		return r.result.value as T;
	};
	const until = async (what: string, expression: string, ms = 15_000) => {
		const end = Date.now() + ms;
		while (!(await js<boolean>(expression))) {
			if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
			await sleep(100);
		}
	};
	// The preview banner, and /brij's line saying which branch this brij runs, name this checkout: not for a README.
	const tidy = () => js(`document.querySelectorAll('[data-testid=preview-banner]').forEach((e) => e.remove()); document.getElementById('left').contentDocument?.querySelectorAll('[data-testid=home-previewing]').forEach((e) => e.remove()); true`);
	type Box = { x: number; y: number; width: number; height: number };
	const box = (expr: string) => js<Box>(`(() => { const r = (${expr}).getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
	const union = (...bs: Box[]): Box => {
		const x = Math.min(...bs.map((q) => q.x));
		const y = Math.min(...bs.map((q) => q.y));
		return { x, y, width: Math.max(...bs.map((q) => q.x + q.width)) - x, height: Math.max(...bs.map((q) => q.y + q.height)) - y };
	};
	const pad = (q: Box, n = 8): Box => {
		const x = Math.max(0, q.x - n);
		const y = Math.max(0, q.y - n);
		return { x, y, width: Math.min(VIEW.width - x, q.width + 2 * n), height: Math.min(VIEW.height - y, q.height + 2 * n) };
	};
	const save = async (name: string, clip?: Box) => {
		await tidy();
		await sleep(300);
		const { data } = await s("Page.captureScreenshot", { format: "png", ...(clip ? { clip: { ...clip, scale: 1 } } : {}) });
		writeFileSync(join(OUT, name), Buffer.from(data, "base64"));
		log(`saved ${name}`);
	};
	// A window tall enough for all of the left frame's page, for one shot, then back.
	const tall = async (shot: () => Promise<void>) => {
		const more = await js<number>(`${frame}.documentElement.scrollHeight - ${frame}.documentElement.clientHeight`);
		await s("Emulation.setDeviceMetricsOverride", { width: VIEW.width, height: VIEW.height + Math.max(0, more) + 16, deviceScaleFactor: VIEW.scale, mobile: false });
		await sleep(800);
		await shot();
		await s("Emulation.setDeviceMetricsOverride", { width: VIEW.width, height: VIEW.height, deviceScaleFactor: VIEW.scale, mobile: false });
		await sleep(400);
	};
	// The clip: the pilot picks katy's recommendation on the open Decide, katy answers in the thread, and the pilot opens
	// /katy, down to the PR watches. A dot stands in for the pointer, gliding to each thing before it is clicked.
	const clip = async () => {
		const W = 1280;
		const H = 720;
		await s("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
		await s("Page.navigate", { url: `http://localhost:${b.port}/?t=${b.token}` });
		await until("the chat", `!!document.querySelector('[data-testid=effort-view]') && !!${frame}`);
		// The shots above left the view on All, folded: back to the focused effort, every thread whole.
		await js(`document.querySelector('[data-testid=effort-view]').click(); true`);
		await until("the Threads menu", `!document.querySelector('[data-testid=effort-menu]').hidden`);
		await js(`[...document.querySelectorAll('[data-testid=effort-menu] .opt')].find((o) => o.innerText.trim().startsWith('${FOCUS}')).click(); true`);
		await js(`(() => { const f = document.querySelector('[data-testid=fold-all]'); if (f && f.innerText.includes('Expand')) f.click(); return true; })()`);
		await until("the open Decide", `!!document.querySelector('[data-testid=options][data-state=pending] button.rec')`);
		await js(`(() => { const st = document.createElement('style'); st.textContent = '[data-testid=preview-banner]{display:none!important} #banner:not(:has(> :not([data-testid=preview-banner]))){display:none!important} #democursor{position:fixed;z-index:99999;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;background:rgba(20,20,20,.45);border:2px solid #fff;box-shadow:0 0 0 1px rgba(0,0,0,.4);pointer-events:none;transition:left .7s ease,top .7s ease,transform .15s} #democursor.down{transform:scale(.7)}'; document.head.appendChild(st); const c = document.createElement('div'); c.id = 'democursor'; c.style.left = '${W / 2}px'; c.style.top = '${H / 2}px'; document.body.appendChild(c); return true; })()`);
		if (!(await js<boolean>(`${frame}?.location.pathname === '/brij'`))) await js(`document.getElementById('home').click(); true`);
		await until("/brij", `${frame}?.location.pathname === '/brij' && ${frame}.readyState === 'complete' && !!${frame}.querySelector('[data-testid=home-prs] [data-testid=home-pr]')`, 30_000);
		// /brij's line naming this checkout's branch: a style in the frame hides it, put back whenever the frame reloads.
		const unpreviewed = `(() => { const d = ${frame}; if (!d.getElementById('demohide')) { const st = d.createElement('style'); st.id = 'demohide'; st.textContent = '[data-testid=home-previewing]{display:none!important}'; d.head.appendChild(st); } return [...d.querySelectorAll('[data-testid=home-previewing]')].every((e) => !e.offsetParent); })()`;
		await until("/brij's preview line hidden", unpreviewed);
		await js(`document.getElementById('democursor').hidden = true; true`);
		await sleep(1500);
		await until("/brij's preview line hidden", unpreviewed);
		const poster = await s("Page.captureScreenshot", { format: "png" });
		writeFileSync(join(OUT, "flow.png"), Buffer.from(poster.data, "base64"));
		log("saved flow.png");
		await js(`document.getElementById('democursor').hidden = false; true`);
		const frames: { at: number; data: Buffer }[] = [];
		cdp.events.set("Page.screencastFrame", (p: { data: string; sessionId: number }) => {
			frames.push({ at: Date.now(), data: Buffer.from(p.data, "base64") });
			void s("Page.screencastFrameAck", { sessionId: p.sessionId });
		});
		const click = async (expr: string) => {
			const q = await box(expr);
			await js(`(() => { const c = document.getElementById('democursor'); c.style.left = '${q.x + q.width / 2}px'; c.style.top = '${q.y + q.height / 2}px'; return true; })()`);
			await sleep(900);
			await js(`(() => { const c = document.getElementById('democursor'); c.classList.add('down'); setTimeout(() => c.classList.remove('down'), 200); (${expr}).click(); return true; })()`);
		};
		await until("/brij's preview line hidden", unpreviewed);
		await s("Page.startScreencast", { format: "jpeg", quality: 70, maxWidth: W, maxHeight: H, everyNthFrame: 1 });
		await sleep(1500);
		await click(`document.querySelector('[data-testid=options][data-state=pending] button.rec')`);
		await until("the pick", `!document.querySelector('[data-testid=options][data-state=pending]')`);
		await sleep(1000);
		heard();
		katy("say", { session: SESSION, text: `Pausing it until the tab shows again. **wren-hale** has it up as PR 14${THREADS.watching ? ", and I'm watching its review thread for you" : ""}.`, thread: THREADS.poll, effort: FOCUS });
		await until("katy's answer", `document.getElementById('feed').innerText.includes('Pausing it until')`);
		await sleep(2500);
		await click(`document.getElementById('leftkaty')`);
		await until("/katy", `!!${frame}?.querySelector('[data-testid=katy-pool]')`);
		await sleep(1200);
		await js(`(() => { const w = ${frame}.querySelector('[data-testid=katy-watches]'); if (w) w.scrollIntoView({ behavior: 'smooth', block: 'start' }); return true; })()`);
		await sleep(3000);
		await s("Page.stopScreencast");
		cdp.events.delete("Page.screencastFrame");
		if (!frames.length) throw new Error("the clip got no frames");
		await encode(frames, Date.now(), join(OUT, "flow.webm"));
		log(`saved flow.webm (${frames.length} frames)`);
	};

	await s("Page.enable");
	await s("Runtime.enable");
	await s("Page.setBypassCSP", { enabled: true });
	await s("Emulation.setDeviceMetricsOverride", { width: VIEW.width, height: VIEW.height, deviceScaleFactor: VIEW.scale, mobile: false });
	await s("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
	await s("Page.navigate", { url: `http://localhost:${b.port}/?t=${b.token}` });
	const frame = `document.getElementById('left').contentDocument`;
	await until("the chat and /katy", `!!document.querySelector('[data-testid=effort-view]') && document.getElementById('feed').innerText.includes('While the tab is hidden') && !!${frame} && ${frame}.body.innerText.includes('wren-hale')`);
	// The preview banner says this brij runs a checkout, with its path, and comes back on each redraw: hidden for good.
	await js(`(() => { const st = document.createElement('style'); st.textContent = '[data-testid=preview-banner]{display:none!important} #banner:not(:has(> :not([data-testid=preview-banner]))){display:none!important}'; document.head.appendChild(st); return true; })()`);
	await sleep(800);
	mkdirSync(OUT, { recursive: true });

	// 1. The whole page: /katy on the left, the chat in the focused effort with its open Decide.
	await save("brij.png");
	// 2. /katy: katy's agents, two busy in worktrees, and the PR watches under them, in a window tall enough for both.
	if (THREADS.watching) await until("/katy's PR watches", `${frame}.querySelectorAll('[data-testid=katy-watch]').length === ${WATCHES.length}`, 20_000);
	await tall(async () => save("katy.png", await box(`document.getElementById('main')`)));
	// 3. Focus: the popover that moves katy's main checkout to another effort.
	await js(`document.getElementById('focus').click(); true`);
	await until("the focus popover", `!document.getElementById('focuspop').hidden`);
	await save("focus.png", pad(union(await box(`document.getElementById('focuspop')`), await box(`document.getElementById('focuswrap')`))));
	await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); document.getElementById('focuspop').hidden || document.getElementById('focus').click(); true`);
	// 4. The Threads picker: efforts with their New counts, and a search.
	await js(`document.querySelector('[data-testid=effort-view]').click(); true`);
	await until("the Threads menu", `!document.querySelector('[data-testid=effort-menu]').hidden`);
	await save("threads.png", pad(union(await box(`document.querySelector('[data-testid=effort-viewpick]')`), await box(`document.querySelector('[data-testid=effort-menu]')`), await box(`document.getElementById('commshead')`))));
	await js(`document.querySelector('[data-testid=effort-view]').click(); true`);
	// 5. An answered Decide: the uptime-history thread, under All.
	await js(`document.querySelector('[data-testid=effort-view]').click(); true`);
	await until("the Threads menu", `!document.querySelector('[data-testid=effort-menu]').hidden`);
	await js(`[...document.querySelectorAll('[data-testid=effort-menu] .opt')].find((o) => o.innerText.trim().startsWith('uptime-history')).click(); true`);
	await until("the uptime-history thread", `document.getElementById('feed').innerText.includes('7 days it is')`);
	await save("decide-answered.png", pad(await box(`document.getElementById('panel')`), 0));
	// 5b. Search: the box in the Comms header narrows the threads, under All, to those that mention a word, marked.
	await js(`document.querySelector('[data-testid=effort-view]').click(); true`);
	await until("the Threads menu", `!document.querySelector('[data-testid=effort-menu]').hidden`);
	await js(`[...document.querySelectorAll('[data-testid=effort-menu] .opt')].find((o) => o.innerText.trim().startsWith('All')).click(); true`);
	await js(`(() => { const q = document.getElementById('tsearch'); q.focus(); q.value = 'health'; q.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
	await until("the search's count", `!document.getElementById('tsearchn').hidden`);
	await until("the match marked in an expanded card", `!!document.querySelector('#feed .msg .text mark')`);
	// Folded, each row marks the match in its gist, or shows the words around it.
	await js(`(() => { const f = document.querySelector('[data-testid=fold-all]'); if (f && f.innerText.includes('Collapse')) f.click(); return true; })()`);
	await save("search.png", pad(await box(`document.getElementById('panel')`), 0));
	await js(`document.getElementById('tsearch').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); document.getElementById('tsearch').blur(); true`);
	// 6. /brij, Brij home: what waits on the pilot, their presence, the focus and its PR, the agents and the open PRs.
	await js(`document.getElementById('home').click(); true`);
	await until("/brij's open PRs", `!!${frame}?.querySelector('[data-testid=home-prs] [data-testid=home-pr]')`, 30_000);
	await tall(async () => save("home.png", await box(`document.getElementById('main')`)));
	if (CLIP) await clip();
	cdp.close();
}

/** ffmpeg with libvpx-vp9: `FFMPEG`, else `ffmpeg` on the PATH, else Playwright's (which has just that). */
function ffmpeg(): string {
	if (process.env.FFMPEG) return process.env.FFMPEG;
	for (const dir of (process.env.PATH ?? "").split(delimiter)) if (existsSync(join(dir, "ffmpeg"))) return join(dir, "ffmpeg");
	const cache = join(homedir(), ".cache", "ms-playwright");
	const builds = existsSync(cache) ? readdirSync(cache).filter((d) => /^ffmpeg-\d+$/.test(d)).sort((a, b) => Number(b.split("-")[1]) - Number(a.split("-")[1])) : [];
	for (const d of builds) if (existsSync(join(cache, d, "ffmpeg-linux"))) return join(cache, d, "ffmpeg-linux");
	throw new Error("no ffmpeg for --clip: set FFMPEG to one with libvpx-vp9");
}

/** Encodes JPEG frames, each shown from when it came until the next (or `end`), into a webm at `fps`. */
async function encode(frames: { at: number; data: Buffer }[], end: number, out: string, fps = 10) {
	const child = spawn(ffmpeg(), ["-y", "-loglevel", "error", "-f", "image2pipe", "-framerate", String(fps), "-c:v", "mjpeg", "-i", "pipe:0", "-c:v", "libvpx-vp9", "-crf", "42", "-b:v", "0", "-deadline", "good", "-cpu-used", "4", "-row-mt", "1", out], { stdio: ["pipe", "ignore", "pipe"] });
	let err = "";
	child.stderr!.on("data", (d) => (err += d));
	// An ffmpeg that can't start (a wrong FFMPEG) emits error, not exit: either ends the wait, so stop() still runs.
	const done = new Promise<number | null>((r) => (child.once("exit", r), child.once("error", (e) => ((err += e.message), r(null)))));
	let gone = false;
	child.once("error", () => (gone = true));
	child.stdin!.on("error", () => (gone = true));
	child.once("exit", () => (gone = true));
	let i = 0;
	for (let t = frames[0]!.at; t <= end && !gone; t += 1000 / fps) {
		while (i + 1 < frames.length && frames[i + 1]!.at <= t) i++;
		if (!child.stdin!.write(frames[i]!.data)) await Promise.race([new Promise((r) => child.stdin!.once("drain", r)), done]);
	}
	child.stdin!.end();
	if ((await done) !== 0) throw new Error(`ffmpeg failed: ${err}`);
}

// ---- run, and stop only what this started

async function stop() {
	for (const child of started.reverse()) {
		if (child.exitCode !== null || child.signalCode !== null || !child.pid) continue;
		const gone = new Promise((r) => child.once("exit", r));
		child.kill("SIGTERM");
		await Promise.race([gone, sleep(10_000)]);
		if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
		log(`stopped ${child.pid}`);
	}
	if (!KEEP) rmSync(TMP, { recursive: true, force: true });
	else log(`kept ${TMP}`);
}

try {
	scratchHero();
	const b = await startBrij();
	await seed(b);
	await shoot(b);
	log(`done: ${readdirSync(OUT).filter((f) => f.endsWith(".png")).join(", ")}`);
} catch (e) {
	console.error(`screenshots: ${(e as Error).message}`);
	process.exitCode = 1;
} finally {
	await stop();
}
