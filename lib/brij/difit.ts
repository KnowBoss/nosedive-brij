import { readdirSync, readFileSync, readlinkSync, realpathSync } from "node:fs";
import { join, sep } from "node:path";
import { readText } from "./hero.ts";
import { procAddress } from "./port.ts";

// The diffs waiting on the pilot for `/brij`'s "Waiting on you" (Dan Stace, 2026-12-10: "can we add something to /home
// that shows outstanding diffs. maybe in waiting on you?"): the difits running for the hero's worktrees. Nothing in katy
// names a worktree's difit today (katy:agent records worktree, feat, dive and PR; only a build record keeps a difit URL),
// so brij finds them itself, mechanically: each process this user runs whose program is difit, its working directory,
// and the port it listens on, from /proc (Linux only; elsewhere none are found, and `/brij` says so). The smaller,
// portable source is katy's: a `--difit <url>` on katy:agent (goal brij-land-on-review's Ready card needs it too).

/** A difit this user runs: its pid, the work tree it diffs, the loopback port it serves, and what it compares. */
export type Difit = { pid: number; cwd: string; port: number; args: string[] };

/** Whether argv runs difit: its program (or node's script) is a `difit` binary, not npx or a shell naming it. */
export function isDifit(argv: string[]): boolean {
	const base = (s: string | undefined) => (s ?? "").split("/").pop() ?? "";
	if (base(argv[0]) === "difit") return true;
	return /^node(js)?$/.test(base(argv[0])) && base(argv[1]) === "difit";
}

/** What a difit compares, from its args: the revisions and flags past the program, without --port and its value. */
export function difitArgs(argv: string[]): string[] {
	const at = argv.findIndex((a) => a.split("/").pop() === "difit");
	const rest = argv.slice(at + 1);
	const out: string[] = [];
	for (let i = 0; i < rest.length; i++) {
		if (rest[i] === "--port") i++;
		else if (!/^--(no-open|keep-alive|port=.*)$/.test(rest[i]!)) out.push(rest[i]!);
	}
	return out;
}

/** The loopback or wildcard ports listening in /proc/net/tcp{,6} text, by socket inode. */
export function listeners(text: string): Map<string, number> {
	const out = new Map<string, number>();
	for (const line of text.split("\n").slice(1)) {
		const f = line.trim().split(/\s+/);
		if (f.length < 10 || f[3]!.toUpperCase() !== "0A") continue;
		const local = procAddress(f[1]!);
		if (["127.0.0.1", "0.0.0.0", "::", "::1", "::ffff:127.0.0.1", "0:0:0:0:0:0:0:1"].includes(local.ip) || local.ip === "::1") out.set(f[9]!, local.port);
	}
	return out;
}

/** The difits this user runs (Linux /proc; none elsewhere or when /proc can't be read), each once per port. */
export function runningDifits(proc = "/proc"): Difit[] {
	const ports = new Map<string, number>();
	for (const f of ["tcp", "tcp6"]) for (const [inode, port] of listeners(readText(join(proc, "net", f)) ?? "")) ports.set(inode, port);
	let pids: string[] = [];
	try {
		pids = readdirSync(proc).filter((d) => /^\d+$/.test(d));
	} catch {
		return [];
	}
	const found: Difit[] = [];
	for (const pid of pids) {
		let argv: string[];
		try {
			argv = readFileSync(join(proc, pid, "cmdline"), "utf8").split("\0").filter(Boolean);
		} catch {
			continue;
		}
		if (!isDifit(argv)) continue;
		let cwd: string;
		let fds: string[];
		try {
			cwd = readlinkSync(join(proc, pid, "cwd"));
			fds = readdirSync(join(proc, pid, "fd"));
		} catch {
			continue;
		}
		for (const fd of fds) {
			let port: number | undefined;
			try {
				port = ports.get(readlinkSync(join(proc, pid, "fd", fd)).match(/^socket:\[(\d+)\]$/)?.[1] ?? "");
			} catch {}
			if (port && !found.some((d) => d.port === port)) found.push({ pid: Number(pid), cwd, port, args: difitArgs(argv) });
		}
	}
	return found.sort((a, b) => a.cwd.localeCompare(b.cwd) || a.port - b.port);
}

const real = (p: string) => {
	try {
		return realpathSync(p);
	} catch {
		return p;
	}
};

/** The difits whose work tree is the hero's: under its main checkout (its feat worktrees), or one of `worktrees`. */
export function heroDifits(main: string, worktrees: string[], all: Difit[] = runningDifits()): Difit[] {
	const roots = [main, ...worktrees].map(real);
	return all.filter((d) => {
		const c = real(d.cwd);
		return roots.some((r) => c === r || c.startsWith(r + sep));
	});
}
