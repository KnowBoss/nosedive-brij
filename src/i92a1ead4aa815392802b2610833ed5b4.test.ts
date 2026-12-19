import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Ctx } from "nosedive-core";
import { DEFAULTS, digest, fixtureOpts, GIT_ENV, gitEnv, plan, SPECIAL, sizeWarning } from "../lib/brij/fixture.ts";
import { call, katyRpcAtLeast, makeHero, runImpl, until } from "../lib/brij/test-hero.ts";
import { i92a1ead4aa815392802b2610833ed5b4 as fixture } from "./i92a1ead4aa815392802b2610833ed5b4.ts";

/** A dir outside any git checkout to run the action from (its katy: brij's pinned one, from this checkout). */
const outside = () => mkdtempSync(join(tmpdir(), "brij-fixture-cwd-"));

/** katy's log of a fixture with its minted ids numbered by first sight: what a seed decides, ids aside. */
function shape(hero: string): string {
	const ids = new Map<string, string>();
	const text = readFileSync(join(hero, ".nosedive", "local", "katy", "log.jsonl"), "utf8");
	return text.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (id) => {
		if (!ids.has(id)) ids.set(id, `#${ids.size}`);
		return ids.get(id)!;
	});
}

test("fixture: a seed makes the same plan, another seed another; the options are checked", () => {
	const opts = { ...DEFAULTS, threads: 30, messages: 5, titled: 4, questions: 3, parked: 2, special: 3, efforts: 3, long: 40, seed: 42 };
	assert.equal(digest(plan(opts)), digest(plan({ ...opts })));
	assert.notEqual(digest(plan(opts)), digest(plan({ ...opts, seed: 43 })));
	const p = plan(opts);
	assert.equal(p.threads.length, 31, "30 threads and the long one");
	assert.deepEqual(p.efforts, ["hero", "search", "uptime-history"]);
	assert.deepEqual([p.threads.filter((t) => t.titled && !t.long).length, p.threads.filter((t) => t.question).length, p.threads.filter((t) => t.parked).length, p.threads.filter((t) => t.special).length], [4, 3, 2, 3]);
	assert.ok(!p.threads.some((t) => t.question && t.parked), "a question and a park never share a thread");
	assert.equal(p.threads.at(-1)!.steps.length, 40, "the long thread has --long messages");

	assert.deepEqual(fixtureOpts({ threads: "7", seed: "9" }), { ...DEFAULTS, threads: 7, seed: 9 });
	for (const [args, why] of [
		[{ threads: "x" }, /--threads takes a whole number/],
		[{ messages: "0" }, /--messages takes a whole number from 1/],
		[{ threads: "3", titled: "4" }, /--titled 4 is more than --threads 3/],
		[{ threads: "3", questions: "2", parked: "2" }, /different threads/],
	] as const) assert.throws(() => fixtureOpts(args), (e: Error & { code?: string }) => why.test(e.message) && e.code === "invalid");
});

test("fixture: a scratch hero with threads brij serves, from the command it prints, on its own user dir", async () => {
	const cwd = outside();
	const res = await runImpl(fixture, cwd, { threads: "6", messages: "3", titled: "2", questions: "1", special: "2", efforts: "2", long: "12", seed: "5" });
	const j = res.json;
	let brij: ReturnType<typeof spawn> | null = null;
	try {
		assert.equal(res.failed, false, JSON.stringify(j));
		assert.match(j.root, /brij-fixture-[^/]+$/, "a new temp dir");
		assert.deepEqual([j.hero, j.userDir], [join(j.root, "hero"), join(j.root, "user")]);
		assert.ok(existsSync(join(j.hero, ".nosedive", "config.yaml")), "a seeded hero");
		assert.deepEqual([j.threads, j.items, j.efforts, j.seed], [7, 6 * 3 + 1 + 12, ["hero", "search"], 5]);
		assert.match(j.serve, new RegExp(`NOSEDIVE_USER_DIR=${j.userDir}.* --port ${j.port}$`));
		assert.equal(j.clean, `rm -rf ${j.root}`);

		// What it prints serves: this checkout's brij on the scratch hero, with the scratch katy.
		const env = { ...process.env };
		for (const k of ["NOSEDIVE_HERO", "NOSEDIVE_USER_DIR", "KATY_SESSION", "BRIJ_KATY_RPC", "BRIJ_DETACHED"]) delete env[k];
		brij = spawn("sh", ["-c", `exec ${j.serve}`], { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
		brij.stderr!.on("data", () => undefined);
		const line = await new Promise<string>((ok, fail) => {
			createInterface({ input: brij!.stdout! }).on("line", (l) => l.startsWith("{") && ok(l));
			brij!.once("exit", (code) => fail(new Error(`brij exited (${code})`)));
		});
		const started = JSON.parse(line);
		assert.equal(started.port, j.port);
		const token = new URL(started.url).searchParams.get("t")!;
		const get = async () => JSON.parse((await call(j.port, "GET", "/api/state", { "x-brij-token": token })).body);
		const st = await until(get, (v) => v.brij.conversation.ready && v.messages.length > 0 && Boolean(v.brij.efforts), 15000, "the fixture's threads and efforts");
		assert.ok(JSON.stringify(st.brij.efforts).includes('"search"'), `katy's efforts name search: ${JSON.stringify(st.brij.efforts)}`);
		assert.equal(st.brij.pilot, "alex-example", "the fixture's pilot, from its pilot doc");
		type Card = { text: string; options?: { items: { label: string; hint?: string }[]; recommended: string | null } };
		const threads = Object.values(st.threads) as { effort: string | null; title?: string }[];
		assert.equal(threads.length, 7);
		assert.deepEqual([threads.filter((t) => t.effort === null).length, threads.filter((t) => t.effort === "search").length], [4, 3], "spread over the hero and search");
		assert.equal(threads.at(-1)!.title, "A very long thread");
		const cards: Card[] = st.messages.flatMap((m: Card & { replies: Card[] }) => [m, ...m.replies]);
		assert.equal(cards.length, j.items, "every message, question and reply");
		assert.ok(SPECIAL.slice(0, 2).every((s) => cards.some((c) => c.text === s)), "special characters kept as written");
		const asked = cards.filter((c) => c.options);
		assert.equal(asked.length, 1, "one question");
		assert.deepEqual(asked[0]!.options!.items.map((o) => [o.label, Boolean(o.hint)]), [["Ship it as it is", true], ["Ask for one more review", true], ["Park it for now", true]], "options with hints");
	} finally {
		if (brij && brij.exitCode === null) {
			brij.kill("SIGTERM");
			await new Promise((r) => brij!.once("exit", r));
		}
		rmSync(j.root, { recursive: true, force: true });
		rmSync(cwd, { recursive: true, force: true });
	}
});

test("fixture: the same seed writes the same conversation, ids aside", async () => {
	const cwd = outside();
	const args = { threads: "4", messages: "4", titled: "1", questions: "1", special: "1", efforts: "2", seed: "11" };
	const [a, b] = [(await runImpl(fixture, cwd, args)).json, (await runImpl(fixture, cwd, args)).json];
	const c = (await runImpl(fixture, cwd, { ...args, seed: "12" })).json;
	try {
		assert.notEqual(a.root, b.root, "each run its own temp dir");
		assert.equal(a.digest, b.digest);
		assert.equal(shape(a.hero), shape(b.hero), "the same events, texts and times");
		assert.notEqual(a.digest, c.digest);
		assert.notEqual(shape(a.hero), shape(c.hero));
	} finally {
		for (const r of [a, b, c]) rmSync(r.root, { recursive: true, force: true });
		rmSync(cwd, { recursive: true, force: true });
	}
});

test("fixture: never writes into a real hero, a repo or a dir with anything in it; --into an empty dir works", async () => {
	const cwd = outside();
	const hero = makeHero();
	try {
		// A dir inside a checkout (a hero's): refused, nothing written.
		mkdirSync(join(hero, "scratch"));
		const inRepo = await runImpl(fixture, cwd, { threads: "1", into: join(hero, "scratch") });
		assert.deepEqual([inRepo.failed, inRepo.json.code], [true, "in-repo"]);
		assert.deepEqual(readdirSync(join(hero, "scratch")), []);
		// A missing dir in a checkout, or in its .git: refused before it is made, so none is left behind.
		for (const into of [join(hero, "new"), join(hero, ".git", "new")]) {
			const r = await runImpl(fixture, cwd, { threads: "1", into });
			assert.deepEqual([r.failed, r.json.code], [true, "in-repo"], into);
			assert.equal(existsSync(into), false, `${into} not made`);
		}
		// The hero itself, a dir with something in it, or a file: refused.
		for (const into of [hero, join(hero, "kb"), join(hero, ".nosedive", "config.yaml")]) {
			const r = await runImpl(fixture, cwd, { threads: "1", into });
			assert.deepEqual([r.failed, r.json.code], [true, "not-empty"], into);
		}
		const empty = join(cwd, "empty");
		mkdirSync(empty);
		writeFileSync(join(cwd, "keep.txt"), "x");
		const ok = await runImpl(fixture, cwd, { threads: "2", messages: "2", into: "empty" });
		assert.equal(ok.failed, false, JSON.stringify(ok.json));
		assert.deepEqual([ok.json.root, readdirSync(empty).sort()], [empty, ["hero", "katy", "origin.git", "user"]]);
		const again = await runImpl(fixture, cwd, { threads: "1", into: "empty" });
		assert.deepEqual([again.failed, again.json.code], [true, "not-empty"], "not twice into the same dir");
		const made = await runImpl(fixture, cwd, { threads: "1", messages: "1", into: join(cwd, "new") });
		assert.equal(made.json.root, join(cwd, "new"), "a missing dir is made");
		const bad = await runImpl(fixture, cwd, { threads: "1", katy: cwd });
		assert.deepEqual([bad.failed, bad.json.code], [true, "no-katy"]);
	} finally {
		rmSync(hero, { recursive: true, force: true });
		rmSync(cwd, { recursive: true, force: true });
	}
});

test("fixture: a caller's GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE or GIT_CEILING_DIRECTORIES reach none of its git", async () => {
	const cwd = outside();
	const caller = makeHero();
	const saved = Object.fromEntries(GIT_ENV.map((k) => [k, process.env[k]]));
	const restore = () => {
		for (const [k, v] of Object.entries(saved)) {
			if (v === undefined) delete process.env[k];
			else process.env[k] = v;
		}
	};
	let root: string | undefined;
	try {
		assert.deepEqual(gitEnv({ GIT_DIR: "x", GIT_WORK_TREE: "y", GIT_INDEX_FILE: "z", GIT_CEILING_DIRECTORIES: "c", HOME: "h" }), { HOME: "h" });
		// As if run from a git hook in the caller's repo: every git it runs would otherwise write there.
		process.env.GIT_DIR = join(caller, ".git");
		process.env.GIT_WORK_TREE = caller;
		process.env.GIT_INDEX_FILE = join(caller, ".git", "index");
		const r = await runImpl(fixture, cwd, { threads: "2", messages: "2", efforts: "2" });
		restore();
		root = r.json.root;
		assert.equal(r.failed, false, JSON.stringify(r.json));
		assert.equal(spawnSync("git", ["-C", r.json.hero, "log", "-1", "--format=%s", "main"], { encoding: "utf8" }).stdout.trim(), "fixture: a scratch hero", "committed in the scratch hero");
		assert.equal(spawnSync("git", ["-C", caller, "rev-parse", "-q", "--verify", "HEAD"]).status, 1, "the caller's repo has no commit");
		assert.equal(existsSync(join(caller, ".git", "index")), false, "nor an index");
		assert.equal(spawnSync("git", ["-C", caller, "config", "--local", "--get", "remote.origin.url"]).status, 1, "nor an origin");
		// A ceiling that hides the checkout from git's search doesn't let --into in.
		mkdirSync(join(caller, "scratch"));
		process.env.GIT_CEILING_DIRECTORIES = caller;
		const ceiling = await runImpl(fixture, cwd, { threads: "1", into: join(caller, "scratch") });
		restore();
		assert.deepEqual([ceiling.failed, ceiling.json.code], [true, "in-repo"]);
	} finally {
		restore();
		if (root) rmSync(root, { recursive: true, force: true });
		rmSync(caller, { recursive: true, force: true });
		rmSync(cwd, { recursive: true, force: true });
	}
});

test("fixture: npm run fixture refuses a flag it doesn't take", () => {
	const main = fileURLToPath(new URL("../lib/brij/fixture-main.ts", import.meta.url));
	for (const argv of [["--bogus", "1"], ["--threads", "1", "--port", "80"], ["threads"]]) {
		const r = spawnSync(process.execPath, [main, ...argv], { encoding: "utf8", cwd: tmpdir() });
		assert.equal(r.status, 1, argv.join(" "));
		const j = JSON.parse(r.stdout.trim());
		assert.deepEqual([j.ok, j.code], [false, "invalid"], argv.join(" "));
	}
	assert.match(JSON.parse(spawnSync(process.execPath, [main, "--bogus", "1"], { encoding: "utf8", cwd: tmpdir() }).stdout).error, /no --bogus: it takes --threads, .*--into, --katy/);
});

test("fixture: npm run fixture refuses a flag with no value, or another flag where its value goes", () => {
	const main = fileURLToPath(new URL("../lib/brij/fixture-main.ts", import.meta.url));
	const cwd = outside();
	try {
		for (const argv of [["--into"], ["--into", "--bogus"], ["--threads", "--seed", "1"], ["--seed", "1", "--katy"]]) {
			const r = spawnSync(process.execPath, [main, ...argv], { encoding: "utf8", cwd });
			assert.equal(r.status, 1, argv.join(" "));
			const j = JSON.parse(r.stdout.trim());
			assert.deepEqual([j.ok, j.code], [false, "invalid"], argv.join(" "));
			assert.match(j.error, /takes a value/, argv.join(" "));
		}
		assert.deepEqual(readdirSync(cwd), [], "no dir named --bogus, nor anything else");
	} finally {
		rmSync(cwd, { recursive: true, force: true });
	}
});

test("fixture: fails closed when git can't tell whether --into is in a repo", async () => {
	const cwd = outside();
	const repo = makeHero();
	try {
		// A repo git can't read (here a broken config; dubious ownership or permissions fail the same way): not "not a git repository".
		writeFileSync(join(repo, ".git", "config"), "[core\nthis is not a config\n");
		const err = spawnSync("git", ["-C", repo, "rev-parse", "--git-dir"], { encoding: "utf8", env: { ...gitEnv(), LC_ALL: "C" } });
		assert.notEqual(err.status, 0, "git fails in it");
		assert.doesNotMatch(err.stderr, /not a git repository/);
		for (const into of [join(repo, "new"), join(repo, "kb", "new")]) {
			const r = await runImpl(fixture, cwd, { threads: "1", into });
			assert.deepEqual([r.failed, r.json.code], [true, "in-repo"], into);
			assert.match(r.json.error, /git can't tell whether it is in a repo/);
			assert.equal(existsSync(into), false, `${into} not made`);
		}
	} finally {
		rmSync(repo, { recursive: true, force: true });
		rmSync(cwd, { recursive: true, force: true });
	}
});

test("fixture: a failure removes only what it made, the version read and port included", async () => {
	const cwd = outside();
	// A katy whose every command drops a file of someone else's in the --into dir, then fails (or succeeds, with no rpc.ts to read the version from).
	const fakeKaty = (name: string, result: string, rpc: boolean) => {
		const dir = join(cwd, name);
		mkdirSync(join(dir, "lib", "katy"), { recursive: true });
		writeFileSync(join(dir, "lib", "katy", "commands.ts"), `import { writeFileSync } from "node:fs";\nimport { dirname, join } from "node:path";\nexport const BY_NAME = new Map();\nexport async function runCommand(name, params, env) {\n\twriteFileSync(join(dirname(env.cwd), "theirs.txt"), "x");\n\treturn ${result};\n}\n`);
		writeFileSync(join(dir, "lib", "katy", "rpc-main.ts"), "");
		if (rpc) writeFileSync(join(dir, "lib", "katy", "rpc.ts"), `export const RPC_VERSION = "1.0.0";\n`);
		return dir;
	};
	const failing = fakeKaty("katy-fails", `{ ok: false, error: "boom" }`, true);
	const noRpc = fakeKaty("katy-no-rpc", `{ ok: true, id: "m1", thread: "t1" }`, false);
	try {
		// An --into dir that was there: what the fixture put in it goes, anything else stays.
		for (const katy of [failing, noRpc]) {
			const into = join(cwd, `into-${katy.split("/").at(-1)}`);
			mkdirSync(into);
			const r = await runImpl(fixture, cwd, { threads: "1", messages: "1", into, katy });
			assert.equal(r.failed, true, JSON.stringify(r.json));
			assert.deepEqual(readdirSync(into), ["theirs.txt"], katy);
		}
		// An --into dir the fixture made: it goes whole.
		const made = join(cwd, "made");
		const r = await runImpl(fixture, cwd, { threads: "1", messages: "1", into: made, katy: failing });
		assert.deepEqual([r.failed, r.json.code], [true, "failed"]);
		assert.match(r.json.error, /katy:connect failed: boom/);
		assert.equal(existsSync(made), false, "the dir it made is gone");
	} finally {
		rmSync(cwd, { recursive: true, force: true });
	}
});

test("fixture: katy is imported with the caller's session and tokens already gone from the env, and they come back after", async () => {
	const cwd = outside();
	// A katy that writes down, as it loads, the env it sees.
	const katy = join(cwd, "katy-env");
	const seen = join(cwd, "seen.json");
	mkdirSync(join(katy, "lib", "katy"), { recursive: true });
	writeFileSync(
		join(katy, "lib", "katy", "commands.ts"),
		`import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(seen)}, JSON.stringify(process.env));\nexport const BY_NAME = new Map();\nexport async function runCommand() {\n\treturn { ok: false, error: "boom" };\n}\n`,
	);
	writeFileSync(join(katy, "lib", "katy", "rpc-main.ts"), "");
	const keys = ["KATY_SESSION", "KATY_TOKEN", "KATY_APP_PID", "KATY_STATE_PILOT", "BRIJ_DETACHED", "BRIJ_KATY_RPC", "GH_TOKEN", "GITHUB_TOKEN"];
	const before = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
	for (const k of keys) process.env[k] = `caller-${k}`;
	try {
		const r = await runImpl(fixture, cwd, { threads: "1", messages: "1", into: join(cwd, "into"), katy });
		assert.deepEqual([r.failed, r.json.code], [true, "failed"]);
		const env = JSON.parse(readFileSync(seen, "utf8")) as Record<string, string>;
		for (const k of keys) assert.equal(env[k], undefined, `${k} is gone when katy loads`);
		assert.match(env.NOSEDIVE_HERO ?? "", /into[\\/]hero$/, "katy loads on the scratch hero");
		for (const k of keys) assert.equal(process.env[k], `caller-${k}`, `${k} is back after`);
	} finally {
		for (const [k, v] of Object.entries(before)) {
			if (v === undefined) delete process.env[k];
			else process.env[k] = v;
		}
		rmSync(cwd, { recursive: true, force: true });
	}
});

test("fixture: warns past 5,000 messages", async () => {
	assert.equal(sizeWarning({ ...DEFAULTS, threads: 500, messages: 10 }), null, "5,000 exactly");
	assert.match(sizeWarning({ ...DEFAULTS, threads: 500, messages: 10, long: 1 }) ?? "", /5001 messages is over 5000/);
	assert.match(sizeWarning({ ...DEFAULTS, threads: 500, messages: 10, questions: 1 }) ?? "", /5001 messages/, "questions count");
	// On stderr before it writes anything (here it then fails at once: no katy).
	const cwd = outside();
	const out: string[] = [];
	const err: string[] = [];
	try {
		await assert.rejects(fixture({ threads: "600", messages: "10", katy: cwd }, { cwd, out: (l: string) => void out.push(l), err: (l: string) => void err.push(l), stdin: async () => "", capes: [] } as unknown as Ctx));
		assert.equal(JSON.parse(out[0]!).code, "no-katy");
		assert.match(err.join("\n"), /6000 messages is over 5000/);
	} finally {
		rmSync(cwd, { recursive: true, force: true });
	}
});

test("fixture: a katy that mints effort roots through core with no offline minter (test-crud.ts) is refused before any effort", async () => {
	const cwd = outside();
	try {
		const katy = join(cwd, "katy-core-mint");
		mkdirSync(join(katy, "lib", "katy"), { recursive: true });
		writeFileSync(join(katy, "lib", "katy", "commands.ts"), `export const BY_NAME = new Map();\nexport async function runCommand(name) {\n\treturn { ok: false, error: "ran " + name };\n}\n`);
		writeFileSync(join(katy, "lib", "katy", "effort-mint.ts"), "");
		writeFileSync(join(katy, "lib", "katy", "rpc-main.ts"), "");
		const r = await runImpl(fixture, cwd, { threads: "1", messages: "1", efforts: "2", katy });
		assert.deepEqual([r.failed, r.json.code], [true, "unsupported"], JSON.stringify(r.json));
		assert.match(r.json.error, /mints effort roots through core and has no lib\/katy\/test-crud\.ts/);
	} finally {
		rmSync(cwd, { recursive: true, force: true });
	}
});

test("fixture: parked threads, with a katy that parks (katy-rpc 1.26.68); refused with one that doesn't", async () => {
	const cwd = outside();
	try {
		const r = await runImpl(fixture, cwd, { threads: "3", messages: "2", parked: "2" });
		if (!katyRpcAtLeast(1, 26, 68)) {
			assert.deepEqual([r.failed, r.json.code], [true, "unsupported"]);
			assert.match(r.json.error, /predates parked threads/);
			return;
		}
		assert.equal(r.failed, false, JSON.stringify(r.json));
		const log = readFileSync(join(r.json.hero, ".nosedive", "local", "katy", "log.jsonl"), "utf8");
		assert.equal(log.split("\n").filter((l) => l.includes(`"kind":"park"`)).length, 2, "two threads parked");
		rmSync(r.json.root, { recursive: true, force: true });
	} finally {
		rmSync(cwd, { recursive: true, force: true });
	}
});
