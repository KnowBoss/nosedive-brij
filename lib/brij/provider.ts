import { type FSWatcher, existsSync, watch } from "node:fs";
import { link, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { sumAttrs } from "./katy-layout.ts";

// Who Katy thinks with (katydid's harnesses.json): `katydid wake` keeps one file while she is awake, naming who is Katy,
// who else is signed in on her home and how much of each plan is used. `/katy` shows it at its top, with a button to
// switch, which leaves katydid the same request `katydid switch` does. A hero katydid doesn't run for has no such file,
// and its /katy has no section at all.

const KATYDID = [".nosedive", "local", "katydid"] as const;
const dirOf = (main: string) => join(main, ...KATYDID);
const STATUS = "harnesses.json";
const REQUEST = "switch.json";

export type ProviderName = "claude" | "codex";
export type ProviderLimit = { name: string; usedPercent: number; resetsAt: string | null };
export type ProviderRow = { harness: ProviderName; signedIn: boolean; session: boolean; model: string | null; limits: ProviderLimit[]; checkedAt: string | null };
export type Providers = { active: ProviderName; switching: ProviderName | null; refused: { harness: ProviderName; why: string; at: string | null } | null; rows: ProviderRow[] };

const LABEL: Record<ProviderName, string> = { claude: "Claude", codex: "Codex" };
export const isProvider = (v: unknown): v is ProviderName => v === "claude" || v === "codex";
const text = (v: unknown, max: number): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const iso = (v: unknown): string | null => (typeof v === "string" && Number.isFinite(Date.parse(v)) ? v : null);
const record = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** katydid writes the file at least every 5 minutes while it is awake. */
export const PROVIDER_STALE_MS = 20 * 60_000;

const alive = (pid: number): boolean => {
	try {
		process.kill(pid, 0);
		return true;
	} catch (e) {
		return (e as NodeJS.ErrnoException).code === "EPERM";
	}
};

/** The file's JSON as katydid writes it, or null: turns can write in the hero, so only that shape counts. */
export function providersOf(value: unknown, running: (pid: number) => boolean = alive, now = Date.now()): Providers | null {
	const v = record(value);
	if (!v || v.version !== 1 || !isProvider(v.active) || !Array.isArray(v.harnesses)) return null;
	// Left behind by a katydid that crashed: no one would take a switch.
	if (typeof v.pid !== "number" || !Number.isInteger(v.pid) || v.pid <= 0 || !running(v.pid)) return null;
	// Its process id may since be another program's, so the file must also be one katydid still keeps.
	const at = iso(v.at);
	if (!at || now - Date.parse(at) > PROVIDER_STALE_MS) return null;
	const rows: ProviderRow[] = [];
	for (const one of v.harnesses.slice(0, 10)) {
		const h = record(one);
		if (!h || !isProvider(h.harness) || rows.some((r) => r.harness === h.harness)) continue;
		const limits = (Array.isArray(h.limits) ? h.limits.slice(0, 10) : []).flatMap((raw): ProviderLimit[] => {
			const l = record(raw);
			const name = text(l?.name, 60);
			return l && name && typeof l.usedPercent === "number" && Number.isFinite(l.usedPercent) ? [{ name, usedPercent: Math.max(0, Math.min(100, l.usedPercent)), resetsAt: iso(l.resetsAt) }] : [];
		});
		rows.push({ harness: h.harness, signedIn: h.signedIn === true, session: h.session === true, model: text(h.model, 80), limits, checkedAt: iso(h.checkedAt) });
	}
	if (!rows.some((r) => r.harness === v.active)) return null;
	const no = record(v.refused);
	return { active: v.active, switching: isProvider(v.switching) ? v.switching : null, refused: no && isProvider(no.harness) ? { harness: no.harness, why: text(no.why, 300) ?? "no reason given", at: iso(no.at) } : null, rows };
}

/** Who Katy thinks with, or null where katydid isn't awake (or is one from before this file). */
export async function readProviders(main: string): Promise<Providers | null> {
	const json = async (name: string): Promise<unknown> => {
		try {
			return JSON.parse(await readFile(join(dirOf(main), name), "utf8"));
		} catch {
			return null;
		}
	};
	const now = providersOf(await json(STATUS));
	if (!now || now.switching) return now;
	// A request katydid hasn't taken yet (it is in a turn, or waiting) shows as the switch it will be.
	const asked = record(await json(REQUEST))?.harness;
	return isProvider(asked) && asked !== now.active ? { ...now, switching: asked } : now;
}

export class SwitchRefused extends Error {
	readonly code: string;
	constructor(message: string, code: string) {
		super(message);
		this.code = code;
	}
}

/** Asks katydid to make `to` Katy. Asking again for the one she is on, or is moving to, asks for nothing. */
export async function askSwitch(main: string, to: ProviderName): Promise<Providers> {
	const now = await readProviders(main);
	if (!now) throw new SwitchRefused("katydid isn't awake for this hero, so no one can switch Katy", "asleep");
	if (now.switching === to || (!now.switching && now.active === to)) return now;
	if (now.switching) throw new SwitchRefused(`Katy is moving to ${LABEL[now.switching]}: wait for that first`, "switching");
	if (!now.rows.find((r) => r.harness === to)?.signedIn) throw new SwitchRefused(`${LABEL[to]} isn't signed in on Katy's home`, "signed-out");
	const file = join(dirOf(main), REQUEST);
	const temp = `${file}.${process.pid}.${Math.random().toString(16).slice(2)}.tmp`;
	await writeFile(temp, `${JSON.stringify({ harness: to, ifOther: true, at: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 });
	// A link, unlike a rename, never replaces a request made since the read above (another tab's, or `katydid switch`'s).
	try {
		await link(temp, file);
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code === "EEXIST") {
			const since = await readProviders(main);
			if (since && (since.switching === to || (!since.switching && since.active === to))) return since;
			throw new SwitchRefused("Another switch was asked for at the same time: wait for that first", "switching");
		}
		// A disk without hard links.
		await rename(temp, file);
	} finally {
		await rm(temp, { force: true });
	}
	return { ...now, switching: to, refused: null };
}

/** Calls `poke` when the status or a request changes. The folder may not be there yet: its parent is watched for it. */
export function watchProviders(main: string, poke: () => void): { close: () => void } {
	const watchers: FSWatcher[] = [];
	const on = (dir: string, fn: (name: string | null) => void): FSWatcher | null => {
		try {
			const w = watch(dir, { persistent: false }, (_e, name) => fn(name === null ? null : String(name)));
			w.on("error", () => w.close());
			watchers.push(w);
			return w;
		} catch {
			return null;
		}
	};
	const own = () => on(dirOf(main), (name) => (name === null || name === STATUS || name === REQUEST) && poke());
	if (existsSync(dirOf(main))) own();
	else {
		const parent = on(join(main, ".nosedive", "local"), () => {
			if (!existsSync(dirOf(main))) return;
			parent?.close();
			own();
			poke();
		});
	}
	return { close: () => watchers.forEach((w) => w.close()) };
}

const esc = (v: string) => v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** A limit this full is in --warn. */
export const PROVIDER_WARN_PERCENT = 85;

/** A reset in words, such as "resets in 2h"; "" once it has passed. */
function resets(at: string | null, now: number): string {
	const m = at ? Math.round((Date.parse(at) - now) / 60_000) : 0;
	if (m <= 0) return "";
	return `resets in ${m < 60 ? `${m}m` : m < 2880 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`}`;
}

function row(r: ProviderRow, p: Providers, now: number): string {
	const on = r.harness === p.active;
	const moving = p.switching === r.harness;
	const state = on ? "Katy now" : moving ? "switching…" : !r.signedIn ? "not signed in" : r.session ? "has a session" : "never been Katy here";
	const tip = r.session ? `Katy picks up her ${LABEL[r.harness]} session` : `Katy starts a new ${LABEL[r.harness]} session`;
	const button = on ? "" : `<button type="button" data-switch="${r.harness}" data-testid="katy-switch-${r.harness}" title="${esc(tip)}"${p.switching || !r.signedIn ? " disabled data-off" : ""}>Switch to ${LABEL[r.harness]}</button>`;
	const limits = r.limits
		.map((l) => {
			// A limit whose reset has passed is from before it: what is used now isn't known until the next check.
			const passed = l.resetsAt !== null && Date.parse(l.resetsAt) <= now;
			const used = Math.round(l.usedPercent);
			if (passed) return `<li><span>${esc(l.name)}</span><span class="mute">has reset since the last check</span></li>`;
			const when = resets(l.resetsAt, now);
			return `<li${used >= PROVIDER_WARN_PERCENT ? ` class="hot"` : ""}><span>${esc(l.name)}</span><meter min="0" max="100" value="${used}" aria-label="${esc(`${LABEL[r.harness]} ${l.name}`)}">${used}%</meter><span>${used}% used</span>${when ? `<span class="mute">${when}</span>` : ""}</li>`;
		})
		.join("");
	return `<li class="prov${on ? " on" : ""}" data-testid="katy-provider-${r.harness}"><div class="head"><strong>${LABEL[r.harness]}</strong><span class="st">${state}</span>${r.model && r.model !== "default" ? `<span class="mute">${esc(r.model)}</span>` : ""}${button}</div>${limits ? `<ul class="lims">${limits}</ul>` : r.signedIn ? `<p class="mute">Usage isn't known yet.</p>` : ""}</li>`;
}

/** /katy's Provider section; "" without one, so a hero katydid doesn't run for sees nothing of it. */
export function providerSection(p: Providers | null, now: number): string {
	if (!p) return "";
	const say = p.switching ? `Moving Katy to ${LABEL[p.switching]}. She finishes what she's doing first; messages wait for her.` : p.refused ? `${LABEL[p.refused.harness]} couldn't take over, so Katy stays on ${LABEL[p.active]}: ${p.refused.why}` : "";
	// The heading's words while the pane is shut: who is Katy, and what wants the pilot.
	const near = p.rows.find((r) => r.harness === p.active)?.limits.filter((l) => l.usedPercent >= PROVIDER_WARN_PERCENT && !(l.resetsAt && Date.parse(l.resetsAt) <= now)) ?? [];
	const hot = [...(p.refused && !p.switching ? [`${LABEL[p.refused.harness]} couldn't take over`] : []), ...near.map((l) => `${l.name} ${Math.round(l.usedPercent)}% used`)].join(", ");
	return `<section class="provs" data-testid="katy-provider"${sumAttrs(p.switching ? `${LABEL[p.active]}, moving to ${LABEL[p.switching]}` : LABEL[p.active], hot)}><ul>${p.rows.map((r) => row(r, p, now)).join("")}</ul><p class="say${p.refused && !p.switching ? " bad" : ""}" id="switchsay" data-testid="katy-switch-say">${esc(say)}</p></section>`;
}

export const PROVIDER_CSS = String.raw`
.provs ul{list-style:none;margin:0;padding:0;display:grid;gap:6px}
.prov{background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:7px 12px;min-width:0}.prov.on{border-color:var(--ok)}
.prov .head{display:flex;flex-wrap:wrap;gap:4px 8px;align-items:center}.prov .head button{margin-left:auto}
.prov .st{font-size:12px;border-radius:9px;padding:0 7px;border:1px solid var(--line);color:var(--mute)}.prov.on .st{color:var(--ok);border-color:var(--ok)}
.provs .lims{margin-top:5px;gap:2px;font-size:13px}.provs .lims li{display:flex;flex-wrap:wrap;gap:2px 8px;align-items:center;font-variant-numeric:tabular-nums}.provs .lims meter{width:90px}.provs .lims .hot{color:var(--warn)}
.provs .say{margin:6px 0 0;font-size:13px}.provs .say:empty{display:none}.provs .say.bad{color:var(--warn)}
@media (pointer:coarse){.prov .head button{min-height:40px}}
`;

/**
 * The section's script, right after the panes, so its button works while the other sections load. Its button asks brij's page (`brijSwitch`, which holds the page's key), and
 * `brijProvider(html)`, from brij's `provider` event, redraws it in place, keeping the focus on its button. Katydid going
 * to sleep hides the pane; on a page drawn without one, the next reload brings it.
 */
export const PROVIDER_JS = String.raw`
(function () {
	var slot = document.getElementById("slot-provider");
	if (!slot) return;
	var asking = false;
	function said() { var s = document.getElementById("switchsay"); return s ? s.textContent : ""; }
	window.brijProvider = function (html) {
		if (typeof html !== "string") return;
		var a = document.activeElement, had = a && slot.contains(a), was = said();
		slot.innerHTML = html;
		var pane = slot.closest("[data-pane]");
		if (pane) pane.hidden = !html;
		if (typeof window.brijSum === "function") window.brijSum("provider");
		// The section is redrawn whole, so a screen reader hears its line from the page's announcer.
		var line = said(), sr = document.getElementById("movesay");
		if (sr && line && line !== was) sr.textContent = line;
		var b = had && (slot.querySelector("[data-switch]:not([disabled])") || (pane && !pane.hidden && pane.querySelector(".disc")));
		if (b) b.focus({ preventScroll: true });
	};
	slot.addEventListener("click", function (ev) {
		var b = ev.target && ev.target.closest ? ev.target.closest("[data-switch]") : null;
		if (!b || b.disabled || asking) return;
		var say = document.getElementById("switchsay"), host = null;
		try { host = window.parent !== window ? window.parent : null; if (host && typeof host.brijSwitch !== "function") host = null; } catch (e) { host = null; }
		if (!host) { if (say) say.textContent = "Open this in brij's left frame to switch."; return; }
		asking = true;
		host.brijSwitch(b.getAttribute("data-switch")).then(function (r) {
			asking = false;
			if (r && r.ok) return window.brijProvider(r.html);
			var now = document.getElementById("switchsay");
			if (now) now.textContent = (r && r.error) || "refused";
		});
	});
})();
`;
