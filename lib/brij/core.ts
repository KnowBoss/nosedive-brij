import { existsSync, realpathSync } from "node:fs";
import { registerHooks } from "node:module";
import { basename, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

// The core a mount module imports. brij loads a mount module from a bare export of the cape (no node_modules of its own),
// so a module's `import ... from "nosedive-core"` would resolve to nothing there. brij makes that import name the core
// of the nosedive brij runs in, once per process and before it imports any mount module, and puts that core where a cape
// bundle's imports read it (`globalThis.__nosediveCore`), as core itself does before it loads a cape.
// @see kb/01a2656f-be27-7a52-b930-59d5c698650b.md

/** The bare specifier brij answers for every module it loads. */
export const CORE_SPECIFIER = "nosedive-core";

/** The fields of a core module that make the Cape core hands its capes (`ctx.capes[0]`, `globalThis.__nosediveCore`). */
const CAPE_FIELDS = ["id", "owner", "name", "shortName", "commit", "version", "docs", "index", "kinds", "named", "url"] as const;

type Running = { url?: unknown } | undefined;
const running = (): Running => (globalThis as { __nosediveCore?: Running }).__nosediveCore;

/** What `coreUrl` looks at; each defaults to this process's own. */
export type CoreFind = {
	/** The core already loaded in this process (`globalThis.__nosediveCore`, set when brij runs as a cape of nosedive). */
	running?: Running;
	/** How brij runs nosedive (`nosediveCommand()`): a `cli.js` there sits beside the `core.js` it loads. */
	command?: { command: string; args: string[] };
	/** Resolves `nosedive-core` the ordinary way, from brij's own folder; throws when it can't. */
	resolve?: (specifier: string) => string;
};

/** `core.js` beside a nosedive cli script, as a file URL (the realpath: the very URL that cli imported), else null. */
export function coreBeside(script: string | undefined): string | null {
	if (!script || !/\.[cm]?js$/.test(script)) return null;
	try {
		const core = join(dirname(realpathSync(script)), "core.js");
		return basename(script) !== "core.js" && existsSync(core) ? pathToFileURL(realpathSync(core)).href : null;
	} catch {
		return null;
	}
}

/**
 * Where the core of the nosedive brij runs in is, as a file URL: the core this process already loaded, else the `core.js`
 * beside the nosedive cli brij runs (its own, or `BRIJ_NOSEDIVE`'s), else `nosedive-core` resolved from brij's folder.
 * Null when there is none.
 */
export function coreUrl(find: CoreFind = {}): string | null {
	const loaded = "running" in find ? find.running : running();
	if (typeof loaded?.url === "string" && loaded.url.startsWith("file:")) return loaded.url;
	const command = find.command;
	if (command) {
		for (const arg of [...command.args].reverse()) {
			const beside = coreBeside(arg);
			if (beside) return beside;
		}
	}
	try {
		const url = (find.resolve ?? ((s: string) => import.meta.resolve(s)))(CORE_SPECIFIER);
		return url.startsWith("file:") ? url : null;
	} catch {
		return null;
	}
}

/** What `provideCore` did: the core's URL, or why mount modules can't import core (they say so themselves). */
export type Provided = { url: string; error?: undefined } | { url: null; error: string };

let provided: Promise<Provided> | undefined;

/**
 * Makes `nosedive-core` resolve, for every module this process imports, to the core of the nosedive brij runs in, and
 * sets `globalThis.__nosediveCore` to its Cape when nothing has. Once per process: later calls answer the first. Never
 * throws; a brij without a core still serves, and a module that needs core reports it can't load.
 */
export function provideCore(find: CoreFind = {}): Promise<Provided> {
	provided ??= (async (): Promise<Provided> => {
		const url = coreUrl(find);
		if (!url) return { url: null, error: "brij found no nosedive-core to give its mounted pages (run brij through nosedive, or set BRIJ_NOSEDIVE)" };
		registerHooks({
			resolve: (specifier, context, next) => (specifier === CORE_SPECIFIER ? { url, shortCircuit: true } : next(specifier, context)),
		});
		if (!running()) {
			try {
				const mod = (await import(url)) as Record<string, unknown>;
				(globalThis as { __nosediveCore?: unknown }).__nosediveCore = Object.fromEntries(CAPE_FIELDS.map((field) => [field, mod[field]]));
			} catch (e) {
				return { url: null, error: `brij couldn't load nosedive-core from ${url}: ${(e as Error).message}` };
			}
		}
		return { url };
	})();
	return provided;
}
