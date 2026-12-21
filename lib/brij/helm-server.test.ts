import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { saveSignIn } from "./helm-relay.ts";
import { fakeRelay, makeDevice, pageChannel } from "./helm-test-kit.ts";
import { fromBase32, readTotp, totp } from "./helm-totp.ts";
import { call, until, withServer } from "./test-hero.ts";

// brij:serve with helm on, against a fake relay: the header's Helm item, the local endpoints, and the page-only secret,
// which helm can never fetch, end to end through the encrypted channel.

const CREDENTIAL = "cred-" + "y".repeat(40);

test("brij:serve with brij.helm on: state carries the link, /api/helm lists devices, the TOTP secret is page-only and never through helm", async (t) => {
	const relay = await fakeRelay(CREDENTIAL);
	t.after(() => relay.close());
	await withServer(
		async (s) => {
			const cookie = `brij_t_${s.port}=${s.token}`;
			const state = async () => JSON.parse((await call(s.port, "GET", "/api/state", { cookie })).body) as { brij: { helm: { enabled: boolean; state: string; handle: string } } };
			await until(state, (v) => v.brij.helm.state === "connected", 10000, "helm connected in brij's state");
			assert.equal((await state()).brij.helm.handle, "pilot");
			const html = (await call(s.port, "GET", "/", { cookie })).body;
			assert.ok(html.includes('id="helmbtn"') && html.includes("function openHelm"), "the header's Helm item");
			const key = /var APPROVER = "([^"]+)"/.exec(html)![1]!;
			const info = JSON.parse((await call(s.port, "GET", "/api/helm", { cookie })).body);
			assert.equal(info.enabled, true);
			assert.equal(info.account, "pilot/team");
			assert.deepEqual(info.devices, []);
			assert.ok(!("secret" in info));
			// The secret: refused to the token alone, refused with a forged helm mark, shown to brij's own page.
			const pageHeaders = { cookie, origin: `http://localhost:${s.port}`, "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors" };
			assert.equal((await call(s.port, "POST", "/api/helm/secret", { "x-brij-token": s.token }, { key })).status, 403, "token alone");
			assert.equal((await call(s.port, "POST", "/api/helm/secret", pageHeaders, { key: "wrong" })).status, 403, "a wrong key");
			assert.equal((await call(s.port, "POST", "/api/helm/secret", { ...pageHeaders, "x-brij-helm": "x" }, { key })).status, 403, "marked as helm's");
			const shown = await call(s.port, "POST", "/api/helm/secret", pageHeaders, { key });
			assert.equal(shown.status, 200);
			const secret = JSON.parse(shown.body) as { secret: string; uri: string; qr: string; issuer: string; account: string };
			assert.equal(secret.secret, readTotp(s.main)!.secret);
			assert.equal(secret.uri, `otpauth://totp/brij%3Apilot%2Fteam?secret=${secret.secret}&issuer=brij&algorithm=SHA1&digits=6&period=30`);
			assert.match(secret.qr, /^<svg /);

			// Through helm: a page opens, types the TOTP, loads brij's page and its state, and can decide, but never sees the secret.
			const inbox = relay.open("web1");
			const p = await pageChannel((text) => relay.send("web1", text), inbox, await makeDevice(), relay.until);
			assert.equal((await p.next()).type, "auth-required");
			await p.send({ type: "totp", code: totp(fromBase32(secret.secret), Date.now()) });
			assert.equal((await p.next()).type, "auth-ok");
			const fetchVia = async (id: string, method: string, path: string, headers: Record<string, string>, body?: unknown) => {
				await p.send({ type: "req", id, method, path, headers, ...(body === undefined ? {} : { body: Buffer.from(JSON.stringify(body)).toString("base64") }) });
				const head = await p.next();
				const parts: Buffer[] = [];
				for (;;) {
					const f = await p.next();
					if (f.type === "end") break;
					assert.equal(f.type, "chunk", JSON.stringify(f));
					parts.push(Buffer.from(f.data, "base64"));
				}
				return { status: head.status as number, headers: head.headers as Record<string, string>, body: Buffer.concat(parts).toString() };
			};
			const remote = await fetchVia("p1", "GET", "/", { accept: "text/html", "x-helm-navigate": "1" });
			assert.equal(remote.status, 200);
			assert.match(remote.headers["content-security-policy"]!, /script-src 'nonce-/, "brij's own CSP, unchanged");
			const remoteKey = /var APPROVER = "([^"]+)"/.exec(remote.body)![1]!;
			assert.equal(remoteKey, key);
			assert.equal((await fetchVia("p2", "GET", "/api/state", { accept: "application/json" })).status, 200);
			const json = { "content-type": "application/json" };
			assert.equal((await fetchVia("p3", "POST", "/api/helm/secret", json, { key: remoteKey })).status, 403, "never through helm");
			assert.equal((await fetchVia("p4", "POST", "/api/decide", json, { key: remoteKey })).status, 400, "page-only endpoints pass the page check through helm");
			assert.equal(JSON.parse((await call(s.port, "GET", "/api/helm", { cookie })).body).devices.length, 1);
		},
		{ helm: { relay: relay.url, backoff: () => 20 } },
		(dir) => {
			appendFileSync(join(dir, ".nosedive", "local", "config.yaml"), "brij:\n  helm: true\n");
			saveSignIn(dir, { relay: relay.url, handle: "pilot", credential: CREDENTIAL, origin: "https://pilot-helm.nosedive.dev", installId: "i".repeat(43) });
		},
	);
});

test("brij:serve with helm off: no Helm item shown, state says off, the secret endpoint still page-only", async () => {
	await withServer(async (s) => {
		const cookie = `brij_t_${s.port}=${s.token}`;
		const st = JSON.parse((await call(s.port, "GET", "/api/state", { cookie })).body) as { brij: { helm: unknown } };
		assert.deepEqual(st.brij.helm, { enabled: false });
		assert.equal((await call(s.port, "POST", "/api/helm/secret", { "x-brij-token": s.token }, {})).status, 403);
	});
});
