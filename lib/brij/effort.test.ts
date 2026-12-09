import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { call, until, withServer } from "./test-hero.ts";
import { chatView, effortsView } from "./view.ts";

// Threads by effort (the brij memo, Chat, "By effort"; katy-rpc 1.3.0): katy tags each thread with an effort (null: main)
// and counts New threads per effort; brij shows them, offers the efforts (katy:efforts) and sends the selected one.

type Served = { port: number; token: string };
const auth = (s: Served) => ({ "x-brij-token": s.token });
const state = async (s: Served) => JSON.parse((await call(s.port, "GET", "/api/state", auth(s))).body);
const post = async (s: Served, path: string, body: unknown) => {
	const r = await call(s.port, "POST", path, auth(s), body);
	return { status: r.status, body: JSON.parse(r.body || "{}") };
};

/** Two effort roots committed in the hero, the main checkout on brij-ui's branch. */
function efforts(dir: string) {
	const git = (...a: string[]) => spawnSync("git", ["-C", dir, "-c", "user.email=t@example.com", "-c", "user.name=t", ...a], { encoding: "utf8" });
	mkdirSync(join(dir, "efforts"), { recursive: true });
	const root = (id: string, name: string, stage: string) =>
		writeFileSync(join(dir, "efforts", `${id}.md`), `---\nkind: katy:effort\nid: ${id}\nname: ${name}\ngist: ${name}\nmeta:\n  branch: effort/${name}\n  pilot: dan\n  stage: ${stage}\n---\n\n# ${name}\n`);
	root("01a25c51-0000-7000-8000-0000000000e1", "brij-ui", "implement");
	root("01a25c51-0000-7000-8000-0000000000e2", "katy-core", "design");
	const config = join(dir, ".nosedive", "config.yaml");
	writeFileSync(config, readFileSync(config, "utf8") + "  - efforts/01a25c51-0000-7000-8000-0000000000e1.md\n  - efforts/01a25c51-0000-7000-8000-0000000000e2.md\n");
	// katy:efforts needs to know the pilot (katy's state-pilot), as every effort is someone's.
	const local = join(dir, ".nosedive", "local", "config.yaml");
	writeFileSync(local, readFileSync(local, "utf8") + "katy:\n  state-pilot: dan\n");
	git("add", "-A");
	git("commit", "-q", "-m", "efforts");
	git("checkout", "-q", "-b", "effort/brij-ui");
}

test("chatView carries each thread's effort (null: main) and katy's newByEffort; effortsView reads katy:efforts", () => {
	const view = chatView({
		threads: [
			{ id: "a", state: "open", checking: false, new: true, at: "t", updatedAt: "t", effort: "brij-ui" },
			{ id: "b", state: "open", checking: false, new: false, at: "t", updatedAt: "t" },
		],
		items: [],
		newByEffort: { "brij-ui": 1 },
	});
	assert.deepEqual([view.threads.a!.effort, view.threads.b!.effort, view.newByEffort], ["brij-ui", null, { "brij-ui": 1 }]);
	assert.deepEqual(effortsView({ mode: "effort", effort: "brij-ui", efforts: [{ name: "brij-ui", stage: "implement", branch: "effort/brij-ui", pilot: "dan" }] }), {
		current: "brij-ui",
		mode: "effort",
		efforts: [{ name: "brij-ui", stage: "implement", branch: "effort/brij-ui" }],
	});
	assert.deepEqual(effortsView({ mode: "main", effort: null }), { current: null, mode: "main", efforts: [] });
});

test("brij offers katy's efforts, sends a new thread under the selected one (main: untagged), keeps a reply in its thread's", async () => {
	await withServer(
		async (s) => {
			const st = await until(() => state(s), (v) => Boolean(v.brij.conversation.ready && v.brij.efforts), 8000, "katy's efforts");
			assert.deepEqual(st.brij.efforts, {
				current: "brij-ui",
				mode: "effort",
				efforts: [
					{ name: "brij-ui", stage: "implement", branch: "effort/brij-ui" },
					{ name: "katy-core", stage: "design", branch: "effort/katy-core" },
				],
			});
			const core = await post(s, "/api/message", { text: "the playbook's next slice", effort: "katy-core", idem: "e1" });
			const plain = await post(s, "/api/message", { text: "a note for no effort", effort: "main", idem: "e2" });
			const reply = await post(s, "/api/message", { text: "and in the same thread", thread: core.body.thread, effort: "brij-ui", idem: "e3" });
			const bad = await post(s, "/api/message", { text: "odd", effort: "Not An Effort", idem: "e4" });
			assert.equal(reply.body.thread, core.body.thread);
			const v = await until(() => state(s), (x) => Boolean(x.threads[bad.body.thread]), 5000, "the threads");
			assert.deepEqual([v.threads[core.body.thread].effort, v.threads[plain.body.thread].effort], ["katy-core", null], "the selected effort; main untagged; a reply doesn't move its thread");
			assert.equal(bad.status, 200);
			assert.notEqual(v.threads[bad.body.thread].effort, "Not An Effort", "a name brij can't send is left to katy");
		},
		{},
		efforts,
	);
});
