import type { AppStore, Mount } from "./mount.ts";

// What brij says of a mount's stores: the demo banner and save states it draws above the cape's frame, and the
// "Set up for real" page. brij owns these words; a cape never renders them.
// @see kb/01a2656f-be27-7a52-b930-59d5c698650b.md

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export const DEMO_TEXT = "Demo mode: data saves to a throwaway repo on this machine and can be wiped.";
export const FORCED_TEXT = "Demo forced by NOSEDIVE_DEMO: your bound data is not shown.";

/** One store's save state, as the banner shows it: what happened, the plain next step, and whether Push can help. */
export type BannerState = { store: string; text: string; next: string; push: boolean };
/** The banner brij draws above a mount's frame (null: nothing to say). `setup` links the setup page while any store is demo. */
export type StoreBanner = { forced: boolean; text: string | null; setup: string | null; states: BannerState[] };

/** The banner for an app's stores: the demo line (forced or not) with its setup link, and each store's save state. */
export function storeBanner(app: { path: string; stores: AppStore[] }): StoreBanner | null {
	const demo = app.stores.some((s) => s.mode === "demo"), forced = app.stores.some((s) => s.forced);
	if (!demo && !app.stores.some((s) => s.state)) return null;
	const states = app.stores.flatMap((s): BannerState[] => {
		if (!s.state) return [];
		if (s.state.kind === "conflict") return [{ store: s.name, text: `conflict, save stopped in ${s.state.dock}${s.state.files.length ? `: ${s.state.files.join(", ")}` : ""}`, next: s.state.next, push: false }];
		if (s.state.kind === "offline") return [{ store: s.name, text: `offline, ${s.state.unpushed} save(s) held`, next: s.state.next, push: true }];
		return [{ store: s.name, text: `${s.state.unpushed} unpushed save(s) held`, next: s.state.next, push: true }];
	});
	return {
		forced,
		text: demo ? (forced ? FORCED_TEXT : DEMO_TEXT) : null,
		setup: demo ? `/stores/setup?app=${encodeURIComponent(app.path)}` : null,
		states,
	};
}

/** The brij-owned setup page, generated only from a mount's installed manifest and resolved stores. */
export function setupPage(mount: Mount, nonce: string): string {
	const rows = (mount.stores ?? []).map((s) => {
		const demo = s.mode === "demo" ? `<p class="note">Demo data stays at <code>${esc(s.dir)}</code>. It is not copied; the real store starts clean.</p>` : "";
		const where = s.mode === "live" ? `<dt>Repo</dt><dd>${esc(s.repo)} <code>${esc(s.folder)}</code></dd>` : "";
		return `<section data-testid="setup-store" data-store="${esc(s.name)}"><h2>${esc(s.name)}</h2><p>${esc(s.purpose)}</p><dl><dt>Kind</dt><dd>${esc(s.kind)}</dd><dt>Mode</dt><dd><strong>${esc(s.mode)}</strong>${s.forced ? " (forced by NOSEDIVE_DEMO; bound data is not shown)" : ""}</dd>${where}</dl>${demo}<form data-store="${esc(s.name)}"><label>Repository <input name="repo" required autocomplete="off" placeholder="registered repo doc, or a new repo's name"></label><fieldset><legend>Use</legend><label><input type="radio" name="choice" value="pick" checked> Pick a registered repo</label><label><input type="radio" name="choice" value="create"> Create a private repo</label></fieldset><button type="submit">Bind ${esc(s.name)}</button><output aria-live="polite"></output></form></section>`;
	}).join("");
	const app = JSON.stringify(mount.path).replace(/</g, "\\u003c");
	return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Set up stores</title><style>:root{color-scheme:light dark}body{font:15px system-ui,sans-serif;max-width:760px;margin:0 auto;padding:24px 16px;color:#20242a;background:#fff}h1{margin-top:0}section{border:1px solid #ccd2d9;border-radius:12px;padding:16px;margin:16px 0}dl{display:grid;grid-template-columns:max-content 1fr;gap:5px 12px}dt{color:#667085}dd{margin:0}code{overflow-wrap:anywhere}form{display:grid;gap:12px;margin-top:16px}input[name=repo]{font:inherit;padding:8px;border:1px solid #98a2b3;border-radius:7px;background:inherit;color:inherit}fieldset{display:flex;flex-wrap:wrap;gap:18px;border:0;padding:0}button{font:inherit;padding:8px 14px;border:0;border-radius:7px;background:#185adb;color:#fff;width:max-content}.note{padding:10px;border-left:4px solid #d97706;background:#fff8e7;color:#3d2a00}output{white-space:pre-wrap}@media (prefers-color-scheme:dark){body{color:#e6e8eb;background:#16181c}section{border-color:#3a414b}dt{color:#9aa4b2}}</style></head><body><h1>Set up for real</h1><p>Choose where each of ${esc(mount.title)}'s stores lives. A created repo is always private. Demo data is not copied in this version: the real store starts clean.</p>${rows || "<p>This app declares no stores.</p>"}<script nonce="${esc(nonce)}">const key=${JSON.stringify(mount.pageKey)};for(const f of document.querySelectorAll("form[data-store]"))f.addEventListener("submit",async e=>{e.preventDefault();const o=f.querySelector("output"),d=new FormData(f),b=f.querySelector("button");b.disabled=true;o.textContent="Binding…";try{const r=await fetch("/api/stores/bind",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({app:${app},store:f.dataset.store,repo:d.get("repo"),create:d.get("choice")==="create",key})});const j=await r.json().catch(()=>({error:"brij returned no answer"}));o.textContent=j.error||j.message||"Bound.";}finally{b.disabled=false;}});</script></body></html>`;
}
