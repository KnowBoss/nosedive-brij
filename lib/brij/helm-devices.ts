import { join } from "node:path";
import { brijDir } from "./hero.ts";
import { fingerprint } from "./helm-channel.ts";
import { readJson, writePrivate } from "./helm-files.ts";

/**
 * The devices a correct TOTP opened this brij for: 30 days each, keyed by the fingerprint of the page's static P-256 key
 * from the handshake, in `.nosedive/local/brij/helm-devices.json` as `{fp, label, pairedAt, lastSeen, expires}`.
 * @see kb/01a29a09-c024-7290-962b-cfa1b6a2a3ed.md
 */
export const DEVICES_FILE = "helm-devices.json";
export const SESSION_MS = 30 * 24 * 3600_000;
const MAX_DEVICES = 32;
/** How stale `lastSeen` may get before a live session writes it again: no write per request. */
const SEEN_EVERY_MS = 10 * 60_000;

export type Device = { fp: string; label: string; pairedAt: string; lastSeen: string; expires: string };
export const devicesFile = (main: string) => join(brijDir(main), DEVICES_FILE);
const FP = /^(?:[0-9a-f]{2}:){15}[0-9a-f]{2}$/;

/** A device's label as brij keeps it: no control characters, 80 at most. */
export const cleanLabel = (value: unknown) => (typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 80) : "");

/** The devices on file, expired ones left out. */
export function readDevices(main: string, now = Date.now()): Device[] {
	const kept = readJson<{ devices?: unknown }>(devicesFile(main));
	const list = Array.isArray(kept?.devices) ? (kept.devices as Partial<Device>[]) : [];
	return list.filter((d): d is Device => typeof d.fp === "string" && FP.test(d.fp) && typeof d.expires === "string" && Date.parse(d.expires) > now).map((d) => ({ fp: d.fp, label: cleanLabel(d.label) || "Unnamed device", pairedAt: String(d.pairedAt ?? ""), lastSeen: String(d.lastSeen ?? ""), expires: d.expires }));
}

const save = (main: string, devices: Device[]) => writePrivate(devicesFile(main), { devices });

/** The live session for a device's public key, or null; touches `lastSeen` now and then. */
export function sessionFor(main: string, devicePublicKey: string, now = Date.now()): Device | null {
	const fp = fingerprint(devicePublicKey);
	const devices = readDevices(main, now);
	const found = devices.find((d) => d.fp === fp);
	if (!found) return null;
	if (!(now - Date.parse(found.lastSeen) < SEEN_EVERY_MS)) {
		found.lastSeen = new Date(now).toISOString();
		save(main, devices);
	}
	return found;
}

/** Opens a device for SESSION_MS from now (a correct TOTP), replacing any session it had; the oldest go past MAX_DEVICES. */
export function addSession(main: string, devicePublicKey: string, label: string, now = Date.now()): Device {
	const fp = fingerprint(devicePublicKey);
	const at = new Date(now).toISOString();
	const device: Device = { fp, label: cleanLabel(label) || "Unnamed device", pairedAt: at, lastSeen: at, expires: new Date(now + SESSION_MS).toISOString() };
	const devices = [...readDevices(main, now).filter((d) => d.fp !== fp), device].slice(-MAX_DEVICES);
	save(main, devices);
	return device;
}

/** Ends one device's session (by its fingerprint, colons optional) or every one (`all`); answers the fingerprints it ended. */
export function revokeDevices(main: string, which: string, now = Date.now()): string[] {
	const devices = readDevices(main, now);
	const want = which.trim().toLowerCase().replace(/:/g, "");
	const gone = which === "all" ? devices : devices.filter((d) => d.fp.replace(/:/g, "") === want);
	if (gone.length) save(main, devices.filter((d) => !gone.includes(d)));
	return gone.map((d) => d.fp);
}
