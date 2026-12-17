import type { Args, Ctx } from "nosedive-core";
import { fixtureAction } from "../lib/brij/fixture.ts";

/**
 * Makes a scratch hero full of invented threads in a new temp dir, for testing brij by hand, and prints how to serve it
 *
 * Prints `{"ok":true,"root","hero","userDir","katy","seed","digest","threads","items","efforts","port","env","serve","clean"}`: `serve` is the shell command that runs this checkout's brij on the scratch hero on a free port, with its own NOSEDIVE_USER_DIR and katy. It writes only into a new temp dir, or `--into` a missing or empty dir outside any git checkout. A failure prints `{"ok":false,"error","code","status"}` and exits 1.
 *
 * @param args What `fixture [...]` matched.
 * @param ctx Where it runs, and how it prints.
 * @returns Nothing; it throws to fail.
 */
export async function i92a1ead4aa815392802b2610833ed5b4(args: Args, ctx: Ctx): Promise<void> {
	return fixtureAction(args, ctx);
}
