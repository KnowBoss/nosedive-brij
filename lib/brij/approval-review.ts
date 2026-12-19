// Approval review (nosedive-katy#292): the pilot's switch on whether Katy reviews each approval card, recommending
// approve, deny or ask before the pilot decides. katy keeps the setting and does the reviewing (katy:approval-review,
// katy-rpc 1.28.12); brij shows the toggle on /katy, sets it over its rpc, and marks a card Katy hasn't reviewed yet
// ("Katy reviewing…"), or one that expired before Katy did. An older katy has none of it: no toggle, cards as before.

import type { PrefPart } from "./pref-part.ts";

/** The katy-rpc version that has `approval-review` and sends `approvalReview` and each card's `reviewed`. */
export const APPROVAL_REVIEW = [1, 28, 12] as const;

/** The setting as `/katy` shows it: on or off, or null when katy doesn't have it (no section). */
export type ApprovalReview = { on: boolean } | null;

/** katy's `approval-review` answer as brij reads it: `{ approvalReview: { on } }`, else null. */
export function reviewOf(raw: Record<string, unknown> | null | undefined): ApprovalReview {
	const view = raw?.approvalReview as { on?: unknown } | undefined;
	return typeof view?.on === "boolean" ? { on: view.on } : null;
}

const SAY_ON = "On: Katy recommends approve, deny or ask on each approval card, and is reminded until it has.";
const SAY_OFF = "Off: cards still reach Katy, but nothing reminds it to recommend on them.";
// Its words in Preferences' summary; the page's script swaps one for the other as the toggle switches.
const SUM_ON = "Katy reviews cards";
const SUM_OFF = "Katy doesn't review cards";

/**
 * `/katy`'s approval review, a part of Preferences under Approval cards (nosedive-brij#192): one toggle, "Katy reviews
 * approval cards", summed up as "Katy reviews cards" or "Katy doesn't review cards". Null when katy doesn't have it.
 */
export function reviewPref(review: ApprovalReview): PrefPart | null {
	if (!review) return null;
	return {
		html: `<div data-testid="katy-review"><label class="review" for="reviewtoggle"><input type="checkbox" id="reviewtoggle" data-testid="katy-review-toggle"${review.on ? " checked" : ""} aria-describedby="reviewsay" data-sum-on="${SUM_ON}" data-sum-off="${SUM_OFF.replace("'", "&#39;")}" disabled> Katy reviews approval cards</label><p class="mute" id="reviewsay" data-testid="katy-review-say" data-on="${SAY_ON}" data-off="${SAY_OFF}">${review.on ? SAY_ON : SAY_OFF}</p></div>`,
		sum: review.on ? SUM_ON : SUM_OFF,
	};
}
