import { readdirSync, readFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { git } from "./hero.ts";

// Who the pilot is, for katy's app-side writes (`--pilot <user>`), and the pilot's `/katy:<name>` commands, ported from
// team-nosedive's bridge cape (frozen 2026-12-09): the `kind: pilot` doc whose `meta.git-email` is the hero's git
// `user.email` (its name), else that email, else "pilot".

export type Pilot = { user: string; doc: string | null; device: string };

/** The pilot: their pilot doc's name and path when one matches git's user.email, else the email, else "pilot". */
export function resolvePilot(main: string): Pilot {
	const email = git(main, "config", "user.email").out.toLowerCase();
	const device = hostname().slice(0, 200);
	let files: string[] = [];
	try {
		files = readdirSync(join(main, "kb")).filter((f) => f.endsWith(".md"));
	} catch {}
	if (email) {
		for (const f of files) {
			let text = "";
			try {
				text = readFileSync(join(main, "kb", f), "utf8");
			} catch {
				continue;
			}
			const fm = text.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1];
			if (!fm || !/^kind:\s*pilot\s*$/m.test(fm)) continue;
			const mail = fm.match(/^\s+git-email:\s*["']?([^"'\s]+)/m)?.[1]?.toLowerCase();
			const name = fm.match(/^name:\s*["']?([^"'\s]+)/m)?.[1];
			if (mail === email && name) return { user: name, doc: join(main, "kb", f), device };
		}
	}
	return { user: email || "pilot", doc: null, device };
}

/** The pilot doc's `meta.katy.commands`, read fresh (the pilot may edit them while brij runs). */
export function pilotCommands(pilot: Pilot): KatyCommand[] {
	if (!pilot.doc) return [];
	try {
		return katyCommands(readFileSync(pilot.doc, "utf8"));
	} catch {
		return [];
	}
}

export type KatyCommand = { name: string; instruction: string };
/** A command's name: what may follow `/katy:`. */
export const COMMAND_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/; // katy's: lowercase kebab
/** One YAML scalar, as written after `key:` or `- `: quoted ("…" with escapes, '…'), or plain. */
function yamlScalar(v: string): string {
	v = v.trim();
	if (v.startsWith('"')) {
		try {
			return JSON.parse(v.replace(/\\(?=')/g, ""));
		} catch {
			return v.slice(1, v.endsWith('"') ? -1 : undefined);
		}
	}
	if (v.startsWith("'")) return v.slice(1, v.endsWith("'") ? -1 : undefined).replace(/''/g, "'");
	return v.replace(/\s+#.*$/, "");
}
/**
 * The commands in a pilot doc's front matter, `meta.katy.commands` (Dan Stace, 2026-12-09: "my quick actions should by
 * exposed in the chat box via /katy:sleep"; "lets call it katy.commands"): a map of name to instruction, or a list of `{name, instruction}`
 * (or one-key `- name: instruction`) items. Values may be plain, quoted or block scalars (`|`, `>`). No YAML library: only
 * these shapes are read; anything else yields none.
 */
export function katyCommands(doc: string | null): KatyCommand[] {
	const fm = doc?.replace(/\r\n/g, "\n").match(/^---\n([\s\S]*?)\n---/)?.[1];
	if (!fm) return [];
	const lines = fm.split("\n");
	const ind = (l: string) => l.length - l.trimStart().length;
	// The path meta > katy > commands, each nested under the one before.
	let at = -1;
	let depth = -1;
	for (const want of ["meta", "katy", "commands"]) {
		let found = -1;
		let child = at < 0 ? 0 : -1;
		for (let i = at + 1; i < lines.length; i++) {
			const l = lines[i]!;
			if (!l.trim() || l.trimStart().startsWith("#")) continue;
			if (at >= 0 && ind(l) <= depth) break;
			if (child < 0) child = ind(l);
			// A direct child only: a key at its parent's first child indent.
			if (ind(l) === child && new RegExp(`^${want}:\\s*$`).test(l.trim())) { found = i; break; }
		}
		if (found < 0) return [];
		at = found;
		depth = ind(lines[found]!);
	}
	// Its block: the lines indented deeper than it.
	const block: string[] = [];
	for (let i = at + 1; i < lines.length; i++) {
		const l = lines[i]!;
		if (l.trim() && ind(l) <= depth) break;
		block.push(l);
	}
	// A value: inline, or a block scalar from the lines after (more indented than `base`).
	const value = (rest: string, i: number, base: number): [string, number] => {
		const r = rest.trim();
		if (!/^[|>][+-]?$/.test(r)) return [yamlScalar(r), i];
		const body: string[] = [];
		let j = i + 1;
		for (; j < block.length; j++) {
			const l = block[j]!;
			if (l.trim() && ind(l) <= base) break;
			body.push(l);
		}
		const cut = Math.min(...body.filter((l) => l.trim()).map(ind));
		const text = body.map((l) => l.slice(cut)).join(r.startsWith("|") ? "\n" : " ").replace(/\s+$/, "");
		return [r.startsWith(">") ? text.replace(/ {2,}/g, " ") : text, j - 1];
	};
	const out: KatyCommand[] = [];
	const add = (name: string, instruction: string) => {
		name = name.trim();
		instruction = instruction.trim();
		if (COMMAND_NAME.test(name) && instruction && !out.some((x) => x.name === name)) out.push({ name, instruction });
	};
	for (let i = 0; i < block.length; i++) {
		const l = block[i]!;
		if (!l.trim() || l.trimStart().startsWith("#")) continue;
		const base = ind(l);
		const item = l.trim().match(/^-\s*(.*)$/);
		if (item) {
			// A list item: `- name: instruction`, or `- name: x` + `instruction: y` (its other keys indented under it).
			const fields: Record<string, string> = {};
			const first = item[1]!.match(/^([\w.-]+):\s*(.*)$/);
			if (first) [fields[first[1]!], i] = value(first[2]!, i, base);
			for (let j = i + 1; j < block.length; j++) {
				const m = block[j]!;
				if (m.trim() && (ind(m) <= base || m.trim().startsWith("-"))) break;
				const kv = m.trim().match(/^([\w.-]+):\s*(.*)$/);
				if (kv) [fields[kv[1]!], j] = value(kv[2]!, j, ind(m));
				i = j;
			}
			if (fields.name !== undefined) add(fields.name, fields.instruction ?? fields.text ?? "");
			else if (first) add(first[1]!, fields[first[1]!] ?? "");
			continue;
		}
		const kv = l.trim().match(/^([\w.-]+):\s*(.*)$/);
		if (kv) {
			let v: string;
			[v, i] = value(kv[2]!, i, base);
			add(kv[1]!, v);
		}
	}
	return out;
}
