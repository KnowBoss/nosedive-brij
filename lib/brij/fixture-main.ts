// `npm run fixture -- [--threads <n>] [--messages <n>] ... [--into <dir>] [--katy <dir>]`: brij:fixture without the
// nosedive command, from a checkout of this repo. Same flags, same JSON line; any other flag is refused (`invalid`).
import { FLAGS, fixtureAction } from "./fixture.ts";

const refuse = (error: string) => {
	console.log(JSON.stringify({ ok: false, error, code: "invalid", status: 400 }));
	process.exit(1);
};
const args: Record<string, string | boolean> = {};
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
	const flag = /^--([a-z]+)$/.exec(argv[i]!)?.[1];
	if (!flag) refuse(`brij: fixture takes --<flag> <value> pairs, not ${argv[i]}`);
	if (!FLAGS.includes(flag!)) refuse(`brij: fixture has no --${flag}: it takes ${FLAGS.map((f) => `--${f}`).join(", ")}`);
	const value = argv[i + 1];
	// A missing value, or the next flag where the value goes (`--into --bogus`), is refused, never taken as the value.
	if (value === undefined || value.startsWith("--")) refuse(`brij: fixture --${flag} takes a value${value === undefined ? "" : `, not ${value}`}`);
	args[flag!] = value!;
	i++;
}
try {
	await fixtureAction(args, { cwd: process.cwd(), out: (l) => console.log(l), err: (l) => console.error(l), stdin: async () => "", capes: [] });
} catch {
	process.exitCode = 1;
}
