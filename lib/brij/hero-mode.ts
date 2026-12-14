// The mode with no effort is the hero itself: work on the hero's trunk, outside any effort ("Focus on the hero"). katy
// calls it `hero` from katy-rpc 1.26.22 on and `main` before; brij reads either from katy, calls it `hero` itself, and
// sends katy the name it knows (`toKaty` in chat.ts).

/** The mode with no effort, as brij keys it (the Focus chip, the Threads picker, a thread's effort). */
export const HERO = "hero";
/** Its old name: what a katy before katy-rpc 1.26.22 sends and takes. */
export const OLD_HERO = "main";
/** The katy-rpc version that names the mode `hero` (and still takes `main`). */
export const HERO_SINCE = [1, 26, 22] as const;

/** Whether `name` is the mode with no effort, by either name. */
export const isHero = (name: unknown): boolean => name === HERO || name === OLD_HERO;

/** A mode or effort name katy sent, as brij keys it: `main` is `hero`, anything else as given. */
export function heroKey<T>(name: T): T {
	return (name === OLD_HERO ? HERO : name) as T;
}

/** The Focus chip's and the Threads picker's word for it. */
export const HERO_LABEL = "Hero";
/** What it means, for tooltips and help text. */
export const HERO_MEANS = "work on the hero's trunk, outside any effort";
