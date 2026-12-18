import type { Args, Ctx } from "nosedive-core";
import { restartAction } from "../lib/brij/cli.ts";

/**
 * Restarts the hero's brij and its katy:rpc together, on the same or another checkout, and checks it reconnects
 *
 * Stops the brij in `serve.json` (never one found by name) and the katy:rpc it started, then starts brij again on the same port and token, and waits until its rpc serves. Prints `{"ok":true,"url","port","pid","previous","stopped","checkout","branch","sha","connected":true}`. In Rest it starts a brij that is down, and restarts a running one only for `--pilot`, the pilot's own ask.
 *
 * @param args What `restart` matched: --checkout, --port, --timeout, --dry-run, --pilot.
 * @param ctx Where it runs, and how it prints.
 * @returns Nothing; it throws to fail.
 */
export async function ifa4a98b0498e56908b6db2168a85ae3e(args: Args, ctx: Ctx): Promise<void> {
	return restartAction(args, ctx);
}
