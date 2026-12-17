// `npm run fixture -- [--threads <n>] [--messages <n>] ... [--into <dir>] [--katy <dir>]`: brij:fixture without the
// nosedive command, from a checkout of this repo. Same flags, same JSON line.
import { fixtureAction } from "./fixture.ts";

const args: Record<string, string | boolean> = {};
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
	const flag = /^--([a-z]+)$/.exec(argv[i]!)?.[1];
	if (!flag) {
		console.log(JSON.stringify({ ok: false, error: `brij: fixture takes --<flag> <value> pairs, not ${argv[i]}`, code: "invalid", status: 400 }));
		process.exit(1);
	}
	args[flag] = argv[i + 1] ?? true;
	i++;
}
try {
	await fixtureAction(args, { cwd: process.cwd(), out: (l) => console.log(l), err: (l) => console.error(l), stdin: async () => "", capes: [] });
} catch {
	process.exitCode = 1;
}
