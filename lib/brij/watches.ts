// `/katy`'s PR watches (nosedive-katy#247): the comment threads katy watches on GitHub and Azure DevOps PRs, each
// turning a new reply into an item in a katy thread. katy keeps and polls them (katy:watch-pr, katy-rpc 1.27.0); brij
// only lists them and lets the pilot add or drop one, over its rpc, shown only when katy's rpc has it.

/** The katy-rpc version that has `watch-pr` (its list, add and drop). */
export const PR_WATCHES = [1, 27, 0] as const;
/**
 * The katy-rpc version whose `watch-pr` takes no katy thread (nosedive-katy#271): the watch's first reply goes to the
 * PR's own katy thread, else a new one katy starts (`PR watch: <ref>: <title>`). Before it, a watch must name a thread.
 */
export const PR_WATCH_NEW_THREAD = [1, 28, 0] as const;

/** One watch as `/katy` shows it. */
export type WatchRow = {
	id: string;
	pr: string;
	host: "github" | "ado";
	number: number | null;
	thread: string | null;
	threadUrl: string;
	/** The katy thread its replies go to; null for a watch added with none, until its first reply finds or starts one. */
	katyThread: string | null;
	katyThreadTitle: string | null;
	asked: string | null;
	lastCheckedAt: string | null;
	expiresAt: string | null;
	replies: number;
	lastError: string | null;
};
/** The watches, or why brij can't show them. */
export type Watches = { rows: WatchRow[]; why: null } | { rows: null; why: string };
/** An open katy thread the add form offers: its id and title. */
export type ThreadChoice = { id: string; title: string };

const QUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const httpsUrl = (v: unknown): string | null => {
	if (typeof v !== "string" || v.length > 2000) return null;
	try {
		return new URL(v).protocol === "https:" ? v : null;
	} catch {
		return null;
	}
};
const text = (v: unknown, max: number): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const iso = (v: unknown): string | null => (typeof v === "string" && !Number.isNaN(Date.parse(v)) ? v.slice(0, 40) : null);

/**
 * `katy:watch-pr --list`'s answer as `/katy` shows it: each watch whose id, PR and katy thread are well formed, the katy
 * thread null (none yet) only as katy sends it (katy-rpc 1.28.0), never in place of a malformed one.
 */
export function watchesView(raw: Record<string, unknown>): WatchRow[] {
	const list = Array.isArray(raw?.watches) ? raw.watches : [];
	return list.flatMap((w: any): WatchRow[] => {
		const pr = httpsUrl(w?.pr);
		if (!w || typeof w.id !== "string" || !QUID.test(w.id) || !pr || !(w.katyThread === null || (typeof w.katyThread === "string" && QUID.test(w.katyThread)))) return [];
		return [{
			id: w.id.toLowerCase(), pr, host: w.host === "ado" ? "ado" : "github", number: Number.isSafeInteger(w.number) && w.number > 0 ? w.number : null,
			thread: text(w.thread, 80), threadUrl: httpsUrl(w.threadUrl) ?? pr, katyThread: w.katyThread === null ? null : w.katyThread.toLowerCase(), katyThreadTitle: w.katyThread === null ? null : text(w.katyThreadTitle, 200),
			asked: text(w.asked, 120), lastCheckedAt: iso(w.lastCheckedAt), expiresAt: iso(w.expiresAt), replies: Number.isSafeInteger(w.replies) && w.replies >= 0 ? w.replies : 0,
			lastError: text(w.lastError, 300),
		}];
	});
}

/** A PR's short label: `owner/repo#42` on GitHub, `project/repo!7` on Azure DevOps, else the URL. */
export function watchLabel(pr: string): string {
	const gh = /^https:\/\/[^/]+\/([^/]+\/[^/]+)\/pull\/(\d+)$/.exec(pr);
	if (gh) return `${gh[1]}#${gh[2]}`;
	const ado = /\/([^/]+)\/_git\/([^/]+)\/pullrequest\/(\d+)$/i.exec(pr);
	if (ado) {
		const dec = (s: string) => {
			try {
				return decodeURIComponent(s);
			} catch {
				return s;
			}
		};
		return `${dec(ado[1]!)}/${dec(ado[2]!)}!${ado[3]}`;
	}
	return pr;
}

/** The comment thread as a row names it: GitHub's `discussion_r<id>` and `issuecomment-<id>` shortened, else as katy says. */
export function threadLabel(thread: string | null): string {
	if (!thread) return "whole PR";
	const review = /^discussion_r(\d+)$/.exec(thread);
	if (review) return `review r${review[1]}`;
	const issue = /^issuecomment-(\d+)$/.exec(thread);
	if (issue) return `comment ${issue[1]}`;
	return `thread ${thread}`;
}

/** A thread named by its short id, when brij knows no name for it (no message of it in the chat, no title from katy). */
export const shortThread = (id: string): string => `Thread ${id.slice(0, 8)}`;

/**
 * Every open katy thread the add form offers (Chat (unsorted) aside), newest activity first, each by its name as the
 * chat shows it (`names`, threadNames: its title, else its first line), else its title, else its short id.
 */
export function threadChoices(threads: Record<string, { state: string; title?: string; updatedAt?: string }>, names: Record<string, string> = {}): ThreadChoice[] {
	return Object.entries(threads)
		.filter(([id, t]) => t.state === "open" && QUID.test(id) && id !== "00000000-0000-4000-8000-000000000c4a")
		.sort(([, a], [, b]) => String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? "")))
		.map(([id, t]) => ({ id, title: (names[id] ?? t.title ?? "").trim().slice(0, 120) || shortThread(id) }));
}

/**
 * The katy thread a watch's replies go to, by name (brij#157): as the chat names it (`names`, threadNames), else the
 * title katy sent with the watch, else its short id.
 */
export function watchThreadName(w: { katyThread: string; katyThreadTitle: string | null }, names: Record<string, string> = {}): string {
	return (names[w.katyThread] ?? "").trim().slice(0, 200) || w.katyThreadTitle || shortThread(w.katyThread);
}

/**
 * The katy thread an add (`/api/pr-watch`) sends katy, from the page's `katyThread`: none for New thread (absent or
 * empty), only when katy starts one itself (`newThread`, katy-rpc 1.28.0, PR_WATCH_NEW_THREAD); else an open thread's id
 * (`open`). Null: refused, so the pilot picks an open thread.
 */
export function watchThreadParam(given: unknown, newThread: boolean, open: (id: string) => boolean): { katyThread?: string } | null {
	if (given === undefined || given === null || given === "") return newThread ? {} : null;
	const id = typeof given === "string" && QUID.test(given) ? given.toLowerCase() : null;
	return id && open(id) ? { katyThread: id } : null;
}

/** Where a watch added with no katy thread sends its first reply, as `/katy` and its toast say it (katy-rpc 1.28.0). */
export const NO_THREAD_YET = "the PR's own open katy thread, else a new one, from its first reply";
