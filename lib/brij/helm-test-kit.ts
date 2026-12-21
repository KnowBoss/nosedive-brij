import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo, Socket } from "node:net";

/**
 * Tests' stand-ins for helm's two other ends: a fake relay (a local WebSocket server that speaks the relay's envelope to
 * brij) and the page's secure client, a faithful copy of helm-ui's `lib/helm-ui/secure-client.ts` handshake and frame layer
 * on WebCrypto. Nothing here talks to the real relay.
 * @see kb/01a29a09-c024-7290-962b-cfa1b6a2a3ed.md
 */
const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

export type RelayConn = { path: string; auth: string | undefined; sent: string[]; send(text: string): void; drop(): void; closeWith(code: number): void; closed: boolean };

/** A fake relay: accepts brij's socket when its bearer is `credential`, says welcome, and lets a test open channels and talk on them. */
export async function fakeRelay(credential: string) {
	const conns: RelayConn[] = [];
	const channels = new Map<string, string[]>();
	const waiters: (() => void)[] = [];
	const poke = () => waiters.splice(0).forEach((w) => w());
	const server: Server = createServer((req, res) => {
		// The GET a refused upgrade is probed with.
		res.writeHead(req.headers.authorization === `Bearer ${credential}` ? 426 : 401).end();
	});
	server.on("upgrade", (req: IncomingMessage, socket: Socket) => {
		if (req.headers.authorization !== `Bearer ${credential}`) {
			socket.end("HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\n\r\n");
			return;
		}
		const accept = createHash("sha1").update(String(req.headers["sec-websocket-key"]) + GUID).digest("base64");
		socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
		const frame = (opcode: number, payload: Buffer) => {
			const len = payload.length;
			const head = len < 126 ? Buffer.from([0x80 | opcode, len]) : len < 65536 ? Buffer.from([0x80 | opcode, 126, len >> 8, len & 255]) : Buffer.concat([Buffer.from([0x80 | opcode, 127]), (() => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(len)); return b; })()]);
			if (!socket.destroyed) socket.write(Buffer.concat([head, payload]));
		};
		const conn: RelayConn = {
			path: req.url ?? "",
			auth: req.headers.authorization,
			sent: [],
			closed: false,
			send: (text) => frame(1, Buffer.from(text)),
			drop: () => socket.destroy(),
			closeWith: (code) => {
				const p = Buffer.alloc(2);
				p.writeUInt16BE(code);
				frame(8, p);
				setTimeout(() => socket.destroy(), 50);
			},
		};
		conns.push(conn);
		let buffered = Buffer.alloc(0);
		socket.on("data", (chunk: Buffer) => {
			buffered = Buffer.concat([buffered, chunk]);
			for (;;) {
				if (buffered.length < 2) return;
				const opcode = buffered[0]! & 15;
				let len = buffered[1]! & 127;
				let at = 2;
				if (len === 126) {
					if (buffered.length < 4) return;
					len = buffered.readUInt16BE(2);
					at = 4;
				} else if (len === 127) {
					if (buffered.length < 10) return;
					len = Number(buffered.readBigUInt64BE(2));
					at = 10;
				}
				const masked = (buffered[1]! & 128) !== 0;
				const need = at + (masked ? 4 : 0) + len;
				if (buffered.length < need) return;
				const mask = masked ? buffered.subarray(at, at + 4) : null;
				const payload = Buffer.from(buffered.subarray(at + (masked ? 4 : 0), need));
				if (mask) for (let i = 0; i < payload.length; i++) payload[i]! ^= mask[i % 4]!;
				buffered = buffered.subarray(need);
				if (opcode === 8) {
					frame(8, payload.subarray(0, 2));
					socket.end();
					return;
				}
				if (opcode === 9) frame(10, payload);
				if (opcode !== 1) continue;
				const text = payload.toString("utf8");
				conn.sent.push(text);
				if (text === "ping") {
					conn.send("pong");
					continue;
				}
				const env = JSON.parse(text) as { channel?: string; data?: string; event?: string };
				if (env.channel && typeof env.data === "string") channels.get(env.channel)?.push(env.data);
				if (env.channel && env.event === "close") channels.get(env.channel)?.push("\u0000closed");
				poke();
			}
		});
		socket.on("close", () => {
			conn.closed = true;
			poke();
		});
		socket.on("error", () => socket.destroy());
		conn.send(JSON.stringify({ event: "welcome" }));
		poke();
	});
	await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
	const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	const live = () => [...conns].reverse().find((c) => !c.closed);
	/** Waits until `ok` holds, re-checking whenever the relay hears something (default 5 s). */
	const until = async (ok: () => boolean, ms = 5000, what = "the relay") => {
		const end = Date.now() + ms;
		while (!ok()) {
			if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
			await new Promise<void>((r) => {
				waiters.push(r);
				setTimeout(r, 50);
			});
		}
	};
	return {
		url,
		conns,
		live,
		until,
		/** Opens a channel as a page would, and answers its inbox: what brij sends on it, in order. */
		open(id: string): string[] {
			const inbox: string[] = [];
			channels.set(id, inbox);
			live()!.send(JSON.stringify({ channel: id, event: "open" }));
			return inbox;
		},
		send: (id: string, data: string) => live()!.send(JSON.stringify({ channel: id, data })),
		closeChannel: (id: string) => live()!.send(JSON.stringify({ channel: id, event: "close" })),
		close: () =>
			new Promise<void>((ok) => {
				for (const c of conns) c.drop();
				server.close(() => ok());
				server.closeAllConnections();
			}),
	};
}

// The page's side: helm-ui's secure-client, its handshake and frames as written there, on WebCrypto.
const PROTOCOL = "helm-pairing-v1";
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

function encode(bytes: ArrayBuffer | Uint8Array) {
	const source = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
	let binary = "";
	for (const byte of source) binary += String.fromCharCode(byte);
	return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}
function decode(value: string): Uint8Array<ArrayBuffer> {
	const binary = atob(value.replaceAll("-", "+").replaceAll("_", "/"));
	const output = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) output[i] = binary.charCodeAt(i);
	return output;
}
function concat(...values: (ArrayBuffer | Uint8Array)[]): Uint8Array<ArrayBuffer> {
	const arrays = values.map((v) => (v instanceof Uint8Array ? v : new Uint8Array(v)));
	const output = new Uint8Array(arrays.reduce((s, v) => s + v.length, 0));
	let offset = 0;
	for (const v of arrays) {
		output.set(v, offset);
		offset += v.length;
	}
	return output;
}
function nonce(counter: bigint) {
	const value = new Uint8Array(12);
	new DataView(value.buffer).setBigUint64(4, counter);
	return value;
}
const additionalData = (transcript: Uint8Array, side: number, counter: bigint) => concat(transcript, Uint8Array.of(side), nonce(counter));
const publicKey = (value: string) => crypto.subtle.importKey("raw", decode(value), { name: "ECDH", namedCurve: "P-256" }, false, []);
const secret = async (privateKey: CryptoKey, other: string) => crypto.subtle.deriveBits({ name: "ECDH", public: await publicKey(other) }, privateKey, 256);

export type PageDevice = { privateKey: CryptoKey; publicKey: string };
export async function makeDevice(): Promise<PageDevice> {
	const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
	return { privateKey: pair.privateKey, publicKey: encode(await crypto.subtle.exportKey("raw", pair.publicKey)) };
}

/**
 * A page on one channel: sends its hello, takes brij's, derives the keys exactly as secure-client.ts does, then seals
 * what it sends and opens what brij sends. `next()` answers brij's next plaintext frame, parsed.
 */
export async function pageChannel(send: (text: string) => void, inbox: string[], device: PageDevice, until: (ok: () => boolean, ms?: number, what?: string) => Promise<void>) {
	const ephemeral = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
	const clientHello = { type: "hello", version: 1, devicePublic: device.publicKey, ephemeralPublic: encode(await crypto.subtle.exportKey("raw", ephemeral.publicKey)), nonce: encode(crypto.getRandomValues(new Uint8Array(32))) };
	send(JSON.stringify(clientHello));
	await until(() => inbox.length > 0, 5000, "brij's hello");
	const server = JSON.parse(inbox.shift()!) as { type: string; version: number; helmPublic: string; ephemeralPublic: string; nonce: string };
	if (server.type !== "hello" || server.version !== 1) throw new Error("brij sent an invalid server hello");
	const transcript = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(JSON.stringify({ protocol: PROTOCOL, client: clientHello, server }))));
	const ikm = concat(await secret(device.privateKey, server.helmPublic), await secret(ephemeral.privateKey, server.helmPublic), await secret(device.privateKey, server.ephemeralPublic), await secret(ephemeral.privateKey, server.ephemeralPublic));
	const keyMaterial = await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: transcript, info: encoder.encode("helm-frame-keys-v1") }, await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]), 512);
	const bytes = new Uint8Array(keyMaterial);
	const sendKey = await crypto.subtle.importKey("raw", bytes.slice(0, 32), "AES-GCM", false, ["encrypt"]);
	const receiveKey = await crypto.subtle.importKey("raw", bytes.slice(32), "AES-GCM", false, ["decrypt"]);
	let sendCounter = 0n;
	let receiveCounter = 0n;
	const seal = async (plaintext: string) => {
		const counter = sendCounter++;
		const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce(counter), additionalData: additionalData(transcript, 0, counter), tagLength: 128 }, sendKey, encoder.encode(plaintext));
		return { type: "encrypted", counter: String(counter), ciphertext: encode(ciphertext) };
	};
	const open = async (frame: { type: string; counter: string; ciphertext: string }) => {
		const counter = BigInt(frame.counter);
		if (frame.type !== "encrypted" || counter !== receiveCounter) throw new Error("brij sent an out-of-order frame");
		const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce(counter), additionalData: additionalData(transcript, 1, counter), tagLength: 128 }, receiveKey, decode(frame.ciphertext));
		receiveCounter++;
		return decoder.decode(plaintext);
	};
	let sending = Promise.resolve();
	return {
		helmPublic: server.helmPublic,
		/** Sends a plaintext frame, sealed; frames leave in order. */
		send(value: unknown) {
			sending = sending.then(async () => send(JSON.stringify(await seal(JSON.stringify(value)))));
			return sending;
		},
		/** Brij's next frame, opened and parsed; "closed" when the channel closed first. */
		async next(ms = 5000): Promise<Record<string, any>> {
			await until(() => inbox.length > 0, ms, "brij's next frame");
			const raw = inbox.shift()!;
			if (raw === "\u0000closed") return { type: "closed" };
			return JSON.parse(await open(JSON.parse(raw))) as Record<string, any>;
		},
		/** Frames brij sent that have not been read. */
		pending: () => inbox.length,
	};
}
