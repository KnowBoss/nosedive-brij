// A katy thread's name, the one derivation brij shows everywhere (brij#157): its title (a rename's, or the one katy
// gave its first message), else its first message's first line (katy's question, for a thread a Decide started), cut to
// its first few words. The chat's lines and title bar run these very functions (THREAD_NAME embeds their source in the
// page), and the server runs them for `/katy`'s PR watches, so a thread reads the same wherever it is named. Plain
// functions with no closure and no backticks or "${", as the page's script needs.

/** What a thread's name reads from: katy's info on it (its title) and its first message (a title, its text). */
export type NameInfo = { title?: string | null } | null | undefined;
export type NameFirst = { title?: string | null; text?: string | null } | null | undefined;

/** A message's first line of text, its Markdown marks off; "(an image)" for one with no text. */
export function firstLine(text: string | null | undefined): string {
	return String(text || "").split("\n").map(function (l) { return l.replace(/^[#*\-\s]+|\*\*/g, "").trim(); }).filter(Boolean)[0] || "(an image)";
}

/**
 * A first line as a thread's name: its first 6 words, an ellipsis when it has more (in place of the punctuation the
 * cut word ends with: "done.…" reads "done…"); a word more while that still reads
 * as one of `others` (the other open threads' names, whole: a set title, else a first line, each cut the same way), so
 * two open threads never share a name their first lines don't.
 */
export function shortLine(line: string, others?: readonly string[] | null): string {
	function cut(w: string[], n: number): string { return w.length > n ? w.slice(0, n).join(" ").replace(/[.,;:!?]+$/, "") + "…" : w.join(" "); }
	var words = String(line || "").split(/\s+/).filter(Boolean);
	var theirs = (others || []).map(function (o) { return String(o || "").split(/\s+/).filter(Boolean); });
	// Below the longest run of first words another line shares, the two read the same: start there, so a long shared
	// start costs one pass, not a cut per word; the loop then adds the word or two a cut's dropped punctuation needs.
	var n = 6;
	theirs.forEach(function (w) { var k = 0; while (k < w.length && k < words.length && w[k] === words[k]) k++; if (k > n) n = k; });
	while (n < words.length && theirs.some(function (w) { return cut(w, n) === cut(words, n); })) n++;
	return cut(words, n);
}

/** Whether a thread counts as open for its name's uniqueness: the one rule the page and the server both go by. */
export function openForName(state: string | null | undefined): boolean {
	return state !== "resolved" && state !== "deleted";
}

/** A thread's set title: katy's (a rename's, katy-rpc 1.27.6), else its first message's; "" for an untitled thread. */
export function threadTitleOf(info: NameInfo, first: NameFirst): string {
	return (info && info.title) || (first && first.title) || "";
}

/** A thread's whole name, uncut: its set title, else its first message's first line; what `others` holds. */
export function threadFullNameOf(info: NameInfo, first: NameFirst): string {
	return threadTitleOf(info, first) || (first ? firstLine(first.text) : "");
}

/**
 * A thread's name: its set title, never cut; else its first message's first line, cut to a few words (shortLine),
 * unique among `others`; "" only for a thread brij has no message of.
 */
export function threadNameOf(info: NameInfo, first: NameFirst, others?: readonly string[] | null): string {
	return threadTitleOf(info, first) || (first ? shortLine(firstLine(first.text), others) : "");
}

/** The functions above as the page's script: the same source, so the chat and the server can't name a thread apart. */
export const THREAD_NAME = [firstLine, shortLine, openForName, threadTitleOf, threadFullNameOf, threadNameOf].map(String).join("\n");

/**
 * Every thread in the chat by its name, from the chat's view: the first message of each thread is its first. A derived
 * name is kept unique among the other open threads' (a closed thread's name may repeat an open one's).
 */
export function threadNames(view: { messages: { thread: string; title?: string; text?: string }[]; threads: Record<string, { title?: string; state?: string }> }): Record<string, string> {
	const first = new Map<string, { title?: string; text?: string }>();
	for (const m of view.messages) if (!first.has(m.thread)) first.set(m.thread, m);
	const ids = [...new Set([...first.keys(), ...Object.keys(view.threads)])];
	const open = new Map<string, string>();
	for (const id of ids) if (openForName(view.threads[id]?.state) && first.has(id)) open.set(id, threadFullNameOf(view.threads[id], first.get(id)));
	const out: Record<string, string> = {};
	for (const id of ids) {
		const others = [...open].filter(([k]) => k !== id).map(([, v]) => v);
		const name = threadNameOf(view.threads[id], first.get(id), others);
		if (name) out[id] = name;
	}
	return out;
}
