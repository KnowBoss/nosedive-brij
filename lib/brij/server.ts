import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, type FSWatcher, mkdirSync, readFileSync, statSync, unlinkSync, watch, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { body, chatFeed, chatRoute, imageRoute, katyView, pruneImages, supports, toKaty } from "./chat.ts";
import { BrijError, brijDir, git, mainCheckout, pidAlive, readText, startTicks } from "./hero.ts";
import { HERO, heroKey, isHero } from "./hero-mode.ts";
import { busyTicks, isBusy, type KatyLaunch, NO_KATY_CAPE, type SwitchEvent, startKaty } from "./katy.ts";
import { brainsSection, katyClose, katyFill, katyPrefs, katyScript, katyShell, type KatySlot, page, poolSection, watchesSection } from "./page.ts";
import { orEmpty } from "./katy-layout.ts";
import { servingOf } from "./pins.ts";
import { checkoutFacts, heroFacts, heroName, heroPage, homeEffort, type HomeView, homePage, prRows, type PrRow } from "./home.ts";
import { AGENT_NAME, EFFORT_NAME, FIND_WORK_AGENTS, findWorkIdle, findWorkWho, findWorkWhy, type Pool, poolView, repoName } from "./agents.ts";
import { heroDifits } from "./difit.ts";
import { docRegistry, findVendor, resolveRead, VENDOR } from "./read.ts";
import { brainMissing, readMissing, readPage, type ReadVendor } from "./reader.ts";
import { type Brains, brainsView } from "./brains.ts";
import { threadNames } from "./thread-name.ts";
import { PR_WATCH_NEW_THREAD, PR_WATCHES, threadChoices, type Watches, watchesView, watchThreadName, watchThreadParam } from "./watches.ts";
import { APPROVAL_REVIEW, type ApprovalReview, reviewOf } from "./approval-review.ts";
import { APPROVE_WAIT, type ApproveWait, waitOf } from "./card-alerts.ts";
import { rosterFeed, watchRoster } from "./roster-live.ts";
import { type Jobs, jobsSection, readJobs, watchJobs } from "./jobs.ts";
import { migrateBridgeChat } from "./migrate.ts";
import { pilotCommands, resolvePilot } from "./pilot.ts";
import { describeTaken, freePortNear, windowsReserved } from "./port.ts";
import { deviceUi, patchUi } from "./ui.ts";
import { EFFORT_LAST_PR, type EffortsView, effortsView, heroPrStateOf, prStateFresh, prStateKey, type PrStateRead } from "./view.ts";
import { ageEfforts } from "./effort-age.ts";
import { buildDir, manifestBuilds, newestBuilds, type PinWatchOpts, watchPins } from "./pin-notice.ts";
import { type ActionThread, addedMounts, appOf, type DiscoverOpts, type Found, type HeaderCentre, type HeroRef, type Mount, OWNED, dayIn, discoverMounts, mountNosedive, guard as mountGuard, pilotZone, pushMountStore, readHeader, readMountContext, readThreadActions, resolveMountStores, serveMount, startMounts, type Started, under } from "./mount.ts";
import { setupPage } from "./store-ui.ts";

// brij:serve's server, ported from the earlier bridge cape (`bridge --serve`) with its behaviour
// kept: a token-guarded page on 127.0.0.1, on the hero's fixed port, one per hero. What changed: it
// runs on its own until `brij:stop` (no session holds it, so no claim and no exit with a parent), its machine
// names say brij (`brij_t_<port>`, `X-Brij-Token`, `.nosedive/local/brij/`), and the conversation is katy's
// (katy owns the conversation): brij runs one katy:rpc and shows and adds to the conversation through it (chat.ts),
// keeping none of it here.

/** Who holds the hero's brij: `.nosedive/local/brij/serve.json`. A dead pid is stale, and taken over. */
/**
 * `checkout` is the brij checkout it runs from: absent for a built cape (nothing to run again but itself) and in a record
 * an older brij wrote. `startTicks` is when its process started (`/proc/self/stat` field 22, Linux), so brij:restart
 * knows the pid is still this brij.
 */
export type Holder = { pid: number; port: number; since: string; version: string | null; checkout?: string; startTicks?: number };
/** A version of brij: the last commit touching the cape, as `git log -1 -- <cape>` has it. */
export type Version = { hash: string; subject: string; date: string };
export type ServeOpts = {
	cwd: string;
	/** A port; 0 picks a free one. Default: the hero's fixed brij port. */
	port?: number;
	out: (line: string) => void;
	err: (line: string) => void;
	/** How often the state is pushed again and pings go out, in ms. */
	pollMs?: number;
	/**
	 * The cape's own checkout, whose last commit touching it is brij's version (default: the hero's newest brij build's
	 * source, else the checkout this code runs from); `checkMs` is how often it looks for newer commits there (default 60 s).
	 */
	version?: { dir?: string; checkMs?: number };
	/** Where the reader's packages are installed (a directory holding `node_modules`), before the ones `vendorDirs` finds. */
	vendorDir?: string;
	/** What starts katy:rpc (default: `BRIJ_KATY_RPC`, else the nosedive brij runs in, else `nosedive` on the PATH). */
	katy?: KatyLaunch;
	/**
	 * How long after brij's last write it asks katy to save the conversation to the pilot's state ref (`katy:save-state`),
	 * in ms (default 10 s); false: never (and no restore on start either).
	 */
	syncMs?: number | false;
	/**
	 * How long a switchover may go without katy's word before brij calls it failed and frees the picker, in ms (default
	 * 15 minutes, past a katy switch's worst case under its 60 s network deadlines (about 13), and under katy's 30-minute
	 * stale record):
	 * katy's ready or failed event, if it comes later, still wins.
	 */
	switchTimeoutMs?: number;
	/**
	 * How long `/katy` reuses katy:status's answer (its brains), in ms (default 60 s): a status read is costly (seconds,
	 * and git work in katy), and brains change rarely. One read runs at a time; loads meanwhile share it. Up to ten times
	 * as old, a load still shows the kept answer and reads it again in the background.
	 */
	statusCacheMs?: number;
	/** How often, at most, a change to katy's roster files reads the pool again for /katy (default ROSTER_COALESCE_MS, 500 ms). */
	rosterMs?: number;
	/** How brij finds the hero's mounted pages (`<cape>:brij-mount`; default: runs the action); `off` mounts none. */
	mount?: DiscoverOpts & { off?: boolean; /** The clock the date change is read from (tests). */ now?: () => Date };
	/** Override of `~/.nosedive` used to discover registered thread trees (tests). */
	threadTreeHome?: string;
	/**
	 * The restart notice (pin-notice.ts): how often the trunk is fetched and its katy and brij pins compared with what runs
	 * (default every 10 minutes, the first 30 s after start); `brij` stands for the commit this brij runs (tests).
	 */
	pins?: PinWatchOpts & { brij?: string | null };
};
export type Served = {
	url: string;
	token: string;
	port: number;
	main: string;
	pid: number;
	since: string;
	version: Version | null;
	/** Registers a doc `/api/doc/<id>` may serve (an approval's dive, an overview's worktree doc), answering its URL. */
	linkDoc: ReturnType<typeof docRegistry>["link"];
	stop: (why?: string) => void;
	done: Promise<void>;
};

/** The katy-rpc version that holds the harness's permission prompts as approval cards (`approvals`, `approval-decide`). */
export const APPROVALS = [1, 26, 34] as const;

/** The katy-rpc version that hears the pilot's Close iteration (`close-iteration-request`). */
export const CLOSE_ITERATION = [1, 27, 1] as const;

/**
 * Which iteration a Close iteration asks katy to close: the focused effort's, and only the one the page showed (its
 * effort, branch and number). If the checkout moved on since (another effort, or the next iteration of this one), it is
 * refused (409 moved): never a close of an iteration the pilot didn't see.
 */
export function closeIterationAsk(b: Record<string, unknown>, efforts: EffortsView | null): { effort: string; iteration: { n: number; branch: string } } | { refused: { status: number; body: Record<string, unknown> } } {
	const effort = efforts?.mode === "effort" ? efforts.current : null;
	const iteration = effort ? efforts?.iteration ?? null : null;
	if (!effort || !iteration) return { refused: { status: 409, body: { error: "Katy's focus isn't on an iteration of an effort: there is nothing to close", code: "no-iteration" } } };
	if (typeof b.branch !== "string" || !b.branch) return { refused: { status: 400, body: { error: "say which iteration to close (its branch): reload the page", code: "invalid", reload: true } } };
	if ((b.effort !== undefined && b.effort !== effort) || b.branch !== iteration.branch || (b.iteration !== undefined && b.iteration !== iteration.n)) return { refused: { status: 409, body: { error: `Katy's focus moved to ${effort}, iteration ${iteration.n} (${iteration.branch}): look again before closing`, code: "moved" } } };
	return { effort, iteration };
}

/** The katy-rpc version whose `effort-switch` events say how a switchover goes. */
export const SWITCH_EVENTS = "1.11.0";
/** Whether katy-rpc `version` sends `effort-switch` events (1.11.0 or later, within brij's protocol major). */
export function switchEvents(version: string | null | undefined): boolean {
	const m = /^(\d+)\.(\d+)\./.exec(String(version ?? "").trim());
	if (!m) return false;
	const [major, minor] = [Number(m[1]), Number(m[2])];
	const [wantMajor, wantMinor] = SWITCH_EVENTS.split(".").map(Number) as [number, number];
	return major > wantMajor || (major === wantMajor && minor >= wantMinor);
}

/** The checkout this code runs from (lib/brij/server.ts is two folders down). */
export const CAPE_DIR = dirname(dirname(dirname(fileURLToPath(import.meta.url))));

/** The last commit touching a cape directory in its checkout; null when it isn't in one (or has no commit). */
export function capeVersion(dir: string): Version | null {
	const r = spawnSync("git", ["-C", dir, "log", "-1", "--format=%h%x00%s%x00%cI", "--", "."], { encoding: "utf8", windowsHide: true });
	const [hash, subject, date] = r.status === 0 ? r.stdout.trim().split("\0") : [];
	return hash ? { hash, subject: subject ?? "", date: date ?? "" } : null;
}
/** The commits touching a cape directory after `from` up to its checkout's HEAD, newest first; null if `from` isn't behind it. */
export function capeCommitsSince(dir: string, from: string): { hash: string; subject: string }[] | null {
	if (spawnSync("git", ["-C", dir, "merge-base", "--is-ancestor", from, "HEAD"], { windowsHide: true }).status !== 0) return null;
	const r = spawnSync("git", ["-C", dir, "log", "--format=%h%x00%s", `${from}..HEAD`, "--", "."], { encoding: "utf8", windowsHide: true });
	if (r.status !== 0) return null;
	return r.stdout.split("\n").filter(Boolean).map((l) => {
		const [hash, subject] = l.split("\0");
		return { hash: hash!, subject: subject ?? "" };
	});
}

/**
 * Where the hero's brij cape is built from: the newest brij builds `.nosedive/capes/manifest.json` records (a local cape's
 * `source`, else its clone under `.nosedive/capes/src/<repo>`), newest first. Its npm packages (the reader's) and its
 * version live there.
 */
export function capeSources(main: string): string[] {
	const dirs: string[] = [];
	for (const b of manifestBuilds(main).filter((b) => b.shortName === "brij").reverse()) {
		const d = buildDir(main, b);
		if (d && !dirs.includes(d)) dirs.push(d);
	}
	return dirs;
}

/**
 * Where the reader's npm packages may be installed (the cape build's `npm ci`): the hero's newest brij builds, then the
 * checkout this code runs from.
 */
export function vendorDirs(main: string): string[] {
	const dirs = capeSources(main);
	if (!dirs.includes(CAPE_DIR)) dirs.push(CAPE_DIR);
	return dirs;
}

export const holderFile = (main: string) => join(brijDir(main), "serve.json");
/** Brij's token, kept across starts so its link never changes: gitignored, mode 0600, never in the pilot's state. */
export const tokenFile = (main: string) => join(brijDir(main), "token");
/** The bridge's token file, read once: a hero that ran the bridge keeps its link's token. */
export const bridgeTokenFile = (main: string) => join(main, ".nosedive", "local", "bridge-token");
const TOKEN = /^[A-Za-z0-9_-]{32,}$/;

/**
 * The hero's brij token: the one in its token file (tightened to 0600), else the bridge's (`.nosedive/local/bridge-token`,
 * copied once, so open links keep working; the bridge's file is left alone), else a new one written there with 0600.
 */
export function stableToken(main: string, err: (l: string) => void = () => {}): string {
	const file = tokenFile(main);
	const kept = readText(file)?.trim() ?? "";
	if (TOKEN.test(kept)) {
		try {
			if (process.platform !== "win32" && (statSync(file).mode & 0o077) !== 0) chmodSync(file, 0o600);
		} catch {}
		return kept;
	}
	mkdirSync(brijDir(main), { recursive: true });
	const old = readText(bridgeTokenFile(main))?.trim() ?? "";
	const token = TOKEN.test(old) ? old : randomBytes(24).toString("base64url");
	if (token === old) err(`brij: took the bridge's token from ${bridgeTokenFile(main)}, so its link keeps working`);
	writeFileSync(file, `${token}\n`, { mode: 0o600 });
	try {
		chmodSync(file, 0o600);
	} catch {}
	return token;
}

export function readHolder(main: string): Holder | null {
	try {
		const h = JSON.parse(readText(holderFile(main)) ?? "") as Holder;
		return Number.isInteger(h.pid) ? h : null;
	} catch {
		return null;
	}
}

/**
 * Throws unless this process may serve the hero: no other live brij holds it. A holder record whose pid is dead is stale,
 * and taken over.
 */
export function checkHold(main: string, err: (l: string) => void = () => {}): { stale: Holder | null } {
	const holder = readHolder(main);
	if (holder && holder.pid !== process.pid && pidAlive(holder.pid))
		throw new BrijError(`brij: brij already runs for this hero (pid ${holder.pid}, port ${holder.port}, since ${holder.since}). One brij per hero: brij:status shows it, brij:stop stops it.`, "taken", 409);
	if (holder) err(`brij: taking over a stale holder record (pid ${holder.pid} is gone)`);
	return { stale: holder };
}

/**
 * Removes a stale holder record that a start which then failed took over, so it doesn't outlive the attempt: only if the
 * file still names that pid (another start may have bound since, and written its own).
 */
export function dropStale(main: string, stale: Holder | null): void {
	if (!stale || stale.pid === process.pid || readHolder(main)?.pid !== stale.pid) return;
	try {
		unlinkSync(holderFile(main));
	} catch {}
}

/**
 * The `port-taken` error for a port whose bind failed (EADDRINUSE: the actual bind is the check), naming what holds it
 * when that's known: a pid, a record naming the port, or a connection that has it as its local port.
 */
export function portTaken(main: string, port: number, why = describeTaken(main, port)): BrijError {
	return new BrijError(`brij: port ${port} is taken${why ? ` (${why})` : ""}; set another with --port <n> or brij.port in .nosedive/local/config.yaml`, "port-taken", 409);
}

/**
 * portTaken, and on Windows, when nothing names a holder, that Windows may reserve the port's range, how to check, and a
 * port that binds now. brij still doesn't move to it: the pilot's saved link names the port.
 */
export async function explainTaken(main: string, port: number, platform: NodeJS.Platform = process.platform, why = describeTaken(main, port)): Promise<BrijError> {
	if (!why && platform === "win32") why = windowsReserved(port, await freePortNear(port));
	return portTaken(main, port, why);
}

/**
 * The error a failed listen on <port> gives. A taken port (EADDRINUSE; on Windows also EACCES, which a port in a reserved
 * range gives) goes through explain; should that reject, the plain error stands. Never rejects.
 */
export async function listenFailed(
	main: string,
	port: number,
	e: NodeJS.ErrnoException,
	platform: NodeJS.Platform = process.platform,
	explain: (main: string, port: number, platform: NodeJS.Platform) => Promise<BrijError> = explainTaken,
): Promise<BrijError> {
	const plain = new BrijError(`brij: ${e.message}`, "failed", 500);
	if (e.code !== "EADDRINUSE" && !(e.code === "EACCES" && platform === "win32")) return plain;
	return explain(main, port, platform).catch(() => (e.code === "EADDRINUSE" ? portTaken(main, port, "") : plain));
}

/** The hero's fixed brij port: `brij.port` in `.nosedive/local/config.yaml` or `.nosedive/config.yaml`, else one derived from the hero's id. */
export function defaultPort(main: string): number {
	const config = readText(join(main, ".nosedive", "config.yaml"));
	for (const text of [readText(join(main, ".nosedive", "local", "config.yaml")), config]) {
		const m = text?.match(/^brij:[ \t]*\n(?:[ \t]+.*\n)*?[ \t]+port:[ \t]*(\d+)/m);
		if (m) return Number(m[1]);
	}
	// The bridge's derivation, unchanged, so a hero keeps its port and its open tabs.
	const id = config?.match(/^id:\s*(\S+)/m)?.[1] ?? main;
	return 47000 + (parseInt(createHash("sha1").update(id).digest("hex").slice(0, 6), 16) % 1000);
}

/**
 * Whether a request looks like brij's own page in a browser: an explicit same-origin fetch, with an Origin header naming
 * this host. `sameOrigin` lets header-less calls (a curl with the token) through; this doesn't. Page-only endpoints
 * (deciding, choosing) need it and the approver key.
 */
export function fromPage(req: IncomingMessage): boolean {
	const host = req.headers.host ?? "";
	return req.headers.origin === `http://${host}` && req.headers["sec-fetch-site"] === "same-origin" && ["cors", "same-origin"].includes(String(req.headers["sec-fetch-mode"] ?? ""));
}

/**
 * Whether a request may reach brij: a loopback Host (no DNS rebinding), an Origin (when sent) of that same host, and,
 * except for opening the page itself (a top-level navigation, maybe from a chat's link), a same-origin fetch.
 */
export function sameOrigin(req: IncomingMessage, navigation = false): boolean {
	const host = req.headers.host ?? "";
	const hostname = host.replace(/:\d+$/, "").toLowerCase();
	if (!["localhost", "127.0.0.1", "[::1]"].includes(hostname)) return false;
	const origin = req.headers.origin;
	if (origin !== undefined && origin !== `http://${host}`) return false;
	const site = req.headers["sec-fetch-site"];
	return navigation || site === undefined || site === "same-origin" || site === "none";
}

const eq = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Runs `stores:bind` without blocking brij, answering core's demo-data confirm with yes; a slow bind is stopped. */
function bindStore(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, timeoutMs = 120_000): Promise<{ status: number | null; out: string; err: string }> {
	return new Promise((done) => {
		const p = spawn(command, args, { cwd, env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
		let out = "", err = "";
		const t = setTimeout(() => { err += `\nstores:bind took longer than ${timeoutMs / 1000}s and was stopped`; p.kill(); }, timeoutMs);
		p.stdout.on("data", (d) => (out += d));
		p.stderr.on("data", (d) => (err += d));
		p.stdin.on("error", () => {});
		p.on("error", (e) => { clearTimeout(t); done({ status: null, out, err: e.message }); });
		p.on("close", (status) => { clearTimeout(t); done({ status, out, err }); });
		p.stdin.end("yes\n");
	});
}
const cookieOf = (req: IncomingMessage, name: string) =>
	(req.headers.cookie ?? "")
		.split(";")
		.map((c) => c.trim().split("="))
		.find(([k]) => k === name)?.[1] ?? null;

const now = () => new Date().toISOString();

/** Starts brij's server: checks the hold, records it, serves. */
export async function serve(opts: ServeOpts): Promise<Served> {
	const { out, err } = opts;
	const main = mainCheckout(opts.cwd);
	const { stale } = checkHold(main, err);
	const token = stableToken(main, err);
	// The approver key: only the page has it (in its HTML), never on disk, stdout or any API answer, so the token alone
	// (a curl) can't act as the pilot on page-only endpoints. New on every start.
	const approverKey = randomBytes(24).toString("base64url");
	// This start, and the version it runs: the page keeps both from its HTML, and asks for a reload when either differs
	// (a page from before a restart holds an old approver key).
	const boot = randomBytes(9).toString("base64url");
	// The brij checkout this server runs from, when it is one of nosedive-brij's own (a preview of a branch), not the hero's
	// cape build: `/brij` says so, and lists the brij PRs katy's agents are on as waiting on the pilot's preview.
	const brijRepo = (() => {
		const pkg = readText(join(CAPE_DIR, "package.json")) ?? "";
		if (!/"name":\s*"nosedive-brij"/.test(pkg)) return null;
		const o = git(CAPE_DIR, "remote", "get-url", "origin");
		return o.ok && o.out ? repoName(o.out) : null;
	})();
	const previewing = (): { branch: string; sha: string } | null => {
		if (!brijRepo || CAPE_DIR === main || CAPE_DIR.startsWith(join(main, ".nosedive") + "/")) return null;
		const b = git(CAPE_DIR, "rev-parse", "--abbrev-ref", "HEAD");
		const h = git(CAPE_DIR, "rev-parse", "--short", "HEAD");
		return b.ok && h.ok ? { branch: b.out, sha: h.out } : null;
	};
	// A preview (with a control in brij to restart it, since "restart brij to get it" means nothing on a preview build):
	// brij run from a checkout of a branch says "preview <branch> <sha>", its
	// version and updates are that checkout's, never the hero's pinned cape build's.
	const preview = previewing();
	// What this brij serves, read once as it starts (the code it runs doesn't change until a restart): /hero says so on the
	// brij cape when it isn't the hero's pin (#113).
	const serving = brijRepo ? servingOf(CAPE_DIR) : null;
	const pinDir = capeSources(main)[0] ?? null;
	const pinned = preview && pinDir ? capeVersion(pinDir) : null;
	const capeDir = opts.version?.dir ?? (preview ? CAPE_DIR : pinDir ?? CAPE_DIR);
	const version = capeVersion(capeDir);
	// Newer commits touching the cape in its checkout than this brij runs: restart it to get them.
	let update: { from: string; to: string; commits: { hash: string; subject: string }[]; preview?: boolean } | null = null;
	const checkUpdate = () => {
		if (!version) return;
		const cur = capeVersion(capeDir);
		if (!cur || cur.hash === version.hash || update?.to === cur.hash) return;
		const commits = capeCommitsSince(capeDir, version.hash);
		if (!commits?.length) return;
		update = { from: version.hash, to: cur.hash, commits: commits.slice(0, 20), ...(preview ? { preview: true } : {}) };
		err(`brij: update ${version.hash} to ${cur.hash}: restart brij to get it`);
		refresh();
	};
	// The katy and brij commits running, against the hero trunk's pins (pin-notice.ts): brij's is its build's at start (a
	// preview runs a checkout, not a pin, so it has none); katy's is its newest build's when brij's katy:rpc said ready.
	const brijRunning: string | null = opts.pins?.brij !== undefined ? opts.pins.brij : preview ? null : (newestBuilds(main).get("brij")?.commit ?? (git(capeDir, "rev-parse", "HEAD").out || null));
	let katyRunning: string | null = null;
	const pins = watchPins(main, () => ({ brij: brijRunning, katy: katyRunning }), (n) => {
		if (n) err(`brij: ${n.trunk} pins ${n.capes.map((c) => `${c.cape} ${c.trunk.slice(0, 7)}`).join(", ")}, not what runs: ${n.steps.join(", then ")}`);
		refresh();
	}, opts.pins);
	const since = now();
	const clients = new Set<ServerResponse>();
	let stateJson = "";
	let port = 0;
	const cookie = () => `brij_t_${port}`;

	const send = (event: string, data: unknown, to: Iterable<ServerResponse> = clients) => {
		const chunk = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
		for (const c of to) c.write(chunk);
	};
	// The conversation is katy's: one katy:rpc for brij's life, its `changed` events rebuilding the chat (chat.ts).
	const pilot = resolvePilot(main);
	// The pages capes mount (mount.ts): found once brij listens (the cape's action runs nosedive), the header centre read
	// from the first mount on start, after a save, on focus and when the pilot's date changes, never on a timer. A mount's
	// start may add mounts of its own (ctx.mounts.add): served after the discovered ones, exactly like them.
	let mounted: Found = { mounts: [], rows: [] };
	const added = addedMounts({
		own: () => mounted.mounts,
		base: () => ({ main, port, token, refresh: () => void refreshHeader() }),
		changed: () => {
			threadActionCache.clear();
			void refreshHeader().then(refresh);
		},
		err,
	});
	const allMounts = (): Mount[] => [...mounted.mounts, ...added.list()];
	let discovered = false;
	let headerCentre: HeaderCentre | null = null;
	let headerDay = "";
	const today = () => dayIn(pilotZone(pilot.doc), opts.mount?.now?.());
	// brij's katy:rpc token, read per call (set once katy starts, below): mounts run nosedive with it as KATY_TOKEN.
	let katyToken: () => string | null = () => null;
	const mountCtx = () => ({ main, timeZone: pilotZone(pilot.doc), nosedive: mountNosedive(katyToken()), onSaved: () => void refreshHeader() });
	const refreshHeader = async () => {
		// The first mount that reports a header: brij's own first (each discovered mount has one), then an added one's.
		const m = allMounts().find((x) => typeof x.mod.header === "function");
		const day = today();
		if (!m) {
			headerCentre = null;
			headerDay = day;
			return;
		}
		headerCentre = await readHeader(m, mountCtx(), err);
		headerDay = day;
		refresh();
	};
	const discovery: Promise<void> = (opts.mount?.off ? Promise.resolve({ mounts: [], rows: [] } as Found) : discoverMounts(main, { err, ...(opts.mount?.run ? { run: opts.mount.run } : {}) })).then(
		async (f) => {
			mounted = f;
			discovered = true;
			await refreshHeader();
		},
		(e) => {
			discovered = true;
			err(`brij: finding mounted pages failed: ${(e as Error).message}`);
		},
	);
	// A new day for the pilot (their zone's midnight) reads the header again; checked on the state poll that already runs, so
	// it needs no timer of its own.
	const checkDay = () => {
		if (discovered && allMounts().length && today() !== headerDay) void refreshHeader();
	};
	// The conversation crosses machines through katy's state code (katy:restore-state on start, katy:save-state after
	// brij's writes): brij holds no state-ref code of its own.
	let saveTimer: NodeJS.Timeout | null = null;
	const wrote = () => {
		if (opts.syncMs === false) return;
		if (saveTimer) clearTimeout(saveTimer);
		saveTimer = setTimeout(() => {
			saveTimer = null;
			katy.call("save-state", { reason: "brij" }).catch((e) => {
				if ((e as BrijError).code !== "no-pilot") err(`brij: katy didn't save the conversation: ${(e as Error).message}`);
			});
		}, opts.syncMs ?? 10_000);
	};
	let started = false;
	let linkState: string | null = null;
	const onReady = async () => {
		if (opts.syncMs !== false) await katy.call("restore-state", {}).catch(() => undefined);
		// The team bridge's chat, moved into katy's once (migrate.ts).
		const moved = await migrateBridgeChat(main, katy, pilot.user, err).catch((e) => {
			err(`brij: the bridge chat's migration failed, to be tried again on the next start: ${(e as Error).message}`);
			return null;
		});
		if (moved?.bridge === "done") wrote();
		feed.refresh();
		void loadEfforts();
	};
	// The efforts the chat's picker offers (katy:efforts), read once katy serves and again on katy's `effort` event.
	let efforts: EffortsView | null = null;
	// A switch katy has in flight that brij didn't start (katy's session ran katy:effort, or brij restarted mid-switch),
	// from katy:efforts: the page shows it as preparing too.
	let katySwitching: { to: string; thread?: string; since?: string } | null = null;
	let effortsTimer: NodeJS.Timeout | null = null;
	const effortsSoon = () => {
		if (effortsTimer) return;
		effortsTimer = setTimeout(() => {
			effortsTimer = null;
			void loadEfforts();
		}, 1_000);
		effortsTimer.unref();
	};
	// While katy has a switch of its own in flight, look again every few seconds: a switch that dies says nothing.
	const katyPoll = setInterval(() => {
		if (katySwitching && !stopped) void loadEfforts(true);
	}, 5_000);
	katyPoll.unref();
	const effortsBusy = busyTicks(err, "efforts polls");
	// katy:efforts is costly (seconds of git work in katy on a big hero), so one read runs at a time: an ask while one
	// runs is one more read once it ends, however many asked meanwhile (their answer may have moved since the running
	// read began); a poll tick while one runs is served by it.
	let effortsRun: Promise<void> | null = null;
	let effortsNext: Promise<void> | null = null;
	/** Reads katy's efforts, one read at a time (asks meanwhile coalesce into one more); as the poll (`poll`), a busy katy skips the tick. */
	const loadEfforts = (poll = false): Promise<void> => {
		if (!effortsRun) {
			effortsRun = readEfforts(poll).finally(() => {
				effortsRun = null;
			});
			return effortsRun;
		}
		if (poll) return effortsRun;
		effortsNext ??= effortsRun.then(() => {
			effortsNext = null;
			return loadEfforts();
		});
		return effortsNext;
	};
	// A switch katy's own session starts (katy:effort outside brij) says nothing to brij until it ends; it takes katy's
	// switch record first, so a conversation change with a record brij hasn't seen yet reads the efforts (and shows it
	// as Switching). Every other change reads none: the efforts move only on katy's `effort` and `effort-switch` events.
	const switchRecord = join(main, ".nosedive", "local", "katy", "switching.json");
	let recordSeen: number | null = null;
	const effortsOnChange = () => {
		let at: number | null = null;
		try {
			at = statSync(switchRecord).mtimeMs;
		} catch {}
		if (at === recordSeen) return;
		recordSeen = at;
		if (at !== null) effortsSoon();
	};
	// The current effort's open PR, draft or open (katy:pr, cached by katy for 5 minutes), for the Focus popover: read after
	// each efforts read from a katy at katy-rpc 1.28.17 (EFFORT_LAST_PR), one at a time; a failed read shows no state.
	// What it read is reused for PR_STATE_MS while the effort and its PR stay the same (each katy:pr call still costs
	// katy its mode and efforts reads); another effort or PR is read at once.
	let prStateRun: Promise<void> | null = null;
	let prStateRead: PrStateRead | null = null;
	const readHeroPrState = () =>
		(prStateRun ??= katy
			.call("pr", {})
			.then(
				(r) => {
					if (!efforts) return;
					prStateRead = { key: prStateKey(efforts), at: Date.now() };
					const { heroPrState: _was, ...rest } = efforts;
					const state = heroPrStateOf(r, efforts);
					efforts = state ? { ...rest, heroPrState: state } : rest;
					refresh();
				},
				() => undefined,
			)
			.finally(() => (prStateRun = null)));
	const readEfforts = async (poll: boolean) => {
		try {
			const r = await katy.call("efforts", {}, { retry: !poll });
			if (poll) effortsBusy.ok();
			const lastPr = supports(katy.link().version, ...EFFORT_LAST_PR);
			const next = ageEfforts(main, effortsView(r, lastPr));
			// The open PR's state read last stays while it is still the effort's PR, until katy:pr says again.
			const was = efforts?.heroPrState ?? null;
			const row = next.efforts.find((e) => e.name === next.current);
			efforts = was && was.effort === next.current && row?.heroPr === was.number ? { ...next, heroPrState: was } : next;
			if (lastPr && next.mode === "effort" && row?.heroPr && !prStateFresh(prStateRead, next, Date.now())) void readHeroPrState();
			const sw = r?.switching;
			katySwitching = sw && typeof sw.to === "string" ? { to: heroKey(sw.to), ...(typeof sw.thread === "string" ? { thread: sw.thread } : {}), ...(typeof sw.since === "string" ? { since: sw.since } : {}) } : null;
			// A switch katy runs on its own supersedes brij's ended one: never shown (or said) again once it is over.
			if (katySwitching && switching && switching.state !== "preparing" && katySwitching.thread !== switching.thread) setSwitching(null);
		} catch (e) {
			// Busy (katy's log lock held): this read is skipped quietly; the next poll or `effort` event reads again.
			if (!isBusy(e)) err(`brij: couldn't read katy's efforts: ${(e as Error).message}`);
			else if (poll) effortsBusy.busy();
		}
		refresh();
	};
	// The switchover the pilot's Switch started: brij never switches; katy does, in a thread
	// of its own, and says how it goes by its `effort-switch` events. Ready: the efforts are read again; failed: the page
	// says why, the picker stays where it was.
	// brij frees the picker itself when katy can't say how it ended: katy:rpc stopping mid-switch (the switch ran in it),
	// or no word for switchTimeoutMs. Either way katy's thread says how far it got.
	let switching: (SwitchEvent & { at: string }) | null = null;
	let switchTimer: NodeJS.Timeout | null = null;
	const switchTimeout = opts.switchTimeoutMs ?? 900_000;
	const setSwitching = (next: (SwitchEvent & { at: string }) | null) => {
		switching = next;
		if (switchTimer) clearTimeout(switchTimer);
		switchTimer = null;
		if (next?.state !== "preparing") return;
		const thread = next.thread;
		switchTimer = setTimeout(() => {
			if (switching?.thread !== thread || switching.state !== "preparing") return;
			endSwitch(`no word from katy in ${Math.round(switchTimeout / 1000)} s: see its thread for how far it got, then ask again`, "timeout");
		}, switchTimeout);
		switchTimer.unref();
	};
	const endSwitch = (error: string, code: string) => {
		if (switching?.state !== "preparing") return;
		setSwitching({ ...switching, state: "failed", error, code, at: now() });
		void loadEfforts();
		feed.refresh();
		refresh();
	};
	const onSwitch = (e: SwitchEvent) => {
		// Ready: the efforts are read first, so the page never shows ready with the old effort (and Switch offered again).
		if (e.state === "ready") {
			void loadEfforts().finally(() => {
				setSwitching({ ...e, at: now() });
				feed.refresh();
				refresh();
			});
			return;
		}
		setSwitching({ ...e, at: now() });
		feed.refresh();
		refresh();
	};
	// A signal before brij listens (katy:rpc is already starting) is held, then stops brij cleanly once it can: without
	// this, a SIGTERM in that window killed brij outright and could leave its katy:rpc running.
	const EARLY_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
	let earlySignal = false;
	const onEarlySignal = () => {
		earlySignal = true;
	};
	for (const s of EARLY_SIGNALS) process.on(s, onEarlySignal);
	// Approval cards (katy-rpc 1.26.34): the harness's permission prompts katy holds for the pilot, as katy's rpc last sent
	// them, shaped for the page's cards (their feat and dive linked to the reader) once the reader exists.
	let approvalCards: Record<string, unknown>[] = [];
	let shapeCard: (card: Record<string, unknown>) => Record<string, unknown> = (card) => card;
	// The pilot's approval review (katy-rpc 1.28.12), as katy last sent it with the cards: null from an older katy, so the
	// page marks no card "Katy reviewing…".
	let approvalReview: boolean | null = null;
	const approvalsView = () => ({ approvals: approvalCards.map((card) => shapeCard(card)), approvalReview });
	// Whether katy has sent the cards since a page opened (nosedive-brij#180): a page that connects then gets them even when
	// none wait, so its first list is the cards really waiting, and a later card is new to it (and notifies). Until then it
	// gets katy's own first list, as before.
	let approvalsKnown = false;
	const katy = startKaty(main, {
		launch: opts.katy,
		err,
		onApprovals: (cards, note, review) => {
			approvalsKnown = true;
			approvalCards = cards.filter((card) => card && typeof card === "object" && typeof card.id === "string");
			approvalReview = review ?? null;
			// katy's one-off word (brij restarted: the prompts waiting on its old key went back to the terminal) goes with them.
			send("approvals", { ...approvalsView(), ...(note ? { note: note.slice(0, 300) } : {}) });
		},
		onChange: () => {
			// A change in the conversation reads the efforts only when katy's session has started a switch of its own.
			effortsOnChange();
			feed.refresh();
		},
		onEffort: () => {
			void loadEfforts();
			feed.refresh();
		},
		onSwitch,
		onLink: (link) => {
			if (link.state !== "ready") endSwitch(`katy:rpc stopped mid-switch (${link.why ?? link.state}): see katy's thread for how far it got, then ask again`, "katy-gone");
			refresh();
			const back = link.state === "ready" && linkState !== "ready";
			linkState = link.state;
			if (back) {
				// The katy this katy:rpc runs: the hero's newest katy build as it starts.
				katyRunning = newestBuilds(main).get("katy")?.commit ?? null;
				void pins.recheck();
			}
			if (link.state === "ready" && !started) {
				started = true;
				void onReady();
			} else if (back) void loadEfforts(); // katy:rpc back (restarted): the efforts may have moved meanwhile.
		},
	});
	katyToken = katy.token;
	const feed = chatFeed({ katy, pilot, send: (event, data) => send(event, data), err });
	// brij's own switch while it prepares; else one katy runs without brij; else brij's last (ended) one.
	const shownSwitching = () => (switching?.state === "preparing" || !katySwitching || katySwitching.thread === switching?.thread ? switching : { thread: katySwitching.thread ?? "", to: katySwitching.to, from: null, state: "preparing" as const, at: katySwitching.since ?? now(), byKaty: true });
	// The hero brij's header names: the one katy ships from (its ready event's hero), else brij's own.
	const ownHero = heroName(main);
	/** brij's own hero, as /api/apps names it for brij's own mounts: its config's id, and its name. */
	const ownHeroRef: HeroRef = { id: readText(join(main, ".nosedive", "config.yaml"))?.match(/^id:[ \t]*(\S+)/m)?.[1] ?? "", name: ownHero };
	const shownHero = () => {
		const h = katy.link().hero;
		return { name: (h?.name || ownHero).slice(0, 200), title: h?.title ? h.title.slice(0, 400) : null };
	};
	const build = () => ({ brij: { pid: process.pid, port, since, boot, version, update, ...katyView(katy.link()), pilot: pilot.user, commands: pilotCommands(pilot), efforts, switching: shownSwitching(), hero: shownHero(), header: headerCentre, apps: allMounts().map((m) => appOf(m, ownHeroRef)), pins: pins.notice(), preview: preview ? { branch: preview.branch, sha: version?.hash ?? preview.sha, dir: CAPE_DIR, pinned: pinned?.hash ?? null } : null } });
	const refresh = () => {
		const j = JSON.stringify(build());
		if (j === stateJson) return;
		stateJson = j;
		for (const c of clients) c.write(`event: state\ndata: ${j}\n\n`);
	};

	const json = (res: ServerResponse, code: number, data: unknown) => {
		res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
		res.end(JSON.stringify(data));
	};
	const deny = (res: ServerResponse, code: number, why: string) => {
		res.writeHead(code, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
		res.end(`brij: ${why}\n`);
	};

	// ---- the reader: /read/<path> shows a hero .md file (the main checkout's), framable by brij's page only.
	const docs = docRegistry(main, { knownThread: (id) => Boolean(feed.view().threads[id]), ...(opts.threadTreeHome ? { nosediveHome: opts.threadTreeHome } : {}) });
	// An approval card's feat and dive, as katy names them ({ id, name, path }): linked to the reader (the worktree that
	// holds the doc, else the main checkout), with the dive's short id for when it isn't found.
	shapeCard = (card) => {
		const ref = (value: unknown) => {
			if (!value || typeof value !== "object") return null;
			const d = value as { id?: unknown; name?: unknown; path?: unknown };
			if (typeof d.id !== "string") return null;
			const path = typeof d.path === "string" ? d.path : "";
			const tree = path.endsWith(`/kb/${d.id}.md`) ? path.slice(0, -`/kb/${d.id}.md`.length) : "";
			const url = (tree && tree !== main ? docs.link(d.id, { source: "worktree", worktree: tree }) : null) ?? docs.link(d.id, {});
			return { id: d.id, name: typeof d.name === "string" ? d.name : null, url, short: d.id.slice(0, 8), ref: d.id };
		};
		return { ...card, feat: ref(card.feat), dive: ref(card.dive) };
	};
	// Contextual mount answers are immutable for this brij start once first requested: opening and redrawing one thread
	// never repeatedly asks capes (or repeatedly waits for one that is slow).
	const threadActionCache = new Map<string, Promise<Awaited<ReturnType<typeof readThreadActions>>>>();
	const actionsFor = (thread: ActionThread) => {
		let answer = threadActionCache.get(thread.id);
		if (!answer) {
			answer = readThreadActions(allMounts(), thread, mountCtx(), err);
			threadActionCache.set(thread.id, answer);
		}
		return answer;
	};
	const vendorSearch = () => [...(opts.vendorDir ? [opts.vendorDir] : []), ...vendorDirs(main)];
	const vendorCache = new Map<string, { mtime: number; text: string }>();
	const vendorText = (path: string) => {
		try {
			const mtime = statSync(path).mtimeMs;
			const hit = vendorCache.get(path);
			if (hit && hit.mtime === mtime) return hit.text;
			const text = readFileSync(path, "utf8");
			vendorCache.set(path, { mtime, text });
			return text;
		} catch {
			return null;
		}
	};
	const readRoute = (res: ServerResponse, url: URL, nonce: string) => {
		let rel: string;
		try {
			rel = decodeURIComponent(url.pathname.slice("/read/".length));
		} catch {
			rel = "";
		}
		const head = { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-frame-options": "SAMEORIGIN", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff" };
		// Mermaid draws inline SVG with its own <style> and style attributes, so styles stay 'unsafe-inline' (as on the
		// page); scripts are the nonce'd ones only, no 'unsafe-eval'.
		const csp = `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'none'; frame-src 'none'; object-src 'none'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'`;
		// .nosedive/local first, then the hero; kb/<id>.md (or a bare id) in another root's kb redirects there, and one
		// only in a feat worktree is shown from it (resolveRead).
		const hit = resolveRead(main, rel);
		if (hit && "redirect" in hit) {
			res.writeHead(302, { location: `/read/${hit.redirect.split("/").map(encodeURIComponent).join("/")}${url.search}`, "cache-control": "no-store" });
			return res.end();
		}
		if (!hit) {
			res.writeHead(404, { ...head, "content-security-policy": csp });
			return res.end(readMissing(rel));
		}
		const text = readText(hit.file) ?? "";
		const found = findVendor(vendorSearch());
		const src = (name: string) => (found[name] ? `/vendor/${name}?v=${encodeURIComponent(found[name]!.version)}` : null);
		const vendor: ReadVendor = { marked: src("marked.js"), purify: src("purify.js"), mermaid: src("mermaid.js") };
		res.writeHead(200, { ...head, "content-security-policy": csp });
		return res.end(readPage(nonce, rel, text, vendor, hit.source));
	};

	// Katy's agent pool for `/katy`: katy:agents over the rpc, read each time the frame loads (it reloads itself every 60 s
	// while shown), and again on a change to katy's roster files while a page is open (roster-live.ts, nosedive-brij#169).
	const readPool = async (): Promise<Pool> => {
		const link = katy.link();
		if (link.state === "missing" || link.state === "refused") return { agents: null, why: link.why ?? "brij can't reach katy" };
		try {
			const raw = await Promise.race([katy.call("agents", {}), new Promise<never>((_, no) => setTimeout(() => no(new Error("katy didn't answer in 5 s")), 5000).unref())]);
			return { agents: poolView(main, raw, docs.link), why: null, ...(typeof raw.full === "boolean" ? { full: raw.full } : {}), ...(typeof raw.limit === "string" ? { limit: raw.limit } : {}) };
		} catch (e) {
			return { agents: null, why: `brij couldn't read it from katy (${(e as Error).message})` };
		}
	};
	// The live pool: a `roster` event with the pool section's HTML, which brij's page hands to /katy to redraw in place. Only
	// a pool katy answered is sent: a failed read leaves the pool shown as it is.
	const rosterLive = rosterFeed<Pool>({
		read: async () => {
			const pool = await readPool();
			if (!pool.agents) throw new Error(pool.why);
			return pool;
		},
		send: (pool) => send("roster", { html: poolSection(pool, Date.now(), katy.link().state === "ready") }),
		wanted: () => clients.size > 0 && katy.link().state === "ready",
		...(opts.rosterMs !== undefined ? { ms: opts.rosterMs } : {}),
	});
	// katydid's jobs for `/katy` (jobs.ts): read from katydid's job files in the hero each time the frame loads, and pushed
	// as a `jobs` event with the section's HTML on a change to that folder while a page is open, coalesced as the roster's
	// is. It needs no katy: the files are katydid's, and a hero katydid doesn't run for reads "katydid not running here".
	const jobNames = () => threadNames(feed.view());
	// Each section says when its read began (data-read), so /katy never draws one older than the one it shows; kept out of
	// the feed's value, which it compares to send only a change. The feed reads one at a time.
	let jobsReadAt = 0;
	const jobsLive = rosterFeed<Jobs>({
		read: () => {
			jobsReadAt = Date.now();
			return readJobs(main);
		},
		send: (jobs) => send("jobs", { html: jobsSection(jobs, Date.now(), jobNames(), jobsReadAt) }),
		wanted: () => clients.size > 0,
		...(opts.rosterMs !== undefined ? { ms: opts.rosterMs } : {}),
	});
	// katy's brains for `/katy` (nosedive-brij#65): katy:status's `brains`, read with the pool; brij never reads a brain
	// file. No katy: no section; an older katy (no `brains`): a note.
	const katyTimeout = (what: string) => new Promise<never>((_, no) => setTimeout(() => no(new Error(`katy didn't answer ${what} in 5 s`)), 5000).unref());
	// katy:status is costly (seconds of git work in katy on a big hero), so its answer is kept for statusCacheMs and one
	// read runs at a time: a load while one runs waits on it (up to the 5 s timeout), and a read that outlasts a load's
	// timeout still fills the cache for the next load. A failed read isn't kept. Past statusCacheMs, a load shows the kept
	// answer still and reads again in the background for the next (nosedive-brij#164): /katy reloads itself every 60 s,
	// so a kept answer as old as the reload made every other reload, and a click after a minute, wait on katy:status.
	// Only a kept answer older than ten times statusCacheMs is waited on again.
	const statusCacheMs = opts.statusCacheMs ?? 60_000;
	const statusStaleMs = statusCacheMs * 10;
	let brainsKept: { at: number; brains: Brains } | null = null;
	let brainsRead: Promise<Brains> | null = null;
	const readStatus = (): Promise<Brains> =>
		(brainsRead ??= katy
			.call("status", {})
			.then((raw) => {
				const brains = brainsView(raw);
				brainsKept = { at: Date.now(), brains };
				return brains;
			})
			.finally(() => {
				brainsRead = null;
			}));
	const readBrains = async (): Promise<Brains | null> => {
		const link = katy.link();
		if (link.state === "missing" || link.state === "refused") return null;
		const age = brainsKept ? Date.now() - brainsKept.at : Infinity;
		if (age < statusCacheMs) return brainsKept!.brains;
		if (age < statusStaleMs) {
			readStatus().catch(() => undefined);
			return brainsKept!.brains;
		}
		try {
			return await Promise.race([readStatus(), katyTimeout("katy:status")]);
		} catch (e) {
			return { rows: null, why: `brij couldn't read them from katy (${(e as Error).message})` };
		}
	};
	// katy's PR watches for `/katy` (nosedive-katy#247): `katy:watch-pr --list`, read with the pool. Only from a katy that
	// has it (katy-rpc 1.27.0): no katy, or an older one, no section.
	const readWatches = async (): Promise<Watches | null> => {
		const link = katy.link();
		if (link.state !== "ready" || !supports(link.version, ...PR_WATCHES)) return null;
		try {
			const raw = await Promise.race([katy.call("watch-pr", { list: true }), katyTimeout("katy:watch-pr")]);
			return { rows: watchesView(raw), why: null };
		} catch (e) {
			return { rows: null, why: `brij couldn't read them from katy (${(e as Error).message})` };
		}
	};
	// The pilot's approval review for `/katy` (nosedive-katy#292): `katy:approval-review`, read with the PR watches. Only
	// from a katy that has it (katy-rpc 1.28.12): no katy, an older one, or a failed read, no toggle.
	const readApprovalReview = async (): Promise<ApprovalReview> => {
		const link = katy.link();
		if (link.state !== "ready" || !supports(link.version, ...APPROVAL_REVIEW)) return null;
		try {
			return reviewOf(await Promise.race([katy.call("approval-review", {}), katyTimeout("katy:approval-review")]));
		} catch (e) {
			err(`brij: /katy couldn't read katy's approval review: ${(e as Error).message}`);
			return null;
		}
	};
	// The approve wait for `/katy` (nosedive-brij#180): `katy:approve-wait`, read with the PR watches. Only from a katy that
	// has it (katy-rpc 1.28.19): no katy, an older one, or a failed read, no wait row (the sound and notifications still show).
	const readApproveWait = async (): Promise<ApproveWait> => {
		const link = katy.link();
		if (link.state !== "ready" || !supports(link.version, ...APPROVE_WAIT)) return null;
		try {
			return waitOf(await Promise.race([katy.call("approve-wait", {}), katyTimeout("katy:approve-wait")]));
		} catch (e) {
			err(`brij: /katy couldn't read katy's approve wait: ${(e as Error).message}`);
			return null;
		}
	};
	/** `/katy/brain/<key>`: one brain, read-only, from `katy:brain <brain>`, rendered as the reader renders a doc. */
	const brainRoute = async (res: ServerResponse, url: URL, nonce: string) => {
		let key = "";
		try {
			key = decodeURIComponent(url.pathname.slice("/katy/brain/".length));
		} catch {}
		const head = { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-frame-options": "SAMEORIGIN", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff" };
		const csp = `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'none'; frame-src 'none'; object-src 'none'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'`;
		const missing = (code: number, why: string) => {
			res.writeHead(code, { ...head, "content-security-policy": csp });
			return res.end(brainMissing(key, why));
		};
		if (!key) return missing(404, "no brain named");
		const link = katy.link();
		if (link.state === "missing" || link.state === "refused") return missing(503, link.why ?? "brij can't reach katy");
		let r: Record<string, unknown>;
		try {
			// `brain`, never `key`: an rpc's `key` is the call's idempotency key. A bad one is katy's `no-brain`, a 404.
			r = await Promise.race([katy.call("brain", { brain: key }), katyTimeout("katy:brain")]);
		} catch (e) {
			const b = e as BrijError;
			return b.code === "no-brain" ? missing(404, "katy keeps no brain by that key") : missing(502, `brij couldn't read it from katy (${b.message})`);
		}
		const found = findVendor(vendorSearch());
		const src = (name: string) => (found[name] ? `/vendor/${name}?v=${encodeURIComponent(found[name]!.version)}` : null);
		const label = typeof r.effort === "string" && r.effort ? r.effort : key;
		res.writeHead(200, { ...head, "content-security-policy": csp });
		return res.end(readPage(nonce, "BRAIN.md", typeof r.text === "string" ? r.text : "", { marked: src("marked.js"), purify: src("purify.js"), mermaid: src("mermaid.js") }, `brain ${label}`, label));
	};

	// katy's open PRs for `/brij` (katy:pr --list asks gh or az for each, so it can be slow): kept for 5 minutes (katy's own
	// PR cache's age), read again in the background, and waited on at most 4 s; until the first read ends, `/brij` says katy
	// is reading them.
	let prs: { at: number; rows: PrRow[] | null; why: string | null } | null = null;
	let prsLoading: Promise<void> | null = null;
	const loadPrs = () =>
		(prsLoading ??= katy
			.call("pr", { list: true })
			.then(
				(r) => void (prs = { at: Date.now(), rows: prRows(r), why: null }),
				(e) => void (prs = { at: Date.now(), rows: null, why: `brij couldn't read them from katy (${(e as Error).message})` }),
			)
			.finally(() => (prsLoading = null)));
	const readPrs = async () => {
		if (!prs || Date.now() - prs.at > 300_000) {
			const p = loadPrs();
			if (!prs) await Promise.race([p, new Promise((ok) => setTimeout(ok, 4000).unref())]);
		}
		return prs ?? { at: 0, rows: null, why: "katy is reading the open PRs: they show on the next reload" };
	};
	/** `/brij`'s data: katy's where it serves brij, else brij's own (the checkout's branch and worktrees); difits are brij's own. */
	const readHome = async (): Promise<HomeView> => {
		const link = katy.link();
		const view = katyView(link);
		const serving = link.state === "ready";
		const k = view.katy as Record<string, string> | null;
		const home: HomeView = {
			katy: { serving, why: serving ? null : link.why ?? (link.state === "starting" ? "brij is starting katy:rpc" : "brij can't reach katy"), state: k?.state ?? null, session: k?.session ?? null, harness: k?.harness ?? null, since: k?.since ?? null },
			presence: view.presence ? { presence: view.presence.presence, since: view.presence.since, by: view.presence.by, ...(view.presence.labels ? { labels: view.presence.labels } : {}) } : null,
			effort: null,
			decisions: [],
			agents: null,
			agentsWhy: null,
			prs: null,
			prsWhy: null,
			checkout: checkoutFacts(main),
			diffs: [],
			diffsWhy: process.platform === "linux" ? null : "brij finds running difits through /proc, which this system lacks: katy:agent --difit would name them",
			previews: [],
			previewing: previewing(),
			mounts: [...mounted.rows, ...added.list().map((m) => ({ cape: m.cape, path: m.path, title: m.title, version: m.version, commit: null, refused: null, hero: m.hero ?? null }))],
		};
		const [pool, pr] = serving ? await Promise.all([readPool(), readPrs()]) : [{ agents: null, why: "katy is not here" } as Pool, null];
		const agents = pool.agents ?? [];
		const branchOf = new Map(home.checkout.worktrees.map((w) => [w.path, w.branch]));
		for (const d of heroDifits(main, [...home.checkout.worktrees.map((w) => w.path), ...agents.flatMap((a) => (a.worktree ? [a.worktree] : []))])) {
			const a = agents.find((x) => x.worktree && (d.cwd === x.worktree || d.cwd.startsWith(x.worktree + "/")));
			home.diffs.push({ url: `http://localhost:${d.port}/`, port: d.port, worktree: d.cwd, branch: branchOf.get(d.cwd) ?? a?.branch ?? null, compares: d.args.join(" ") || "HEAD", agent: a?.name ?? null, feat: a?.feat ? { name: a.feat.name, href: a.feat.href } : null });
		}
		// The Decides: katy's word while it serves brij, else the last read marked stale, or unknown: never a bare 0 (brij#119).
		const chat = feed.view();
		const readAt = feed.readAt();
		home.decisions = readAt ? chat.decisions.map((d) => ({ thread: d.thread, title: d.title ?? null, text: d.text, at: d.at, effort: chat.threads[d.thread]?.effort ?? null })) : [];
		if (serving || link.why !== NO_KATY_CAPE) home.decidesFrom = !readAt ? { state: "unknown" } : serving ? { state: "live" } : { state: "stale", at: readAt };
		if (!serving || !pr) return home;
		home.previews = brijRepo ? agents.flatMap((a) => (a.pr && a.pr.includes(`/${brijRepo}/pull/`) ? [{ agent: a.name, pr: a.pr, branch: a.branch }] : [])) : [];
		home.agents = pool.agents;
		home.agentsWhy = pool.why;
		home.prs = pr.rows;
		home.prsWhy = pr.why;
		if (efforts) {
			const origin = git(main, "remote", "get-url", "origin");
			home.effort = homeEffort(efforts, origin.ok ? origin.out : null, pr.rows);
		}
		return home;
	};

	const handle = async (req: IncomingMessage, res: ServerResponse) => {
		const url = new URL(req.url ?? "/", "http://localhost");
		const reading = url.pathname.startsWith("/read/");
		// The home view is /brij, named after the app; /home (its first name) and /bridge (the name first asked for) go
		// there, the token (if any) along.
		if (req.method === "GET" && (url.pathname === "/bridge" || url.pathname === "/home")) {
			if (!sameOrigin(req, true)) return deny(res, 403, "requests from other origins are refused");
			res.writeHead(302, { location: `/brij${url.search}`, "cache-control": "no-store", "referrer-policy": "no-referrer" });
			return res.end();
		}
		// A cape's mounted page (mount.ts): known once the hero's mounts are found, so a path brij doesn't own waits for that.
		if (!discovered && !OWNED.some((o) => o !== "/" && (url.pathname === o || url.pathname.startsWith(`${o}/`)))) await discovery;
		const hit = under(allMounts(), url.pathname);
		const brainGet = url.pathname.startsWith("/katy/brain/");
		const pageGet = req.method === "GET" && (url.pathname === "/" || url.pathname === "/katy" || brainGet || url.pathname === "/brij" || url.pathname === "/hero" || url.pathname === "/stores/setup" || reading || Boolean(hit));
		if (!sameOrigin(req, pageGet)) return deny(res, 403, "requests from other origins are refused");
		const given = url.searchParams.get("t") ?? (req.headers["x-brij-token"] as string | undefined) ?? cookieOf(req, cookie());
		const ok = Boolean(given && eq(given, token));
		if (pageGet) {
			if (!ok) {
				res.writeHead(401, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
				return res.end("<!doctype html><title>Brij</title><p>Brij: open the link <code>brij:serve</code> or <code>brij:status</code> prints; it carries this server's token.</p>");
			}
			if (url.searchParams.has("t")) {
				url.searchParams.delete("t");
				const back = hit ? `${url.pathname}${url.searchParams.size ? `?${url.searchParams}` : ""}` : url.pathname;
				res.writeHead(302, { "set-cookie": `${cookie()}=${token}; HttpOnly; SameSite=Lax; Path=/`, location: back, "cache-control": "no-store", "referrer-policy": "no-referrer" });
				return res.end();
			}
			if (hit) return serveMount(req, res, url, hit, mountCtx(), err);
			if (url.pathname === "/stores/setup") {
				// One app by its mount path (`?app=/dash`): an added mount of the same cape may serve another hero.
				await discovery;
				const mount = allMounts().find((m) => m.path === url.searchParams.get("app") && m.stores?.length);
				if (!mount) return deny(res, 404, "no mounted app with stores at that path");
				const sn = randomBytes(16).toString("base64");
				res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-frame-options": "SAMEORIGIN", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff", "content-security-policy": `default-src 'none'; script-src 'nonce-${sn}'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'` });
				return res.end(setupPage(mount, sn));
			}
			if (url.pathname === "/katy") {
				// The left frame's default: framable by this origin only (brij's page), and standalone too.
				// Its one script (Hire, Fire, the reload) carries this response's nonce; it posts nothing itself (brij's page does).
				const kn = randomBytes(16).toString("base64");
				res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-frame-options": "SAMEORIGIN", "referrer-policy": "no-referrer", "content-security-policy": `default-src 'none'; script-src 'nonce-${kn}'; style-src 'unsafe-inline'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'` });
				// Streamed (nosedive-brij#164): the top and a placeholder per section go out at once, so the frame paints the
				// moment it navigates; the pool (katy:agents), Preferences, the PR watches and the brains (katy:status, the
				// slow one) are read in parallel, each section sent as its read ends into its pane (nosedive-brij#192). The
				// page's script, which wires the pool's, Preferences' and the watches' controls, follows once those three are
				// in, so they never sit there dead while katy:status runs.
				res.write(katyShell(kn, katyView(katy.link()).katy));
				const section = async (key: KatySlot): Promise<string> => {
					switch (key) {
						case "pool":
							return poolSection(await readPool(), Date.now(), katy.link().state === "ready");
						case "jobs": {
							const read = Date.now();
							return jobsSection(await readJobs(main), Date.now(), jobNames(), read);
						}
						case "prefs":
							// Preferences (nosedive-brij#192): katy's settings (the review toggle, the approve wait) under Approval
							// cards, this browser's (the new cards' sound and notifications, nosedive-brij#180) under This browser.
							return katyPrefs(...(await Promise.all([readApprovalReview(), readApproveWait()])));
						case "watches": {
							const watches = await readWatches();
							const chat = feed.view();
							const names = watches ? threadNames(chat) : {};
							return orEmpty("watches", watchesSection(watches, watches ? threadChoices(chat.threads, names) : [], Date.now(), names, supports(katy.link().version, ...PR_WATCH_NEW_THREAD)));
						}
						case "brains": {
							const brains = await readBrains();
							const kept = brainsKept;
							// A kept answer past statusCacheMs (read again in the background) says how old it is.
							const stale = kept && brains === kept.brains && Date.now() - kept.at >= statusCacheMs ? kept.at : null;
							return orEmpty("brains", brainsSection(brains, Date.now(), stale));
						}
						default:
							return key satisfies never;
					}
				};
				const fill = (key: KatySlot) =>
					section(key)
						.catch((e) => {
							err(`brij: /katy couldn't show its ${key}: ${(e as Error).message}`);
							return `<section><p class="mute">brij couldn't show this section: see brij's log.</p></section>`;
						})
						.then((html) => void (res.destroyed || res.write(katyFill(kn, key, html))));
				const brains = fill("brains");
				await Promise.all([fill("pool"), fill("jobs"), fill("prefs"), fill("watches")]);
				if (!res.destroyed) res.write(katyScript(kn));
				await brains;
				return res.end(katyClose());
			}
			if (url.pathname === "/brij" || url.pathname === "/hero") {
				// The header's two views, framable by brij's page only, standalone too. /home reloads its
				// content in place (a same-origin fetch of itself); /hero loads the reader's scripts to render KATY.md.
				const vn = randomBytes(16).toString("base64");
				res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-frame-options": "SAMEORIGIN", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff", "content-security-policy": `default-src 'none'; script-src 'nonce-${vn}'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'` });
				if (url.pathname === "/brij") return res.end(homePage(await readHome(), Date.now(), vn));
				const found = findVendor(vendorSearch());
				const src = (name: string) => (found[name] ? `/vendor/${name}?v=${encodeURIComponent(found[name]!.version)}` : null);
				return res.end(heroPage(heroFacts(main, efforts, { serving }), vn, { marked: src("marked.js"), purify: src("purify.js") }));
			}
			const nonce = randomBytes(16).toString("base64");
			if (reading) return readRoute(res, url, nonce);
			if (brainGet) return brainRoute(res, url, nonce);
			// The page frames whatever URL the pilot picks and is framed by nothing.
			res.writeHead(200, {
				"content-type": "text/html; charset=utf-8",
				"cache-control": "no-store",
				"x-frame-options": "DENY",
				"referrer-policy": "no-referrer",
				"content-security-policy": `default-src 'self'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-src 'self' http: https:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
			});
			return res.end(page(nonce, approverKey, { boot, version: version?.hash ?? "", hero: main, heroName: shownHero().name }));
		}
		if (url.pathname === "/favicon.ico") {
			res.writeHead(204);
			return res.end();
		}
		if (!ok) return deny(res, 401, "this needs brij's token");
		if (hit) {
			// The one guard before a module sees a write: the page key, and katy's Stop.
			const refused = mountGuard(req, hit.mount, katyView(katy.link()).presence?.presence ?? null);
			if (refused) return json(res, refused.status, { error: refused.error });
			return serveMount(req, res, url, hit, mountCtx(), err);
		}
		if (req.method === "GET" && url.pathname === "/api/header") {
			// The header's centre, read again: the page asks when its window regains focus.
			await refreshHeader();
			return json(res, 200, { header: headerCentre });
		}
		if (req.method === "GET" && url.pathname === "/api/apps") {
			// Every mount brij serves, its own and those a mount's start added: where each is, and for which hero.
			await discovery;
			return json(res, 200, allMounts().map((m) => appOf(m, ownHeroRef)));
		}
		if (req.method === "GET" && url.pathname === "/api/context") {
			await discovery;
			let href = url.searchParams.get("href") ?? "";
			// The pane accepts a same-origin absolute URL too. Give a mount the path form it owns; another origin remains
			// outside this brij and readMountContext returns null.
			try {
				const origin = `http://${String(req.headers.host ?? "localhost")}`;
				const parsed = new URL(href, origin);
				if (parsed.origin === origin) href = `${parsed.pathname}${parsed.search}${parsed.hash}`;
			} catch {}
			return json(res, 200, { context: await readMountContext(allMounts(), href, mountCtx(), err) });
		}
		const threadActions = req.method === "GET" ? url.pathname.match(/^\/api\/thread-actions\/([A-Za-z0-9_.:-]{1,80})$/) : null;
		if (threadActions) {
			await discovery;
			const id = threadActions[1]!;
			const held = feed.view().threads[id];
			if (!held || held.state !== "open") return deny(res, 404, "no such open thread");
			const thread: ActionThread = { id, title: held.title ?? id, effort: held.effort ?? null, feat: held.feat?.id ?? null };
			return json(res, 200, { actions: await actionsFor(thread) });
		}
		const vend = req.method === "GET" ? url.pathname.match(/^\/vendor\/([a-z]+\.js)$/) : null;
		if (vend) {
			// The reader's packages, from the cape's node_modules (never a CDN); versioned URLs, so cached for good.
			const f = VENDOR[vend[1]!] ? findVendor(vendorSearch())[vend[1]!] : undefined;
			const body = f ? vendorText(f.path) : null;
			if (!body) return deny(res, 404, "the reader's packages aren't installed here: run npx -y nosedive@dev seed");
			res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "private, max-age=31536000, immutable", "x-content-type-options": "nosniff" });
			return res.end(body);
		}
		const doc = url.pathname.match(/^\/api\/doc\/([0-9a-f-]{36})$/);
		if (doc && req.method === "GET") {
			// A doc a view registered, or a kb doc in a registered tree belonging to the named known katy thread.
			const thread = url.searchParams.get("thread");
			const text = thread ? docs.threadText(doc[1]!, thread) : docs.text(doc[1]!);
			if (!text) return deny(res, 404, "no such doc in the open work");
			res.writeHead(200, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'" });
			return res.end(text);
		}
		if (req.method === "GET" && url.pathname === "/api/state") {
			if (!stateJson) refresh();
			return json(res, 200, { ...JSON.parse(stateJson), ...feed.view() });
		}
		if (req.method === "GET" && url.pathname === "/api/events") {
			res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
			res.write("retry: 2000\n\n");
			// The first page open: katy sends the cards afresh (its `hello` with approvals), so wait for that list.
			if (clients.size === 0) approvalsKnown = false;
			clients.add(res);
			katy.setShowing(true);
			// A page that (re)loads reads katy's efforts again: a failed first read, or a switch katy ran meanwhile, shows.
			if (katy.link().state === "ready") effortsSoon();
			req.on("close", () => {
				clients.delete(res);
				katy.setShowing(clients.size > 0);
			});
			if (!stateJson) refresh();
			res.write(`event: state\ndata: ${stateJson}\n\n`);
			if (feed.json()) res.write(`event: messages\ndata: ${feed.json()}\n\n`);
			if (approvalCards.length || approvalsKnown) res.write(`event: approvals\ndata: ${JSON.stringify(approvalsView())}\n\n`);
			return;
		}
		if (req.method === "GET" && url.pathname === "/api/ui") {
			try {
				return json(res, 200, deviceUi(main, url.searchParams.get("device") ?? ""));
			} catch (e) {
				return json(res, 400, { error: (e as Error).message });
			}
		}
		if (await imageRoute(main, req, res, url, json)) return;
		if (req.method !== "POST" || !url.pathname.startsWith("/api/")) return deny(res, 404, "no such endpoint");
		let b: Record<string, unknown>;
		try {
			b = await body(req);
		} catch (e) {
			return json(res, (e as BrijError).status ?? 400, { error: (e as Error).message });
		}
		if (url.pathname === "/api/stores/bind" || url.pathname === "/api/stores/push") {
			await discovery;
			// The app by its mount path, as /api/apps lists it: an added mount of the same cape may serve another hero.
			const name = typeof b.store === "string" ? b.store : "";
			const mount = allMounts().find((m) => m.path === b.app && m.stores?.some((s) => s.name === name));
			if (!mount) return json(res, 404, { error: "no mounted app at that path declares that store" });
			const cape = mount.manifest?.shortName ?? mount.cape;
			// Push comes from brij's page (its approver key), bind from the setup page (the mount's page key).
			const expectedKey = url.pathname === "/api/stores/push" ? approverKey : mount.pageKey;
			const pageOnly = fromPage(req) && eq(typeof b.key === "string" ? b.key.slice(0, 200) : "", expectedKey);
			if (!pageOnly) return json(res, 403, { error: "only brij's own pages can change a store: reload the page" });
			try {
				if (url.pathname === "/api/stores/push") {
					const outcome = await pushMountStore(mount, name, mount.main ?? main, refresh);
					return json(res, outcome.code === 0 || outcome.code === 10 ? 200 : 409, { outcome });
				}
				const repo = typeof b.repo === "string" ? b.repo.trim().slice(0, 200) : "";
				if (!repo || repo.startsWith("-") || /[\r\n\0]/.test(repo)) return json(res, 400, { error: "name the repository to create or pick" });
				const before = mount.stores?.find((s) => s.name === name);
				const demoDir = before?.mode === "demo" ? before.dir : null;
				const launch = mountNosedive(null);
				const args = [...launch.args, "stores:bind", `${cape}/${name}`, repo, ...(b.create === true ? ["--create"] : [])];
				// The setup page names where demo data stays before the pilot binds, so its Bind answers core's confirm.
				const run = await bindStore(launch.command, args, mount.main ?? main, { ...process.env, ...(launch.env ?? {}), NOSEDIVE_HERO: mount.main ?? main });
				if (run.status !== 0) return json(res, 409, { error: (run.err || run.out || `stores:bind exited ${run.status}`).trim().split(/\r?\n/).pop() });
				resolveMountStores(mount, mount.main ?? main);
				const row = mounted.rows.find((candidate) => candidate.path === mount.path && !candidate.refused);
				if (row) { row.demo = mount.stores?.some((s) => s.mode === "demo") ?? false; row.forcedDemo = mount.stores?.some((s) => s.forced) ?? false; }
				refresh();
				return json(res, 200, { message: `Bound ${cape}/${name} to ${repo}.${demoDir ? ` Demo data stays at ${demoDir} and was not copied.` : ""}` });
			} catch (e) {
				return json(res, 409, { error: (e as Error).message });
			}
		}
		if (url.pathname === "/api/ui") {
			// This device's UI state (ui.ts): a patch merged in; brij's own, never the state ref's.
			try {
				return json(res, 200, patchUi(main, String(b.device ?? ""), b));
			} catch (e) {
				return json(res, 400, { error: (e as Error).message });
			}
		}
		const pageOnly = fromPage(req) && eq(typeof b.key === "string" ? b.key.slice(0, 200) : "", approverKey);
		if (url.pathname === "/api/effort-switch") {
			// The picker's Switch: a request to katy, never a switch of brij's own. Katy answers with the thread it opened.
			// The pilot's own word, so page-only, as choosing and deciding are: the token alone (a session's curl) can't.
			if (!pageOnly) return json(res, 403, { error: "only brij's page can switch your effort: reload it", reload: true });
			// The hero by either name (an older page's `main`): brij keys it `hero`, and sends katy the name it knows.
			const asked = typeof b.to === "string" && /^(hero|main|[a-z0-9][a-z0-9-]{0,39})$/.test(b.to) ? b.to : null;
			const to = asked === null ? null : heroKey(asked);
			if (!to) return json(res, 400, { error: "say which effort to switch to (or hero)" });
			if (switching?.state === "preparing") return json(res, 409, { error: `katy is still switching to ${switching.to}`, code: "switching", thread: switching.thread });
			if (katy.link().state !== "ready") return json(res, 503, { error: `katy isn't serving brij (${katy.link().why ?? katy.link().state}): run nosedive katy:effort-switch ${toKaty(to, katy.link().version)} --pilot ${pilot.user}, or, while a session holds katy (the shell is refused then), ask katy there`, code: "no-katy" });
			// An older katy (katy-rpc before 1.11.0) sends no effort-switch events: brij could never say how it ended.
			if (!switchEvents(katy.link().version)) return json(res, 409, { error: `katy-rpc ${katy.link().version ?? "(unknown)"} can't run the switchover brij follows (it needs ${SWITCH_EVENTS}): update katy, or ask katy in a thread`, code: "katy-version" });
			try {
				const key = typeof b.idem === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$/.test(b.idem) ? `brij-${b.idem}` : undefined;
				// `from` as it really is: the effort, the hero, or (on a branch no effort records to) left to katy, which says none.
				const from = efforts?.mode === "effort" && efforts.current ? efforts.current : isHero(efforts?.mode) ? HERO : null;
				const version = katy.link().version;
				const r = await katy.call("effort-switch", { to: toKaty(to, version), ...(from ? { from: toKaty(from, version) } : {}), pilot: pilot.user, ...(pilot.device ? { device: pilot.device } : {}), via: "brij", ...(key ? { key } : {}) });
				const thread = typeof r.thread === "string" ? r.thread : null;
				// katy's own events may come first (a quick switch): those win.
				if (thread && !r.duplicate && switching?.thread !== thread) setSwitching({ thread, to, from, state: "preparing", at: now() });
				feed.refresh();
				wrote();
				refresh();
				return json(res, 200, { thread, to, state: switching?.thread === thread ? switching.state : "preparing" });
			} catch (e) {
				const x = e as BrijError;
				return json(res, typeof x.status === "number" && x.status >= 400 && x.status < 600 ? x.status : 500, { error: x.message ?? String(e), code: x.code ?? "failed" });
			}
		}
		if (url.pathname === "/api/find-work") {
			// /katy's Find work for idle agents (brij#58): katy's own find-work request, scoped to the focused effort (the page's
			// Focus, else where brij has the checkout; the hero for none), for every idle roster name (brij#61; a katy before
			// katy-rpc 1.26.11 takes one, so the first), with a hint naming the idle slots to fill. The pilot's own word, so
			// page-only, as Hire is; katy answers in the request's thread.
			if (!pageOnly) return json(res, 403, { error: "only brij's page can ask Katy to find work: reload it", reload: true });
			// An effort given must be a name; none given is the focused effort (where brij has the checkout), else the hero.
			const given = b.effort !== undefined && b.effort !== null;
			if (given && !(typeof b.effort === "string" && EFFORT_NAME.test(b.effort))) return json(res, 400, { error: `say which effort to find work in (or hero), not ${JSON.stringify(String(b.effort).slice(0, 64))}`, code: "invalid" });
			const link = katy.link();
			if (link.state !== "ready") return json(res, 503, { error: `katy isn't serving brij (${link.why ?? link.state})`, code: "no-katy" });
			const effort = given ? heroKey(b.effort as string) : efforts?.mode === "effort" && efforts.current ? efforts.current : HERO;
			const named = toKaty(effort, link.version);
			const pool = await readPool();
			const why = findWorkWhy(true, pool);
			if (why || !pool.agents) return json(res, 409, { error: why ?? pool.why, code: "no-idle" });
			try {
				// The effort's categories; an effort katy can't see falls back to where the checkout is, as find-work does.
				const cats = await katy.call("find-work-categories", { effort: named }).catch(() => katy.call("find-work-categories", {}));
				const ask = findWorkIdle(pool.agents, effort, Array.isArray(cats.categories) ? cats.categories : []);
				if ("why" in ask) return json(res, 409, { error: ask.why, code: "no-idle" });
				const key = typeof b.idem === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$/.test(b.idem) ? `brij-${b.idem}` : undefined;
				const many = supports(link.version, ...FIND_WORK_AGENTS);
				const r = await katy.call("find-work", { ...findWorkWho(ask, many), category: ask.category, effort: named, hint: ask.hint, pilot: pilot.user, ...(pilot.device ? { device: pilot.device } : {}), via: "brij", ...(key ? { key } : {}) });
				feed.refresh();
				wrote();
				// In Tidy a katy that answers `auto` starts low-risk work itself, no proposal to approve.
				return json(res, 200, { thread: typeof r.thread === "string" ? r.thread : typeof r.id === "string" ? r.id : null, agent: ask.agent, ...(many ? { agents: ask.idle } : {}), category: ask.category, effort: ask.effort, idle: ask.idle, ...(r.auto === true ? { auto: true } : {}) });
			} catch (e) {
				const x = e as BrijError;
				return json(res, typeof x.status === "number" && x.status >= 400 && x.status < 600 ? x.status : 500, { error: x.message ?? String(e), code: x.code ?? "failed" });
			}
		}
		if (url.pathname === "/api/close-iteration") {
			// The Focus popover's Close iteration: katy's close-iteration-request for the iteration the checkout records to,
			// with what follows the merge (`next`: the next iteration, or done). Katy runs the close in the request's thread,
			// its force-push and the merge still the pilot's word there. The pilot's own word, so page-only, as switching is.
			if (!pageOnly) return json(res, 403, { error: "only brij's page can ask Katy to close an iteration: reload it", reload: true });
			const next = b.next === "iteration" || b.next === "done" ? b.next : null;
			if (!next) return json(res, 400, { error: 'say what follows the close: "iteration" (start the next) or "done" (the effort is done)', code: "invalid" });
			const link = katy.link();
			if (link.state !== "ready") return json(res, 503, { error: `katy isn't serving brij (${link.why ?? link.state})`, code: "no-katy" });
			if (!supports(link.version, ...CLOSE_ITERATION)) return json(res, 409, { error: `this katy (katy-rpc ${link.version ?? "?"}) predates Close iteration (${CLOSE_ITERATION.join(".")}): update the katy cape, or ask katy in a thread`, code: "katy-version" });
			const asked = closeIterationAsk(b, efforts);
			if ("refused" in asked) return json(res, asked.refused.status, asked.refused.body);
			const { effort, iteration } = asked;
			try {
				const key = typeof b.idem === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$/.test(b.idem) ? `brij-${b.idem}` : undefined;
				const r = await katy.call("close-iteration-request", { next, effort, branch: iteration.branch, pilot: pilot.user, ...(pilot.device ? { device: pilot.device } : {}), via: "brij", ...(key ? { key } : {}) });
				feed.refresh();
				wrote();
				return json(res, 200, { thread: typeof r.thread === "string" ? r.thread : typeof r.id === "string" ? r.id : null, effort, next, iteration: iteration.n });
			} catch (e) {
				const x = e as BrijError;
				return json(res, typeof x.status === "number" && x.status >= 400 && x.status < 600 ? x.status : 500, { error: x.message ?? String(e), code: x.code ?? "failed" });
			}
		}
		if (url.pathname === "/api/hire" || url.pathname === "/api/fire") {
			// /katy's Hire and Fire: katy's pilot-side hire and fire over brij's rpc, the pilot's own
			// word, so page-only, as switching is. katy refuses a taken name, a busy agent and the last one, and says why.
			const hiring = url.pathname === "/api/hire";
			if (!pageOnly) return json(res, 403, { error: `only brij's page can ${hiring ? "hire" : "fire"} an agent: reload it`, reload: true });
			const name = typeof b.name === "string" ? b.name.trim().toLowerCase() : "";
			if (name && (name.length > 64 || !AGENT_NAME.test(name))) return json(res, 400, { error: `an agent is a first-last name, like ada-voss, not ${JSON.stringify(name.slice(0, 64))}`, code: "invalid" });
			if (!hiring && !name) return json(res, 400, { error: "say which agent to fire", code: "invalid" });
			if (katy.link().state !== "ready") return json(res, 503, { error: `katy isn't serving brij (${katy.link().why ?? katy.link().state}): run nosedive katy:${hiring ? "hire" : "fire"}${name ? (hiring ? ` --name ${name}` : ` ${name}`) : ""} --pilot ${pilot.user}`, code: "no-katy" });
			try {
				const r = await katy.call(hiring ? "hire" : "fire", { ...(name ? { name } : {}), pilot: pilot.user, ...(pilot.device ? { device: pilot.device } : {}), via: "brij" });
				return json(res, 200, { name: typeof r.name === "string" ? r.name : name });
			} catch (e) {
				const x = e as BrijError;
				// A katy from before hire and fire over the rpc: say so, not its whole command list.
				if (x.code === "unknown-command") return json(res, 409, { error: `this katy can't ${hiring ? "hire" : "fire"} over brij's rpc: update nosedive-katy, or run nosedive katy:${hiring ? "hire" : "fire"} --pilot ${pilot.user}`, code: "katy-version" });
				return json(res, typeof x.status === "number" && x.status >= 400 && x.status < 600 ? x.status : 500, { error: x.message ?? String(e), code: x.code ?? "failed" });
			}
		}
		if (url.pathname === "/api/approval-review") {
			// /katy's "Katy reviews approval cards" (nosedive-katy#292): the pilot's own switch on Katy's reviews, so
			// page-only, as Hire is; set over katy:approval-review (katy-rpc 1.28.12), which katy's own session can't set.
			if (!pageOnly) return json(res, 403, { error: "only brij's page can switch Katy's approval review: reload it", reload: true });
			const link = katy.link();
			if (link.state !== "ready") return json(res, 503, { error: `katy isn't serving brij (${link.why ?? link.state})`, code: "no-katy" });
			if (!supports(link.version, ...APPROVAL_REVIEW)) return json(res, 409, { error: `this katy (katy-rpc ${link.version ?? "?"}) has no approval review (${APPROVAL_REVIEW.join(".")}): update the katy cape`, code: "katy-version" });
			if (typeof b.on !== "boolean") return json(res, 400, { error: "say on or off", code: "invalid" });
			try {
				const review = reviewOf(await katy.call("approval-review", { setting: b.on ? "on" : "off" }));
				if (!review) return json(res, 502, { error: "katy answered without the setting", code: "failed" });
				// The cards' "Katy reviewing…" follows at once (katy's approvals event follows too).
				if (approvalReview !== null) {
					approvalReview = review.on;
					send("approvals", approvalsView());
				}
				return json(res, 200, { on: review.on });
			} catch (e) {
				const x = e as BrijError;
				return json(res, typeof x.status === "number" && x.status >= 400 && x.status < 600 ? x.status : 500, { error: x.message ?? String(e), code: x.code ?? "failed" });
			}
		}
		if (url.pathname === "/api/approve-wait") {
			// /katy's approve wait (nosedive-brij#180): how long the pilot's cards wait, so page-only, as Hire is; set over
			// katy:approve-wait (katy-rpc 1.28.19), which katy's own session can't set. katy clamps it to its bounds.
			if (!pageOnly) return json(res, 403, { error: "only brij's page can set the approve wait: reload it", reload: true });
			const link = katy.link();
			if (link.state !== "ready") return json(res, 503, { error: `katy isn't serving brij (${link.why ?? link.state})`, code: "no-katy" });
			if (!supports(link.version, ...APPROVE_WAIT)) return json(res, 409, { error: `this katy (katy-rpc ${link.version ?? "?"}) can't set the approve wait (${APPROVE_WAIT.join(".")}): update the katy cape`, code: "katy-version" });
			if (typeof b.seconds !== "number" || !Number.isInteger(b.seconds)) return json(res, 400, { error: "say a whole number of seconds", code: "invalid" });
			try {
				const wait = waitOf(await katy.call("approve-wait", { seconds: String(b.seconds) }));
				if (!wait) return json(res, 502, { error: "katy answered without the wait", code: "failed" });
				return json(res, 200, wait);
			} catch (e) {
				const x = e as BrijError;
				return json(res, typeof x.status === "number" && x.status >= 400 && x.status < 600 ? x.status : 500, { error: x.message ?? String(e), code: x.code ?? "failed" });
			}
		}
		if (url.pathname === "/api/pr-watch" || url.pathname === "/api/pr-unwatch") {
			// /katy's PR watches (nosedive-katy#247): add one (a PR or comment thread's URL, and the open katy thread its
			// replies go to) or drop one, over katy:watch-pr. The pilot's own word, so page-only, as Hire is. katy reads the
			// PR once to add it, and says why it can't (gh or az logged out, a closed PR, no such thread).
			const adding = url.pathname === "/api/pr-watch";
			if (!pageOnly) return json(res, 403, { error: `only brij's page can ${adding ? "add" : "drop"} a PR watch: reload it`, reload: true });
			const link = katy.link();
			if (link.state !== "ready") return json(res, 503, { error: `katy isn't serving brij (${link.why ?? link.state})`, code: "no-katy" });
			if (!supports(link.version, ...PR_WATCHES)) return json(res, 409, { error: `this katy (katy-rpc ${link.version ?? "?"}) has no PR watches (${PR_WATCHES.join(".")}): update the katy cape`, code: "katy-version" });
			const QUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
			let params: Record<string, unknown>;
			if (adding) {
				const raw = typeof b.url === "string" ? b.url.trim() : "";
				// The URL as a browser reads it (tabs and newlines inside dropped), never the raw text: katy checks its host and path.
				let given = "";
				try {
					const u = new URL(raw);
					if (raw.length <= 2000 && u.protocol === "https:") given = u.href;
				} catch {}
				if (!given) return json(res, 400, { error: "paste a PR's or comment thread's https URL (GitHub or Azure DevOps)", code: "invalid" });
				// No thread (New thread) only from a katy that starts one itself (katy-rpc 1.28.0); a thread named must be open.
				const to = watchThreadParam(b.katyThread, supports(link.version, ...PR_WATCH_NEW_THREAD), (id) => feed.view().threads[id]?.state === "open");
				if (!to) return json(res, 400, { error: "pick the open katy thread the replies go to", code: "invalid" });
				params = { url: given, ...to };
			} else {
				const id = typeof b.watch === "string" && QUID.test(b.watch) ? b.watch.toLowerCase() : null;
				if (!id) return json(res, 400, { error: "say which watch to drop", code: "invalid" });
				params = { drop: id };
			}
			try {
				const r = await katy.call("watch-pr", params);
				if (!adding) return json(res, 200, { dropped: r.dropped ?? null });
				// The thread its replies go to, by the chat's name for it (watchThreadName): null for a new watch with none yet.
				const w = (r.watch ?? null) as Record<string, unknown> | null;
				const home = typeof w?.katyThread === "string" && QUID.test(w.katyThread) ? w.katyThread.toLowerCase() : null;
				const title = typeof w?.katyThreadTitle === "string" && w.katyThreadTitle.trim() ? w.katyThreadTitle.trim().slice(0, 200) : null;
				const names = threadNames(feed.view());
				const katyThreadName = home ? watchThreadName({ katyThread: home, katyThreadTitle: title }, names) : null;
				// The thread picked, when the watch's home is another one: katy made it a follower (a pointer to each reply).
				const picked = typeof params.katyThread === "string" ? params.katyThread : null;
				const followerName = picked && home && picked !== home ? watchThreadName({ katyThread: picked, katyThreadTitle: null }, names) : null;
				return json(res, 200, { watch: w, existing: r.existing === true, katyThread: home, katyThreadName, followerName });
			} catch (e) {
				const x = e as BrijError;
				return json(res, typeof x.status === "number" && x.status >= 400 && x.status < 600 ? x.status : 500, { error: x.message ?? String(e), code: x.code ?? "failed" });
			}
		}
		if (url.pathname === "/api/decide") {
			// An approval card's Approve or Deny (katy-rpc 1.26.34): the pilot's own word on a call their harness holds, so
			// page-only, as switching is: the token alone (a session's curl, maybe the very agent asking) can't decide.
			if (!pageOnly) return json(res, 403, { error: "only brij's page can approve or deny: reload it", reload: true });
			const id = typeof b.id === "string" && /^[0-9a-f-]{36}$/.test(b.id) ? b.id : null;
			const decision = b.decision === "approve" ? "allow" : b.decision === "deny" ? "deny" : null;
			if (!id || !decision) return json(res, 400, { error: 'say which card (id) and decision: "approve" or "deny"', code: "invalid" });
			// Only a card katy sent brij and that is still waiting: never an id from the request alone.
			if (!approvalCards.some((card) => card.id === id)) return json(res, 404, { error: "no such approval card waiting: it may have run out of time (with a katy that keeps the ask, it waits as an Allow or Deny Decide in Katy's threads) or been answered in the terminal", code: "missing" });
			const link = katy.link();
			if (link.state !== "ready") return json(res, 503, { error: `katy isn't serving brij (${link.why ?? link.state}): answer it in the terminal`, code: "no-katy" });
			if (!supports(link.version, ...APPROVALS)) return json(res, 409, { error: `this katy (katy-rpc ${link.version ?? "?"}) predates approval cards (${APPROVALS.join(".")}): update the katy cape`, code: "katy-version" });
			try {
				const r = await katy.call("approval-decide", { approval: id, outcome: decision, pilot: pilot.user, ...(pilot.device ? { device: pilot.device } : {}), via: "brij" });
				approvalCards = approvalCards.filter((card) => card.id !== id);
				send("approvals", approvalsView());
				const card = r.approval as { state?: string } | undefined;
				return json(res, 200, { id, state: card?.state ?? decision });
			} catch (e) {
				const x = e as BrijError;
				// Gone or decided meanwhile (it expired, or katy already has an answer), or changed since katy made it (katy
				// signs nothing for it, and the harness asks in the terminal): the card goes from the page either way.
				if (x.code === "expired" || x.code === "already" || x.code === "missing" || x.code === "changed") {
					approvalCards = approvalCards.filter((card) => card.id !== id);
					send("approvals", approvalsView());
				}
				return json(res, typeof x.status === "number" && x.status >= 400 && x.status < 600 ? x.status : 500, { error: x.message ?? String(e), code: x.code ?? "failed" });
			}
		}
		if (await chatRoute({ katy, pilot, feed, json, send, err, wrote, pageOnly }, url.pathname, b, res)) return;
		return deny(res, 404, "no such endpoint");
	};

	const server = createServer((req, res) => {
		handle(req, res).catch((e) => {
			err(`brij: ${req.method} ${req.url}: ${(e as Error).message}`);
			if (!res.headersSent) json(res, 500, { error: "brij failed" });
			else res.end();
		});
	});
	const wanted = opts.port ?? defaultPort(main);
	await new Promise<void>((ok, fail) => {
		server.once("error", () => katy.stop());
		server.once("error", () => dropStale(main, stale));
		server.once("error", () => {
			for (const s of EARLY_SIGNALS) process.off(s, onEarlySignal);
		});
		server.once("error", (e: NodeJS.ErrnoException) =>
			void listenFailed(main, wanted, e).then(fail),
		);
		server.listen(wanted, "127.0.0.1", () => ok());
	});
	port = (server.address() as AddressInfo).port;
	// A mount's optional start(ctx) (mount.ts, the lifecycle): once brij listens and its mounts are found, never awaited
	// here, so a slow or failing start never holds brij up; its stop() runs when brij stops.
	let mountLife: Started | null = null;
	let timer: NodeJS.Timeout | null = null;
	let watcher: FSWatcher | null = null;
	try {
		mkdirSync(brijDir(main), { recursive: true });
		watcher = watch(join(main, ".nosedive", "local"), { persistent: false }, () => {
			if (timer) clearTimeout(timer);
			timer = setTimeout(refresh, 300);
		});
		watcher.on("error", () => watcher?.close());
	} catch {}
	// katy's roster files: a change reads the pool again for /katy (coalesced), so a seat shows as it changes.
	const rosterWatch = watchRoster(main, rosterLive.poke);
	// katydid's jobs folder: a change reads the jobs again for /katy (coalesced), so a job shows as it moves.
	const jobsWatch = watchJobs(main, jobsLive.poke);

	// Record the hold (a gitignored, machine-local file).
	const holder: Holder = { pid: process.pid, port, since, version: version?.hash ?? null, checkout: existsSync(join(CAPE_DIR, "lib", "brij", "serve-main.ts")) ? CAPE_DIR : undefined, startTicks: startTicks("self") ?? undefined };
	writeFileSync(holderFile(main), `${JSON.stringify(holder, null, 2)}\n`);

	let finish!: () => void;
	const done = new Promise<void>((ok) => (finish = ok));
	let stopped = false;
	const timers: NodeJS.Timeout[] = [];
	const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
	const onSignal = () => stop("signal");
	// A second signal while katy:rpc is still finishing: its group gets a SIGTERM now, and the signal takes effect.
	const onSecond = (signal: NodeJS.Signals) => {
		for (const s of SIGNALS) process.off(s, onSecond);
		void katy.stop(0);
		process.kill(process.pid, signal);
	};
	const stop = (why = "stopped") => {
		if (stopped) return;
		stopped = true;
		err(`brij: stopping (${why})`);
		for (const t of timers) clearInterval(t);
		pins.stop();
		clearInterval(katyPoll);
		if (effortsTimer) clearTimeout(effortsTimer);
		if (switchTimer) clearTimeout(switchTimer);
		if (timer) clearTimeout(timer);
		feed.stop();
		if (saveTimer) clearTimeout(saveTimer);
		// katy:rpc's whole process group goes too (a launcher like npx adds layers): brij stays until it closed.
		for (const s of SIGNALS) process.off(s, onSignal);
		for (const s of SIGNALS) process.on(s, onSecond);
		void katy.stop().then(() => {
			for (const s of SIGNALS) process.off(s, onSecond);
		});
		watcher?.close();
		rosterWatch.close();
		rosterLive.stop();
		jobsWatch.close();
		jobsLive.stop();
		send("bye", { why });
		for (const c of clients) c.end();
		if (readHolder(main)?.pid === process.pid) {
			try {
				unlinkSync(holderFile(main));
			} catch {}
		}
		// The mounts' stop()s run alongside the close; brij is done when both are (a stuck stop() is cut off at its timeout).
		const closed = new Promise<void>((ok) => server.close(() => ok()));
		void Promise.all([closed, mountLife?.stop(), added.stop()]).then(() => finish());
		server.closeAllConnections();
	};
	for (const s of SIGNALS) process.on(s, onSignal);
	for (const s of EARLY_SIGNALS) process.off(s, onEarlySignal);
	if (earlySignal) stop("signal");
	void discovery.then(() => {
		if (stopped) return;
		mountLife = startMounts(mounted.mounts, { main, port, token, refresh: () => void refreshHeader(), added }, err);
	});
	timers.push(setInterval(() => {
		checkDay();
		refresh();
	}, opts.pollMs ?? 5000));
	timers.push(setInterval(() => send("ping", { at: now() }), 5000));
	timers.push(setInterval(checkUpdate, opts.version?.checkMs ?? 60_000));
	pins.start();
	// Unsent attachments go after a day: images no message names.
	const prune = () => {
		if (katy.link().state !== "ready" || !feed.json()) return;
		pruneImages(main, new Set(feed.view().messages.flatMap((m) => m.images ?? [])));
	};
	timers.push(setInterval(prune, 3600_000));
	refresh();

	const url = `http://localhost:${port}/?t=${token}`;
	err(`brij: serving ${main} at http://localhost:${port}/ (127.0.0.1 only)`);
	return { url, token, port, main, pid: process.pid, since, version, linkDoc: docs.link, stop, done };
}
