import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { test } from "node:test";
import { base32, ensureTotp, fromBase32, hotp, LOCK_MS, matchStep, otpauthUri, readTotp, totp, totpFile, totpGuard } from "./helm-totp.ts";
import { makeHero } from "./test-hero.ts";

const RFC_SECRET = Buffer.from("12345678901234567890");

test("TOTP: RFC 6238's SHA-1 test vectors, as 8 digits and as the 6 brij uses", () => {
	// RFC 6238 Appendix B, SHA-1, T0 = 0, X = 30.
	const vectors: [number, string][] = [
		[59, "94287082"],
		[1111111109, "07081804"],
		[1111111111, "14050471"],
		[1234567890, "89005924"],
		[2000000000, "69279037"],
		[20000000000, "65353130"],
	];
	for (const [seconds, code] of vectors) {
		assert.equal(totp(RFC_SECRET, seconds * 1000, 8), code, `T=${seconds}`);
		assert.equal(totp(RFC_SECRET, seconds * 1000), code.slice(-6), `T=${seconds}, 6 digits`);
	}
	// RFC 4226 Appendix D: HOTP counters 0 and 9.
	assert.equal(hotp(RFC_SECRET, 0), "755224");
	assert.equal(hotp(RFC_SECRET, 9), "520489");
});

test("base32 is RFC 4648's, unpadded, and reads back", () => {
	for (const [text, b32] of [["f", "MY"], ["fo", "MZXQ"], ["foo", "MZXW6"], ["foob", "MZXW6YQ"], ["fooba", "MZXW6YTB"], ["foobar", "MZXW6YTBOI"]] as const) {
		assert.equal(base32(Buffer.from(text)), b32);
		assert.equal(fromBase32(b32).toString(), text);
	}
	assert.equal(fromBase32("mzxw 6ytb oi==").toString(), "foobar", "spaces, padding and lower case are read");
});

test("a code matches within one step either side, and only six digits", () => {
	const t = 1_700_000_000_000;
	const step = Math.floor(t / 30_000);
	assert.equal(matchStep(RFC_SECRET, totp(RFC_SECRET, t), t), step);
	assert.equal(matchStep(RFC_SECRET, totp(RFC_SECRET, t - 30_000), t), step - 1);
	assert.equal(matchStep(RFC_SECRET, totp(RFC_SECRET, t + 30_000), t), step + 1);
	assert.equal(matchStep(RFC_SECRET, totp(RFC_SECRET, t - 60_000), t), null, "two steps back");
	assert.equal(matchStep(RFC_SECRET, totp(RFC_SECRET, t + 60_000), t), null, "two steps ahead");
	assert.equal(matchStep(RFC_SECRET, "12345", t), null);
	assert.equal(matchStep(RFC_SECRET, "abcdef", t), null);
});

test("the secret is made once, 0600, in .nosedive/local/brij/totp.json, and its otpauth URI names brij and the account", () => {
	const hero = makeHero();
	assert.equal(readTotp(hero), null);
	const made = ensureTotp(hero);
	assert.match(made.secret, /^[A-Z2-7]{32}$/, "20 random bytes");
	assert.deepEqual(ensureTotp(hero), made, "made once");
	assert.equal(JSON.parse(readFileSync(totpFile(hero), "utf8")).secret, made.secret);
	if (process.platform !== "win32") assert.equal(statSync(totpFile(hero)).mode & 0o777, 0o600);
	assert.equal(otpauthUri("ABCD", "sycdan/mi"), "otpauth://totp/brij%3Asycdan%2Fmi?secret=ABCD&issuer=brij&algorithm=SHA1&digits=6&period=30");
});

test("the guard: a right code passes once; a reused step, a wrong code and a stale one fail with what's left; five lock for five minutes", () => {
	const hero = makeHero();
	let now = 1_700_000_000_000;
	const guard = totpGuard(hero, () => now);
	const secret = fromBase32(ensureTotp(hero).secret);
	assert.deepEqual(guard.check(totp(secret, now)), { ok: true });
	assert.deepEqual(guard.check(totp(secret, now)), { ok: false, locked: false, remaining: 4 }, "the same step again is a replay");
	assert.deepEqual(guard.check(totp(secret, now - 30_000)), { ok: false, locked: false, remaining: 3 }, "an earlier step than one taken");
	assert.equal(readTotp(hero)?.lastStep, Math.floor(now / 30_000), "the replay guard is on disk");
	assert.deepEqual(guard.check("000000" === totp(secret, now) ? "111111" : "000000"), { ok: false, locked: false, remaining: 2 });
	assert.deepEqual(guard.check(42), { ok: false, locked: false, remaining: 1 }, "not a string");
	const locked = guard.check("not a code");
	assert.deepEqual(locked, { ok: false, locked: true, until: now + LOCK_MS });
	now += 30_000;
	assert.deepEqual(guard.check(totp(secret, now)), { ok: false, locked: true, until: now - 30_000 + LOCK_MS }, "a right code while locked");
	now += LOCK_MS;
	assert.equal(guard.lockedUntil(), null);
	assert.deepEqual(guard.check(totp(secret, now)), { ok: true }, "after the lock, a right code passes");
});

test("failures older than five minutes don't count toward the lock", () => {
	const hero = makeHero();
	let now = 1_700_000_000_000;
	const guard = totpGuard(hero, () => now);
	ensureTotp(hero);
	for (let i = 0; i < 4; i++) assert.equal(guard.check("nope").ok, false);
	now += LOCK_MS;
	assert.deepEqual(guard.check("nope"), { ok: false, locked: false, remaining: 4 });
});
