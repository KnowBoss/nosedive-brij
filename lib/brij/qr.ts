/**
 * A QR code for short text (an otpauth:// URI), dependency-free: byte mode, error correction level M, versions 1 to 10
 * (213 bytes at most), the mask with the lowest ISO 18004 penalty. It follows Project Nayuki's QR Code generator (MIT).
 * @see kb/01a29a09-c024-7290-962b-cfa1b6a2a3ed.md
 */
const ECC_PER_BLOCK = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
const BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
const MAX_VERSION = 10;
/** Level M's two format bits. */
const ECL_M = 0;

function rawModules(ver: number): number {
	let n = (16 * ver + 128) * ver + 64;
	if (ver >= 2) {
		const align = Math.floor(ver / 7) + 2;
		n -= (25 * align - 10) * align - 55;
		if (ver >= 7) n -= 36;
	}
	return n;
}

const dataCodewords = (ver: number) => Math.floor(rawModules(ver) / 8) - ECC_PER_BLOCK[ver]! * BLOCKS[ver]!;

function gfMul(x: number, y: number): number {
	let z = 0;
	for (let i = 7; i >= 0; i--) {
		z = (z << 1) ^ ((z >>> 7) * 0x11d);
		z ^= ((y >>> i) & 1) * x;
	}
	return z & 0xff;
}

function rsDivisor(degree: number): number[] {
	const result = new Array<number>(degree).fill(0);
	result[degree - 1] = 1;
	let root = 1;
	for (let i = 0; i < degree; i++) {
		for (let j = 0; j < degree; j++) {
			result[j] = gfMul(result[j]!, root);
			if (j + 1 < degree) result[j]! ^= result[j + 1]!;
		}
		root = gfMul(root, 0x02);
	}
	return result;
}

function rsRemainder(data: number[], divisor: number[]): number[] {
	const result = new Array<number>(divisor.length).fill(0);
	for (const b of data) {
		const factor = b ^ result.shift()!;
		result.push(0);
		divisor.forEach((coef, i) => (result[i]! ^= gfMul(coef, factor)));
	}
	return result;
}

function alignmentPositions(ver: number, size: number): number[] {
	if (ver === 1) return [];
	const count = Math.floor(ver / 7) + 2;
	const step = Math.ceil((ver * 4 + 4) / (count * 2 - 2)) * 2;
	const result = [6];
	for (let pos = size - 7; result.length < count; pos -= step) result.splice(1, 0, pos);
	return result;
}

/** The modules of the QR code for `text`, row by row (true is dark), with no quiet zone; `mask` forces one (tests). */
export function qrMatrix(text: string, mask?: number): boolean[][] {
	const bytes = [...new TextEncoder().encode(text)];
	let ver = 1;
	for (; ver <= MAX_VERSION; ver++) if (4 + (ver < 10 ? 8 : 16) + bytes.length * 8 <= dataCodewords(ver) * 8) break;
	if (ver > MAX_VERSION) throw new Error(`too long for a QR code here: ${bytes.length} bytes`);
	const size = ver * 4 + 17;
	const modules = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
	const isFunction = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
	const set = (x: number, y: number, dark: boolean) => {
		modules[y]![x] = dark;
		isFunction[y]![x] = true;
	};

	// Function patterns: timing, finders, alignment, then format (placeholder) and version.
	for (let i = 0; i < size; i++) {
		set(6, i, i % 2 === 0);
		set(i, 6, i % 2 === 0);
	}
	for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]] as const) {
		for (let dy = -4; dy <= 4; dy++)
			for (let dx = -4; dx <= 4; dx++) {
				const d = Math.max(Math.abs(dx), Math.abs(dy));
				const x = cx + dx;
				const y = cy + dy;
				if (x >= 0 && x < size && y >= 0 && y < size) set(x, y, d !== 2 && d !== 4);
			}
	}
	const align = alignmentPositions(ver, size);
	const last = align.length - 1;
	align.forEach((ax, i) =>
		align.forEach((ay, j) => {
			if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
			for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
		}),
	);
	const drawFormat = (m: number) => {
		const data = (ECL_M << 3) | m;
		let rem = data;
		for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
		const bits = ((data << 10) | rem) ^ 0x5412;
		const bit = (i: number) => ((bits >>> i) & 1) !== 0;
		for (let i = 0; i <= 5; i++) set(8, i, bit(i));
		set(8, 7, bit(6));
		set(8, 8, bit(7));
		set(7, 8, bit(8));
		for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
		for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
		for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
		set(8, size - 8, true);
	};
	drawFormat(0);
	if (ver >= 7) {
		let rem = ver;
		for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
		const bits = (ver << 12) | rem;
		for (let i = 0; i < 18; i++) {
			const dark = ((bits >>> i) & 1) !== 0;
			const a = size - 11 + (i % 3);
			const b = Math.floor(i / 3);
			set(a, b, dark);
			set(b, a, dark);
		}
	}

	// The data: byte mode, its count, the bytes, a terminator, padding to the version's capacity.
	const bits: number[] = [];
	const push = (value: number, len: number) => {
		for (let i = len - 1; i >= 0; i--) bits.push((value >>> i) & 1);
	};
	push(0b0100, 4);
	push(bytes.length, ver < 10 ? 8 : 16);
	for (const b of bytes) push(b, 8);
	const capacity = dataCodewords(ver) * 8;
	push(0, Math.min(4, capacity - bits.length));
	push(0, (8 - (bits.length % 8)) % 8);
	for (let pad = 0xec; bits.length < capacity; pad ^= 0xec ^ 0x11) push(pad, 8);
	const data: number[] = [];
	for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((v, b) => (v << 1) | b, 0));

	// Error correction, in blocks, interleaved.
	const blocks = BLOCKS[ver]!;
	const eccLen = ECC_PER_BLOCK[ver]!;
	const raw = Math.floor(rawModules(ver) / 8);
	const shortBlocks = blocks - (raw % blocks);
	const shortLen = Math.floor(raw / blocks);
	const divisor = rsDivisor(eccLen);
	const parts: number[][] = [];
	for (let i = 0, k = 0; i < blocks; i++) {
		const dat = data.slice(k, k + shortLen - eccLen + (i < shortBlocks ? 0 : 1));
		k += dat.length;
		const ecc = rsRemainder(dat, divisor);
		if (i < shortBlocks) dat.push(0);
		parts.push(dat.concat(ecc));
	}
	const codewords: number[] = [];
	for (let i = 0; i < parts[0]!.length; i++)
		parts.forEach((p, j) => {
			if (i !== shortLen - eccLen || j >= shortBlocks) codewords.push(p[i]!);
		});

	// Placed in the zigzag, two columns at a time, skipping the vertical timing column.
	let i = 0;
	for (let right = size - 1; right >= 1; right -= 2) {
		if (right === 6) right = 5;
		for (let vert = 0; vert < size; vert++)
			for (let j = 0; j < 2; j++) {
				const x = right - j;
				const upward = ((right + 1) & 2) === 0;
				const y = upward ? size - 1 - vert : vert;
				if (!isFunction[y]![x] && i < codewords.length * 8) {
					modules[y]![x] = ((codewords[i >>> 3]! >>> (7 - (i & 7))) & 1) !== 0;
					i++;
				}
			}
	}

	const masked = (m: number): boolean[][] => {
		const out = modules.map((row) => row.slice());
		for (let y = 0; y < size; y++)
			for (let x = 0; x < size; x++) {
				if (isFunction[y]![x]) continue;
				const flip = [(x + y) % 2 === 0, y % 2 === 0, x % 3 === 0, (x + y) % 3 === 0, (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, ((x * y) % 2) + ((x * y) % 3) === 0, (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (((x + y) % 2) + ((x * y) % 3)) % 2 === 0][m]!;
				if (flip) out[y]![x] = !out[y]![x];
			}
		return out;
	};
	const withFormat = (m: number) => {
		const keep = modules.map((row) => row.slice());
		drawFormat(m);
		const out = masked(m);
		for (let y = 0; y < size; y++) modules[y] = keep[y]!;
		return out;
	};
	if (mask !== undefined) return withFormat(mask);
	let best = 0;
	let bestScore = Infinity;
	for (let m = 0; m < 8; m++) {
		const score = penalty(withFormat(m));
		if (score < bestScore) {
			bestScore = score;
			best = m;
		}
	}
	return withFormat(best);
}

/** ISO 18004's mask penalty: runs, 2×2 blocks, finder-like patterns and the dark share. */
export function penalty(m: boolean[][]): number {
	const size = m.length;
	let score = 0;
	const lines: boolean[][] = [];
	for (let y = 0; y < size; y++) lines.push(m[y]!);
	for (let x = 0; x < size; x++) lines.push(m.map((row) => row[x]!));
	const finder = [true, false, true, true, true, false, true];
	for (const line of lines) {
		let run = 1;
		for (let i = 1; i <= size; i++) {
			if (i < size && line[i] === line[i - 1]) run++;
			else {
				if (run >= 5) score += 3 + (run - 5);
				run = 1;
			}
		}
		for (let i = 0; i + 7 <= size; i++) {
			if (!finder.every((v, k) => line[i + k] === v)) continue;
			const lightBefore = [1, 2, 3, 4].every((k) => i - k < 0 || !line[i - k]);
			const lightAfter = [0, 1, 2, 3].every((k) => i + 7 + k >= size || !line[i + 7 + k]);
			if (lightBefore || lightAfter) score += 40;
		}
	}
	let dark = 0;
	for (let y = 0; y < size; y++)
		for (let x = 0; x < size; x++) {
			if (m[y]![x]) dark++;
			if (x + 1 < size && y + 1 < size) {
				const c = m[y]![x];
				if (m[y]![x + 1] === c && m[y + 1]![x] === c && m[y + 1]![x + 1] === c) score += 3;
			}
		}
	const total = size * size;
	score += Math.floor(Math.abs(dark * 20 - total * 10) / total) * 10;
	return score;
}

/** The QR code as an SVG with a 4-module quiet zone, dark on white whatever the theme, so any camera reads it. */
export function qrSvg(text: string, px = 200): string {
	const m = qrMatrix(text);
	const n = m.length + 8;
	let d = "";
	m.forEach((row, y) => row.forEach((dark, x) => (d += dark ? `M${x + 4} ${y + 4}h1v1h-1z` : "")));
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" width="${px}" height="${px}" shape-rendering="crispEdges" role="img" aria-label="QR code"><rect width="${n}" height="${n}" fill="#fff"/><path fill="#000" d="${d}"/></svg>`;
}
