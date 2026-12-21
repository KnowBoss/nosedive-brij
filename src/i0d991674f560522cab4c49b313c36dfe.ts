import type { Args, Ctx } from "nosedive-core";
import { helmLoginAction } from "../lib/brij/helm.ts";

/**
 * Opens this brij from anywhere through helm: signs it in to the relay, says how its link stands, and revokes devices
 *
 * Signs this brij in to the relay (BRIJ_HELM_RELAY, default https://helm.nosedive.dev) through GitHub's device flow, with no scopes, and keeps its credential in `.nosedive/local/brij/helm.json` (0600). Prints `{"ok":true,"relay","handle","origin","hero","enabled"}`; restart brij to connect.
 *
 * @param args What `helm --login` matched: nothing to bind.
 * @param ctx Where it runs, and how it prints (the code to enter goes to stderr).
 * @returns Nothing; it throws to fail.
 */
export async function i0d991674f560522cab4c49b313c36dfe(args: Args, ctx: Ctx): Promise<void> {
	return helmLoginAction(args, ctx);
}
