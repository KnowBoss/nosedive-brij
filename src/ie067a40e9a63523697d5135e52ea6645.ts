import type { Args, Ctx } from "nosedive-core";
import { helmRevokeAction } from "../lib/brij/helm.ts";

/**
 * Opens this brij from anywhere through helm: signs it in to the relay, says how its link stands, and revokes devices
 *
 * Ends a paired device's 30-day session, by its fingerprint (colons optional), or every one with `all`: `{"ok":true,"revoked":[<fp>...]}`. The device needs the TOTP again; a channel it has open loses access at its next frame.
 *
 * @param args What `helm --revoke <device>` matched: --revoke, the device's fingerprint or all.
 * @param ctx Where it runs, and how it prints.
 * @returns Nothing; it throws to fail.
 */
export async function ie067a40e9a63523697d5135e52ea6645(args: Args, ctx: Ctx): Promise<void> {
	return helmRevokeAction(args, ctx);
}
