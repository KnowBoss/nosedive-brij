import type { Args, Ctx } from "nosedive-core";
import { stopAction } from "../lib/brij/cli.ts";

/**
 * Stops the hero's running brij, if any, and prints what it stopped as one line of JSON
 *
 * SIGTERM to the pid in `.nosedive/local/brij/serve.json`, then waits for it (10 s): `{"ok":true,"stopped":true,"pid","port","since"}`, or `"stopped":false` with why when none runs (a stale record is removed).
 *
 * @param args What `stop` matched.
 * @param ctx Where it runs, and how it prints.
 * @returns Nothing; it throws to fail.
 */
export async function ie7fce899137558dcbcc27fdb884b83f1(args: Args, ctx: Ctx): Promise<void> {
	return stopAction(args, ctx);
}
