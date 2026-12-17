import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { page } from "./page.ts";
import { fetchTrunk, newestBuilds, type PinNotice, pinNotice, rootPins, sameCommit, watchPins } from "./pin-notice.ts";
import { serve } from "./server.ts";
import { call, makeHero, opts, ROOT, until, withServer } from "./test-hero.ts";

// Restart notices: a scratch hero whose origin's trunk moves its katy and brij pins, against the commits running.

const KATY = "01a25ba0-0000-7000-8000-00000000ca71";
const BRIJ = "01a25ba0-0000-7000-8000-00000000b819";

const run = (dir: string, ...args: string[]) => {
	const r = spawnSync("git", ["-C", dir, "-c", "user.email=test@example.com", "-c", "user.name=Test", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8" });
	assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
	return r.stdout.trim();
};
const commit = (dir: string, msg: string) => {
	run(dir, "commit", "-q", "--allow-empty", "-m", msg);
	return run(dir, "rev-parse", "HEAD");
};

const rootDoc = (pins: { katy: string; brij: string }) =>
	`---\nkind: hero\nid: ${ROOT}\nname: team\nlinks:\n  - .nosedive/repos/${KATY}.md:\n      rel: .cape\n      ref: main\n      commit: ${pins.katy}\n  - .nosedive/repos/${BRIJ}.md:\n      rel: .cape\n      ref: main\n      commit: ${pins.brij}\n---\n\n# Team\n`;

/** The hero's builds of katy and brij at `commits`, built from their clones under `.nosedive/capes/src`. */
function writeManifest(dir: string, commits: { katy: string; brij: string }, at = "2026-01-01T00:00:00.000Z") {
	const builds = [
		{ shortName: "katy", repo: KATY, ref: "main", commit: commits.katy, builtAt: at },
		{ shortName: "brij", repo: BRIJ, ref: "main", commit: commits.brij, builtAt: at },
	];
	writeFileSync(join(dir, ".nosedive", "capes", "manifest.json"), JSON.stringify(builds));
}

/**
 * A scratch hero pinning katy k[0] and brij b[0], pushed to a bare origin, with a second clone (`other`) that moves the
 * trunk's pins: katy has commits k[0..3] in its clone, brij b[0..1].
 */
function scratch() {
	const box = mkdtempSync(join(tmpdir(), "brij-pin-notice-"));
	const dir = makeHero();
	mkdirSync(join(dir, ".nosedive", "repos"), { recursive: true });
	writeFileSync(join(dir, ".nosedive", "repos", `${KATY}.md`), `---\nkind: repo\nid: ${KATY}\nname: katy\n---\n`);
	writeFileSync(join(dir, ".nosedive", "repos", `${BRIJ}.md`), `---\nkind: repo\nid: ${BRIJ}\nname: brij\n---\n`);
	// The capes' clones live under .nosedive/capes/src, ignored by the hero.
	const src = join(dir, ".nosedive", "capes", "src");
	mkdirSync(src, { recursive: true });
	writeFileSync(join(dir, ".gitignore"), ".nosedive/capes/\n");
	const clone = (id: string, n: number) => {
		const d = join(src, id);
		spawnSync("git", ["init", "-q", "-b", "main", d]);
		return Array.from({ length: n }, (_, i) => commit(d, `${id} ${i}`));
	};
	const k = clone(KATY, 4);
	const b = clone(BRIJ, 2);
	writeManifest(dir, { katy: k[0]!, brij: b[0]! });
	writeFileSync(join(dir, "kb", `${ROOT}.md`), rootDoc({ katy: k[0]!, brij: b[0]! }));
	run(dir, "add", "-A");
	run(dir, "commit", "-q", "-m", "hero");
	const origin = join(box, "origin.git");
	spawnSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
	run(dir, "remote", "add", "origin", origin);
	run(dir, "push", "-q", "-u", "origin", "main");
	const other = join(box, "other");
	spawnSync("git", ["clone", "-q", origin, other]);
	/** Moves the trunk's pins from the other clone. */
	const movePins = (pins: { katy: string; brij: string }) => {
		writeFileSync(join(other, "kb", `${ROOT}.md`), rootDoc(pins));
		run(other, "commit", "-q", "-am", "pins");
		run(other, "push", "-q", "origin", "main");
	};
	const done = () => {
		rmSync(dir, { recursive: true, force: true });
		rmSync(box, { recursive: true, force: true });
	};
	return { dir, k, b, movePins, done };
}

test("rootPins reads the .cape links that pin a commit, by repo id; sameCommit takes a short sha for its full one", () => {
	const pins = rootPins(rootDoc({ katy: "a".repeat(40), brij: "b".repeat(40) }));
	assert.deepEqual([...pins], [[KATY, { ref: "main", commit: "a".repeat(40) }], [BRIJ, { ref: "main", commit: "b".repeat(40) }]]);
	assert.equal(rootPins("---\nlinks:\n  - kb/x.md:\n      rel: shaped.feat\n---\n").size, 0, "not a cape");
	// A commit that is not a hex sha never reaches git's argv (a `-`-led one would be an option).
	for (const bad of ["--output=/tmp/x", "-1", "HEAD", "main..HEAD", "abc", "ABCDEF1234", "a".repeat(41)]) assert.equal(rootPins(rootDoc({ katy: bad, brij: "b".repeat(40) })).has(KATY), false, bad);
	assert.equal(rootPins(rootDoc({ katy: "abcdef1", brij: "b".repeat(40) })).get(KATY)?.commit, "abcdef1", "a short sha is a pin");
	assert.ok(sameCommit("abcdef1234", "abcdef1") && !sameCommit("abcdef1", "abcdef2") && !sameCommit("abc", "abc"), "seven characters at least");
});

test("pinNotice: nothing while the trunk pins what runs; a katy the trunk moves says which, how far, and pull, seed, restart; brij current", async () => {
	const h = scratch();
	try {
		const running = { katy: h.k[0]!, brij: h.b[0]! };
		assert.equal(await pinNotice(h.dir, running), null, "the trunk pins what runs");
		h.movePins({ katy: h.k[3]!, brij: h.b[0]! });
		assert.equal(await pinNotice(h.dir, running), null, "not fetched yet: origin/main is where it was");
		assert.ok(await fetchTrunk(h.dir, "main"));
		const n = (await pinNotice(h.dir, running, { now: () => new Date("2026-12-17T00:00:00Z") }))!;
		assert.deepEqual(n, {
			trunk: "origin/main",
			branch: "main",
			capes: [{ cape: "katy", running: h.k[0], trunk: h.k[3], local: h.k[0], built: h.k[0], commits: 3, steps: ["pull", "seed", "restart"] }],
			current: ["brij"],
			steps: ["pull", "seed", "restart"],
			checked: "2026-12-17T00:00:00.000Z",
		} satisfies PinNotice);
		// Pulled: the checkout pins it, the build doesn't yet.
		run(h.dir, "pull", "-q", "--ff-only");
		assert.deepEqual((await pinNotice(h.dir, running))!.steps, ["seed", "restart"]);
		// Seeded: only the restart is left.
		writeManifest(h.dir, { katy: h.k[3]!, brij: h.b[0]! }, "2026-01-02T00:00:00.000Z");
		assert.deepEqual(newestBuilds(h.dir).get("katy")?.commit, h.k[3]);
		assert.deepEqual((await pinNotice(h.dir, running))!.capes.map((c) => [c.cape, c.steps]), [["katy", ["restart"]]]);
		// Restarted: what runs is the pin.
		assert.equal(await pinNotice(h.dir, { ...running, katy: h.k[3]!.slice(0, 7) }), null, "a short sha is the same commit");
	} finally {
		h.done();
	}
});

test("pinNotice: both capes moved (brij's count unknown when its clone lacks the commit); a running commit ahead of the trunk's pin is no change", async () => {
	const h = scratch();
	try {
		const unknown = "feedfacefeedfacefeedfacefeedfacefeedface";
		h.movePins({ katy: h.k[1]!, brij: unknown });
		await fetchTrunk(h.dir, "main");
		const n = (await pinNotice(h.dir, { katy: h.k[0]!, brij: h.b[1]! }))!;
		assert.deepEqual(n.capes.map((c) => [c.cape, c.running, c.trunk, c.commits]), [["brij", h.b[1], unknown, null], ["katy", h.k[0], h.k[1], 1]]);
		assert.deepEqual(n.current, []);
		// katy runs a newer commit than the trunk pins (a checkout ahead of it): nothing to restart for.
		const ahead = (await pinNotice(h.dir, { katy: h.k[3]!, brij: h.b[1]! }))!;
		assert.deepEqual([ahead.capes.map((c) => c.cape), ahead.current], [["brij"], ["katy"]]);
		// A cape with no running commit (katy:rpc not ready, a preview brij) is not compared.
		assert.equal(await pinNotice(h.dir, { katy: h.k[3]!, brij: null }), null);
		// On another branch, the steps still say pull, with the branch named.
		run(h.dir, "switch", "-q", "-c", "work");
		assert.equal((await pinNotice(h.dir, { katy: h.k[0]! }))!.branch, "work");
	} finally {
		h.done();
	}
});

test("watchPins fetches the trunk on its timer and hears each new answer once; recheck compares again without a fetch", async () => {
	const h = scratch();
	const heard: (PinNotice | null)[] = [];
	let katy = h.k[0]!;
	const w = watchPins(h.dir, () => ({ katy, brij: h.b[0]! }), (n) => heard.push(n), { firstMs: 0, everyMs: 60_000 });
	try {
		h.movePins({ katy: h.k[2]!, brij: h.b[0]! });
		await w.recheck();
		assert.equal(heard.length, 0, "no recheck before the first check: a start stays cheap");
		w.start();
		await until(() => heard.length, (n) => n === 1, 10_000, "the first check");
		assert.deepEqual(heard[0]!.capes.map((c) => [c.cape, c.trunk, c.commits]), [["katy", h.k[2], 2]]);
		await w.recheck();
		assert.equal(heard.length, 1, "the same answer is not heard again");
		katy = h.k[2]!;
		await w.recheck();
		assert.deepEqual(heard, [heard[0], null], "katy:rpc restarted on the pin: the notice goes");
	} finally {
		w.stop();
		h.done();
	}
});

test("brij's state carries the notice: brij's commit as it started and katy's newest build when its katy:rpc said ready", async () => {
	const h = scratch();
	try {
		h.movePins({ katy: h.k[1]!, brij: h.b[1]! });
		const t = opts(h.dir, { pins: { firstMs: 0, brij: h.b[0]! } });
		const srv = await serve(t.opts);
		try {
			const state = async () => JSON.parse((await call(srv.port, "GET", "/api/state", { "x-brij-token": srv.token })).body).brij;
			// katy's running commit is known once its katy:rpc is ready; the first check may come before that.
			const st = await until(state, (b) => b.pins?.capes?.length === 2, 20_000, "the notice for katy and brij");
			assert.deepEqual(st.pins.capes.map((c: { cape: string; running: string; trunk: string; steps: string[] }) => [c.cape, c.running, c.trunk, c.steps]), [
				["brij", h.b[0], h.b[1], ["pull", "seed", "restart"]],
				["katy", h.k[0], h.k[1], ["pull", "seed", "restart"]],
			]);
			assert.ok(t.err.some((l) => l.startsWith("brij: origin/main pins brij ") && l.endsWith("pull, then seed, then restart")), t.err.join("\n"));
		} finally {
			srv.stop("test over");
			await srv.done;
		}
	} finally {
		h.done();
	}
});

test("withServer: a hero with no origin has no notice, and the check doesn't hold brij up", async () => {
	await withServer(
		async (s) => {
			await new Promise((r) => setTimeout(r, 500));
			const b = JSON.parse((await call(s.port, "GET", "/api/state", { "x-brij-token": s.token })).body).brij;
			assert.equal(b.pins, null);
		},
		{ pins: { firstMs: 0, brij: "a".repeat(40) } },
	);
});

// ---- the banner, against a fake DOM

type El = { tagName: string; className: string; textContent: string; attrs: Record<string, string>; childNodes: El[]; disabled: boolean; title: string; type: string; onclick?: () => void; setAttribute(k: string, v: string): void; appendChild(c: El): El };
function fakeEl(tag: string, cls?: string, text?: string): El {
	const e: El = {
		tagName: tag.toUpperCase(), className: cls ?? "", attrs: {}, childNodes: [], disabled: false, title: "", type: "",
		get textContent(): string { return (text ?? "") + e.childNodes.map((c) => c.textContent).join(""); },
		set textContent(v: string) { text = v; e.childNodes = []; },
		setAttribute(k, v) { e.attrs[k] = v; },
		appendChild(c) { e.childNodes.push(c); return c; },
	};
	return e;
}
const all = (n: El): El[] => [n, ...n.childNodes.flatMap(all)];
const byTest = (n: El, id: string) => all(n).find((x) => x.attrs["data-testid"] === id);

function banner() {
	const html = page("n");
	const start = html.indexOf("var PINS_KEY");
	const end = html.indexOf("// A pilot message's state");
	const store = new Map<string, string>();
	const localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
	const asked: unknown[] = [];
	let redraws = 0;
	const f = new Function("el", "localStorage", "location", "renderBanner", "stale", "conversationReady", "api", "askEffort", "APPROVER", "toast", "notify", `${html.slice(start, end)}; return { pinsLine: pinsLine, pinsDismissed: pinsDismissed, pinsNameBrij: pinsNameBrij, pinsAskText: pinsAskText };`)(
		fakeEl, localStorage, { port: "47870" }, () => redraws++, () => false, () => true, (path: string, body: unknown) => { asked.push([path, body]); return new Promise(() => {}); }, () => "hero", "key", () => {}, () => {},
	) as { pinsLine: (b: unknown, p: unknown) => El | null; pinsDismissed: (p: unknown) => boolean; pinsNameBrij: (p: unknown) => boolean; pinsAskText: (b: unknown, p: unknown) => string };
	return { html, f, store, asked, redraws: () => redraws };
}

const KATY_ONLY = { trunk: "origin/main", branch: "main", capes: [{ cape: "katy", running: "0977b804c7bf43cb", trunk: "edec71cdedf99f51", local: "0977b804c7bf43cb", built: "0977b804c7bf43cb", commits: 12, steps: ["pull", "seed", "restart"] }], current: ["brij"], steps: ["pull", "seed", "restart"], checked: "" };

test("page: the pins banner names the cape that moved, old..new and its commits, says brij is current, and lists git pull, seed and the restart", () => {
	const { html, f, asked } = banner();
	assert.ok(html.includes("var pl = b && b.pins && !pinsDismissed(b.pins) ? pinsLine(b, b.pins) : null;"), "renderBanner shows it unless dismissed");
	const l = f.pinsLine({ port: 47862 }, KATY_ONLY)!;
	assert.equal(l.attrs["data-testid"], "pins-banner");
	assert.match(l.textContent, /^Katy updated on origin\/main: katy 0977b80\.\.edec71c \(12 commits\); brij is current\. To run it:/);
	assert.deepEqual(byTest(l, "pins-steps")!.childNodes.map((li) => li.childNodes[0]!.textContent), ["git pull", "npx -y nosedive@dev seed", "npx -y nosedive@dev brij:restart"]);
	byTest(l, "pins-ask")!.onclick!();
	const [path, body] = asked[0] as [string, { text: string }];
	assert.equal(path, "/api/message");
	assert.match(body.text, /^The hero's origin\/main pins katy edec71c \(running 0977b80\): bring this checkout to origin\/main's pins \(git pull, then npx -y nosedive@dev seed\), then restart brij on port 47862/);
});

test("page: both capes moved, only the restart left, and on another branch the pull says so", () => {
	const { f } = banner();
	const both = { ...KATY_ONLY, branch: "work", current: [], steps: ["pull", "restart"], capes: [{ cape: "brij", running: "9a76c36929bf", trunk: "33cab171452a", commits: null, steps: ["pull", "restart"] }, { ...KATY_ONLY.capes[0], commits: 1, steps: ["restart"] }] };
	const l = f.pinsLine({}, both)!;
	assert.match(l.textContent, /^Brij and Katy updated on origin\/main: brij 9a76c36\.\.33cab17, katy 0977b80\.\.edec71c \(1 commit\)\. To run them:/);
	const steps = byTest(l, "pins-steps")!.childNodes.map((li) => li.textContent);
	assert.equal(steps.length, 2, "no seed: the build is the pin");
	assert.match(steps[0]!, /^git pull \(this checkout is on work: bring origin\/main in, or pull on main\)$/);
	assert.equal(f.pinsLine({}, { ...both, capes: [] }), null);
});

test("page: Dismiss hides the pins banner until a cape's trunk pin moves again, remembered in this browser", () => {
	const { f, store, redraws } = banner();
	const l = f.pinsLine({}, KATY_ONLY)!;
	assert.equal(f.pinsDismissed(KATY_ONLY), false);
	byTest(l, "pins-dismiss")!.onclick!();
	assert.deepEqual([f.pinsDismissed(KATY_ONLY), redraws(), store.get("brij-pins-dismissed-47870")], [true, 1, "katy@edec71cdedf99f51"]);
	const moved = { ...KATY_ONLY, capes: [{ ...KATY_ONLY.capes[0], trunk: "1234567890abcdef" }] };
	assert.equal(f.pinsDismissed(moved), false, "a newer pin shows it again");
});

test("page: the update line stays hidden while the pins name brij, dismissed or not", () => {
	const { html, f } = banner();
	assert.ok(html.includes("if (b && b.update && !pinsNameBrij(b.pins)) box.appendChild(updateLine(b, b.update));"), "renderBanner hides the update line on the pins, not on the shown line");
	const brij = { ...KATY_ONLY, capes: [{ ...KATY_ONLY.capes[0], cape: "brij" }], current: ["katy"] };
	byTest(f.pinsLine({}, brij)!, "pins-dismiss")!.onclick!();
	assert.ok(f.pinsDismissed(brij), "dismissed");
	assert.equal(f.pinsNameBrij(brij), true, "still names brij: the update line stays hidden");
	assert.equal(f.pinsNameBrij(KATY_ONLY), false, "katy only: the update line shows");
	assert.equal(f.pinsNameBrij(null), false);
});

test("page: Ask Katy to restart carries the branch caveat when the checkout is off the trunk's branch", () => {
	const { f } = banner();
	assert.doesNotMatch(f.pinsAskText({ port: 1 }, KATY_ONLY), /this checkout is on/, "on main: a plain git pull");
	const off = f.pinsAskText({ port: 1 }, { ...KATY_ONLY, branch: "work" });
	assert.match(off, /\(git pull, then npx -y nosedive@dev seed; this checkout is on work: bring origin\/main in, or pull on main\), then restart brij on port 1/);
	assert.doesNotMatch(f.pinsAskText({ port: 1 }, { ...KATY_ONLY, branch: "work", steps: ["seed", "restart"], capes: [{ ...KATY_ONLY.capes[0], steps: ["seed", "restart"] }] }), /this checkout is on/, "no pull, no caveat");
});
