// `node lib/brij/serve-main.ts [--port <n>]`, run in a hero: brij:serve --foreground without the nosedive command, for a
// checkout of this repo (tests, a preview). Same JSON line, same server.
import { foregroundAction } from "./cli.ts";

const at = process.argv.indexOf("--port");
const args = at >= 0 ? { port: process.argv[at + 1] } : {};
try {
	await foregroundAction(args, { cwd: process.cwd(), out: (l) => console.log(l), err: (l) => console.error(l), stdin: async () => "", capes: [] });
} catch {
	process.exitCode = 1;
}
