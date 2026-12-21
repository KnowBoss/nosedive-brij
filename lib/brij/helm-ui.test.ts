import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { HELM_BUTTON, HELM_JS } from "./helm-ui.ts";
import { page } from "./page.ts";

/** A small DOM for the Helm item's code: elements with children, attributes, text and click handlers. */
type El = { tag: string; id: string; className: string; hidden: boolean; disabled: boolean; title: string; type: string; src: string; alt: string; own: string; attrs: Record<string, string>; kids: El[]; parent: El | null; onclick: (() => void) | null; listeners: Record<string, () => void>; open: boolean; textContent: string; setAttribute(k: string, v: string): void; getAttribute(k: string): string | null; appendChild(c: El): El; remove(): void; addEventListener(t: string, f: () => void): void; showModal(): void; close(): void };
function dom() {
	const byId = new Map<string, El>();
	const make = (tag: string): El => {
		const e: El = {
			tag, id: "", className: "", hidden: false, disabled: false, title: "", type: "", src: "", alt: "", own: "", attrs: {}, kids: [], parent: null, onclick: null, listeners: {}, open: false,
			get textContent() { return e.own + e.kids.map((k) => k.textContent).join(""); },
			set textContent(v: string) { e.kids = []; e.own = v; },
			setAttribute(k, v) { e.attrs[k] = v; },
			getAttribute(k) { return e.attrs[k] ?? null; },
			appendChild(c) { c.parent = e; e.kids.push(c); if (c.id) byId.set(c.id, c); return c; },
			remove() { if (e.parent) e.parent.kids = e.parent.kids.filter((k) => k !== e); if (e.id) byId.delete(e.id); },
			addEventListener(t, f) { e.listeners[t] = f; },
			showModal() { e.open = true; },
			close() { e.open = false; },
		};
		return e;
	};
	const body = make("body");
	const find = (id: string): El | null => {
		const walk = (e: El): El | null => (e.id === id ? e : e.kids.map(walk).find(Boolean) ?? null);
		return walk(body);
	};
	const btn = make("button");
	btn.id = "helmbtn";
	btn.hidden = true;
	const dot = make("span");
	dot.id = "helmdot";
	btn.appendChild(dot);
	body.appendChild(btn);
	return { body, find, make, btn, dot };
}

async function run(state: unknown, answers: Record<string, { ok: boolean; status: number; body: unknown }>, yes = true) {
	const d = dom();
	const posts: { path: string; body: Record<string, unknown> }[] = [];
	const notes: string[] = [];
	const ctx: Record<string, unknown> = {
		S: { brij: state },
		$: (id: string) => d.find(id),
		el: (tag: string, cls?: string, text?: string) => {
			const e = d.make(tag);
			if (cls) e.className = cls;
			if (text !== undefined) e.textContent = text;
			return e;
		},
		document: { createElement: (t: string) => d.make(t), body: d.body },
		api: async (path: string, body: Record<string, unknown>) => {
			posts.push({ path, body: JSON.parse(JSON.stringify(body)) as Record<string, unknown> });
			return answers[path] ?? { ok: false, status: 404, body: { error: "no" } };
		},
		askPilot: async () => yes,
		notify: (t: string) => notes.push(t),
		clock: (iso: string) => iso,
		fetch: async () => ({ json: async () => ({ account: "pilot/team", devices: [{ fp: "aa:".repeat(15) + "aa", label: "Phone", lastSeen: "2026-12-21T00:00:00Z", expires: "2027-01-20T00:00:00Z" }] }) }),
		encodeURIComponent,
		Date,
	};
	runInNewContext(`${HELM_JS};this.renderHelm=renderHelm;this.openHelm=openHelm;`, ctx);
	const flush = () => new Promise((r) => setTimeout(r, 10));
	return { d, ctx, posts, notes, flush };
}

test("the Helm item: hidden while helm is off; its dot and label follow the relay link", async () => {
	const off = await run({ helm: { enabled: false } }, {});
	(off.ctx.renderHelm as () => void)();
	assert.equal(off.d.btn.hidden, true);
	const on = await run({ helm: { enabled: true, state: "connected", text: "Connected to the relay." } }, {});
	(on.ctx.renderHelm as () => void)();
	assert.equal(on.d.btn.hidden, false);
	assert.equal(on.d.dot.className, "dot ok");
	assert.equal(on.d.btn.attrs["aria-label"], "Helm (connected)");
	const down = await run({ helm: { enabled: true, state: "offline", text: "The relay connection dropped: reconnecting." } }, {});
	(down.ctx.renderHelm as () => void)();
	assert.equal(down.d.dot.className, "dot bad");
	assert.match(down.d.btn.title, /offline\. The relay connection dropped/);
});

test("the Helm dialog: devices with Revoke (asked first, page-only post), and Show TOTP secret asks brij's page-only endpoint for the QR, secret and URI", async () => {
	const r = await run({ helm: { enabled: true, state: "connected", text: "" } }, {
		"/api/helm/secret": { ok: true, status: 200, body: { secret: "ABCDEFGHIJKLMNOP", uri: "otpauth://totp/brij%3Apilot%2Fteam?secret=ABCDEFGHIJKLMNOP", qr: "<svg/>" } },
		"/api/helm/revoke": { ok: true, status: 200, body: { revoked: ["x"] } },
	});
	(r.ctx.openHelm as () => void)();
	await r.flush();
	const dlg = r.d.find("helmdlg")!;
	assert.equal(dlg.open, true);
	assert.match(r.d.find("helmacct")!.textContent, /pilot\/team/);
	const text = dlg.textContent;
	assert.ok(text.includes("Phone") && !text.includes("ABCDEFGHIJKLMNOP"), "the secret isn't shown until asked");
	const walk = (e: El): El[] => [e, ...e.kids.flatMap(walk)];
	const byTest = (id: string) => walk(dlg).find((e) => e.attrs["data-testid"] === id)!;
	byTest("helm-show-secret").onclick!();
	await r.flush();
	assert.deepEqual(r.posts[0], { path: "/api/helm/secret", body: {} }, "api() adds the approver key");
	assert.equal(byTest("helm-secret").textContent, "ABCD EFGH IJKL MNOP");
	assert.match(byTest("helm-uri").textContent, /^otpauth:\/\/totp\//);
	assert.equal(byTest("helm-qr").src, "data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E");
	byTest("helm-revoke").onclick!();
	await r.flush();
	assert.deepEqual(r.posts[1], { path: "/api/helm/revoke", body: { device: "aa:".repeat(15) + "aa" } });
	assert.deepEqual(r.notes, ["Revoked Phone"]);
});

test("brij's page carries the Helm item in its header, hidden until state says helm is on", () => {
	const html = page("n", "k", {});
	assert.ok(html.includes(HELM_BUTTON));
	assert.match(HELM_BUTTON, / hidden>/);
	assert.ok(html.includes("renderHelm();"), "liveRender draws it");
});
