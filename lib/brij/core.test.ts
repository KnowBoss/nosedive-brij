import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { coreBeside, coreUrl, provideCore } from "./core.ts";
import { tempDir } from "./test-hero.ts";

/** A made-up nosedive install: `dist/cli.js` beside a `dist/core.js` exporting a Cape's fields. */
function fakeCore(t: { after: (fn: () => void) => unknown }, id = "01a25ba0-0000-7000-8000-0000000000c0") {
	const dir = tempDir("brij-core-", t);
	mkdirSync(join(dir, "dist"));
	writeFileSync(join(dir, "dist", "cli.js"), 'import { main } from "./core.js";\nawait main();\n');
	writeFileSync(
		join(dir, "dist", "core.js"),
		[
			`export const id = ${JSON.stringify(id)};`,
			'export const owner = "o", name = "nosedive-core", shortName = "core", commit = "c", version = "v", docs = [], index = {}, kinds = {};',
			"export const named = { heroOf: () => 'hero' };",
			"export const url = import.meta.url;",
			"export async function main() {}",
			"",
		].join("\n"),
	);
	return { dir, cli: join(dir, "dist", "cli.js"), core: pathToFileURL(join(dir, "dist", "core.js")).href };
}

test("coreBeside: core.js beside a cli script, else null", (t) => {
	const f = fakeCore(t);
	assert.equal(coreBeside(f.cli)?.toLowerCase(), f.core.toLowerCase());
	assert.equal(coreBeside(join(f.dir, "dist", "core.js")), null, "core.js is not a cli");
	assert.equal(coreBeside(join(f.dir, "nope.js")), null);
	assert.equal(coreBeside(join(f.dir, "dist", "cli.ts")), null);
	assert.equal(coreBeside(undefined), null);
});

test("coreUrl: the running core, else beside the nosedive cli, else resolved from brij, else null", (t) => {
	const f = fakeCore(t);
	const fail = () => {
		throw new Error("not found");
	};
	assert.equal(coreUrl({ running: { url: "file:///running/core.js" }, command: { command: "node", args: [f.cli] }, resolve: fail }), "file:///running/core.js");
	assert.equal(coreUrl({ running: undefined, command: { command: "node", args: ["--x", f.cli] }, resolve: fail })?.toLowerCase(), f.core.toLowerCase());
	assert.equal(coreUrl({ running: undefined, command: { command: "nosedive", args: [] }, resolve: () => "file:///resolved/core.js" }), "file:///resolved/core.js");
	assert.equal(coreUrl({ running: undefined, command: { command: "nosedive", args: [] }, resolve: () => "node:fs" }), null);
	assert.equal(coreUrl({ running: undefined, command: { command: "nosedive", args: [] }, resolve: fail }), null);
});

test("provideCore: a bare module's nosedive-core import is the running core, and globalThis.__nosediveCore its Cape", async (t) => {
	const f = fakeCore(t);
	const cape = () => (globalThis as { __nosediveCore?: Record<string, unknown> }).__nosediveCore;
	assert.equal(cape(), undefined, "nothing loaded core in this test process");
	const provided = await provideCore({ running: undefined, command: { command: "node", args: [f.cli] } });
	assert.equal(provided.error, undefined);
	assert.equal(provided.url?.toLowerCase(), f.core.toLowerCase());
	// A module in a folder with no node_modules, as brij's installed revisions are.
	const bare = tempDir("brij-bare-", t);
	writeFileSync(join(bare, "mod.js"), 'import { id, named } from "nosedive-core";\nexport { id, named };\nexport const dynamic = () => import("nosedive-core");\n');
	const mod = (await import(pathToFileURL(join(bare, "mod.js")).href)) as { id: string; named: unknown; dynamic: () => Promise<{ named: unknown }> };
	assert.equal(mod.id, "01a25ba0-0000-7000-8000-0000000000c0");
	assert.equal((await mod.dynamic()).named, mod.named, "one instance");
	assert.equal(cape()?.id, mod.id);
	assert.equal(cape()?.named, mod.named, "the Cape holds the same instance's functions");
	// Once per process: a later call answers the first.
	assert.equal(await provideCore({ running: undefined, command: { command: "nosedive", args: [] } }), provided);
});
