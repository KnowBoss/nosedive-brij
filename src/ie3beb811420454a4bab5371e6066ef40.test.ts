import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { addSession } from "../lib/brij/helm-devices.ts";
import { saveSignIn } from "../lib/brij/helm-relay.ts";
import { makeHero, runImpl } from "../lib/brij/test-hero.ts";
import { ie3beb811420454a4bab5371e6066ef40 as status } from "./ie3beb811420454a4bab5371e6066ef40.ts";

const KEY = "B" + "A".repeat(86);

test("helm --status: off and signed out by default; then on, signed in, with the open sessions", async () => {
	const hero = makeHero();
	assert.deepEqual((await runImpl(status, hero)).json, { ok: true, enabled: false, relay: "https://helm.nosedive.dev", signedIn: false, handle: null, link: null, fingerprint: null, devices: [] });
	appendFileSync(join(hero, ".nosedive", "local", "config.yaml"), "brij:\n  helm: true\n");
	saveSignIn(hero, { relay: "https://helm.nosedive.dev", handle: "pilot", credential: "c", origin: "o", installId: "i" });
	const device = addSession(hero, KEY, "Phone");
	const on = (await runImpl(status, hero)).json;
	assert.equal(on.enabled, true);
	assert.equal(on.signedIn, true);
	assert.equal(on.handle, "pilot");
	assert.deepEqual(on.devices, [device]);
	assert.ok(!JSON.stringify(on).includes('"c"'), "never the credential");
});
