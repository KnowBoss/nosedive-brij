import assert from "node:assert/strict";
import { test } from "node:test";
import { until } from "./test-hero.ts";

test("until polls past a transient throw (half-written JSON, missing file)", async () => {
	let tries = 0;
	const got = await until(
		() => {
			tries++;
			if (tries === 1) return JSON.parse("");
			if (tries === 2) throw Object.assign(new Error("no such file"), { code: "ENOENT" });
			return tries;
		},
		(v) => v === 3,
		2000,
		"the third try",
	);
	assert.equal(got, 3);
});

test("until fails at once on a throw that is not transient", async () => {
	let tries = 0;
	const started = Date.now();
	await assert.rejects(
		until(
			() => {
				tries++;
				throw new Error("command failed");
			},
			() => true,
			5000,
			"a broken get",
		),
		/command failed/,
	);
	assert.equal(tries, 1);
	assert.ok(Date.now() - started < 1000, "no wait for the deadline");
});

test("until names what it waited for when the last try threw a transient error", async () => {
	await assert.rejects(
		until(() => JSON.parse(""), () => true, 100, "the slot"),
		(e: Error) => /timed out waiting for the slot/.test(e.message) && e.cause instanceof SyntaxError,
	);
});
