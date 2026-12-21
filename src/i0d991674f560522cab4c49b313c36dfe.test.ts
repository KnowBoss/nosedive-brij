import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { identityFile } from "../lib/brij/helm-channel.ts";
import { signInFile } from "../lib/brij/helm-relay.ts";
import { totpFile } from "../lib/brij/helm-totp.ts";
import { makeHero, ROOT, runImpl } from "../lib/brij/test-hero.ts";
import { i0d991674f560522cab4c49b313c36dfe as login } from "./i0d991674f560522cab4c49b313c36dfe.ts";

test("helm --login: GitHub's device flow (no scopes) against the relay's OAuth app, the credential kept 0600 in helm.json", async (t) => {
	const seen: { path: string; body: string }[] = [];
	let polls = 0;
	// One local stand-in for both the relay and GitHub: never the real relay.
	const server = createServer((req, res) => {
		let body = "";
		req.on("data", (d) => (body += d));
		req.on("end", () => {
			seen.push({ path: req.url ?? "", body });
			const send = (v: unknown, status = 200) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(v));
			if (req.url === "/api/config") return send({ github: { clientId: "client-1", url: base } });
			if (req.url === "/login/device/code") return send({ device_code: "dev-1", user_code: "ABCD-1234", verification_uri: "https://github.com/login/device", interval: 0, expires_in: 60 });
			if (req.url === "/login/oauth/access_token") return send(++polls < 2 ? { error: "authorization_pending" } : { access_token: "gho_x" });
			if (req.url === "/api/credential") return send({ handle: "pilot", credential: "relay-cred", origin: "https://pilot-helm.nosedive.dev" });
			send({ error: "no" }, 404);
		});
	});
	await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
	const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	t.after(() => new Promise<void>((ok) => server.close(() => ok())));
	process.env.BRIJ_HELM_RELAY = base;
	t.after(() => delete process.env.BRIJ_HELM_RELAY);
	const hero = makeHero();
	const out = await runImpl(login, hero);
	assert.deepEqual(out.json, { ok: true, relay: base, handle: "pilot", origin: "https://pilot-helm.nosedive.dev", hero: ROOT, enabled: false, hint: "Turn it on with brij.helm: true in .nosedive/local/config.yaml, then restart brij." });
	assert.equal(new URLSearchParams(seen.find((s) => s.path === "/login/device/code")!.body).get("scope"), "", "no scopes");
	const cred = JSON.parse(seen.find((s) => s.path === "/api/credential")!.body) as { token: string; installId: string };
	assert.equal(cred.token, "gho_x");
	const kept = JSON.parse(readFileSync(signInFile(hero), "utf8"));
	assert.deepEqual(kept, { relay: base, handle: "pilot", credential: "relay-cred", origin: "https://pilot-helm.nosedive.dev", installId: cred.installId });
	for (const f of [signInFile(hero), identityFile(hero), totpFile(hero)]) if (process.platform !== "win32") assert.equal(statSync(f).mode & 0o777, 0o600, f);
	// A second login keeps the install id (the relay keys a credential by it).
	polls = 0;
	await runImpl(login, hero);
	assert.equal(JSON.parse(seen.filter((s) => s.path === "/api/credential")[1]!.body).installId, cred.installId);
});

test("helm --login refuses a plain-http relay that is not localhost, before any request", async () => {
	process.env.BRIJ_HELM_RELAY = "http://relay.example";
	try {
		const out = await runImpl(login, makeHero());
		assert.equal(out.failed, true);
		assert.match(out.json.error, /only on localhost/);
	} finally {
		delete process.env.BRIJ_HELM_RELAY;
	}
});
