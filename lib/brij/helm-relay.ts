import { randomBytes } from "node:crypto";
import { unlinkSync } from "node:fs";
import { join } from "node:path";
import { brijDir } from "./hero.ts";
import { readJson, writePrivate } from "./helm-files.ts";

/**
 * Brij's side of the relay at helm.nosedive.dev, lifted from old helm's `lib/helm/relay.ts`: signing in once through
 * GitHub's device flow, and one outbound WebSocket that carries the channels pages open through the relay, reconnecting
 * with backoff and kept alive with "ping". The relay sees ciphertext only (helm-channel.ts).
 * @see kb/01a29a09-c024-7290-962b-cfa1b6a2a3ed.md
 */
export const SIGN_IN_FILE = "helm.json";
export const DEFAULT_RELAY = "https://helm.nosedive.dev";
/** The relay's frame cap: a channel's frame, plus its envelope. */
export const MAX_FRAME_BYTES = 1024 * 1024;
const ENVELOPE_BYTES = 512;
const CHANNEL = /^[A-Za-z0-9_-]{1,64}$/;
const KEEPALIVE_MS = 20_000;
const STABLE_MS = 30_000;
const LIMIT_WAIT_MS = 60_000;
/** What the relay closes brij's socket with (relay/hub.ts in nosedive-helm-ui). */
export const CLOSE_REJECTED = 4401;
export const CLOSE_REPLACED = 4409;
export const CLOSE_LIMIT = 4429;
/** Not the relay's: what brij makes of an HTTP 403 `hero-not-approved` on the upgrade, which carries no close code. */
export const CLOSE_NOT_APPROVED = 4403;

export type SignIn = { relay: string; handle: string; credential: string; origin: string; installId: string };
type Fetch = typeof fetch;

const LOOPBACK = ["localhost", "127.0.0.1", "[::1]"];

/**
 * The relay's origin, from `BRIJ_HELM_RELAY` (default https://helm.nosedive.dev): https (or wss) anywhere, plain http (or
 * ws) only on localhost, for a local proof. Answers the http(s) origin; the socket's scheme follows from it.
 */
export function relayBase(value: string | undefined = process.env.BRIJ_HELM_RELAY): string {
	const raw = value?.trim() || DEFAULT_RELAY;
	let url: URL;
	try {
		url = new URL(raw);
	} catch {
		throw new Error(`BRIJ_HELM_RELAY is not a URL: ${raw}`);
	}
	const secure = url.protocol === "https:" || url.protocol === "wss:";
	const plain = url.protocol === "http:" || url.protocol === "ws:";
	if (!secure && !plain) throw new Error(`BRIJ_HELM_RELAY takes https:// (or ws:// on localhost), not ${url.protocol}`);
	if (plain && !LOOPBACK.includes(url.hostname)) throw new Error("BRIJ_HELM_RELAY may be plain http or ws only on localhost");
	if (url.pathname !== "/" || url.search || url.hash || url.username || url.password) throw new Error("BRIJ_HELM_RELAY takes the relay's origin, such as https://helm.nosedive.dev");
	return `${secure ? "https" : "http"}://${url.host}`;
}

export const signInFile = (main: string) => join(brijDir(main), SIGN_IN_FILE);
export const newInstallId = () => randomBytes(32).toString("base64url");

/** The relay sign-in on file, for this relay (any, when not named). */
export function readSignIn(main: string, relay?: string): SignIn | null {
	const s = readJson<Partial<SignIn>>(signInFile(main));
	if (!s || typeof s.handle !== "string" || typeof s.credential !== "string" || typeof s.origin !== "string" || typeof s.installId !== "string" || typeof s.relay !== "string") return null;
	return relay === undefined || s.relay === relay ? (s as SignIn) : null;
}

export const saveSignIn = (main: string, signIn: SignIn) => writePrivate(signInFile(main), signIn);

export function forgetSignIn(main: string): void {
	try {
		unlinkSync(signInFile(main));
	} catch {}
}

async function json(response: Response, what: string): Promise<Record<string, unknown>> {
	let body: unknown;
	try {
		body = await response.json();
	} catch {}
	if (!body || typeof body !== "object") throw new Error(`${what} answered with something that is not JSON (HTTP ${response.status}).`);
	return body as Record<string, unknown>;
}

type SignInOptions = { relay: string; installId: string; say(text: string): void; fetch?: Fetch; sleep?(ms: number): Promise<void> };

/**
 * Signs brij in to the relay once: GitHub's device flow gives a token for the relay's OAuth app (no scopes), which the
 * relay trades for a credential of its own (`POST /api/credential {token, installId}`) and forgets. `gh`'s token is never used.
 */
export async function signInToRelay({ relay, installId, say, fetch: request = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }: SignInOptions): Promise<SignIn> {
	const config = await json(await request(new URL("/api/config", relay)), "The relay");
	const github = config.github as { clientId?: unknown; url?: unknown } | undefined;
	if (typeof github?.clientId !== "string" || typeof github.url !== "string") throw new Error("The relay has no GitHub sign-in set up.");
	const form = { method: "POST", headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" } };
	const code = await json(await request(new URL("/login/device/code", github.url), { ...form, body: new URLSearchParams({ client_id: github.clientId, scope: "" }) }), "GitHub");
	if (typeof code.device_code !== "string" || typeof code.user_code !== "string" || typeof code.verification_uri !== "string") throw new Error("GitHub did not start a device sign-in. Enable the device flow in the relay's OAuth app.");
	say(`Sign this brij in to helm: open ${code.verification_uri} and enter ${code.user_code}.`);
	let interval = (typeof code.interval === "number" ? code.interval : 5) * 1000;
	const deadline = Date.now() + (typeof code.expires_in === "number" ? code.expires_in : 900) * 1000;
	for (;;) {
		await sleep(interval);
		if (Date.now() > deadline) throw new Error("The GitHub sign-in code expired. Run brij:helm --login again.");
		const answer = await json(
			await request(new URL("/login/oauth/access_token", github.url), { ...form, body: new URLSearchParams({ client_id: github.clientId, device_code: code.device_code, grant_type: "urn:ietf:params:oauth:grant-type:device_code" }) }),
			"GitHub",
		);
		if (typeof answer.access_token === "string") {
			const issued = await request(new URL("/api/credential", relay), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: answer.access_token, installId }) });
			const credential = await json(issued, "The relay");
			if (!issued.ok || typeof credential.handle !== "string" || typeof credential.credential !== "string" || typeof credential.origin !== "string") throw new Error(typeof credential.error === "string" ? credential.error : "The relay did not issue a credential.");
			return { relay, handle: credential.handle, credential: credential.credential, origin: credential.origin, installId };
		}
		if (answer.error === "slow_down") interval += 5_000;
		else if (answer.error !== "authorization_pending") throw new Error(`GitHub ended the sign-in: ${String(answer.error)}.`);
	}
}

/** A WebSocket as the link uses it: Node's own client, or a test's. */
export type RelaySocket = {
	readyState: number;
	bufferedAmount: number;
	send(data: string): void;
	close(code?: number): void;
	onopen: (() => void) | null;
	onmessage: ((event: { data: unknown }) => void) | null;
	onclose: ((event: { code?: number; refusal?: string }) => void) | null;
	onerror: ((event?: unknown) => void) | null;
};

/** One channel the relay opened, as brij's protocol sees it: text in, text out, and its end. */
export type ChannelPeer = { send(text: string): void; close(): void; readonly open: boolean };
export type ChannelHandlers = { onText(text: string): void; onClose(): void };
export type LinkState = "connecting" | "connected" | "offline" | "stopped";

export type RelayLinkOptions = {
	relay: string;
	credential: string;
	hero: string;
	/** Serves a channel the relay opened; brij's handlers for it. */
	accept(peer: ChannelPeer): ChannelHandlers;
	onStatus?(state: LinkState, text: string): void;
	open?(url: string, headers: Record<string, string>): RelaySocket;
	backoff?(attempt: number): number;
	keepaliveMs?: number;
	stableMs?: number;
	limitWaitMs?: number;
};

const backoff = (attempt: number) => Math.min(30_000, 500 * 2 ** attempt) * (0.5 + Math.random() / 2);

function openNodeSocket(url: string, headers: Record<string, string>): RelaySocket {
	// Node's WebSocket (undici) takes headers as an extra to the standard constructor.
	const raw = new (WebSocket as unknown as new (url: string, init: { headers: Record<string, string> }) => WebSocket)(url, { headers });
	let opened = false;
	type Probe = { status?: number; refusal?: string };
	let check: Promise<Probe> | undefined;
	// A refused upgrade says nothing about why to a WebSocket: the same request over http does.
	const probe = () =>
		(check ??= fetch(url.replace(/^ws/, "http"), { headers, redirect: "manual" }).then(
			async (response): Promise<Probe> => {
				if (response.status !== 403) return { status: response.status };
				const body = (await response.json().catch(() => undefined)) as { code?: unknown; error?: unknown } | undefined;
				return { status: 403, refusal: body?.code === "hero-not-approved" && typeof body.error === "string" ? body.error : undefined };
			},
			(): Probe => ({}),
		));
	const socket: RelaySocket = {
		get readyState() {
			return raw.readyState;
		},
		get bufferedAmount() {
			return raw.bufferedAmount;
		},
		send: (data) => raw.send(data),
		close: (code) => raw.close(code),
		onopen: null,
		onmessage: null,
		onclose: null,
		onerror: null,
	};
	raw.onopen = () => {
		opened = true;
		socket.onopen?.();
	};
	raw.onmessage = (event) => socket.onmessage?.({ data: event.data });
	raw.onerror = () => socket.onerror?.();
	raw.onclose = (event) =>
		void (opened ? Promise.resolve<Probe>({}) : probe()).then(({ status, refusal }) => socket.onclose?.({ code: status === 401 ? CLOSE_REJECTED : refusal ? CLOSE_NOT_APPROVED : event.code, refusal }));
	return socket;
}

/** Keeps one WebSocket to the relay for this hero, reconnecting with backoff, and serves each channel the relay opens on it. */
export function connectRelay(options: RelayLinkOptions) {
	const url = new URL(`/helm/${options.hero}`, options.relay);
	url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
	const channels = new Map<string, { text(data: string): void; gone(): void }>();
	let socket: RelaySocket | undefined;
	let stopped = false;
	let attempt = 0;
	let retry: ReturnType<typeof setTimeout> | undefined;
	let state: LinkState = "connecting";
	const status = (next: LinkState, text: string) => {
		state = next;
		options.onStatus?.(next, text);
	};

	function connect() {
		status("connecting", "Connecting to the relay.");
		const ws = (options.open ?? openNodeSocket)(url.href, { Authorization: `Bearer ${options.credential}` });
		socket = ws;
		let heard = Date.now();
		let welcomed: number | undefined;
		let beat: ReturnType<typeof setInterval> | undefined;
		const keepaliveMs = options.keepaliveMs ?? KEEPALIVE_MS;

		/** The connection is over, whichever side said so: its channels end, and a retry follows unless brij stopped it. */
		function drop(code?: number, refusal?: string) {
			if (socket !== ws) return;
			socket = undefined;
			clearInterval(beat);
			ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
			try {
				ws.close();
			} catch {}
			for (const channel of [...channels.values()]) channel.gone();
			channels.clear();
			if (code === CLOSE_REJECTED) {
				stopped = true;
				return status("stopped", "This brij's helm sign-in expired, was replaced, or was revoked: run brij:helm --login again.");
			}
			if (code === CLOSE_NOT_APPROVED) {
				stopped = true;
				return status("stopped", `${refusal ?? "The relay does not serve this hero for this account."} Brij keeps serving locally; the relay is not reconnected.`);
			}
			if (code === CLOSE_REPLACED) {
				stopped = true;
				return status("stopped", "Another brij took this hero over on the relay, so this one stops relaying: restart brij here to take it back.");
			}
			// A connection that came up and went straight down is not a recovery: the wait keeps growing until one holds.
			if (welcomed !== undefined && Date.now() - welcomed >= (options.stableMs ?? STABLE_MS)) attempt = 0;
			const wait = (options.backoff ?? backoff)(attempt++);
			status("offline", code === CLOSE_LIMIT ? "The relay is limiting this account: waiting before reconnecting." : "The relay connection dropped: reconnecting.");
			if (!stopped) retry = setTimeout(connect, code === CLOSE_LIMIT ? Math.max(wait, options.limitWaitMs ?? LIMIT_WAIT_MS) : wait);
		}

		function open(id: string) {
			let closed = false;
			let handlers: ChannelHandlers | undefined;
			const finish = (tell: boolean) => {
				if (closed) return;
				closed = true;
				channels.delete(id);
				if (tell && ws.readyState === 1) ws.send(JSON.stringify({ channel: id, event: "close" }));
				handlers?.onClose();
			};
			const peer: ChannelPeer = {
				get open() {
					return !closed && ws.readyState === 1;
				},
				// A frame the relay would refuse ends the channel here, plainly, rather than leave the page waiting on a counter that skipped.
				send: (text) => {
					if (!peer.open) return;
					if (Buffer.byteLength(text) > MAX_FRAME_BYTES) return finish(true);
					ws.send(JSON.stringify({ channel: id, data: text }));
				},
				close: () => finish(true),
			};
			channels.set(id, { text: (data) => (Buffer.byteLength(data) > MAX_FRAME_BYTES ? finish(true) : handlers?.onText(data)), gone: () => finish(false) });
			handlers = options.accept(peer);
		}

		ws.onopen = () => {
			heard = Date.now();
			status("connected", "Connected to the relay.");
			beat = setInterval(() => {
				if (Date.now() - heard > keepaliveMs * 3) return drop();
				if (ws.readyState === 1) ws.send("ping");
			}, keepaliveMs);
			beat.unref?.();
		};
		ws.onmessage = ({ data }) => {
			heard = Date.now();
			if (typeof data !== "string" || data === "pong") return;
			// Measured before it is parsed: a relay that sends more than a frame and its envelope is not one to keep.
			if (Buffer.byteLength(data) > MAX_FRAME_BYTES + ENVELOPE_BYTES) return drop();
			let frame: { channel?: unknown; event?: unknown; data?: unknown };
			try {
				frame = JSON.parse(data) as typeof frame;
			} catch {
				return;
			}
			if (frame.event === "welcome" && frame.channel === undefined) {
				welcomed = Date.now();
				return;
			}
			if (typeof frame.channel !== "string" || !CHANNEL.test(frame.channel)) return;
			const id = frame.channel;
			if (frame.event === "open") return channels.has(id) ? undefined : open(id);
			if (frame.event === "close") return channels.get(id)?.gone();
			if (typeof frame.data === "string") channels.get(id)?.text(frame.data);
		};
		ws.onclose = (event) => drop(event.code, event.refusal);
		ws.onerror = () => {};
	}

	connect();
	return {
		state: () => state,
		channels: () => channels.size,
		close() {
			stopped = true;
			clearTimeout(retry);
			const current = socket;
			socket = undefined;
			for (const channel of [...channels.values()]) channel.gone();
			channels.clear();
			if (current) {
				current.onopen = current.onmessage = current.onclose = current.onerror = null;
				try {
					current.close(1000);
				} catch {}
			}
			state = "stopped";
		},
	};
}
