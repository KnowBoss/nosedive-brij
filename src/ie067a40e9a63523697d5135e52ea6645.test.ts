import assert from "node:assert/strict";
import { test } from "node:test";
import { addSession, readDevices } from "../lib/brij/helm-devices.ts";
import { makeHero, runImpl } from "../lib/brij/test-hero.ts";
import { ie067a40e9a63523697d5135e52ea6645 as revoke } from "./ie067a40e9a63523697d5135e52ea6645.ts";

test("helm --revoke <device>: one by its fingerprint (colons optional), all, and an unknown one refused", async () => {
	const hero = makeHero();
	const a = addSession(hero, "B" + "A".repeat(86), "Phone");
	const b = addSession(hero, "C" + "A".repeat(86), "Laptop");
	const c = addSession(hero, "D" + "A".repeat(86), "Tablet");
	assert.deepEqual((await runImpl(revoke, hero, { revoke: a.fp })).json, { ok: true, revoked: [a.fp] });
	assert.deepEqual((await runImpl(revoke, hero, { revoke: b.fp.replace(/:/g, "").toUpperCase() })).json, { ok: true, revoked: [b.fp] });
	const unknown = await runImpl(revoke, hero, { revoke: a.fp });
	assert.equal(unknown.failed, true);
	assert.equal(unknown.json.code, "missing");
	assert.equal((await runImpl(revoke, hero, { revoke: true })).json.code, "invalid", "a bare --revoke");
	assert.deepEqual((await runImpl(revoke, hero, { revoke: "all" })).json, { ok: true, revoked: [c.fp] });
	assert.deepEqual(readDevices(hero), []);
});
