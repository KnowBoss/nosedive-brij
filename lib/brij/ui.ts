import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { brijDir, readText } from "./hero.ts";

// brij's own state: the UI of each device the pilot opens brij on (the brij memo, "Chat state": "brij's, local:
// .nosedive/local/brij/ holds token, serve.json and UI state (layout, drafts, per-device seen); never in the state ref").
// The conversation is katy's; this is only how the page was left: the panel's width, the left frame's URL, what is
// collapsed, unsent drafts, and when each thread was last seen there. The browser keeps a copy (localStorage) and brij
// keeps this one, so a cleared browser on the device gets its layout and drafts back.

export const uiFile = (main: string) => join(brijDir(main), "ui.json");
export type DeviceUi = { layout: Record<string, unknown>; drafts: Record<string, string>; seen: Record<string, string>; at: string };
export type Ui = { devices: Record<string, DeviceUi> };

const DEVICE = /^[A-Za-z0-9_-]{4,64}$/;
const KEY = /^[A-Za-z0-9_.:-]{1,80}$/;
const MAX_DEVICES = 20;
const MAX_KEYS = 200;
const MAX_DRAFT = 16_384;
const LAYOUT = ["panelWidth", "left", "foldAll", "fold"] as const;

export function readUi(main: string): Ui {
	try {
		const v = JSON.parse(readText(uiFile(main)) ?? "") as Ui;
		return v && typeof v.devices === "object" && v.devices ? v : { devices: {} };
	} catch {
		return { devices: {} };
	}
}

/** One device's UI state, or an empty one. */
export function deviceUi(main: string, device: string): DeviceUi {
	if (!DEVICE.test(device)) throw Object.assign(new Error("a device is 4 to 64 of A-Za-z0-9_-"), { status: 400 });
	return readUi(main).devices[device] ?? { layout: {}, drafts: {}, seen: {}, at: "" };
}

const strMap = (v: unknown, max: number): Record<string, string> => {
	const out: Record<string, string> = {};
	if (!v || typeof v !== "object") return out;
	for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (KEY.test(k) && typeof x === "string") out[k] = x.slice(0, max);
	return out;
};

/**
 * Merges a device's patch into brij's UI state: `layout` keys (the panel's width, the left frame's URL, collapse), drafts
 * (an empty one deletes it), seen (thread to time). Kept to 20 devices (the oldest go), 200 drafts and 200 seen each.
 */
export function patchUi(main: string, device: string, patch: { layout?: unknown; drafts?: unknown; seen?: unknown }): DeviceUi {
	const ui = readUi(main);
	const cur = deviceUi(main, device);
	const layout = { ...cur.layout };
	if (patch.layout && typeof patch.layout === "object") {
		for (const k of LAYOUT) {
			const v = (patch.layout as Record<string, unknown>)[k];
			if (v === undefined) continue;
			if (v === null) delete layout[k];
			else if (k === "panelWidth" && typeof v === "number" && v >= 0 && v < 10_000) layout[k] = Math.round(v);
			else if (k === "left" && typeof v === "string") layout[k] = v.slice(0, 2000);
			else if (k === "foldAll" && typeof v === "boolean") layout[k] = v;
			else if (k === "fold" && typeof v === "object") layout[k] = Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([id, f]) => KEY.test(id) && typeof f === "boolean").slice(0, MAX_KEYS));
		}
	}
	const drafts = { ...cur.drafts };
	for (const [k, t] of Object.entries(strMap(patch.drafts, MAX_DRAFT))) {
		if (t) drafts[k] = t;
		else delete drafts[k];
	}
	const seen = { ...cur.seen, ...strMap(patch.seen, 40) };
	const keep = (m: Record<string, string>) => Object.fromEntries(Object.entries(m).slice(-MAX_KEYS));
	const next: DeviceUi = { layout, drafts: keep(drafts), seen: keep(seen), at: new Date().toISOString() };
	ui.devices[device] = next;
	const devices = Object.entries(ui.devices).sort((a, b) => String(b[1].at).localeCompare(String(a[1].at))).slice(0, MAX_DEVICES);
	ui.devices = Object.fromEntries(devices);
	mkdirSync(brijDir(main), { recursive: true });
	const temp = `${uiFile(main)}.${process.pid}.tmp`;
	writeFileSync(temp, `${JSON.stringify(ui, null, 2)}\n`, { mode: 0o600 });
	renameSync(temp, uiFile(main));
	return next;
}
