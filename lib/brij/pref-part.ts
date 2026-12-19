// `/katy`'s Preferences (nosedive-brij#192) is built from parts, each a setting's markup and its words in the pane's
// summary. The settings' own modules (approval-review.ts, card-alerts.ts) make them, and katy-layout.ts's prefsSection
// lays them out; this file is the one contract between the two, so neither imports the other.

/** One part of Preferences: its markup, and its words in the summary ("" for none yet). */
export type PrefPart = { html: string; sum: string };

/**
 * Preferences' parts, by sub-heading: `cards` (Approval cards: katy's settings, read over its rpc; null where katy has
 * none) and `browser` (This browser: what brij's page keeps here). A group with no part is left out.
 */
export type PrefParts = { cards: (PrefPart | null)[]; browser: (PrefPart | null)[] };
