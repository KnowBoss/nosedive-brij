import type { Args, Ctx } from "nosedive-core";
import { statusAction } from "../lib/brij/cli.ts";

/**
 * Whether brij runs for the hero: its pid, port, link and since, as one line of JSON
 *
 * `{"ok":true,"running":true,"url","port","pid","since","version"}`, or `{"ok":true,"running":false}` (with `stale` naming a dead holder's pid).
 *
 * @param args What `status` matched.
 * @param ctx Where it runs, and how it prints.
 * @returns Nothing; it throws to fail.
 */
export async function ib18aa3df4d7451ffa90353e6f4190b06(args: Args, ctx: Ctx): Promise<void> {
	return statusAction(args, ctx);
}
