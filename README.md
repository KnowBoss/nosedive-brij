# [nosedive-brij](kb/01a25ba0-ea7a-710b-825b-db3b94cdf99a.md)

Brij is the pilot's local web app for a [nosedive](https://nosedive.dev) hero: a token-guarded page on localhost where
the pilot talks with [katy](https://github.com/KnowBoss/nosedive-katy), the hero's orchestration agent, answers its
questions and approval cards, and sees its agents, PRs and diffs in a left frame. It is a nosedive cape; it runs without
katy, and a katy in hook mode talks to the pilot through it.

![Brij: katy's agents on the left, the chat with an open Decide on the right](docs/screenshots/brij.png)

## Why brij

- **Every question in one threaded place.** Katy's questions and updates, from all the work its agents do, land in
  threads grouped by effort, each Decide with its options and Katy's recommended one, so you answer with a click
  instead of scrolling a terminal; `/brij` lists every Decide waiting on you, across efforts.
- **Permission prompts as cards.** With katy's permission hook installed, a prompt the harness (Claude Code) raises,
  for the main session or any subagent, shows as a card you Approve or Deny, often with Katy's own advisory
  recommendation and reason. It routes prompts; it is not a security boundary (the harness's `deny` rules are).
- **Presence that sets the team's pace.** Ship (you're watching: build and land), Tidy (you're away: asks wait for
  you, and a katy that sends its presence labels keeps its team to low-risk work; an older one carries on within your
  rules) or Rest (wind down: no new agents, pushes, merges or PRs); acting on the page brings you back from Tidy to Ship.
- **Your agents and their PRs at a glance.** `/katy` shows who is busy, in which worktree, with which PR, and the PR
  comment threads Katy watches for replies (with a katy at katy-rpc 1.27.0 or later); `/brij` shows the open PRs by
  repo and the diffs waiting for review.
- **A browser tab, not a terminal.** It works in a narrow window too, and a message you send
  while no katy runs waits for the next one.

## Quick start

In a hero, register this repo under the name `brij` (so its actions read `brij:<action>`), wear it, and serve it:

```sh
nosedive crud core:repo "Brij, the pilot's local web app" --name brij --meta:remotes.origin https://github.com/KnowBoss/nosedive-brij.git
nosedive pass --attach-cape brij --ref main
nosedive brij:serve
```

`brij:serve` prints one line of JSON with the `url` to open (it carries the token). For the chat, the hero wears the
[katy](https://github.com/KnowBoss/nosedive-katy) cape too; for approval cards, run `katy:hook install`.

## A typical flow

The pilot picks Katy's recommendation on an open Decide, Katy answers in the same thread, and the pilot opens `/katy`
down to the PR watches (13 s, no sound; the picture links to the clip, a webm that GitHub opens on its own page):

[![The flow: pick a Decide's option, Katy answers, open /katy and its PR watches](docs/screenshots/flow.png)](docs/screenshots/flow.webm)

## The main screens

**The page**: the left frame (`/brij`, `/katy`, `/hero`, a Markdown reader at `/read/<path>`, or any URL) and the chat,
**Comms with katy**, with its Threads picker, search and Sweep. The header holds the pilot's presence (Ship, Tidy,
Rest), Katy's Focus (the effort the main checkout is on) and the Katy button.

**`/brij`, Brij home**: what waits on the pilot (Decides, diffs to review, brij PRs to preview), their presence, the
focus and its PR, the busy agents, and the open PRs grouped by repo:

![/brij, where things stand](docs/screenshots/home.png)

**`/katy`**: "Katy is listening" (or busy, gone quiet, away) with katy's session beside it, then four sections:
**Team**, the agent pool (Hire, Fire, Find work for idle agents); **Preferences**, under Approval cards whether Katy
reviews them (a toggle; with a katy at katy-rpc 1.28.12 or later) and how long a card waits (with a katy at katy-rpc
1.28.19 or later), and under This browser a sound on each new card (off by default) and browser notifications; **PR
watches**, the PR comment threads Katy watches (add one by its URL, Drop one; with a katy at katy-rpc 1.27.0 or later);
and Katy's **Brains**. Each section collapses to a one-line summary (Team's shows while it is open too) and moves up or
down by its ↑/↓ buttons, Alt+↑/↓ on its heading, or its grip. This browser keeps the layout for each brij port (one
per hero); Preferences starts shut, and Reset layout puts that back:

![/katy: the agent pool and the PR watches](docs/screenshots/katy.png)

**`/hero`**: the team's view of the hero, read from its files: its efforts with their branch, PR and lead, its repos,
its capes with where each pin is (at main, N behind, or off main), its pilots and KATY.md.

**Helm** (opt-in: `brij.helm: true` in `.nosedive/local/config.yaml`, then `brij:helm --login`): brij dials the relay at
helm.nosedive.dev, and the pilot opens it from their helm page, end to end encrypted, after GitHub login and this brij's
TOTP once per device. The header's Helm item shows the link and the paired devices, and the TOTP secret as a QR code on
this machine only.

How each of these behaves (threads and cards, approval cards and Katy's recommendation, Sweep and parked threads,
search, Focus and switching, presence and auto-return, previews and restart notices, what brij keeps on disk) is in
[How brij works](kb/01a28669-ed73-7af8-8dde-ea9e485baaf4.md).

## Commands

Every command prints one line of JSON: `{"ok":true,...}`, or `{"ok":false,"error","code","status"}` with exit code 1.

| Command | What it does |
| --- | --- |
| [`brij:serve [--port <n>] [--foreground]`](kb/01a25ba1-16dd-712e-a1a5-04b603b6699f.md) | Starts brij (detached, or in this process with `--foreground`) and prints its `url`; one already running is left alone and named |
| [`brij:stop`](kb/01a25ba1-29dd-73a6-83bc-79fc700db339.md) | Stops the hero's brij |
| [`brij:restart [--checkout <dir>] [--port <n>] [--dry-run] [--pilot]`](kb/01a26577-b13f-74d9-80f3-7d4157a8e0c6.md) | Stops brij and its `katy:rpc`, and starts them again on the same port and token; in Rest it only starts a brij that is down, unless the pilot asked (`--pilot`) |
| [`brij:status`](kb/01a25ba1-2c9e-7b78-aead-6659a6de998d.md) | Whether brij runs, and its link |
| [`brij:helm --login`, `--status`, `--revoke <device>`](kb/01a29a09-c024-7290-962b-cfa1b6a2a3ed.md) | Opens this brij from anywhere through helm (opt-in, `brij.helm: true`): signs it in to the relay, says how its link stands and which devices are paired, and revokes them |
| [`brij:fixture [...]`](kb/01a2845b-019c-785e-948f-b3329046c33a.md) | Makes a scratch hero full of invented threads, and prints the command that serves brij on it |

A cape can mount a page of its own under brij: the contract is [the mount memo](kb/01a2656f-be27-7a52-b930-59d5c698650b.md).

## Develop

```sh
npm install
npm test
npm run core-types  # a plain clone only: clones KnowBoss/nosedive-core into ../nosedive-core and builds it
npm run typecheck   # needs a built nosedive-core beside this checkout (../nosedive-core or ../core)
node lib/brij/serve-main.ts --port 0   # brij:serve --foreground from this checkout, run in a hero
```

**A test's temp dir** comes from `tempDir(prefix, t)` in [lib/brij/test-hero.ts](lib/brij/test-hero.ts) (`makeHero()`
uses it): it goes when the test `t` ends, passed or failed, and whatever is left goes when the test process exits. CI
runs `npm test` in an empty temp dir and fails if anything is left in it.

**Try a change against many threads** with a scratch hero ([`brij:fixture`](kb/01a2845b-019c-785e-948f-b3329046c33a.md)
has every flag). It never writes into a real hero; it prints `serve` and `clean` commands, so take them out with `jq -r`:

```sh
npm run --silent fixture -- --threads 300 --questions 20 --efforts 4 --seed 7 > fixture.json
jq -r .serve fixture.json   # run the command this prints and open its url; after Ctrl+C, run what jq -r .clean prints
```

**The README's pictures** come from [scripts/screenshots.ts](scripts/screenshots.ts), against a checkout of a demo hero
such as [nosedive-demo-hero](https://github.com/KnowBoss/nosedive-demo-hero), with an invented conversation and a `gh`
stand-in, so no real GitHub is asked:

```sh
npm run screenshots -- <demo hero checkout> [--katy <nosedive-katy checkout>] [--clip]
```

`--katy` takes a katy with PR watches (katy-rpc 1.27.0 or later) for `/katy`'s; `--clip` also records `flow.webm` and its poster
through ffmpeg with libvpx-vp9.
