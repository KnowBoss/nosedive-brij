import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** A JSON file brij keeps for helm, or null when it is missing or unreadable. */
export function readJson<T>(file: string): T | null {
	try {
		return JSON.parse(readFileSync(file, "utf8").replace(/^﻿/, "")) as T;
	} catch {
		return null;
	}
}

/** Writes a JSON file whole (a temp file renamed over it), mode 0600: helm's secrets and sessions never sit readable by others. */
export function writePrivate(file: string, value: unknown): void {
	mkdirSync(dirname(file), { recursive: true });
	const temporary = `${file}.${randomBytes(6).toString("hex")}.tmp`;
	writeFileSync(temporary, `${JSON.stringify(value, null, "\t")}\n`, { mode: 0o600 });
	try {
		chmodSync(temporary, 0o600);
	} catch {}
	renameSync(temporary, file);
}
