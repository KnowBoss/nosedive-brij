import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { join } from "node:path";
import { brijDir } from "./hero.ts";
import { readJson, writePrivate } from "./helm-files.ts";

/**
 * The TOTP a page types to open this brij through helm: RFC 6238 (SHA-1, 6 digits, 30 s steps), checked by brij inside
 * the encrypted channel, ±1 step, never the same step twice, and 5 wrong codes in 5 minutes lock it for 5 minutes.
 * @see kb/01a29a09-c024-7290-962b-cfa1b6a2a3ed.md
 */
export const TOTP_FILE = "totp.json";
export const STEP_S = 30;
export const DIGITS = 6;
export const WINDOW = 1;
export const LOCK_TRIES = 5;
export const LOCK_MS = 5 * 60_000;

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** RFC 4648 base32, no padding: how authenticators take a secret. */
export function base32(bytes: Uint8Array): string {
	let out = "";
	let bits = 0;
	let value = 0;
	for (const byte of bytes) {
		value = (value << 8) | byte;
		bits += 8;
		while (bits >= 5) {
			out += ALPHABET[(value >>> (bits - 5)) & 31];
			bits -= 5;
		}
	}
	if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
	return out;
}

export function fromBase32(text: string): Buffer {
	const clean = text.replace(/[\s=]/g, "").toUpperCase();
	const out: number[] = [];
	let bits = 0;
	let value = 0;
	for (const ch of clean) {
		const v = ALPHABET.indexOf(ch);
		if (v < 0) throw new Error("not base32");
		value = (value << 5) | v;
		bits += 5;
		if (bits >= 8) {
			out.push((value >>> (bits - 8)) & 255);
			bits -= 8;
		}
	}
	return Buffer.from(out);
}

/** RFC 4226 HOTP over a counter, as `digits` decimal digits. */
export function hotp(secret: Uint8Array, counter: number, digits = DIGITS): string {
	const msg = Buffer.alloc(8);
	msg.writeBigUInt64BE(BigInt(counter));
	const mac = createHmac("sha1", secret).update(msg).digest();
	const offset = mac[mac.length - 1]! & 0x0f;
	const code = ((mac[offset]! & 0x7f) << 24) | (mac[offset + 1]! << 16) | (mac[offset + 2]! << 8) | mac[offset + 3]!;
	return String(code % 10 ** digits).padStart(digits, "0");
}

export const stepAt = (ms: number) => Math.floor(ms / 1000 / STEP_S);

/** The TOTP at a time (ms), RFC 6238 with SHA-1. */
export const totp = (secret: Uint8Array, ms: number, digits = DIGITS) => hotp(secret, stepAt(ms), digits);

/** The step a code matches within ±WINDOW of `ms`, or null. Compared in constant time. */
export function matchStep(secret: Uint8Array, code: string, ms: number): number | null {
	if (!/^\d{6}$/.test(code)) return null;
	const now = stepAt(ms);
	let found: number | null = null;
	for (let s = now - WINDOW; s <= now + WINDOW; s++) {
		if (timingSafeEqual(Buffer.from(hotp(secret, s)), Buffer.from(code)) && found === null) found = s;
	}
	return found;
}

/** What `totp.json` keeps: the secret (base32), when it was made, and the last step a code was taken at (the replay guard). */
export type TotpRecord = { secret: string; createdAt: string; lastStep?: number };

export const totpFile = (main: string) => join(brijDir(main), TOTP_FILE);

export function readTotp(main: string): TotpRecord | null {
	const r = readJson<Partial<TotpRecord>>(totpFile(main));
	return r && typeof r.secret === "string" && /^[A-Z2-7]{32,}$/.test(r.secret) ? (r as TotpRecord) : null;
}

/** The brij's TOTP secret, made once (20 random bytes) and kept in `.nosedive/local/brij/totp.json`, mode 0600. */
export function ensureTotp(main: string, now = Date.now()): TotpRecord {
	const kept = readTotp(main);
	if (kept) return kept;
	const made: TotpRecord = { secret: base32(randomBytes(20)), createdAt: new Date(now).toISOString() };
	writePrivate(totpFile(main), made);
	return made;
}

/** The otpauth:// URI an authenticator scans: issuer "brij", account "<handle>/<hero name>". */
export function otpauthUri(secret: string, account: string): string {
	const label = encodeURIComponent(`brij:${account}`);
	return `otpauth://totp/${label}?secret=${secret}&issuer=brij&algorithm=SHA1&digits=${DIGITS}&period=${STEP_S}`;
}

export type TotpVerdict = { ok: true } | { ok: false; locked: false; remaining: number } | { ok: false; locked: true; until: number };

/**
 * Checks typed codes for one brij: the failures of the last LOCK_MS (any channel, any device) lock it once there are
 * LOCK_TRIES; a step already taken is refused as a wrong code. The lock is held in memory (a restart clears it); the
 * replay guard is on disk.
 */
export function totpGuard(main: string, clock: () => number = Date.now) {
	let failures: number[] = [];
	let lockedUntil = 0;
	const fail = (now: number): TotpVerdict => {
		failures = failures.filter((t) => now - t < LOCK_MS);
		failures.push(now);
		if (failures.length >= LOCK_TRIES) {
			lockedUntil = now + LOCK_MS;
			failures = [];
			return { ok: false, locked: true, until: lockedUntil };
		}
		return { ok: false, locked: false, remaining: LOCK_TRIES - failures.length };
	};
	return {
		lockedUntil: () => (lockedUntil > clock() ? lockedUntil : null),
		check(code: unknown): TotpVerdict {
			const now = clock();
			if (lockedUntil > now) return { ok: false, locked: true, until: lockedUntil };
			const record = readTotp(main);
			if (!record || typeof code !== "string") return fail(now);
			const step = matchStep(fromBase32(record.secret), code, now);
			if (step === null || (record.lastStep !== undefined && step <= record.lastStep)) return fail(now);
			writePrivate(totpFile(main), { ...record, lastStep: step });
			failures = [];
			return { ok: true };
		},
	};
}
