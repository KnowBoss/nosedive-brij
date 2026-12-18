// Approval review (nosedive-katy#292): the pilot's switch on whether Katy reviews each approval card, recommending
// approve, deny or ask before the pilot decides. katy keeps the setting and does the reviewing (katy:approval-review,
// katy-rpc 1.28.12); brij shows the toggle on /katy, sets it over its rpc, and marks a card Katy hasn't reviewed yet
// ("Katy reviewing…"), or one that expired before Katy did. An older katy has none of it: no toggle, cards as before.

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

/** `/katy`'s approval review: one toggle, "Katy reviews approval cards". Nothing when katy doesn't have it. */
export function reviewSection(review: ApprovalReview): string {
	if (!review) return "";
	return `<section data-testid="katy-review"><h2>Approval cards</h2><label class="review" for="reviewtoggle"><input type="checkbox" id="reviewtoggle" data-testid="katy-review-toggle"${review.on ? " checked" : ""} aria-describedby="reviewsay"> Katy reviews approval cards</label><p class="mute" id="reviewsay" data-testid="katy-review-say" data-on="${SAY_ON}" data-off="${SAY_OFF}">${review.on ? SAY_ON : SAY_OFF}</p></section>`;
}
