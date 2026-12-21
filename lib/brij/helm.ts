import { randomBytes } from "node:crypto";
import { join } from "node:path";
import type { Args, Ctx } from "nosedive-core";
import { cli } from "./cli.ts";
import { BrijError, brijDir, heroDir, readText } from "./hero.ts";
import { ensureIdentity, fingerprint } from "./helm-channel.ts";
import { serveChannel } from "./helm-conn.ts";
import { readDevices, revokeDevices } from "./helm-devices.ts";
import { readJson, writePrivate } from "./helm-files.ts";
import { connectRelay, type LinkState, newInstallId, readSignIn, relayBase, type RelayLinkOptions, saveSignIn, signInToRelay } from "./helm-relay.ts";
import { ensureTotp, otpauthUri, totpGuard } from "./helm-totp.ts";
import { heroName } from "./home.ts";
import { qrSvg } from "./qr.ts";

/**
 * Helm for brij: with `brij.helm` on, brij:serve dials the relay at helm.nosedive.dev (BRIJ_HELM_RELAY) so the pilot can
 * open this brij from https://<handle>-helm.nosedive.dev, end to end encrypted, behind a TOTP and a 30-day device session.
 * @see kb/01a29a09-c024-7290-962b-cfa1b6a2a3ed.md
 */
export const LINK_FILE = "helm-link.json";

/** Whether the hero turned helm on: `brij.helm: true` in `.nosedive/local/config.yaml`, else `.nosedive/config.yaml` (off by default). */
export function helmEnabled(main: string): boolean {
	for (const file of [join(main, ".nosedive", "local", "config.yaml"), join(main, ".nosedive", "config.yaml")]) {
		const m = readText(file)?.match(/^brij:[ \t]*\r?\n(?:[ \t]+.*\r?\n)*?[ \t]+helm:[ \t]*([A-Za-z]+)/m);
		if (m) return /^(true|yes|on)$/i.test(m[1]!);
	}
	return false;
}

/** The hero's id, which the relay keys this brij by. */
export function heroId(main: string): string {
	const id = readText(join(main, ".nosedive", "config.yaml"))?.match(/^id:\s*([0-9a-f-]{36})\s*$/m)?.[1];
	if (!id) throw new BrijError(`brij: ${main} has no hero id in .nosedive/config.yaml`, "no-hero");
	return id;
}

/** The authenticator's account for this brij: "<handle>/<hero name>" (the hero's name alone before a sign-in). */
export function helmAccount(main: string): string {
	const handle = readSignIn(main)?.handle;
	return handle ? `${handle}/${heroName(main)}` : heroName(main);
}

export type HelmView = { enabled: false } | { enabled: true; state: LinkState | "signed-out" | "error"; text: string; handle: string | null; relay: string | null; channels: number };

type LinkRecord = { state: string; text: string; at: string; pid: number };
export const linkFile = (main: string) => join(brijDir(main), LINK_FILE);

export type HelmOpts = {
	main: string;
	port: number;
	token: string;
	err: (line: string) => void;
	onChange?: () => void;
	/** The relay's origin (default from BRIJ_HELM_RELAY), and how its socket opens (tests). */
	relay?: string;
	open?: RelayLinkOptions["open"];
	backoff?: RelayLinkOptions["backoff"];
	keepaliveMs?: number;
	now?: () => number;
};

/** Starts helm for a serving brij, when the hero turned it on; null when it is off. */
export function startHelm(o: HelmOpts): { view(): HelmView; via: string; stop(): void } | null {
	if (!helmEnabled(o.main)) return null;
	// The secret every replayed request carries (`x-brij-helm`), new on each start: brij's server tells helm's requests by it.
	const via = randomBytes(18).toString("base64url");
	let view: HelmView;
	const record = (state: string, text: string) => {
		try {
			writePrivate(linkFile(o.main), { state, text, at: new Date().toISOString(), pid: process.pid } satisfies LinkRecord);
		} catch {}
	};
	let relay: string;
	try {
		relay = o.relay ?? relayBase();
	} catch (e) {
		view = { enabled: true, state: "error", text: (e as Error).message, handle: null, relay: null, channels: 0 };
		o.err(`brij: helm is on but ${(e as Error).message}`);
		record("error", (e as Error).message);
		return { view: () => view, via, stop: () => {} };
	}
	const signIn = readSignIn(o.main, relay);
	if (!signIn) {
		const text = `Helm is on but this brij is not signed in to ${relay}: run nosedive brij:helm --login, then restart brij.`;
		o.err(`brij: ${text}`);
		record("signed-out", text);
		view = { enabled: true, state: "signed-out", text, handle: null, relay, channels: 0 };
		return { view: () => view, via, stop: () => {} };
	}
	const identity = ensureIdentity(o.main);
	ensureTotp(o.main);
	const guard = totpGuard(o.main, o.now);
	const hero = heroId(o.main);
	let text = "Connecting to the relay.";
	const link = connectRelay({
		relay,
		credential: signIn.credential,
		hero,
		backoff: o.backoff,
		keepaliveMs: o.keepaliveMs,
		open: o.open,
		onStatus(state, said) {
			text = said;
			record(state, said);
			if (state !== "connecting") o.err(`brij: helm: ${said}`);
			o.onChange?.();
		},
		accept: (peer) => serveChannel({ main: o.main, port: o.port, token: o.token, via, identity, guard, hero, name: heroName(o.main), peer, now: o.now, err: o.err }),
	});
	return {
		view: () => ({ enabled: true, state: link.state(), text, handle: signIn.handle, relay, channels: link.channels() }),
		via,
		stop() {
			link.close();
			record("stopped", "Brij stopped.");
		},
	};
}

/** What the local Helm dialog shows behind the token: the link's state and the paired devices; never the secret. */
export function helmInfo(main: string, view: HelmView) {
	return { ...view, account: helmAccount(main), devices: readDevices(main) };
}

/** The TOTP secret, its otpauth:// URI and QR code: brij's page asks for it (page-only, never through helm). */
export function helmSecret(main: string) {
	const { secret, createdAt } = ensureTotp(main);
	const account = helmAccount(main);
	const uri = otpauthUri(secret, account);
	return { secret, createdAt, account, issuer: "brij", uri, qr: qrSvg(uri) };
}

// brij:helm's three usages: --login, --status, --revoke <device>.

/** `brij:helm --login`: signs this brij in to the relay through GitHub's device flow, kept in `.nosedive/local/brij/helm.json`. */
export async function helmLoginAction(args: Args, ctx: Ctx, deps: { fetch?: typeof fetch; sleep?: (ms: number) => Promise<void> } = {}): Promise<void> {
	return cli(async () => {
		const main = heroDir(ctx.cwd);
		const relay = relayBase();
		const kept = readSignIn(main);
		const signIn = await signInToRelay({ relay, installId: kept?.installId ?? newInstallId(), say: (line) => ctx.err(line), ...deps });
		saveSignIn(main, signIn);
		ensureIdentity(main);
		ensureTotp(main);
		return { relay, handle: signIn.handle, origin: signIn.origin, hero: heroId(main), enabled: helmEnabled(main), ...(helmEnabled(main) ? {} : { hint: "Turn it on with brij.helm: true in .nosedive/local/config.yaml, then restart brij." }) };
	}, ctx);
}

/** `brij:helm --status`: whether helm is on, signed in and connected (as the running brij last said), and the paired devices. */
export async function helmStatusAction(_args: Args, ctx: Ctx): Promise<void> {
	return cli(async () => {
		const main = heroDir(ctx.cwd);
		let relay: string | null = null;
		let relayError: string | undefined;
		try {
			relay = relayBase();
		} catch (e) {
			relayError = (e as Error).message;
		}
		const signIn = relay ? readSignIn(main, relay) : null;
		const link = readJson<LinkRecord>(linkFile(main));
		const identity = readJson<{ publicKey?: string }>(join(brijDir(main), "helm-identity.json"));
		return {
			enabled: helmEnabled(main),
			relay,
			...(relayError ? { relayError } : {}),
			signedIn: Boolean(signIn),
			handle: signIn?.handle ?? null,
			link: link ? { state: link.state, text: link.text, at: link.at, pid: link.pid } : null,
			fingerprint: typeof identity?.publicKey === "string" ? fingerprint(identity.publicKey) : null,
			devices: readDevices(main),
		};
	}, ctx);
}

/** `brij:helm --revoke <device>`: ends one device's session (its fingerprint) or every one (`all`). */
export async function helmRevokeAction(args: Args, ctx: Ctx): Promise<void> {
	return cli(async () => {
		const main = heroDir(ctx.cwd);
		const which = typeof args.revoke === "string" ? args.revoke : "";
		if (!which) throw new BrijError("brij: --revoke takes a device's fingerprint (brij:helm --status lists them) or all", "invalid");
		const revoked = revokeDevices(main, which);
		if (!revoked.length && which !== "all") throw new BrijError(`brij: no paired device ${which}: brij:helm --status lists them`, "missing", 404);
		return { revoked };
	}, ctx);
}
