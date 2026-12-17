import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { DEFAULTS, digest, fixtureOpts, plan, SPECIAL } from "../lib/brij/fixture.ts";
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
