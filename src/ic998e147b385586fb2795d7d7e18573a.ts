import type { Args, Ctx } from "nosedive-core";
import { foregroundAction } from "../lib/brij/cli.ts";

/**
 * Runs brij in this process until it is stopped, printing its link as one line of JSON once it listens
 *
 * What a detached `brij:serve` runs. Refuses (code `taken`) while another live brij holds the hero, and a taken port (`port-taken`).
 *
 * @param args What `serve --foreground [--port <n>]` matched.
 * @param ctx Where it runs, and how it prints.
 * @returns Nothing; it throws to fail.
 */
export async function ic998e147b385586fb2795d7d7e18573a(args: Args, ctx: Ctx): Promise<void> {
	return foregroundAction(args, ctx);
}
