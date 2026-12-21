import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { qrMatrix, qrSvg } from "./qr.ts";

const URI = "otpauth://totp/brij%3Asycdan%2Fmi?secret=ABCDEFGHIJKLMNOPQRSTUVWXYZ234567&issuer=brij&algorithm=SHA1&digits=6&period=30";
const digest = (m: boolean[][]) => createHash("sha256").update(m.map((r) => r.map((c) => (c ? 1 : 0)).join("")).join("\n")).digest("hex").slice(0, 16);

test("QR: module for module what python-qrcode makes (level M, byte mode) for each of the eight masks", () => {
	// Checked once against python-qrcode 8 (`QRCode(error_correction=M, border=0, mask_pattern=m)`, byte mode) for these two
	// texts and for versions 1, 2, 4, 7, 8 and 10; these are digests of those matrices.
	assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7].map((m) => digest(qrMatrix(URI, m))), ["ad6e8fdd25881884", "d1f4ffcd7a534b25", "1ff37972ecd3f2c7", "3dab6469252bebae", "33bd5dbeb3d07cac", "0b5176d37b11978f", "7e1d8afd1e38a833", "77d3dd761a36f469"]);
	assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7].map((m) => digest(qrMatrix("hi", m))), ["043e4c6b95be7301", "275aae7bf9dbc910", "81240590f3a630b0", "38bf539942cd0442", "f63a5e37bcf26135", "add69b2b9199b2da", "4946133694c71c9e", "80a9f3b98d70bedc"]);
	assert.equal(qrMatrix(URI).length, 45, "an otpauth URI fits version 7");
	assert.equal(qrMatrix("hi").length, 21, "version 1");
});

test("QR: finder patterns in three corners, the dark module, and too long a text refused", () => {
	const m = qrMatrix(URI);
	const n = m.length;
	const finder = (x: number, y: number) => {
		for (let dy = 0; dy < 7; dy++) for (let dx = 0; dx < 7; dx++) {
			const d = Math.max(Math.abs(dx - 3), Math.abs(dy - 3));
			assert.equal(m[y + dy]![x + dx], d !== 2, `finder at ${x},${y}`);
		}
	};
	finder(0, 0);
	finder(n - 7, 0);
	finder(0, n - 7);
	assert.equal(m[n - 8]![8], true, "the dark module");
	assert.throws(() => qrMatrix("x".repeat(300)), /too long/);
});

test("QR's SVG: dark on white with a quiet zone, no script", () => {
	const svg = qrSvg(URI);
	assert.match(svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" viewBox="0 0 53 53"/);
	assert.ok(svg.includes('<rect width="53" height="53" fill="#fff"/>') && svg.includes('fill="#000"'));
	assert.ok(!/script|on\w+=/i.test(svg));
});
