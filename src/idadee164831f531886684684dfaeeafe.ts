import type { Args, Ctx } from "nosedive-core";
import { serveAction } from "../lib/brij/cli.ts";

/**
 * Starts brij for the hero, detached until brij:stop, and prints its link as one line of JSON
 *
 * Spawns `brij:serve --foreground` in its own session and waits for its link (`{"ok":true,"running":true,"started":true,"url","port","pid","since","version"}`); when one already runs for the hero it starts none and says so (`"started":false`). The port is `--port`, else `brij.port` in `.nosedive/local/config.yaml` or `.nosedive/config.yaml`, else one derived from the hero's id. A failure prints `{"ok":false,"error","code","status"}` and exits 1.
 *
 * @param args What `serve [--port <n>]` matched.
 * @param ctx Where it runs, and how it prints.
 * @returns Nothing; it throws to fail.
 */
export async function idadee164831f531886684684dfaeeafe(args: Args, ctx: Ctx): Promise<void> {
	return serveAction(args, ctx);
}
