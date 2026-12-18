// A katy thread's name, the one derivation brij shows everywhere (brij#157): its title (a rename's, or the one katy
// gave its first message), else its first message's first line (katy's question, for a thread a Decide started). The
// chat's lines and title bar run these very functions (THREAD_NAME embeds their source in the page), and the server
// runs them for `/katy`'s PR watches, so a thread reads the same wherever it is named. Plain functions with no closure
// and no backticks or "${", as the page's script needs.

/** What a thread's name reads from: katy's info on it (its title) and its first message (a title, its text). */
export type NameInfo = { title?: string | null } | null | undefined;
export type NameFirst = { title?: string | null; text?: string | null } | null | undefined;

/** A message's first line of text, its Markdown marks off; "(an image)" for one with no text. */
export function firstLine(text: string | null | undefined): string {
	return String(text || "").split("\n").map(function (l) { return l.replace(/^[#*\-\s]+|\*\*/g, "").trim(); }).filter(Boolean)[0] || "(an image)";
}

/** A thread's set title: katy's (a rename's, katy-rpc 1.27.6), else its first message's; "" for an untitled thread. */
export function threadTitleOf(info: NameInfo, first: NameFirst): string {
	return (info && info.title) || (first && first.title) || "";
}

/** A thread's name: its set title, else its first message's first line; "" only for a thread brij has no message of. */
export function threadNameOf(info: NameInfo, first: NameFirst): string {
	return threadTitleOf(info, first) || (first ? firstLine(first.text) : "");
}

/** The functions above as the page's script: the same source, so the chat and the server can't name a thread apart. */
export const THREAD_NAME = [firstLine, threadTitleOf, threadNameOf].map(String).join("\n");

/** Every thread in the chat by its name, from the chat's view: the first message of each thread is its first. */
export function threadNames(view: { messages: { thread: string; title?: string; text?: string }[]; threads: Record<string, { title?: string }> }): Record<string, string> {
	const first = new Map<string, { title?: string; text?: string }>();
	for (const m of view.messages) if (!first.has(m.thread)) first.set(m.thread, m);
	const out: Record<string, string> = {};
	for (const id of new Set([...first.keys(), ...Object.keys(view.threads)])) {
		const name = threadNameOf(view.threads[id], first.get(id));
		if (name) out[id] = name;
	}
	return out;
}
