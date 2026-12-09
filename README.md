# [nosedive-brij](kb/01a25ba0-ea7a-710b-825b-db3b94cdf99a.md)

Brij is the pilot's local web app for a [nosedive](https://nosedive.dev) hero: a token-guarded page on localhost with
the chat with katy, approval cards, a left frame (katy's agent pool, the worktrees overview, a Markdown reader, any URL)
and a header saying "Brij". It is a nosedive cape, split out of team-nosedive's local `bridge` cape with its behaviour
kept; it works without katy, and a katy in hook mode talks to the pilot through it, over katy's commands.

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
| `brij:status` | Whether brij runs, and its link |

The reader (`/read/<path>`) renders a hero `.md` with marked, DOMPurify and mermaid, the cape's own pinned npm
packages (marked 18.4.0, MIT; DOMPurify 3.5.1, used under Apache-2.0; mermaid 12.4.1, MIT), installed when the cape is
built and served by brij at `/vendor/…`, never from a CDN.

Brij keeps its token, `serve.json` and UI state in the hero's `.nosedive/local/brij/` (gitignored). The port is fixed
per hero: `--port`, else `brij.port` in `.nosedive/local/config.yaml` or `.nosedive/config.yaml`, else one derived from
the hero's id.

## Develop

```sh
npm install
npm test
npm run core-types  # a plain clone only: clones KnowBoss/nosedive-core into ../nosedive-core and builds it
npm run typecheck   # needs a built nosedive-core beside this checkout (../nosedive-core or ../core)
node lib/brij/serve-main.ts --port 0   # brij:serve --foreground from this checkout, run in a hero
```
