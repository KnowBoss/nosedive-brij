import { readdirSync, readFileSync, readlinkSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { pidAlive, readText } from "./hero.ts";

// Why a port brij can't bind is taken. A listen's EADDRINUSE is the only check (an actual bind); this only explains it.
// `ss -ltn` shows listeners alone, but any TCP socket on 127.0.0.1:<port> blocks the bind: a loopback client connection the
// kernel gave that port from its ephemeral range (Linux: 32768-60999, which holds every derived port, 47000-47999), or one
// in TIME_WAIT after it closed (only loopback ones: one from the machine's own address doesn't block it). /proc names
// each (Linux only; elsewhere, or unreadable, nothing is named).

/** A TCP socket on the port: its state, ends, and, when this user can see it, its process. */
export type PortHolder = { state: string; local: string; remote: string; pid?: number; command?: string };

const STATES: Record<string, string> = {
	"01": "ESTABLISHED",
	"02": "SYN_SENT",
	"03": "SYN_RECV",
	"04": "FIN_WAIT1",
	"05": "FIN_WAIT2",
	"06": "TIME_WAIT",
	"07": "CLOSE",
	"08": "CLOSE_WAIT",
	"09": "LAST_ACK",
	"0A": "LISTEN",
	"0B": "CLOSING",
};

/** A /proc/net/tcp{,6} address (`0100007F:BAF6`) as `127.0.0.1:47862`. */
export function procAddress(hex: string): { ip: string; port: number } {
	const [a = "", p = "0"] = hex.split(":");
	const port = parseInt(p, 16);
	if (a.length === 8) return { ip: (a.match(/../g) ?? []).map((b) => parseInt(b, 16)).reverse().join("."), port };
	// IPv6: four 32-bit words, each little-endian.
	const bytes = (a.match(/.{8}/g) ?? []).flatMap((w) => (w.match(/../g) ?? []).reverse().map((b) => parseInt(b, 16)));
	if (bytes.slice(0, 10).every((b) => b === 0) && bytes[10] === 255 && bytes[11] === 255) return { ip: `::ffff:${bytes.slice(12).join(".")}`, port };
	if (bytes.every((b) => b === 0)) return { ip: "::", port };
	const groups = [];
	for (let i = 0; i < 16; i += 2) groups.push(((bytes[i]! << 8) | bytes[i + 1]!).toString(16));
	return { ip: groups.join(":").replace(/^(0:)+/, "::"), port };
}

// Addresses whose socket blocks a bind of 127.0.0.1: itself, the wildcards, and their IPv4-mapped forms.
const BLOCKS = new Set(["127.0.0.1", "0.0.0.0", "::", "::ffff:127.0.0.1", "::ffff:0.0.0.0"]);

/** The TCP sockets in /proc/net/tcp{,6} text that block binding 127.0.0.1:<port>, with their inodes. */
export function parseProcNet(text: string, port: number): (PortHolder & { inode: string })[] {
	const found: (PortHolder & { inode: string })[] = [];
	for (const line of text.split("\n").slice(1)) {
		const f = line.trim().split(/\s+/);
		if (f.length < 10) continue;
		const local = procAddress(f[1]!);
		if (local.port !== port || !BLOCKS.has(local.ip)) continue;
		const remote = procAddress(f[2]!);
		const fmt = (x: { ip: string; port: number }) => (x.ip.includes(":") ? `[${x.ip}]:${x.port}` : `${x.ip}:${x.port}`);
		found.push({ state: STATES[f[3]!.toUpperCase()] ?? f[3]!, local: fmt(local), remote: fmt(remote), inode: f[9]! });
	}
	return found;
}

/** Each TCP socket blocking 127.0.0.1:<port>, with the process that holds it when this user can see it. */
export function portHolders(port: number, proc = "/proc"): PortHolder[] {
	let found: (PortHolder & { inode: string })[] = [];
	for (const f of ["tcp", "tcp6"]) found = found.concat(parseProcNet(readText(join(proc, "net", f)) ?? "", port));
	const wanted = new Set(found.map((h) => h.inode).filter((i) => i !== "0"));
	const owner = new Map<string, number>();
	if (wanted.size) {
		let pids: string[] = [];
		try {
			pids = readdirSync(proc).filter((d) => /^\d+$/.test(d));
		} catch {}
		for (const pid of pids) {
			let fds: string[] = [];
			try {
				fds = readdirSync(join(proc, pid, "fd"));
			} catch {
				continue;
			}
			for (const fd of fds) {
				try {
					const m = readlinkSync(join(proc, pid, "fd", fd)).match(/^socket:\[(\d+)\]$/);
					if (m && wanted.has(m[1]!) && !owner.has(m[1]!)) owner.set(m[1]!, Number(pid));
				} catch {}
			}
		}
	}
	return found.map(({ inode, ...h }) => {
		const pid = owner.get(inode);
		if (pid === undefined) return h;
		let command: string | undefined;
		try {
			command = readFileSync(join(proc, String(pid), "comm"), "utf8").trim() || undefined;
		} catch {}
		return { ...h, pid, ...(command ? { command } : {}) };
	});
}

/** A live record naming the port: brij's own `serve.json` or the old team bridge's `bridge.json`, with a live pid. */
export function recordedHolder(main: string, port: number): { file: string; pid: number } | null {
	for (const file of [join(main, ".nosedive", "local", "brij", "serve.json"), join(main, ".nosedive", "local", "bridge.json")]) {
		try {
			const h = JSON.parse(readText(file) ?? "") as { pid?: unknown; port?: unknown };
			if (h.port === port && typeof h.pid === "number" && pidAlive(h.pid)) return { file, pid: h.pid };
		} catch {}
	}
	return null;
}

const who = (h: PortHolder) => (h.pid ? `pid ${h.pid}${h.command ? ` (${h.command})` : ""}` : "no process this user can see");

/**
 * Why port <port> is taken, for brij's error: who holds it (a pid, or the record naming it) and, when nothing listens on
 * it, that a connection holds it and frees it when it closes. Empty when nothing is known.
 */
export function describeTaken(main: string, port: number, holders: PortHolder[] = portHolders(port), procReadable = readText("/proc/net/tcp") !== null): string {
	const parts: string[] = [];
	const rec = recordedHolder(main, port);
	if (rec) parts.push(`${rec.file} records pid ${rec.pid} on it`);
	const listening = holders.filter((h) => h.state === "LISTEN");
	if (listening.length) parts.push(`${listening.map(who).join(", ")} listens on it`);
	else if (holders.length) {
		const shown = holders.slice(0, 3).map((h) => `${h.state} ${h.local} -> ${h.remote}, ${who(h)}`);
		parts.push(
			`nothing listens on it, but ${holders.length === 1 ? "a TCP socket uses" : `${holders.length} TCP sockets use`} it as a local port (${shown.join("; ")}${holders.length > 3 ? "; ..." : ""}): ` +
				"likely a loopback client connection the kernel gave it from its ephemeral range; it frees when that closes (TIME_WAIT: within 60 s)",
		);
	} else if (!rec && procReadable) parts.push("nothing in /proc/net/tcp holds it: likely a socket bound but not yet listening or connected, or one in another network namespace");
	return parts.join("; ");
}

/** Whether 127.0.0.1:<port> binds right now (a listen, closed at once). */
export function binds(port: number): Promise<boolean> {
	return new Promise((ok) => {
		const s = createServer();
		s.once("error", () => ok(false));
		s.listen(port, "127.0.0.1", () => s.close(() => ok(true)));
	});
}

/** A port that binds now, to name in place of a taken one: the next few after it, else one the system picks. Null when none does. */
export async function freePortNear(port: number, tries = 10): Promise<number | null> {
	for (let p = port + 1; p <= Math.min(port + tries, 65535); p++) if (await binds(p)) return p;
	return new Promise((ok) => {
		const s = createServer();
		s.once("error", () => ok(null));
		s.listen(0, "127.0.0.1", () => {
			const { port: picked } = s.address() as { port: number };
			s.close(() => ok(picked));
		});
	});
}

/**
 * Why a port is taken on Windows when nothing names a holder: Windows can reserve a whole band of ports (Hyper-V,
 * WinNAT, Docker) that no process holds, and refuse to bind any port in it; or a process holds it that brij can't see
 * (its holder lookup reads /proc only). Names both checks, and a port that binds, when one does.
 */
export function windowsReserved(port: number, free: number | null): string {
	return (
		"no process brij can see holds it; Windows may reserve a range of ports that includes it (Hyper-V, WinNAT): " +
		"check with `netsh interface ipv4 show excludedportrange protocol=tcp`, " +
		`and for a process holding it, \`netstat -ano | findstr :${port}\`` +
		(free ? `; port ${free} is free: use --port ${free}` : "")
	);
}
