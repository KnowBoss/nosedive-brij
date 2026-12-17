# [nosedive-brij](kb/01a25ba0-ea7a-710b-825b-db3b94cdf99a.md)

Brij is the pilot's local web app for a [nosedive](https://nosedive.dev) hero: a token-guarded page on localhost with
the chat with katy, approval cards, a left frame (katy's agent pool, the worktrees overview, the pilot's home, the hero, a Markdown reader, any URL)
and a header reading "[bridge icon] Brij · <hero name>". It is a nosedive cape, split out of an earlier hero-local `bridge` cape with its behaviour
kept; it works without katy, and a katy in hook mode talks to the pilot through it, over katy's commands.

## What it looks like

Taken from a demo hero with an invented conversation (`npm run screenshots -- <demo hero checkout>`, see
[scripts/screenshots.ts](scripts/screenshots.ts)).

Katy's agents on the left, the chat on the right, in the effort katy is focused on, with a Decide waiting; the header
holds the pilot's presence (Here, Away, Stop), Focus and Katy:

![Brij: katy's agents and the chat with an open Decide](docs/screenshots/brij.png)

`/brij`, Brij home: what waits on the pilot, their presence, the focus and its PR, the busy agents, and the open PRs
grouped by repo:

![/brij, where things stand](docs/screenshots/home.png)

A Decide the pilot answered, and katy carrying on in the same thread:

![An answered Decide](docs/screenshots/decide-answered.png)

`/katy`: katy's session, the agent pool (who is busy, in which worktree, with which PR), Hire and Fire:

![/katy, katy's agents](docs/screenshots/katy.png)

Focus: where katy has the main checkout, and Focus on… another effort or something new:

![The Focus popover](docs/screenshots/focus.png)

The Threads picker: the focused effort, recent ones, All and No effort, each with its New count, and a search:

![The Threads picker](docs/screenshots/threads.png)

Search threads, in the Comms header: the threads that mention a word, each row marking it:

![Search threads](docs/screenshots/search.png)

## Wear it

In the hero, register the repo under the name `brij` (so the actions read `brij:<action>`) and attach it:

```sh
nosedive crud core:repo "Brij, the pilot's local web app" --name brij --meta:remotes.origin https://github.com/KnowBoss/nosedive-brij.git
nosedive pass --attach-cape brij --ref main
```

## Commands

Every command prints one line of JSON: `{"ok":true,...}`, or `{"ok":false,"error","code","status"}` with exit code 1.

| Command | What it does |
| --- | --- |
| `brij:serve [--port <n>]` | Starts brij detached (it runs until `brij:stop` or a restart) and prints its link: `url`, `port`, `pid`, `since`, `version`; one already running is left alone and named |
| `brij:serve --foreground [--port <n>]` | Runs brij in this process until SIGTERM or Ctrl+C |
| `brij:stop` | Stops the hero's brij |
| `brij:restart [--checkout <dir>] [--port <n>] [--timeout <seconds>] [--dry-run]` | Stops brij and the `katy:rpc` it started, then starts it again on the same port and token (on `--checkout`, another checkout of this repo, else the one it ran on), and prints `url`, `port`, `pid`, `previous`, `stopped`, `checkout`, `branch`, `sha` once its rpc serves; `--dry-run` signals nothing |
| `brij:status` | Whether brij runs, and its link |
| `brij:fixture [--threads <n>] [--messages <n>] [...] [--seed <n>] [--into <dir>]` | Makes a scratch hero full of invented threads, for testing brij by hand, and prints the command that serves it ([Develop](#test-by-hand-a-scratch-hero-with-fixture-threads)) |

The reader (`/read/<path>`) renders a hero `.md` with marked, DOMPurify and mermaid, the cape's own pinned npm
packages (marked 18.4.0, MIT; DOMPurify 3.5.1, used under Apache-2.0; mermaid 12.4.1, MIT), installed when the cape is
built and served by brij at `/vendor/…`, never from a CDN.

## The chat is katy's

Brij needs the [katy](https://github.com/KnowBoss/nosedive-katy) cape worn, not a katy session. The conversation is
katy's: brij runs one `katy:rpc --app brij --protocol 1` (katy-rpc 1.0.0) for as long as it runs, shows the
conversation katy's `thread` returns, and adds to it with katy's app-side commands (`tell`, `withdraw`, ...), each with
an idempotency `key`. A message sent with no katy session waits in katy's queue, shown as "waiting for katy", and reaches
the next katy in hook mode (`katy:connect <session> --mode hook`, then `katy:wait`); katy answers with `katy:say`
(`--reply-to`, `--thread`, `--title`) and `katy:ask`. A hero that doesn't wear katy gets no chat, and brij says so, apart
from "no katy" (no session).

Messages render a safe subset of Markdown as text nodes. A fenced code block (a script) has a **Copy** button: Tab
reaches it, it copies the code only, and says "Copied" on itself and to a screen reader. While the pilot is selecting
text in the chat (the mouse down in it, or a selection left in it, for up to 15 s after it last changed), the redraws
nobody asked for (the 1 s tick, katy's events, close countdowns, the outbox) wait, so a drag never jumps to select
everything above it; katy's new words are read to a screen reader once they show.

katy's message, question or proposal hangs under a pilot message only when its `replyTo` names that message
(`katy:say`, `katy:ask` and `katy:propose --reply-to`, katy-rpc 1.20.0 for the last two). One that names nothing, or a
message brij doesn't have, is katy's own card at thread level, in time order: a question katy wrote before reading the
pilot's newest message never reads as the answer to it, so an answer never shows under the wrong message.

Every chat feature of the earlier bridge is one of katy's commands: a message (`tell`, with images pasted or
dropped into katy's `images/` and `/katy:<name>` commands from the pilot doc's `meta.katy.commands`), Retract until
katy heard it (`withdraw`), a thread's Actions (Where's this at?, Explain / help, Go with your recommendation, Snooze, Wrap up and Drop it,
`thread-request`; Wrap up is the close request, "katy is checking…", `close-request`, redelivered to the next katy;
Close anyway is gone), Reopen, Delete (closed only), an option's button (`answer`, hints
and the recommended one shown; one katy settled from the pilot's typed word reads "Picked by your message", linked, with
Undo, `unsettle`), Help ("?" on katy's messages, questions and each thread's head: katy explains it and recommends a safe
way on, "katy is explaining…" until it does, `help-request`, katy-rpc 1.18.0), New cleared when the page opens the thread (`seen`), a find-work proposal's Approve or
Decline. The page keeps the bridge's send cooldown (Enter counts down 10 s; a second, separate Enter or Send sends now, a held or double-tapped Enter doesn't; Esc undoes), collapse (Collapse all while any thread is
open), katy's close counted down (from when its finding is on screen and the page visible; a declined close says
katy kept it open), toasts and banners. The pilot's own word (an option, seen, a close request, a
proposal's verdict) comes only from brij's page (a same-origin fetch with its approver key).

**Approval cards** (katy-rpc 1.26.34): **a prompt router, not a security boundary.** With katy's
permission hook installed (`katy:hook install`), a permission prompt Claude Code is already about to raise, the main
session's or a subagent's, shows as a card pinned above the threads: who asks, what (show command for all of it), where,
its feat and dive, the time left on the card, and the call's risk grade when the pilot grades (`Risk grade` in KATY.md;
advisory). The terminal's own dialog shows alongside the card, and whichever is answered first resolves the prompt. A
prompt raised by the pilot's `ask` rules is carded like any other, so while brij qualifies an `ask` rule's prompt can be
answered here. While a page is open brij says so to katy (`hello` with `approvals: true`), katy sends
the pending cards (the `approvals` event), and brij forwards them to the page, and on connect. **Approve** or **Deny**
sends page-only `POST /api/decide {id, decision}` (the approver key, a same-origin fetch, and a card katy sent that is
still waiting), which brij passes to katy's `approval-decide` over its own rpc: the rpc signs the decision with a key in
its memory, and katy's waiting hook takes only a decision signed over the card it made. When the last page closes (after
3 s, so a reload doesn't count) brij says `approvals: false`, and katy ends the cards waiting on it, leaving the terminal's
dialog; after brij restarts, katy does the same with cards made for the old rpc and says so once, as a toast. Against
an older katy there are no cards, and `/api/decide` says to update it. **What this is not:** a boundary against anything
that runs as the pilot. The approver key is in the page's HTML and brij's token is on disk, so such a process can fetch
the page and call `/api/decide`, or run its own rpc as brij, and so answer a prompt, an `ask` rule's included; katy's
signature proves a decision came through brij's rpc, not that a person clicked. The hard limits are Claude Code's `deny`
rules (a denied call never prompts, so it is never carded) and server-side branch protection on the trunk, and only
those.

**Katy's recommendation** (katy-rpc 1.26.48): katy's own session, which knows what it asked each agent to do, may put a
recommendation on a card (`katy:approval-recommend`). The card shows it under the call: a chip that says it is Katy's,
**Katy: ✓ approve**, **Katy: ✕ deny** or **Katy: ? ask** (its glyph and word as well as its colour; outlined and dashed,
never styled as the Approve or Deny button), katy's one-line reason, and the `ask` rule that really applies when katy
names one. katy's first recommendation on a card stands (a later one is refused), so it never changes under the pilot. It lands live: katy sends the `approvals` event again, and the card already on screen fills it in
place (its buttons and an open "show command" stay). It is advice only: Approve and Deny work as before, and the pilot
decides. A card with no recommendation, or from an older katy, looks as before. When the card's `recommendedBy` isn't
`katy` (katy can't vouch that its own session made it: a subagent's, a script's, one over `katy:rpc`, or a card with
no `recommendedBy` at all), the chip reads **Unverified: ✓ approve** (or ✕ deny, ? ask) in a neutral grey instead,
never Katy's colours.

**Sweep** (ask Katy for their take on all open threads in view, with a chance for the pilot to push back before Katy
cleans house): a broom button in the Comms header,
"Katy reviews the threads in view and proposes keep or close; you can push back before Katy cleans up". It covers the
threads in view (this tab under the Threads filter), says how many, and sends Katy one message that opens a new thread: a
`tell` with the command `sweep`, whose instruction lists the threads and how to proceed (page-only `POST /api/sweep`; no
katy change, katy-rpc 1.0.0's `tell --command --instruction`). Katy posts a numbered keep-or-close list with a reason each,
asks "Apply these closes?" (Apply as proposed / Hold off), takes the pilot's push-back in the thread, and only on Apply
closes the agreed threads, each with its finding, then sums up. Every closed thread can be reopened.

**Parked threads** (katy-rpc 1.26.68): an idea or spec kept for later, out of the sweep's way. Not a snooze: no wake
time. A thread's Actions offer **Park** (or **Unpark** once parked), page-only `POST /api/park {thread, parked}`, which
brij passes to katy's `park` or `unpark`; katy's own `katy:park` parks one too, and the pilot's next word in a thread
unparks it. katy marks a parked thread `parked: true` (with `parkedAt` and `parkedBy`). The Open tab's row has an
**Include parked (N)** checkbox, off by default and remembered in this browser: off, parked threads leave the Open list
(and its count), and a search's count says how many parked threads also match; on, they show in time order among the
open threads, not in a block, each marked with a **Parked** chip on its row and its head and drawn muted (a dotted
border, its gist in the muted colour); a view that opens a parked thread in the chat ticks it, and the box's tooltip then says so ("Ticked when you opened a
parked thread") until the pilot unticks or ticks it. katy's word leaves a thread parked, so the checkbox's label carries a New count
and a Decide mark when a parked thread has one, hidden or not. Sweep sends parked threads whether the box is ticked or
not, after the open ones; it weighs a parked thread at
`PARKED_SWEEP_WEIGHT` (0.1, not 1) toward its near and over marks (its 60-thread cap still counts every thread), and its instruction leaves parked threads out of the
numbered rows for one closing line, `Parked (N): <title>, …`; with only parked threads in view, it is a sweep of parked
threads, row by row. An older katy sends no `parked` and offers no Park: nothing changes.

The chat panel is headed **Comms with katy**, which is also its accessible name; the picker under it is
labelled **Threads**, since "View" alone left unclear what it views.

Beside the heading, **Search threads** filters the thread list as you type: client-side and case-insensitive, a thread
shows when its title, any message or reply, any question's option (label or hint), its open Decide or its feat's name
contains the text, so `215` finds "katy 215" and "PR 215". It narrows every tab and its count, under whatever effort the
Threads picker shows (the note under the tabs counts matches in other efforts, with Show all); the box says how many
threads in the tab match, and an empty tab says none do. A folded row marks the match in its gist, or adds the words
around it; an expanded card marks it in its text, and opening a folded row scrolls to its first marked match. Sweep covers the matching threads in view. A thread with a queued
message always shows, but only real matches count toward the box's count and the note, and only they are swept. It
searches each message as it reads now, edits included. Opening a thread from elsewhere (/brij's Decides), a Sweep's thread and a new thread sent from the
composer clear the search, so the thread shows; clearing it puts the feed back where you were. It searches after a short
pause in typing (not mid-composition). `/` anywhere but a text box jumps to it; Esc clears it (and, empty, leaves it).

Threads by effort (katy-rpc 1.3.0): katy tags each thread with an effort, or none: the hero (work on the hero's trunk, outside any effort; `hero` from katy-rpc 1.26.22, `main` before, and brij reads either). Two controls, each with its
own indicator. **Focus** is where katy has the main checkout and what it ships; it sits in
the header to the left of the Katy button, reading [crosshair] <effort> in currentColor, with no word, so it doesn't
read as a second hero name,
"Katy's focus: <effort>" in its name and tooltip, the icon alone on a phone. On the trunk it reads "Hero" (its tooltip: the hero, work on the hero's trunk, outside any effort); on a branch
no effort records to, "no effort" in grey. On another pilot's effort (katy:efforts' `mine: false`; katy-rpc 1.26.65
switches to one as its helper) a handshake 🤝 follows the crosshair, and only the tooltip and name say whose it is,
"Helping on <effort>: <pilot>'s effort", the pilot as katy's `pilot` name. Its popover says the same, "🤝 Helping on
<effort>: <pilot>'s effort", after the effort's name in the Focus row, and Focus on… tags another pilot's effort
"· <pilot>'s". They show whenever `mine` is false; a row with no `mine`, or a non-boolean one, marks nothing. Esc anywhere in the chip or its popover closes it, the focus back on the
chip. One click or tap opens its popover: the real branch, its effort and PR; **Focus on…** another effort or the hero ("Focus on the hero…", "Yes, focus on the hero"; listed as "Hero (no effort): the trunk, <trunk>"),
the only way to move the checkout, in two steps, so an accidental click never moves it:
"Focus on <effort>…" only reveals the confirm, "Move your main checkout to <branch>?" and "Yes, focus on <effort>",
apart from the list at the bottom right, which ignores a click in its first half second; arming puts the focus on Cancel and a
held key (a repeat) does nothing in the confirm, so holding Enter never switches; Enter on the list never switches, Esc
cancels; the wording is "Focus on <effort>" throughout, never "switch to". Retired efforts (their branch merged into the
trunk with their root gone from it) are left out, and stale ones (no commit in 14 days) say so, here and as
tags in the Threads menu. Branch-only efforts (katy's `established: false`, from katy-rpc 1.26.56,
KnowBoss/nosedive-katy#192: the effort's root is only on its effort branch, not on the trunk) say
"branch only" the same way, a muted tag with a tooltip in the Threads menu; an older katy sends no `established`, and
nothing is marked. And **Focus on something new…**, where the pilot says in words what Katy should focus on: the
pilot's words go to Katy as one message (page-only `POST /api/new-effort`, a `tell` with the command `new-effort`), and
Katy first checks the efforts that exist, on every branch (`katy:efforts --match <the pilot's words>` from katy-rpc
1.26.23), and recommends focusing on one that fits; only when none does, or the pilot picks Start a new effort, Katy proposes a name and branch, creates it with `katy:effort --new` (the pilot as lead) and moves the checkout only on
the pilot's yes to each. The panel keeps the Threads picker (**View**, labelled Threads).
**View** only filters the chat, with no side effects: one dropdown with a search, listing the focused effort first
(marked, on the View button too, with a crosshair icon, "katy's focus", whose name and tooltip say which branch the main
checkout is on and the effort branch it records to: mechanical, katy:efforts reads it from the checkout's git branch),
then the 3 efforts with the latest thread activity, then All and Hero (no effort), then every other effort by name,
each with its New count (`newByEffort`); arrows, Home/End, Enter and Esc work it from the search box. The view filters
the threads and the tabs' counts (Hero (no effort): untagged threads; approvals show in every effort). A new thread goes where
the pilot is looking: the effort in view, or, under All or Hero (no effort), the focused one (`tell --effort`, the hero for
none: `hero` to a katy at katy-rpc 1.26.22 or later, `main` to an older one), and the composer says which ("New thread in <effort>"); a reply stays in its thread's effort. The view follows
katy's focused effort, read again on katy's `effort` event, until the pilot picks another, and again whenever katy
switches. With no effort roots, or a hero whose pilot katy can't name, neither control shows.

Switching (katy-rpc 1.11.0): picking only filters; brij never switches the checkout itself.
**Check out…** (beside Focus), once confirmed, sends `effort-switch` to katy
(`POST /api/effort-switch {to}`). Katy opens a "Switching to <effort>" thread, tells the pilot to stand by while their
environment is prepared, sets up the git environment (the main checkout on the effort's branch, `nosedive.hero`, the
brain and state) and says ready or what failed; the page opens that thread. Until katy's `effort-switch` event says ready
or failed the button reads "Switching to <effort>…" and is disabled (`brij.switching` in the state). Ready: brij reads
`katy:efforts` again on katy's `effort` event, and the bar under the picker shows katy's effort, the checkout's branch and
the effort's PR. Failed: a toast says why, and the picker stays where it was. With no katy:rpc the button says what to
run (`nosedive katy:effort-switch <effort> --pilot <you>`). Only brij's page may ask (the endpoint is page-only, as
choosing and deciding are). A katy before katy-rpc 1.11.0 sends no `effort-switch` events, so brij refuses at once
(`katy-version`) rather than wait forever. brij frees the picker itself when katy can't say how a switch ended: katy:rpc
stopping mid-switch (`katy-gone`), or no word within 15 minutes (`timeout`, `switchTimeoutMs`); katy's thread says how far
it got. On a branch no effort records to (a feat branch, a detached HEAD), the bar says "no effort" with the real branch,
no effort has the ●, and Focus on the hero is offered; `from` is sent only when it is an effort or the hero. brij sends the hero to katy as the name that katy knows, by its katy-rpc version: `hero` from 1.26.22 on, `main` before (`to`, `from`, a new thread's `effort`, find work's `effort`), and reads either in what katy sends (`mode`, an `effort-switch`'s `to` and `from`, `newByEffort`), keying it `hero` itself. A switch katy runs
without brij (katy's session's `katy:effort`, or one under way when brij restarted) shows as Switching too, from
`katy:efforts`' `switching`. A failed switch puts the picker back on katy's effort.

The conversation crosses machines through katy: brij asks katy to restore it from the pilot's state ref when it starts
(`katy:restore-state`) and to save it after brij's writes (`katy:save-state`); brij has no state-ref code of its own.
Its first start moves the earlier bridge's chat into katy's conversation, once: `.nosedive/local/bridge-chat.json` and
the state ref's `bridge-chat.json` and older `chat/messages.json` (read through `katy:state-file`), merged by message,
the bridge's ids turned into uuids that are the same on every machine, its images copied into katy's, imported with
`katy:import` (what the bridge's session heard stays heard; the rest reaches the next katy), and katy's next save drops
the old paths from the ref. `.nosedive/local/brij/migrated.json` records it.

**Previews** (a control in brij to restart a preview, and a banner that collapses): brij run from a checkout of nosedive-brij (`node lib/brij/serve-main.ts`), not
the hero's cape build, is a preview: a banner says "Preview <branch> <sha>" and which pin it stands in for, and its version
and updates are the checkout's own (a "Preview update" when the checkout moves), never "restart to update" from the hero's
pin. The preview and update lines each collapse to one line, kept collapsed in this browser until a newer commit or update
comes; the update line's **Ask Katy to restart** sends Katy a message asking Katy to restart brij on the same port (the
one brij listens on, even when the page comes through a forwarded port) and token, so the open page just reloads.

**Restart notices** (a teammate learns when the hero's trunk moves katy or brij): brij compares the katy and brij
commits the hero's trunk pins (the root's `.cape` links on `origin/<trunk>`, origin/HEAD's branch, else `main`) with the
ones running: brij's own build as it started, and the newest katy build when its katy:rpc said ready. It fetches the
trunk in the background 30 s after it starts and then every 10 minutes (no prompt for credentials; offline, it compares
what it has), never on a request. When a pin differs and the running commit doesn't already contain it, a banner says
which cape moved (`katy 0977b80..edec71c (12 commits)`, the count when the cape's clone has both), that the other is
current, and the steps that get it, only those still needed: `git pull` (while the checkout's own pin is behind; it
names the branch when the checkout isn't on the trunk), `npx -y nosedive@dev seed` (while the newest build is behind),
then `npx -y nosedive@dev brij:restart`, which starts its katy:rpc again; **Ask Katy to restart** asks Katy to do them.
**Dismiss** hides it in this browser until a pin moves again. A preview brij is not compared (it runs a checkout, not a
pin); its katy still is.

The header (the word "bridge" became an icon reminiscent of a spaceship's bridge that opens its
own view in the left frame, and the name of the hero katy ships from follows Brij and opens `/hero`) reads
`[bridge icon] Brij · <hero name> … [Ship/Tidy/Rest] [katy●]`:

- **The bridge icon** (an inline SVG in `currentColor`: a viewscreen arc over a curved console, behind the captain's chair)
  and "Brij" are one button, "Brij home", that opens **`/brij`** in the left frame (on a phone, the word drops and it opens
  the sheet; `/home` and `/bridge` redirect to it). `/brij` is the pilot's view of where things stand. First, **Waiting on
  you**, with a count, each row linked: the open Decides across all efforts (each opening its thread in the chat); the
  **diffs to review**, every difit running for one of the hero's worktrees (each opening in the left frame); and the
  **brij PRs to preview**, those katy's agents are on in brij's own repo (and, when this brij runs from a checkout of a
  branch, which one). Then their presence and since when, the focused effort with its PR, the agents busy and idle with
  each busy one's feat, and the open PRs (`katy:pr --list`), grouped under the hero's heading first, then each repo's by
  name (rows with no repo last): one line per PR on one grid, its conventional-commit prefix as a muted tag (`fix(upload)`,
  `feat(api)!`), its title cut off with an ellipsis (the full title as a tooltip only when cut off), a trailing work item
  (`#4211`) as muted text (linked on Azure DevOps), its number as the link (`PR` when the URL gives none; the full title
  as its tooltip and name, for keyboard and touch) and its state. It reloads its content in place every 30 s
  while visible. With no katy it says katy is not here and shows only what brij reads itself: the diffs, the checkout's
  branch and its worktrees. Nothing in katy names a worktree's difit yet, so brij finds them itself: each difit process
  this user runs, its working directory and the loopback port it listens on, from `/proc` (Linux only; elsewhere `/brij`
  says so). A `--difit <url>` on `katy:agent` would be the portable source.
- **The hero name**, the root `name` of the hero katy ships from (else the hero brij serves), links to **`/hero`**, the
  team's view of the hero, read from its files (no katy needed): the root's name, title and gist; its effort roots, each
  with its branch, PR and lead (`meta.lead`; else an older `meta.pilots` list, or the deprecated `meta.pilot`); the implementation repos in `.nosedive/repos` and
  the capes the root wears with their ref and commit; the `pilot` docs; the hero's `KATY.md`, rendered as the reader
  renders it; and the newest `katy:assessment` quality report, when there is one. On a phone the name moves to the sheet's
  top line.
- **Three columns** (`1fr auto 1fr`, the sides allowed to shrink so the middle stays centred on the page): the left holds
  the bridge icon, Brij and the hero name; the centre holds the **mounted page's title**; the right holds the connection
  note, presence, Focus and Katy. Each side clips with an ellipsis before it reaches the centre, the centre at about 40
  characters, and the coloured bottom border is kept. On a phone the centre folds away and the title moves to the sheet's
  top line, after the hero name.
- **Disconnected**, brij says so in one full-width red strip above the header, which keeps its one row: "disconnected:
  commands won't be heard", why, the reconnect countdown and attempt on one line (truncated on a narrow window, the full
  text its tooltip), and **Retry now** at its end. It is an alert; the countdown isn't read out each second, and Retry
  keeps focus while it ticks. The strip clears once brij is back.

- **katy's status** is a dot on the Katy button: green listening, amber busy or starting, red stale or brij disconnected,
  grey with no katy session. The session in full (harness, session, since when) is the button's tooltip and label, and
  `/katy`'s top line; there is no session pill.

**PR watches** on `/katy`, under the agent pool (nosedive-katy#247, from a katy with katy-rpc 1.27.0; with an older katy,
or none, the section is left out): the PR comment threads katy watches on GitHub and Azure DevOps, each of whose new
replies katy turns into an item in one of its threads. Each row shows the PR (`owner/repo#42`, or `project/repo!7` on
Azure DevOps) linked to its comment thread, the comment thread (`review r<id>`, `comment <id>`, `thread <id>` or `whole
PR`), the katy thread its replies go to, who was asked, when katy last checked and how many replies it found, when it
expires, the last check's error (gh or az logged out), and Drop. Above them, an add form: paste a PR's or comment
thread's URL and pick the open katy thread its replies go to. Both go through brij's page (`/api/pr-watch`,
`/api/pr-unwatch`, page-only, as Hire is) to `katy:watch-pr` over brij's rpc; katy reads the PR once to add it and says
why it can't (gh or az logged out, a closed PR, no such thread), which shows under the form. katy keeps and polls the
watches in its rpc; brij keeps nothing of them.

**Brains** on `/katy`, under the agent pool: katy's local brains as `katy:status` lists them (its `brains`, brains keyed
by effort id), the current one first, then each parked effort's by last change. Each row shows the effort's name (or
"main"), a **current**, **leftover** or **orphaned** tag (a leftover is a copy under its effort's old name, kept beside
the effort's own brain, so it shares the effort's name; an orphan's effort no longer exists, so it shows the folder katy
kept it under; neither is ever hidden), when it last changed and its size. A brain an older katy parked by name is listed
under its effort's id like any other (`legacy`), so its link holds once katy moves it. Clicking one opens it read-only at
`/katy/brain/<key>`, rendered as the reader renders a doc, from `katy:brain` (rpc params `{ brain }`): brij never reads a
brain file itself, and a key katy doesn't know is a 404. A katy whose `katy:status` has no `brains` gets a short note
that it needs a newer katy, one that couldn't read them (`brainsError`) says why; with no katy the section is left out.

The header's three-way switch sets the pilot's presence, which katy holds (katy-rpc 1.9.0, `katy:presence`; an
away-from-keyboard toggle with a third state that winds katy's team down): three states named for what
katy's team does (katy#154), stored as before as `here`, `away` and `stop`:

- **Ship** (`here`, a green rocket): the pilot is watching; the team builds and lands, and approvals come to them; katy
  serves Decides one at a time.
- **Tidy** (`away`, a blue sparkle; set by hand, by the pilot's AFK timer, or by End of day's Wrap up for me): the pilot
  isn't watching (they may be elsewhere, even at the keyboard in another app); the team does only low-risk work
  (reviews and checks, rebases, tests, docs, flaky-test fixes and cleanup), nothing that needs the pilot's word and no
  new risky builds, and its asks still come here and wait; a blue banner. Any interaction with brij means they're back
  and ready to see approvals, so it returns to Ship (auto-return, below), except a Tidy set by Wrap up for me, which
  keeps the working day. On a touch screen each state is a 44 px target.
- **Rest** (`stop`, a purple moon): katy winds its team down: it starts no subagents and makes no pushes, merges, lands
  or PRs, and its publishing commands refuse with `stopped`; a purple banner until the pilot leaves it.

Each state is an icon with its own colour and shape (colour is never the only cue), a tooltip with its name and one-line
meaning, and an `aria-label`; the chosen one is filled with its colour. The names and meanings are katy's (`labels` on
the presence, when katy sends them); with a katy that sends no presence labels, the switch uses its own Ship / Tidy / Rest, whose
meanings promise no more than such a katy does: its away rules aren't low-risk only, so the built-in Tidy meaning and
banner say katy carries on within the pilot's rules; only katy's own labels say low-risk only. The colours meet WCAG AA in both themes: each icon and the filled state's
icon against its background at 5:1 or more. It is page-only (`/api/presence` with the
approver key), and follows katy's `presence` event. katy's messages carry their kind (`katy:say`/`katy:ask --kind`):
Decide, Look or FYI chips; the **Decide** view lists threads with an open Decide (a question not answered yet, or a
message of kind decide with no answer of the pilot's after it), from the state's `decisions`.

**Rest winds down** (katy-rpc 1.26.37): while resting, katy reports its wind-down on the pilot's presence (`windDown`,
sent with each `presence` event as it moves). The Rest button then reads **Winding down…** beside its moon while running subagents
stop at a safe point and report, then **Safe to switch** once nothing runs (green: safe to close this harness chat or
start a new one); either way a click on it, or the link in the purple banner, opens katy's Winding down thread, where the
reports and the new-chat steps are. Leaving Rest (Ship or Tidy) clears both. With an older katy (no `windDown`), Rest
looks and behaves as before.

Presence is the pilot's: **Tidy** means the pilot isn't watching brij, and katy's team carries on with low-risk work
without blocking on them. The Tidy banner says so from their side: "Tidy. katy's team does only low-risk work and never
blocks on you: M decisions waiting" (it counts no PRs: Tidy's low-risk work merges nothing). With a katy that
sends no presence labels it says "katy carries on within your rules and never blocks on you: N PRs for you so far, M decisions
waiting" instead (N: katy's Look messages since that began). **Find work in Tidy** (when katy's find-work answer carries `auto`): katy
answers `auto` and starts low-risk work in the idle slots itself, noting each start in the thread; brij passes `auto` on
and says so ("Katy is filling N idle slots … with low-risk work itself"), with no proposal to approve. In Ship katy
proposes and nothing starts until the pilot approves, as before. On /katy, an agent whose approval card has waited over 2 minutes shows
**blocked** (when katy's roster carries `blocked`): its card waits for the pilot, and in Tidy katy fills a free slot meanwhile.
**Auto-return** (the pilot's return is detected from their own clicks and typing): every write from brij's page carries its approver key, and while the pilot is away, their own action
there (a send, an answer, a button, a retract, a close or reopen) brings them back first (`katy:presence here --auto`,
`by: auto`). Typing counts too: while the pilot types in the composer or a reply box, the page sends `/api/active` (page-only, the
first keystroke at once, then at most every 10 s), which katy (1.13.0, `presence --active`) logs for its idle timer and
which brings an away pilot back. Opening a thread (seen), focusing, scrolling and reading do not, nor does a token-only
caller; Rest never clears on its own. brij leaves the away-to-here decision to katy (`--auto`, only away to here), sent
only to a katy of 1.13.0 or later. The **idle timer** is katy's (katy-rpc 1.13.0: the pilot's `.nosedive/local/KATY.md`, `- **Take over after**: 5m`,
`- **Warn before**: 1m`): its clock runs in brij's katy:rpc, whose warning thread "You look away: in 1 min I'll carry
on with the work" (katy-rpc 1.26.4; "start shipping" before) brij shows with its +15 min, +1 h and Not today buttons.

brij starts katy:rpc through the nosedive it runs in (else `nosedive` on the PATH, or `BRIJ_KATY_RPC`, a JSON list of
the command and its args), in a process group of its own with `KATY_APP_PID` set to brij's pid. Stopping (brij:stop,
SIGTERM, SIGINT, SIGHUP) ends its stdin, then signals the whole group after 8 s (what's in flight, such as a state
save's push, finishes first; brij:stop waits 10 s), so a launcher's layers (`npx` runs node, then `sh -c`, then katy)
leave no rpc behind; a second signal signals it at once. Windows has no process groups to signal: there brij signals
only the child it started, and relies on katy ending an rpc whose app (`KATY_APP_PID`) is gone (katy-rpc 1.26.2).
Refused `rpc-running` (an earlier brij's rpc still holds the slot), brij tries again after 1, 2, 4, then every 5 s,
for a minute; held longer, brij says refused and tries every 30 s. Its tests run katy from the
`nosedive-katy` dev dependency (katy's main, katy-rpc 1.13.0: the effort switchover since KnowBoss/nosedive-katy#39,
auto-return and the idle timer since #46).

Brij keeps its token, `serve.json`, `migrated.json` and its UI state (`ui.json`: per device, the layout, drafts and
when threads were last seen; the browser keeps a copy) in the hero's `.nosedive/local/brij/` (gitignored), never in the
pilot's state. The port is fixed
per hero: `--port`, else `brij.port` in `.nosedive/local/config.yaml` or `.nosedive/config.yaml`, else one derived from
the hero's id.

## A cape's page under brij

A cape that has a page of its own can mount it here: it provides a `brij-mount` action printing one JSON line,
`{"version":1,"path":"/dash","module":"<file in the cape>","title":"Dash"}`. brij finds the hero's worn capes that
provide it (from `.nosedive/capes/manifest.json`), refuses a `version` it doesn't know or a path it can't give (its own,
or another cape's), loads `module` from the **installed revision** (the build's commit, extracted from the cape's
checkout into `.nosedive/local/brij/mounts/`, never a working tree), and serves the path and everything under it in its
own process, behind its own token, framable by brij's page only. `/brij` lists each cape's page, or why it was refused.
brij hands the module a **narrowed request** (method, path under the mount, query, parsed body and `content-type`,
`accept` and `x-page-key`: no cookie, no `Authorization`, no token), requires the **page key** on every write, refuses a
write while katy's presence is Rest (stop), and sets the CSP and frame headers itself.

The mounted module's `header(ctx)` gives the header's centre: the page's title linking to its path (a muted "No dash"
when the cape has no current one), read when brij starts, after a save from the page, when the window regains focus and
when the pilot's date changes, never on a timer. The contract, with its version, is in
[the mount memo](kb/01a2656f-be27-7a52-b930-59d5c698650b.md). Chips for the other columns are later.

## Develop

```sh
npm install
npm test
npm run core-types  # a plain clone only: clones KnowBoss/nosedive-core into ../nosedive-core and builds it
npm run typecheck   # needs a built nosedive-core beside this checkout (../nosedive-core or ../core)
node lib/brij/serve-main.ts --port 0   # brij:serve --foreground from this checkout, run in a hero
```

### Test by hand: a scratch hero with fixture threads

To try a change against many threads (search, Sweep, scrolling, rendering), make a scratch hero instead of
hand-rolling one, and serve this checkout's brij on it:

```sh
npm run fixture -- --threads 300 --messages 10 --efforts 4 --questions 20 --seed 7
```

It prints one line of JSON: `hero` (the scratch hero), `serve` (the command that runs brij on it, on a free `port`, with
the scratch's own `NOSEDIVE_USER_DIR` and katy), `clean` (the command that removes it all) and `digest` (what the seed
and flags made). The JSON escapes the quotes inside `serve`, so take it out with `jq -r` rather than copying it from the
line, run it, and open the `url` it prints; stop it with Ctrl+C, then run `clean` (also from `jq -r .clean`):

```sh
npm run --silent fixture -- --threads 300 --seed 7 > fixture.json
jq -r .serve fixture.json   # run the command this prints
```

| Flag | Default | What it adds |
| --- | --- | --- |
| `--threads <n>` | 20 | Threads, the pilot's and katy's messages in turn |
| `--messages <n>` | 4 | Messages per thread |
| `--long <n>` | 0 | One more thread, "A very long thread", of `n` messages |
| `--titled <n>` | 0 | Threads katy starts with a title |
| `--questions <n>` | 0 | Threads ending with katy's question: three options with hints, one recommended |
| `--parked <n>` | 0 | Threads the pilot parked (needs katy-rpc 1.26.68; see `--katy`) |
| `--special <n>` | 0 | Threads of markdown, HTML, code fences, emoji, other scripts, long words, quotes and paths |
| `--efforts <n>` | 1 | Spreads the threads over the hero and `n - 1` efforts |
| `--seed <n>` | 1 | The same seed and flags make the same conversation, times included |
| `--into <dir>` | a new temp dir | A missing or empty dir outside any git checkout |
| `--katy <dir>` | the hero's katy cape, else brij's pinned katy | A checkout of nosedive-katy to write and serve with |

It never writes into a real hero: only into a new temp dir, or `--into` a missing or empty dir that no git checkout
holds. 3,000 messages take about 45 s; past 5,000 it warns on stderr before it writes. It refuses a flag it doesn't
take. In a hero that wears brij, `nosedive brij:fixture` takes the same flags.

`--parked` needs a newer katy than the one brij pins: the pinned `nosedive-katy` speaks katy-rpc 1.26.35, and parking
came in 1.26.68, so with it `--parked` is refused (`unsupported`). Give `--katy <a checkout of nosedive-katy main>`.
