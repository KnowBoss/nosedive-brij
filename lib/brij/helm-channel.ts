import { createCipheriv, createDecipheriv, createECDH, createHash, hkdfSync, randomBytes } from "node:crypto";
import { join } from "node:path";
import { brijDir } from "./hero.ts";
import { readJson, writePrivate } from "./helm-files.ts";

/**
 * Brij's end of helm's end-to-end channel: the handshake old helm's `pairing.ts` `createChannel` does, unchanged, so a page
 * running helm-ui's `secure-client.ts` talks to brij as it talked to helm. The relay carries only these frames.
 * @see kb/01a29a09-c024-7290-962b-cfa1b6a2a3ed.md
 */
export const IDENTITY_FILE = "helm-identity.json";
const PROTOCOL = "helm-pairing-v1";
const KEY = /^[A-Za-z0-9_-]{87}$/;
const NONCE = /^[A-Za-z0-9_-]{43}$/;

export type ClientHello = { type: "hello"; version: 1; devicePublic: string; ephemeralPublic: string; nonce: string };
export type ServerHello = { type: "hello"; version: 1; helmPublic: string; ephemeralPublic: string; nonce: string };
export type EncryptedFrame = { type: "encrypted"; counter: string; ciphertext: string };
export type Identity = { privateKey: string; publicKey: string };
export type SecureChannel = {
	hello: ServerHello;
	devicePublicKey: string;
	seal(plaintext: string): EncryptedFrame;
	open(frame: EncryptedFrame): string;
};

const encode = (bytes: Buffer | Uint8Array) => Buffer.from(bytes).toString("base64url");
const decode = (text: string) => Buffer.from(text, "base64url");
const digest = (value: string | Buffer) => createHash("sha256").update(value).digest();

/** A raw P-256 public key's fingerprint: the first 16 bytes of its SHA-256, colon-separated hex (old helm's, helm-ui's). */
export function fingerprint(publicKey: string): string {
	return [...digest(decode(publicKey)).subarray(0, 16)].map((b) => b.toString(16).padStart(2, "0")).join(":");
}

export const identityFile = (main: string) => join(brijDir(main), IDENTITY_FILE);

/** Brij's static P-256 identity for helm, made once in `.nosedive/local/brij/helm-identity.json` (mode 0600). */
export function ensureIdentity(main: string): Identity {
	const kept = readJson<Partial<Identity>>(identityFile(main));
	if (kept && typeof kept.publicKey === "string" && KEY.test(kept.publicKey) && typeof kept.privateKey === "string" && /^[A-Za-z0-9_-]{43}$/.test(kept.privateKey)) return kept as Identity;
	const key = createECDH("prime256v1");
	key.generateKeys();
	const made = { privateKey: encode(key.getPrivateKey()), publicKey: encode(key.getPublicKey()) };
	writePrivate(identityFile(main), made);
	return made;
}

function counterNonce(counter: bigint): Buffer {
	const nonce = Buffer.alloc(12);
	nonce.writeBigUInt64BE(counter, 4);
	return nonce;
}

const aad = (transcript: Buffer, side: number, counter: bigint) => Buffer.concat([transcript, Buffer.from([side]), counterNonce(counter)]);

function parseCounter(value: unknown): bigint {
	if (typeof value !== "string" || !/^(0|[1-9][0-9]{0,19})$/.test(value)) throw new Error("Invalid encrypted frame counter.");
	return BigInt(value);
}

export function validHello(value: unknown): value is ClientHello {
	if (!value || typeof value !== "object") return false;
	const h = value as Partial<ClientHello>;
	return h.type === "hello" && h.version === 1 && typeof h.devicePublic === "string" && KEY.test(h.devicePublic) && typeof h.ephemeralPublic === "string" && KEY.test(h.ephemeralPublic) && typeof h.nonce === "string" && NONCE.test(h.nonce);
}

/*
 * As old helm: HKDF-SHA-256 over four P-256 ECDH results (static/static, static/ephemeral, ephemeral/static,
 * ephemeral/ephemeral), salt = SHA-256 of both hellos, info "helm-frame-keys-v1", 64 bytes split into a receive and a send
 * AES-256-GCM key. The GCM nonce is the frame counter; the AAD is the transcript, the direction byte and the counter.
 */
export function createChannel(identity: Identity, input: unknown): SecureChannel {
	if (!validHello(input)) throw new Error("Invalid helm client hello.");
	const ephemeral = createECDH("prime256v1");
	ephemeral.generateKeys();
	const hello: ServerHello = { type: "hello", version: 1, helmPublic: identity.publicKey, ephemeralPublic: encode(ephemeral.getPublicKey()), nonce: encode(randomBytes(32)) };
	const transcript = digest(Buffer.from(JSON.stringify({ protocol: PROTOCOL, client: input, server: hello }), "utf8"));
	const permanent = createECDH("prime256v1");
	permanent.setPrivateKey(decode(identity.privateKey));
	const ikm = Buffer.concat([
		permanent.computeSecret(decode(input.devicePublic)),
		permanent.computeSecret(decode(input.ephemeralPublic)),
		ephemeral.computeSecret(decode(input.devicePublic)),
		ephemeral.computeSecret(decode(input.ephemeralPublic)),
	]);
	const material = Buffer.from(hkdfSync("sha256", ikm, transcript, Buffer.from("helm-frame-keys-v1"), 64));
	const receiveKey = material.subarray(0, 32);
	const sendKey = material.subarray(32, 64);
	let receiveCounter = 0n;
	let sendCounter = 0n;
	return {
		hello,
		devicePublicKey: input.devicePublic,
		seal(plaintext) {
			const counter = sendCounter++;
			const cipher = createCipheriv("aes-256-gcm", sendKey, counterNonce(counter));
			cipher.setAAD(aad(transcript, 1, counter));
			const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final(), cipher.getAuthTag()]);
			return { type: "encrypted", counter: String(counter), ciphertext: encode(ciphertext) };
		},
		open(frame) {
			if (!frame || frame.type !== "encrypted" || typeof frame.ciphertext !== "string") throw new Error("Brij takes encrypted frames.");
			const counter = parseCounter(frame.counter);
			if (counter !== receiveCounter) throw new Error("Encrypted frame counter is not next.");
			const bytes = decode(frame.ciphertext);
			if (bytes.length < 16) throw new Error("Invalid encrypted frame.");
			const decipher = createDecipheriv("aes-256-gcm", receiveKey, counterNonce(counter));
			decipher.setAAD(aad(transcript, 0, counter));
			decipher.setAuthTag(bytes.subarray(-16));
			const plaintext = Buffer.concat([decipher.update(bytes.subarray(0, -16)), decipher.final()]).toString("utf8");
			receiveCounter++;
			return plaintext;
		},
	};
}
