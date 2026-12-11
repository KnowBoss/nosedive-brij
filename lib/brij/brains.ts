// katy's local brains on `/katy` (KnowBoss/nosedive-brij#65): the live one and each parked effort's, as `katy:status`
// reports them (KnowBoss/nosedive-katy#101, brains keyed by effort id). brij never reads a brain file itself: the list is
// katy:status's `brains`, and an opened brain is `katy:brain <brain>`'s text (rpc params `{ brain }`).

/** One brain as `/katy` lists it. */
export type BrainRow = {
	/** katy's key for it: the effort's id, `main`, or a leftover's or orphan's folder name. */
	key: string;
	effortId: string | null;
	/** The effort's name, "main" for main mode, null when orphaned. */
	effort: string | null;
	current: boolean;
	/** Its effort no longer exists: katy keeps it under its old folder. */
	orphaned: boolean;
	/** A leftover copy under the effort's old name, kept beside the effort's own brain (never merged). */
	leftover: boolean;
	/** An older katy parked it by the effort's name; katy lists it under the id until its next switch or save moves it. */
	legacy: boolean;
	changedAt: string | null;
	bytes: number | null;
};
/** The brains, or why there's no list: an older katy (`brains` absent), one that couldn't read them, or one brij couldn't reach. */
export type Brains = { rows: BrainRow[]; why: null } | { rows: null; why: string };

/** What `/katy` says when katy:status carries no `brains` (a katy before brains by effort id). */
export const OLDER_KATY = "this katy doesn't list its brains: it needs a newer katy";

/** The tooltips on a leftover's and an orphan's tag. */
export const LEFTOVER_TITLE = "A leftover copy under the effort's old name";
export const ORPHANED_TITLE = "Its effort no longer exists: katy keeps the brain under its old folder";

const s = (v: unknown) => (typeof v === "string" && v ? v : null);

/**
 * katy:status's `brains` (`[{key,effortId,effort,current,orphaned,leftover,legacy,path,changedAt,bytes}]`) as `/katy`
 * lists them, in katy's order (current first, then most recently changed). Absent or not a list: the older-katy note,
 * never an error; empty with katy's `brainsError`: that reason.
 */
export function brainsView(status: Record<string, unknown> | null | undefined): Brains {
	const raw = status?.brains;
	if (!Array.isArray(raw)) return { rows: null, why: OLDER_KATY };
	const error = s(status?.brainsError);
	if (!raw.length && error) return { rows: null, why: `katy couldn't read them (${error})` };
	return {
		rows: raw.flatMap((b: any): BrainRow[] => {
			const key = s(b?.key);
			if (!key) return [];
			const orphaned = b.orphaned === true;
			// A leftover's effort still exists; were both set, orphaned wins (no effort to name).
			const leftover = !orphaned && b.leftover === true;
			return [{ key, effortId: s(b.effortId), effort: orphaned ? null : s(b.effort), current: b.current === true, orphaned, leftover, legacy: b.legacy === true, changedAt: s(b.changedAt), bytes: typeof b.bytes === "number" && Number.isFinite(b.bytes) && b.bytes >= 0 ? b.bytes : null }];
		}),
		why: null,
	};
}

/** A brain's size: "812 B", "3.4 KB", "1.2 MB". */
export function size(bytes: number | null): string {
	if (bytes === null) return "";
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** A brain's label: its effort's name, "main", or for an orphan the folder katy kept it under. */
export function brainLabel(b: { key: string; effort: string | null }): string {
	return b.effort ?? b.key;
}

/**
 * brij's read-only page for one brain: `/katy/brain/<key>`. A `legacy` one's key is already its effort's id (katy reads it
 * where it lies), so its link stays the same once katy moves it.
 */
export const brainHref = (key: string) => `/katy/brain/${encodeURIComponent(key)}`;
