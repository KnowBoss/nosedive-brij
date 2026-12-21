import { type ClientRequest, request } from "node:http";
import { createChannel, fingerprint, type EncryptedFrame, type Identity, type SecureChannel } from "./helm-channel.ts";
import { addSession, sessionFor } from "./helm-devices.ts";
import type { ChannelHandlers, ChannelPeer } from "./helm-relay.ts";
import type { totpGuard } from "./helm-totp.ts";

/**
 * One channel a page opened through the relay: the handshake, then the TOTP (or a live device session), then HTTP over
 * frames, each request replayed against brij's own 127.0.0.1 port with its token. Nothing reaches loopback before
 * `auth-ok`. The wire is PROTOCOL.md v1 (helm ⇄ brij), the same in helm-ui.
 * @see kb/01a29a09-c024-7290-962b-cfa1b6a2a3ed.md
 */
export const MAX_IN_FLIGHT = 16;
/** Raw bytes per chunk frame: their base64 stays under 512 KiB. */
export const CHUNK_BYTES = 384 * 1024 - 3;
/**
 * How long a response's bytes wait to be sent together: a socket read is 16-64 KiB, and the relay counts frames
 * (900 a minute per channel, 300 at once), so a large body goes in full CHUNK_BYTES frames, not one per read. A body
 * that pauses (SSE) still goes out within this.
 */
export const COALESCE_MS = 20;
/** The largest request body a page may send, as base64 (slice 1: one `req` frame; chunked uploads come later). */
export const MAX_BODY_BASE64 = 512 * 1024;
/** The headers a page's request may carry to brij: these, and any `x-brij-*` (but the ones brij sets itself). */
const ALLOWED = new Set(["accept", "content-type", "last-event-id", "cache-control"]);
/** Brij sets these itself on every replay: a page never chooses them. */
const OWN = new Set(["x-brij-token", "x-brij-helm"]);
const HOP = new Set(["connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "proxy-connection", "te", "trailer", "trailers", "transfer-encoding", "upgrade", "set-cookie", "set-cookie2"]);
const METHOD = /^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)$/;
const ID = /^[A-Za-z0-9_.:-]{1,128}$/;

export type ConnOptions = {
	main: string;
	/** Brij's own port and token: where and how requests are replayed. */
	port: number;
	token: string;
	/** A per-start secret brij sends with every replay (`x-brij-helm`), so brij's server knows a request came through helm. */
	via: string;
	identity: Identity;
	guard: ReturnType<typeof totpGuard>;
	hero: string;
	name: string;
	peer: ChannelPeer;
	now?: () => number;
	err?: (line: string) => void;
	/** Where requests go (tests): default 127.0.0.1. */
	host?: string;
};

type Frame = Record<string, unknown>;

export function serveChannel(o: ConnOptions): ChannelHandlers & { authed(): boolean; inFlight(): number } {
	const now = o.now ?? Date.now;
	let channel: SecureChannel | undefined;
	let authed = false;
	let closed = false;
	let work = Promise.resolve();
	const inFlight = new Map<string, ClientRequest>();

	const sendPlain = (value: Frame) => {
		if (!closed && channel) o.peer.send(JSON.stringify(channel.seal(JSON.stringify(value))));
	};
	const close = () => {
		if (closed) return;
		closed = true;
		for (const r of inFlight.values()) r.destroy();
		inFlight.clear();
		o.peer.close();
	};
	const authRequired = () => sendPlain({ type: "auth-required", hero: o.hero, name: o.name, totp: true });
	const session = () => (channel ? sessionFor(o.main, channel.devicePublicKey, now()) : null);

	function receive(text: string) {
		if (closed) return;
		if (!channel) {
			channel = createChannel(o.identity, JSON.parse(text) as unknown);
			o.peer.send(JSON.stringify(channel.hello));
			const live = session();
			if (live) {
				authed = true;
				sendPlain({ type: "auth-ok", expires: live.expires });
			} else authRequired();
			return;
		}
		const frame = JSON.parse(channel.open(JSON.parse(text) as EncryptedFrame)) as Frame;
		if (!frame || typeof frame !== "object") throw new Error("not a frame");
		if (frame.type === "bye") return close();
		// A revoked or expired device loses the channel's access at its next frame, not at its next connection.
		if (authed && !session()) {
			authed = false;
			for (const r of inFlight.values()) r.destroy();
			inFlight.clear();
			authRequired();
		}
		if (!authed) {
			if (frame.type !== "totp") return sendPlain({ type: "error", code: "unauthenticated" });
			const verdict = o.guard.check(frame.code);
			if (verdict.ok) {
				const device = addSession(o.main, channel.devicePublicKey, `Device ${fingerprint(channel.devicePublicKey).slice(0, 11)}`, now());
				authed = true;
				o.err?.(`brij: helm opened for device ${device.fp} until ${device.expires}`);
				return sendPlain({ type: "auth-ok", expires: device.expires });
			}
			if (verdict.locked) return sendPlain({ type: "auth-locked", until: new Date(verdict.until).toISOString() });
			return sendPlain({ type: "auth-failed", remaining: verdict.remaining });
		}
		if (frame.type === "totp") return sendPlain({ type: "auth-ok", expires: session()?.expires });
		if (frame.type === "cancel") {
			const id = typeof frame.id === "string" ? frame.id : "";
			inFlight.get(id)?.destroy();
			inFlight.delete(id);
			return;
		}
		if (frame.type === "req") return replay(frame);
		sendPlain({ type: "error", code: "unknown-frame" });
	}

	function replay(frame: Frame) {
		const id = typeof frame.id === "string" && ID.test(frame.id) ? frame.id : null;
		if (!id) return sendPlain({ type: "error", code: "bad-request" });
		const fail = (message: string) => sendPlain({ type: "res-error", id, message });
		const method = typeof frame.method === "string" ? frame.method.toUpperCase() : "";
		const path = typeof frame.path === "string" ? frame.path : "";
		if (!METHOD.test(method) || !path.startsWith("/") || path.startsWith("//") || /[\s\u0000-\u001f\u007f]/.test(path)) return fail("bad request");
		if (inFlight.has(id)) return fail("a request with this id is in flight");
		if (inFlight.size >= MAX_IN_FLIGHT) return fail(`too many requests in flight (${MAX_IN_FLIGHT})`);
		let body: Buffer | undefined;
		if (frame.body !== undefined) {
			if (typeof frame.body === "string" && frame.body.length > MAX_BODY_BASE64) return fail(`request body too large: at most ${MAX_BODY_BASE64 / 1024} KiB of base64 through helm`);
			if (typeof frame.body !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(frame.body)) return fail("body is not base64");
			body = Buffer.from(frame.body, "base64");
		}
		const given = frame.headers && typeof frame.headers === "object" ? (frame.headers as Record<string, unknown>) : {};
		const headers: Record<string, string> = {};
		let navigate = false;
		for (const [k, v] of Object.entries(given)) {
			const name = k.toLowerCase();
			if (typeof v !== "string" || /[\r\n\u0000]/.test(v)) continue;
			if (name === "x-helm-navigate") navigate = v === "1";
			else if (!OWN.has(name) && (ALLOWED.has(name) || /^x-brij-[a-z0-9-]+$/.test(name))) headers[name] = v;
		}
		const host = `127.0.0.1:${o.port}`;
		Object.assign(headers, {
			host,
			origin: `http://${host}`,
			"sec-fetch-site": "same-origin",
			"sec-fetch-mode": navigate ? "navigate" : "cors",
			"x-brij-token": o.token,
			"x-brij-helm": o.via,
			...(body ? { "content-length": String(body.length) } : {}),
		});
		const req = request({ host: o.host ?? "127.0.0.1", port: o.port, method, path, headers });
		inFlight.set(id, req);
		const done = () => inFlight.get(id) === req && inFlight.delete(id);
		req.on("response", (res) => {
			if (inFlight.get(id) !== req) return res.destroy();
			const out: Record<string, string> = {};
			for (const [k, v] of Object.entries(res.headers)) {
				if (v === undefined || HOP.has(k)) continue;
				out[k] = Array.isArray(v) ? v.join(", ") : v;
			}
			sendPlain({ type: "res", id, status: res.statusCode ?? 502, headers: out });
			// Bytes wait up to COALESCE_MS, or until a full chunk, so a large body costs few relay frames.
			let held: Buffer[] = [];
			let heldBytes = 0;
			let timer: ReturnType<typeof setTimeout> | undefined;
			const send = (all: boolean) => {
				clearTimeout(timer);
				timer = undefined;
				if (!heldBytes) return;
				let data = held.length === 1 ? held[0]! : Buffer.concat(held, heldBytes);
				let at = 0;
				for (; data.length - at >= CHUNK_BYTES || (all && at < data.length); at += CHUNK_BYTES) sendPlain({ type: "chunk", id, data: data.subarray(at, at + CHUNK_BYTES).toString("base64") });
				data = data.subarray(at);
				held = data.length ? [data] : [];
				heldBytes = data.length;
			};
			res.on("data", (data: Buffer) => {
				if (inFlight.get(id) !== req) return;
				held.push(data);
				heldBytes += data.length;
				if (heldBytes >= CHUNK_BYTES) send(false);
				if (heldBytes && !timer) timer = setTimeout(() => (inFlight.get(id) === req ? send(true) : clearTimeout(timer)), COALESCE_MS);
			});
			res.on("close", () => clearTimeout(timer));
			res.on("end", () => {
				if (!done()) return clearTimeout(timer);
				send(true);
				sendPlain({ type: "end", id });
			});
			res.on("error", () => {
				clearTimeout(timer);
				if (done()) fail("brij's response broke off");
			});
		});
		req.on("error", (e) => {
			if (done()) fail(`brij did not answer: ${e.message}`);
		});
		req.end(body);
	}

	return {
		onText(text) {
			// Frames are taken in order, one at a time: the channel's counters require it.
			work = work.then(() => receive(text)).catch((e) => {
				o.err?.(`brij: helm channel refused: ${(e as Error).message}`);
				close();
			});
		},
		onClose() {
			closed = true;
			for (const r of inFlight.values()) r.destroy();
			inFlight.clear();
		},
		authed: () => authed,
		inFlight: () => inFlight.size,
	};
}
