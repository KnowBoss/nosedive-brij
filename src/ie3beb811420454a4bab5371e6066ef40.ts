import type { Args, Ctx } from "nosedive-core";
import { helmStatusAction } from "../lib/brij/helm.ts";

/**
 * Opens this brij from anywhere through helm: signs it in to the relay, says how its link stands, and revokes devices
 *
 * Whether helm is on (`brij.helm`), signed in, and connected as the running brij last said, with brij's key fingerprint and the paired devices: `{"ok":true,"enabled","relay","signedIn","handle","link","fingerprint","devices"}`. Read-only.
 *
 * @param args What `helm --status` matched: nothing to bind.
 * @param ctx Where it runs, and how it prints.
 * @returns Nothing; it throws to fail.
 */
export async function ie3beb811420454a4bab5371e6066ef40(args: Args, ctx: Ctx): Promise<void> {
	return helmStatusAction(args, ctx);
}
