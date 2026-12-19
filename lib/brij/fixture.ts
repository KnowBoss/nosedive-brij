// brij:fixture (and `npm run fixture`): a scratch hero full of invented conversation, for testing brij by hand at scale.
//
// It never writes into a real hero: the scratch goes in a new temp dir, or in `--into <dir>`, which must be missing or an
// empty directory outside any git checkout. Inside it: `hero/` (makeHero's throwaway hero with a pilot doc, committed
// once), `origin.git` (its origin, a bare repo, where katy's efforts push their branches), `katy/` (a copy of a katy
// checkout's `lib/`, node strips types only outside node_modules) and `user/` (a NOSEDIVE_USER_DIR of its own). The
// efforts and conversation are written through katy's own commands (`effort --new`, `connect`, `tell`, `say`, `ask`, `park`, `disconnect`),
// run in this process against the scratch hero only, on a clock that starts at a fixed time: the same `--seed` and
// options give the same threads, texts, efforts and times (katy mints its own ids). It prints one line of JSON with the
// hero's path and the command that serves a scratch brij on it, on a free port.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Args, Ctx } from "nosedive-core";
import { cli } from "./cli.ts";
import { BrijError } from "./hero.ts";
import { makeHero } from "./test-hero.ts";

/** This checkout (lib/brij/fixture.ts is two folders down). */
const CHECKOUT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));

/** The pilot and katy session the invented conversation is between. */
export const PILOT = "alex-example";
export const SESSION = "fixture-session";
const PILOT_EMAIL = "alex@example.com";
const PILOT_DOC = "01a25ba0-0000-7000-8000-0000000000a1";
/** When the conversation starts: a fixed time, so a seed gives the same times on every run. */
export const START = Date.UTC(2026, 0, 5, 9, 0, 0);

/** What a fixture holds. Every count is of threads but `messages` (per thread) and `long` (the long thread's messages). */
export type FixtureOpts = {
	threads: number;
	messages: number;
	long: number;
	titled: number;
	questions: number;
	parked: number;
	special: number;
	efforts: number;
	seed: number;
};
export const DEFAULTS: FixtureOpts = { threads: 20, messages: 4, long: 0, titled: 0, questions: 0, parked: 0, special: 0, efforts: 1, seed: 1 };
const LIMITS: Record<keyof FixtureOpts, [number, number]> = { threads: [0, 5000], messages: [1, 500], long: [0, 20000], titled: [0, 5000], questions: [0, 5000], parked: [0, 5000], special: [0, 5000], efforts: [1, 50], seed: [0, 2 ** 32 - 1] };

/** The efforts threads are spread over (`--efforts <n>`): the hero itself first, then these, then `effort-<n>`. */
const EFFORT_NAMES = ["search", "uptime-history", "status-badge", "health-page", "onboarding", "billing", "docs-refresh", "perf-budget"];
export const effortNames = (n: number): string[] => Array.from({ length: n }, (_, i) => (i === 0 ? "hero" : (EFFORT_NAMES[i - 1] ?? `effort-${i}`)));

/** Messages that test rendering and escaping: markdown, HTML, emoji, scripts, long words, quotes and paths. */
export const SPECIAL = [
	"Markdown: **bold**, _italic_, `code`, ~~struck~~, a [link](https://example.com) and a list:\n\n- one\n- two\n  - nested\n\n1. first\n2. second",
	"HTML that must stay text: <script>alert('x')</script> <img src=x onerror=alert(1)> <b>not bold</b> &amp; &lt;tag&gt;",
	"A fenced block:\n\n```ts\nconst x = `template ${'$'}{value}`; // \"quotes\" and 'quotes'\nif (a < b && c > d) return;\n```",
	"Emoji and symbols: 🚀 ✅ ⚠️ 👩‍💻 🏳️‍🌈 → ← ≥ ≤ ± ∞ © ® ™ € £ ¥",
	"Other scripts: 你好，世界 · こんにちは · 안녕하세요 · Привет · مرحبا بالعالم · שלום עולם · नमस्ते",
	`A very long word: ${"supercalifragilistic".repeat(12)} and a long URL https://example.com/${"path/".repeat(30)}end`,
	"Quotes and escapes: \"double\" 'single' `back` \\backslash\\ \\n not a newline, $HOME, %PATH%, {{braces}}, ${dollar}",
	"Paths and ids: kb/01a25ba0-0000-7000-8000-000000000002.md, `README.md`, ../outside.md, 01a25ba0-0000-7000-8000-000000000001",
	"A table:\n\n| Name | Value |\n| --- | --- |\n| a \\| b | `c` |\n| <i>x</i> | 🚀 |",
	"Combining marks and wide text: é ä Z̵a̶l̷g̸o, ＦＵＬＬＷＩＤＴＨ, ½ ¾",
];

const WORDS = "the a search brij katy thread effort page agent worktree branch review proof test flaky green red bar chart badge health uptime poll tab hidden visible spec note check deploy merge rebase draft ready answer option hint question park sweep close reopen seen new decide look fyi pilot session hook queue rpc port token cookie reader markdown mermaid diagram link scroll filter match result count limit cache index query slow fast fix bug patch release version pin bump lock".split(" ");

/** mulberry32: a small seeded PRNG, the same numbers for the same seed everywhere. */
export function rng(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** One katy command the fixture runs; `$thread` / `$reply` name the thread being written and the pilot message katy answers. */
export type Step = { name: string; params: Record<string, unknown>; starts?: true; pilotSays?: true };
export type Plan = { opts: FixtureOpts; efforts: string[]; threads: { effort: string; titled: boolean; question: boolean; parked: boolean; special: boolean; long: boolean; steps: Step[] }[] };

/** The conversation a seed and options make, before anything is written: deterministic, so its digest names it. */
export function plan(opts: FixtureOpts): Plan {
	const r = rng(opts.seed);
	const int = (n: number) => Math.floor(r() * n);
	const pick = <T>(list: readonly T[]) => list[int(list.length)]!;
	const shuffled = (n: number) => {
		const out = Array.from({ length: n }, (_, i) => i);
		for (let i = n - 1; i > 0; i--) {
			const j = int(i + 1);
			[out[i], out[j]] = [out[j]!, out[i]!];
		}
		return out;
	};
	const sentence = () => {
		const words = Array.from({ length: 4 + int(14) }, () => pick(WORDS));
		const s = words.join(" ");
		return `${s[0]!.toUpperCase()}${s.slice(1)}${pick([".", ".", ".", "?", "!"])}`;
	};
	const text = () => Array.from({ length: 1 + int(4) }, sentence).join(" ");
	const efforts = effortNames(opts.efforts);
	// Which threads get what: questions and parked ones apart (katy's question in a thread unparks it), the rest at random.
	const order = shuffled(opts.threads);
	const questions = new Set(order.slice(0, opts.questions));
	const parked = new Set(order.slice(opts.questions, opts.questions + opts.parked));
	const titled = new Set(shuffled(opts.threads).slice(0, opts.titled));
	const special = new Set(shuffled(opts.threads).slice(0, opts.special));
	let specialAt = 0;
	const thread = (i: number, effort: string, count: number, kinds: { titled: boolean; question: boolean; parked: boolean; special: boolean; long: boolean }) => {
		const steps: Step[] = [];
		const say = () => (kinds.special ? SPECIAL[specialAt++ % SPECIAL.length]! : text());
		for (let m = 0; m < count; m++) {
			const first = m === 0;
			const where = first ? { effort } : { thread: "$thread" };
			if (first && kinds.titled) {
				const title = kinds.long ? "A very long thread" : `${sentence().slice(0, 50).replace(/[.?!]$/, "")} (#${i + 1})`;
				steps.push({ name: "say", params: { session: SESSION, text: say(), title, ...where }, starts: true });
			} else if ((m % 2 === 0) !== kinds.titled) {
				steps.push({ name: "tell", params: { text: say(), pilot: PILOT, ...where }, pilotSays: true, ...(first ? { starts: true as const } : {}) });
			} else {
				steps.push({ name: "say", params: { session: SESSION, text: say(), thread: "$thread", ...(steps.at(-1)?.pilotSays ? { "reply-to": "$reply" } : {}) } });
			}
		}
		if (kinds.question) {
			const options = ["Ship it as it is", "Ask for one more review", "Park it for now"];
			steps.push({ name: "ask", params: { session: SESSION, question: `${sentence().replace(/[.!]$/, "?")}`, options, "hint:": { 1: "Fastest; the tests are green", 2: "One more pair of eyes on the diff", 3: "Keep the idea, come back later" }, recommended: options[int(3)], thread: "$thread", ...(steps.at(-1)?.pilotSays ? { "reply-to": "$reply" } : {}) } });
		}
		if (kinds.parked) steps.push({ name: "park", params: { thread: "$thread", pilot: PILOT } });
		return { effort, ...kinds, steps };
	};
	const threads = Array.from({ length: opts.threads }, (_, i) => thread(i, efforts[i % efforts.length]!, opts.messages, { titled: titled.has(i), question: questions.has(i), parked: parked.has(i), special: special.has(i), long: false }));
	if (opts.long) threads.push(thread(opts.threads, efforts[0]!, opts.long, { titled: true, question: false, parked: false, special: false, long: true }));
	return { opts, efforts, threads };
}

/** A digest of a plan: the same seed and options print the same one. */
export const digest = (p: Plan) => createHash("sha256").update(JSON.stringify(p)).digest("hex").slice(0, 16);

/** The options from the action's flags: each a whole number within its limits; the counts of threads fit in `--threads`. */
export function fixtureOpts(args: Args): FixtureOpts {
	const out = { ...DEFAULTS };
	for (const key of Object.keys(DEFAULTS) as (keyof FixtureOpts)[]) {
		const v = args[key];
		if (v === undefined || v === false) continue;
		const [min, max] = LIMITS[key];
		if (typeof v !== "string" || !/^\d+$/.test(v) || Number(v) < min || Number(v) > max) throw new BrijError(`brij: --${key} takes a whole number from ${min} to ${max}, not ${String(v)}`, "invalid");
		out[key] = Number(v);
	}
	for (const key of ["titled", "questions", "parked", "special"] as const) {
		if (out[key] > out.threads) throw new BrijError(`brij: --${key} ${out[key]} is more than --threads ${out.threads}`, "invalid");
	}
	if (out.questions + out.parked > out.threads) throw new BrijError(`brij: --questions and --parked go in different threads: ${out.questions} + ${out.parked} is more than --threads ${out.threads}`, "invalid");
	return out;
}

/**
 * The env variables that point git somewhere other than its `-C` dir (`git rev-parse --local-env-vars`, and those that
 * stop or widen its search for a repo, or swap in a caller's config or hooks): a fixture run from a git hook, or under a
 * caller's GIT_DIR, must not write into the caller's repo, nor miss the checkout `--into` is in.
 */
export const GIT_ENV = ["GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_CONFIG", "GIT_CONFIG_PARAMETERS", "GIT_CONFIG_COUNT", "GIT_CONFIG_GLOBAL", "GIT_TEMPLATE_DIR", "GIT_OBJECT_DIRECTORY", "GIT_DIR", "GIT_WORK_TREE", "GIT_IMPLICIT_WORK_TREE", "GIT_GRAFT_FILE", "GIT_INDEX_FILE", "GIT_NO_REPLACE_OBJECTS", "GIT_REPLACE_REF_BASE", "GIT_PREFIX", "GIT_SHALLOW_FILE", "GIT_COMMON_DIR", "GIT_NAMESPACE", "GIT_CEILING_DIRECTORIES", "GIT_DISCOVERY_ACROSS_FILESYSTEM"];

/** `env` without GIT_ENV: what every git the fixture spawns runs with. */
export function gitEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
	const out = { ...env };
	for (const k of GIT_ENV) delete out[k];
	return out;
}

/** git in `cwd`, with gitEnv() and its messages in English (scratchRoot reads one). */
function gitIn(cwd: string, ...args: string[]): { ok: boolean; out: string; err: string } {
	const res = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8", windowsHide: true, env: { ...gitEnv(), LC_ALL: "C" } });
	return { ok: res.status === 0, out: (res.stdout ?? "").trim(), err: (res.stderr ?? "").trim() };
}

/** git in the scratch hero, or a `failed` error. */
function gitOk(cwd: string, ...args: string[]): void {
	const r = gitIn(cwd, ...args);
	if (!r.ok) throw new BrijError(`brij: git ${args.join(" ")} failed in the scratch hero: ${r.err}`, "failed", 500);
}

/**
 * Where the scratch goes: a new temp dir, else `into` when it is missing (made) or an empty directory, and in no git
 * repo (a hero's checkout or its .git included), so nothing is ever written into a real hero. Every check comes before
 * the dir is made, so a refused `--into` leaves nothing behind. It fails closed: `--into` counts as outside a repo only
 * when git says "not a git repository"; any other git error (dubious ownership, permissions, a broken config) refuses it.
 * `made`: the dir is the fixture's own (a temp dir, or an `--into` it made), so a failure removes it whole.
 */
export function scratchRoot(into?: string): { root: string; made: boolean } {
	if (into === undefined) return { root: realpathSync(mkdtempSync(join(tmpdir(), "brij-fixture-"))), made: true };
	const dir = resolve(into);
	const exists = existsSync(dir);
	if (exists) {
		if (!lstatSync(dir).isDirectory()) throw new BrijError(`brij: --into ${dir} is not a directory: name a new or empty one`, "not-empty");
		if (readdirSync(dir).length) throw new BrijError(`brij: --into ${dir} is not empty: name a new or empty one (a fixture never writes into a hero or anything else)`, "not-empty");
	} else if (!existsSync(dirname(dir))) throw new BrijError(`brij: --into ${dir}: its parent doesn't exist`, "invalid");
	// A missing dir is checked by its parent, the dir it would be made in.
	const probe = realpathSync(exists ? dir : dirname(dir));
	const shown = exists ? probe : join(probe, basename(dir));
	const repo = gitIn(probe, "rev-parse", "--git-dir");
	if (repo.ok) {
		const top = gitIn(probe, "rev-parse", "--show-toplevel");
		throw new BrijError(`brij: --into ${shown} is inside the git repo ${top.ok ? top.out : probe}: name a dir outside any repo, or leave --into out for a temp dir`, "in-repo");
	}
	if (!/not a git repository/i.test(repo.err)) throw new BrijError(`brij: --into ${shown}: git can't tell whether it is in a repo, so it is refused: ${repo.err || "git didn't run"}`, "in-repo");
	if (!exists) mkdirSync(dir);
	return { root: realpathSync(dir), made: !exists };
}

/** Whether `dir` holds katy's source: `lib/katy/commands.ts` and `rpc-main.ts`. */
const isKaty = (dir: string) => existsSync(join(dir, "lib", "katy", "commands.ts")) && existsSync(join(dir, "lib", "katy", "rpc-main.ts"));

/**
 * The katy the fixture writes with and the scratch brij runs: `--katy <dir>` (a checkout of nosedive-katy), else the
 * katy cape the hero it runs in was built from (`.nosedive/capes/manifest.json`, newest first), else brij's pinned
 * dependency in this checkout (`node_modules/nosedive-katy`).
 */
export function findKaty(cwd: string, given?: string): string {
	if (given !== undefined) {
		const dir = resolve(cwd, given);
		if (!isKaty(dir)) throw new BrijError(`brij: --katy ${dir} is not a checkout of katy (no lib/katy/commands.ts and rpc-main.ts)`, "no-katy");
		return dir;
	}
	const top = gitIn(cwd, "rev-parse", "--show-toplevel");
	if (top.ok) {
		try {
			const builds = JSON.parse(readFileSync(join(top.out, ".nosedive", "capes", "manifest.json"), "utf8")) as { shortName?: string; source?: string; repo?: string; builtAt?: string }[];
			for (const b of builds.filter((b) => b.shortName === "katy").sort((a, b) => String(b.builtAt).localeCompare(String(a.builtAt)))) {
				const d = b.source ?? (b.repo ? join(top.out, ".nosedive", "capes", "src", b.repo) : null);
				if (d && isKaty(d)) return d;
			}
		} catch {}
	}
	const pinned = join(CHECKOUT, "node_modules", "nosedive-katy");
	if (isKaty(pinned)) return pinned;
	throw new BrijError("brij: no katy to write the conversation with: give --katy <a checkout of nosedive-katy>, or run it from a checkout of brij after npm ci", "no-katy");
}

/** A free port on 127.0.0.1, for the scratch brij. */
export function freePort(): Promise<number> {
	return new Promise((ok, fail) => {
		const s = createServer();
		s.once("error", fail);
		s.listen(0, "127.0.0.1", () => {
			const port = (s.address() as { port: number }).port;
			s.close(() => ok(port));
		});
	});
}

const quote = (s: string) => (/^[A-Za-z0-9_./:=@%+-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);

type RunCommand = (name: string, params: Record<string, unknown>, env: { cwd: string; now?: () => number; env?: NodeJS.ProcessEnv }) => Promise<Record<string, any>>;

/** The env katy's commands run in: the scratch hero's and user dir only, nothing of the caller's katy session, hero or git repo. */
const SCRUB = ["NOSEDIVE_HERO", "NOSEDIVE_USER_DIR", "KATY_SESSION", "KATY_TOKEN", "KATY_STATE_PILOT", "KATY_APP_PID", "BRIJ_DETACHED", "BRIJ_KATY_RPC", "GH_TOKEN", "GITHUB_TOKEN", ...GIT_ENV];

/** Writes the plan's conversation into the scratch hero through katy's commands, on a clock from START. */
async function write(p: Plan, hero: string, user: string, katy: string): Promise<{ items: number; supportsPark: boolean }> {
	// Scrubbed before katy is imported, so nothing katy reads as it loads sees the caller's session, tokens or hero.
	const saved = Object.fromEntries(SCRUB.map((k) => [k, process.env[k]]));
	for (const k of SCRUB) delete process.env[k];
	process.env.NOSEDIVE_HERO = hero;
	process.env.NOSEDIVE_USER_DIR = user;
	let items = 0;
	let supportsPark = false;
	try {
		const mod = (await import(pathToFileURL(join(katy, "lib", "katy", "commands.ts")).href)) as { runCommand: RunCommand; BY_NAME: Map<string, unknown> };
		// A katy that mints effort roots through core's crud (`npx nosedive crud katy:effort`, lib/katy/effort-mint.ts)
		// gets katy's own offline minter instead: importing its test-crud.ts installs it, so the fixture needs no core and
		// no network. One that mints through core with no test-crud.ts is refused here, before core refuses the mint.
		const offlineMint = join(katy, "lib", "katy", "test-crud.ts");
		if (existsSync(offlineMint)) await import(pathToFileURL(offlineMint).href);
		else if (p.efforts.length > 1 && existsSync(join(katy, "lib", "katy", "effort-mint.ts"))) throw new BrijError("brij: this katy mints effort roots through core and has no lib/katy/test-crud.ts to mint them offline: give --katy <a checkout of nosedive-katy that has it>, or leave --efforts out", "unsupported");
		supportsPark = mod.BY_NAME.has("park");
		if (p.opts.parked && !supportsPark) throw new BrijError("brij: this katy predates parked threads (katy-rpc 1.26.68): give --katy <a newer checkout of nosedive-katy>, or leave --parked out", "unsupported");
		let t = START;
		const env = { cwd: hero, now: () => (t += 250), env: process.env };
		const run = async (name: string, params: Record<string, unknown>) => {
			const res = await mod.runCommand(name, params, env);
			if (!res.ok) throw new BrijError(`brij: katy:${name} failed: ${String(res.error)}`, "failed", 500);
			return res;
		};
		// The efforts, katy's own (each a branch with its root on the scratch origin), then back to the hero itself.
		for (const name of p.efforts.slice(1)) await run("effort", { new: name, pilot: PILOT });
		if (p.efforts.length > 1) gitOk(hero, "switch", "-q", "main");
		await run("connect", { session: SESSION, harness: "claude", mode: "chat" });
		for (const th of p.threads) {
			let thread = "";
			let reply = "";
			for (const step of th.steps) {
				const params = Object.fromEntries(Object.entries(step.params).map(([k, v]) => [k, v === "$thread" ? thread : v === "$reply" ? reply : v]));
				const res = await run(step.name, params);
				if (step.starts) thread = String(res.thread ?? res.id);
				if (step.pilotSays) reply = String(res.id);
				if (step.name !== "park") items++;
				t += 30_000;
			}
		}
		await run("disconnect", { session: SESSION });
	} finally {
		for (const [k, v] of Object.entries(saved)) {
			if (v === undefined) delete process.env[k];
			else process.env[k] = v;
		}
	}
	return { items, supportsPark };
}

/**
 * Makes the fixture: the scratch dir, its hero (committed once, so katy has a branch), its own user dir and katy, then
 * the conversation. Returns what the action prints.
 */
export async function makeFixture(opts: FixtureOpts, where: { cwd: string; into?: string; katy?: string; brij?: string } = { cwd: process.cwd() }): Promise<Record<string, unknown>> {
	const p = plan(opts);
	const katySource = findKaty(where.cwd, where.katy);
	const brij = where.brij ?? CHECKOUT;
	const serveMain = join(brij, "lib", "brij", "serve-main.ts");
	if (!existsSync(serveMain)) throw new BrijError(`brij: ${brij} has no lib/brij/serve-main.ts to serve the fixture with: run it from a checkout of brij`, "no-checkout");
	const { root, made } = scratchRoot(where.into);
	const hero = join(root, "hero");
	const user = join(root, "user");
	const katy = join(root, "katy");
	const origin = join(root, "origin.git");
	let items: number;
	let version: string | null;
	let port: number;
	try {
		mkdirSync(hero);
		mkdirSync(user);
		makeHero(hero, gitEnv());
		const g = (...args: string[]) => gitOk(hero, ...args);
		g("config", "user.name", "Alex Example");
		g("config", "user.email", PILOT_EMAIL);
		// The pilot's doc: katy names the pilot by it (its efforts, its state).
		writeFileSync(join(hero, "kb", `${PILOT_DOC}.md`), `---\nkind: pilot\nid: ${PILOT_DOC}\nname: ${PILOT}\ngist: "Alex Example, the fixture's pilot"\nmeta:\n  git-email: ${PILOT_EMAIL}\n---\n\n# Alex Example\n`);
		g("add", "-A");
		g("commit", "-q", "-m", "fixture: a scratch hero");
		// Its origin: a bare repo in the scratch dir, so katy's efforts (branches it fetches and pushes) stay in it.
		// A bare clone of the hero (brij itself never pushes), then fetched back as the hero's origin.
		const bare = spawnSync("git", ["clone", "-q", "--bare", hero, origin], { encoding: "utf8", env: gitEnv() });
		if (bare.status !== 0) throw new BrijError(`brij: git clone --bare failed in the scratch dir: ${bare.stderr.trim()}`, "failed", 500);
		g("remote", "add", "origin", origin);
		g("fetch", "-q", "origin");
		g("branch", "-q", "--set-upstream-to=origin/main", "main");
		cpSync(join(katySource, "lib"), join(katy, "lib"), { recursive: true });
		if (existsSync(join(katySource, "package.json"))) cpSync(join(katySource, "package.json"), join(katy, "package.json"));
		({ items } = await write(p, hero, user, katy));
		version = /RPC_VERSION = "([^"]+)"/.exec(readFileSync(join(katy, "lib", "katy", "rpc.ts"), "utf8"))?.[1] ?? null;
		port = await freePort();
	} catch (error) {
		// A fixture that failed removes only what it made: its own dir (a temp dir, or an --into it made) whole, else
		// the four things it puts in an --into dir, and nothing else in it.
		if (made) rmSync(root, { recursive: true, force: true });
		else for (const dir of [hero, user, katy, origin]) rmSync(dir, { recursive: true, force: true });
		throw error;
	}
	const rpc = join(katy, "lib", "katy", "rpc-main.ts");
	const env = { NOSEDIVE_HERO: hero, NOSEDIVE_USER_DIR: user, BRIJ_KATY_RPC: JSON.stringify([process.execPath, rpc]) };
	// `env` first, so it runs as one command in any shell (and with `exec` in front).
	const serve = ["env", ...Object.entries(env).map(([k, v]) => `${k}=${quote(v)}`), quote(process.execPath), quote(serveMain), "--port", String(port)].join(" ");
	return {
		root,
		hero,
		userDir: user,
		katy: { from: katySource, version },
		seed: opts.seed,
		digest: digest(p),
		threads: p.threads.length,
		items,
		efforts: p.efforts,
		port,
		env,
		serve,
		clean: `rm -rf ${quote(root)}`,
	};
}

/** The flags the fixture takes: one per option, `--into` and `--katy`. */
export const FLAGS: readonly string[] = [...Object.keys(DEFAULTS), "into", "katy"];

/** Past this many messages (questions included) a fixture takes over a minute to write, and brij is slow to load it: it warns. */
export const WARN_MESSAGES = 5000;
export const messageCount = (o: FixtureOpts) => o.threads * o.messages + o.long + o.questions;
export function sizeWarning(o: FixtureOpts): string | null {
	const n = messageCount(o);
	return n > WARN_MESSAGES ? `brij: fixture: ${n} messages is over ${WARN_MESSAGES}: writing takes about 45 s per 3,000, and brij loads a conversation this size slowly` : null;
}

/** `brij:fixture`: one line of JSON, as every brij action prints; a warning on stderr (and in the JSON) when it is big. */
export const fixtureAction = (args: Args, ctx: Ctx) =>
	cli(async () => {
		const opts = fixtureOpts(args);
		for (const flag of ["into", "katy"] as const) {
			if (args[flag] !== undefined && (typeof args[flag] !== "string" || !args[flag])) throw new BrijError(`brij: --${flag} takes a directory`, "invalid");
		}
		const warning = sizeWarning(opts);
		if (warning) ctx.err(warning);
		const into = args.into as string | undefined;
		const made = await makeFixture(opts, { cwd: ctx.cwd, into: into === undefined ? undefined : isAbsolute(into) ? into : resolve(ctx.cwd, into), katy: args.katy as string | undefined });
		return warning ? { ...made, warning } : made;
	}, ctx);
