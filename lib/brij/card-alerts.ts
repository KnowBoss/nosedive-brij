// New approval cards, noticed (nosedive-brij#180). An approval card waits the pilot's approve wait; when it runs out
// unanswered, katy tells the agent to stop and keeps the ask as a Decide (nosedive-katy#305, katy-rpc 1.28.19). So the
// pilot should notice a card while it waits: brij's page raises a browser notification for a new card (only once the
// pilot has granted notifications, never asking unprompted), badges the tab (its title and icon count the cards), and,
// when the pilot turns it on, plays a short sound (off by default, kept per pilot in this browser). `/katy` shows those
// settings and, from a katy that has it, the approve wait, set over katy:approve-wait.

import type { PrefPart } from "./pref-part.ts";

/** The katy-rpc version that has `approve-wait`, and the deny-and-Decide on a card that runs out of time. */
export const APPROVE_WAIT = [1, 28, 19] as const;

/** The approve wait as `/katy` shows it: seconds, its bounds and where it comes from; null when katy doesn't have it. */
export type ApproveWait = { seconds: number; minSeconds: number; maxSeconds: number; source: string } | null;

/** katy's `approve-wait` answer as brij reads it: `{ approveWait: { seconds, minSeconds, maxSeconds, source } }`, else null. */
export function waitOf(raw: Record<string, unknown> | null | undefined): ApproveWait {
	const v = raw?.approveWait as Record<string, unknown> | undefined;
	const n = (x: unknown) => (typeof x === "number" && Number.isInteger(x) && x > 0 ? x : null);
	const seconds = n(v?.seconds), min = n(v?.minSeconds), max = n(v?.maxSeconds);
	if (seconds === null || min === null || max === null) return null;
	return { seconds, minSeconds: min, maxSeconds: max, source: typeof v?.source === "string" ? v.source : "default" };
}

const SOURCES: Record<string, string> = { setting: "set here", "katy-md": "from your KATY.md", default: "the default" };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The approve wait's words in Preferences' summary. */
export const waitSum = (seconds: number) => `cards wait ${seconds} s`;

/**
 * `/katy`'s approve wait, a part of Preferences under Approval cards (nosedive-brij#192), from a katy that has it; null
 * otherwise. The page's script wires it through brij's page.
 */
export function waitPref(wait: ApproveWait): PrefPart | null {
	if (!wait) return null;
	return {
		html: `<form class="wait" data-testid="katy-wait-form" id="waitform"><label for="waitsecs">Approval cards wait</label> <input type="number" id="waitsecs" data-testid="katy-wait" min="${wait.minSeconds}" max="${wait.maxSeconds}" step="1" required value="${wait.seconds}" data-was="${wait.seconds}"> <span>seconds</span> <button type="submit" data-testid="katy-wait-save">Save</button> <span class="mute" data-testid="katy-wait-source">(${esc(SOURCES[wait.source] ?? wait.source)}; ${wait.minSeconds} to ${wait.maxSeconds})</span><p class="mute" data-testid="katy-wait-what">When an agent's permission request runs out of time unanswered, the agent is told to stop and report, and Katy keeps the ask for you to Allow or Deny. A card made with katy:approval-request just expires.</p><p class="say" id="waitsay" data-testid="katy-wait-say" aria-live="polite"></p></form>`,
		sum: waitSum(wait.seconds),
	};
}

/**
 * `/katy`'s new-card alerts, parts of Preferences under This browser (nosedive-brij#192): the sound on new cards (off by
 * default, with Test sound), and browser notifications (their state, and a button to allow them). They live in this
 * browser, so they show whatever katy runs; the page's script wires them through brij's page and, as it reads their
 * state, sets their words in the summary.
 */
export function alertPrefs(): PrefPart[] {
	return [
		{ html: `<div data-testid="katy-card-alerts"><label class="review" for="soundtoggle"><input type="checkbox" id="soundtoggle" data-testid="katy-sound-toggle" disabled> Play a sound for each new card</label> <button type="button" id="soundtest" data-testid="katy-sound-test" disabled data-off>Test sound</button><p class="mute">Off unless you turn it on; this browser keeps it for you.</p></div>`, sum: "sound off" },
		{ html: `<div data-testid="katy-notify"><p class="mute" id="notifysay" data-testid="katy-notify-say">Browser notifications for new cards: checking…</p><button type="button" id="notifyask" data-testid="katy-notify-ask" hidden>Allow notifications</button></div>`, sum: "" },
	];
}
