// brij:serve's page, ported from the earlier bridge cape with its behaviour kept: one static HTML document, inline
// CSS and JS, no build step and no dependencies: a header, a left frame and the chat in a right-hand panel. The client builds its DOM with createElement (text, never HTML).
// Kept as String.raw so the client's regexes stay as written; the client avoids backticks and "${".

import { NEW_EFFORT, PARKED_SWEEP_WEIGHT, SWEEP_MAX, TITLE_MAX } from "./chat.ts";
import { AGENT_NAME, findWorkWhy, prLabel, repoName, rosterFull, suggestName, type Pool, type PoolAgent, type PoolDoc, type PoolJob, type PoolTask } from "./agents.ts";
import { brainHref, brainLabel, type BrainRow, type Brains, LEFTOVER_TITLE, ORPHANED_TITLE, size } from "./brains.ts";
import { THREAD_NAME } from "./thread-name.ts";
import { NO_THREAD_YET, type ThreadChoice, threadLabel, type WatchRow, type Watches, watchLabel, watchThreadName } from "./watches.ts";
import { type ApprovalReview, reviewPref } from "./approval-review.ts";
import { alertPrefs, type ApproveWait, waitPref } from "./card-alerts.ts";
import { KATY_LAYOUT_CSS, KATY_LAYOUT_JS, KATY_LAYOUT_NOSCRIPT, KATY_PANES, katyPanes, orEmpty, prefsSection, sumAttrs } from "./katy-layout.ts";
import { JOBS_CSS, JOBS_JS, type Jobs, jobsSection } from "./jobs.ts";
import { PROVIDER_CSS, PROVIDER_JS } from "./provider.ts";

/**
 * The presence switch (Ship, Tidy, Rest): drawn by brij's page into the box /katy mounts (brijPresenceMount), styled by
 * /katy's CSS. On /katy each button shows its name beside its icon (data-name), but while Rest winds down, when its words say.
 */
const PRESENCE_CSS = String.raw`
#presence{display:inline-flex;border:1px solid var(--line);border-radius:999px;overflow:hidden;margin-left:auto}#presence:empty{display:none}
#presence button{display:inline-flex;gap:5px;align-items:center;border:0;border-radius:0;padding:3px 9px;background:none;font-size:12px;color:var(--mute)}#presence button+button{border-left:1px solid var(--line)}#presence button svg{display:block;flex:none}#presence button:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
@media (pointer:coarse){#presence button{min-width:44px;min-height:44px;justify-content:center}}
#presence button.here{color:var(--ok)}#presence button.away{color:var(--accent)}#presence button.stop{color:var(--rest)}
#presence button.on.here{background:var(--ok);color:var(--on)}#presence button.on.away{background:var(--accent);color:var(--on)}#presence button.on.stop{background:var(--rest);color:var(--on);font-weight:700}#presence button.on.stop.safe{background:var(--ok)}
#presence button:not([data-wind-down])::after{content:attr(data-name)}
`;

const CSS = String.raw`
:root{--bg:#f7f7f5;--panel:#fff;--ink:#1d1f23;--mute:#666b75;--line:#e3e3df;--accent:#2a63cc;--ok:#17703d;--warn:#8a5a00;--bad:#c53030;--chip:#eef0f3;--mine:#e6f0ff;--new:#b33c00;--rest:#6b46c1;--on:#fff;color-scheme:light}
@media (prefers-color-scheme:dark){:root{--bg:#111316;--panel:#191c21;--ink:#e4e6ea;--mute:#9aa1ad;--line:#2a2e35;--accent:#6ea0ff;--ok:#3fbf73;--warn:#e0a640;--bad:#f06a6a;--chip:#252a31;--mine:#1f2b44;--new:#ff8a50;--rest:#b197fc;--on:#111316;color-scheme:dark}}
*{box-sizing:border-box}
html,body{height:100%}
body{margin:0;display:flex;flex-direction:column;background:var(--bg);color:var(--ink);font:14px/1.45 system-ui,-apple-system,Segoe UI,sans-serif}
header{display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);gap:12px;align-items:center;padding:8px 16px;background:var(--panel);border-bottom:1px solid var(--line)}
header{border-bottom-width:3px}header.ok{border-bottom-color:var(--ok)}header.warn{border-bottom-color:var(--warn)}header.bad{border-bottom-color:var(--bad)}
header .brand{font-weight:700;letter-spacing:.02em}
#home{display:inline-flex;gap:6px;align-items:center;padding:2px 6px;margin-left:-6px;border:0;border-radius:7px;background:none;color:var(--ink);font:inherit;cursor:pointer}#home:hover{color:var(--accent)}#home svg{display:block;flex:none}
#home:focus-visible,#heroname:focus-visible,#lefthero:focus-visible,#leftkaty:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
header .sep{color:var(--mute);margin:0 -6px}#heroname{min-width:0;max-width:28ch;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--ink);font-weight:600;text-decoration:none}#heroname:hover{color:var(--accent);text-decoration:underline}header .spacer{flex:1 1 0;min-width:0}
/* Three columns (1fr auto 1fr, each side allowed to shrink to nothing so the middle stays centred on the page): brand and hero left, the mounted page's title centre, presence, Focus and Katy right. Each side clips before it reaches the centre. */
.hside{display:flex;gap:12px;align-items:center;min-width:0;grid-row:1}#hl{grid-column:1;overflow:hidden}#hr{grid-column:3;justify-content:flex-end}
#hr>*{flex:none}#hr #conn{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}#hr #focuswrap{flex:0 1 auto;min-width:0}#hr #focus{min-width:0}
#dashtitle{grid-column:2;grid-row:1;max-width:40ch;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:center;font-weight:600;color:var(--ink);text-decoration:none}#dashtitle:empty{display:block;width:0}#dashtitle:hover{color:var(--accent);text-decoration:underline}#dashtitle.muted{color:var(--mute);font-weight:400}#dashtitle:focus-visible,#leftdash:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
#leftdash{display:none}#leftdash:empty{display:none!important}@media (pointer:coarse){#dashtitle:not(:empty){display:inline-flex;align-items:center;min-height:44px}}
.focuswrap{position:relative;flex:none;display:inline-flex}.focuswrap[hidden]{display:none}#focus{display:inline-flex;gap:5px;align-items:center;max-width:24ch;padding:3px 10px;border-radius:999px;font-size:12.5px;color:var(--ink)}#focus svg{flex:none;color:var(--accent)}#focus.none svg{color:var(--mute)}#focus .helper{flex:none;font-size:13px;line-height:1}#focus .helper[hidden]{display:none}#focus .fname{font-weight:600;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}#focus:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
#focuspop .checkoutbox .acts{justify-content:flex-end}#focuspop .checkoutbox .acts.armed{padding-top:8px;border-top:1px dashed var(--warn)}#focuspop .checkoutbox .confirm{text-align:right;color:var(--warn)}
#focuspop button.closeiter{flex:none}#focuspop .closeiterbox fieldset{border:0;margin:0;padding:0;display:flex;flex-direction:column;gap:2px;min-width:0}#focuspop .closeiterbox legend{padding:0 0 2px;font-size:12px;font-weight:600;color:var(--mute)}#focuspop .closeiterbox label.opt{display:flex;gap:8px;align-items:flex-start;padding:4px 6px;border-radius:6px;font-size:13px;cursor:pointer}#focuspop .closeiterbox label.opt:hover{background:var(--chip)}#focuspop .closeiterbox label.opt input{margin:3px 0 0;accent-color:var(--accent)}#focuspop .closeiterbox label.opt:focus-within{outline:2px solid var(--accent);outline-offset:-2px}@media (pointer:coarse){#focuspop .closeiterbox label.opt{min-height:44px;align-items:center}#focuspop .closeiterbox label.opt input{margin:0}}
.focusnew{display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding-top:8px;border-top:1px solid var(--line)}.focusnew input{flex:1 1 14em;min-width:0;font:inherit;font-size:13px;padding:5px 8px;border-radius:6px;border:1px solid var(--line);background:var(--bg);color:var(--ink)}.focusnew .mute{flex-basis:100%;font-size:12px}@media (max-width:900px){.focusnew input{font-size:16px}}
.focuspop{position:absolute;right:0;top:calc(100% + 6px);z-index:30;width:min(440px,calc(100vw - 16px));display:flex;flex-direction:column;gap:8px;padding:10px 12px;border:1px solid var(--line);border-radius:10px;background:var(--panel);box-shadow:0 6px 24px rgba(0,0,0,.18)}.focuspop[hidden]{display:none}#focuspop .where{white-space:normal}#focuspop .where .branch{max-width:100%}
@media (pointer:coarse){#focus{min-height:44px;min-width:44px;justify-content:center}}
@media (max-width:900px){#focus .fname{display:none}#focus{padding:3px 8px}.focuspop{position:fixed;left:8px;right:8px;top:56px;width:auto}}
#leftkaty{position:relative;flex:none}#leftkaty .dot{position:absolute;top:-4px;right:-4px;width:11px;height:11px;border:2px solid var(--panel)}#lefthero{display:none}
@media (pointer:coarse){#home{min-width:44px;min-height:44px;justify-content:center}#heroname{display:inline-flex;align-items:center;min-height:44px}#leftkaty{width:44px;height:44px}}
#presencenow{flex:none}#presencenow.here{color:var(--ok)}#presencenow.away{color:var(--accent)}#presencenow.stop{color:var(--rest)}#presencenow.stop.safe{color:var(--ok)}#presencenow:focus-visible{outline:2px solid var(--accent);outline-offset:2px}@media (pointer:coarse){#presencenow{width:44px;height:44px}}.bannerline.stopped button.link{margin-left:8px;background:none;border:0;color:inherit;text-decoration:underline;cursor:pointer;font:inherit;padding:0}
.bannerline.stopped{background:var(--rest);color:var(--on);margin:-8px -16px;padding:10px 16px;font-size:15px}.bannerline.away{color:var(--accent)}
.kind{display:inline-block;flex:none;font-size:11px;font-weight:700;border-radius:999px;padding:0 7px;margin-left:6px;vertical-align:1px;color:var(--on)}button.line .kind{margin-left:0}.kind.decide{background:var(--bad)}.kind.look{background:var(--accent)}.kind.fyi{background:var(--mute)}.kind.answered{background:none;color:var(--mute);font-weight:400;border:1px solid var(--line)}
.conn:empty{display:none}
#banner:empty{display:none}#banner{display:flex;flex-direction:column;gap:4px;padding:8px 16px;background:var(--panel);border-bottom:1px solid var(--line)}
.bannerline{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.bannerline>span{min-width:0;overflow-wrap:anywhere}.bannerline.new{color:var(--accent)}.bannerline.update{color:var(--warn)}.bannerline.preview{color:var(--ink)}.bannerline.preview b{color:var(--warn)}.bannerline button.fold{margin-left:auto}@media (pointer:coarse){.bannerline button{min-height:44px}}
.bannerline ul,.bannerline ol{margin:0;padding-left:20px;color:var(--mute);font-size:12px;flex-basis:100%}.bannerline ol{color:var(--ink);font-size:13px}
button.keep{border-color:var(--warn);color:var(--warn);font-variant-numeric:tabular-nums}
.thread.closing{border-style:dashed}
.checking{color:var(--warn);font-style:italic}
button.help{float:right;margin-left:6px;padding:0 7px;min-width:22px;line-height:18px;border-radius:999px;font-size:12px;font-weight:700}button.help:focus-visible{outline:2px solid var(--accent);outline-offset:2px}.headrow{display:flex;gap:6px;align-items:flex-start}.headrow>button.line.head{flex:1}.headrow>button.help{float:none;margin:0}.threadmountactions{display:inline-flex;gap:6px}.threadmountactions:empty{display:none}.threadmountactions button{padding:0 8px;line-height:20px;font-size:12px}.settled a{color:var(--accent)}@media (pointer:coarse){button.help{min-width:44px;min-height:44px}}@media (pointer:coarse){.threadmountactions button{min-width:44px;min-height:44px}}
.tmenuwrap{position:relative;display:inline-flex}
.tmenuwrap .menu{position:absolute;z-index:10;right:0;top:calc(100% + 4px);min-width:220px;padding:4px;border:1px solid var(--line);border-radius:8px;background:var(--panel);box-shadow:0 6px 24px rgba(0,0,0,.18);overflow-y:auto;overscroll-behavior:contain}
.tmenuwrap .menu.up{top:auto;bottom:calc(100% + 4px)}
.tmenuwrap .menu button{display:block;width:100%;text-align:left;border:0;border-radius:6px;padding:6px 8px;background:none;font-size:13px}
.tmenuwrap .menu button:hover,.tmenuwrap .menu button:focus{background:var(--chip);outline:none}
.tmenuwrap .menu .hint{display:block;font-size:12px;color:var(--mute);font-weight:400}.tmenuwrap .menu{max-width:min(320px,90vw)}.tmenuwrap .menu button.danger{color:var(--bad)}@media (pointer:coarse){.tmenuwrap .menu button{min-height:44px}}
#views .fold{margin-left:auto}
.thread.folded{padding:0;border-radius:8px}
.thread.asknew{border-color:var(--accent);box-shadow:0 0 0 1px var(--accent)}.asked{display:inline-block;font-size:11px;font-weight:700;color:var(--on);background:var(--warn);border-radius:999px;padding:0 7px;margin-bottom:4px}
button.line{display:flex;gap:8px;align-items:center;width:100%;min-width:0;padding:6px 10px;border:0;border-radius:8px;background:var(--panel);text-align:left}
button.line:hover{background:var(--chip)}
button.line.head{padding:2px 4px;margin:-2px 0 6px;background:transparent;font-weight:600}.featline{margin:-4px 4px 6px;font-size:12px;color:var(--mute)}.featline a{color:var(--accent)}button.line.head .gist{white-space:normal}button.line.head:hover{background:var(--chip)}form.rename{flex:1;display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:-2px 0 6px;min-width:0}form.rename input{flex:1 1 12em;min-width:0;font:inherit;font-weight:600;padding:2px 6px}@media (pointer:coarse){form.rename input,form.rename button{min-height:44px}}
button.line .gist{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.thread.folded>button.line{flex-wrap:wrap;row-gap:2px}.thread.folded>button.line .gist{flex:1 1 8em}
button.line .n,button.line time{font-size:12px;color:var(--mute);white-space:nowrap}button.line .new{font-size:11px;font-weight:700;color:var(--on);background:var(--accent);border-radius:999px;padding:0 6px}
button.small{padding:2px 8px;font-size:12px}
.conn{display:inline-flex;gap:8px;align-items:center;flex-wrap:wrap}
/* Lost brij: one full-width strip above the header, so the header keeps its row. One line: the message truncates, its full text the tooltip; Retry at its end. */
#connstrip{display:flex;gap:12px;align-items:center;padding:5px 16px;background:var(--bad);color:var(--on);font-size:13px}#connstrip[hidden]{display:none}
#conntext{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}#conntext b{margin-right:8px}
#connretry{flex:none;padding:2px 10px;border:1px solid currentColor;background:none;color:inherit;font-weight:600}#connretry:hover{background:rgba(255,255,255,.15)}#connretry:focus-visible{outline:2px solid var(--on);outline-offset:2px}@media (pointer:coarse){#connretry{min-height:44px}}
textarea.locked{border-style:dashed;border-color:var(--warn);background:var(--chip);cursor:default}textarea.locked:focus{outline:2px dashed var(--warn);outline-offset:1px}
#composer .box{position:relative}.newbelow{position:absolute;bottom:calc(100% + 8px);left:50%;transform:translateX(-50%);z-index:5;padding:4px 12px;border-radius:999px;border:1px solid var(--accent);background:var(--panel);color:var(--accent);font-size:12.5px;font-weight:600;cursor:pointer;box-shadow:0 2px 10px rgba(0,0,0,.15)}.newbelow[hidden],#composer .box:has(.cmds:not([hidden])) .newbelow{display:none}@media (pointer:coarse){.newbelow{min-height:44px;min-width:44px}}.cmds{position:absolute;left:0;right:0;bottom:100%;margin-bottom:6px;background:var(--panel);border:1px solid var(--line);border-radius:8px;box-shadow:0 4px 16px rgba(0,0,0,.12);padding:4px;max-height:40vh;overflow:auto;z-index:5}.cmds[hidden]{display:none}
.cmd{display:flex;gap:10px;align-items:baseline;padding:5px 8px;border-radius:6px;cursor:pointer}.cmd.on,.cmd:hover{background:var(--chip)}.cmd b{font:600 12.5px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;white-space:nowrap}.cmd span{font-size:12px;color:var(--mute);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}.cmds .err{padding:5px 8px;font-size:12.5px;color:var(--bad)}
.cool{font-size:12px;color:var(--warn)}.cool:empty{display:none}.cool b{font-variant-numeric:tabular-nums}
.state.draft{color:var(--warn)}.state.active{color:var(--ok)}.state.queued{color:var(--warn)}
.msg.queued{border-style:dotted;border-color:var(--warn)}
#efforts{display:flex;gap:6px;padding:10px 12px 0;flex-wrap:wrap}#efforts[hidden]{display:none}#efforts button{display:inline-flex;gap:6px;align-items:center}#efforts button.on{background:var(--accent);color:#fff;border-color:var(--accent)}#efforts .cur{font-size:9px;color:var(--accent)}#efforts button.on .cur{color:#fff}#efforts .badge{background:#d9480f;color:#fff;border-radius:9px;padding:0 6px;font-size:11px}#efforts button.switch{border-style:dashed}#efforts button.switch:disabled{opacity:.7;cursor:progress}#efforts .where{flex-basis:100%;font-size:12px;color:var(--muted,#666)}
#efforts .cur{display:inline-flex;align-items:center;flex:none;color:var(--accent);line-height:0}#efforts .cur svg{display:block}#efforts button.here{box-shadow:inset 0 0 0 1px var(--accent)}:is(#efforts,#focuspop) .where{display:flex;flex-wrap:wrap;gap:8px;align-items:center;font-size:12px;color:var(--mute)}:is(#efforts,#focuspop) .where .branch{display:inline-flex;gap:4px;align-items:center;padding:1px 8px;border-radius:999px;background:var(--chip);color:var(--ink);font-size:12px}:is(#efforts,#focuspop) .where .branch code{font-weight:600}:is(#efforts,#focuspop) button.checkout{margin-left:auto}:is(#efforts,#focuspop) .checkoutbox{flex-basis:100%;display:flex;flex-direction:column;gap:6px;padding:8px 10px;border:1px solid var(--line);border-radius:10px;background:var(--panel)}:is(#efforts,#focuspop) .checkoutbox .say{margin:0;font-size:12.5px}:is(#efforts,#focuspop) .checkoutbox .acts{display:flex;gap:6px}:is(#efforts,#focuspop) .checkoutbox select{font:inherit;padding:3px 6px;border-radius:6px;border:1px solid var(--line);background:var(--bg);color:var(--ink);max-width:100%}#viewsnote{padding:6px 12px 0}#viewsnote:empty{display:none}.hidden-note{display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:12px;color:var(--mute)}button.linkish{border:0;background:none;padding:0;white-space:nowrap;color:var(--accent);text-decoration:underline;cursor:pointer;font-size:inherit}.state.failed{color:var(--bad)}#views label.inclparked{display:inline-flex;gap:6px;align-items:center;padding:0 4px;font-size:12.5px;color:var(--mute);white-space:nowrap;cursor:pointer}#views label.inclparked input{margin:0;accent-color:var(--accent)}#views label.inclparked:focus-within{outline:2px solid var(--accent);outline-offset:2px;border-radius:6px}.parkchip{display:inline-block;flex:none;font-size:11px;font-weight:600;color:var(--mute);border:1px dashed var(--mute);border-radius:999px;padding:0 6px;white-space:nowrap}.draftchip{display:inline-block;flex:none;font-size:11px;font-weight:600;color:var(--warn);border:1px dashed var(--warn);border-radius:999px;padding:0 6px;white-space:nowrap}.thread.parked{border-style:dotted}.thread.parked button.line{background:none}.thread.parked .line .gist{color:var(--mute)}@media (pointer:coarse){#views label.inclparked{min-height:44px}}@media (hover:hover){.hidden-note.parkedwhy{display:none}#viewsnote:has(>.parkedwhy:only-child){display:none}}
#commshead{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap;padding:8px 12px 6px;border-bottom:1px solid var(--line);background:var(--panel)}#commshead h2{margin:0;font-size:14px;font-weight:700;color:var(--ink)}#commshead .with{font-weight:400;color:var(--mute)}#commshead .tsearch{display:inline-flex;gap:6px;align-items:center;flex:1 1 160px;min-width:0;max-width:340px}#commshead .tsearch input{flex:1 1 auto;min-width:0;font:inherit;font-size:12.5px;padding:3px 8px;border:1px solid var(--line);border-radius:6px;background:var(--bg);color:var(--ink)}#commshead .tsearch input:focus-visible{outline:2px solid var(--accent);outline-offset:1px}#tsearchn{flex:none;font-size:12px;color:var(--mute);white-space:nowrap}mark{background:var(--warn);color:var(--on);border-radius:2px;padding:0 1px}button.line .snip{color:var(--mute);font-weight:400}#commshead{align-items:center}#commshead .sweep{margin-left:auto;display:inline-flex;gap:6px;align-items:center;padding:3px 10px;font-size:12.5px}#commshead .sweep svg{flex:none}#commshead .sweep.near{border-color:var(--warn);color:var(--warn);font-weight:700}#commshead .sweep.over{border-color:var(--bad);color:var(--bad);font-weight:700}#commshead .sweep.near::after{content:"\2022"}#commshead .sweep.over::after{content:"!"}#commshead .sweep:focus-visible{outline:2px solid var(--accent);outline-offset:2px}@media (pointer:coarse){#commshead .sweep{min-height:44px;min-width:44px}}@media (pointer:coarse){#commshead .tsearch input{min-height:40px}}@media (max-width:600px){#commshead{padding:6px 10px 4px}#commshead .tsearch{max-width:none}}
#efforts{align-items:center}#efforts .lbl{font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.04em;color:var(--mute)}#efforts .viewpick{position:relative;display:flex;gap:6px;align-items:center;flex:none}#efforts .viewbtn{max-width:min(46vw,280px)}#efforts .viewbtn .name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}#efforts .viewbtn .caret{font-size:10px;color:var(--mute)}#efforts .viewmenu{position:absolute;left:0;top:100%;margin-top:4px;z-index:20;width:min(340px,calc(100vw - 24px));display:flex;flex-direction:column;gap:4px;padding:6px;background:var(--panel);border:1px solid var(--line);border-radius:10px;box-shadow:0 6px 24px rgba(0,0,0,.18)}#efforts .viewmenu[hidden]{display:none}#efforts .viewmenu input{font:inherit;font-size:16px;padding:6px 8px;border-radius:6px;border:1px solid var(--line);background:var(--bg);color:var(--ink)}#efforts .opts{max-height:min(55vh,360px);overflow:auto;overscroll-behavior:contain}#efforts .opts .grp{padding:6px 8px 2px;font-size:11px;font-weight:600;color:var(--mute);text-transform:uppercase;letter-spacing:.04em}#efforts .opt{display:flex;gap:6px;align-items:center;min-height:34px;padding:4px 8px;border-radius:6px;cursor:pointer;font-size:13px}#efforts .opt .name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}#efforts .opt:hover,#efforts .opt.active{background:var(--chip)}#efforts .opt.active{outline:2px solid var(--accent);outline-offset:-2px}#efforts .opt.on .name{font-weight:700}#efforts .opt .tag.branch-only{padding:0 6px;border:1px dashed var(--line);border-radius:999px;color:var(--mute);font-size:11px;white-space:nowrap}#efforts .opt.on .name::before{content:"\2713  "}#efforts .opts .none{padding:8px;font-size:12.5px;color:var(--mute)}#efforts .badge{white-space:nowrap}#efforts .where{flex:1 1 100%;min-width:0;flex-wrap:nowrap;white-space:nowrap}#efforts .where .branch{flex-shrink:0;max-width:55%;overflow:hidden}#efforts .where .branch code{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}#efforts .where .about{min-width:0;overflow:hidden;text-overflow:ellipsis}#efforts .where button.checkout{flex:none}.newin{font-size:12px;color:var(--mute);padding:0 2px 4px}.newin[hidden]{display:none}.newin strong{color:var(--ink)}@media (max-width:600px){#efforts .viewbtn{max-width:calc(100vw - 80px)}}
#views{display:flex;gap:6px;padding:10px 12px 0;flex-wrap:wrap}#views button.on{background:var(--accent);color:var(--on);border-color:var(--accent)}
.thread{display:flex;flex-direction:column;gap:6px;padding:8px;border:1px solid var(--line);border-radius:12px}
.threadbar{display:flex;gap:6px;align-items:center;justify-content:flex-end;font-size:12px}
.state.resolved{color:var(--ok)}
button.danger{color:var(--bad)}
.tabs{display:flex;gap:4px;overflow-x:auto;scrollbar-width:thin;min-width:0;padding-bottom:2px}.tabs[hidden]{display:none}.tabs .tab{display:inline-flex;align-items:stretch;flex:0 1 auto;min-width:6em;max-width:min(62vw,340px);border:1px solid var(--line);border-radius:7px;background:var(--chip)}.tabs .tab[data-key=main]{flex-shrink:0}.tabs .tab.on{min-width:min(12em,50%)}.tabs .tab.on{border-color:var(--accent);background:var(--bg);box-shadow:inset 0 -2px 0 var(--accent)}.tabs .tab.sending{border-style:dashed;border-color:var(--warn)}.tabs .tab>button{border:0;background:none;padding:3px 8px;font-size:12.5px;border-radius:6px}.tabs .tabbtn{display:inline-flex;min-width:0;max-width:100%;white-space:nowrap}.tabs .tabbtn .lbl{color:var(--mute);flex:none;margin-right:.3em}.tabs .tab.on .tabbtn{font-weight:600}.tabs .tabbtn .name{overflow:hidden;text-overflow:ellipsis;min-width:0}.tabs .x{padding:3px 7px;color:var(--mute);flex:none}.tabs .x:hover{color:var(--bad)}.tabs .tab>button:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}@media (pointer:coarse){.tabs .tab>button{min-height:44px;min-width:44px}}@media (max-width:480px){.tabs .tabbtn .lbl{display:none}.tabs .tab{min-width:4.5em}.tabs .tab>button{padding:3px 6px}.tabs .x{padding:3px 5px}}.thread.replying{box-shadow:inset 3px 0 0 var(--accent)}
.pill{display:inline-flex;gap:6px;align-items:center;padding:3px 10px;border-radius:999px;background:var(--chip);white-space:nowrap}
.dot{width:9px;height:9px;border-radius:50%;background:var(--mute)}
.dot.ok{background:var(--ok)}.dot.warn{background:var(--warn)}.dot.bad{background:var(--bad)}
.mute{color:var(--mute)}.small{font-size:12px}
#body{flex:1;display:flex;min-height:0}
#main{flex:1;min-width:0;display:flex;flex-direction:column;min-height:0}
form#leftbar{display:flex;gap:6px;align-items:center;padding:6px 10px;border-top:0;background:var(--panel);border-bottom:1px solid var(--line)}
#lefturl{flex:1;min-width:0;padding:4px 8px;border-radius:6px;border:1px solid var(--line);background:var(--bg);color:var(--ink);font:12.5px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
#leftbar button{padding:3px 10px;font-size:12.5px}#leftbar button:disabled{opacity:.45;cursor:default}
.glyph{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;padding:0;border-radius:7px;border:1px solid var(--line);background:var(--chip);color:var(--ink)}.glyph:hover{border-color:var(--accent);color:var(--accent)}.glyph svg{display:block}#leftbar .glyph{height:auto;align-self:stretch}
#left{flex:1;width:100%;border:0;background:var(--bg)}#left.waiting{display:none}
.leftload{flex:none;height:3px;overflow:hidden;background:var(--line);margin-bottom:-3px;position:relative;z-index:1}.leftload[hidden]{display:none}.leftload span{display:block;width:40%;height:100%;background:var(--accent);animation:leftload 1.1s ease-in-out infinite}@keyframes leftload{from{transform:translateX(-100%)}to{transform:translateX(250%)}}@media (prefers-reduced-motion:reduce){.leftload span{animation:none;width:100%;opacity:.6}}
#leftwait{flex:1;display:flex;align-items:flex-start;justify-content:center;padding:48px 16px;background:var(--bg);color:var(--mute);font-size:14px}#leftwait[hidden]{display:none}#leftwait code{color:var(--ink)}
#leftcontext{flex:none;margin:0;border:0;border-top:1px solid var(--line);background:var(--panel);font-size:12.5px}#leftcontext summary{cursor:pointer;list-style:none;padding:7px 12px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}#leftcontext summary::-webkit-details-marker{display:none}#leftcontext summary:before{content:"\25b8";display:inline-block;width:1.1em;color:var(--mute)}#leftcontext[open] summary:before{content:"\25be"}#leftcontext .contextbody{display:flex;flex-wrap:wrap;gap:8px 20px;padding:0 12px 10px}#leftcontext dl{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:4px 10px;margin:0;min-width:0}#leftcontext dt{color:var(--mute)}#leftcontext dd{margin:0;min-width:0;overflow-wrap:anywhere}#leftcontext nav{display:flex;align-items:flex-start;gap:10px;flex-wrap:wrap}#leftcontext a{color:var(--accent)}
#grip{flex:none;width:6px;cursor:col-resize;background:var(--line);touch-action:none}#grip:hover,#grip.drag{background:var(--accent)}
#panel{width:var(--panel-w,560px);min-width:340px;max-width:75vw;flex:none;display:flex;flex-direction:column;min-height:0;background:var(--bg)}
body.dragging iframe{pointer-events:none}body.dragging{user-select:none;cursor:col-resize}
@media (max-width:900px){#main,#grip{display:none}#panel{width:100%;min-width:0;max-width:none}}
#leftclose{display:none}
@media (max-width:900px){header{display:flex;gap:8px;padding:6px 10px}#hl{flex:1 1 0}#dashtitle{display:none!important}header #conn{display:none}#connstrip{padding:5px 10px}#home .brand,header .sep,#heroname{display:none}#presence button{padding:3px 8px}#views{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:thin;padding-bottom:4px}#views>*{flex:none}body.sheet #main{display:flex;position:fixed;inset:0;z-index:40;background:var(--bg)}body.sheet #leftclose{display:inline-flex}body.sheet #lefthero,body.sheet #leftdash{display:inline-block;flex:none;max-width:40%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600;font-size:13px;color:var(--accent)}}
#feed{flex:1;overflow:auto;padding:12px;display:flex;flex-direction:column;gap:10px}
.box{flex:1;display:flex;flex-direction:column;gap:6px;min-width:0}
/* In the column a textarea sizes by its height (grow), not by flex: flex:1 there ignored it, so the box never grew. */
.box>textarea{flex:none}
.attach{display:flex;gap:8px;flex-wrap:wrap}.attach:empty{display:none}
.thumb{position:relative;display:inline-flex}.thumb img{height:56px;max-width:120px;object-fit:cover;border-radius:6px;border:1px solid var(--line)}
.thumb button{position:absolute;top:-7px;right:-7px;padding:0 6px;line-height:18px;border-radius:50%}
.imgs{display:flex;gap:6px;flex-wrap:wrap;margin:2px 0 4px}.imgs img{max-height:140px;max-width:100%;border-radius:6px;border:1px solid var(--line);display:block}
.missing{font-size:12px;color:var(--mute);border:1px dashed var(--line);padding:4px 8px;border-radius:6px}
form.drop{outline:2px dashed var(--accent);outline-offset:-4px}
#empty{margin:auto;text-align:center}
.msg{padding:8px 12px;border:1px solid var(--line);border-radius:10px;background:var(--panel)}
.msg.pilot{background:var(--mine)}
.msg.held{border-style:dashed;border-color:var(--warn)}
.msg.retracted .text{text-decoration:line-through;color:var(--mute)}
.text{overflow-wrap:anywhere}
.text .p{white-space:pre-wrap;margin:0 0 6px}.text .p:last-child,.text ul:last-child,.text pre:last-child{margin-bottom:0}
.text ul{margin:0 0 6px;padding-left:20px}.text li{white-space:pre-wrap}
.text .h{font-weight:700;margin:2px 0 4px}
.text code{font:12.5px/1.4 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;background:var(--chip);padding:1px 4px;border-radius:4px}
.text .code{position:relative}.text .code pre{padding-right:72px}.codecopy{position:absolute;top:4px;right:4px;padding:2px 8px;font-size:12px;user-select:none;-webkit-user-select:none}.codecopy.done{color:var(--ok);border-color:var(--ok)}.codecopy.failed{color:var(--bad);border-color:var(--bad)}@media (pointer:coarse){.codecopy{min-height:44px;min-width:44px}}
.text pre{margin:0 0 6px;padding:8px 10px;background:var(--chip);border-radius:6px;overflow-x:hidden;overflow-y:auto;max-height:40vh}.text pre code{background:none;padding:0;white-space:pre-wrap;overflow-wrap:anywhere}
.text a{color:var(--accent)}
.who{font-size:12px;color:var(--mute);margin-bottom:2px}
.meta{display:flex;gap:8px;align-items:center;margin-top:4px;font-size:12px;color:var(--mute)}
.state{padding:0 8px;border-radius:999px;background:var(--chip)}
.state.heard{color:var(--accent)}.state.answered{color:var(--ok)}.state.late{background:var(--warn);color:var(--on)}
.reply{margin:6px 0 0;padding:6px 10px;border-left:3px solid var(--ok);background:var(--panel);border-radius:6px;overflow-wrap:anywhere}
form{display:flex;gap:8px;align-items:flex-end;padding:12px;background:var(--panel);border-top:1px solid var(--line)}
textarea{flex:1;min-height:44px;max-height:40vh;resize:none;overflow-y:auto;padding:8px;border-radius:8px;border:1px solid var(--line);background:var(--bg);color:var(--ink);font:inherit}
button{font:inherit;padding:5px 12px;border-radius:7px;border:1px solid var(--line);background:var(--chip);color:var(--ink);cursor:pointer}
button:hover{border-color:var(--accent)}button.primary{background:var(--accent);color:var(--on);border-color:var(--accent)}
button:disabled{opacity:.5;cursor:default}
#approvals{display:flex;flex-direction:column;gap:4px;padding:8px 12px 0;max-height:45vh;overflow-y:auto;overflow-x:hidden}#approvals:empty{display:none}
.approval{padding:5px 10px;border:2px solid var(--warn);border-radius:8px;background:var(--panel);min-width:0}
.approval.flash{animation:flash .6s 3}@keyframes flash{50%{background:var(--chip)}}
.approval .row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.approval .what{font-weight:700;flex:1 1 16ch;min-width:0;overflow-wrap:anywhere}
.approval .left{font-size:12px;color:var(--warn);font-variant-numeric:tabular-nums;white-space:nowrap}
.approval .row button{padding:2px 10px}.approval .acts{display:inline-flex;gap:8px;align-items:center;white-space:nowrap;margin-left:auto}
.approval .sub{display:flex;gap:6px;align-items:center;flex-wrap:wrap;font-size:12px;color:var(--mute);min-width:0}
.approval .sub span{overflow-wrap:anywhere}
.approval .hint{font-size:13px;margin:2px 0;overflow-wrap:anywhere}
.approval .risk{font-size:11px;padding:1px 6px;border-radius:9px;border:1px solid var(--line);white-space:nowrap}.approval .risk.low{color:var(--ok);border-color:var(--ok)}.approval .risk.mid{color:var(--warn);border-color:var(--warn)}.approval .risk.high{color:var(--bad);border-color:var(--bad)}
.approval .rec{display:flex;gap:6px;align-items:baseline;flex-wrap:wrap;font-size:13px;margin:3px 0 1px;min-width:0}.approval .rec[hidden]{display:none}
.approval .recchip{font-size:11px;font-weight:600;font-style:italic;padding:1px 7px;border-radius:9px;border:1px dashed;background:none;white-space:nowrap;cursor:default}.approval .recchip.approve{color:var(--ok);border-color:var(--ok)}.approval .recchip.deny{color:var(--bad);border-color:var(--bad)}.approval .recchip.ask{color:var(--warn);border-color:var(--warn)}.approval .recchip.unverified{color:var(--mute);border-color:var(--mute);font-weight:400}.approval .recchip.reviewing{color:var(--mute);border-color:var(--line);font-weight:400}
.approval .recwhy{flex:1 1 20ch;min-width:0;overflow-wrap:anywhere}.approval .recrule{font-size:12px;color:var(--mute);overflow-wrap:anywhere}
button.link{padding:0;border:0;background:none;color:var(--accent);font-size:12px;text-decoration:underline}
.approval pre{margin:4px 0 2px;padding:6px 8px;background:var(--chip);border-radius:6px;overflow-x:hidden;overflow-y:auto;max-height:30vh;white-space:pre-wrap;overflow-wrap:anywhere;font:12px/1.4 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
button.approve{background:var(--ok);color:var(--on);border-color:var(--ok)}button.deny{color:var(--bad);border-color:var(--bad)}
.msg.approvalnote{border-color:var(--warn);max-width:100%}
.apstat{margin-top:6px;padding:4px 8px;border-radius:6px;background:var(--chip);font-size:12.5px}.apstat button.link{margin-left:6px}
.apstat.pending{border:1px solid var(--warn)}.apstat.approved{color:var(--ok)}.apstat.denied{color:var(--bad)}.apstat.expired{color:var(--mute)}
.sr{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}
#feed{overflow-x:hidden}.thread,.msg{min-width:0}
.reply.proposal{border-left-color:var(--warn)}
.finding{box-shadow:0 0 0 2px var(--accent)}.state.kept{color:var(--warn)}
.options{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:6px;font-size:12.5px}.options button.picked{border-color:var(--ok);color:var(--ok);opacity:1}.options button.rec{border-color:var(--accent)}.options button.rec.picked{border-color:var(--ok)}.options .tag{margin-left:6px;padding:0 6px;border:1px solid currentColor;border-radius:999px;color:var(--accent);font-size:11px;font-weight:600}.options button.picked .tag{color:inherit}.options.expired button{text-decoration:line-through}
.propstat{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:6px;font-size:12.5px}
.propstat.approved{color:var(--ok)}.propstat.declined{color:var(--bad)}.propstat.superseded{color:var(--mute)}
#efforts button.on,#efforts button.on .cur{color:var(--on)}#efforts .badge{background:var(--new);color:var(--on)}#efforts .where{color:var(--mute)}
/* A phone (600 px or less): the Comms header is two short rows above the threads, Comms with katy, search and Sweep (its
broom alone), then one chip row, the Threads picker beside the tabs (which scroll sideways, short labels from data-short)
and the effort note as a "+N" chip; the header tucks away while the pilot scrolls down (body.tucked). Body text is
16 px and muted text a shade darker (AA on every panel colour, light and dark); every control in the header is 44 px. */
@media (max-width:600px){:root{--mute:#585d68}}
@media (max-width:600px) and (prefers-color-scheme:dark){:root{--mute:#a9b0bb}}
@media (pointer:coarse){#hr #focus{min-width:44px}}
@media (max-width:600px){
#panel{display:grid;grid-template-columns:auto minmax(0,1fr) auto;grid-template-rows:auto auto auto auto minmax(0,1fr) auto}#panel>*{grid-column:1/-1;min-width:0}
#commshead{grid-row:1;flex-wrap:nowrap;gap:6px;padding:4px 10px}#commshead h2{flex:none;font-size:15px;white-space:nowrap}#commshead .tsearch{flex:1 1 0;max-width:none}#commshead .tsearch input{font-size:16px;min-height:44px}#tsearchn{font-size:13px}
#commshead .sweep{flex:none;position:relative;margin-left:0;justify-content:center;width:44px;height:44px;min-width:44px;padding:0}#commshead .sweep svg{width:20px;height:20px}#commshead .sweep>span{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}#commshead .sweep.near::after,#commshead .sweep.over::after{position:absolute;top:3px;right:5px;font-size:13px;line-height:1}
#approvals{grid-row:2}
#efforts{grid-row:3;grid-column:1;flex-wrap:nowrap;padding:4px 0 4px 10px}#efforts:not(:has(.viewpick)){grid-column:1/-1;padding-right:10px}#efforts .lbl{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}#efforts .viewbtn{max-width:44vw;min-height:44px;font-size:14px}#efforts .viewbtn .badge[data-short]{font-size:0}#efforts .viewbtn .badge[data-short]::after{content:attr(data-short);font-size:12px}
#views{grid-row:3;grid-column:2;flex-wrap:nowrap;overflow-x:auto;overscroll-behavior-x:contain;align-items:center;gap:6px;padding:4px 6px;scrollbar-width:none}#views>*{flex:none}#views button,#views label.inclparked{min-height:44px;white-space:nowrap;font-size:14px}#views button[data-short]{font-size:0}#views button[data-short]::after{content:attr(data-short);font-size:14px}
#viewsnote{grid-row:4;padding:0 10px 4px}.hidden-note{font-size:13px}
#viewsnote:has(>.hidden-note:only-child>button[data-short]){grid-row:3;grid-column:3;display:flex;align-items:center;padding:4px 10px 4px 0}#viewsnote>.hidden-note:only-child>span{display:none}#viewsnote>.hidden-note:only-child>button[data-short]{font-size:0;min-height:44px;padding:0 10px;border:1px dashed var(--mute);border-radius:999px;color:var(--mute);text-decoration:none}#viewsnote>.hidden-note:only-child>button[data-short]::after{content:attr(data-short);font-size:13px}
#feed{grid-row:5}#composer{grid-row:6}#feed .text{font-size:16px;line-height:1.5}textarea{font-size:16px}
body.tucked header#bar,body.tucked #commshead,body.tucked #efforts,body.tucked #views,body.tucked #viewsnote{display:none!important}
}
`;

/**
 * The client's rich text: a small, safe subset of markdown built with createElement and text nodes (never HTML):
 * paragraphs (newlines kept), "- " and "* " lists, "#" headings, fenced code blocks, inline code, **bold**, and http(s)
 * links (opened in a new tab, no referrer). A hero `.md` (a bare path like `kb/<id>.md`, `ORCHESTRATION.md` or one under
 * the hero's absolute path `HERO`, or a `[text](path.md)` link) links to the reader, `/read/<path>`, and opens in the
 * left frame (`brijOpenRead`). A link to a local difit (`http://localhost:<port>` or `127.0.0.1`, any port but brij's
 * own) opens in the left frame too (difit links open in the frame by default); a modified click still opens a new tab.
 * Anything else is plain text.
 */
export const RICH = String.raw`
var BT = String.fromCharCode(96);
var FENCE = BT + BT + BT;
// The brij:thread/ link rule, in one place (brij#185, #190, #191). A thread link is "[label](brij:thread/<id>)". INLINE
// finds its start, the label and "](" THREAD_LINK; the label may hold balanced brackets and backslash escapes, as katy
// writes titles ("[\[CI\] Fix build](...)"), and reads unescaped. threadTarget then reads the target from there to the
// link's balanced closing parenthesis, at any depth; unbalanced, to the line's last ")", else to the line's end. So
// threadLink gets the whole target, and a malformed one reads as its label, never its markup or a link inside it. The id
// is the target only when the link closes (balanced) and the target is a lowercase UUID, as katy mints them and as
// brijKnowsThread matches them exactly; an unclosed link never links, its fallbacks only say how much text it takes.
var THREAD_LINK = "brij:thread/";
var THREAD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
var LABEL_ESC = /\\([!-\/:-@\[-\x60{-~])/g;
// The target that starts at text[from] (just past THREAD_LINK): { id, the id or null; end, the index past the link }.
function threadTarget(text, from) {
	var depth = 0, close = -1, i = from;
	for (; i < text.length && text.charAt(i) !== "\n"; i++) {
		var c = text.charAt(i);
		if (c === "(") depth++;
		else if (c === ")") {
			if (!depth) { var target = text.slice(from, i); return { id: THREAD_ID.test(target) ? target : null, end: i + 1 }; }
			depth--; close = i;
		}
	}
	// Unclosed: no id; the link takes the text to the line's last ")", else to the line's end.
	return { id: null, end: close >= 0 ? close + 1 : i };
}
// A link's target has no spaces or parentheses; a thread link's is read by threadTarget (above).
var INLINE = new RegExp("(" + BT + "[^" + BT + "\\n]+" + BT + ")|(\\*\\*[^*\\n]+\\*\\*)|(https?://[^\\s<>]*[^\\s<>.,;:!?)\\]'\"])|\\[((?:\\\\[^\\n]|[^\\[\\]\\\\\\n]|\\[(?:\\\\[^\\n]|[^\\[\\]\\\\\\n])*\\])+)\\]\\(" + THREAD_LINK.replace(/\W/g, "\\$&") + "|\\[([^\\]\\n]+)\\]\\(([^\\s()]+)\\)|((?<![\\w/.:@-])(?:\\.\\/|\\/)?[\\w-][\\w.-]*(?:\\/[\\w.-]+)*\\.md)(?![\\w/-])", "g");
// A path to a hero .md, as /read/<path>, or null: relative to the hero (a leading ./ dropped), or absolute under HERO.
function heroMd(p) {
	p = String(p || "");
	if (p.charAt(0) === "/") {
		var root = typeof HERO === "string" && HERO ? HERO.replace(/\/+$/, "") + "/" : "";
		if (!root || p.indexOf(root) !== 0) return null;
		p = p.slice(root.length);
	}
	if (p.indexOf("./") === 0) p = p.slice(2);
	if (!/\.md$/i.test(p) || p.split("/").some(function (s) { return s === ".." || s === "." || s === ""; })) return null;
	return "/read/" + p.split("/").map(encodeURIComponent).join("/");
}
function readLink(parent, text, href) {
	var a = document.createElement("a");
	if (text) a.textContent = text;
	a.href = href;
	a.className = "readlink";
	a.title = "Open in the reader";
	a.onclick = function (ev) {
		if (ev && (ev.button || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey)) return;
		if (typeof brijOpenRead !== "function") return;
		if (ev && ev.preventDefault) ev.preventDefault();
		brijOpenRead(href);
	};
	return parent.appendChild(a);
}
// A local difit's URL (another port on this machine), which opens in the left frame; anything else, null.
function frameUrl(href) {
	var m = /^https?:\/\/(localhost|127\.0\.0\.1)(?::(\d+))?(?:[\/?#]|$)/i.exec(String(href || ""));
	if (!m || !m[2] || m[2] === (typeof location === "undefined" ? "" : location.port)) return null;
	return href;
}
// An http(s) link: a new tab, no referrer; a local difit's opens in the left frame on a plain click.
function webLink(parent, text, href) {
	var a = document.createElement("a");
	a.textContent = text;
	a.href = href;
	a.target = "_blank";
	a.rel = "noopener noreferrer";
	if (frameUrl(href)) {
		a.className = "framelink";
		a.title = "Open in the left frame (Ctrl+click: a new tab)";
		a.onclick = function (ev) {
			if (ev && (ev.button || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey)) return;
			if (typeof brijOpenRead !== "function") return;
			if (ev && ev.preventDefault) ev.preventDefault();
			brijOpenRead(href);
		};
	}
	return parent.appendChild(a);
}
// A thread link, "[title](brij:thread/<id>)" (brij#160; a Sweep's rows): a plain click opens the thread as a reply tab
// in the composer (brijOpenThread, this window's or, in brij's frame, its parent's). Anywhere else it reads as its title.
// It fails safe (brij#185): only a well-formed thread id (a UUID, as katy mints them) of a thread brij knows
// (brijKnowsThread, beside the opener) links; any other target, malformed, forged or unknown, reads as its text.
// Its label is text only, linked or not (brij#190): an autolink, a link or an HTML tag in it is never a link of its own.
function threadOpener(id) {
	if (typeof brijOpenThread === "function") return typeof brijKnowsThread === "function" && brijKnowsThread(id) ? brijOpenThread : null;
	try { if (window.parent !== window && typeof window.parent.brijOpenThread === "function") return typeof window.parent.brijKnowsThread === "function" && window.parent.brijKnowsThread(id) ? window.parent.brijOpenThread : null; } catch (e) {}
	return null;
}
function threadLink(parent, text, id) {
	var open = id ? threadOpener(id) : null;
	if (!open) return parent.appendChild(document.createTextNode(text));
	var a = document.createElement("a");
	a.textContent = text;
	a.href = "/";
	a.className = "threadlink";
	a.title = "Open this thread and reply to it";
	if (a.setAttribute) { a.setAttribute("data-open-thread", id); a.setAttribute("data-testid", "thread-link"); }
	a.onclick = function (ev) {
		if (ev && (ev.button || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey)) return;
		if (ev && ev.preventDefault) ev.preventDefault();
		open(id);
	};
	return parent.appendChild(a);
}
function inline(parent, text) {
	var last = 0;
	var m, t;
	INLINE.lastIndex = 0;
	while ((m = INLINE.exec(text))) {
		if (m.index > last) parent.appendChild(document.createTextNode(text.slice(last, m.index)));
		if (m[1]) {
			var c = document.createElement("code");
			c.textContent = m[1].slice(1, -1);
			// Inline code that is just a hero .md path (how paths are usually quoted) links to the reader too.
			var cm = /^(?:\.\/|\/)?[\w-][\w.-]*(?:\/[\w.-]+)*\.md$/.test(c.textContent) ? heroMd(c.textContent) : null;
			if (cm) readLink(parent, "", cm).appendChild(c);
			else parent.appendChild(c);
		}
		else if (m[2]) { var b = document.createElement("strong"); b.textContent = m[2].slice(2, -2); parent.appendChild(b); }
		else if (m[3]) webLink(parent, m[3], m[3]);
		else if (m[4]) {
			// A thread link: its target runs past the match, so the scan goes on after it.
			t = threadTarget(text, INLINE.lastIndex);
			threadLink(parent, m[4].replace(LABEL_ESC, "$1"), t.id);
			INLINE.lastIndex = t.end;
		}
		// A brij:thread/ target whose label isn't a thread link's (an escaped "]" ends it early): its label, as text.
		else if (m[5] && m[6].indexOf(THREAD_LINK) === 0) threadLink(parent, m[5], null);
		else if (m[5]) {
			var threadDoc = /^\/api\/doc\/[0-9a-f-]{36}\?thread=[0-9a-f-]{36}$/i.test(m[6]) ? m[6] : null;
			var to = threadDoc || (/^https?:\/\//i.test(m[6]) ? null : heroMd(m[6]));
			if (to) readLink(parent, m[5], to);
			else if (/^https?:\/\//i.test(m[6])) webLink(parent, m[5], m[6]);
			else parent.appendChild(document.createTextNode(m[0]));
		}
		else { var md = heroMd(m[7]); if (md) readLink(parent, m[7], md); else parent.appendChild(document.createTextNode(m[7])); }
		last = INLINE.lastIndex;
	}
	if (last < text.length) parent.appendChild(document.createTextNode(text.slice(last)));
}
// Copies text to the clipboard (the async API, else a hidden textarea and execCommand); calls done(true or false). The
// textarea takes the focus to select its text: back (the button pressed) gets it back.
function copyText(text, done, back) {
	function legacy() {
		var ok = false;
		var t = null;
		try {
			t = document.createElement("textarea");
			t.value = text; t.setAttribute("readonly", ""); t.style.position = "fixed"; t.style.opacity = "0";
			document.body.appendChild(t); t.select();
			ok = document.execCommand("copy");
		} catch (e) {}
		try { if (t && t.parentNode) t.parentNode.removeChild(t); } catch (e) {}
		if (back && back.focus) back.focus();
		done(ok);
	}
	if (typeof navigator !== "undefined" && navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(function () { done(true); }, legacy);
	else legacy();
}
// A code block's Copy button: a real button (Tab reaches it, Enter or Space copies), "Copied" on it for a moment, and
// the same said once to a screen reader by a status line beside it. The feed redraws often: the button keeps its focus
// (data-focus, by its code's text) and its "Copied" (COPIED, by the same key) through a redraw.
var COPIED = {};
function codeKey(text) {
	var h = 5381;
	for (var i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
	return "code-" + h.toString(36) + "-" + text.length;
}
function codeCopy(block, text) {
	var key = codeKey(text);
	var b = document.createElement("button");
	b.type = "button";
	b.className = "codecopy";
	b.textContent = "Copy";
	var say = document.createElement("span");
	say.className = "sr";
	if (b.setAttribute) {
		b.setAttribute("aria-label", "Copy the code");
		b.setAttribute("title", "Copy the code to the clipboard");
		b.setAttribute("data-testid", "code-copy");
		b.setAttribute("data-focus", key);
		say.setAttribute("role", "status");
	}
	function show(ok) {
		b.textContent = ok === null ? "Copy" : ok ? "Copied" : "Not copied";
		b.className = "codecopy" + (ok === null ? "" : ok ? " done" : " failed");
	}
	// Its word and its status line both: a redraw within the 2 s keeps them.
	var was = COPIED[key];
	var fresh = was && Date.now() - was.at < 2000;
	show(fresh ? was.ok : null);
	if (fresh) say.textContent = was.say;
	b.onclick = function () {
		copyText(text, function (ok) {
			COPIED[key] = { ok: ok, at: Date.now(), say: ok ? "Copied the code to the clipboard" : "Couldn't copy: select the code instead" };
			show(ok);
			say.textContent = COPIED[key].say;
			setTimeout(function () {
				if (COPIED[key] && Date.now() - COPIED[key].at >= 1990) delete COPIED[key];
				if (COPIED[key]) return;
				say.textContent = "";
				// The button on screen now: this one, or its redrawn copy, with its status line after it.
				var on = typeof document.querySelectorAll === "function" ? document.querySelectorAll('[data-focus="' + key + '"]') : [];
				for (var i = 0; i < on.length; i++) {
					on[i].textContent = "Copy"; on[i].className = "codecopy";
					if (on[i].nextSibling && on[i].nextSibling.className === "sr") on[i].nextSibling.textContent = "";
				}
			}, 2000);
		}, b);
	};
	block.appendChild(b);
	block.appendChild(say);
}
function rich(text) {
	var root = document.createElement("div");
	root.className = "text";
	var lines = String(text).split("\n");
	var para = null;
	var list = null;
	function close() { para = null; list = null; }
	for (var i = 0; i < lines.length; i++) {
		var line = lines[i];
		if (line.trim().indexOf(FENCE) === 0) {
			close();
			var code = [];
			for (i++; i < lines.length && lines[i].trim().indexOf(FENCE) !== 0; i++) code.push(lines[i]);
			var pre = document.createElement("pre");
			var c = document.createElement("code");
			c.textContent = code.join("\n");
			pre.appendChild(c);
			// A script comes with a Copy button (the pilot: "when you show me scripts, they need to be in an md fence with a
			// copy button"), so no drag-selecting is needed.
			var block = document.createElement("div");
			block.className = "code";
			block.appendChild(pre);
			codeCopy(block, c.textContent);
			root.appendChild(block);
			continue;
		}
		var item = line.match(/^\s*[-*]\s+(.*)$/);
		if (item) {
			para = null;
			if (!list) { list = document.createElement("ul"); root.appendChild(list); }
			var li = document.createElement("li");
			inline(li, item[1]);
			list.appendChild(li);
			continue;
		}
		var head = line.match(/^#{1,4}\s+(.*)$/);
		if (head) {
			close();
			var h = document.createElement("div");
			h.className = "h";
			inline(h, head[1]);
			root.appendChild(h);
			continue;
		}
		if (!line.trim()) { close(); continue; }
		list = null;
		if (!para) { para = document.createElement("div"); para.className = "p"; root.appendChild(para); }
		else para.appendChild(document.createTextNode("\n"));
		inline(para, line);
	}
	return root;
}
// "maud-drake wants to push main to local repo …": who asks first (a subagent's roster name, KATY for the main session,
// else "a subagent of KATY"), then what.
function wantsText(a) {
	var who = String(a.askerShort || a.asker || "A session");
	// "A subagent of KATY", "An unknown session"; a roster name stays as it is ("maud-drake").
	if (/^an? /.test(who)) who = who.charAt(0).toUpperCase() + who.slice(1);
	return who + " wants to " + (a.summary || a.label);
}
`;

/**
 * Toasts (a transient note that fades, bottom left, rather than a lasting line): the
 * transient notes of both pages, bottom-left, stacking upward. Info fades after TOAST_MS and closes on a click; an error
 * stays until dismissed. Persistent banners (version, restart, disconnected) are not toasts.
 */
export const TOAST_MS = 5000;

/**
 * An expanded thread's feat (katy-rpc 1.26.15: `katy:thread`'s threads carry `feat`, `{ id, name }` or null): the feat
 * doc's name on a line under the thread's title, a reader link (RICH's readLink), so a click opens the doc in the left
 * frame. No feat, or an older katy that sends none: no line. The name goes in as text, never HTML.
 */
export const FEAT_LINE = String.raw`
var FEAT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function featLine(info) {
	var f = info && info.feat;
	if (!f || typeof f.id !== "string" || !FEAT_ID.test(f.id)) return null;
	var d = document.createElement("div");
	d.className = "featline";
	d.setAttribute("data-testid", "thread-feat");
	var a = readLink(d, typeof f.name === "string" && f.name ? f.name : f.id, "/read/" + f.id.toLowerCase());
	a.title = "Open the feat's doc in the reader";
	return d;
}
`;

/**
 * Thread search (the box in the Comms header): a thread matches when its title, any message or reply, any question's
 * option (label or hint), its open Decides or its feat's name contains the query, case-insensitive, as plain text (so
 * "215" finds "katy 215" and "PR 215"). Client-side over what the page already holds. markMatches puts each match in a
 * <mark>, as text nodes, never HTML; matchSnippet is a short excerpt around the first match the row's gist doesn't show.
 */
export const THREAD_SEARCH = String.raw`
// Lowercase one character at a time, so each index in the folded text maps back to its character in the original even
// where lowercasing grows a character ("İ" is two): a mark then lands on what matched, never beside it.
function foldMap(text) {
	var low = "", at = [];
	for (var j = 0; j < text.length; j++) {
		var c = text.charAt(j).toLowerCase();
		for (var k = 0; k < c.length; k++) at.push(j);
		low += c;
	}
	return { low: low, at: at };
}
function fold(text) { return foldMap(String(text || "")).low; }
function searchQuery(q) { return fold(String(q || "").trim()); }
// Each match of q in text, as [start, end) in text's own indexes.
function matchRanges(text, q) {
	q = searchQuery(q);
	var out = [];
	if (!q) return out;
	var f = foldMap(String(text || ""));
	var i = f.low.indexOf(q);
	while (i >= 0) {
		var start = f.at[i], end = f.at[i + q.length - 1] + 1;
		if (!out.length || start >= out[out.length - 1][1]) out.push([start, end]);
		i = f.low.indexOf(q, i + q.length);
	}
	return out;
}
function threadHaystack(t, info, decisions) {
	var out = [];
	var add = function (s) { if (typeof s === "string" && s) out.push(s); };
	var opts = function (o) { if (o && o.items) o.items.forEach(function (it) { add(it.label); add(it.hint); }); };
	if (info) { add(info.title); if (info.feat) add(info.feat.name); }
	t.messages.forEach(function (m) {
		add(m.title);
		add(m.text);
		opts(m.options);
		(m.replies || []).forEach(function (r) { add(r.text); opts(r.options); });
	});
	(decisions || []).forEach(function (d) { if (d.thread === t.id) { add(d.title); add(d.text); } });
	return out;
}
// Each thread's folded text, folded afresh on every search: no cache, so an edited message is searched as it reads now
// (3,000 messages fold in a few ms, behind the typing pause).
function searchText(t, info, decisions) { return threadHaystack(t, info, decisions).map(fold).join("\n"); }
function threadMatches(t, info, decisions, q) {
	q = searchQuery(q);
	if (!q) return true;
	return searchText(t, info, decisions).indexOf(q) >= 0;
}
function markMatches(text, q) {
	var span = document.createElement("span");
	text = String(text || "");
	var at = 0;
	matchRanges(text, q).forEach(function (r) {
		if (r[0] > at) span.appendChild(document.createTextNode(text.slice(at, r[0])));
		var m = document.createElement("mark");
		m.textContent = text.slice(r[0], r[1]);
		span.appendChild(m);
		at = r[1];
	});
	if (at < text.length) span.appendChild(document.createTextNode(text.slice(at)));
	return span;
}
// Marks the matches inside an expanded card's rendered text: its text nodes only, so markup stays as rich() built it.
function markIn(root, q) {
	if (!searchQuery(q) || !root || !document.createTreeWalker) return;
	var w = document.createTreeWalker(root, 4);
	var hits = [];
	for (var n = w.nextNode(); n; n = w.nextNode()) if (matchRanges(n.nodeValue, q).length && !(n.parentNode && n.parentNode.closest && n.parentNode.closest("button,mark"))) hits.push(n);
	hits.forEach(function (n) { n.parentNode.replaceChild(markMatches(n.nodeValue, q), n); });
}
function matchSnippet(t, info, decisions, q, shown) {
	q = searchQuery(q);
	if (!q || fold(shown).indexOf(q) >= 0) return "";
	var hit = threadHaystack(t, info, decisions).filter(function (s) { return fold(s).indexOf(q) >= 0; })[0];
	if (!hit) return "";
	// Markdown's bold and code marks out (unless the query has them), so the excerpt reads as the card shows it. The
	// excerpt's whitespace is collapsed, so the query's is too (two spaces, a tab, an nbsp), or it wouldn't be found.
	var flat = hit.replace(/\*\*|\x60/g, "").replace(/\s+/g, " ");
	var fq = q.replace(/\s+/g, " ");
	var r = matchRanges(flat, fq)[0];
	if (!r) { flat = hit.replace(/\s+/g, " "); r = matchRanges(flat, fq)[0]; }
	if (!r) return "";
	var from = Math.max(0, r[0] - 16), to = Math.min(flat.length, r[1] + 30);
	return (from ? "\u2026" : "") + flat.slice(from, to).trim() + (to < flat.length ? "\u2026" : "");
}
`;

export const TOAST_CSS = String.raw`
#toasts{position:fixed;left:16px;bottom:16px;z-index:50;display:flex;flex-direction:column;gap:8px;align-items:flex-start;max-width:min(420px,calc(100vw - 32px));pointer-events:none}
.toast{pointer-events:auto;display:flex;gap:8px;align-items:flex-start;padding:8px 12px;border:1px solid var(--line);border-left:4px solid var(--accent);border-radius:8px;background:var(--panel);color:var(--ink);box-shadow:0 6px 24px rgba(0,0,0,.18);font-size:13px;line-height:1.4;overflow-wrap:anywhere;cursor:pointer;transition:opacity .3s,transform .3s}
.toast.error{border-left-color:var(--bad)}.toast .tx{flex:1;min-width:0}
.toast .x{flex:none;padding:0 6px;font-size:12px;line-height:18px;border-radius:50%;border:1px solid var(--line);background:var(--chip);color:var(--ink)}
.toast.out{opacity:0;transform:translateY(6px)}
@media (prefers-reduced-motion:reduce){.toast{transition:none}}
`;

/**
 * The client's toast(text, kind): "info" (the default; aria-live polite) or "error" (assertive). In the brij page's
 * frame (a view on the left), it shows on the brij page's own stack, so both pages share one corner.
 */
export const TOAST = String.raw`
var TOAST_MS = ${TOAST_MS};
function brijToast(text, kind) {
	text = String(text || "");
	kind = kind === "error" && !SOFT[text] ? "error" : "info";
	if (!text) return null;
	var box = document.getElementById("toasts");
	if (!box) { box = document.createElement("div"); box.id = "toasts"; document.body.appendChild(box); }
	// The same note again restarts its timer instead of stacking a copy.
	var same = Array.prototype.find.call(box.children, function (t) { return t.getAttribute("data-kind") === kind && t.getAttribute("data-text") === text && !t.classList.contains("out"); });
	if (same) { same.arm(); return same; }
	var t = document.createElement("div");
	t.className = "toast " + kind;
	t.setAttribute("data-testid", "toast");
	t.setAttribute("data-kind", kind);
	t.setAttribute("data-text", text);
	t.setAttribute("role", kind === "error" ? "alert" : "status");
	t.setAttribute("aria-live", kind === "error" ? "assertive" : "polite");
	t.setAttribute("aria-atomic", "true");
	t.title = kind === "error" ? "Click to dismiss" : "Click to close";
	var tx = document.createElement("span");
	tx.className = "tx";
	tx.textContent = text;
	t.appendChild(tx);
	var timer = null;
	var close = function () {
		if (t.classList.contains("out")) return;
		clearTimeout(timer);
		t.classList.add("out");
		setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 300);
	};
	t.close = close;
	t.arm = function () { clearTimeout(timer); if (kind === "info") timer = setTimeout(close, TOAST_MS); };
	if (kind === "error") {
		var x = document.createElement("button");
		x.type = "button";
		x.className = "x";
		x.textContent = "x";
		x.setAttribute("aria-label", "Dismiss");
		x.setAttribute("data-testid", "toast-dismiss");
		t.appendChild(x);
	}
	t.addEventListener("click", close);
	// Hovering holds an info toast; leaving restarts its time.
	t.addEventListener("mouseenter", function () { clearTimeout(timer); });
	t.addEventListener("mouseleave", function () { t.arm(); });
	box.appendChild(t);
	// At most 5 at once: the oldest info toasts go first, errors only when nothing else can.
	var live = Array.prototype.filter.call(box.children, function (c) { return !c.classList.contains("out"); });
	while (live.length > 5) {
		var drop = live.filter(function (c) { return c.getAttribute("data-kind") === "info"; })[0] || live[0];
		drop.close();
		live.splice(live.indexOf(drop), 1);
	}
	t.arm();
	return t;
}
window.brijToast = brijToast;
// Refusals brij answers softly, by their text, as the page's fetch boundary (api) marked them from the structured refusal:
// katy busy through brij's retries (code busy, status 503) is a note that fades, not an error to dismiss.
var SOFT = Object.create(null);
function softRefusal(status, body) {
	if (status === 503 && body && body.code === "busy" && typeof body.error === "string") SOFT[body.error] = true;
	return body;
}
function toast(text, kind) {
	try {
		if (window.parent !== window && typeof window.parent.brijToast === "function") return window.parent.brijToast(text, kind);
	} catch (e) {}
	return brijToast(text, kind);
}
`;

export const DIALOG_CSS = String.raw`
dialog.ask{box-sizing:border-box;width:min(440px,calc(100vw - 32px));max-height:calc(100vh - 32px);overflow:auto;padding:16px 18px;border:1px solid var(--line);border-radius:12px;background:var(--panel);color:var(--ink);box-shadow:0 12px 40px rgba(0,0,0,.28);font:14px/1.45 system-ui,-apple-system,Segoe UI,sans-serif}
dialog.ask::backdrop{background:rgba(0,0,0,.4)}
dialog.ask h2{margin:0 0 6px;font-size:15px;line-height:1.3;overflow-wrap:anywhere}
dialog.ask p{margin:0 0 16px;font-size:13.5px;color:var(--ink);overflow-wrap:anywhere}
dialog.ask .found{margin:-6px 0 16px;padding:8px 10px;max-height:30vh;overflow:auto;border:1px solid var(--line);border-radius:8px;background:var(--bg);font:12.5px/1.5 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere}
dialog.ask .found mark{background:var(--bad);color:var(--on);border-radius:3px;padding:0 2px}
dialog.ask .acts{display:flex;flex-wrap:wrap;gap:8px;justify-content:flex-end}
dialog.ask button{font:inherit;font-size:13.5px;min-height:32px;padding:4px 14px;border-radius:8px;border:1px solid var(--line);background:var(--chip,var(--bg));color:var(--ink);cursor:pointer}
dialog.ask button.yes{background:var(--accent);border-color:var(--accent);color:var(--on)}dialog.ask button.yes.danger{background:var(--bad);border-color:var(--bad)}
dialog.ask button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
@media (pointer:coarse){dialog.ask button{min-height:44px;min-width:44px}}
`;

/**
 * The client's own confirm: askPilot({ title, text, yes, no, danger }) resolves true for the confirm button, false for
 * Cancel, Esc or a click outside, in a modal dialog in the page. With `alt`, a third button, which resolves "alt"; with
 * `found` ([{ before, hit, after }]), the lines it is about, each hit marked. The browser's own confirm, alert and prompt dialogs are never
 * used: some embedded browsers (Claude Code's among them) block them. The dialog is modal (showModal: the rest of the
 * page is inert), its Tab stays on its own buttons, the focus starts on the confirm button (Enter confirms, as a native
 * confirm does; on Cancel for a destructive one, danger) and goes back where it was once it closes. One at a time: a second ask first cancels the one open. In a
 * frame (/katy), it opens on the brij page's own, as a toast does.
 */
export const DIALOG = String.raw`
function brijAsk(o) {
	o = o || {};
	var old = document.getElementById("brijask");
	if (old && typeof old.cancelAsk === "function") old.cancelAsk();
	return new Promise(function (resolve) {
		var back = document.activeElement;
		var d = document.createElement("dialog");
		d.id = "brijask";
		d.className = "ask";
		d.setAttribute("data-testid", "ask");
		d.setAttribute("aria-labelledby", "brijask-title");
		var h = document.createElement("h2");
		h.id = "brijask-title";
		h.textContent = String(o.title || "Are you sure?");
		d.appendChild(h);
		var p = document.createElement("p");
		p.id = "brijask-text";
		p.textContent = String(o.text || "");
		if (o.text) { d.appendChild(p); d.setAttribute("aria-describedby", "brijask-text"); }
		if (o.found && o.found.length) {
			var found = document.createElement("div");
			found.className = "found";
			found.setAttribute("data-testid", "ask-found");
			o.found.forEach(function (f) {
				var line = document.createElement("div");
				[["span", f.before], ["mark", f.hit], ["span", f.after]].forEach(function (part) {
					var e = document.createElement(part[0]);
					e.textContent = String(part[1] || "");
					line.appendChild(e);
				});
				found.appendChild(line);
			});
			d.appendChild(found);
		}
		var acts = document.createElement("div");
		acts.className = "acts";
		var no = document.createElement("button");
		no.type = "button";
		no.textContent = String(o.no || "Cancel");
		no.setAttribute("data-testid", "ask-no");
		var yes = document.createElement("button");
		yes.type = "button";
		yes.className = "yes" + (o.danger ? " danger" : "");
		yes.textContent = String(o.yes || "OK");
		yes.setAttribute("data-testid", "ask-yes");
		var alt = null;
		if (o.alt) {
			alt = document.createElement("button");
			alt.type = "button";
			alt.textContent = String(o.alt);
			alt.setAttribute("data-testid", "ask-alt");
			alt.addEventListener("click", function () { finish("alt"); });
		}
		var stops = alt ? [no, alt, yes] : [no, yes];
		stops.forEach(function (b) { acts.appendChild(b); });
		d.appendChild(acts);
		var settled = false;
		var finish = function (answer) {
			if (settled) return;
			settled = true;
			try { if (d.open && typeof d.close === "function") d.close(); } catch (e) {}
			if (d.parentNode) d.parentNode.removeChild(d);
			// The focus goes back where it was; to the same control (by its test id) when a redraw replaced it meanwhile.
			var tid = back && typeof back.getAttribute === "function" ? back.getAttribute("data-testid") : null;
			// A test id a selector can't take (a quote in it) leaves the focus where it is: never an unsettled ask.
			try { if (back && !document.body.contains(back) && tid && typeof document.querySelector === "function") back = document.querySelector('[data-testid="' + tid + '"]'); } catch (e) { back = null; }
			if (back && typeof back.focus === "function" && document.body.contains(back)) back.focus();
			resolve(answer);
		};
		d.cancelAsk = function () { finish(false); };
		no.addEventListener("click", function () { finish(false); });
		yes.addEventListener("click", function () { finish(true); });
		// Esc: the dialog's cancel (showModal), and the key itself where there is none.
		d.addEventListener("cancel", function (ev) { ev.preventDefault(); finish(false); });
		d.addEventListener("keydown", function (ev) {
			if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); finish(false); return; }
			// Tab and Shift+Tab cycle through the buttons, never out to the page.
			if (ev.key === "Tab") { ev.preventDefault(); stops[(stops.indexOf(document.activeElement) + (ev.shiftKey ? stops.length - 1 : 1)) % stops.length].focus(); }
		});
		// A click on the backdrop (outside the dialog's box) cancels.
		d.addEventListener("click", function (ev) {
			if (ev.target !== d || typeof d.getBoundingClientRect !== "function") return;
			var r = d.getBoundingClientRect();
			if (ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom) finish(false);
		});
		document.body.appendChild(d);
		if (typeof d.showModal === "function") d.showModal();
		else d.setAttribute("open", "");
		// The focus starts on the confirm button, so Enter confirms as a native confirm does; on a destructive ask (danger:
		// Delete, Fire) on Cancel, so a stray Enter never deletes: Tab, then Enter, confirms.
		(o.danger ? no : yes).focus();
	});
}
window.brijAsk = brijAsk;
function askPilot(o) {
	try {
		if (window.parent !== window && typeof window.parent.brijAsk === "function") return window.parent.brijAsk(o);
	} catch (e) {}
	return brijAsk(o);
}
`;


const JS = String.raw`
"use strict";
// Connection: "connecting", "connected", or "disconnected" (retrying with backoff). Messages typed while disconnected
// wait in this browser's outbox (localStorage) and send, in order, once brij is back.
var KEY = "brij-outbox-" + location.port;
var S = { search: "", cool: {}, closed: {}, requesting: {}, helping: {}, asking: {}, threadMountActions: {}, threadMountActionsLoading: {}, actions: null, threadMenu: null, approvals: [], deciding: {}, approvalReview: false, brij: null, messages: [], threads: {}, newByEffort: {}, effort: null, effortFollow: undefined, switchSeen: undefined, switchAsking: false, view: loadView(), replyTo: null, tabs: loadTabs(), tabTrail: [], tabBack: {}, lastReply: null, lastSent: {}, inflight: {}, attach: {}, lastAck: null, decisions: [], conn: "connecting", attempt: 0, nextAt: 0, lastPing: 0, why: "", authLost: false, outbox: loadOutbox(), flushing: false, includeParked: loadIncludeParked(), parkedByLink: loadParkedByLink(), parking: {}, editTitle: null, editTitleText: "", renaming: {} };
var es = null;
var retryTimer = null;
var $ = function (id) { return document.getElementById(id); };
function el(tag, cls, text) {
	var e = document.createElement(tag);
	if (cls) e.className = cls;
	if (text !== undefined) e.textContent = text;
	return e;
}
function loadOutbox() {
	try {
		var v = JSON.parse(localStorage.getItem(KEY) || "[]");
		return Array.isArray(v) ? v : [];
	} catch (e) { return []; }
}
function saveOutbox() {
	try { localStorage.setItem(KEY, JSON.stringify(S.outbox)); } catch (e) {}
}
// Include parked (the Open tab's checkbox): off by default, this browser remembers it (localStorage), and whether a link
// ticked it (opening a parked thread: "link") rather than the pilot ("1"), so the box can say why parked threads show.
function includeParkedKey() { return "brij-include-parked-" + location.port; }
function includeParkedSaved() { try { return localStorage.getItem(includeParkedKey()); } catch (e) { return null; } }
function loadIncludeParked() { var v = includeParkedSaved(); return v === "1" || v === "link"; }
function loadParkedByLink() { return includeParkedSaved() === "link"; }
function saveIncludeParked() { try { if (S.includeParked) localStorage.setItem(includeParkedKey(), S.parkedByLink ? "link" : "1"); else localStorage.removeItem(includeParkedKey()); } catch (e) {} }
// The Snoozed tab (brij#91): this browser remembers it (localStorage), as it does Include parked, so a reload stays on it;
// any other tab reloads on Open. Saved on each draw of the tabs, written only when it changes.
function viewKey() { return "brij-view-" + location.port; }
function loadView() { try { return localStorage.getItem(viewKey()) === "snoozed" ? "snoozed" : "open"; } catch (e) { return "open"; } }
function saveView() { try { var on = S.view === "snoozed"; if (on === (localStorage.getItem(viewKey()) === "snoozed")) return; if (on) localStorage.setItem(viewKey(), "snoozed"); else localStorage.removeItem(viewKey()); } catch (e) {} }
// Every write from this page carries its approver key: it proves the pilot acted here, which also brings them back from
// away (auto-return: a click or typing in the chat means the pilot is back, with no toggle needed). Scrolling and
// reading send nothing.
function api(path, body) {
	var b = body || {};
	if (b.key === undefined) b.key = APPROVER;
	return fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }).then(function (r) {
		return r.json().then(function (j) { return { ok: r.ok, status: r.status, body: softRefusal(r.status, j) }; });
	});
}
// A time as the feed shows it: "15:40" today, "Mon 7 Dec 15:40" before; full date and time on hover (when).
function clock(iso) {
	if (!iso) return "";
	var d = new Date(iso);
	var t = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
	return d.toDateString() === new Date().toDateString() ? t : d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" }) + " " + t;
}
function when(iso) {
	var e = el("span", "", clock(iso));
	if (iso) e.title = new Date(iso).toLocaleString();
	return e;
}
function connected() { return S.conn === "connected"; }
// Katy's presence, as katy:rpc reports it (null until brij reads katy, which owns the conversation): listening, busy,
// stale or disconnected. brij works without katy: the header says "no katy" and messages wait for the next one.
function katy() { return (S.brij && S.brij.katy) || null; }
function katyName() { var k = katy(); return (k && k.name) || "katy"; }
function listening() { return connected() && Boolean(katy()) && katy().state === "listening"; }
// The conversation's source: katy:rpc ready, starting, or missing (the hero doesn't wear the katy cape, which is not the
// same as no katy session: then there is no chat at all).
function convState() { return (S.brij && S.brij.conversation && S.brij.conversation.state) || "starting"; }
// Busy (katy at work, the conversation served): the header shows only the amber dot; its tooltip says busy.
function katyBusy() { var k = katy(); return Boolean(k) && k.state === "busy" && ["missing", "refused", "starting"].indexOf(convState()) < 0; }
function katyText() {
	var k = katy();
	if (convState() === "missing" || convState() === "refused") return "no katy cape: no chat until this hero wears it";
	if (convState() === "starting") return "starting katy...";
	if (!k || k.state === "disconnected") return "no katy: messages wait for the next katy";
	if (k.state === "busy") return katyName() + " is busy: messages wait for its next wait";
	if (k.state === "stale") return katyName() + " has gone quiet (stale)";
	return "connected: listening";
}
// katy's status on the Katy button (the session pill gave its room back to the header, its status rolled into the
// button that goes to /katy): a dot on the button, green listening, amber busy or starting, red stale or brij
// disconnected, grey with no katy session; the session in full is its tooltip and label, and /katy's top line.
function katyLevel() {
	if (!connected()) return "bad";
	if (listening()) return "ok";
	var k = katy();
	if (convState() === "missing" || convState() === "refused") return "bad";
	if (convState() === "starting" || (k && k.state === "busy")) return "warn";
	return k && k.state === "stale" ? "bad" : "off";
}
function sessionText() {
	var status = connected() ? (listening() ? "connected: listening" : "connected, " + katyText()) : S.conn === "connecting" ? "connecting..." : "disconnected: commands won't be heard";
	var k = katy();
	var who = k && k.session ? katyName() + " \u00b7 " + (k.harness ? k.harness + " " : "") + "session " + String(k.session).slice(0, 8) + (k.since ? ", since " + clock(k.since) : "") : S.brij ? katyName() + ": not here" : katyName();
	return who + " (" + status + ")";
}
function renderHeader() {
	var b = S.brij;
	var level = listening() ? "ok" : connected() ? "warn" : "bad";
	$("bar").className = level;
	var status = sessionText();
	var dot = $("session");
	dot.className = "dot " + katyLevel();
	$("leftkaty").title = "Katy: " + status + ". Opens katy's agents";
	$("leftkaty").setAttribute("aria-label", "Katy: " + status);
	// The hero katy ships from (brij's own with no katy): the header's name, and the phone sheet's top line.
	var h = b && b.hero;
	if (h && h.name) ["heroname", "lefthero"].forEach(function (id) {
		var a = $(id);
		if (a.textContent !== h.name) a.textContent = h.name;
		a.title = "The hero: " + h.name + (h.title ? " \u2014 " + h.title : "") + ". Opens /hero";
	});
	// The mounted page's title (a cape's header(): the current dash's title, or a muted "No dash"): the header's centre, and
	// on a phone the sheet's top line after the hero name. Empty without a mount, the column kept.
	var dh = b && b.header;
	["dashtitle", "leftdash"].forEach(function (id) {
		var a = $(id);
		var text = dh ? dh.text : "";
		if (a.textContent !== text) a.textContent = text;
		a.className = dh && dh.tone === "muted" ? "muted" : "";
		["href", "title", "aria-label"].forEach(function (n) { a.removeAttribute(n); });
		if (!dh) return;
		a.setAttribute("href", dh.href);
		a.setAttribute("title", dh.tooltip + ". Opens " + dh.mount);
		a.setAttribute("aria-label", dh.label);
	});
	var conn = $("conn");
	conn.textContent = "";
	if (connected()) {
		// Listening and busy are just the dot, green or amber (its tooltip says which); anything else is spelled out.
		if (!listening() && !katyBusy()) conn.appendChild(el("span", "", katyText()));
	} else if (S.conn === "connecting") {
		conn.appendChild(el("span", "", "connecting..."));
	}
	renderConnStrip();
	renderPresence();
	renderPresenceNow();
	renderBanner();
}
// Lost brij: the strip above the header says so, the header keeps its one row (it squeezed the message and Retry in
// before). Its text updates in place, so Retry keeps focus through the once-a-second countdown, and the countdown
// (aria-live off) isn't read out every second; the full text is the tooltip when a narrow window truncates it.
function renderConnStrip() {
	var strip = $("connstrip"), text = $("conntext"), msg = $("connmsg"), detail = $("conndetail");
	if (S.conn !== "disconnected") {
		if (!strip.hidden) { strip.hidden = true; msg.textContent = ""; detail.textContent = ""; text.removeAttribute("title"); }
		return;
	}
	var head = "disconnected: commands won't be heard";
	var secs = Math.max(0, Math.ceil((S.nextAt - Date.now()) / 1000));
	var more = (S.why ? S.why + "; " : "") + (secs > 0 ? "reconnecting in " + secs + " s" : "reconnecting now") + " (attempt " + S.attempt + ")" + (S.outbox.length ? "; messages wait here until then" : "") + (S.authLost ? "; this link's token no longer works: open the link brij:status prints" : "");
	if (msg.textContent !== head) msg.textContent = head;
	if (detail.textContent !== more) detail.textContent = more;
	text.title = head + "; " + more;
	strip.hidden = false;
}
// The pilot's presence, held by katy (an away toggle with a third state that winds katy's team down), set by this switch
// through katy; hidden until katy reports one. Its three states are named for what
// katy's team does: Ship (stored as here), Tidy (away) and Rest (stop); the stored values never change. Each is an icon
// with its own colour and shape (colour is never the only cue), a tooltip with its name and meaning, and an aria-label.
function presence() { return S.brij && S.brij.presence ? S.brij.presence.presence : null; }
var PRESENCES = [["here", "Ship", "You're watching: katy's team builds and lands, and approvals come to you"], ["away", "Tidy", "You're not watching: katy carries on within your rules and its asks wait for you. Anything you do here returns you to Ship"], ["stop", "Rest", "katy winds its team down: it starts nothing new and publishes nothing, running subagents stop at a safe point, and everything the next session needs is stored on disk. Only you leave Rest"]];
// katy's own name and meaning for a presence (\`labels\` on the presence, when katy sends them), else the built-in ones
// above: a katy that sends no presence labels. Its away rules aren't Tidy's low-risk-only ones, so the built-in meanings promise no more
// than any katy does: only katy's own labels (and labelled() below) say low-risk only.
function labelled() { var p = S.brij && S.brij.presence; return Boolean(p && p.labels && p.labels.away && typeof p.labels.away.meaning === "string" && p.labels.away.meaning); }
function presenceLabel(i) {
	var p = S.brij && S.brij.presence;
	var l = p && p.labels && p.labels[PRESENCES[i][0]];
	return l && typeof l.name === "string" && l.name && typeof l.meaning === "string" && l.meaning ? { name: l.name, meaning: l.meaning } : { name: PRESENCES[i][1], meaning: PRESENCES[i][2] };
}
// Each state's icon (16 px, currentColor, aria-hidden): Ship a rocket, Tidy a sparkle (not a broom: Sweep has one), Rest a moon.
var PRESENCE_ICONS = {
	here: [["path", { d: "M8 1.3c2.1 1.5 3.1 3.9 3.1 6.5v3H4.9v-3C4.9 5.2 5.9 2.8 8 1.3Z" }], ["circle", { cx: "8", cy: "6.4", r: "1.1" }], ["path", { d: "M4.9 8.6 3 10.4v2.4l1.9-1.1M11.1 8.6l1.9 1.8v2.4l-1.9-1.1M6.8 12.9 8 14.7l1.2-1.8" }]],
	away: [["path", { d: "M6.5 2.2 7.8 6l3.8 1.3-3.8 1.3-1.3 3.8-1.3-3.8L1.4 7.3 5.2 6Z" }], ["path", { d: "M12.6 9.6v4.6M10.3 11.9h4.6" }]],
	stop: [["path", { d: "M13.2 9.6A5.6 5.6 0 1 1 6.4 2.8a4.4 4.4 0 0 0 6.8 6.8Z" }]],
};
function presenceIcon(value) {
	if (typeof document === "undefined" || !document.createElementNS) return null;
	var ns = "http://www.w3.org/2000/svg";
	var svg = document.createElementNS(ns, "svg");
	[["viewBox", "0 0 16 16"], ["width", "15"], ["height", "15"], ["fill", "none"], ["stroke", "currentColor"], ["stroke-width", "1.6"], ["stroke-linecap", "round"], ["stroke-linejoin", "round"], ["aria-hidden", "true"], ["focusable", "false"]].forEach(function (a) { svg.setAttribute(a[0], a[1]); });
	PRESENCE_ICONS[value].forEach(function (p) {
		var n = document.createElementNS(ns, p[0]);
		Object.keys(p[1]).forEach(function (k) { n.setAttribute(k, p[1][k]); });
		svg.appendChild(n);
	});
	return svg;
}
// Rest's wind-down (katy-rpc 1.26.37): while resting, katy reports \`windDown\` on the presence: winding-down (subagents
// still run to a safe point), then safe (Safe to switch posted). The Rest button says which beside its moon and opens
// katy's Winding down thread. None (an older katy, or not resting): Rest as before.
function windDown() {
	var p = S.brij && S.brij.presence;
	var w = p && p.presence === "stop" ? p.windDown : null;
	return w && (w.state === "winding-down" || w.state === "safe") && typeof w.thread === "string" ? w : null;
}
// The names come from presenceLabel, so renaming the switch's presences changes them here too.
function stopLabel() {
	var w = windDown();
	var rest = presenceLabel(2);
	if (!w) return { text: rest.name, title: rest.name + ": " + rest.meaning, thread: null, state: null };
	if (w.state === "safe") return { text: "Safe to switch", title: "Katy has wound down and nothing runs: safe to start a new chat. Open the Winding down thread for the steps; choose " + presenceLabel(0).name + " or " + presenceLabel(1).name + " to resume", thread: w.thread, state: "safe" };
	return { text: "Winding down…", title: "Katy is winding down: running subagents stop at a safe point and report in the Winding down thread. Open it", thread: w.thread, state: "winding-down" };
}
// The switch lives in /katy (the left frame), for every layout: /katy's script mounts its empty box here
// (brijPresenceMount), and this page draws the buttons into it, so they keep this page's approver key, Rest's ask and the
// wind-down link. A box whose frame moved on (its document has no window) is dropped. The top bar keeps a read-only
// indicator of the current presence (renderPresenceNow), which opens /katy.
var presenceMount = null;
function presenceBox() {
	if (presenceMount && !(presenceMount.ownerDocument && presenceMount.ownerDocument.defaultView)) presenceMount = null;
	return presenceMount || $("presence");
}
if (typeof window !== "undefined") window.brijPresenceMount = function (box) { presenceMount = box || null; renderPresence(); return true; };
function renderPresence() {
	var box = presenceBox();
	if (!box) return;
	box.textContent = "";
	var now = presence();
	if (!now) return;
	PRESENCES.forEach(function (p, i) {
		var label = presenceLabel(i);
		var stop = p[0] === "stop" ? stopLabel() : null;
		var b = el("button", p[0] + (now === p[0] ? " on" : "") + (stop && stop.state ? " " + stop.state : ""));
		b.type = "button";
		var icon = presenceIcon(p[0]);
		if (icon) b.appendChild(icon);
		// Rest winding down or safe to switch: the words beside the moon, as #93 showed them.
		if (stop && stop.state) b.appendChild(el("span", "wd", stop.text));
		b.title = stop ? stop.title : label.name + ": " + label.meaning;
		b.setAttribute("aria-label", stop && stop.state ? label.name + ": " + stop.text : label.name);
		b.setAttribute("role", "radio");
		b.setAttribute("aria-checked", now === p[0] ? "true" : "false");
		b.setAttribute("data-testid", "presence-" + p[0]);
		b.setAttribute("data-name", label.name);
		if (stop && stop.state) b.setAttribute("data-wind-down", stop.state);
		b.onclick = function () {
			// Resting and winding down: the button opens the Winding down thread.
			if (stop && stop.thread && presence() === "stop") { if (typeof window.brijOpenThread === "function") window.brijOpenThread(stop.thread); return; }
			if (presence() === p[0]) return;
			var set = function () { api("/api/presence", { presence: p[0], key: APPROVER }).then(function (r) { if (r && r.body && r.body.error && typeof toast === "function") toast(r.body.error, "error"); }); };
			if (p[0] !== "stop") { set(); return; }
			// Rest asks first, in the page (askPilot, never the browser's own confirm dialog).
			askPilot({ title: label.name + "?", text: "katy winds its team down: it starts nothing new, publishes nothing, and tells running subagents to stop at a safe point, until you choose " + presenceLabel(0).name + " or " + presenceLabel(1).name + ".", yes: label.name, no: "Cancel" }).then(function (yes) { if (yes) set(); });
		};
		box.appendChild(b);
	});
	// On /katy, the chosen state's meaning under the switch: a touch screen shows no tooltips.
	var doc = box.ownerDocument;
	var say = doc && doc !== document && typeof doc.getElementById === "function" ? doc.getElementById("presencesay") : null;
	if (say) { var at = PRESENCES.map(function (p) { return p[0]; }).indexOf(now); var st = now === "stop" ? stopLabel() : null; say.textContent = st && st.state ? st.title : presenceLabel(at < 0 ? 0 : at).meaning; }
}
// The top bar's presence indicator: the current state's icon, in its colour, read-only; a click or tap opens /katy, where
// the switch is (the sheet on a phone). Hidden until katy reports a presence.
function renderPresenceNow() {
	var b = $("presencenow");
	if (!b) return;
	var now = presence();
	b.hidden = !now;
	if (!now) return;
	var i = PRESENCES.map(function (p) { return p[0]; }).indexOf(now);
	var label = presenceLabel(i < 0 ? 0 : i);
	var stop = now === "stop" ? stopLabel() : null;
	b.className = "glyph " + now + (stop && stop.state ? " " + stop.state : "");
	b.textContent = "";
	var icon = presenceIcon(now);
	if (icon) b.appendChild(icon);
	var said = stop && stop.state ? label.name + " (" + stop.text + ")" : label.name;
	b.title = "Your presence: " + said + ". " + (stop ? stop.title : label.meaning) + ". Change it in Katy";
	b.setAttribute("aria-label", "Your presence: " + said + ". Change it in Katy");
	b.setAttribute("data-presence", now);
}
// This page's brij and version (from its HTML) against the server's: a page from before a restart has an old approver
// key, so it must reload to approve; a newer version needs a reload to show.
function stale() { return Boolean(S.brij && S.brij.boot && S.brij.boot !== BOOT); }
function newVersion() { return Boolean(S.brij && S.brij.version && S.brij.version.hash !== VERSION); }
function renderBanner() {
	var box = $("banner");
	box.textContent = "";
	var b = S.brij;
	if (presence() === "stop") {
		var sl = el("div", "bannerline stopped");
		sl.setAttribute("data-testid", "stop-banner");
		sl.setAttribute("role", "alert");
		sl.appendChild(el("b", "", presenceLabel(2).name + "."));
		sl.appendChild(el("span", "", "katy winds its team down: it starts no subagents and makes no pushes, merges, lands or PRs; running subagents stop at a safe point. Reads go on. Choose " + presenceLabel(0).name + " or " + presenceLabel(1).name + " to resume."));
		var wl = stopLabel();
		if (wl.thread) {
			var wb = el("button", "link", wl.state === "safe" ? "Safe to switch: see how" : "Winding down: see the thread");
			wb.type = "button";
			wb.setAttribute("data-testid", "wind-down-link");
			wb.onclick = function () { if (typeof window.brijOpenThread === "function") window.brijOpenThread(wl.thread); };
			sl.appendChild(wb);
		}
		box.appendChild(sl);
	} else if (presence() === "away") {
		var al = el("div", "bannerline away");
		al.setAttribute("data-testid", "away-banner");
		var waiting = S.decisions.length + (S.decisions.length === 1 ? " decision" : " decisions") + " waiting.";
		var said;
		// Tidy's low-risk work merges nothing, so its banner counts no PRs; the away of a katy that sends no presence labels may, so it still does.
		if (labelled()) said = "katy's team does only low-risk work and never blocks on you: " + waiting;
		else {
			var since = S.brij.presence.since || "";
			var prs = 0;
			S.messages.forEach(function (m) {
				if (m.from === "session" && m.kind === "look" && m.at >= since) prs++;
				(m.replies || []).forEach(function (r) { if (r.kind === "look" && r.at >= since) prs++; });
			});
			said = "katy carries on within your rules and never blocks on you: " + prs + (prs === 1 ? " PR" : " PRs") + " for you so far, " + waiting;
		}
		al.appendChild(el("b", "", presenceLabel(1).name + "."));
		al.appendChild(el("span", "", said + (S.brij.presence.by === "timeout" ? " (Your idle timer ran out.)" : "") + " Do anything here to come back to " + presenceLabel(0).name + "."));
		box.appendChild(al);
	}
	if (stale()) {
		var line = el("div", "bannerline new");
		var v = b.version;
		var say = el("span", "");
		say.appendChild(el("b", "", newVersion() ? "New version" : "Brij restarted"));
		line.appendChild(say);
		say.appendChild(el("span", "", newVersion() ? ": reload to get it" + (v && v.subject ? " (" + v.hash + " " + v.subject + ")" : "") : ": reload this page" + (S.approvals.length ? " to approve" : "")));
		var r = el("button", "primary", "Reload");
		r.type = "button";
		r.onclick = function () { location.reload(); };
		line.appendChild(r);
		box.appendChild(line);
	}
	if (b && b.preview) box.appendChild(previewLine(b.preview));
	var pl = b && b.pins && !pinsDismissed(b.pins) ? pinsLine(b, b.pins) : null;
	if (pl) box.appendChild(pl);
	// The pins line says brij's restart already (and a dismissed one stays dismissed): the update line would say it twice.
	if (b && b.update && !pinsNameBrij(b.pins)) box.appendChild(updateLine(b, b.update));
}
// A preview (a control in brij for the restart, and a banner that can be collapsed): brij run from a checkout says
// which branch and commit it runs, not the hero's pin; it and the update line collapse to one line, kept collapsed
// (per update, per preview commit) until a newer one comes; Ask Katy to restart sends Katy a message.
var BANNER_KEY = "brij-banner-folded-" + location.port;
function bannerFolded(key) { try { return localStorage.getItem(BANNER_KEY + "-" + key.kind) === key.id; } catch (e) { return false; } }
function foldBanner(key, on) { try { if (on) localStorage.setItem(BANNER_KEY + "-" + key.kind, key.id); else localStorage.removeItem(BANNER_KEY + "-" + key.kind); } catch (e) {} renderBanner(); }
function foldButton(key, folded, what) {
	var f = el("button", "small linkish fold", folded ? "Show" : "Collapse");
	f.type = "button";
	f.setAttribute("aria-expanded", folded ? "false" : "true");
	f.setAttribute("aria-label", (folded ? "Show " : "Collapse ") + what);
	f.setAttribute("data-testid", "banner-fold-" + key.kind);
	f.onclick = function () { foldBanner(key, !folded); };
	return f;
}
function previewLine(p) {
	var key = { kind: "preview", id: p.branch + "@" + p.sha };
	var folded = bannerFolded(key);
	var l = el("div", "bannerline preview");
	l.setAttribute("data-testid", "preview-banner");
	var t = el("span", "");
	t.appendChild(el("b", "", "Preview"));
	t.appendChild(el("span", "", " " + p.branch + " " + p.sha));
	if (!folded) t.appendChild(el("span", "mute", ": this brij runs a checkout (" + p.dir + "), not the hero's pinned brij" + (p.pinned ? " (" + p.pinned + ")" : "") + ". brij:stop, then brij:serve, goes back to the pin"));
	l.appendChild(t);
	l.appendChild(foldButton(key, folded, "the preview banner"));
	return l;
}
// What "Ask Katy to restart" sends: the port is the one brij listens on (its state's), not the page's, which differs
// when the page comes through a forwarded port or a proxy; the page's only when the state has none.
function restartText(b, up, pagePort) {
	var port = b.port || pagePort;
	return "Restart brij to get " + (up.preview ? (b.preview ? b.preview.branch + " " : "") + up.to + " (from the preview checkout" + (b.preview ? " " + b.preview.dir : "") + ")" : up.to + " (from " + up.from + ")") + ": brij:stop, then start it again on port " + port + ", the same token, so my open page reloads.";
}
function updateLine(b, up) {
	var key = { kind: "update", id: up.to };
	var folded = bannerFolded(key);
	var u = el("div", "bannerline update");
	u.setAttribute("data-testid", "update-banner");
	var us = el("span", "");
	us.appendChild(el("b", "", up.preview ? "Preview update" : "Brij update"));
	u.appendChild(us);
	us.appendChild(el("span", "", up.preview ? ": " + (b.preview ? b.preview.branch : "the checkout") + " moved (" + up.from + " to " + up.to + "): restart brij from the checkout to get it" : ": restart brij to get it (" + up.from + " to " + up.to + "): brij:stop, then brij:serve"));
	var ask = el("button", "small", "Ask Katy to restart");
	ask.type = "button";
	ask.setAttribute("data-testid", "ask-restart");
	ask.title = "Sends Katy a message asking Katy to restart brij, at the same port and token, so this page just reloads";
	ask.disabled = stale() || !conversationReady();
	ask.onclick = function () {
		ask.disabled = true;
		var text = restartText(b, up, location.port);
		api("/api/message", { text: text, effort: askEffort(), key: APPROVER }).then(function (r) {
			if (!r.ok) { ask.disabled = false; notify((r.body && r.body.error) || "Katy didn't get it"); return; }
			toast("Asked Katy to restart brij: this page reloads once it is back", "info");
		}, function () { ask.disabled = false; notify("brij isn't answering: the message wasn't sent"); });
	};
	u.appendChild(ask);
	u.appendChild(foldButton(key, folded, "the update banner"));
	if (!folded) {
		var ul = el("ul", "");
		up.commits.slice(0, 5).forEach(function (c) { ul.appendChild(el("li", "", c.hash + " " + c.subject)); });
		if (up.commits.length > 5) ul.appendChild(el("li", "", "and " + (up.commits.length - 5) + " more"));
		u.appendChild(ul);
	}
	return u;
}
// The hero's trunk pins a katy or brij other than the one running (pin-notice.ts): which moved (running..pinned, and
// how many commits when brij can count them), what gets it (git pull, seed, restart brij), dismissed per set of new
// pins and remembered in this browser, so the next move shows it again.
var PINS_KEY = "brij-pins-dismissed-" + location.port;
function pinsKey(p) { return p.capes.map(function (c) { return c.cape + "@" + c.trunk; }).join(","); }
function pinsDismissed(p) { try { return localStorage.getItem(PINS_KEY) === pinsKey(p); } catch (e) { return false; } }
function dismissPins(p) { try { localStorage.setItem(PINS_KEY, pinsKey(p)); } catch (e) {} renderBanner(); }
function capeName(c) { return c === "katy" ? "Katy" : c === "brij" ? "Brij" : c; }
// Whether the pins name brij: then the update line stays hidden, shown or dismissed, for the same move of brij.
function pinsNameBrij(p) { return Boolean(p && p.capes && p.capes.some(function (c) { return c.cape === "brij"; })); }
// When the checkout is on a branch other than the trunk's, \`git pull\` doesn't bring the trunk in: what to say instead.
function pullCaveat(p) {
	var on = p.trunk.replace(/^origin\//, "");
	return p.branch && p.branch !== on ? "this checkout is on " + p.branch + ": bring " + p.trunk + " in, or pull on " + on : "";
}
function pinsSteps(b, p) {
	var steps = [];
	if (p.steps.indexOf("pull") >= 0) {
		var caveat = pullCaveat(p);
		steps.push({ cmd: "git pull", note: caveat ? " (" + caveat + ")" : "" });
	}
	if (p.steps.indexOf("seed") >= 0) steps.push({ cmd: "npx -y nosedive@dev seed", note: "" });
	steps.push({ cmd: "npx -y nosedive@dev brij:restart", note: " (or Ask Katy to restart; brij starts its katy:rpc again)" });
	return steps;
}
function pinsAskText(b, p) {
	var port = b.port || location.port;
	var caveat = p.steps.indexOf("pull") >= 0 ? pullCaveat(p) : "";
	var pre = p.steps.indexOf("pull") >= 0 || p.steps.indexOf("seed") >= 0 ? "bring this checkout to " + p.trunk + "'s pins (" + pinsSteps(b, p).slice(0, -1).map(function (s) { return s.cmd; }).join(", then ") + (caveat ? "; " + caveat : "") + "), then " : "";
	return "The hero's " + p.trunk + " pins " + p.capes.map(function (c) { return c.cape + " " + c.trunk.slice(0, 7) + " (running " + c.running.slice(0, 7) + ")"; }).join(" and ") + ": " + pre + "restart brij on port " + port + ", the same token, so my open page reloads.";
}
function pinsLine(b, p) {
	if (!p || !p.capes || !p.capes.length) return null;
	var l = el("div", "bannerline update pins");
	l.setAttribute("data-testid", "pins-banner");
	l.setAttribute("role", "status");
	var t = el("span", "");
	var names = p.capes.map(function (c) { return capeName(c.cape); });
	t.appendChild(el("b", "", names.join(" and ") + " updated on " + p.trunk));
	var said = p.capes.map(function (c) { return c.cape + " " + c.running.slice(0, 7) + ".." + c.trunk.slice(0, 7) + (typeof c.commits === "number" ? " (" + c.commits + (c.commits === 1 ? " commit" : " commits") + ")" : ""); }).join(", ");
	var cur = p.current && p.current.length ? "; " + p.current.join(" and ") + (p.current.length === 1 ? " is" : " are") + " current" : "";
	t.appendChild(el("span", "", ": " + said + cur + ". To run " + (names.length > 1 ? "them" : "it") + ":"));
	l.appendChild(t);
	var ask = el("button", "small", "Ask Katy to restart");
	ask.type = "button";
	ask.setAttribute("data-testid", "pins-ask");
	ask.title = "Sends Katy a message asking Katy to get the new pins and restart brij, at the same port and token, so this page just reloads";
	ask.disabled = stale() || !conversationReady();
	ask.onclick = function () {
		ask.disabled = true;
		api("/api/message", { text: pinsAskText(b, p), effort: askEffort(), key: APPROVER }).then(function (r) {
			if (!r.ok) { ask.disabled = false; notify((r.body && r.body.error) || "Katy didn't get it"); return; }
			toast("Asked Katy to restart brij: this page reloads once it is back", "info");
		}, function () { ask.disabled = false; notify("brij isn't answering: the message wasn't sent"); });
	};
	l.appendChild(ask);
	var d = el("button", "small linkish fold", "Dismiss");
	d.type = "button";
	d.setAttribute("data-testid", "pins-dismiss");
	d.setAttribute("aria-label", "Dismiss the update notice until the pins move again");
	d.onclick = function () { dismissPins(p); };
	l.appendChild(d);
	var ol = el("ol", "");
	ol.setAttribute("data-testid", "pins-steps");
	pinsSteps(b, p).forEach(function (s) {
		var li = el("li", "");
		li.appendChild(el("code", "", s.cmd));
		if (s.note) li.appendChild(el("span", "mute", s.note));
		ol.appendChild(li);
	});
	l.appendChild(ol);
	return l;
}
// A pilot message's state, from katy's queue: queued (no katy has it yet: "waiting for katy" while none is connected),
// sent (a katy wait has it), heard, answered, retracted; flagged once a connected katy hasn't heard it for 60 s.
function katyHere() { var k = katy(); return Boolean(k) && k.state !== "disconnected"; }
function stateChip(m) {
	// An effort switch's request reads as katy's switchover: switching, ready, or failed (it settles).
	if (m.switch) {
		var w = switchOf({ id: m.thread || m.id, messages: [m] });
		var sl = w.state === "ready" ? "ready" : w.state === "failed" ? "failed" : w.state === "stale" ? "no word from katy" : "switching\u2026";
		var sc = el("span", "state " + (w.state === "ready" ? "answered" : w.state === "failed" ? "failed" : w.state === "stale" ? "late" : "heard"), sl);
		sc.setAttribute("data-testid", "switch-state");
		if (w.state === "failed") sc.title = "katy couldn't check out " + w.to + (w.branch ? ": you're still on " + w.branch : "") + "; its thread says what to do";
		if (w.state === "stale") sc.title = "Neither katy nor brij is running this switch, and katy never said how it ended: its thread says how far it got";
		return sc;
	}
	var late = (m.state === "sent" || m.state === "queued") && katyHere() && Date.now() - Date.parse(m.at) > 60000;
	var label = m.state === "held" ? "sending in " + Math.max(0, Math.ceil((Date.parse(m.sendAt) - Date.now()) / 1000)) + "..." : late ? "sent, not heard yet" : m.state === "queued" ? (katyHere() ? "sent" : "waiting for katy") : m.state;
	var c = el("span", "state " + (late ? "late" : m.state), label);
	if (m.state === "queued" && !katyHere()) c.title = "No katy is connected: it waits in katy's queue and reaches the next katy, in order";
	return c;
}
function threadOf(m) { return m.thread || m.id; }
function threadState(id) { return (S.threads[id] && S.threads[id].state) || "open"; }
// The messages grouped by thread, in the order each thread started.
function threadList() {
	var order = [];
	var by = {};
	S.messages.forEach(function (m) {
		var t = threadOf(m);
		if (!by[t]) { by[t] = []; order.push(t); }
		by[t].push(m);
	});
	return order.map(function (t) { return { id: t, state: threadState(t), messages: by[t] }; });
}
// Threads by effort (katy-rpc 1.3.0): each thread belongs to an effort, or to none (the hero: its trunk, outside any effort). The picker filters the chat by
// one effort, "Hero (no effort)", or All; it follows katy's current effort until the pilot picks another, and again whenever
// katy switches. Filtering never moves the checkout: that is Check out….
function effortsInfo() { return (S.brij && S.brij.efforts) || null; }
function katyEffort() { var e = effortsInfo(); return (e && e.current) || "hero"; }
// Where katy has the checkout: an effort, "hero" (katy says hero, or main before katy-rpc 1.26.22; brij reads both as hero), or null on a branch no effort records to (a feat branch, a detached
// HEAD): then no pill is current, and the branch chip says so.
function katyAt() { var e = effortsInfo(); return e && e.mode === "none" ? null : katyEffort(); }
// The filter: an effort's name, "hero" (Hero: no effort) or "*" (All).
function filterEffort() { return S.effort || katyEffort(); }
// katy's focus as an icon, not a "focused" pill (it marks the effort katy has in focus, read mechanically from the git
// branch): a crosshair in
// currentColor, its name and tooltip saying where the main checkout is and which effort branch it records to. Mechanical:
// katy:efforts reads it from the main checkout's git branch.
function focusTip(info, name) {
	var e = ((info && info.efforts) || []).filter(function (x) { return x.name === name; })[0];
	var on = (info && info.branch) || "a detached HEAD";
	var to = name === "hero" ? "" : e && e.branch && e.branch !== on ? e.branch : "";
	return (name === "hero" ? "katy's focus: the hero, work on the hero's trunk, outside any effort; the main checkout is on " + on : "katy's focus: the main checkout is on " + on + (to ? " \u2192 " + to : "")) + ". Mechanical: katy:efforts reads it from the main checkout's git branch";
}
// Whose effort the pilot is helping on: the effort's lead when katy:efforts says this pilot doesn't lead it (its row's
// "mine: false"; katy-rpc 1.26.65 switches to another pilot's effort as its helper, "helper: true"), else null: shown
// whenever "mine" is false, never with no "mine" (or a non-boolean one). The lead is katy's "lead" slug (katy sends no
// display name), or "another pilot" when a row has none.
function helpingOn(info, name) {
	var e = ((info && info.efforts) || []).filter(function (x) { return x.name === name; })[0];
	return e && e.mine === false ? e.lead || "another pilot" : null;
}
function focusIcon(info, name) {
	var tip = focusTip(info, name);
	var s = el("span", "cur");
	s.setAttribute("role", "img");
	s.setAttribute("aria-label", tip);
	s.setAttribute("data-testid", "effort-focus");
	s.title = tip;
	if (document.createElementNS) {
		var ns = "http://www.w3.org/2000/svg";
		var svg = document.createElementNS(ns, "svg");
		[["viewBox", "0 0 16 16"], ["width", "13"], ["height", "13"], ["fill", "none"], ["stroke", "currentColor"], ["stroke-width", "1.6"], ["stroke-linecap", "round"], ["aria-hidden", "true"], ["focusable", "false"]].forEach(function (a) { svg.setAttribute(a[0], a[1]); });
		// The crosshair, as in the header.
		[["circle", { cx: "8", cy: "8", r: "5" }], ["circle", { cx: "8", cy: "8", r: "1.6", fill: "currentColor", stroke: "none" }], ["path", { d: "M8 .8v2.6M8 12.6v2.6M.8 8h2.6M12.6 8h2.6" }]].forEach(function (p) {
			var n = document.createElementNS(ns, p[0]);
			Object.keys(p[1]).forEach(function (k) { n.setAttribute(k, p[1][k]); });
			svg.appendChild(n);
		});
		s.appendChild(svg);
	}
	return s;
}
// The effort a new thread goes under: the one in view; under Hero (no effort), no effort; under All, the focused one
// (new threads go where the pilot is looking). A reply stays in its thread's.
function selectedEffort() { var f = filterEffort(); return f === "*" ? katyEffort() : f; }
// The effort an ask of Katy's own (a sweep, a restart) goes under: the one in view, or, under All or Hero (no
// effort), the focused one, where Katy is working.
function askEffort() { var f = filterEffort(); return f === "*" || f === "hero" ? katyEffort() : f; }
function threadEffort(id) { return (S.threads[id] && S.threads[id].effort) || "hero"; }
// The filter needs the picker: with katy's efforts unread (not yet, or the read failed) or none, every thread shows.
function filtering() { var e = effortsInfo(); return Boolean(e && e.efforts && e.efforts.length); }
// A switch's own thread ("Switching to <to>") is filed under its target (katy tags it so). The latest one also shows in
// every effort while katy works on it or after it failed, so the pilot sees katy's word wherever the picker is; once
// ready, or once a newer switch starts, only under its target (settled switches don't leak into every effort).
function isSwitchThread(t) { return Boolean(t.messages[0] && t.messages[0].request === "effort-switch"); }
// How the switch went: katy's outcome (the projection's), else brij's own ending (its timeout, katy:rpc gone: no katy
// event says it); a request neither katy nor brij still runs, with no outcome after a minute, is stale: no word.
function switchOf(t) {
	if (!isSwitchThread(t)) return null;
	var m = t.messages[0];
	var sw = m.switch || { to: "", state: "preparing" };
	if (sw.state !== "preparing") return sw;
	var b = switching();
	if (b && b.thread === t.id) return b.state === "preparing" ? sw : { to: sw.to || b.to, state: b.state, branch: b.branch, error: b.error, code: b.code };
	return Date.now() - Date.parse(m.at) > 60000 ? { to: sw.to, state: "stale" } : sw;
}
function latestSwitch() {
	var ms = S.messages || [];
	for (var i = ms.length - 1; i >= 0; i--) if (ms[i].request === "effort-switch") return ms[i].thread || ms[i].id;
	return null;
}
function switchPending(t) { var sw = switchOf(t); return Boolean(sw) && t.state !== "resolved" && (sw.state === "preparing" || sw.state === "failed") && t.id === latestSwitch() && threadEffort(t.id) !== katyAt(); }
function inEffort(t) { return !filtering() || filterEffort() === "*" || isApproval(t) || switchPending(t) || threadEffort(t.id) === filterEffort(); }
function followEffort() {
	var cur = katyEffort();
	if (S.effortFollow !== undefined && S.effortFollow !== cur) S.effort = null;
	S.effortFollow = cur;
}
// The hero, the mode with no effort (brij#75): "Hero (no effort)" in the Threads picker and the composer;
// "the hero" where Focus moves the checkout ("Focus on the hero": work on the hero's trunk, outside any effort).
function effortLabel(key) { return key === "hero" ? "Hero (no effort)" : key === "*" ? "All" : key; }
function focusLabel(key) { return key === "hero" ? "the hero" : effortLabel(key); }
// The Check out… panel and the View menu stay one node each across redraws, so a redraw never closes a select, clears
// the menu's search or takes the focus.
var checkoutPanel = null;
var viewPicker = null;
// Focus vs view (switching katy's focus to another effort is distinct from switching only
// what the chat shows): two controls, each with its own indicator. Focus is
// where katy has the checkout and what it ships, moved only by Check out… (its confirm); View only filters the chat.
function renderEfforts() {
	var box = $("efforts");
	var info = effortsInfo();
	Array.prototype.slice.call(box.childNodes).forEach(function (n) { if (n !== checkoutPanel && n !== viewPicker) box.removeChild(n); });
	var put = function (n) { if (checkoutPanel && checkoutPanel.parentNode === box) box.insertBefore(n, checkoutPanel); else box.appendChild(n); };
	var names = info ? info.efforts.map(function (e) { return e.name; }) : [];
	noteSwitch(switching());
	renderNewIn();
	// No picker, yet threads carry efforts: say why every thread shows.
	if (!names.length && threadList().some(function (t) { return S.threads[t.id] && S.threads[t.id].effort; })) {
		box.hidden = false;
		closeCheckout();
		closeView(true);
		var why = el("span", "where", info ? "No effort roots in katy's efforts: every thread shows." : "katy's efforts aren't read (yet, or the read failed): every thread shows, whatever its effort.");
		why.setAttribute("data-testid", "effort-unfiltered");
		put(why);
		return;
	}
	box.hidden = !names.length;
	if (!names.length) { closeCheckout(); closeView(true); return; }
	renderView(box, info);
	renderFocus(info);
}
// Focus in the header, left of the Katy button: the crosshair and the focused effort's name, "Katy's
// focus: <effort>" in its name and tooltip, icon only on a phone; one click or tap opens what was the panel's Focus row, the branch, effort and
// PR, with Focus on… (another effort, after a confirm that says the checkout moves) and Focus on something new… (words
// for Katy to propose a new effort from), together. The Threads picker stays in the panel.
function renderFocus(info) {
	var wrap = $("focuswrap");
	if (!wrap) return;
	var names = info ? info.efforts.map(function (e) { return e.name; }) : [];
	if (!names.length) { wrap.hidden = true; S.focusOpen = false; closeCheckout(); return; }
	wrap.hidden = false;
	var here = katyAt();
	// "no effort" (grey: a branch no effort records to) and the trunk read apart in words, not only by colour and case.
	var name = here === null ? "no effort" : here === "hero" ? "Hero" : effortLabel(here);
	var b = $("focus");
	$("focusname").textContent = name;
	var tip = here === null ? "Katy's focus: none. The main checkout is on " + (info.branch || "a detached HEAD") + ", which records to no effort" : focusTip(info, here);
	// Helping on another pilot's effort: a handshake beside the crosshair, and the effort's pilot named in the tooltip only.
	var whose = here === null || here === "hero" ? null : helpingOn(info, here);
	var help = whose ? "Helping on " + name + ": " + whose + "'s effort. " : "";
	var hand = $("focushelp");
	if (hand) hand.hidden = !whose;
	// [crosshair] <effort>, with no "focus" word (it would read as a second hero name); the words are in its name and tooltip.
	b.title = help + "Katy's focus: " + name + ". " + tip + ". Click for the branch, the PR, and Focus on\u2026 another effort or something new";
	b.setAttribute("aria-label", help + "Katy's focus: " + name + (here === null ? " (the checkout's branch records to no effort)" : "") + ". Opens the branch, the PR, and Focus on another effort or something new");
	b.setAttribute("aria-expanded", S.focusOpen ? "true" : "false");
	b.className = here === null ? "none" : "";
	var pop = $("focuspop");
	pop.hidden = !S.focusOpen;
	if (!S.focusOpen) { closeCheckout(); closeCloseIter(); pop.textContent = ""; return; }
	Array.prototype.slice.call(pop.childNodes).forEach(function (n) { if (n !== checkoutPanel && n !== closeIterPanel && n !== focusNew) pop.removeChild(n); });
	renderWhere(function (n) { var before = [checkoutPanel, closeIterPanel, focusNew].filter(function (k) { return k && k.parentNode === pop; })[0] || null; if (before) pop.insertBefore(n, before); else pop.appendChild(n); }, info);
	renderCheckout(pop, info);
	renderCloseIter(pop, info);
	if (closeIterPanel && closeIterPanel.parentNode === pop) pop.appendChild(closeIterPanel);
	if ((checkoutPanel || closeIterPanel) && focusNew && focusNew.parentNode === pop) pop.appendChild(focusNew);
	renderFocusNew(pop);
}
// Focus on something new: the pilot says in words what Katy should focus on, and Katy starts a new effort with the pilot
// as lead. The pilot's words go to Katy as one message (command
// new-effort); Katy proposes a name and branch, and creates and switches only on the pilot's yes. One node across redraws,
// so a half-typed line survives.
var focusNew = null;
function renderFocusNew(pop) {
	if (!focusNew) {
		var f = el("form", "focusnew");
		f.setAttribute("data-testid", "focus-new");
		var input = el("input", "");
		input.type = "text";
		input.setAttribute("placeholder", "Focus on something new\u2026");
		input.setAttribute("aria-label", "Focus on something new: say in words what you want Katy to focus on");
		input.setAttribute("data-testid", "focus-new-text");
		input.setAttribute("maxlength", "500");
		var send = el("button", "primary", "Ask Katy");
		send.type = "submit";
		send.setAttribute("data-testid", "focus-new-send");
		send.title = "Katy proposes a new effort (a name and a branch) from your words, with you as its lead; nothing is created or switched until you say yes";
		var note = el("span", "mute small", "Katy proposes a new effort from your words; nothing changes until you say yes.");
		f.appendChild(input);
		f.appendChild(send);
		f.appendChild(note);
		f.onsubmit = function (ev) {
			if (ev && ev.preventDefault) ev.preventDefault();
			var words = String(input.value || "").replace(/\s+/g, " ").trim();
			if (!words || S.newEffortAsking) return;
			S.newEffortAsking = true;
			send.disabled = true;
			askingSecrets("/api/new-effort", { words: words, idem: "ne" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), key: APPROVER }, ${JSON.stringify(NEW_EFFORT)} + words).then(function (r) {
				S.newEffortAsking = false;
				send.disabled = false;
				if (r.editing) {
					input.value = words;
					input.focus();
					if (r.at) try { input.setSelectionRange(Math.max(0, r.at.start - ${NEW_EFFORT.length}), Math.max(0, r.at.end - ${NEW_EFFORT.length})); } catch (e) {}
					return;
				}
				if (!r.ok) { notify((r.body && r.body.error) || "Katy didn't get it"); return; }
				input.value = "";
				openFocus(false);
				toast("Asked Katy for a new effort: the proposal comes in a new thread, and nothing changes until you say yes", "info");
				if (r.body.thread && typeof window.brijOpenThread === "function") window.brijOpenThread(r.body.thread);
			}, function () { S.newEffortAsking = false; send.disabled = false; notify("brij isn't answering: nothing was sent"); });
		};
		focusNew = f;
	}
	var ready = conversationReady() && !stale();
	focusNew.querySelector && focusNew.querySelector("button") && (focusNew.querySelector("button").disabled = !ready || !!S.newEffortAsking);
	if (focusNew.parentNode !== pop) pop.appendChild(focusNew);
}
function openFocus(on) {
	S.focusOpen = on;
	if (!on) { closeCheckout(); closeCloseIter(); }
	renderEfforts();
	if (on) { var c = document.querySelector('[data-testid="checkout-open"]'); if (c) c.focus(); }
	else if ($("focus")) $("focus").focus();
}
if ($("focus")) $("focus").onclick = function () { openFocus(!S.focusOpen); };
// Esc anywhere in the chip or its popover (the new-effort field, the branch row, the chip) closes it, focus back on the
// chip; inside the Focus on… confirm, Esc first cancels the confirm (its own handler), and the next one closes.
if ($("focuswrap") && $("focuswrap").addEventListener) $("focuswrap").addEventListener("keydown", function (ev) {
	if (ev.key !== "Escape" || !S.focusOpen) return;
	ev.stopPropagation();
	if (ev.preventDefault) ev.preventDefault();
	openFocus(false);
});
// A click or tap outside the focus popover closes it, as the Threads menu closes.
if (document.addEventListener) document.addEventListener("mousedown", function (ev) {
	if (!S.focusOpen || !$("focuswrap") || $("focuswrap").contains(ev.target)) return;
	// Its own question (brijAsk) is over it, not outside it.
	if (ev.target && ev.target.closest && ev.target.closest("#brijask")) return;
	S.focusOpen = false;
	closeCheckout(); closeCloseIter();
	renderEfforts();
});
// The composer says where a new thread goes: the effort in view; under Hero (no effort), no effort; under All, the
// focused one. A reply tab says nothing: a reply goes to its thread.
function renderNewIn() {
	var n = $("newin");
	if (!n) return;
	if (!filtering() || S.replyTo) { n.hidden = true; n.textContent = ""; return; }
	var to = selectedEffort();
	var f = filterEffort();
	n.hidden = false;
	n.textContent = "";
	n.appendChild(el("span", "", "New thread in "));
	n.appendChild(el("strong", "", effortLabel(to)));
	if (f !== to) n.appendChild(el("span", "mute", (katyAt() === null ? " (nothing is focused; you're viewing " : " (focused; you're viewing ") + effortLabel(f) + ")"));
	n.title = "A new thread goes to " + effortLabel(to) + (f === "*" ? (katyAt() === null ? ", as you're viewing All and nothing is focused" : ", the focused effort, as you're viewing All") : f === "hero" ? ", as you're viewing Hero (no effort)" : ", the effort you're viewing") + ". Replies stay in their thread.";
}
// The View menu's entries: the focused effort pinned first, then recent ones (by their threads' last activity), All
// and Hero (no effort), then every other effort by name; each with its New count. A search narrows them all.
var RECENT_EFFORTS = 3;
function viewOptions(info, query) {
	var here = katyAt();
	var news = S.newByEffort || {};
	var stage = {};
	info.efforts.forEach(function (e) { stage[e.name] = e.stage || ""; });
	var last = {};
	Object.keys(S.threads || {}).forEach(function (id) {
		var t = S.threads[id];
		var k = (t && t.effort) || "hero";
		if (t && t.state !== "deleted" && stage[k] !== undefined && (!last[k] || t.updatedAt > last[k])) last[k] = t.updatedAt || "";
	});
	var used = {};
	var out = [];
	var add = function (key, group) {
		if (used[key]) return;
		used[key] = true;
		var n = key === "*" ? Object.keys(news).reduce(function (s, k) { return s + (news[k] || 0); }, 0) : news[key] || 0;
		out.push({ key: key, group: group, label: effortLabel(key), stage: stage[key] || "", n: n, focused: key === here });
	};
	if (here !== null) add(here, "Focused");
	info.efforts.map(function (e) { return e.name; }).filter(function (k) { return last[k] && !used[k]; })
		.sort(function (a, b) { return last[a] < last[b] ? 1 : last[a] > last[b] ? -1 : 0; })
		.slice(0, RECENT_EFFORTS).forEach(function (k) { add(k, "Recent"); });
	add("*", "Everything");
	add("hero", "Everything");
	info.efforts.map(function (e) { return e.name; }).sort().forEach(function (k) { add(k, "Efforts"); });
	var q = (query || "").trim().toLowerCase();
	return q ? out.filter(function (o) { return (o.label + " " + o.stage).toLowerCase().indexOf(q) >= 0; }) : out;
}
// An option's element id: All's can't clash with an effort's (effort names never hold "_").
function optId(key) { return "effort-opt-" + (key === "*" ? "_all" : key === "hero" ? "_none" : key); }
function closeView(drop) {
	S.viewOpen = false;
	S.viewQuery = "";
	if (drop && viewPicker && viewPicker.parentNode) viewPicker.parentNode.removeChild(viewPicker);
	if (drop) viewPicker = null;
}
function pickView(key) {
	S.effort = key === katyEffort() ? null : key;
	closeView(false);
	renderFeed();
	var b = document.querySelector('[data-testid="effort-view"]');
	if (b) b.focus();
}
function renderView(box, info) {
	var sel = filterEffort();
	var here = katyAt();
	var p = viewPicker;
	if (!p) {
		p = el("div", "viewpick");
		p.setAttribute("data-testid", "effort-viewpick");
		// "Threads", not "View" (a bare "View" didn't say what it views): under
		// the Comms header, it says what it filters.
		var lab = el("span", "lbl", "Threads");
		lab.id = "effort-view-label";
		var btn = el("button", "viewbtn");
		btn.type = "button";
		btn.setAttribute("data-testid", "effort-view");
		btn.setAttribute("aria-haspopup", "listbox");
		btn.setAttribute("aria-labelledby", "effort-view-label effort-view-btn");
		btn.id = "effort-view-btn";
		btn.onclick = function () { if (S.viewOpen) closeView(false); else { S.viewOpen = true; S.viewQuery = ""; S.viewActive = filterEffort(); } renderEfforts(); if (S.viewOpen) p.search.focus(); };
		btn.onkeydown = function (ev) { if ((ev.key === "ArrowDown" || ev.key === "ArrowUp") && !S.viewOpen) { ev.preventDefault(); btn.onclick(); } };
		var menu = el("div", "viewmenu");
		menu.setAttribute("data-testid", "effort-menu");
		var search = el("input", "");
		search.type = "search";
		search.setAttribute("placeholder", "Find an effort");
		search.setAttribute("aria-label", "Find an effort");
		search.setAttribute("role", "combobox");
		search.setAttribute("aria-autocomplete", "list");
		search.setAttribute("aria-controls", "effort-options");
		search.setAttribute("aria-expanded", "true");
		search.setAttribute("autocomplete", "off");
		search.setAttribute("data-testid", "effort-search");
		search.oninput = function () { S.viewQuery = search.value; S.viewActive = null; renderEfforts(); };
		search.onkeydown = function (ev) {
			var opts = p.shown || [];
			var at = opts.map(function (o) { return o.key; }).indexOf(S.viewActive);
			if (ev.key === "ArrowDown" || ev.key === "ArrowUp" || ev.key === "Home" || ev.key === "End") {
				ev.preventDefault();
				if (!opts.length) return;
				at = ev.key === "Home" ? 0 : ev.key === "End" ? opts.length - 1 : ev.key === "ArrowDown" ? Math.min(opts.length - 1, at + 1) : Math.max(0, at < 0 ? 0 : at - 1);
				S.viewActive = opts[at].key;
				renderEfforts();
			} else if (ev.key === "Enter") {
				ev.preventDefault();
				var o = opts[at < 0 ? 0 : at];
				if (o) pickView(o.key);
			} else if (ev.key === "Escape") {
				ev.preventDefault();
				ev.stopPropagation();
				closeView(false);
				renderEfforts();
				btn.focus();
			} else if (ev.key === "Tab") { closeView(false); renderEfforts(); }
		};
		var list = el("div", "opts");
		list.id = "effort-options";
		list.setAttribute("role", "listbox");
		list.setAttribute("aria-label", "Show the threads of");
		list.setAttribute("data-testid", "effort-options");
		menu.appendChild(search);
		menu.appendChild(list);
		p.appendChild(lab);
		p.appendChild(btn);
		p.appendChild(menu);
		p.btn = btn; p.menu = menu; p.search = search; p.list = list;
		viewPicker = p;
	}
	if (p.parentNode !== box) box.insertBefore(p, box.firstChild);
	else if (box.firstChild !== p) box.insertBefore(p, box.firstChild);
	// The button is the view's indicator: what the chat shows, tagged when it is the focused effort, with the New
	// threads in every other view beside it.
	var news = S.newByEffort || {};
	var elsewhere = Object.keys(news).reduce(function (s, k) { return s + (k === sel || sel === "*" ? 0 : news[k] || 0); }, 0);
	var b = p.btn;
	b.textContent = "";
	b.appendChild(el("span", "name", effortLabel(sel)));
	if (sel === here) b.appendChild(focusIcon(info, here));
	if (elsewhere) { var c = el("span", "badge", elsewhere + " new"); c.setAttribute("data-testid", "effort-view-new"); c.setAttribute("data-short", String(elsewhere)); b.appendChild(c); }
	b.appendChild(el("span", "caret", "\u25be"));
	b.setAttribute("aria-expanded", S.viewOpen ? "true" : "false");
	b.title = "Which threads the chat shows: " + (sel === "*" ? "every thread" : sel === "hero" ? "threads in no effort (the hero: its trunk, outside any effort)" : "the " + sel + " effort's") + (elsewhere ? " (" + elsewhere + " new elsewhere)" : "") + ". Viewing never moves your checkout: Focus on\u2026 does";
	p.menu.hidden = !S.viewOpen;
	if (!S.viewOpen) { p.shown = []; p.list.textContent = ""; return; }
	if (p.search.value !== (S.viewQuery || "")) p.search.value = S.viewQuery || "";
	var opts = viewOptions(info, S.viewQuery);
	p.shown = opts;
	if (!opts.some(function (o) { return o.key === S.viewActive; })) S.viewActive = opts.length ? opts[0].key : null;
	p.list.textContent = "";
	var group = "";
	opts.forEach(function (o) {
		if (o.group !== group) { group = o.group; var g = el("div", "grp", group); g.setAttribute("role", "presentation"); p.list.appendChild(g); }
		var r = el("div", ["opt", o.key === S.viewActive ? "active" : "", o.key === sel ? "on" : ""].join(" ").trim());
		r.id = optId(o.key);
		r.setAttribute("role", "option");
		r.setAttribute("aria-selected", o.key === sel ? "true" : "false");
		r.setAttribute("data-testid", "effort-" + (o.key === "*" ? "all" : o.key));
		r.appendChild(el("span", "name", o.label + (o.stage ? " \u00b7 " + o.stage : "")));
		var row0 = info.efforts.filter(function (e) { return e.name === o.key; })[0];
		if (row0 && row0.retired) r.appendChild(el("span", "tag", "retired"));
		else {
			if (branchOnly(row0)) r.appendChild(branchOnlyTag(row0));
			if (staleDays(row0)) r.appendChild(el("span", "tag", "stale"));
		}
		if (o.focused) r.appendChild(focusIcon(info, o.key));
		if (o.n) { var nb = el("span", "badge", o.n + " new"); nb.setAttribute("data-testid", "effort-new-" + (o.key === "*" ? "all" : o.key)); r.appendChild(nb); }
		r.title = (o.key === "*" ? "Every thread, whatever its effort" : o.key === "hero" ? "Threads in no effort: work on the hero's trunk, outside any effort" : "Threads in the " + o.key + " effort") + (o.n ? ": " + o.n + " new" : "") + (row0 && !row0.retired && branchOnly(row0) ? ". " + BRANCH_ONLY_WHY : "") + ". Shows threads only: Focus on\u2026 moves the checkout";
		r.onmousedown = function (ev) { if (ev && ev.preventDefault) ev.preventDefault(); };
		r.onclick = function () { pickView(o.key); };
		p.list.appendChild(r);
	});
	if (!opts.length) { var none = el("div", "none", "No effort matches \u201c" + S.viewQuery + "\u201d"); none.setAttribute("data-testid", "effort-nomatch"); p.list.appendChild(none); }
	if (S.viewActive) {
		p.search.setAttribute("aria-activedescendant", optId(S.viewActive));
		var act = p.list.querySelector ? p.list.querySelector(".opt.active") : null;
		if (act && act.scrollIntoView) act.scrollIntoView({ block: "nearest" });
	} else p.search.setAttribute("aria-activedescendant", "");
}
// A click or tap outside the View menu closes it; so does one in the left frame, which only blurs this window.
if (document.addEventListener) document.addEventListener("mousedown", function (ev) {
	if (!S.viewOpen || !viewPicker || viewPicker.contains(ev.target)) return;
	closeView(false);
	renderEfforts();
});
if (typeof window !== "undefined" && window.addEventListener) window.addEventListener("blur", function () {
	if (!S.viewOpen) return;
	closeView(false);
	renderEfforts();
});
// The switchover: brij never switches. Check out… asks katy (effort-switch over katy:rpc);
// katy opens a "Switching to <effort>" thread, says stand by, prepares the git environment and says ready, and brij
// follows katy's effort-switch and effort events.
function switching() { return (S.brij && S.brij.switching) || null; }
// The effort's PR in the Focus popover: the open PR as a link with its state (draft or open, as katy:pr read it on the
// host); with none, once an iteration's close moved the merged one out (katy-rpc 1.28.17), "no PR yet for iteration
// <n>" and the last merged PR linked; else "no PR yet".
function prLink(n, url) {
	if (!url) return el("span", "", "PR #" + n);
	var a = el("a", "", "PR #" + n);
	a.href = url;
	a.target = "_blank";
	a.rel = "noopener noreferrer";
	a.title = url;
	return a;
}
function effortPr(into, info, e) {
	if (e && e.heroPr) {
		var pr = prLink(e.heroPr, e.heroPrUrl);
		pr.setAttribute("data-testid", "effort-pr");
		into.appendChild(pr);
		var st = info.heroPrState;
		if (st && st.effort === e.name && st.number === e.heroPr) into.appendChild(el("span", "state " + st.state, " (" + st.state + ")"));
		return;
	}
	if (!e || !e.lastPr) { into.appendChild(el("span", "", "no PR yet")); return; }
	var n = info.iteration && info.iteration.n ? info.iteration.n : e.lastPr.iteration ? e.lastPr.iteration + 1 : null;
	var none = el("span", "", "no PR yet for " + (n ? "iteration " + n : "this iteration"));
	none.setAttribute("data-testid", "effort-no-pr");
	into.appendChild(none);
	into.appendChild(el("span", "", " · last "));
	var last = prLink(e.lastPr.number, e.lastPr.url);
	last.setAttribute("data-testid", "effort-last-pr");
	into.appendChild(last);
	into.appendChild(el("span", "state merged", " (merged)"));
}
// The branch chip: the real git branch first (so it never disagrees with what git says), then its effort and PR; and
// Check out…, apart from the filter.
function renderWhere(put, info) {
	var cur = katyAt();
	var e = info.efforts.filter(function (x) { return x.name === cur; })[0];
	var row = el("div", "where");
	row.setAttribute("data-testid", "effort-where");
	row.setAttribute("role", "group");
	row.setAttribute("aria-label", "Focus: where katy has your checkout");
	var lab = el("span", "lbl", "Focus");
	lab.title = "Focus: the effort your main checkout is on, and what katy ships. Only Focus on\u2026 moves it";
	row.appendChild(lab);
	var chip = el("span", "branch");
	chip.setAttribute("data-testid", "effort-branch");
	chip.appendChild(el("span", "", "On "));
	chip.appendChild(el("code", "", info.branch || "a detached HEAD"));
	chip.title = "The branch your main checkout is on (git branch --show-current)";
	row.appendChild(chip);
	var about = el("span", "about", cur === null
		? "no effort \u00b7 no PR (no effort records to this branch)"
		: cur === "hero" ? "the hero \u00b7 the trunk, no effort \u00b7 no PR"
		: "effort " + cur + " \u00b7 ");
	if (cur !== null && cur !== "hero") effortPr(about, info, e);
	about.title = about.textContent;
	row.appendChild(about);
	// Helping on another pilot's effort: said in the dialog too, as the pill's tooltip says it.
	var whose = cur === null || cur === "hero" ? null : helpingOn(info, cur);
	if (whose) {
		var help = el("span", "helping", "\u{1F91D} Helping on " + cur + ": " + whose + "'s effort");
		help.setAttribute("data-testid", "effort-helping");
		help.title = "This effort is " + whose + "'s: you're helping on it, and it stays theirs";
		row.appendChild(help);
	}
	var sw = switching();
	var busy = sw && sw.state === "preparing";
	// The wording is "Focus on <effort>" throughout, never "switch to".
	var b = el("button", "checkout", busy ? "Focusing on " + focusLabel(sw.to) + "\u2026" : "Focus on\u2026");
	b.type = "button";
	b.setAttribute("data-testid", "checkout-open");
	b.setAttribute("aria-expanded", S.checkout ? "true" : "false");
	b.disabled = !!busy || !!S.switchAsking;
	b.title = busy ? "katy is preparing your environment for " + focusLabel(sw.to) + ": see its thread" : "Focus Katy on another effort, or on the hero (work on the hero's trunk, outside any effort): Katy moves your main checkout to its branch, after you confirm";
	b.onclick = function () { if (S.checkout) closeCheckout(); else { closeCloseIter(); openCheckout(); } renderEfforts(); };
	row.appendChild(b);
	// Close iteration: on an iteration of the focused effort (katy's \`iteration\`), the close and what follows its merge.
	var it = closeIterTarget(info);
	if (it) {
		var ci = el("button", "closeiter", S.closeIterAsking ? "Asking Katy…" : "Close iteration " + it.n + "…");
		ci.type = "button";
		ci.setAttribute("data-testid", "close-iteration-open");
		ci.setAttribute("aria-expanded", S.closeIter ? "true" : "false");
		ci.disabled = !!busy || !!S.closeIterAsking;
		ci.title = "Close iteration " + it.n + " of " + it.effort + " (" + it.branch + "): Katy merges the trunk in and opens its PR; then start iteration " + (it.n + 1) + ", or say the effort is done";
		ci.onclick = function () { if (S.closeIter) closeCloseIter(); else { closeCheckout(); S.closeIter = { effort: it.effort, n: it.n, next: null }; } renderEfforts(); if (S.closeIter) { var r = document.querySelector('[data-testid="close-iteration-next-iteration"]'); if (r) r.focus(); } };
		row.appendChild(ci);
	}
	put(row);
}
// The iteration Close iteration closes: the focused effort's, while its checkout records to \`<effort branch>.<n>\`. None on
// another pilot's effort the pilot helps on: katy:push refuses a helper, so only its lead closes its iterations.
function closeIterTarget(info) {
	var cur = katyAt();
	var it = info && info.iteration;
	if (!it || cur === null || cur === "hero" || !(it.n >= 1) || !it.branch || helpingOn(info, cur)) return null;
	return { effort: cur, n: it.n, branch: it.branch };
}
var closeIterPanel = null;
function closeCloseIter() {
	S.closeIter = null;
	if (closeIterPanel && closeIterPanel.parentNode) closeIterPanel.parentNode.removeChild(closeIterPanel);
	closeIterPanel = null;
}
// The choice Close iteration asks for, in the page (never a browser dialog): what follows the merge, the next iteration
// or done. Katy runs the close in a thread of its own; each push and the merge still wait for the pilot's word there.
function renderCloseIter(pop, info) {
	var it = closeIterTarget(info);
	if (!S.closeIter || !it || it.effort !== S.closeIter.effort || it.n !== S.closeIter.n) { closeCloseIter(); return; }
	var ready = conversationReady() && !stale();
	var sig = JSON.stringify([it, S.closeIter.next, ready, !!S.closeIterAsking]);
	if (closeIterPanel && closeIterPanel.getAttribute("data-sig") === sig) { if (closeIterPanel.parentNode !== pop) pop.appendChild(closeIterPanel); return; }
	var p = closeIterPanel || el("div", "checkoutbox closeiterbox");
	p.textContent = "";
	p.setAttribute("data-sig", sig);
	p.setAttribute("role", "group");
	p.setAttribute("aria-labelledby", "closeiter-say");
	p.setAttribute("data-testid", "close-iteration");
	var say = el("p", "say");
	say.id = "closeiter-say";
	say.appendChild(el("b", "", "Close iteration " + it.n + " of " + it.effort + ". "));
	say.appendChild(el("span", "", "Katy merges the trunk into "));
	say.appendChild(el("code", "", it.branch));
	say.appendChild(el("span", "", " and pushes it, compacts the effort's branch and opens its PR. The effort branch's force-push and the merge wait for your word in Katy's thread."));
	p.appendChild(say);
	var set = el("fieldset", "closeiternext");
	set.appendChild(el("legend", "", "Once the PR merges"));
	// The next iteration's branch is katy's to name: the page says only its number.
	[["iteration", "Start iteration " + (it.n + 1), "Katy cuts iteration " + (it.n + 1) + " from the trunk"], ["done", "The effort is done", "No next iteration: Katy retires " + it.effort]].forEach(function (o) {
		var lab = el("label", "opt");
		var r = el("input", "");
		r.type = "radio";
		r.name = "closeiter-next";
		r.value = o[0];
		r.checked = S.closeIter.next === o[0];
		r.setAttribute("data-testid", "close-iteration-next-" + o[0]);
		r.onchange = function () { if (r.checked && S.closeIter) { S.closeIter.next = o[0]; renderEfforts(); var n = document.querySelector('[data-testid="close-iteration-next-' + o[0] + '"]'); if (n) n.focus(); } };
		lab.appendChild(r);
		var words = el("span", "");
		words.appendChild(el("b", "", o[1]));
		words.appendChild(el("span", "mute small", " · " + o[2]));
		lab.appendChild(words);
		set.appendChild(lab);
	});
	p.appendChild(set);
	var no = el("button", "", "Cancel");
	no.type = "button";
	no.setAttribute("data-testid", "close-iteration-cancel");
	no.onclick = function () { closeCloseIter(); renderEfforts(); var n = document.querySelector('[data-testid="close-iteration-open"]'); if (n) n.focus(); };
	var go = el("button", "primary", "Ask Katy to close it");
	go.type = "button";
	go.setAttribute("data-testid", "close-iteration-go");
	go.disabled = !ready || !S.closeIter.next || !!S.closeIterAsking;
	go.title = !ready ? "katy isn't serving brij: ask katy in a thread" : !S.closeIter.next ? "Choose what follows the merge first" : "Starts a thread where Katy runs the close";
	go.onclick = function () { if (!go.disabled) closeIteration(it, S.closeIter.next); };
	// Esc cancels here first (the popover's own Esc closes it next); Enter on a choice asks, as the button does.
	p.onkeydown = function (ev) {
		if (ev.key === "Escape") { ev.stopPropagation(); if (ev.preventDefault) ev.preventDefault(); no.onclick(); return; }
		if (ev.key === "Enter" && !ev.repeat && ev.target && ev.target.type === "radio") { if (ev.preventDefault) ev.preventDefault(); go.onclick(); }
	};
	var row = el("div", "acts");
	row.appendChild(no);
	row.appendChild(go);
	p.appendChild(row);
	closeIterPanel = p;
	if (p.parentNode !== pop) pop.appendChild(p);
}
function closeIteration(it, next) {
	if (S.closeIterAsking || (next !== "iteration" && next !== "done")) return;
	S.closeIterAsking = true;
	closeCloseIter();
	renderEfforts();
	var idem = "ci" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
	// The iteration the pilot saw: brij refuses (409 moved) if the checkout moved on since, never closing another one.
	api("/api/close-iteration", { effort: it.effort, branch: it.branch, iteration: it.n, next: next, idem: idem, key: APPROVER }).then(function (r) {
		S.closeIterAsking = false;
		renderEfforts();
		if (!r.ok) {
			notify((r.body && r.body.error) || "Katy didn't get it");
			if (r.body && r.body.reload) { notify("this page is older than brij: reloading", "info"); setTimeout(function () { location.reload(); }, 800); }
			return;
		}
		openFocus(false);
		toast(next === "done" ? "Asked Katy to close the iteration; the effort is done once its PR merges. Katy works in the new thread" : "Asked Katy to close the iteration and start the next. Katy works in the new thread", "info");
		if (r.body.thread && typeof window.brijOpenThread === "function") window.brijOpenThread(r.body.thread);
	}, function () { S.closeIterAsking = false; renderEfforts(); notify("brij isn't answering: nothing was sent"); });
}
// Where Check out… can go: every effort but the current one, and the hero (the trunk, no effort) unless katy is on it.
var STALE_DAYS = 14;
function staleDays(e) { return e && typeof e.quietDays === "number" && e.quietDays >= STALE_DAYS ? e.quietDays : 0; }
// Branch only (katy-rpc 1.26.56's established: false): the effort's root is on its effort branch, not on the trunk. An
// older katy sends no established, and nothing is marked.
function branchOnly(e) { return Boolean(e) && e.established === false; }
var BRANCH_ONLY_WHY = "Branch only: this effort's root is on its effort branch, not on the trunk yet";
function branchOnlyTag(e) {
	var t = el("span", "tag branch-only", "branch only");
	t.title = BRANCH_ONLY_WHY;
	t.setAttribute("data-testid", "effort-branch-only-" + e.name);
	return t;
}
function checkoutTargets(info) {
	var here = katyAt();
	// Retired efforts are gone from the list; branch-only and stale ones (no commit in STALE_DAYS) say so.
	var list = info.efforts.filter(function (e) { return e.name !== here && !e.retired; }).map(function (e) { return { key: e.name, branch: e.branch || e.name, label: e.name + (e.branch && e.branch !== e.name ? " (" + e.branch + ")" : "") + (branchOnly(e) ? " \u00b7 branch only" : "") + (e.mine === false ? " \u00b7 " + (e.lead || "another pilot") + "'s" : "") + (staleDays(e) ? " \u00b7 stale, " + staleDays(e) + " days quiet" : "") }; });
	if (here !== "hero") list.push({ key: "hero", branch: info.trunk || "main", label: "Hero (no effort): the trunk, " + (info.trunk || "main") });
	return list;
}
function openCheckout() {
	var info = effortsInfo();
	var targets = info ? checkoutTargets(info) : [];
	if (!targets.length) return;
	var f = filterEffort();
	var pick = targets.filter(function (t) { return t.key === f; })[0] || targets[0];
	S.checkout = { to: pick.key };
}
function closeCheckout() {
	S.checkout = null;
	if (checkoutPanel && checkoutPanel.parentNode) checkoutPanel.parentNode.removeChild(checkoutPanel);
	checkoutPanel = null;
}
// The confirm names the branch it leaves and the one it goes to. Uncommitted changes are katy's to check when the switch
// runs, not here when the page draws: katy refuses on a dirty tree, changing nothing, and the failure says so.
function renderCheckout(box, info) {
	if (!S.checkout) { closeCheckout(); return; }
	var targets = checkoutTargets(info);
	var to = targets.filter(function (t) { return t.key === S.checkout.to; })[0];
	// The pick is no longer a target (a switch katy ran meanwhile): close rather than confirm another effort.
	if (!to) { closeCheckout(); return; }
	var from = info.branch || "a detached HEAD";
	var running = switching();
	var busy = Boolean(running && running.state === "preparing");
	var sig = JSON.stringify([targets, to.key, from, conversationReady(), !!S.switchAsking, busy, !!S.checkout.armed && S.checkout.armedFor === to.key]);
	if (checkoutPanel && checkoutPanel.getAttribute("data-sig") === sig) { if (checkoutPanel.parentNode !== box) box.appendChild(checkoutPanel); return; }
	var p = checkoutPanel || el("div", "checkoutbox");
	p.textContent = "";
	p.setAttribute("data-sig", sig);
	p.setAttribute("role", "group");
	p.setAttribute("aria-label", "Focus on");
	p.setAttribute("data-testid", "checkout");
	var lab = el("label", "", "Focus on ");
	var s = el("select", "");
	s.setAttribute("data-testid", "checkout-target");
	targets.forEach(function (t) { var o = el("option", "", t.label); o.value = t.key; if (t.key === to.key) o.selected = true; s.appendChild(o); });
	s.onchange = function () { S.checkout.to = s.value; S.checkout.armed = 0; renderEfforts(); var n = document.querySelector('[data-testid="checkout-target"]'); if (n) n.focus(); };
	// Enter on the list never switches (nor reveals the confirm): it only picks.
	s.onkeydown = function (ev) { if (ev.key === "Enter") { if (ev.preventDefault) ev.preventDefault(); if (ev.stopPropagation) ev.stopPropagation(); } };
	lab.appendChild(s);
	p.appendChild(lab);
	var say = el("p", "say");
	say.setAttribute("data-testid", "checkout-say");
	// Plainly: this moves the main checkout (a real switch with no warning surprised the pilot once).
	say.appendChild(el("span", "", "Katy moves your main checkout from "));
	say.appendChild(el("code", "", from));
	say.appendChild(el("span", "", " to "));
	if (to.key === "hero") {
		say.appendChild(el("code", "", to.branch));
		say.appendChild(el("span", "", ", the hero's trunk: no effort, outside any effort."));
	} else {
		say.appendChild(el("code", "", to.branch));
		say.appendChild(el("span", "", ", the " + to.key + " effort's branch."));
	}
	say.appendChild(el("span", "", " Katy checks for uncommitted changes first; if there are any, Katy stops and changes nothing."));
	p.appendChild(say);
	// Two steps, never one, so an accidental click never moves the checkout: the first
	// click only reveals the confirm, which sits apart from the list (bottom right) and ignores a click in its first half
	// second (a double click); Enter on the list never switches; Esc cancels.
	var label = focusLabel(to.key);
	var armed = Boolean(S.checkout.armed) && S.checkout.armedFor === to.key;
	var why = busy ? "Katy is still moving the checkout to " + focusLabel(running.to) + ": see its thread" : !conversationReady() ? "katy isn't serving brij: run nosedive katy:effort-switch " + (to.key === "hero" ? (S.brij && S.brij.heroName) || "main" : to.key) + " --pilot " + ((S.brij && S.brij.pilot) || "<you>") + ", or, while a session holds katy, ask katy there" : "";
	var go = el("button", armed ? "primary" : "", armed ? "Yes, focus on " + label : "Focus on " + label + "\u2026");
	go.type = "button";
	go.setAttribute("data-testid", armed ? "checkout-go" : "checkout-review");
	go.disabled = !!why || !!S.switchAsking;
	if (why) go.title = why;
	else if (!armed) go.title = "Shows the confirm: nothing moves yet";
	go.onclick = function () {
		// Arming puts the focus on Cancel, never on Yes, so a held Enter (key repeat) can't confirm what it armed.
		if (!armed) { S.checkout.armed = Date.now(); S.checkout.armedFor = to.key; renderEfforts(); var c = document.querySelector('[data-testid="checkout-cancel"]'); if (c) c.focus(); return; }
		if (Date.now() - S.checkout.armed < 500) return;
		var k = to.key; closeCheckout(); S.focusOpen = false; switchTo(k);
	};
	if (armed) {
		var ask = el("p", "say confirm");
		ask.setAttribute("data-testid", "checkout-confirm");
		ask.appendChild(el("b", "", "Move your main checkout to "));
		ask.appendChild(el("code", "", to.branch));
		ask.appendChild(el("b", "", "?"));
		p.appendChild(ask);
	}
	var no = el("button", "", "Cancel");
	no.type = "button";
	no.setAttribute("data-testid", "checkout-cancel");
	no.onclick = function () { closeCheckout(); renderEfforts(); var n = document.querySelector('[data-testid="checkout-open"]'); if (n) n.focus(); };
	// A repeated key (Enter or Space held down) does nothing here: each step takes its own press.
	p.onkeydown = function (ev) {
		if (ev.repeat && (ev.key === "Enter" || ev.key === " ")) { if (ev.preventDefault) ev.preventDefault(); ev.stopPropagation(); return; }
		if (ev.key === "Escape") { ev.stopPropagation(); no.onclick(); }
	};
	var row = el("div", "acts" + (armed ? " armed" : ""));
	row.appendChild(no);
	row.appendChild(go);
	p.appendChild(row);
	checkoutPanel = p;
	if (p.parentNode !== box) box.appendChild(p);
}
// What a failed switch says: which branch the checkout is on, and what to do next.
function switchFailedText(sw) {
	var info = effortsInfo();
	// katy names no branch on a detached HEAD; nor does the bar (efforts read, branch null).
	var on = sw.branch || (info && info.branch) || (info && info.mode === "none" && !info.branch ? "a detached HEAD" : "");
	var next = sw.code === "dirty"
		? "commit your changes on " + (on || "that branch") + " (or set them aside yourself; katy's thread lists the files), then Focus on\u2026 again."
		: "katy's thread says what happened and what to do; then Focus on\u2026 again.";
	return "Couldn't focus on " + focusLabel(sw.to) + ": " + (sw.error || "see katy's thread") + ". " + (on ? "You're still on " + on + "." : "brij can't tell which branch is checked out: see katy's thread.") + " Next: " + next;
}
// Says once how a switchover ended: ready fades; failed stays until dismissed (the thread says what to do). The first
// state brij sends (none, preparing, or an ending from before this page loaded) only sets what this page has seen, so an
// old ending isn't said again and the first switch after a load is.
function noteSwitch(sw) {
	if (!S.brij) return;
	var seen = sw ? sw.thread + ":" + sw.state : "";
	if (S.switchSeen === seen) return;
	var first = S.switchSeen === undefined;
	S.switchSeen = seen;
	if (first || !sw || sw.state === "preparing") return;
	// A failed switch puts the picker back on katy's effort (Check out had selected the target).
	if (sw.state === "failed" && S.effort === sw.to) S.effort = null;
	if (sw.state === "ready") toast((sw.to === "hero" ? "Focused on " : "Checked out ") + focusLabel(sw.to) + (sw.branch ? " (" + sw.branch + ")" : ""), "info");
	else notify(switchFailedText(sw));
}
function switchTo(to) {
	// One request at a time: a second click before katy answers would only meet katy's 409.
	if (S.switchAsking) return;
	S.switchAsking = true;
	renderEfforts();
	var done = function () { S.switchAsking = false; renderEfforts(); };
	var idem = "sw" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
	api("/api/effort-switch", { to: to, idem: idem, key: APPROVER }).then(function (r) {
		done();
		if (!r.ok) { notify((r.body && r.body.error) || "katy didn't take the switch"); return; }
		S.effort = to === katyEffort() ? null : to;
		S.view = "open";
		var t = r.body.thread;
		if (t && typeof Fold !== "undefined" && Fold.folded(t)) Fold.set(t, false);
		renderFeed();
		if (t) setTimeout(function () { var n = document.querySelector('[data-thread="' + t + '"]'); if (n) n.scrollIntoView({ block: "start", behavior: "smooth" }); }, 50);
	}, function () { done(); notify("brij isn't answering: the switch wasn't sent"); });
}
// A transient note is a toast (TOAST): an error (the default here: a refusal, brij not answering) stays until
// dismissed; "info" (guidance, a done thing) fades.
function notify(text, kind) { toast(text, kind || "error"); }
function act(path, body) {
	api(path, body).then(function (r) { if (!r.ok) notify((r.body && r.body.error) || "refused"); }).catch(function () { notify("brij isn't answering"); });
}
// /katy's Hire and Fire: the frame calls these, which carry the approver key, so a token alone (a
// session's curl) can't hire or fire. Each resolves { ok, error, name }; a toast says what happened.
function roster(path, name, verb) {
	return api(path, { name: name, key: APPROVER }).then(function (r) {
		if (r.ok) { toast(verb + " " + r.body.name + ".", "info"); return { ok: true, name: r.body.name }; }
		notify((r.body && r.body.error) || "refused");
		if (r.body && r.body.reload) { notify("this page is older than brij: reloading", "info"); setTimeout(function () { location.reload(); }, 800); }
		return { ok: false, error: (r.body && r.body.error) || "refused" };
	}).catch(function () { return { ok: false, error: "brij isn't answering" }; });
}
window.brijHire = function (name) { return roster("/api/hire", String(name || ""), "Hired"); };
window.brijFire = function (name) { return roster("/api/fire", String(name || ""), "Fired"); };
// /katy's PR watches (nosedive-katy#247): add one (a PR's or comment thread's URL, the katy thread its replies go to) or
// drop one, carrying the approver key as Hire does. Each resolves { ok, error }; a toast says what happened.
function prWatch(path, body, said) {
	body.key = APPROVER;
	return api(path, body).then(function (r) {
		if (r.ok) { toast(said(r.body), "info"); return { ok: true, body: r.body }; }
		notify((r.body && r.body.error) || "refused");
		if (r.body && r.body.reload) { notify("this page is older than brij: reloading", "info"); setTimeout(function () { location.reload(); }, 800); }
		return { ok: false, error: (r.body && r.body.error) || "refused" };
	}).catch(function () { return { ok: false, error: "brij isn't answering, so it may or may not have reached Katy: check the list before trying again" }; });
}
// No thread (New thread, katy-rpc 1.28.0) sends none: the toast names the thread katy's answer has, and opens it in the
// chat; a new watch has none until its first reply, which finds the PR's own thread or starts one.
window.brijWatchPr = function (url, thread) {
	var body = { url: String(url || "") };
	if (thread) body.katyThread = String(thread);
	return prWatch("/api/pr-watch", body, function (b) {
		var lead = b.existing ? "Katy already watches that PR thread" : "Katy watches that PR thread";
		if (!b.katyThread) return lead + ": its replies go to " + ${JSON.stringify(NO_THREAD_YET)} + ".";
		var home = lead + ": its replies go to “" + (b.katyThreadName || "a katy thread") + "”";
		// A thread picked that the watch's home isn't: katy made it a follower, which gets a pointer to each reply.
		return b.followerName ? home + ", with a pointer in “" + b.followerName + "”." : home + ".";
	}).then(function (r) {
		if (r.ok && !thread && r.body && r.body.katyThread) window.brijOpenThread(r.body.katyThread);
		return r;
	});
};
// /katy's "Katy reviews approval cards" (nosedive-katy#292): the pilot's switch, carrying the approver key as Hire does.
// Resolves { ok, on, error }; a toast says what happened.
window.brijApprovalReview = function (on) {
	return api("/api/approval-review", { on: Boolean(on), key: APPROVER }).then(function (r) {
		if (r.ok) { toast(r.body.on ? "Katy reviews approval cards." : "Katy no longer reviews approval cards.", "info"); return { ok: true, on: r.body.on }; }
		notify((r.body && r.body.error) || "refused");
		if (r.body && r.body.reload) { notify("this page is older than brij: reloading", "info"); setTimeout(function () { location.reload(); }, 800); }
		return { ok: false, error: (r.body && r.body.error) || "refused" };
	}).catch(function () { var why = "brij isn't answering, so the switch may or may not have reached Katy: check the toggle after a reload"; notify(why); return { ok: false, error: why }; });
};
// New approval cards (nosedive-brij#180): a browser notification (only once the pilot has granted them: brij never asks
// unprompted), a tab badge (the title and the icon count the cards waiting), and a short sound when the pilot turns it
// on (off by default, kept per pilot in this browser). A card counts as new once: those already waiting when the page
// loads are only badged.
function cardSoundKey() { return "brij-card-sound-" + location.port + "-" + ((S.brij && S.brij.pilot) || "pilot"); }
function cardSoundOn() { try { return localStorage.getItem(cardSoundKey()) === "on"; } catch (e) { return false; } }
function setCardSound(on) { try { if (on) localStorage.setItem(cardSoundKey(), "on"); else localStorage.removeItem(cardSoundKey()); } catch (e) {} }
var cardAudio = null;
// Two soft rising tones, made here (no file to fetch): true when the browser could play them.
function cardChime() {
	try {
		var Ctx = window.AudioContext || window.webkitAudioContext;
		if (!Ctx) return false;
		cardAudio = cardAudio || new Ctx();
		if (cardAudio.state === "suspended" && cardAudio.resume) cardAudio.resume();
		var t = cardAudio.currentTime;
		[660, 990].forEach(function (f, i) {
			var o = cardAudio.createOscillator(), g = cardAudio.createGain(), at = t + i * 0.16;
			o.type = "sine";
			o.frequency.value = f;
			g.gain.setValueAtTime(0.0001, at);
			g.gain.exponentialRampToValueAtTime(0.18, at + 0.02);
			g.gain.exponentialRampToValueAtTime(0.0001, at + 0.15);
			o.connect(g);
			g.connect(cardAudio.destination);
			o.start(at);
			o.stop(at + 0.16);
		});
		return true;
	} catch (e) { return false; }
}
function notifyState() { return typeof Notification === "undefined" ? "unsupported" : Notification.permission; }
// A notification for a new card while the pilot isn't looking at this page; clicking it brings brij forward.
function cardNotification(a) {
	if (notifyState() !== "granted") return;
	if (document.visibilityState === "visible" && typeof document.hasFocus === "function" && document.hasFocus()) return;
	try {
		// Silent: the only sound a card makes is the pilot's opt-in chime, never the browser's own. The body never names the
		// call: the card may come from a katy that clipped its summary before scrubbing it, and the lock screen shows this.
		var n = new Notification("Approve? " + (a.askerShort || "An agent") + " asks", { body: "An approval card waits in brij", tag: "brij-card-" + a.id, silent: true });
		n.onclick = function () { try { window.focus(); } catch (e) {} n.close(); };
	} catch (e) {}
}
// The tab's icon: brij's mark with the count of cards waiting, or none.
function cardBadge(n) {
	var link = document.querySelector('link[rel="icon"]');
	if (!n) { if (link) link.remove(); return; }
	if (!link) { link = document.createElement("link"); link.rel = "icon"; document.head.appendChild(link); }
	var label = n > 9 ? "9+" : String(n);
	link.href = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="15" fill="#d93025"/><text x="16" y="22" font-family="sans-serif" font-size="' + (label.length > 1 ? 15 : 18) + '" font-weight="700" fill="#fff" text-anchor="middle">' + label + "</text></svg>");
}
var cardsSeen = null;
// The cards not seen before in this page; the first list only marks what is already waiting. Only the ids waiting now
// are kept (a card's id is never reused), so a long-lived page doesn't grow with every card it ever saw.
function freshCards(list) {
	var first = cardsSeen === null;
	var before = cardsSeen || {};
	var now = {};
	var fresh = [];
	list.forEach(function (a) { if (a && a.id) { if (!before[a.id] && !now[a.id] && !first) fresh.push(a); now[a.id] = true; } });
	cardsSeen = now;
	return fresh;
}
function cardsArrived(list) {
	var fresh = freshCards(list);
	if (!fresh.length) return;
	fresh.forEach(cardNotification);
	if (cardSoundOn()) cardChime();
}
// /katy's "New approval cards": the sound's setting and test, and the notifications' state, through this page.
window.brijCardSound = function (on) { if (on !== undefined) setCardSound(Boolean(on)); return cardSoundOn(); };
window.brijCardChime = function () { return cardChime(); };
// /katy's approve wait (katy-rpc 1.28.19): carrying the approver key as Hire does. Resolves { ok, wait, error }.
// /katy's Provider buttons: asks katydid, through brij, to make Claude or Codex Katy. The section redraws as it happens.
window.brijSwitch = function (to) {
	return api("/api/provider-switch", { harness: String(to || ""), key: APPROVER }).then(function (r) {
		if (r.ok) return { ok: true, html: r.body.html };
		if (r.body && r.body.reload) { notify("this page is older than brij: reloading", "info"); setTimeout(function () { location.reload(); }, 800); }
		return { ok: false, error: (r.body && r.body.error) || "refused" };
	}).catch(function () { return { ok: false, error: "brij isn't answering, so the switch may or may not have been asked for" }; });
};
window.brijApproveWait = function (seconds) {
	return api("/api/approve-wait", { seconds: Number(seconds), key: APPROVER }).then(function (r) {
		if (r.ok) { toast("Approval cards wait " + r.body.seconds + " seconds.", "info"); return { ok: true, wait: r.body }; }
		notify((r.body && r.body.error) || "refused");
		if (r.body && r.body.reload) { notify("this page is older than brij: reloading", "info"); setTimeout(function () { location.reload(); }, 800); }
		return { ok: false, error: (r.body && r.body.error) || "refused" };
	}).catch(function () { var why = "brij isn't answering, so the wait may or may not have reached Katy: check it after a reload"; notify(why); return { ok: false, error: why }; });
};
window.brijUnwatchPr = function (id) { return prWatch("/api/pr-unwatch", { watch: String(id || "") }, function () { return "Katy stopped watching that PR thread."; }); };
// /katy's Find work for idle agents (brij#58): katy's find-work for the effort the Focus chip shows (the hero for none), to
// fill the idle roster slots; the thread katy answers in opens in the chat. Resolves { ok, error, effort, thread }.
// idem: the /katy page's one key per load, so a repeat from that page is one request (katy keeps it once).
window.brijFindWork = function (idem) {
	var effort = katyEffort();
	idem = typeof idem === "string" && idem ? idem : "fw" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
	return api("/api/find-work", { effort: effort, idem: idem, key: APPROVER }).then(function (r) {
		if (!r.ok) {
			notify((r.body && r.body.error) || "Katy didn't get it");
			if (r.body && r.body.reload) { notify("this page is older than brij: reloading", "info"); setTimeout(function () { location.reload(); }, 800); }
			return { ok: false, error: (r.body && r.body.error) || "refused" };
		}
		var n = (r.body.idle || []).length;
		var where = r.body.effort === "hero" || r.body.effort === "main" ? "the hero" : "the " + r.body.effort + " effort";
		// Tidy (katy's \`auto\`, when it sends one): katy starts low-risk work itself, noting each start; no proposal to approve.
		toast(r.body.auto === true ? "Katy is filling " + n + " idle " + (n === 1 ? "slot" : "slots") + " in " + where + " with low-risk work itself (" + presenceLabel(1).name + "): each start is noted in the new thread, and anything that needs your word waits for " + presenceLabel(0).name : "Asked Katy to find work for " + n + " idle " + (n === 1 ? "agent" : "agents") + " in " + where + ": Katy proposes in the new thread, and nothing starts until you approve", "info");
		if (r.body.thread) window.brijOpenThread(r.body.thread);
		return { ok: true, effort: r.body.effort, thread: r.body.thread, auto: r.body.auto === true };
	}).catch(function () { return { ok: false, error: "brij isn't answering: nothing was sent" }; });
};
// This device's UI state: the browser keeps it (localStorage) and brij keeps a copy in
// .nosedive/local/brij/ui.json (POST /api/ui, batched), never in the pilot's state, so a cleared browser on this device
// gets its layout, drafts and collapse back. The conversation itself is katy's.
var DEVICE = (function () {
	var k = "brij-device-" + location.port;
	try {
		var d = localStorage.getItem(k);
		if (!d) { d = "d" + Math.random().toString(36).slice(2, 12); localStorage.setItem(k, d); }
		return d;
	} catch (e) { return "d-nostorage"; }
})();
var uiPatch = null;
var uiTimer = null;
function uiPush(patch) {
	uiPatch = uiPatch || { device: DEVICE };
	["layout", "drafts", "seen"].forEach(function (k) {
		if (!patch[k]) return;
		uiPatch[k] = uiPatch[k] || {};
		Object.keys(patch[k]).forEach(function (x) { uiPatch[k][x] = patch[k][x]; });
	});
	if (uiTimer) return;
	uiTimer = setTimeout(function () {
		var body = uiPatch;
		uiPatch = null;
		uiTimer = null;
		api("/api/ui", body).catch(function () {});
	}, 600);
}
// Drafts: what's typed in a box survives a reload or a reconnect (localStorage, per box: "main" or a thread id).
function draftKey(key) { return "brij-draft-" + location.port + "-" + key; }
function saveDraft(key, text) {
	try { if (text) localStorage.setItem(draftKey(key), text); else localStorage.removeItem(draftKey(key)); } catch (e) {}
	var d = {};
	d[key] = text || "";
	uiPush({ drafts: d });
}
function loadDraft(key) {
	try { return localStorage.getItem(draftKey(key)) || ""; } catch (e) { return ""; }
}
// The box grows with what's in it (typed, pasted or put back), up to GROW_LINES lines or 40% of the window, whichever is
// smaller, then scrolls inside; emptied (sent), it shrinks back. Every fill that sets .value calls it.
var GROW_LINES = 10;
function growCap(box) {
	var cs = getComputedStyle(box);
	var px = function (k) { return parseFloat(cs[k]) || 0; };
	var line = px("lineHeight") || px("fontSize") * 1.45 || 20;
	return Math.min(line * GROW_LINES + px("paddingTop") + px("paddingBottom") + px("borderTopWidth") + px("borderBottomWidth"), window.innerHeight * 0.4);
}
function grow(box) {
	box.style.height = "auto";
	var want = box.scrollHeight + 2;
	var cap = growCap(box);
	box.style.height = Math.min(want, cap) + "px";
	box.style.overflowY = want > cap ? "auto" : "hidden";
}
function boxKey(thread) { return thread || "main"; }
// Attachments: images pasted or dropped into a box, uploaded at once (POST /api/image), shown as thumbnails until sent.
function attachKey(key) { return "brij-attach-" + location.port + "-" + key; }
function attached(key) {
	if (!S.attach[key]) {
		try { S.attach[key] = JSON.parse(localStorage.getItem(attachKey(key)) || "[]"); } catch (e) { S.attach[key] = []; }
	}
	return S.attach[key];
}
function setAttached(key, list) {
	S.attach[key] = list;
	try { if (list.length) localStorage.setItem(attachKey(key), JSON.stringify(list)); else localStorage.removeItem(attachKey(key)); } catch (e) {}
	renderAttach(key);
}
function renderAttach(key) {
	// One composer: only the tab on show draws its images.
	if (key !== boxKey(S.replyTo)) return;
	var box = $("attach");
	box.textContent = "";
	attached(key).forEach(function (a) {
		var t = el("span", "thumb");
		var img = el("img", "");
		img.src = a.url;
		img.alt = "attached image";
		t.appendChild(img);
		var x = el("button", "", "x");
		x.type = "button";
		x.title = "Remove this image";
		x.disabled = Boolean(S.cool[key]);
		x.onclick = function () { setAttached(key, attached(key).filter(function (o) { return o.name !== a.name; })); };
		t.appendChild(x);
		box.appendChild(t);
	});
}
var IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
function attachFiles(files, key) {
	var list = Array.prototype.filter.call(files, function (f) { return IMAGE_TYPES.indexOf(f.type) >= 0; });
	if (!list.length) { notify("attach a PNG, JPEG, GIF or WebP image", "info"); return; }
	if (S.cool[key]) { notify("it's about to send: Esc to edit it first", "info"); return; }
	if (!connected()) { notify("images attach only while brij is connected", "info"); return; }
	list.forEach(function (file) {
		fetch("/api/image", { method: "POST", headers: { "content-type": file.type }, body: file }).then(function (r) {
			return r.json().then(function (j) {
				if (!r.ok) { notify(j.error || "the image wasn't attached"); return; }
				setAttached(key, attached(key).concat([{ name: j.name, url: j.url }]));
			});
		}).catch(function () { notify("the image wasn't attached: brij isn't answering"); });
	});
}
// Paste (Ctrl/Cmd+V) or drop an image into a box to attach it.
function acceptImages(box, form, keyOf) {
	box.addEventListener("paste", function (ev) {
		var items = (ev.clipboardData && ev.clipboardData.items) || [];
		var files = [];
		for (var i = 0; i < items.length; i++) if (items[i].kind === "file" && items[i].type.indexOf("image/") === 0) files.push(items[i].getAsFile());
		if (!files.length) return;
		if (!ev.clipboardData.getData("text/plain")) ev.preventDefault();
		attachFiles(files, keyOf());
	});
	form.addEventListener("dragover", function (ev) { ev.preventDefault(); form.classList.add("drop"); });
	form.addEventListener("dragleave", function () { form.classList.remove("drop"); });
	form.addEventListener("drop", function (ev) {
		ev.preventDefault();
		form.classList.remove("drop");
		if (ev.dataTransfer && ev.dataTransfer.files.length) attachFiles(ev.dataTransfer.files, keyOf());
	});
}
function imagesOf(names) { return (names || []).map(function (n) { return { name: n, url: "/api/image/" + encodeURIComponent(n) }; }); }
function imageStrip(names) {
	var strip = el("div", "imgs");
	(names || []).forEach(function (n) {
		var a = el("a", "");
		a.href = "/api/image/" + encodeURIComponent(n);
		a.target = "_blank";
		a.rel = "noopener noreferrer";
		var img = el("img", "");
		img.src = a.href;
		img.alt = "attached image";
		img.onerror = function () { strip.replaceChild(el("span", "missing", "an image (not on this machine)"), a); };
		a.appendChild(img);
		strip.appendChild(a);
	});
	return strip;
}
// Puts text back into its box (its tab in the composer: a reply's thread's, opened if it was closed, or the base tab's
// for a new thread), ahead of anything already there.
function putBack(text, thread, images, at) {
	var box = $("text");
	// A send counting down in that box stops: it would send what it held and empty the box, this text with it.
	if (S.cool && S.cool[boxKey(thread)]) { delete S.cool[boxKey(thread)]; syncLocks(); }
	// An undo the pilot asked for puts the text back where they can see it: its tab, its thread expanded.
	if (thread) openTab(thread);
	else if (S.replyTo) showTab(null);
	if (images && images.length) setAttached(boxKey(thread), imagesOf(images).concat(attached(boxKey(thread))));
	box.value = text + (box.value.trim() ? "\n" + box.value : "");
	saveDraft(boxKey(thread), box.value);
	grow(box);
	box.focus();
	// at: what to change in it, selected.
	try { if (at) box.setSelectionRange(at.start, at.end); else box.setSelectionRange(text.length, text.length); } catch (e) {}
}
// Undo a pending send and put its text back to edit: a held message (in its 10 s window).
function undoInto(m) {
	var thread = threadOf(m) === m.id ? null : threadOf(m);
	return api("/api/undo", { id: m.id }).then(function (r) {
		if (r.ok) putBack(m.text, thread, m.images);
		else notify(r.status === 409 ? "already sent: too late to undo; Retract it instead" : (r.body && r.body.error) || "not undone");
	}).catch(function () { notify("brij isn't answering"); });
}
// Undo a message queued while disconnected: out of the outbox, back to edit.
function unqueueInto(q) {
	S.outbox = S.outbox.filter(function (o) { return o.id !== q.id; });
	saveOutbox();
	putBack(q.text, q.thread, q.images);
	renderFeed();
}
// A box's last pending send: what it sent last if still held, else its newest held message, else its newest queued one.
function pendingFor(thread) {
	var key = boxKey(thread);
	var mine = function (m) { return m.from === "pilot" && m.state === "held" && (thread ? threadOf(m) === thread : threadOf(m) === m.id); };
	var held = S.messages.filter(mine);
	var last = held.filter(function (m) { return m.id === S.lastSent[key]; })[0] || held[held.length - 1];
	if (last) return { message: last };
	var q = S.outbox.filter(function (o) { return (o.thread || null) === (thread || null); });
	return q.length ? { queued: q[q.length - 1] } : null;
}
// Esc in a box: undo its pending send (waiting for one still on its way). Returns whether there was one.
function escUndo(thread) {
	var key = boxKey(thread);
	if (S.inflight[key]) {
		S.inflight[key].then(function () { var p = pendingFor(thread); if (p && p.message) undoInto(p.message); });
		return true;
	}
	var p = pendingFor(thread);
	if (!p) return false;
	if (p.message) undoInto(p.message);
	else unqueueInto(p.queued);
	return true;
}
// The composer's tabs (brij#160): one composer for everything, at the bottom. Its base tab writes a new thread; Reply,
// or anything else that opens a thread (brijOpenThread: a PR watch's thread on /katy, a Decide, a thread link in the
// chat), opens a tab "Replying to <name>" for that thread, or shows the one already open. A tab is a box key (boxKey:
// "main" or the thread's id), so each keeps its own draft, images and countdown. S.replyTo is the tab on show (null: the
// base); S.tabs the reply tabs in the order they opened, kept in this browser so a reload keeps them; S.tabTrail the
// tabs by when each was last shown ("" the base), so closing one goes back to the one before; S.tabBack where the feed
// was when each was shown, so Esc goes back there.
function tabsKey() { return "brij-tabs-" + location.port; }
function loadTabs() {
	try {
		var t = JSON.parse(localStorage.getItem(tabsKey()) || "[]");
		return Array.isArray(t) ? t.filter(function (id, i) { return typeof id === "string" && /^[A-Za-z0-9_.:-]{1,80}$/.test(id) && t.indexOf(id) === i; }) : [];
	} catch (e) { return []; }
}
function saveTabs() { try { if (S.tabs.length) localStorage.setItem(tabsKey(), JSON.stringify(S.tabs)); else localStorage.removeItem(tabsKey()); } catch (e) {} }
// A reply tab's name: its thread's (THREAD_NAME's, as its head reads), or "a thread" before brij has its messages.
function tabName(id) {
	var first = null;
	for (var i = 0; i < S.messages.length && !first; i++) if (threadOf(S.messages[i]) === id) first = S.messages[i];
	return threadNameOf(S.threads && S.threads[id], first) || "a thread";
}
var REPLY_HINT = "Reply: Enter sends, Esc clears, then closes the tab";
// The tab strip, shown while a reply tab is open: the base tab, then each reply tab with its close button. A tablist:
// the tab on show is the one Tab reaches; arrows, Home and End move between tabs; Delete closes a reply tab.
function renderTabs() {
	var bar = $("tabs");
	var on = S.replyTo;
	$("text").setAttribute("aria-label", on ? "Reply to " + tabName(on) : "New thread");
	tabNamesShown = tabNames();
	bar.textContent = "";
	bar.hidden = !S.tabs.length;
	if (!S.tabs.length) return;
	[null].concat(S.tabs).forEach(function (id) {
		var key = boxKey(id);
		var name = id ? tabName(id) : "";
		var wrap = el("div", "tab" + (id === on ? " on" : "") + (S.cool[key] ? " sending" : ""));
		wrap.setAttribute("role", "presentation");
		wrap.setAttribute("data-key", key);
		var b = el("button", "tabbtn");
		b.type = "button";
		b.setAttribute("role", "tab");
		b.setAttribute("aria-selected", id === on ? "true" : "false");
		b.setAttribute("aria-controls", "text");
		b.setAttribute("data-tab", id || "");
		b.setAttribute("data-testid", id ? "reply-tab" : "base-tab");
		b.tabIndex = id === on ? 0 : -1;
		b.title = id ? "Replying to " + name + " (Delete closes this tab)" : "Write a new thread";
		// The tab on show says what the box does, "Replying to <name>"; the others, to fit, just their thread's name.
		if (id) b.setAttribute("aria-label", "Replying to " + name);
		if (id && id === on) b.appendChild(el("span", "lbl", "Replying to "));
		b.appendChild(el("span", "name", id ? name : "New thread"));
		b.onclick = function () { pickTab(id, true); };
		wrap.appendChild(b);
		if (id) {
			var x = el("button", "x", "\u00d7");
			x.type = "button";
			x.tabIndex = -1;
			x.setAttribute("aria-label", "Close the reply to " + name);
			x.setAttribute("data-testid", "reply-tab-close");
			x.title = "Close this tab (its draft is kept for its thread's next Reply)";
			x.onclick = function () { closeTab(id, true); $("text").focus({ preventScroll: true }); };
			wrap.appendChild(x);
		}
		bar.appendChild(wrap);
	});
	// A strip wider than the composer scrolls: the tab on show is kept in it.
	var shown = bar.querySelector ? bar.querySelector(".tab.on") : null;
	if (shown && shown.scrollIntoView) shown.scrollIntoView({ block: "nearest", inline: "nearest" });
}
// Shows a tab (null: the base) in the composer: its draft, or its countdown's text, fills the box.
function showTab(id) {
	S.replyTo = id || null;
	S.tabTrail = S.tabTrail.filter(function (k) { return k !== (id || ""); }).concat([id || ""]);
	var key = boxKey(S.replyTo);
	var box = $("text");
	box.value = S.cool[key] ? S.cool[key].text : loadDraft(key);
	CMD.err = "";
	renderTabs();
	renderAttach(key);
	syncLocks();
	syncComposer();
	renderNewIn();
	renderCmds();
	grow(box);
	markReplying();
}
// The thread the tab on show replies to is marked in the feed (renderFeed marks it too), and no other.
function markReplying() {
	var feed = $("feed");
	if (!feed || !feed.querySelectorAll) return;
	var ts = feed.querySelectorAll(".thread[data-thread]");
	for (var i = 0; i < ts.length; i++) ts[i].classList.toggle("replying", ts[i].getAttribute("data-thread") === S.replyTo);
}
// Shows a reply tab and brings its thread, expanded, to its end above the composer. Where the feed was (back, else where
// it is now) is kept for Esc to go back to; a visit with nowhere to keep clears an older one.
function visitTab(id, back) {
	if (id !== S.replyTo) {
		var b = back === undefined ? feedAnchor($("feed")) : back;
		if (b) S.tabBack[id] = b;
		else delete S.tabBack[id];
	}
	if (Fold.folded(id)) Fold.set(id, false);
	showTab(id);
	renderFeed();
	toThreadEnd(id);
}
// Reply (and every other way in): the thread's tab, opened or shown, its end in view, the box focused.
function openTab(id, back) {
	if (typeof id !== "string" || !/^[A-Za-z0-9_.:-]{1,80}$/.test(id)) return;
	if (S.tabs.indexOf(id) < 0) { S.tabs.push(id); saveTabs(); }
	visitTab(id, back);
	$("text").focus({ preventScroll: true });
}
// A tab picked in the strip: a reply tab as Reply shows it; the base tab, just shown.
function pickTab(id, focusBox) {
	if (id) visitTab(id);
	else if (S.replyTo) showTab(null);
	if (focusBox) $("text").focus({ preventScroll: true });
}
// Closes a reply tab (its draft stays saved for its thread; a countdown in it stops, unsent). Shown, the composer goes
// back to the tab shown before it; snap (Esc, its close button): the feed goes back to where it was when the tab opened.
// A send closes it without moving the feed, so the reply just sent stays in view.
function closeTab(id, snap) {
	if (S.tabs.indexOf(id) < 0) return;
	delete S.cool[id];
	S.tabs = S.tabs.filter(function (k) { return k !== id; });
	saveTabs();
	S.tabTrail = S.tabTrail.filter(function (k) { return k !== id; });
	var back = S.tabBack[id];
	delete S.tabBack[id];
	if (S.replyTo !== id) { renderTabs(); return; }
	var prev = S.tabTrail.length ? S.tabTrail[S.tabTrail.length - 1] : "";
	showTab(prev || null);
	if (!snap) return;
	var feed = $("feed");
	var n = back ? feed.querySelector(back.key) : null;
	if (n) { setScroll(feed, feed.scrollTop + n.getBoundingClientRect().top - feed.getBoundingClientRect().top - back.off); follow = below(feed) < 80; syncBelow(); }
	else if (prev) toThreadEnd(prev);
}
// Esc in the composer, in order: a countdown stops (to edit); the tab's pending send comes back to edit; a reply just sent
// from a tab that closed comes back (its tab reopens); then, in a reply tab only, the draft clears, and on an empty one
// the tab closes, back to the tab before it. Returns whether Esc did something (the base tab, empty: nothing).
function composerEsc() {
	var key = boxKey(S.replyTo);
	if (S.cool[key]) { cancelCool(key); return true; }
	if (escUndo(S.replyTo)) return true;
	var last = S.lastReply;
	S.lastReply = null;
	if (last && last !== S.replyTo && escUndo(last)) return true;
	if (!S.replyTo) return false;
	var box = $("text");
	if (box.value || attached(key).length) {
		box.value = "";
		saveDraft(key, "");
		setAttached(key, []);
		grow(box);
		return true;
	}
	closeTab(S.replyTo, true);
	box.focus({ preventScroll: true });
	return true;
}
$("tabs").addEventListener("keydown", function (ev) {
	var b = ev.target && ev.target.closest ? ev.target.closest('[role="tab"]') : null;
	if (!b) return;
	var keys = [""].concat(S.tabs);
	var at = keys.indexOf(b.getAttribute("data-tab") || "");
	var to = -1;
	if (ev.key === "ArrowRight") to = (at + 1) % keys.length;
	else if (ev.key === "ArrowLeft") to = (at + keys.length - 1) % keys.length;
	else if (ev.key === "Home") to = 0;
	else if (ev.key === "End") to = keys.length - 1;
	else if ((ev.key === "Delete" || ev.key === "Backspace") && at > 0) { ev.preventDefault(); closeTab(keys[at], true); focusTab(); return; }
	if (to < 0) return;
	ev.preventDefault();
	pickTab(keys[to] || null, false);
	focusTab();
});
// The keyboard focus on the tab on show (the box when the strip is gone).
function focusTab() {
	var t = document.querySelector('#tabs [aria-selected="true"]');
	if (t) t.focus({ preventScroll: true });
	else $("text").focus({ preventScroll: true });
}
// After a feed redraw: the tabs again if a thread's name changed (a rename, its first message arriving), unless the
// keyboard is in the strip.
var tabNamesShown = "";
function tabNames() { return S.tabs.map(tabName).join("\n"); }
// Whether a thread takes a reply in its tab: not closed, not deleted (brij has it open, or doesn't know it yet).
function replyable(id) { var s = threadState(id); return s !== "resolved" && s !== "deleted"; }
function renderTabNames() {
	// A thread that closed (or went) takes its reply tab with it; its draft stays saved for when it reopens.
	S.tabs.filter(function (id) { return !replyable(id); }).forEach(function (id) {
		if (id === S.replyTo && loadDraft(id)) notify("That thread closed, so its reply tab did too. Your draft is kept for when it reopens.", "info");
		closeTab(id);
	});
	if (tabNames() === tabNamesShown) return;
	var bar = $("tabs");
	if (bar.contains && bar.contains(document.activeElement)) return;
	renderTabs();
}
// Typing is activity (a draft never reaches katy): at most one ping every 10 s, the first keystroke at once, so katy's idle
// timer never marks the pilot away mid-sentence and an away pilot who starts typing is back. Focus, scrolling and reading
// send nothing.
var lastActive = 0;
function typing() {
	if (Date.now() - lastActive < 10000) return;
	lastActive = Date.now();
	api("/api/active", {}).catch(function () { lastActive = 0; });
}
// What katy's message asks of the pilot (katy:say/ask --kind): Decide, Look or FYI. A Decide the pilot has answered
// (view.ts's rule, the one Waiting on you counts by) drops its chip for a quiet mark that keeps the choice:
// "Answered: <option>", or "Answered" when katy took the pilot's word for it.
function kindChip(k, n, answered) {
	if (k === "decide" && answered) {
		var a = el("span", "kind answered", "Answered" + (answered.choice ? ": " + answered.choice : ""));
		a.setAttribute("data-testid", "kind-answered");
		return a;
	}
	var c = el("span", "kind " + k, k === "decide" ? (n > 1 ? n + " decisions" : "Decide") : k === "look" ? "Look" : "FYI");
	c.setAttribute("data-testid", "kind-" + k);
	return c;
}
function messageCard(m) {
	var card = el("div", "msg " + m.from + " " + m.state);
	card.id = "m-" + m.id;
	var name = m.approval ? "brij approvals" : katyName();
	if (m.approval) card.className += " approvalnote";
	if (m.from === "session") {
		var mw = el("div", "who", name + (m.proposal ? " proposes" : ""));
		if (m.kind) mw.appendChild(kindChip(m.kind, 0, m.answered));
		if (!m.approval) mw.appendChild(helpButton(threadOf(m), m.id, m.options ? "question" : "message"));
		card.appendChild(mw);
		card.setAttribute("data-word", m.id);
		if (findingIn(threadOf(m)) === m.id) card.className += " finding";
	}
	if (m.text) card.appendChild(rich(m.text));
	if (m.images && m.images.length) card.appendChild(imageStrip(m.images));
	if (m.approval) card.appendChild(approvalStatus(m.approval));
	// katy's question or proposal on a card of its own (it started the thread, or names no pilot message): its buttons under it.
	if (m.options) card.appendChild(optionsBox(m.options));
	if (m.proposal) card.appendChild(proposalStatus(m.proposal));
	var meta = el("div", "meta");
	if (m.from === "pilot") {
		meta.appendChild(stateChip(m));
		if (m.state === "held") {
			var u = el("button", "", "Undo");
			u.title = "Cancel it and put it back to edit (Esc in its box does the same)";
			u.onclick = function () { undoInto(m); };
			meta.appendChild(u);
		} else if ((m.state === "sent" || m.state === "queued") && !m.request && !m.findWork) {
			// A request (an effort switch, a push, find work) is katy's to run once made: nothing to retract (hitter).
			var r = el("button", "", "Retract");
			r.title = "Take it back: until " + katyName() + " has heard it";
			r.onclick = function () { api("/api/retract", { id: m.id }); };
			meta.appendChild(r);
		}
	}
	meta.appendChild(when(m.at));
	card.appendChild(meta);
	(m.replies || []).forEach(function (rp) {
		var r = el("div", "reply" + (rp.proposal ? " proposal" : "") + (findingIn(threadOf(m)) === rp.id ? " finding" : ""));
		r.setAttribute("data-word", rp.id);
		var who = el("div", "who", name + (rp.proposal ? " proposes " : " "));
		who.appendChild(when(rp.at));
		if (rp.kind) who.appendChild(kindChip(rp.kind, 0, rp.answered));
		if (!m.approval) who.appendChild(helpButton(threadOf(m), rp.id, rp.options ? "question" : "message"));
		r.appendChild(who);
		r.appendChild(rich(rp.text));
		if (rp.proposal) r.appendChild(proposalStatus(rp.proposal));
		if (rp.options) r.appendChild(optionsBox(rp.options));
		card.appendChild(r);
	});
	return card;
}
// New (a question for the pilot goes in a thread, a new one or the most relevant one, marked new): a thread the
// session asked in (options, or "ask": true) shows New in its place (by activity, like the rest), the tab counting
// them, until the pilot opens it here (expands it, or clicks in it: the page-only /api/seen) or answers it.
// Screen readers: the feed is no live region, or every redraw (each poll, fold and tab) would be read
// again; katy's new words are read here instead, once each. The first list is only noted: nothing is new on load.
var heardWords = null;
function announceNew() {
	var ids = {};
	var fresh = [];
	S.messages.forEach(function (m) {
		if (m.from === "session" && !m.approval) { ids[m.id] = true; if (heardWords && !heardWords[m.id] && m.text) fresh.push(m.text); }
		(m.replies || []).forEach(function (r) { ids[r.id] = true; if (heardWords && !heardWords[r.id] && r.text) fresh.push(r.text); });
	});
	heardWords = ids;
	if (!fresh.length) return;
	var last = fresh[fresh.length - 1];
	$("announce").textContent = katyName() + ": " + (last.length > 200 ? last.slice(0, 200) + "\u2026" : last) + (fresh.length > 1 ? " (and " + (fresh.length - 1) + " more)" : "");
}
function isNew(t) { return Boolean(S.threads[t.id] && S.threads[t.id].new) && t.state !== "resolved"; }
function askedBadge() {
	var b = el("span", "asked", "New");
	b.setAttribute("data-testid", "thread-asked");
	b.title = katyName() + " asked you something here";
	return b;
}
var seeing = {};
function seen(id) {
	if (seeing[id] || !(S.threads[id] && S.threads[id].new) || stale()) return;
	seeing[id] = true;
	api("/api/seen", { thread: id, key: APPROVER }).then(function () { delete seeing[id]; }).catch(function () { delete seeing[id]; });
}
// A reply's options (clickable buttons rather than typing the word): a button each, the recommended one first and
// tagged; a click (page-only, the approver key) sends its label into the thread as your message. Then the buttons
// stay, disabled, the picked one marked. Newer options in the thread never spend older ones: each stays live until
// katy settles it or it expires (brij#101). The reply box still works for anything else.
function optionsBox(o) {
	var box = el("div", "options " + o.state);
	box.setAttribute("data-testid", "options");
	box.setAttribute("data-state", o.state);
	var items = o.items.slice();
	if (o.recommended) items.sort(function (a, b) { return (b.key === o.recommended) - (a.key === o.recommended); });
	var buttons = [];
	var live = o.state === "pending" && !stale();
	items.forEach(function (it) {
		var rec = it.key === o.recommended;
		var picked = o.state === "chosen" && it.key === o.chosen;
		// The recommended one is outlined and tagged, never filled: a fill reads as already picked.
		var b = el("button", (rec ? "rec" : "") + (picked ? " picked" : ""), (picked ? "\u2713 " : "") + it.label);
		if (rec) b.appendChild(el("span", "tag", "Recommended"));
		b.type = "button";
		b.setAttribute("data-option", it.key);
		b.title = it.hint || (rec ? "Recommended" : it.label);
		b.disabled = !live;
		b.onclick = function () {
			buttons.forEach(function (x) { x.disabled = true; });
			api("/api/choose", { options: o.id, choice: it.key, key: APPROVER }).then(function (r) {
				if (r.ok) return;
				if (r.body && r.body.reload) { notify("this page is older than brij: reloading to pick", "info"); setTimeout(function () { location.reload(); }, 800); return; }
				notify((r.body && r.body.error) || "not picked");
				if (!r.body || !r.body.state) buttons.forEach(function (x) { x.disabled = false; });
			}).catch(function () { buttons.forEach(function (x) { x.disabled = false; }); notify("brij isn't answering"); });
		};
		buttons.push(b);
		box.appendChild(b);
	});
	if (o.state === "pending" && stale()) box.appendChild(el("span", "mute", "Reload to pick"));
	else if (o.state === "chosen" && o.settled) box.appendChild(settledNote(o));
	else if (o.state === "chosen") box.appendChild(el("span", "mute", "Picked at " + clock(o.decidedAt)));
	else if (o.state === "expired") box.appendChild(el("span", "mute", "Expired: ask " + katyName() + " again"));
	return box;
}
// An answer katy settled from the pilot's typed word (a decision made in words marks its button as if clicked):
// picked "by your message", linked, with Undo.
function settledNote(o) {
	var n = el("span", "mute settled");
	n.setAttribute("data-testid", "settled");
	n.appendChild(document.createTextNode("Picked by "));
	var a = el("a", "", o.settled.via === "action" ? "your \u201cGo with your recommendation\u201d" : "your message");
	a.href = "#m-" + o.settled.message;
	a.onclick = function (ev) { var t = document.getElementById("m-" + o.settled.message); if (!t) return; ev.preventDefault(); t.scrollIntoView({ block: "center" }); };
	n.appendChild(a);
	n.appendChild(document.createTextNode(" at " + clock(o.decidedAt) + " "));
	var u = el("button", "small", "Undo");
	u.type = "button";
	u.title = "That's not what I picked: make the buttons live again (" + katyName() + " hears it)";
	u.disabled = stale();
	u.onclick = function () {
		u.disabled = true;
		api("/api/unsettle", { options: o.id, key: APPROVER }).then(function (r) {
			if (r.ok) return;
			u.disabled = false;
			notify((r.body && r.body.error) || "not undone");
		}).catch(function () { u.disabled = false; notify("brij isn't answering"); });
	};
	n.appendChild(u);
	return n;
}
// Help (katy explains the thing and recommends a safe way on): "?" on katy's messages, questions and each thread's
// head asks katy, page-only, to explain it in the thread; the thread says "katy is explaining…" until katy says
// something there.
function helpButton(thread, id, about) {
	var what = about === "thread" ? "this thread" : about === "question" ? "this question" : "this message";
	var b = el("button", "help", "?");
	b.type = "button";
	b.setAttribute("data-testid", "help");
	b.setAttribute("data-about", about);
	b.setAttribute("data-focus", "help:" + thread + ":" + (id || ""));
	b.setAttribute("aria-label", "Help: explain " + what);
	b.title = "Ask " + katyName() + " to explain " + what + " and recommend a safe way on";
	b.disabled = stale();
	if (S.helping[thread + ":" + (id || "")]) b.setAttribute("aria-busy", "true");
	b.onclick = function (ev) { ev.stopPropagation(); askHelp(thread, id); };
	return b;
}
// Contextual actions from mounted capes: asked once per open thread, then kept for this page. A failed request is the
// same as no actions; the server independently times out each cape and caches its combined answer.
function loadThreadMountActions(t) {
	if (Object.prototype.hasOwnProperty.call(S.threadMountActions, t.id) || S.threadMountActionsLoading[t.id]) return;
	S.threadMountActionsLoading[t.id] = true;
	fetch("/api/thread-actions/" + encodeURIComponent(t.id), { cache: "no-store" }).then(function (r) {
		return r.ok ? r.json() : { actions: [] };
	}).then(function (j) {
		S.threadMountActions[t.id] = j && Array.isArray(j.actions) ? j.actions : [];
	}).catch(function () {
		S.threadMountActions[t.id] = [];
	}).then(function () {
		delete S.threadMountActionsLoading[t.id];
		// A background redraw: it waits for a selection in the feed like the others.
		liveFeed();
	});
}
function threadMountActions(t) {
	loadThreadMountActions(t);
	var wrap = el("span", "threadmountactions");
	wrap.setAttribute("data-testid", "thread-mount-actions");
	(S.threadMountActions[t.id] || []).forEach(function (a) {
		if (!a || typeof a.label !== "string" || typeof a.href !== "string") return;
		var b = el("button", "small", a.label);
		b.type = "button";
		b.title = typeof a.tooltip === "string" ? a.tooltip : a.label;
		b.setAttribute("data-testid", "thread-mount-action");
		b.setAttribute("data-href", a.href);
		b.onclick = function (ev) { ev.stopPropagation(); setLeft(a.href); if (narrow()) sheet(true); };
		wrap.appendChild(b);
	});
	return wrap;
}
function askHelp(thread, id) {
	var k = thread + ":" + (id || "");
	if (S.helping[k]) return;
	S.helping[k] = true;
	renderFeed();
	api("/api/help-request", id ? { thread: thread, message: id, key: APPROVER } : { thread: thread, key: APPROVER }).then(function (r) {
		delete S.helping[k];
		if (r.ok) { if (S.threads[thread]) S.threads[thread].asked = S.threads[thread].asked || "help"; renderFeed(); return; }
		renderFeed();
		if (r.body && r.body.reload) { notify("this page is older than brij: reloading", "info"); setTimeout(function () { location.reload(); }, 800); return; }
		notify((r.body && r.body.error) || "not asked");
	}).catch(function () { delete S.helping[k]; renderFeed(); notify("brij isn't answering"); });
}
// A find-work proposal (the pilot approves the chosen work before it begins, in every case): Approve or Decline
// while pending (page-only, the approver key), the outcome after.
function proposalStatus(p) {
	var box = el("div", "propstat " + p.state);
	box.setAttribute("data-testid", "proposal");
	box.setAttribute("data-state", p.state);
	if (p.state === "pending") {
		if (stale()) { box.appendChild(el("span", "", "Reload to decide")); return box; }
		var ok = el("button", "approve", "Approve");
		var no = el("button", "deny", "Decline");
		ok.type = no.type = "button";
		ok.setAttribute("data-testid", "proposal-approve");
		no.setAttribute("data-testid", "proposal-decline");
		ok.title = "Start the agent on this";
		no.title = "Not this: the session proposes something else or stops";
		var go = function (decision) {
			ok.disabled = no.disabled = true;
			api("/api/proposal", { id: p.id, decision: decision, key: APPROVER }).then(function (r) {
				if (r.ok) { notify(decision === "approve" ? "Approved: the session assigns it" : "Declined: the session proposes something else or stops", "info"); return; }
				if (r.body && r.body.reload) { notify("this page is older than brij: reloading to decide", "info"); setTimeout(function () { location.reload(); }, 800); return; }
				notify((r.body && r.body.error) || "not decided");
				ok.disabled = no.disabled = false;
			}).catch(function () { ok.disabled = no.disabled = false; notify("brij isn't answering"); });
		};
		ok.onclick = function () { go("approve"); };
		no.onclick = function () { go("decline"); };
		box.appendChild(ok);
		box.appendChild(no);
		box.appendChild(el("span", "mute", "The agent starts only once you approve."));
	} else if (p.state === "approved") box.appendChild(el("span", "", "Approved by you at " + clock(p.decidedAt) + ": the session assigns it."));
	else if (p.state === "declined") box.appendChild(el("span", "", "Declined by you at " + clock(p.decidedAt) + "."));
	else box.appendChild(el("span", "", "Replaced by a newer proposal."));
	return box;
}
// Collapse (every open thread down to its gist): globally, with
// per-thread overrides; both kept in this browser. A collapsed thread is one line; clicking it expands just that one.
// The pilot's collapse always wins until they expand it (a thread could get stuck open, its own collapse button no help:
// an open reply box kept its thread open): nothing reopens a collapsed
// thread, an open reply box or menu included; a reply that comes in meanwhile marks its line "new" instead.
var Fold = (function () {
	var ALL = "brij-fold-all-" + location.port;
	var ONE = "brij-fold-" + location.port;
	var AT = "brij-fold-at-" + location.port;
	var f = { all: false, one: {}, at: {} };
	try { f.all = localStorage.getItem(ALL) === "1"; f.one = JSON.parse(localStorage.getItem(ONE) || "{}") || {}; f.at = JSON.parse(localStorage.getItem(AT) || "{}") || {}; } catch (e) {}
	function save() {
		try { localStorage.setItem(ALL, f.all ? "1" : "0"); localStorage.setItem(ONE, JSON.stringify(f.one)); localStorage.setItem(AT, JSON.stringify(f.at)); } catch (e) {}
		uiPush({ layout: { foldAll: f.all, fold: f.one }, seen: f.at });
	}
	// From brij's copy (a cleared browser on this device): only what this browser doesn't have.
	f.restore = function (layout, seen) {
		var had = false;
		try { had = localStorage.getItem(ALL) !== null; } catch (e) {}
		if (had || !layout) return;
		if (typeof layout.foldAll === "boolean") f.all = layout.foldAll;
		if (layout.fold && typeof layout.fold === "object") f.one = layout.fold;
		if (seen && typeof seen === "object") f.at = seen;
		try { localStorage.setItem(ALL, f.all ? "1" : "0"); localStorage.setItem(ONE, JSON.stringify(f.one)); localStorage.setItem(AT, JSON.stringify(f.at)); } catch (e) {}
	};
	// When each thread was collapsed ("*": by Collapse all), so a later reply shows as new on its line.
	f.setAll = function (v) { f.all = v; f.one = {}; f.at = v ? { "*": new Date().toISOString() } : {}; save(); };
	f.set = function (id, folded) { if (folded === f.all) delete f.one[id]; else f.one[id] = folded; if (folded) f.at[id] = new Date().toISOString(); else delete f.at[id]; save(); };
	f.folded = function (id) { return id in f.one ? f.one[id] : f.all; };
	f.since = function (id) { return f.at[id] || f.at["*"] || ""; };
	return f;
})();
// Collapsing a thread puts away what was open in it: its menu. null: every thread. Its reply tab stays in the composer
// (brij#160), outside the feed.
function stowThread(id) {
	if (id === null || S.actions === id) S.actions = null;
	if (id === null || S.threadMenu === id) S.threadMenu = null;
}
// A thread's last word: its newest message or reply. Open and Closed list threads by it, the newest last (by the composer,
// where the feed opens), as each line's time shows it; New ones too.
function activeAt(t) {
	var at = "";
	t.messages.forEach(function (m) {
		if (m.at > at) at = m.at;
		(m.replies || []).forEach(function (r) { if (r.at > at) at = r.at; });
	});
	return at;
}
function byActivity(a, b) { var x = activeAt(a), y = activeAt(b); return x < y ? -1 : x > y ? 1 : 0; }
// firstLine, threadTitleOf and threadNameOf come from THREAD_NAME, the server's own (brij#157), with shortLine,
// openForName and threadFullNameOf.
// The search box (THREAD_SEARCH): what's typed in it, on, narrows every tab, its counts and the effort note to the
// threads that contain it; a folded row marks the match in its gist, or adds the words around it when the gist hasn't it.
function searching() { return searchQuery(S.search) !== ""; }
// Whether a thread really matches the search: what the match count, the effort note and a Sweep go by.
function inSearch(t) { return threadMatches(t, S.threads[t.id], S.decisions, S.search); }
// Whether a thread shows under the search: a match, or a thread with a message of the pilot's still queued, so the
// outbox never looks lost (shown, but not counted as a match nor swept).
function shownInSearch(t) { return inSearch(t) || S.outbox.some(function (q) { return q.thread === t.id; }); }
function gistLine(t, text) {
	var g = el("span", "gist", searching() ? "" : text);
	if (!searching()) return g;
	g.appendChild(markMatches(text, S.search));
	var snip = matchSnippet(t, S.threads[t.id], S.decisions, S.search, text);
	// The excerpt's whitespace is collapsed (matchSnippet), so its mark is found with the query's collapsed too.
	if (snip) { var s = markMatches(" \u2014 " + snip, S.search.replace(/\s+/g, " ")); s.className = "snip"; s.setAttribute("data-testid", "search-snippet"); g.appendChild(s); }
	return g;
}
// A search goes to the newest matches, as a tab switch does; clearing it puts the feed back where the pilot was before
// it (at the bottom, if they were following).
var searchFrom = null;
function setSearch(q) {
	if (q === S.search) return;
	var was = searching();
	S.search = q;
	var on = searching();
	if (!was && !on) return;
	var feed = $("feed");
	if (on) {
		if (!was) searchFrom = feed ? { top: feed.scrollTop, follow: follow } : null;
		toBottomNext = true;
		renderFeed();
		return;
	}
	var back = searchFrom;
	searchFrom = null;
	if (!back || back.follow) toBottomNext = true;
	renderFeed();
	if (back && !back.follow && feed) { setScroll(feed, back.top); follow = false; atBottomLast = below(feed) < 2; }
}
// Typing waits SEARCH_MS for a pause (an IME's composition, for its end); Esc and the clearing below don't wait.
var SEARCH_MS = 120;
var searchTimer = 0;
function searchSoon(q) { clearTimeout(searchTimer); searchTimer = setTimeout(function () { searchTimer = 0; setSearch(q); }, SEARCH_MS); }
function searchNow(q) { clearTimeout(searchTimer); searchTimer = 0; setSearch(q); }
// Opening a thread from elsewhere, a Sweep's thread or a new thread sent from the composer clears the search, so the
// thread shows; the caller redraws.
function clearSearch() {
	clearTimeout(searchTimer);
	searchTimer = 0;
	var b = $("tsearch");
	if (b) b.value = "";
	S.search = "";
	searchFrom = null;
}
// parked: the parked threads that match but Include parked hides; the count says so, so they never look lost.
function renderSearchCount(shown, parked) {
	var n = $("tsearchn");
	if (!n) return;
	if (!searching()) { n.hidden = true; n.textContent = ""; return; }
	n.hidden = false;
	n.textContent = shown + (shown === 1 ? " match" : " matches") + (parked ? ", " + parked + " parked " + (parked === 1 ? "also matches" : "also match") : "");
}
// A thread's title: the one katy lists for it (a rename's, katy-rpc 1.27.6), else the one its first message gave it.
function threadTitle(t) { return threadTitleOf(S.threads && S.threads[t.id], t.messages[0]); }
// The open threads' whole names (a set title, else the first line, uncut), that an untitled thread's few words stay
// unique among: worked out once a redraw (renderFeed clears it), not once a thread.
var openNames = null;
function othersOf(id) {
	if (!openNames) {
		openNames = {};
		threadList().forEach(function (x) { if (openForName(x.state)) openNames[x.id] = threadFullNameOf(S.threads && S.threads[x.id], x.messages[0]); });
	}
	return Object.keys(openNames).filter(function (k) { return k !== id; }).map(function (k) { return openNames[k]; });
}
// A thread's name: its title, else its first message's first line cut to a few words, unique among the open threads'
// (THREAD_NAME, as /katy's PR watches name it too).
function threadName(t) { return threadNameOf(S.threads && S.threads[t.id], t.messages[0], othersOf(t.id)); }
function foldedLine(t) {
	var first = t.messages[0];
	var lead = t.messages.filter(function (m) { return m.from === "pilot"; })[0] || first;
	var replies = t.messages.reduce(function (n, m) { return n + (m.replies || []).length; }, 0) + t.messages.length - 1;
	var line = el("button", "line");
	line.type = "button";
	line.setAttribute("data-testid", "thread-line");
	line.title = "Expand this thread";
	line.setAttribute("aria-expanded", "false");
	// The kind of katy's latest message that asks something of the pilot: Decide first, then Look. An answered Decide asks nothing.
	var kinds = [];
	function asks(x) { if (x.kind && !(x.kind === "decide" && x.answered)) kinds.push(x.kind); }
	t.messages.forEach(function (m) { asks(m); (m.replies || []).forEach(asks); });
	// Several open Decides in the thread: the chip says how many (brij#101).
	var openDecides = (S.decisions || []).filter(function (d) { return d.thread === t.id; }).length;
	var kind = kinds.indexOf("decide") >= 0 && openDecides ? "decide" : kinds.length ? kinds[kinds.length - 1] : null;
	if (kind) line.appendChild(kindChip(kind, kind === "decide" ? openDecides : 0));
	if (isParked(t)) line.appendChild(parkChip());
	if (isDraft(t)) line.appendChild(draftChip());

	// A thread katy started with a title (katy:say --title) reads as its title, not its first line.
	line.appendChild(gistLine(t, threadName(t)));
	if (lead.from === "pilot") line.appendChild(stateChip(lead));
	// katy's note with nothing after it says it's katy's, not "0 replies".
	if (first.from === "session" && !replies) line.appendChild(el("span", "n from", "from " + katyName()));
	else line.appendChild(el("span", "n", replies + (replies === 1 ? " reply" : " replies")));
	var lastAt = activeAt(t);
	var since = Fold.since(t.id);
	if (since && lastAt && lastAt > since) {
		var nw = el("span", "new", "new");
		nw.setAttribute("data-testid", "thread-new");
		nw.title = "A reply came in since you collapsed it";
		line.appendChild(nw);
	}
	if (S.closed[t.id]) line.appendChild(el("span", "n", "closing\u2026"));
	// A snoozed thread's row says till when (brij#91): Snooze collapses it, so this is where the Snoozed tab shows it.
	if (isSnoozed(t)) { var zw = el("span", "n", "snoozed until " + snoozeWhen(S.threads[t.id].snoozed)); zw.setAttribute("data-testid", "thread-snoozed"); line.appendChild(zw); }
	if (isNew(t)) line.insertBefore(askedBadge(), line.firstChild);
	var tm = el("time", "", clock(lastAt));
	line.appendChild(tm);
	line.onclick = function () { var f = document.activeElement === line; Fold.set(t.id, false); seen(t.id); holdOn(t.id); renderFeed(); refocus(t.id, f); showMatch(t.id); };
	return line;
}
// Under a search, a thread just opened scrolls its first marked match into view, so a long thread's match isn't left
// below the fold; with no mark in its cards (the match in its title or an option's hint), it stays where it opened.
function showMatch(id) {
	if (!searching()) return;
	var m = document.querySelector('[data-thread="' + id + '"] .msg .text mark');
	if (m && m.scrollIntoView) m.scrollIntoView({ block: "center" });
}
// A parked thread's mark, on its row and its head: shown with Include parked, in time order among the open threads, so
// which ones are parked is plain at a glance (the thread itself is muted too, .thread.parked).
function parkChip() {
	var c = el("span", "parkchip", "Parked");
	c.setAttribute("data-testid", "parked-chip");
	c.title = "Kept for later, out of the sweep's way; your next word here unparks it";
	return c;
}
// A thread an app stored for the pilot to send (katy-rpc 1.29.0): katy has not received it yet.
function isDraft(t) { return Boolean(S.threads && S.threads[t.id] && S.threads[t.id].draft); }
function draftChip() {
	var c = el("span", "draftchip", "Draft");
	c.setAttribute("data-testid", "draft-chip");
	c.title = "Stored for you to send; katy has not received it";
	return c;
}
function sendDraftButton(t) {
	var b = el("button", "", "Send to katy");
	b.setAttribute("data-testid", "send-draft");
	b.title = "Hand this thread's message to katy now";
	b.onclick = function (ev) {
		ev.stopPropagation();
		b.disabled = true;
		// Page-only, as Park is: katy clears the draft, and the next changed event agrees; cleared here at once meanwhile.
		api("/api/send-draft", { thread: t.id, key: APPROVER }).then(function (r) {
			if (r.ok) {
				if (S.threads[t.id]) delete S.threads[t.id].draft;
				renderFeed();
				toast("Sent to katy", "info");
				return;
			}
			b.disabled = false;
			if (r.body && r.body.reload) { notify("this page is older than brij: reloading", "info"); setTimeout(function () { location.reload(); }, 800); return; }
			notify((r.body && r.body.error) || "not sent");
		}).catch(function () { b.disabled = false; notify("brij isn't answering"); });
	};
	return b;
}
// Why Include parked is ticked, when a link ticked it: the one wording its tooltip, its aria-label and the touch line
// under the tabs all use, so they can't drift apart.
var PARKED_WHY = "Ticked when you opened a parked thread; untick it to hide them again";
// Include parked (N): the Open tab's checkbox, off by default (remembered in this browser). Off, parked threads leave
// the Open list; on, they show in time order among the open ones, each marked Parked. N counts the parked threads in
// this effort, whatever the search (the search count says how many of them match). Katy may still ask in a parked
// thread (its words leave it parked): the label says so, New and Decide, even while they're hidden.
function includeParkedBox(ts) {
	var n = ts.length;
	var ids = {};
	ts.forEach(function (t) { ids[t.id] = true; });
	var fresh = ts.filter(isNew).length;
	var decides = (S.decisions || []).filter(function (d) { return ids[d.thread]; }).length;
	var lb = el("label", "inclparked");
	lb.setAttribute("data-testid", "include-parked");
	// Ticked by a link (a parked thread opened from elsewhere), it says so, till the pilot unticks it: parked threads
	// showing never look like a setting they forgot.
	var byLink = Boolean(S.includeParked && S.parkedByLink);
	var why = byLink ? PARKED_WHY : "";
	lb.title = (why ? why + ". " : "") + (S.includeParked ? "Hide" : "Show") + " the parked threads, in time order among the open ones: ideas or specs kept for later, out of the sweep's way; a word from you in one unparks it";
	if (byLink) lb.setAttribute("data-by-link", "1");
	var cb = el("input");
	cb.type = "checkbox";
	cb.checked = Boolean(S.includeParked);
	cb.setAttribute("data-testid", "include-parked-box");
	cb.setAttribute("data-focus", "include-parked");
	cb.setAttribute("aria-label", "Include parked (" + n + ")" + (decides ? ", " + decides + (decides === 1 ? " decision" : " decisions") : "") + (fresh ? ", " + fresh + " new" : "") + (why ? ", " + why.toLowerCase() : ""));
	cb.onchange = function () { S.includeParked = cb.checked; S.parkedByLink = false; saveIncludeParked(); renderFeed(); };
	lb.appendChild(cb);
	lb.appendChild(el("span", "", "Include parked (" + n + (fresh ? ", " + fresh + " new" : "") + ")"));
	if (decides) { var dc = kindChip("decide", decides); dc.setAttribute("data-testid", "parked-decide"); lb.appendChild(dc); }
	return lb;
}
// Whether a thread shows in this tab: Include parked off, the Open tab leaves out the parked ones (Sweep still sends them);
// it always leaves out the snoozed ones, which the Snoozed tab lists (brij#91).
function inFeed(t, view) { return inView(t, view) && (view !== "open" || ((S.includeParked || !isParked(t)) && !isSnoozed(t))); }
// The open parked threads in this effort: of list (renderFeed's, already searched), or of every thread. The one
// filter the Include parked box, the hidden ones' notes and Park's toast all count by, so they can't drift apart; it
// applies the effort filter itself, so a caller's unfiltered list never counts another effort's parked threads.
function parkedInEffort(list) { return (list || threadList()).filter(function (t) { return inEffort(t) && inView(t, "open") && isParked(t); }); }
// An approval note's live line: what to do while it's pending, the outcome after.
function approvalStatus(ap) {
	var st = ap.state || "expired";
	var live = st === "pending" && S.approvals.some(function (a) { return a.id === ap.id; });
	var box = el("div", "apstat " + (st === "pending" && !live ? "expired" : st));
	if (st === "pending" && live) {
		var b = el("b", "", "Approve or Deny");
		box.appendChild(b);
		box.appendChild(el("span", "", " this in the card pinned at the top of the page, or in the terminal prompt that is already open; the card ends at " + clock(ap.expiresAt) + ", the terminal prompt stays open."));
		var go = el("button", "link", "Show the card");
		go.type = "button";
		go.onclick = function () { showCard(ap.id); };
		box.appendChild(go);
	} else if (st === "pending") {
		box.appendChild(el("span", "", "Waiting for its card (reconnecting); the terminal prompt is already open, and the card ends at " + clock(ap.expiresAt)));
	} else if (st === "approved") {
		box.appendChild(el("span", "", "Approved by you at " + clock(ap.decidedAt) + ": it was allowed to run. Nothing to do."));
	} else if (st === "denied") {
		box.appendChild(el("span", "", "Denied by you at " + clock(ap.decidedAt) + ": it didn't run. Nothing to do."));
	} else {
		box.appendChild(el("span", "", "No answer here" + (ap.decidedAt ? " by " + clock(ap.decidedAt) : "") + ": the card ended; the terminal prompt, open alongside it all along, is where to answer. Nothing to do here."));
	}
	return box;
}
function showCard(id) {
	var c = document.querySelector('[data-approval="' + id + '"]');
	if (!c) return;
	c.scrollIntoView({ block: "nearest", behavior: "smooth" });
	c.classList.remove("flash");
	void c.offsetWidth;
	c.classList.add("flash");
	var yes = c.querySelector("button.approve");
	if (yes) yes.focus({ preventScroll: true });
}
function isApproval(t) { return Boolean(t.messages[0] && t.messages[0].approval); }
function decisionThreads() { var o = {}; (S.decisions || []).forEach(function (d) { o[d.thread] = true; }); return o; }
function inView(t, view) {
	if (view === "approvals") return isApproval(t);
	if (view === "decisions") return Boolean(decisionThreads()[t.id]) && t.state !== "resolved";
	if (isApproval(t)) return false;
	if (view === "snoozed") return isSnoozed(t);
	// A thread the session just closed counts as open until its countdown ends (sessionClosed).
	if (S.closed[t.id]) return view === "open";
	return view === "resolved" ? t.state === "resolved" : t.state !== "resolved";
}
// Snoozed (brij#91): an open thread whose snooze (katy-rpc 1.18.0) ends in the future; when it ends, in ms, else 0. katy
// clears it when the snooze runs out, on any ask in the thread but a snooze, and on the pilot's next word there.
function snoozedUntil(t) { var s = t.state !== "resolved" && S.threads && S.threads[t.id] && S.threads[t.id].snoozed; var at = s ? Date.parse(s) : NaN; return at > Date.now() ? at : 0; }
function isSnoozed(t) { return Boolean(snoozedUntil(t)); }
// The Snoozed tab lists the soonest to wake first.
function bySnooze(a, b) { return snoozedUntil(a) - snoozedUntil(b); }
// The soonest snooze's end redraws the list, so its thread leaves Snoozed and rejoins Open on time, with no reload
// (katy's wake and recap follow it). One timer, set again on each draw of the tabs.
var snoozeTimer = null;
function armSnoozes() {
	clearTimeout(snoozeTimer);
	snoozeTimer = null;
	var next = threadList().reduce(function (n, t) { var u = snoozedUntil(t); return u && (!n || u < n) ? u : n; }, 0);
	if (next) snoozeTimer = setTimeout(function () { snoozeTimer = null; renderFeed(); }, Math.min(next - Date.now() + 100, 2147483647));
}
function renderViews(list) {
	var box = $("views");
	box.textContent = "";
	var open = list.filter(function (t) { return inFeed(t, "open"); }).length;
	var done = list.filter(function (t) { return inView(t, "resolved"); }).length;
	var aps = list.filter(isApproval).length;
	var fresh = list.filter(function (t) { return inFeed(t, "open") && isNew(t); }).length;
	// Each tab's fourth item is its short label, which a phone shows (CSS, data-short) in the one chip row; its full
	// label stays its text and its aria-label.
	var views = [["open", "Open (" + open + (fresh ? ", " + fresh + " new" : "") + ")", null, "Open " + open + (fresh ? " · " + fresh + " new" : "")], ["resolved", "Closed (" + done + ")", null, "Closed " + done]];
	// Snoozed (N), beside Open: the threads Open leaves out while they're snoozed; there while any is, or while it's on.
	var snz = list.filter(function (t) { return inView(t, "snoozed"); }).length;
	if (snz || S.view === "snoozed") views.splice(1, 0, ["snoozed", "Snoozed (" + snz + ")", null, "Snoozed " + snz]);
	var decs = list.filter(function (t) { return inView(t, "decisions"); }).length;
	// The Away banner counts every effort's Decides; this tab, the selected effort's: say both when they differ.
	var allDecs = threadList().filter(inSearch).filter(function (t) { return inView(t, "decisions"); }).length;
	// It stays while any effort has a Decide: with none here it says so, and opens on All.
	if (decs) views.push(["decisions", "Decide (" + decs + (allDecs > decs ? " of " + allDecs + " in all efforts" : "") + ")", null, "Decide " + decs + (allDecs > decs ? "/" + allDecs : "")]);
	else if (allDecs) views.push(["decisions", "Decide (0 here, " + allDecs + " in all)", "*", "Decide 0/" + allDecs]);
	// A search with no match here keeps the tab (at 0) rather than dropping the pilot on Open.
	else if (S.view === "decisions" && searching()) views.push(["decisions", "Decide (0)", null, "Decide 0"]);
	else if (S.view === "decisions") S.view = "open";
	if (aps) views.push(["approvals", "Approvals (" + aps + (S.approvals.length ? ", " + S.approvals.length + " waiting" : "") + ")", null, "Approvals " + aps + (S.approvals.length ? " · " + S.approvals.length + " waiting" : "")]);
	else if (S.view === "approvals" && searching()) views.push(["approvals", "Approvals (0)", null, "Approvals 0"]);
	else if (S.view === "approvals") S.view = "open";
	views.forEach(function (v) {
		var b = el("button", S.view === v[0] ? "on" : "", v[1]);
		if (v[3] && v[3] !== v[1]) { b.setAttribute("data-short", v[3]); b.setAttribute("aria-label", v[1]); }
		if (v[0] === "decisions") b.setAttribute("data-testid", "view-decisions");
		if (v[0] === "snoozed") { b.setAttribute("data-testid", "view-snoozed"); b.title = "The snoozed threads, the soonest to wake first: each rejoins Open when its snooze ends or you write in it"; }
		b.onclick = function () { S.view = v[0]; if (v[2]) S.effort = v[2]; toBottomNext = true; renderFeed(); };
		box.appendChild(b);
	});
	var byLink = false;
	if (S.view === "open") {
		var parked = parkedInEffort();
		if (parked.length) box.appendChild(includeParkedBox(parked));
		byLink = Boolean(parked.length && S.includeParked && S.parkedByLink);
	}
	if (S.view !== "approvals") {
		// Collapse all while any thread in this tab is expanded, Expand all only once every one is collapsed (one open
		// thread is enough to offer Collapse all). Redrawn on every expand, collapse,
		// redraw and tab switch, as each goes through renderFeed.
		var open = anyExpanded(list.filter(function (t) { return inFeed(t, S.view); }));
		var f = el("button", "fold", open ? "Collapse all" : "Expand all");
		f.type = "button";
		f.setAttribute("data-testid", "fold-all");
		f.title = open ? "Show each thread as one line: its gist, state, replies and time" : "Show every thread whole";
		f.onclick = function () { if (open) stowThread(null); Fold.setAll(open); renderFeed(); };
		box.appendChild(f);
	}
	var note = $("viewsnote");
	renderHidden(note);
	if (byLink) note.appendChild(parkedWhyLine());
	renderSweep();
	saveView();
	armSnoozes();
}
// Ticked by a link, the box's why is on its tooltip, which a touch screen never shows: there it's also a short muted
// line under the tabs (the row scrolls sideways on a phone), till the pilot ticks or unticks the box. With a mouse
// the tooltip says it, so the line stays hidden (CSS, by hover). Its words are PARKED_WHY, the tooltip's and the
// aria-label's, so the three can't drift apart.
function parkedWhyLine() {
	var line = el("div", "hidden-note parkedwhy", "Include parked: " + PARKED_WHY.toLowerCase() + ".");
	line.setAttribute("data-testid", "parked-why");
	return line;
}
// What the effort filter hides from this tab, said under the tabs with Show all (so filtered threads never look
// lost): its own line, out of the tab row, which scrolls sideways on a phone.
function hiddenCount(view) { return threadList().filter(function (t) { return inFeed(t, view) && !inEffort(t) && inSearch(t); }).length; }
function renderHidden(box) {
	box.textContent = "";
	if (S.view === "approvals") return;
	var n = hiddenCount(S.view);
	if (!n) return;
	var f = filterEffort();
	var line = el("div", "hidden-note");
	line.setAttribute("data-testid", "effort-hidden");
	var said = n + " more " + (searching() ? "matching " : "") + (S.view === "resolved" ? "closed " : S.view === "decisions" ? "Decide " : S.view === "snoozed" ? "snoozed " : "") + "thread" + (n === 1 ? " is" : "s are") + (f === "hero" ? " in efforts" : " in other efforts or none") + ", not shown under " + effortLabel(f) + ".";
	line.appendChild(el("span", "", said));
	var all = el("button", "linkish", "Show all");
	all.type = "button";
	all.setAttribute("data-testid", "show-all");
	// On a phone the note folds into the Threads row as a small "+N" chip: this button, its words in its tooltip and name.
	all.setAttribute("data-short", "+" + n);
	all.title = said + " Show all";
	all.setAttribute("aria-label", "Show all: " + said);
	all.onclick = function () { S.effort = "*"; renderFeed(); };
	line.appendChild(all);
	box.appendChild(line);
}
// Whether any of these threads is expanded (the fold-all toggle then reads Collapse all).
function anyExpanded(threads) { return threads.some(function (t) { return !Fold.folded(t.id); }); }
// Sweep (a broom button near the top asks Katy for their take on all open threads in view, in a new thread, with a
// chance for the pilot to push back before Katy cleans house): one request for the threads in view (this tab, under
// the Threads filter and any search); Katy answers in a new thread with keep or close for each and asks before closing anything.
// Page-only (the pilot's word).
var SWEEP_TIP = "Katy reviews the threads in view and proposes keep or close; you can push back before Katy cleans up";
// The threads a Sweep sends, in the feed's order (by activity), so its first SWEEP_MAX are the ones the pilot sees first;
// but the threads this browser swept in the last day go last, longest ago first, so running Sweep again reaches the rest.
var SWEPT_MS = 24 * 60 * 60 * 1000;
function sweptKey() { return "brij-swept-" + location.port; }
// Thread id -> when this browser last sent it in a Sweep (localStorage), past a day forgotten.
function sweptAt() {
	var m = {}, now = Date.now();
	try {
		var v = JSON.parse(localStorage.getItem(sweptKey()) || "{}");
		for (var k in v) if (Object.prototype.hasOwnProperty.call(v, k) && typeof v[k] === "number" && now - v[k] < SWEPT_MS) m[k] = v[k];
	} catch (e) {}
	return m;
}
function markSwept(ids) {
	var m = sweptAt(), now = Date.now();
	ids.forEach(function (id) { m[id] = now; });
	try { localStorage.setItem(sweptKey(), JSON.stringify(m)); } catch (e) {}
}
function sweepScope() {
	if (S.view === "approvals") return [];
	var at = sweptAt();
	var ts = threadList().filter(inEffort).filter(inSearch).filter(function (t) { return inView(t, S.view); }).sort(byActivity);
	var swept = ts.filter(function (t) { return at[t.id]; }).sort(function (a, b) { return at[a.id] - at[b.id]; });
	var order = ts.filter(function (t) { return !at[t.id]; }).concat(swept);
	// Parked threads go last (its instruction leaves them out of the rows, in one Parked line), so a full Sweep's rows are the
	// ones in play; it sends them whether Include parked shows them or not.
	return order.filter(function (t) { return !isParked(t); }).concat(order.filter(isParked));
}
// Parked (katy-rpc 1.26.68): an open thread kept for later, out of the sweep's way. An older katy sends no parked: none is.
function isParked(t) { return t.state !== "resolved" && Boolean(S.threads && S.threads[t.id] && S.threads[t.id].parked); }
// What the threads weigh toward Sweep's marks: 1 each, a parked one PARKED_SWEEP_WEIGHT (katy's weight).
function sweepWeight(ts) { return ts.reduce(function (w, t) { return w + (isParked(t) ? PARKED_SWEEP_WEIGHT : 1); }, 0); }
function sweepLabel() { return (searching() ? "matching " : "") + (S.view === "resolved" ? "closed" : S.view === "decisions" ? "Decide" : S.view === "snoozed" ? "snoozed" : "open") + " threads in " + effortLabel(filterEffort()); }
// How full a Sweep would be (it sends at most SWEEP_MAX): "" below 75% of the cap, "near" from there up to the cap, "over"
// past it. The button shows it in colour (amber, red), bold with a mark (a dot, "!"), and says it in its tooltip and label;
// it shows no count of its own.
function sweepLoad(n) { return n > SWEEP_MAX ? "over" : n >= Math.ceil(SWEEP_MAX * 0.75) ? "near" : ""; }
function renderSweep() {
	var b = $("sweep");
	if (!b) return;
	var scope = sweepScope();
	var n = scope.length;
	var why = !conversationReady() ? "Katy isn't serving the chat yet" : S.view === "approvals" ? "approvals aren't swept" : !n ? "no threads in view" : S.sweeping ? "asking Katy\u2026" : "";
	var off = Boolean(why) || stale();
	// A parked thread weighs little: the marks say when a Sweep has real work, not ideas kept for later.
	var load = off ? "" : sweepLoad(sweepWeight(scope));
	b.disabled = off;
	b.className = "sweep" + (load ? " " + load : "");
	b.setAttribute("data-load", load || "normal");
	// The cap is on the count, whatever the weight: past it, Sweep says it takes SWEEP_MAX at a time.
	var capped = !why && n > SWEEP_MAX;
	var over = capped ? ". Sweep takes " + SWEEP_MAX + " at a time; run it again for the rest" : "";
	b.title = why ? "Sweep: " + why : n + " " + sweepLabel() + over + ". " + SWEEP_TIP;
	b.setAttribute("aria-label", why ? "Sweep (" + why + ")" : "Sweep: ask Katy to review the " + n + " " + sweepLabel() + (capped ? ", past the cap of " + SWEEP_MAX + ": Sweep takes the first " + SWEEP_MAX + "; run it again for the rest" : load === "near" ? ", close to the cap of " + SWEEP_MAX : ""));
}
function sweep() {
	var ts = sweepScope();
	if (!ts.length || S.sweeping) return;
	S.sweeping = true;
	renderSweep();
	var idem = "sweep" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
	api("/api/sweep", { threads: ts.map(function (t) { return t.id; }), scope: sweepLabel(), effort: askEffort(), idem: idem, key: APPROVER }).then(function (r) {
		S.sweeping = false;
		if (!r.ok) { renderSweep(); notify((r.body && r.body.error) || "Katy didn't take the sweep"); return; }
		markSwept(ts.slice(0, r.body.threads || SWEEP_MAX).map(function (t) { return t.id; }));
		// The Sweep thread opens where the pilot is looking: the Open tab, scrolled to once the feed has it.
		var t = r.body.thread;
		S.view = "open";
		clearSearch();
		renderFeed();
		var tries = 0;
		var find = function () { var n = document.querySelector('[data-thread="' + t + '"]'); if (n) n.scrollIntoView({ block: "start", behavior: "smooth" }); else if (++tries < 25) setTimeout(find, 200); };
		if (typeof t === "string" && /^[A-Za-z0-9_.:-]{1,80}$/.test(t)) find();
		toast("Asked Katy to sweep " + (r.body.threads || ts.length) + " threads: the proposal comes in the new thread, and nothing closes until you agree", "info");
	}, function () { S.sweeping = false; renderSweep(); notify("brij isn't answering: the sweep wasn't sent"); });
}
$("sweep").onclick = sweep;
// The conversation is katy's, not brij's: brij shows it once katy:rpc serves it.
// Until then the feed says where it comes from and the composer waits, disabled.
function conversationReady() { return Boolean(S.brij && S.brij.conversation && S.brij.conversation.ready); }
function conversationWhy() { var w = (S.brij && S.brij.conversation && S.brij.conversation.why) || "the conversation comes from katy"; return w.charAt(0).toUpperCase() + w.slice(1); }
function syncComposer() {
	var ready = conversationReady();
	$("text").disabled = !ready;
	$("send").disabled = !ready;
	$("text").placeholder = !ready ? "The conversation comes from katy" : S.replyTo ? REPLY_HINT : COMPOSER_HINT;
}
// The feed's scroll (opening a new thread must not jump the feed to the bottom): a redraw keeps the view (the thread
// on top of it stays put; the one the pilot just opened or closed, with its top in view); only new words (a message,
// a reply, a queued send) move it, to the bottom, and only while the pilot follows it: at the bottom when they last
// scrolled, or at the start. Scrolling up stops following; back down follows again. A tab switch goes to the bottom.
// A long thread no longer jumps back up while the pilot scrolls down it (#68): brij never moves the view while the pilot
// scrolls or reads. The thread just opened keeps its top in view only until the pilot scrolls; a redraw keeps the card
// (a message or a reply) at the top of the view where it was, not just its thread, so a change above it inside a long
// thread moves nothing; following needs the pilot at the bottom now, not just when they last scrolled (an expand at
// the bottom still follows, while less than a view is below); and new words out of view show "New below" instead.
var follow = true;
var words = -1;
var toBottomNext = false;
var heldKey = "";
var heldAt = 0;
var ourTop = -1;
var scrolledAt = 0;
var atBottomLast = true;
var SCROLL_QUIET_MS = 1000;
// What the pilot just opened or closed (a thread) stays put, its top kept in view, until they scroll.
function holdOn(id) { holdAt('[data-thread="' + id + '"]'); }
function holdAt(key) { heldKey = key; heldAt = Date.now(); }
function heldAnchor(feed) {
	var mine = heldKey && Date.now() - heldAt < 3000 ? feed.querySelector(heldKey) : null;
	return mine ? { key: heldKey, off: Math.max(0, mine.getBoundingClientRect().top - feed.getBoundingClientRect().top) } : null;
}
// Under a search only the words in matching threads count: a new message in a thread out of view isn't growth to follow.
// katyOnly: only katy's (its messages and replies), what More below counts as new.
function wordCount(katyOnly) {
	var ok = null;
	if (searching()) { ok = {}; threadList().filter(shownInSearch).forEach(function (t) { ok[t.id] = true; }); }
	return S.messages.reduce(function (n, m) { return ok && !ok[threadOf(m)] ? n : n + (katyOnly && m.from === "pilot" ? 0 : 1) + (m.replies || []).length; }, 0) + (katyOnly ? 0 : S.outbox.length);
}
// What a redraw does with the scroll: "bottom" (a tab switch; new words while the pilot is at the bottom, or still
// following with less than a view below and not mid-scroll), else "keep". below: the px under the view before it.
function scrollPlan(grew, following, toBottom, below, view, scrolling) {
	if (toBottom) return "bottom";
	if (!grew) return "keep";
	if (below < 2) return "bottom";
	return following && !scrolling && below < view ? "bottom" : "keep";
}
function below(feed) { return Math.max(0, feed.scrollHeight - feed.scrollTop - feed.clientHeight); }
// On a phone (600 px or less) the Comms header (the top bar, Comms, Threads and the tabs) tucks away while the pilot
// scrolls down through the threads, so the words get the screen, and comes back on a scroll up of TUCK_UP_PX, at the top
// of the feed, or on / (search). Only the pilot's scrolls count: brij's own (opening a thread, New below) move nothing.
// For TUCK_SETTLE_MS after it tucks or untucks, the scroll the feed's new height makes isn't taken for the pilot's.
var TUCK_UP_PX = 32, TUCK_AFTER_PX = 48, TUCK_SETTLE_MS = 350;
var tuckLast = 0, tuckUp = 0, tuckAt = 0;
function phone() { return Boolean(typeof window !== "undefined" && window.matchMedia && window.matchMedia("(max-width:600px)").matches); }
function setTuck(on) { tuckAt = Date.now(); tuckUp = 0; document.body.classList.toggle("tucked", on); }
function tuckHead(feed, ours) {
	var top = feed.scrollTop, d = top - tuckLast;
	tuckLast = top;
	if (!document.body) return;
	var on = document.body.classList.contains("tucked");
	if (!phone()) { if (on) setTuck(false); return; }
	if (top < 8) { if (on) setTuck(false); return; }
	if (ours || Date.now() - tuckAt < TUCK_SETTLE_MS) return;
	if (d > 0) { tuckUp = 0; if (!on && top > TUCK_AFTER_PX) setTuck(true); }
	else if (d < 0 && on) { tuckUp -= d; if (tuckUp >= TUCK_UP_PX) setTuck(false); }
}
if (typeof document.addEventListener === "function") document.addEventListener("keydown", function (ev) { if (ev.key === "/" && document.body.classList.contains("tucked")) setTuck(false); }, true);
function feedScrolled() {
	var feed = $("feed");
	tuckHead(feed, Math.abs(feed.scrollTop - ourTop) < 1);
	if (Math.abs(feed.scrollTop - ourTop) < 1) return; // where brij put it: not the pilot's scroll
	scrolledAt = Date.now();
	heldKey = ""; // the pilot moved on from what they opened: it no longer pins the view
	follow = below(feed) < 80;
	syncBelow();
}
function setScroll(feed, top) { if (Math.abs(feed.scrollTop - top) >= 1) feed.scrollTop = top; ourTop = feed.scrollTop; }
// "More below" (brij#160; was "New below", only for new words): a floating button over the composer whenever more of the
// chat is below the view, MORE_PX or more (a long thread just opened, the pilot scrolled up), or any new words came under
// it. It counts the words that came since the pilot was last at the bottom ("3 new below"). A click goes to the end of
// the thread running off the view's bottom, its last message just above the composer as Reply leaves it; with new words,
// or no such thread, to the newest. At the bottom it hides.
var MORE_PX = 80;
var theirs = -1; // katy's words in view (wordCount(true)), as words counts everyone's
var seenTheirs = 0;
function newWords() { return theirs >= 0 ? Math.max(0, theirs - seenTheirs) : 0; }
// The expanded thread whose end is below the view, the one the view's bottom cuts through; else null.
function threadBelow(feed) {
	var fb = feed.getBoundingClientRect().bottom;
	var ts = feed.querySelectorAll(".thread[data-thread]:not(.folded)");
	for (var i = 0; i < ts.length; i++) {
		var r = ts[i].getBoundingClientRect();
		if (r.top < fb && r.bottom > fb + 2) return ts[i].getAttribute("data-thread");
	}
	return null;
}
function syncBelow() {
	var c = $("newbelow");
	if (!c) return;
	var feed = $("feed");
	var b = below(feed);
	if (b < 2) seenTheirs = theirs;
	var fresh = newWords();
	var on = b >= MORE_PX || (fresh > 0 && b >= 2);
	c.hidden = !on;
	if (!on) return;
	var end = fresh ? null : threadBelow(feed);
	var say = fresh ? fresh + " new " + (fresh === 1 ? "message" : "messages") + " below: go to the newest" : end ? "More below: go to the end of this thread" : "More below: go to the newest";
	if (c.getAttribute("aria-label") === say) return;
	c.setAttribute("aria-label", say);
	c.title = say;
	c.textContent = "";
	c.appendChild(document.createTextNode(fresh ? fresh + " new below " : "More below "));
	var ar = el("span", "", "\u2193");
	ar.setAttribute("aria-hidden", "true");
	c.appendChild(ar);
}
// The button keeps the keyboard focus while it stays; gone (at the bottom), the focus goes to the composer, not dropped
// to the page's body.
function toNewest() {
	var feed = $("feed");
	var chip = $("newbelow");
	var had = !!chip && document.activeElement === chip;
	var end = newWords() ? null : threadBelow(feed);
	if (!end || !toThreadEnd(end)) { setScroll(feed, feed.scrollHeight); follow = true; }
	syncBelow();
	if (had && chip.hidden) $("text").focus({ preventScroll: true });
}
// A thread's end (its last message, its bar under it) just above the composer: the feed scrolls so the thread's bottom
// meets the view's (12 px: the feed's padding), or as far as the feed goes. brij moved it: not the pilot's scroll.
function toThreadEnd(id) {
	var feed = $("feed");
	var n = feed.querySelector('[data-thread="' + id + '"]');
	if (!n) return false;
	setScroll(feed, feed.scrollTop + n.getBoundingClientRect().bottom - feed.getBoundingClientRect().bottom + 12);
	heldKey = "";
	follow = below(feed) < 80;
	atBottomLast = below(feed) < 2;
	syncBelow();
	return true;
}
// After a redraw, the focus goes back to the thread's toggle (Enter or Space on it), now its line or its head.
function refocus(id, was) {
	if (!was) return;
	var n = document.querySelector('[data-thread="' + id + '"] [data-testid="thread-head"], [data-thread="' + id + '"] [data-testid="thread-line"]');
	if (n) n.focus({ preventScroll: true });
}
// The innermost thread, message card or reply crossing the view's top, as a selector a redraw finds again, and its
// offset from that top: a long thread's top is far above the view, so its own card is the anchor, not the thread. Its
// thread rides along: a card folded away (Collapse all, a close countdown) falls back to its thread's line.
function anchorKey(n) {
	var t = n.getAttribute("data-thread");
	if (t) return '[data-thread="' + t + '"]';
	var w = n.getAttribute("data-word");
	return w ? '[data-word="' + w + '"]' : '[id="' + n.id + '"]';
}
function feedAnchor(feed) {
	var top = feed.getBoundingClientRect().top;
	var kids = feed.querySelectorAll("[data-thread], .msg[id], [data-word]");
	var best = null;
	var off = 0;
	var thread = null;
	for (var i = 0; i < kids.length; i++) {
		if (best && !best.contains(kids[i])) break;
		var r = kids[i].getBoundingClientRect();
		if (r.bottom > top) {
			best = kids[i];
			off = r.top - top;
			if (!thread && best.getAttribute("data-thread")) thread = { key: anchorKey(best), off: off };
		}
	}
	return best ? { key: anchorKey(best), off: off, thread: thread } : null;
}
// An open thread's gist heads it: a second click on it (or Enter, Space) collapses it again, as the collapsed
// view's gist expanded it.
function threadHead(t) {
	var h = el("button", "line head");
	h.type = "button";
	h.setAttribute("data-testid", "thread-head");
	h.setAttribute("aria-expanded", "true");
	h.title = "Collapse this thread";
	// Its name heads it, as its collapsed line reads (brij#157): its title, else its first line, so an untitled thread's
	// head is never blank.
	h.appendChild(el("span", "gist", threadName(t)));
	h.appendChild(el("span", "n", "\u25be"));
	h.onclick = function (ev) { ev.stopPropagation(); var f = document.activeElement === h; stowThread(t.id); Fold.set(t.id, true); seen(t.id); holdOn(t.id); renderFeed(); refocus(t.id, f); };
	return h;
}
function renderFeed() {
	if (selHold) selHold.pending = false;
	// katy's new words are said as they are drawn: never while a selection holds them off screen.
	if (heardWords) announceNew();
	var feed = $("feed");
	var n = wordCount();
	var grew = n > words;
	words = n;
	theirs = wordCount(true);
	if (seenTheirs > theirs) seenTheirs = theirs; // fewer words in view (a search): none of them new
	var toBottom = toBottomNext;
	var plan = scrollPlan(grew, follow, toBottom, below(feed), feed.clientHeight, Date.now() - scrolledAt < SCROLL_QUIET_MS);
	toBottomNext = false;
	var anchor = heldAnchor(feed) || feedAnchor(feed);
	// A thread's toggle (its line or head) with the keyboard focus keeps it through the redraw.
	var ae = document.activeElement;
	var focusT = ae && ae.matches && ae.matches('[data-testid="thread-line"], [data-testid="thread-head"]') && ae.closest("[data-thread]") ? ae.closest("[data-thread]").getAttribute("data-thread") : "";
	// A Help button, the Actions button or one of its items keeps the keyboard focus through the redraw too.
	var focusK = ae && ae.getAttribute ? ae.getAttribute("data-focus") : null;
	// A title being renamed keeps its caret too.
	var renCaret = focusK && focusK.indexOf("rename:") === 0 ? [ae.selectionStart, ae.selectionEnd] : null;
	sessionKept();
	followEffort();
	renderEfforts();
	openNames = null;
	var list = threadList().filter(inEffort).filter(shownInSearch);
	renderViews(list);
	feed.textContent = "";
	// Parked threads (katy-rpc 1.26.68) leave the Open list while Include parked is off; on, they keep their place by
	// activity among the open ones, each marked Parked (not a block of their own). Hidden, the ones that match a search
	// are counted on the search count.
	var shown = list.filter(function (t) { return inFeed(t, S.view); });
	var hiddenParked = S.view === "open" && !S.includeParked ? parkedInEffort(list) : [];
	if (S.view !== "approvals") shown.sort(byActivity);
	// New threads keep their place by activity (newest last, like the rest), marked New (new ones pinned at the top
	// were confusing; they go at the bottom, like the rest).
	if (S.view === "approvals") shown.reverse();
	if (S.view === "snoozed") shown.sort(bySnooze);
	renderSearchCount(shown.filter(inSearch).length, hiddenParked.filter(inSearch).length);
	if (!conversationReady()) {
		words = -1;
		var w = el("div", "mute", conversationWhy());
		w.id = "empty";
		w.setAttribute("data-testid", "conversation-katy");
		feed.appendChild(w);
		syncComposer();
		return;
	}
	syncComposer();
	// Include parked off and only parked threads here: the empty line says they are there, hidden.
	var hp = searching() ? hiddenParked.filter(inSearch).length : hiddenParked.length;
	var hpNote = hp ? " " + hp + " parked " + (hp === 1 ? "thread" : "threads") + (searching() ? (hp === 1 ? " matches but" : " match but") : "") + (hp === 1 ? " is" : " are") + " hidden: tick Include parked to see " + (hp === 1 ? "it" : "them") + "." : "";
	if (!shown.length && searching()) {
		var sv = S.view === "resolved" ? "closed" : S.view === "decisions" ? "Decide" : S.view === "approvals" ? "approval" : S.view === "snoozed" ? "snoozed" : "open";
		var se = el("div", "mute", "No " + sv + " threads match \u201c" + S.search.trim() + "\u201d" + (filtering() && filterEffort() !== "*" ? " under " + effortLabel(filterEffort()) : "") + "." + hpNote + " Esc clears the search.");
		se.id = "empty";
		se.setAttribute("data-testid", "search-empty");
		feed.appendChild(se);
	} else if (!shown.length && !(S.view === "open" && S.outbox.length)) {
		var e = el("div", "mute", S.view === "resolved" ? "No closed threads." : S.view === "approvals" ? "No approvals." : S.view === "snoozed" ? "No snoozed threads: each is back in Open." : "No open threads." + hpNote + " Say something to " + katyName() + ".");
		e.id = "empty";
		feed.appendChild(e);
	}
	shown.forEach(drawThread);
	function drawThread(t) {
		var pkc = isParked(t) ? " parked" : "";
		if (S.view !== "approvals" && Fold.folded(t.id)) {
			var fb = el("div", "thread folded " + t.state + pkc);
			fb.setAttribute("data-thread", t.id);
			fb.appendChild(foldedLine(t));
			if (isDraft(t)) fb.appendChild(sendDraftButton(t));
			feed.appendChild(fb);
			return;
		}
		var box = el("div", "thread " + t.state + pkc + (isNew(t) ? " asknew" : ""));
		box.setAttribute("data-thread", t.id);
		if (S.view !== "approvals") {
			var hr = el("div", "headrow");
			hr.appendChild(S.editTitle === t.id ? renameForm(t) : threadHead(t));
			if (pkc) hr.appendChild(parkChip());
			if (isDraft(t)) { hr.appendChild(draftChip()); hr.appendChild(sendDraftButton(t)); }
			if (!isApproval(t)) {
				if (t.state === "open") hr.appendChild(threadMountActions(t));
				hr.appendChild(helpButton(t.id, null, "thread"));
			}
			box.appendChild(hr);
			// Its feat, under the title: a click opens the doc in the reader.
			var fl = featLine(S.threads[t.id]);
			if (fl) box.appendChild(fl);
		}
		if (isNew(t)) {
			// Opened: any click in it marks it seen.
			box.appendChild(askedBadge());
			box.addEventListener("click", function () { seen(t.id); });
		}
		t.messages.forEach(function (m) { box.appendChild(messageCard(m)); });
		var queued = S.outbox.filter(function (q) { return q.thread === t.id; });
		queued.forEach(function (q) { box.appendChild(queuedCard(q)); });
		var bar = el("div", "threadbar");
		if (isApproval(t)) {
			// An approval's record: nothing to answer. Settled ones can be deleted.
			if (t.state === "resolved") {
				var dl = el("button", "danger", "Delete");
				dl.onclick = function () { askPilot({ title: "Delete this approval record?", text: "It goes from the chat and the saved state for good.", yes: "Delete", danger: true }).then(function (yes) { if (yes) act("/api/delete", { thread: t.id }); }); };
				bar.appendChild(dl);
			}
		} else if (t.state === "resolved" && S.closed[t.id]) {
			// The session just closed it: open until the countdown ends, so its closing reply can be read.
			var cw = S.closed[t.id];
			var cn = el("span", "state resolved", katyName() + (!cw.endsAt ? " closed it: waiting for its finding" : cw.none ? " closed it, with no finding: it collapses when this reaches 0" : " closed it: its finding is above; it collapses when this reaches 0"));
			cn.setAttribute("data-testid", "closed-countdown");
			bar.appendChild(cn);
			var kp = el("button", "", "Keep");
			closeButton(kp, t.id);
			kp.onclick = function () { keepThread(t.id); };
			bar.appendChild(kp);
			box.className += " closing";
		} else if (t.state === "resolved") {
			bar.appendChild(el("span", "state resolved", "closed " + clock(S.threads[t.id] && S.threads[t.id].resolvedAt)));
			// Help on a closed thread is answered in it, and it stays closed (katy-rpc 1.18.1).
			askedNote(bar, t.id);
			var ro = el("button", "", "Reopen");
			ro.onclick = function () { act("/api/reopen", { thread: t.id }); };
			bar.appendChild(ro);
			bar.appendChild(threadMenu(t.id, true));
		} else {
			if (keptShown(t.id)) {
				var kn = el("span", "state kept", katyName() + " kept it open: why is above");
				kn.setAttribute("data-testid", "close-kept");
				kn.title = "You asked to close it; " + katyName() + " found it isn't done";
				bar.appendChild(kn);
			}
			// Reply opens the thread's tab in the composer (brij#160), its end brought just above it.
			var rp = el("button", "", "Reply");
			rp.setAttribute("data-testid", "reply");
			rp.title = "Reply in the composer: a tab for this thread";
			rp.onclick = function () {
				delete kept[t.id];
				openTab(t.id);
			};
			bar.appendChild(rp);
			var checking = Boolean(S.threads[t.id] && S.threads[t.id].checking) || Boolean(S.requesting[t.id]);
			if (checking) {
				var ck = el("span", "checking", katyName() + " is checking\u2026");
				ck.setAttribute("data-testid", "checking");
				ck.title = "You asked to wrap it up: its finding comes in this thread, then it closes if it's done";
				bar.appendChild(ck);
			}
			askedNote(bar, t.id);
			var snoozed = S.threads[t.id] && S.threads[t.id].snoozed;
			if (snoozed && Date.parse(snoozed) > Date.now()) {
				var zz = el("span", "state", "snoozed until " + snoozeWhen(snoozed));
				zz.setAttribute("data-testid", "snoozed");
				bar.appendChild(zz);
			}
			if (isParked(t)) {
				var pk = S.threads[t.id].parked;
				var pw = pk.at ? parkedWhen(pk.at) : "";
				var pz = el("span", "state", "parked" + (pk.by === "katy" ? " by " + katyName() : "") + (pw ? " " + pw : ""));
				pz.setAttribute("data-testid", "parked");
				pz.title = "Kept for later, out of the sweep's way; your next word here unparks it";
				bar.appendChild(pz);
			}
			bar.appendChild(actionsMenu(t, checking));
		}
		if (S.view !== "approvals") {
			var fo = el("button", "small", "Collapse");
			fo.type = "button";
			fo.title = "Show it as one line";
			fo.onclick = function () { stowThread(t.id); Fold.set(t.id, true); seen(t.id); holdOn(t.id); renderFeed(); };
			bar.insertBefore(fo, bar.firstChild);
		}
		box.appendChild(bar);
		// The thread the composer's tab on show replies to is marked.
		if (S.replyTo === t.id) box.className += " replying";
		feed.appendChild(box);
	}
	if (S.view === "open") {
		S.outbox.filter(function (q) { return !q.thread; }).forEach(function (q) {
			var box = el("div", "thread open");
			box.appendChild(queuedCard(q));
			feed.appendChild(box);
		});
	}
	// An expanded thread's cards mark the match in their text too.
	if (searching()) Array.prototype.forEach.call(feed.querySelectorAll(".msg .text"), function (n) { markIn(n, S.search); });
	syncLocks();
	// A reply tab's name follows its thread's (a rename, its first message arriving).
	renderTabNames();
	if (focusT) refocus(focusT, true);
	if (focusK) { var fk = document.querySelector('[data-focus="' + focusK + '"]'); if (fk) fk.focus({ preventScroll: true }); if (fk && renCaret) { try { fk.setSelectionRange(renCaret[0], renCaret[1]); } catch (err) {} } }
	placeFeed(feed, plan, anchor, grew);
	armClosed();
}
// After a redraw: to the bottom, or the anchor back where it was on screen; More below says what is under the view.
function placeFeed(feed, plan, anchor, grew) {
	if (plan === "bottom") { setScroll(feed, feed.scrollHeight); follow = true; }
	else {
		if (anchor) {
			var back = feed.querySelector(anchor.key);
			var off = anchor.off;
			// The card is gone (its thread folded): its thread's line goes where the thread's top was, or at the view's top.
			if (!back && anchor.thread) { back = feed.querySelector(anchor.thread.key); off = Math.max(0, anchor.thread.off); }
			if (back) setScroll(feed, feed.scrollTop + back.getBoundingClientRect().top - feed.getBoundingClientRect().top - off);
		}
	}
	atBottomLast = below(feed) < 2;
	syncBelow();
}
function queuedCard(q) {
	var card = el("div", "msg pilot queued");
	if (q.text) card.appendChild(rich(q.text));
	if (q.images && q.images.length) card.appendChild(imageStrip(q.images));
	var meta = el("div", "meta");
	meta.appendChild(el("span", "state queued", "queued: sends when brij is back"));
	var x = el("button", "", "Undo");
	x.title = "Take it back to edit";
	x.onclick = function () { unqueueInto(q); };
	meta.appendChild(x);
	meta.appendChild(when(q.at));
	card.appendChild(meta);
	return card;
}
// Approvals: each gated command the approve hook holds, pinned above the threads until decided.
function decide(a, decision, buttons) {
	if (S.deciding[a.id]) return;
	S.deciding[a.id] = true;
	buttons.forEach(function (b) { b.disabled = true; });
	api("/api/decide", { id: a.id, decision: decision, key: APPROVER }).then(function (r) {
		// Kept while the decided card's removal renders, so it never reads as an expiry (renderApprovals).
		if (r.ok) { S.approvals = S.approvals.filter(function (x) { return x.id !== a.id; }); renderApprovals(); delete S.deciding[a.id]; renderFeed(); notify((decision === "approve" ? "Approved: " : "Denied: ") + (a.summary || a.label || "the command"), "info"); return; }
		delete S.deciding[a.id];
		if (r.body && r.body.reload) { notify("this page is older than brij: reloading to decide", "info"); setTimeout(function () { location.reload(); }, 800); return; }
		notify((r.body && r.body.error) || "not decided");
		buttons.forEach(function (b) { b.disabled = false; });
	}).catch(function () { delete S.deciding[a.id]; buttons.forEach(function (b) { b.disabled = false; }); notify("brij isn't answering"); });
}
// Cards are built once per approval and kept, so the 1 s tick only updates the time left (a click never lands on a
// rebuilt button), and "show command" stays open.
var cards = {};
function leftText(a) {
	var left = Math.max(0, Math.ceil((Date.parse(a.expiresAt) - Date.now()) / 1000));
	return left > 90 ? Math.ceil(left / 60) + " min left" : left + " s left";
}
// The card's one line, its dive (a land's or bail's) as a link to its doc showing its name (a bare dive id says
// nothing); unresolved, its short
// id with the full one on hover.
function diveEl(d) {
	if (d.url && d.name) {
		var l = el("a", "", d.name);
		l.href = d.url;
		l.target = "_blank";
		l.rel = "noopener noreferrer";
		l.title = "Open the dive's doc (" + (d.id || d.ref) + ")";
		l.setAttribute("data-testid", "approval-dive");
		return l;
	}
	var sp = el("span", "", d.short || d.ref);
	sp.title = d.id || d.ref;
	sp.setAttribute("data-testid", "approval-dive");
	return sp;
}
function whatLine(a) {
	var what = el("span", "what");
	var text = wantsText(a);
	var d = a.dive;
	var shown = d ? (d.url && d.name ? d.name : d.name || d.short) : null;
	var at = shown ? text.lastIndexOf(shown) : -1;
	if (!d) { what.textContent = text; return what; }
	if (at >= 0) {
		what.appendChild(document.createTextNode(text.slice(0, at)));
		what.appendChild(diveEl(d));
		what.appendChild(document.createTextNode(text.slice(at + shown.length)));
	} else {
		what.appendChild(document.createTextNode(text + " (dive "));
		what.appendChild(diveEl(d));
		what.appendChild(document.createTextNode(")"));
	}
	return what;
}
// What happens when a card ends unanswered: from a katy that keeps the ask (katy-rpc 1.28.19), a hook's card stops its
// agent and becomes a Decide; else the terminal prompt open alongside it is still there.
function cardEndText(a) {
	if (S.brij && S.brij.keepsExpired && a.via === "hook") return "Unanswered by " + clock(a.expiresAt) + ", its agent is told to stop and report, and Katy keeps the ask as an Allow or Deny for you";
	return "The terminal prompt is open alongside this card; the card ends at " + clock(a.expiresAt);
}
function approvalCard(a) {
	var card = el("div", "approval");
	card.setAttribute("role", "alertdialog");
	card.setAttribute("data-approval", a.id);
	var row = el("div", "row");
	var what = whatLine(a);
	what.title = a.command;
	row.appendChild(what);
	// katy-rpc 1.26.34: the call's risk grade, when the pilot grades (advisory only).
	if (a.grade === "low" || a.grade === "mid" || a.grade === "high") {
		var risk = el("span", "risk " + a.grade, a.grade + " risk");
		risk.title = "katy grades this call " + a.grade + " risk (advisory)";
		risk.setAttribute("data-testid", "approval-risk");
		row.appendChild(risk);
	}
	var acts = el("span", "acts");
	var left = el("span", "left", leftText(a));
	left.title = cardEndText(a);
	acts.appendChild(left);
	// katy-rpc 1.26.48: katy's recommendation, under the call; filled in place when it lands (renderApprovals).
	var rec = el("div", "rec");
	rec.setAttribute("data-testid", "approval-rec");
	fillRec(rec, a);
	if (stale()) {
		// An old approver key can't decide: say so on the card itself, never a card without buttons.
		var rl = el("button", "primary", "Reload to decide");
		rl.type = "button";
		rl.title = "This page is from before brij restarted: reload it to approve or deny";
		rl.onclick = function () { location.reload(); };
		acts.appendChild(rl);
		row.appendChild(acts);
		card.appendChild(row);
		card.appendChild(rec);
		return { card: card, left: left, rec: rec, a: a, stale: true };
	}
	var no = el("button", "deny", "Deny");
	var yes = el("button", "approve", "Approve");
	no.type = yes.type = "button";
	no.title = "Refuse it: the command doesn't run";
	yes.title = "Run exactly this command, once";
	no.onclick = function () { decide(a, "deny", [no, yes]); };
	yes.onclick = function () { decide(a, "approve", [no, yes]); };
	acts.appendChild(no);
	acts.appendChild(yes);
	row.appendChild(acts);
	card.appendChild(row);
	card.appendChild(rec);
	if (a.hint) {
		var hint = el("div", "hint", a.hint);
		hint.setAttribute("data-testid", "approval-hint");
		card.appendChild(hint);
	}
	var sub = el("div", "sub");
	var who = el("span", "", "asked " + clock(a.at));
	who.title = "asked by " + a.asker;
	sub.appendChild(who);
	var cwd = String(a.cwd || "");
	var where = el("span", "", "in " + (cwd.split(/[\\/]/).filter(Boolean).pop() || cwd));
	where.title = cwd;
	sub.appendChild(where);
	if (a.feat && a.feat.url) {
		// The feat in question, if there is one: the dive's, else the asker's worktree's.
		var feat = el("a", "", "feat " + (a.feat.name || a.feat.id));
		feat.href = a.feat.url;
		feat.target = "_blank";
		feat.rel = "noopener noreferrer";
		feat.title = "Open the feat's doc";
		feat.setAttribute("data-testid", "approval-feat");
		sub.appendChild(feat);
	}
	var pre = el("pre", "", a.command);
	pre.hidden = true;
	var tog = el("button", "link", "show command");
	tog.type = "button";
	tog.onclick = function () { pre.hidden = !pre.hidden; tog.textContent = pre.hidden ? "show command" : "hide command"; };
	sub.appendChild(tog);
	card.appendChild(sub);
	card.appendChild(pre);
	return { card: card, left: left, rec: rec, a: a };
}
// katy's recommendation on a card (katy-rpc 1.26.48): a chip that says it is Katy's ("Katy: ✓ approve"), its glyph and
// word as well as its colour, outlined and dashed so it never reads as the Approve or Deny button, then katy's one-line
// reason and the ask rule that really applies, if katy named one. Advice only: the pilot's Approve or Deny decides.
// None, an older katy's card or a value off the contract: hidden, so the card looks as before. A card whose
// recommendedBy isn't "katy" carries a recommendation katy can't vouch for (a subagent's, a script's, or one with no
// recommendedBy at all): "Unverified: ✓ approve", in a neutral grey, never Katy's colours.
var RECS = { approve: ["✓", "approve", "Approve"], deny: ["✕", "deny", "Deny"], ask: ["?", "ask", "Ask"] };
// Own keys only: "toString" or "__proto__" from the wire is no recommendation.
function recOf(a) { return typeof a.recommendation === "string" && Object.prototype.hasOwnProperty.call(RECS, a.recommendation) ? RECS[a.recommendation] : null; }
function recUnverified(a) { return a.recommendedBy !== "katy"; }
// Approval review on (katy-rpc 1.28.12) and no recommendation yet: "Katy reviewing…", so the pilot knows advice is on
// its way. Off, or an older katy (no approvalReview): nothing, as before.
// Reviewed: katy says so on the card (reviewed, katy-rpc 1.28.12), else, from an older katy, it carries a recommendation.
function reviewedOf(a) { return a.reviewed === true || Boolean(recOf(a)); }
function reviewing(a) { return S.approvalReview === true && !reviewedOf(a); }
function recKey(a) { return recOf(a) ? [a.recommendation, a.reason || "", a.rule || "", recUnverified(a) ? "unverified" : "katy"].join("\n") : reviewing(a) ? "reviewing" : ""; }
function fillRec(rec, a) {
	var key = recKey(a);
	if (rec.getAttribute("data-key") === key) return;
	rec.setAttribute("data-key", key);
	rec.textContent = "";
	rec.hidden = !key;
	if (!key) return;
	if (key === "reviewing") {
		var wait = el("span", "recchip reviewing", "Katy reviewing…");
		wait.title = "Katy is reviewing this card and will recommend approve, deny or ask (advice only: your Approve or Deny decides)";
		wait.setAttribute("data-testid", "approval-rec-reviewing");
		rec.appendChild(wait);
		return;
	}
	var r = recOf(a);
	var unverified = recUnverified(a);
	var chip = el("span", "recchip " + a.recommendation + (unverified ? " unverified" : ""), (unverified ? "Unverified: " : "Katy: ") + r[0] + " " + r[1]);
	chip.title = unverified
		? "A recommendation Katy can't vouch for: not made by Katy's own session as far as Katy can tell (" + r[2] + "; advice only: your Approve or Deny decides)"
		: "Katy recommends: " + r[2] + " (advice only: your Approve or Deny decides)";
	chip.setAttribute("data-testid", "approval-rec-chip");
	rec.appendChild(chip);
	if (a.reason) {
		var why = el("span", "recwhy", a.reason);
		why.setAttribute("data-testid", "approval-rec-reason");
		rec.appendChild(why);
	}
	if (a.rule) {
		var rule = el("span", "recrule", "rule: " + a.rule);
		rule.title = "The ask rule that really applies, as Katy reads it";
		rule.setAttribute("data-testid", "approval-rec-rule");
		rec.appendChild(rule);
	}
}
function renderApprovals() {
	var box = $("approvals");
	var ids = {};
	S.approvals.forEach(function (a) {
		ids[a.id] = true;
		if (cards[a.id] && Boolean(cards[a.id].stale) !== stale()) { cards[a.id].card.remove(); delete cards[a.id]; }
		if (!cards[a.id]) { cards[a.id] = approvalCard(a); sheet(false); }
		var c = cards[a.id];
		// katy's recommendation may land after the card: shown in place, the card not rebuilt.
		c.a = a;
		fillRec(c.rec, a);
		c.left.textContent = leftText(a);
		box.appendChild(c.card);
	});
	Object.keys(cards).forEach(function (id) {
		if (ids[id]) return;
		// A card gone at its expiry that Katy never reviewed, with approval review on: say so, so a card that went
		// without Katy's advice doesn't pass unnoticed (one the pilot decided here, or ended early, says nothing).
		var gone = cards[id].a;
		if (S.approvalReview === true && !reviewedOf(gone) && !S.deciding[id] && Date.parse(gone.expiresAt) <= Date.now()) notify("Expired before Katy reviewed it: " + (gone.summary || gone.label || "an approval card"), "info");
		cards[id].card.remove();
		delete cards[id];
	});
	document.title = S.approvals.length ? "(" + S.approvals.length + ") approve? - Brij" : "Brij";
	// The icon's count, like the notification, only once the pilot allowed brij's notifications (the title's count stays).
	cardBadge(notifyState() === "granted" ? S.approvals.length : 0);
}
// The close countdown (each close counts down from 10, its button turned to Keep, which or Esc cancels it): like the
// send cooldown, nothing is sent until it ends. Close turns the button into "Keep (n)"; clicking it, or Esc (the most
// recent pending close), keeps the thread open. Several can run at once. Approval records close by themselves, with
// no countdown.
var CLOSE_MS = 10000;
var closeOrder = [];
function closeButton(b, id) {
	var c = S.closed[id];
	if (c) {
		b.textContent = c.endsAt ? "Keep (" + Math.max(1, Math.ceil((c.endsAt - Date.now()) / 1000)) + ")" : "Keep";
		b.className = "keep";
		b.title = "Keep it open (Esc does the same): it closes when this reaches 0";
	} else {
		b.textContent = "Wrap up";
		b.className = "";
		b.title = katyName() + " gives its finding, then closes the thread; work it started carries on";
	}
	b.setAttribute("data-close", id);
}
// Close (a request to the session to close the thread if it's done, not a close outright): a page-only request; the
// session answers in the thread and closes it only if it's done.
function requestClose(id) {
	if (S.requesting[id]) return;
	delete kept[id];
	S.requesting[id] = true;
	renderFeed();
	api("/api/close-request", { thread: id, key: APPROVER }).then(function (r) {
		delete S.requesting[id];
		if (r.ok) { if (S.threads[id]) S.threads[id].checking = r.body.checking; else S.threads[id] = { state: "open", checking: r.body.checking }; renderFeed(); return; }
		renderFeed();
		if (r.body && r.body.reload) { notify("this page is older than brij: reloading", "info"); setTimeout(function () { location.reload(); }, 800); return; }
		notify((r.body && r.body.error) || "not asked");
	}).catch(function () { delete S.requesting[id]; renderFeed(); notify("brij isn't answering"); });
}
// A closed thread's "\u22ef" menu: Delete, after a confirm (no longer a button beside Reopen). Close
// anyway is gone (unused).
function threadMenu(id) {
	var wrap = el("span", "tmenuwrap");
	var b = el("button", "small", "\u22ef");
	b.type = "button";
	b.title = "More";
	b.setAttribute("aria-label", "More for this thread");
	b.setAttribute("aria-haspopup", "menu");
	b.setAttribute("aria-expanded", S.threadMenu === id ? "true" : "false");
	b.setAttribute("data-testid", "thread-more");
	b.onclick = function (ev) { ev.stopPropagation(); S.threadMenu = S.threadMenu === id ? null : id; menuShown = null; renderFeed(); };
	wrap.appendChild(b);
	if (S.threadMenu === id) {
		var m = el("div", "menu");
		m.setAttribute("role", "menu");
		var dl = el("button", "danger", "Delete");
		dl.type = "button";
		dl.setAttribute("role", "menuitem");
		dl.setAttribute("data-testid", "thread-delete");
		dl.appendChild(el("span", "hint", "Remove it and its images for good (asks first)"));
		dl.onclick = function (ev) {
			ev.stopPropagation();
			S.threadMenu = null;
			renderFeed();
			askPilot({ title: "Delete this closed thread?", text: "It goes from the chat and the saved state for good.", yes: "Delete", danger: true }).then(function (yes) { if (yes) act("/api/delete", { thread: id }); });
		};
		m.appendChild(dl);
		wrap.appendChild(m);
		var first = menuShown !== id;
		menuShown = id;
		requestAnimationFrame(function () { placeMenu(m, first); });
	}
	return wrap;
}
// The menu opens below its button, or above it when it doesn't fit below (the last thread's menu fell behind the
// composer) but does above; when it opens, the feed scrolls just enough to show all of it, and not on each redraw
// after, so the pilot can scroll away. Runs before the menu is painted. Its button, if partly out of view, comes
// into view first. The menu is no taller than the feed less its button, its 4 px gap and 4 px to spare, scrolling
// inside itself past that (a short window's feed is shorter than the whole menu), so button and menu both fit in view
// once placed. A redraw makes a new menu: it keeps where the pilot scrolled it, by wheel or by arrow keys (menuTop).
var menuShown = null;
var menuTop = 0;
function placeMenu(m, scroll) {
	if (!m.isConnected) return;
	var f = $("feed");
	if (scroll && m.parentNode.scrollIntoView) m.parentNode.scrollIntoView({ block: "nearest" });
	var feed = f.getBoundingClientRect();
	var at = m.parentNode.getBoundingClientRect();
	m.style.maxHeight = feed.bottom - feed.top - (at.bottom - at.top) - 8 + "px";
	var box = m.getBoundingClientRect();
	if (menuUp(feed, at, box.bottom - box.top, f.scrollTop || 0)) m.className += " up";
	if (scroll && m.scrollIntoView) m.scrollIntoView({ block: "nearest" });
	if (scroll) menuTop = 0;
	m.scrollTop = menuTop;
	m.onscroll = function () { menuTop = m.scrollTop; };
}
// Upward only where all of it can be seen: the feed scrolls to show what hangs below its content, never what is cut
// off above its top, so a menu taller than the room above the top thread's button was clipped by the feed. Down when
// it fits below; up when it fits above, in view or by scrolling the feed up, with more room there; else down.
function menuUp(feed, at, height, scrollTop) {
	var need = height + 4;
	var below = feed.bottom - at.bottom;
	var above = at.top - feed.top;
	if (need <= below) return false;
	if (need <= above) return true;
	return need <= above + scrollTop && above > below;
}
document.addEventListener("click", function (ev) {
	if (S.threadMenu === null || (ev.target.closest && ev.target.closest(".tmenuwrap"))) return;
	S.threadMenu = null;
	renderFeed();
});
document.addEventListener("keydown", function (ev) {
	if (ev.key !== "Escape" || ev.defaultPrevented || S.threadMenu === null) return;
	ev.preventDefault();
	S.threadMenu = null;
	renderFeed();
});
// The thread's quick actions, where Close was (Close got clicked just to ask where a thread stood; a picker offers, in
// two clicks, how katy should engage with the thread). Close anyway and its countdown are gone (unused); Close is Wrap
// up. Each item says what it does in its tooltip and, from a hidden span, as its accessible description (no longer on a
// line of its own under the label: that made the menu too tall).
// What the pilot asked katy in a thread that katy hasn't answered yet, said on its bar ("katy is explaining…").
function askedNote(bar, id) {
	var asked = (S.threads[id] && S.threads[id].asked) || S.asking[id] || (Object.keys(S.helping).some(function (k) { return k.indexOf(id + ":") === 0; }) ? "help" : null);
	if (!asked || !ASKED[asked]) return;
	var ex = el("span", "checking", katyName() + ASKED[asked]);
	ex.setAttribute("data-testid", "asked");
	ex.setAttribute("data-asked", asked);
	ex.setAttribute("role", "status");
	ex.title = "You asked " + katyName() + ": the answer comes in this thread";
	bar.appendChild(ex);
}
var ASKED = { help: " is explaining\u2026", status: " is checking where it's at\u2026", proceed: " is going ahead\u2026", drop: " is dropping it\u2026" };
// A snooze's end: its time today, else its day and time, as clock says it (which already names another day's weekday,
// so it isn't said twice: "Sat, Dec 19 1:04 PM", not "Sat Sat, Dec 19 …").
function snoozeWhen(iso) { return clock(iso); }
// When a thread was parked: as a snooze's time within the week, a full date past it; "" for a time that won't parse.
function parkedWhen(iso, now) {
	var d = new Date(iso);
	if (isNaN(d.getTime())) return "";
	if ((now || Date.now()) - d.getTime() > 7 * 24 * 3600000) return d.toLocaleDateString([], { year: "numeric", month: "short", day: "numeric" });
	return snoozeWhen(iso);
}
function tomorrowAt9() { var d = new Date(); d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); return d; }
/** The recommended option of the thread's open question, if katy has one: what "Go with your recommendation" picks. */
function openRecommendation(t) {
	var found = null;
	t.messages.forEach(function (m) {
		[m.options].concat((m.replies || []).map(function (r) { return r.options; })).forEach(function (o) {
			if (o && o.state === "pending" && o.recommended) found = o;
		});
	});
	if (!found) return null;
	var it = found.items.filter(function (x) { return x.key === found.recommended; })[0];
	return it ? { id: found.id, label: it.label } : null;
}
function actionsMenu(t, checking) {
	var id = t.id;
	var wrap = el("span", "tmenuwrap");
	var b = el("button", "", "Actions \u25be");
	b.type = "button";
	b.title = "Ask " + katyName() + " about this thread: where it's at, explain, go ahead, snooze, wrap up or drop it";
	b.setAttribute("aria-label", "Actions for this thread");
	b.setAttribute("aria-haspopup", "menu");
	b.setAttribute("aria-expanded", S.actions === id ? "true" : "false");
	b.setAttribute("data-testid", "thread-actions");
	b.setAttribute("data-actions", id);
	b.setAttribute("data-focus", "actions:" + id);
	b.onclick = function (ev) { ev.stopPropagation(); S.actions = S.actions === id ? null : id; actionsShown = null; actionsFocus = S.actions ? 0 : -1; renderFeed(); if (!S.actions) refocusActions(id); };
	b.onkeydown = function (ev) { if (ev.key === "ArrowDown" || ev.key === "ArrowUp") { ev.preventDefault(); S.actions = id; actionsFocus = ev.key === "ArrowUp" ? -2 : 0; renderFeed(); } };
	wrap.appendChild(b);
	if (S.actions !== id) return wrap;
	var m = el("div", "menu");
	m.setAttribute("role", "menu");
	m.setAttribute("aria-label", "Actions for this thread");
	var items = [];
	var add = function (key, label, hint, run, off, cls) {
		var x = el("button", cls || "", label);
		x.type = "button";
		x.setAttribute("role", "menuitem");
		x.setAttribute("data-action", key);
		x.setAttribute("data-focus", "act:" + id + ":" + key);
		x.title = hint;
		var h = el("span", "", hint);
		h.id = "act-" + key + "-" + id;
		h.hidden = true;
		x.appendChild(h);
		x.setAttribute("aria-describedby", h.id);
		x.disabled = Boolean(off) || stale();
		x.onclick = function (ev) { ev.stopPropagation(); S.actions = null; run(); refocusActions(id); };
		items.push(x);
		m.appendChild(x);
	};
	var k = katyName();
	add("status", "Where's this at?", k + " recaps what's done, what's in flight and what's next, here", function () { threadAct(id, "status"); });
	add("help", "Explain / help", k + " explains this thread in plain words and recommends a safe way on", function () { askHelp(id, null); });
	var rec = openRecommendation(t);
	if (rec) add("proceed", "Go with your recommendation: " + rec.label, "Picks " + rec.label + " as if you clicked it; " + k + " then acts on it (Undo on the question)", function () { threadAct(id, "proceed", { message: rec.id }); });
	// Wake now (brij#91): a snoozed thread back in Open early. katy wakes a thread on any ask in it but a snooze, so this
	// asks Where's this at?, and katy recaps there as at a snooze's end. Snooze 1 hour or until tomorrow changes its snooze.
	if (isSnoozed(t)) add("wake", "Wake now", "Back in Open now: " + k + " recaps where it's at, here, as when a snooze ends", function () { threadAct(id, "status"); });
	var hour = new Date(Date.now() + 3600000);
	add("snooze-hour", "Snooze 1 hour", k + " raises nothing here until " + clock(hour.toISOString()) + "; your next word here wakes it", function () { threadAct(id, "snooze", { until: hour.toISOString() }); Fold.set(id, true); });
	var morning = tomorrowAt9();
	add("snooze-tomorrow", "Snooze until tomorrow", k + " raises nothing here until tomorrow " + clock(morning.toISOString()) + "; your next word here wakes it", function () { threadAct(id, "snooze", { until: morning.toISOString() }); Fold.set(id, true); });
	// Park (katy-rpc 1.26.68): kept for later, out of the sweep's way; offered only by a katy that parks threads.
	if (S.brij && S.brij.parking) {
		if (isParked(t)) add("unpark", "Unpark", "Back among the open threads, and in every Sweep again", function () { parkThread(id, false); }, S.parking[id]);
		else add("park", "Park", "Keep it for later (the Open list shows it with Include parked), out of the sweep's way, until you unpark it or say something here", function () { parkThread(id, true); }, S.parking[id]);
	}
	// Rename (katy-rpc 1.27.6): the title in place of the thread's head; offered only by a katy that retitles threads.
	// Not on katy's Chat (unsorted) thread, which keeps its title (katy refuses it).
	if (S.brij && S.brij.retitling && id !== UNSORTED_THREAD) add("rename", "Rename", "Give this thread a clearer title: Enter saves it, Esc keeps the old one", function () { startRename(t); }, S.renaming[id]);
	add("wrap", "Wrap up", k + " gives its finding, then closes the thread; work it started carries on", function () { requestClose(id); }, checking);
	add("drop", "Drop it", k + " stops the work this thread started (nothing is deleted), gives its finding, then closes the thread", function () { threadAct(id, "drop"); }, false, "danger");
	m.onkeydown = function (ev) {
		var live = items.filter(function (x) { return !x.disabled; });
		var i = live.indexOf(document.activeElement);
		if (ev.key === "ArrowDown" || ev.key === "ArrowUp") { ev.preventDefault(); var n = i < 0 ? live[ev.key === "ArrowDown" ? 0 : live.length - 1] : live[(i + (ev.key === "ArrowDown" ? 1 : live.length - 1)) % live.length]; if (n) n.focus(); }
		else if (ev.key === "Home") { ev.preventDefault(); if (live[0]) live[0].focus(); }
		else if (ev.key === "End") { ev.preventDefault(); if (live.length) live[live.length - 1].focus(); }
		else if (ev.key === "Tab") { S.actions = null; renderFeed(); refocusActions(id); }
	};
	wrap.appendChild(m);
	var first = actionsShown !== id;
	actionsShown = id;
	// The first (or, opened by ArrowUp, the last) item takes the focus without the scroll a plain focus makes (it centred
	// the item, scrolling the button away); once the menu is placed, only the menu scrolls, to a last item.
	requestAnimationFrame(function () {
		if (!m.isConnected) return;
		var live = items.filter(function (x) { return !x.disabled; });
		var n = actionsFocus === -2 ? live[live.length - 1] : live[actionsFocus];
		actionsFocus = -1;
		if (n) n.focus({ preventScroll: true });
		placeMenu(m, first);
		if (n && n.scrollIntoView) n.scrollIntoView({ block: "nearest" });
	});
	return wrap;
}
var actionsFocus = -1;
var actionsShown = null;
function refocusActions(id) { setTimeout(function () { if (S.editTitle === id) return focusRename(id); var b = document.querySelector('[data-actions="' + id + '"]') || document.querySelector('[data-thread="' + id + '"] [data-testid="thread-line"]'); if (b) b.focus(); }, 0); }
function threadAct(id, kind, extra) {
	if (kind !== "snooze") S.asking[id] = kind;
	renderFeed();
	var body = { thread: id, kind: kind, key: APPROVER };
	Object.keys(extra || {}).forEach(function (k) { body[k] = extra[k]; });
	api("/api/thread-request", body).then(function (r) {
		delete S.asking[id];
		if (r.ok) {
			if (S.threads[id] && kind === "snooze") S.threads[id].snoozed = r.body.until || null;
			// Any other ask wakes a snoozed thread, as katy does: it rejoins Open at once.
			else if (S.threads[id]) { S.threads[id].asked = S.threads[id].asked || kind; S.threads[id].snoozed = null; }
			renderFeed();
			return;
		}
		renderFeed();
		if (r.body && r.body.reload) { notify("this page is older than brij: reloading", "info"); setTimeout(function () { location.reload(); }, 800); return; }
		notify((r.body && r.body.error) || "not asked");
	}).catch(function () { delete S.asking[id]; renderFeed(); notify("brij isn't answering"); });
}
// Rename (page-only, katy-rpc 1.27.6): the thread's head turns into its title, ready to edit; Enter or Save renames it,
// Esc or Cancel keeps the old one. A redraw meanwhile keeps what was typed (S.editTitleText) and the focus (data-focus).
// TITLE_MAX, katy's longest thread title, comes from chat.ts with the page, as /api/rename clips to it.
// katy's Chat (unsorted) thread (katy-rpc 1.7.0): it keeps its title.
var UNSORTED_THREAD = "00000000-0000-4000-8000-000000000c4a";
function startRename(t) {
	S.editTitle = t.id;
	// The whole name, not the few words the line shows: a rename starts from the first line, uncut.
	S.editTitleText = threadFullNameOf(S.threads && S.threads[t.id], t.messages[0]).slice(0, TITLE_MAX);
	renderFeed();
}
function focusRename(id) {
	var i = document.querySelector('[data-focus="rename:' + id + '"]');
	if (i) { i.focus({ preventScroll: true }); i.select(); }
}
function cancelRename() {
	var id = S.editTitle;
	S.editTitle = null;
	S.editTitleText = "";
	renderFeed();
	if (id) refocusActions(id);
}
function renameForm(t) {
	var id = t.id;
	var f = el("form", "rename");
	f.setAttribute("data-testid", "rename-form");
	f.setAttribute("aria-label", "Rename this thread");
	var i = el("input", "");
	i.type = "text";
	i.maxLength = TITLE_MAX;
	i.value = S.editTitleText;
	i.setAttribute("aria-label", "New title for this thread");
	i.setAttribute("data-testid", "rename-input");
	i.setAttribute("data-focus", "rename:" + id);
	i.setAttribute("enterkeyhint", "done");
	// While its save is in flight the box is locked: no edit, Esc or Cancel the write would outrun.
	var saving = Boolean(S.renaming[id]);
	i.readOnly = saving;
	i.oninput = function () { S.editTitleText = i.value; };
	i.onkeydown = function (ev) { if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); if (!S.renaming[id]) cancelRename(); } };
	var ok = el("button", "", saving ? "Saving\u2026" : "Save");
	ok.type = "submit";
	ok.disabled = saving || stale();
	ok.setAttribute("data-testid", "rename-save");
	var no = el("button", "small", "Cancel");
	no.type = "button";
	no.disabled = saving;
	no.setAttribute("data-testid", "rename-cancel");
	no.onclick = function (ev) { ev.stopPropagation(); if (!S.renaming[id]) cancelRename(); };
	f.onclick = function (ev) { ev.stopPropagation(); };
	f.onsubmit = function (ev) { ev.preventDefault(); ev.stopPropagation(); renameThread(id, i.value); };
	f.appendChild(i);
	f.appendChild(ok);
	f.appendChild(no);
	return f;
}
function renameThread(id, text) {
	if (S.renaming[id]) return;
	var title = String(text || "").replace(/\s+/g, " ").trim().slice(0, TITLE_MAX);
	if (!title) { notify("give the thread a title"); focusRename(id); return; }
	var t = threadList().filter(function (x) { return x.id === id; })[0];
	if (t && title === threadTitle(t)) { cancelRename(); return; }
	S.renaming[id] = true;
	renderFeed();
	askingSecrets("/api/rename", { thread: id, title: title, key: APPROVER }, title).then(function (r) {
		delete S.renaming[id];
		// The pilot edits it: the title stays open with what was typed.
		if (r.editing) {
			if (S.editTitle === id) S.editTitleText = title;
			renderFeed();
			focusRename(id);
			var i = r.at && document.querySelector('[data-focus="rename:' + id + '"]');
			if (i) try { i.setSelectionRange(r.at.start, r.at.end); } catch (e) {}
			return;
		}
		// Only this thread's own box closes, and takes the focus back: never one opened since.
		var mine = S.editTitle === id;
		if (r.ok) {
			if (S.threads[id]) S.threads[id].title = r.body.title || title;
			if (mine) { S.editTitle = null; S.editTitleText = ""; }
			renderFeed();
			if (mine) refocusActions(id);
			toast("Renamed: " + (r.body.title || title), "info");
			return;
		}
		// Refused: the title stays open with what was typed, to fix or cancel.
		renderFeed();
		if (r.body && r.body.reload) { notify("this page is older than brij: reloading", "info"); setTimeout(function () { location.reload(); }, 800); return; }
		notify((r.body && r.body.error) || "not renamed");
		if (mine) focusRename(id);
	}).catch(function () { delete S.renaming[id]; renderFeed(); notify("brij isn't answering"); });
}
// Park or Unpark a thread (page-only): katy marks it, and the next changed event moves it; marked here at once meanwhile.
function parkThread(id, on) {
	if (S.parking[id]) return;
	S.parking[id] = true;
	if (on) Fold.set(id, true);
	api("/api/park", { thread: id, parked: on, key: APPROVER }).then(function (r) {
		delete S.parking[id];
		if (r.ok) {
			if (S.threads[id]) { if (r.body.parked) S.threads[id].parked = S.threads[id].parked || { at: r.body.at || null, by: "pilot" }; else delete S.threads[id].parked; }
			renderFeed();
			toast(r.body.parked ? (S.includeParked ? "Parked: marked Parked in the list, out of the sweep's way" : "Parked: out of the sweep's way, hidden until you tick Include parked (" + parkedInEffort().length + ")") : "Unparked: it's back among the open threads", "info");
			return;
		}
		renderFeed();
		if (r.body && r.body.reload) { notify("this page is older than brij: reloading", "info"); setTimeout(function () { location.reload(); }, 800); return; }
		notify((r.body && r.body.error) || (on ? "not parked" : "not unparked"));
	}).catch(function () { delete S.parking[id]; renderFeed(); notify("brij isn't answering"); });
}
document.addEventListener("click", function (ev) {
	if (S.actions === null || (ev.target.closest && ev.target.closest(".tmenuwrap"))) return;
	S.actions = null;
	renderFeed();
});
document.addEventListener("keydown", function (ev) {
	if (ev.key !== "Escape" || ev.defaultPrevented || S.actions === null) return;
	ev.preventDefault();
	var id = S.actions;
	S.actions = null;
	renderFeed();
	refocusActions(id);
});
function keepThread(id) {
	if (S.closed[id]) {
		// Kept after the session closed it: reopened on brij, as the thread's Reopen does.
		delete S.closed[id];
		closeOrder = closeOrder.filter(function (x) { return x !== id; });
		act("/api/reopen", { thread: id });
		renderFeed();
		return true;
	}
	return false;
}
// The session's close, counted down (so the pilot can read the closing notes first). Brij marks the thread closed at
// once (closedBy "session"), so a restart or a page loaded later just shows it closed; a page that sees the
// open-to-closed change live keeps it in Open, expanded and scrolled to its latest reply, with the close countdown's
// Keep (n): a click on it, or Esc, reopens it; at 0 it collapses into Closed. The pilot's own closes (closedBy
// "pilot") have had their countdown.
// before: each thread's state as the page last knew it ("open" for a thread with no stored state yet).
function sessionClosed(before) {
	Object.keys(S.threads).forEach(function (id) {
		var t = S.threads[id];
		if (t.state !== "resolved") { if (S.closed[id]) { delete S.closed[id]; closeOrder = closeOrder.filter(function (x) { return x !== id; }); } return; }
		if (t.closedBy !== "session" || S.closed[id] || before[id] !== "open") return;
		// No clock yet: armClosed starts it once katy's finding is on screen.
		S.closed[id] = { endsAt: 0, seenAt: Date.now(), show: true };
		closeOrder.push(id);
		Fold.set(id, false);
		if (S.view === "approvals") S.view = "open";
	});
}
// Brings a newly counted-down thread into sight, its latest reply just above its bar.
function showClosed() {
	Object.keys(S.closed).forEach(function (id) {
		if (!S.closed[id].show) return;
		S.closed[id].show = false;
		var bar = document.querySelector('[data-thread="' + id + '"] .threadbar');
		// Not while the pilot reads or scrolls elsewhere (#68): "New below" says it's there.
		if (!atBottomLast || Date.now() - scrolledAt < SCROLL_QUIET_MS) return;
		if (bar) bar.scrollIntoView({ block: "end", behavior: "smooth" });
	});
}
// Katy's finding (the countdown starts only once it shows, so there is time to read it): the thread's last word, when
// it is katy's (katy says it before it closes a thread the pilot asked it to).
function katyFinding(t) {
	var last = null;
	t.messages.forEach(function (m) {
		last = m.from === "session" ? { id: m.id, text: m.text || "" } : null;
		(m.replies || []).forEach(function (r) { last = { id: r.id, text: r.text || "" }; });
	});
	return last;
}
var kept = {};
var wasChecking = {};
function findingIn(id) { var c = S.closed[id]; return (c && c.finding) || (keptShown(id) && kept[id].finding) || ""; }
// Time to read it: 10 s, more for a long finding (40 ms a character), at most 30 s.
function readMs(text) { return Math.min(30000, Math.max(CLOSE_MS, 4000 + String(text || "").length * 40)); }
// Starts katy's close countdowns whose finding is on screen, the page visible; with no finding 30 s on, it starts anyway.
function armClosed() {
	if (document.visibilityState === "hidden") return;
	var now = Date.now();
	var armed = false;
	Object.keys(S.closed).forEach(function (id) {
		var c = S.closed[id];
		if (c.endsAt) return;
		var t = threadList().filter(function (x) { return x.id === id; })[0];
		var f = t && katyFinding(t);
		if (f && document.querySelector('[data-thread="' + id + '"] [data-word="' + f.id + '"]')) { c.finding = f.id; c.endsAt = now + readMs(f.text); armed = true; }
		else if (now - c.seenAt > 30000) { c.none = true; c.endsAt = now + CLOSE_MS; armed = true; }
	});
	if (armed) liveFeed();
}
// A close request katy declined: katy has no decline signal, and its finding before a close clears checking too, so a
// thread whose checking ended counts as kept open only once KEPT_MS pass with it still open (katy closes right after
// its finding). A close, or a reopen after one, forgets it.
var KEPT_MS = 60000;
function sessionKept(now) {
	now = now || Date.now();
	Object.keys(S.threads).forEach(function (id) {
		var th = S.threads[id];
		var checking = Boolean(th.checking);
		var was = wasChecking[id];
		wasChecking[id] = checking;
		if (th.state !== "open" || checking) { delete kept[id]; return; }
		if (was) kept[id] = { since: now, finding: "", shown: false };
		var k = kept[id];
		if (!k || k.shown || now - k.since < KEPT_MS) return;
		var t = threadList().filter(function (x) { return x.id === id; })[0];
		var f = t && katyFinding(t);
		k.shown = true;
		k.finding = f ? f.id : "";
		if (Fold.folded(id)) Fold.set(id, false);
	});
}
function keptShown(id) { return Boolean(kept[id] && kept[id].shown); }
var lastTick = 0;
function tickClose() {
	var now = Date.now();
	// The pilot can't read a hidden page: katy's countdowns wait while it is.
	var paused = now - (lastTick || now);
	lastTick = now;
	if (document.visibilityState === "hidden") {
		Object.keys(S.closed).forEach(function (id) { if (S.closed[id].endsAt) S.closed[id].endsAt += paused; });
		return;
	}
	armClosed();
	Object.keys(S.closed).forEach(function (id) {
		if (!S.closed[id].endsAt || S.closed[id].endsAt > now) return;
		delete S.closed[id];
		closeOrder = closeOrder.filter(function (x) { return x !== id; });
		Fold.set(id, true);
		liveFeed();
	});
	var bs = document.querySelectorAll("[data-close]");
	for (var i = 0; i < bs.length; i++) closeButton(bs[i], bs[i].getAttribute("data-close"));
}
setInterval(function () { if (closeOrder.length) tickClose(); }, 200);
// Esc anywhere a box didn't use it: keep the most recent pending close.
document.addEventListener("keydown", function (ev) {
	if (ev.key !== "Escape" || ev.defaultPrevented || !closeOrder.length) return;
	ev.preventDefault();
	keepThread(closeOrder[closeOrder.length - 1]);
});
// The left frame (an iframe at a URL, showing the open work by default, switchable): /katy by default (was /agents);
// a URL typed in its bar replaces it, kept in this browser. Relative URLs stay on this origin, so they work through
// a port forward.
var LEFT_KEY = "brij-left-" + location.port;
var WIDTH_KEY = "brij-panel-w-" + location.port;
var contextRequest = 0;
function leftUrl() { try { return localStorage.getItem(LEFT_KEY) || "/katy"; } catch (e) { return "/katy"; } }
function keepLeft(u) {
	try { if (u === "/katy") localStorage.removeItem(LEFT_KEY); else localStorage.setItem(LEFT_KEY, u); } catch (e) {}
	uiPush({ layout: { left: u } });
	$("lefturl").value = u;
	$("leftopen").href = u;
	loadMountContext(u);
}
function contextMount(u) {
	try {
		var parsed = new URL(u, location.href);
		if (parsed.origin !== location.origin) return null;
		var part = parsed.pathname.split("/")[1];
		return part ? "/" + part : null;
	} catch (e) { return null; }
}
function contextOpenKey(mount) { return "brij-context-open-" + mount; }
function contextLink(href, label) {
	var a = el("a", "", label);
	a.href = href;
	a.onclick = function (ev) { if (!plainClick(ev)) return; ev.preventDefault(); setLeft(href); };
	return a;
}
function renderMountContext(mount, context) {
	var panel = $("leftcontext");
	panel.textContent = "";
	if (!mount || !context || typeof context.title !== "string") { panel.hidden = true; return; }
	var summary = el("summary", "", context.title);
	summary.setAttribute("data-testid", "pane-context-summary");
	panel.appendChild(summary);
	var body = el("div", "contextbody");
	body.setAttribute("data-testid", "pane-context-body");
	var dl = el("dl");
	(Array.isArray(context.fields) ? context.fields : []).forEach(function (f) {
		if (!f || typeof f.label !== "string" || typeof f.value !== "string") return;
		dl.appendChild(el("dt", "", f.label));
		var dd = el("dd");
		dd.appendChild(f.href ? contextLink(f.href, f.value) : document.createTextNode(f.value));
		dl.appendChild(dd);
	});
	if (dl.children.length) body.appendChild(dl);
	var nav = el("nav");
	(Array.isArray(context.links) ? context.links : []).forEach(function (l) { if (l && l.label && l.href) nav.appendChild(contextLink(l.href, l.label)); });
	if (nav.children.length) body.appendChild(nav);
	panel.appendChild(body);
	var open = false;
	try { open = localStorage.getItem(contextOpenKey(mount)) === "1"; } catch (e) {}
	panel.open = open;
	panel.hidden = false;
	panel.ontoggle = function () { try { localStorage.setItem(contextOpenKey(mount), panel.open ? "1" : "0"); } catch (e) {} };
}
function loadMountContext(href) {
	var mount = contextMount(href);
	var request = ++contextRequest;
	if (!mount) { renderMountContext(null, null); return; }
	renderMountContext(null, null);
	fetch("/api/context?href=" + encodeURIComponent(href), { cache: "no-store" }).then(function (r) {
		return r.ok ? r.json() : { context: null };
	}).then(function (j) {
		if (request !== contextRequest) return;
		renderMountContext(mount, j && j.context);
	}).catch(function () { if (request === contextRequest) renderMountContext(null, null); });
}
// The frame's loading state (nosedive-brij#164), for every page it shows (/katy, /hero, /brij, the reader, a mount): from
// the moment it navigates, a progress bar under the bar and "Loading <url>…" in place of the page it showed, the view
// busy (aria-busy) and the load said politely. The placeholder goes as soon as the new page has painted anything (a
// same-origin page's document is there with its body: /katy's top streams at once), the bar and busy on its load; a
// cross-origin page shows on its load. A reload inside the frame (its own 60 s one) shows nothing: the page it reloads
// keeps showing till the new one comes, and so does a jump to a fragment of the page it shows (no new document, and no
// load to end it). The URL shown and said never carries brij's token (a pasted link's ?t=).
var leftWait = null;
function frameDoc() { try { return $("left").contentDocument; } catch (e) { return null; } }
function shownUrl(u) {
	try {
		var p = new URL(u, location.href);
		p.searchParams.delete("t");
		return p.origin === location.origin ? p.pathname + p.search + p.hash : p.href;
	} catch (e) { return String(u).replace(/([?&])t=[^&#]*&?/, "$1").replace(/[?&]$/, ""); }
}
function sameDocument(u) {
	try {
		var at = $("left").contentWindow.location, to = new URL(u, location.href);
		return Boolean(to.hash) && to.origin === at.origin && to.pathname === at.pathname && to.search === at.search;
	} catch (e) { return false; }
}
function leftShown() {
	if (!leftWait) return;
	clearInterval(leftWait.poll);
	leftWait.poll = null;
	$("leftwait").hidden = true;
	$("left").classList.remove("waiting");
}
function leftLoading(u) {
	if (sameDocument(u)) return;
	if (leftWait) clearInterval(leftWait.poll);
	var was = frameDoc();
	u = shownUrl(u);
	$("leftwaiturl").textContent = u;
	$("leftwait").hidden = false;
	$("left").classList.add("waiting");
	$("leftload").hidden = false;
	$("main").setAttribute("aria-busy", "true");
	$("leftsay").textContent = "Loading " + u;
	leftWait = { url: u, poll: setInterval(function () {
		var d = frameDoc();
		if (d && d !== was && d.body && d.URL !== "about:blank") leftShown();
	}, 50) };
}
function leftLoaded() {
	if (!leftWait) return;
	leftShown();
	$("leftload").hidden = true;
	$("main").removeAttribute("aria-busy");
	$("leftsay").textContent = "Loaded " + leftWait.url;
	leftWait = null;
}
// Back (the frame's own back button): a stack the page keeps of what the
// frame showed, not the iframe's history (shared with the page's own, and unreadable once the frame leaves this origin).
// Each new URL (the bar, a reader link, Agents) pushes the one before; a doc the frame lands on right after (a redirect)
// replaces it instead. Disabled with nothing to go back to; not kept across reloads.
var leftBack = [];
var leftCur = null;
var leftPending = false;
function showLeft(u) {
	keepLeft(u);
	leftCur = u;
	leftPending = true;
	leftLoading(u);
	$("left").src = u;
	$("leftback").disabled = !leftBack.length;
}
function setLeft(u) {
	u = String(u || "").trim() || "/katy";
	// A bare hero .md path typed in the bar (kb/<id>.md, ORCHESTRATION.md) opens in the reader.
	if (!/^[a-z][a-z0-9+.-]*:/i.test(u) && u.charAt(0) !== "/" && heroMd(u)) u = heroMd(u);
	if (leftCur !== null && leftCur !== u) leftBack.push(leftCur);
	showLeft(u);
}
// The reader: a hero .md link in the chat or a framed view opens in this frame, and the reader
// reports the doc it moved to (a link followed inside it), so the bar and the kept URL follow.
window.brijOpenRead = function (u) { setLeft(u); if (narrow()) sheet(true); };
window.brijLeftAt = function (u) {
	if (typeof u !== "string" || u.charAt(0) !== "/") return;
	if (!leftPending && leftCur !== null && leftCur !== u) leftBack.push(leftCur);
	leftCur = u;
	keepLeft(u);
	$("leftback").disabled = !leftBack.length;
};
$("left").addEventListener("load", function () {
	leftPending = false;
	leftLoaded();
	// A same-origin mount may navigate within itself without going through setLeft. Read its actual path after load,
	// so the address bar, back stack and context all follow it. Cross-origin frames remain deliberately unreadable.
	try {
		var there = $("left").contentWindow.location;
		if (there.origin === location.origin) window.brijLeftAt(there.pathname + there.search + there.hash);
	} catch (e) {}
});
$("leftback").onclick = function () { if (leftBack.length) showLeft(leftBack.pop()); };
$("leftbar").addEventListener("submit", function (ev) { ev.preventDefault(); setLeft($("lefturl").value); });
$("leftkaty").onclick = function () { setLeft("/katy"); if (narrow()) sheet(true, "leftkaty"); };
$("presencenow").onclick = function () { setLeft("/katy"); if (narrow()) sheet(true, "presencenow"); };
// The header's targets: the bridge icon opens /brij (was /home), the pilot's view of where things stand; the hero
// name /hero, the team's view of the hero. Both in the left frame, or its sheet on a phone (where the name moves to
// the sheet's top line). A modified click on the name opens /hero as a page of its own.
$("home").onclick = function () { setLeft("/brij"); if (narrow()) sheet(true, "home"); };
function plainClick(ev) { return !(ev.button || ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.altKey); }
$("heroname").onclick = function (ev) { if (!plainClick(ev)) return; ev.preventDefault(); setLeft("/hero"); if (narrow()) sheet(true, "home"); };
$("lefthero").onclick = function (ev) { if (!plainClick(ev)) return; ev.preventDefault(); setLeft("/hero"); };
// The mounted page's title opens its page in the left frame, or its sheet on a phone.
$("dashtitle").onclick = function (ev) { var h = this.getAttribute("href"); if (!h || !plainClick(ev)) return; ev.preventDefault(); setLeft(h); if (narrow()) sheet(true, "home"); };
$("leftdash").onclick = function (ev) { var h = this.getAttribute("href"); if (!h || !plainClick(ev)) return; ev.preventDefault(); setLeft(h); };
// The title is read again when this window regains focus (the cape's answer can change under it: a commit, a fetch), at
// most once in three seconds; brij pushes the new one with the state. Never on a timer.
var headerAt = 0;
window.addEventListener("focus", function () {
	if (!S.brij || !S.brij.header || Date.now() - headerAt < 3000) return;
	headerAt = Date.now();
	fetch("/api/header", { cache: "no-store" }).catch(function () {});
});
// A view in the frame (/brij's Decides, /katy's PR watches) or a thread link opens a thread in the chat: every effort shown,
// the search cleared, the thread unfolded and in view.
window.brijOpenThread = function (id) {
	if (typeof id !== "string" || !/^[A-Za-z0-9_.:-]{1,80}$/.test(id)) return;
	if (document.body.classList.contains("sheet")) sheet(false);
	// Where the feed was, for Esc to go back to once the thread's tab closes (a Sweep's row: the Sweep thread).
	var back = feedAnchor($("feed"));
	S.effort = "*";
	var t = threadList().filter(function (x) { return x.id === id; })[0];
	// A closed thread opens on the Closed tab, where it shows with its Reopen (brij#176), unless the session just closed it
	// and it still counts as open; a snoozed one on the Snoozed tab (brij#91); any other, or one brij hasn't heard of yet
	// (a thread just made), on Open.
	S.view = !t ? "open" : t.state === "resolved" && !S.closed[id] && !isApproval(t) ? "resolved" : isSnoozed(t) ? "snoozed" : "open";
	clearSearch();
	// A parked thread opened from elsewhere ticks Include parked, so it shows (and stays ticked till the pilot unticks it).
	// The box then says a link ticked it (S.parkedByLink), so parked threads showing are explained.
	if (!S.includeParked && t && isParked(t)) { S.includeParked = true; S.parkedByLink = true; saveIncludeParked(); }
	// An open thread brij has opens as a reply tab in the composer, its end just above it (brij#160); a closed one, an
	// approval or one brij hasn't heard of yet only shows, its top in view.
	if (t && t.state !== "resolved" && !isApproval(t)) { openTab(id, back); return; }
	// Nothing to reply to here: the composer goes to its base tab, so no reply goes to the thread the pilot just left.
	if (S.replyTo) showTab(null);
	if (typeof Fold !== "undefined" && Fold.folded(id)) Fold.set(id, false);
	renderFeed();
	setTimeout(function () { var n = document.querySelector('[data-thread="' + id + '"]'); if (n) n.scrollIntoView({ block: "start", behavior: "smooth" }); }, 50);
};
// Whether brij knows a thread with this id: a thread link (RICH's threadLink) links only to one it does (brij#185).
window.brijKnowsThread = function (id) {
	if (typeof id !== "string") return false;
	if (Object.prototype.hasOwnProperty.call(S.threads, id)) return true;
	return threadList().some(function (t) { return t.id === id; });
};
// Below 900 px the left frame is hidden, so it opens as a full-screen sheet over the chat: from the
// header's Katy button or a reader link; Close or Esc goes back to the chat, which stays inert meanwhile. A new approve
// card or a widened window closes it too.
function narrow() { return Boolean(window.matchMedia && window.matchMedia("(max-width:900px)").matches); }
var sheetFrom = "leftkaty";
function sheet(on, from) {
	if (document.body.classList.contains("sheet") === on) return;
	if (on) sheetFrom = from || "leftkaty";
	document.body.classList.toggle("sheet", on);
	$(sheetFrom).setAttribute("aria-expanded", on ? "true" : "false");
	["bar", "banner", "panel"].forEach(function (id) { $(id).inert = on; });
	(on ? $("leftclose") : $(sheetFrom)).focus();
}
$("leftclose").onclick = function () { sheet(false); };
if (window.matchMedia) window.matchMedia("(max-width:900px)").addEventListener("change", function (ev) { if (!ev.matches) sheet(false); });
document.addEventListener("keydown", function (ev) {
	if (ev.key !== "Escape" || !document.body.classList.contains("sheet")) return;
	ev.preventDefault();
	sheet(false);
}, true);
setLeft(leftUrl());
// The panel's width: drag the grip; kept in this browser.
(function () {
	try { var w = Number(localStorage.getItem(WIDTH_KEY)); if (w) document.body.style.setProperty("--panel-w", w + "px"); } catch (e) {}
	var grip = $("grip");
	grip.addEventListener("pointerdown", function (ev) {
		ev.preventDefault();
		grip.setPointerCapture(ev.pointerId);
		grip.classList.add("drag");
		document.body.classList.add("dragging");
		function move(e) {
			var w = Math.max(340, Math.min(window.innerWidth * 0.75, window.innerWidth - e.clientX));
			document.body.style.setProperty("--panel-w", Math.round(w) + "px");
		}
		function stop() {
			grip.removeEventListener("pointermove", move);
			grip.classList.remove("drag");
			document.body.classList.remove("dragging");
			var pw = parseInt(getComputedStyle($("panel")).width, 10);
			try { localStorage.setItem(WIDTH_KEY, String(pw)); } catch (e) {}
			uiPush({ layout: { panelWidth: pw } });
		}
		grip.addEventListener("pointermove", move);
		grip.addEventListener("pointerup", stop, { once: true });
	});
	grip.addEventListener("dblclick", function () { document.body.style.removeProperty("--panel-w"); try { localStorage.removeItem(WIDTH_KEY); } catch (e) {} uiPush({ layout: { panelWidth: null } }); });
})();
function render() { renderHeader(); renderApprovals(); renderFeed(); }
// A selection being made in the feed holds its redraws (the pilot: "i get halfway through a line and suddenly everything
// above it gets selected"): renderFeed rebuilds every card, and a drag whose start node is replaced re-anchors at the
// feed's top. Redraws nobody asked for (the 1 s tick, katy's events) wait while the mouse is down in the feed, and while a
// selection stays in it, up to SELECT_HOLD_MS after it last changed; the pilot's own clicks still redraw at once.
var SELECT_HOLD_MS = 15000;
var selHold = { down: false, pending: false, at: 0, timer: null };
function selectingInFeed() {
	if (selHold.down) return true;
	var sel = window.getSelection ? window.getSelection() : null;
	if (!sel || sel.isCollapsed || !sel.rangeCount) return false;
	var feed = $("feed");
	if (!feed.contains(sel.anchorNode) && !feed.contains(sel.focusNode)) return false;
	return Date.now() - selHold.at < SELECT_HOLD_MS;
}
// The hold's end, once the mouse is up: a held redraw then happens SELECT_HOLD_MS after the selection last changed at most.
function holdTimer() {
	if (selHold.timer || selHold.down) return;
	selHold.timer = setTimeout(function () { selHold.timer = null; if (selHold.pending) liveFeed(); }, Math.max(50, selHold.at + SELECT_HOLD_MS - Date.now() + 10));
}
function liveFeed() {
	if (selectingInFeed()) {
		selHold.pending = true;
		holdTimer();
		return;
	}
	renderFeed();
}
function liveRender() { renderHeader(); renderApprovals(); liveFeed(); }
// A redraw held while the mouse was down: now, or, with a selection left in the feed, at the hold's end.
function releaseFeed() {
	if (!selHold.pending) return;
	if (selectingInFeed()) holdTimer();
	else liveFeed();
}
// The mouse is up: a mouseup, or an HTML5 drag (of a link, an image or the selection: no mouseup follows), or the window
// losing focus mid-drag.
function holdUp() { if (!selHold.down) return; selHold.down = false; selHold.at = Date.now(); releaseFeed(); }
$("feed").addEventListener("mousedown", function (ev) { if (ev.button === 0) { selHold.down = true; selHold.at = Date.now(); } });
document.addEventListener("mouseup", holdUp);
document.addEventListener("dragstart", holdUp);
document.addEventListener("dragend", holdUp);
window.addEventListener("blur", holdUp);
document.addEventListener("selectionchange", function () { selHold.at = Date.now(); releaseFeed(); });
function queue(text, thread, images, id, asked) {
	S.outbox.push({ id: id || "q" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), text: text, thread: thread || null, images: images || [], at: new Date().toISOString(), effort: thread ? null : selectedEffort(), asked: Boolean(asked) });
	saveOutbox();
	liveRender();
}
// Sends the outbox, oldest first, one at a time; stops at the first failure and keeps the rest.
function flush() {
	if (S.flushing || !S.outbox.length || !connected()) return;
	S.flushing = true;
	var q = S.outbox[0];
	// Its outbox id is its key: a resend after a lost answer is stored once (katy's idempotency key).
	var body = { text: q.text, images: q.images || [], idem: q.id };
	if (q.thread) body.thread = q.thread;
	else body.effort = q.effort || selectedEffort();
	// Undone while katy was looking at it: neither asked about nor sent.
	var waits = function () { return S.outbox.some(function (o) { return o.id === q.id; }); };
	askingSecrets("/api/message", body, q.text, waits).then(function (r) {
		S.flushing = false;
		if (r.withdrawn) { flush(); return; }
		// One the pilot just sent (asked) that fails comes back to its box, as any send's does; one that waited offline stays.
		var failed = q.asked && !r.ok && !r.editing;
		if (r.ok || r.editing || failed || r.status === 400 || r.status === 404) {
			S.outbox = S.outbox.filter(function (o) { return o.id !== q.id; });
			saveOutbox();
			liveFeed();
			// Back in its box to edit, as a message sent just now would be.
			if (r.editing || failed) putBack(q.text, q.thread, q.images, r.at);
			if (failed) notify((r.body && r.body.error) || "not sent");
			if (r.ok && q.asked) S.lastSent[boxKey(q.thread)] = r.body.id;
			flush();
		}
	}).catch(function () { S.flushing = false; });
}
// Sends the pilot's words, asking them first when katy says they look like they hold a secret (katy-rpc 1.31.0): katy has
// then written nothing. Resolves as api does, or { editing: true, at } when they'd rather edit. said: the words katy's
// places are in. waits: whether it still waits to be sent. One ask at a time, as the dialog is: a second waits for the first.
var secretAsk = Promise.resolve();
// It asks again if katy still refuses (she restarted meanwhile, so the confirm is no longer hers).
function askingSecrets(path, body, said, waits) {
	if (!body.secrets) body.secrets = "ask";
	return api(path, body).then(function (r) {
		// Another katy came up meanwhile and can't do what they chose: nothing was sent, and it is theirs to edit.
		if (r.body && r.body.code === "secret-unasked") { notify(r.body.error); return { ok: false, editing: true, body: r.body }; }
		var d = r.body && r.body.code === "secret" ? r.body.details : null;
		if (!d || !Array.isArray(d.matches)) return r;
		var turn = secretAsk.then(function () { return waits && !waits() ? "gone" : askSecret(d, said, path === "/api/rename" ? "rename" : "send"); });
		secretAsk = turn.then(function () {}, function () {});
		return turn.then(function (answer) {
			if (answer === "gone" || (waits && !waits())) return { ok: false, withdrawn: true };
			if (!answer) return { ok: false, editing: true, at: d.matches[0], body: r.body };
			var again = {};
			Object.keys(body).forEach(function (k) { again[k] = body[k]; });
			if (answer === "alt") again.confirm = d.confirm;
			else again.secrets = "remove";
			return askingSecrets(path, again, said, waits);
		});
	});
}
// The words around each match, every one of them (what they let through is what they saw), on one line, a long match cut in its middle.
function foundLines(said, matches) {
	return matches.map(function (m) {
		var flat = function (t) { return t.replace(/\s+/g, " "); };
		var from = Math.max(0, m.start - 24);
		var to = Math.min(said.length, m.end + 24);
		var hit = flat(said.slice(m.start, m.end));
		return { before: (from ? "…" : "") + flat(said.slice(from, m.start)), hit: hit.length > 60 ? hit.slice(0, 28) + "…" + hit.slice(-28) : hit, after: flat(said.slice(m.end, to)) + (to < said.length ? "…" : "") };
	});
}
function askSecret(d, said, verb) {
	var kinds = d.matches.map(function (m) { return m.kind; }).filter(function (k, i, all) { return all.indexOf(k) === i; }).join(", ");
	var sure = d.matches.some(function (m) { return m.level === "certain"; });
	return askPilot({
		title: (sure ? "This contains a secret (" : "Is this a secret? (") + kinds + ")",
		text: "Nothing has been sent to Katy or added to your chat history." + (d.matches.length > 1 ? " It was found in " + d.matches.length + " places:" : ""),
		found: foundLines(said, d.matches),
		yes: "Remove it and " + verb,
		alt: d.confirm ? "It isn't a secret, " + verb + " it" : null,
		no: "Edit"
	});
}
// The send cooldown: sending locks the box (read-only, the text kept, a countdown) and nothing
// posts until the countdown ends. A second, separate Enter while locked sends it at once; a held Enter (key repeat) never
// counts, nor does one within AGAIN_MS of the first, so a double tap can't skip the undo window. Esc cancels and unlocks it to edit.
// Clicking Send skips it (a click means send now): it sends at
// once, a countdown already running included. A box's cooldown lives in S.cool[key] (key "main" or a thread id), so each
// composer tab counts down on its own, shown or not.
var COOL_MS = 10000;
var AGAIN_MS = 500;
var COMPOSER_HINT = $("text").placeholder;
function visibleBox(key) { return key === boxKey(S.replyTo) ? $("text") : null; }
// Puts the composer in step with its tab's cooldown: locked with a countdown, or editable; each tab counting down is marked.
function syncLocks() {
	var key = boxKey(S.replyTo);
	var box = $("text");
	var note = $("cool");
	var c = S.cool[key];
	var changed = box.readOnly !== Boolean(c);
	box.readOnly = Boolean(c);
	box.classList.toggle("locked", Boolean(c));
	if (changed) renderAttach(key); // the thumbnails' remove buttons lock with the box
	note.textContent = "";
	var bar = $("tabs");
	if (bar) for (var i = 0; i < bar.childNodes.length; i++) {
		var w = bar.childNodes[i];
		var k = w.getAttribute ? w.getAttribute("data-key") : null;
		if (k) w.className = "tab" + (k === key ? " on" : "") + (S.cool[k] ? " sending" : "");
	}
	if (!c) return;
	note.appendChild(el("span", "", "Sending in "));
	note.appendChild(el("b", "", (Math.max(0, c.endsAt - Date.now()) / 1000).toFixed(1) + " s"));
	note.appendChild(el("span", "", ": Enter or Send sends now, Esc to edit"));
}
// Enter: starts the box's cooldown; once it runs, a fresh Enter (not a repeat, and AGAIN_MS or more after the first)
// sends at once. now (the Send button): sends at once, a countdown already running included. repeat: a held Enter, ignored.
function sendText(box, thread, now, repeat) {
	var key = boxKey(thread);
	var c = S.cool[key];
	if (repeat && !now) return;
	if (c) { if (now || Date.now() - c.at >= AGAIN_MS) { c.endsAt = 0; tickCool(); } return; }
	var text = box.value.trim();
	var pics = attached(key);
	if (!text && !pics.length) return;
	if (!cmdKnown(text)) {
		// An unknown /katy: command is refused here, before any countdown.
		var why = "No command " + text + (commands().length ? ": yours are " + commands().map(function (c) { return "/katy:" + c.name; }).join(", ") : ": your pilot doc has no katy.commands");
		if (!thread) { CMD.err = why; renderCmds(); } else notify(why);
		return;
	}
	saveDraft(key, box.value);
	S.cool[key] = { text: text, pics: pics.slice(), thread: thread || null, at: Date.now(), endsAt: now ? 0 : Date.now() + COOL_MS };
	if (now) tickCool();
	else syncLocks();
}
// Esc while locked: no send; the box is editable again, its text and images as they were.
function cancelCool(key) {
	delete S.cool[key];
	syncLocks();
	var box = visibleBox(key);
	if (box) box.focus();
}
function tickCool() {
	var now = Date.now();
	Object.keys(S.cool).forEach(function (k) { if (S.cool[k].endsAt <= now) fireCool(k); });
	syncLocks();
}
setInterval(function () { if (Object.keys(S.cool).length) tickCool(); }, 100);
// The countdown ended: it sends for real (or waits in the outbox while disconnected), and the box empties. A reply's tab
// closes, back to the tab before it (brij#160); Esc there still brings the reply back to edit while it is held.
function fireCool(key) {
	var c = S.cool[key];
	delete S.cool[key];
	// A reply whose thread closed (or went) during the countdown isn't sent: its text stays its tab's draft.
	if (c.thread && !replyable(c.thread)) { syncLocks(); notify("Not sent: that thread is closed now. Your reply is kept as its draft.", "info"); return; }
	var box = visibleBox(key);
	if (box) { box.value = ""; grow(box); }
	saveDraft(key, "");
	setAttached(key, []);
	// A new thread from the composer clears the search, so it shows.
	if (!c.thread && searching()) { clearSearch(); toBottomNext = true; renderFeed(); }
	deliver(c.text, c.pics, c.thread);
	if (c.thread) { S.lastReply = c.thread; closeTab(c.thread); }
}
function deliver(text, pics, thread) {
	var key = boxKey(thread);
	var images = pics.map(function (a) { return a.name; });
	if (!connected() || S.outbox.length) { queue(text, thread, images); flush(); return; }
	var body = { text: text, images: images, idem: "d" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8) };
	if (thread) body.thread = thread;
	else body.effort = selectedEffort();
	body.secrets = "ask";
	var p = api("/api/message", body).then(function (r) {
		if (r.ok) S.lastSent[key] = r.body.id;
		// It looks like it holds a secret: it waits in the outbox, which outlives a reload, and the outbox asks.
		else if (r.body && r.body.code === "secret") { queue(text, thread, images, body.idem, true); flush(); }
		else { putBack(text, thread, images); notify((r.body && r.body.error) || "not sent"); }
	}).catch(function () { queue(text, thread, images, body.idem); lost("the message didn't reach brij"); });
	S.inflight[key] = p;
	p.then(function () { if (S.inflight[key] === p) delete S.inflight[key]; });
}
// Send sends at once, to the tab on show's thread, and the keyboard stays in the box (for Esc, or the next tab's draft).
$("composer").addEventListener("submit", function (ev) { ev.preventDefault(); sendText($("text"), S.replyTo, true); $("text").focus({ preventScroll: true }); });
// Commands (the pilot's quick actions, typed in the chat box as /katy:<name>, kept as katy.commands): the pilot doc's
// meta.katy.commands, from brij's state. Typing "/" (up to "/katy:<name>") in the composer lists the matching
// /katy:<name>, each with its instruction; arrows move, Tab or Enter (or a click) picks it, and Enter on a whole one
// sends it (brij attaches the instruction). An unknown /katy: name is refused inline.
var CMD = { at: 0, err: "", shut: null };
function commands() { return (S.brij && S.brij.commands) || []; }
function cmdKnown(text) {
	var m = /^\/katy:(\S*)$/.exec(text);
	return !m || commands().some(function (c) { return c.name === m[1]; });
}
// The commands "/…" in the composer could become, or null when it isn't one being typed.
function cmdMatches(v) {
	var p = "/katy:";
	if (!/^\/\S*$/.test(v) || !(p.indexOf(v) === 0 || v.indexOf(p) === 0)) return null;
	return commands().filter(function (c) { return v.length <= p.length || (p + c.name).indexOf(v) === 0; });
}
function renderCmds() {
	var box = $("cmds");
	var v = $("text").value;
	// Commands start a new thread: only the base tab lists them.
	var list = !S.replyTo && document.activeElement === $("text") && CMD.shut !== v ? cmdMatches(v) : null;
	box.textContent = "";
	if (CMD.err) {
		box.appendChild(el("div", "err", CMD.err));
		box.hidden = false;
		return;
	}
	if (!list || !commands().length) { box.hidden = true; return; }
	if (!list.length) { box.appendChild(el("div", "err", "No command matches " + v)); box.hidden = false; return; }
	if (CMD.at >= list.length) CMD.at = 0;
	list.forEach(function (c, i) {
		var row = el("div", "cmd" + (i === CMD.at ? " on" : ""));
		row.setAttribute("role", "option");
		row.setAttribute("data-command", c.name);
		row.title = c.instruction;
		row.appendChild(el("b", "", "/katy:" + c.name));
		row.appendChild(el("span", "", c.instruction));
		row.onmousedown = function (ev) { ev.preventDefault(); };
		row.onclick = function () { pickCmd(c.name); };
		box.appendChild(row);
	});
	box.hidden = false;
}
function pickCmd(name) {
	$("text").value = "/katy:" + name;
	grow($("text"));
	saveDraft("main", $("text").value);
	CMD.err = "";
	$("text").focus();
	renderCmds();
}
$("text").addEventListener("keydown", function (ev) {
	var list = $("cmds").hidden ? null : cmdMatches($("text").value);
	if (!list || !list.length) return;
	var sel = list[Math.min(CMD.at, list.length - 1)];
	if (ev.key === "ArrowDown" || ev.key === "ArrowUp") { ev.preventDefault(); CMD.at = (CMD.at + (ev.key === "ArrowDown" ? 1 : list.length - 1)) % list.length; renderCmds(); }
	else if (ev.key === "Tab" && !ev.shiftKey) { ev.preventDefault(); pickCmd(sel.name); }
	else if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing && $("text").value !== "/katy:" + sel.name) { ev.preventDefault(); ev.stopImmediatePropagation(); pickCmd(sel.name); }
	else if (ev.key === "Escape") { ev.preventDefault(); ev.stopImmediatePropagation(); CMD.shut = $("text").value; renderCmds(); }
	else if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) { CMD.shut = $("text").value; renderCmds(); }
});
$("text").addEventListener("input", function () { CMD.at = 0; CMD.err = ""; CMD.shut = null; renderCmds(); });
$("text").addEventListener("focus", renderCmds);
$("text").addEventListener("blur", function () { CMD.err = ""; renderCmds(); });
$("text").addEventListener("keydown", function (ev) {
	if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); sendText($("text"), S.replyTo, false, ev.repeat); }
	// A held Esc (key repeat) does nothing more: one press, one step, so holding it to stop a countdown never goes on to
	// clear the draft or close the tab.
	if (ev.key === "Escape" && (ev.repeat || composerEsc())) ev.preventDefault();
});
$("text").addEventListener("input", function () { S.lastReply = null; saveDraft(boxKey(S.replyTo), $("text").value); grow($("text")); typing(); });
// The composer opens on its base tab, the reply tabs a reload kept in its strip.
showTab(null);
// The cap follows the window: a resize (or a phone's keyboard) re-fits the box, and More below follows the view.
window.addEventListener("resize", function () { grow($("text")); syncBelow(); });
acceptImages($("text"), $("composer"), function () { return boxKey(S.replyTo); });
// The search box: typing filters the threads after a short pause (not mid-composition); Esc clears it (and, empty, leaves it); "/" anywhere but a box
// jumps to it, its text selected.
$("tsearch").addEventListener("input", function (ev) { if (ev && ev.isComposing) return; searchSoon($("tsearch").value); });
$("tsearch").addEventListener("compositionend", function () { searchSoon($("tsearch").value); });
$("tsearch").addEventListener("keydown", function (ev) {
	if (ev.key !== "Escape" || ev.isComposing) return;
	ev.preventDefault();
	ev.stopPropagation();
	if ($("tsearch").value) { $("tsearch").value = ""; searchNow(""); }
	else $("tsearch").blur();
});
document.addEventListener("keydown", function (ev) {
	var t = ev.target && ev.target.tagName;
	if (ev.key === "/" && t !== "TEXTAREA" && t !== "INPUT" && t !== "SELECT" && !(ev.target && ev.target.isContentEditable) && !ev.ctrlKey && !ev.metaKey && !ev.altKey) { ev.preventDefault(); $("tsearch").focus(); $("tsearch").select(); }
});
function up() {
	S.lastPing = Date.now();
	if (!connected()) { S.conn = "connected"; S.attempt = 0; S.why = ""; S.authLost = false; flush(); }
}
function connect() {
	if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
	if (es) { es.close(); es = null; }
	if (S.conn !== "disconnected") S.conn = "connecting";
	var src = new EventSource("/api/events?ping=slow");
	es = src;
	src.onopen = function () { if (es === src) { up(); renderHeader(); } };
	src.addEventListener("state", function (ev) { if (es !== src) return; S.brij = JSON.parse(ev.data).brij; up(); liveRender(); });
	src.addEventListener("messages", function (ev) { if (es !== src) return; var d = JSON.parse(ev.data); var before = {}; threadList().forEach(function (t) { before[t.id] = t.state; }); S.messages = d.messages; if (!heardWords) announceNew(); S.threads = d.threads || {}; S.newByEffort = d.newByEffort || {}; S.lastAck = d.lastAck; S.decisions = d.decisions || []; sessionClosed(before); up(); liveRender(); showClosed(); });
	src.addEventListener("approvals", function (ev) { if (es !== src) return; var d = JSON.parse(ev.data); S.approvals = d.approvals || []; S.approvalReview = d.approvalReview === true; up(); renderApprovals(); cardsArrived(S.approvals); liveFeed(); if (d.note) toast(d.note, "error"); });
	// Katy's roster changed (nosedive-brij#169): /katy, when the left frame shows it, redraws its pool from it in place.
	src.addEventListener("roster", function (ev) {
		if (es !== src) return;
		up();
		var w = null;
		try { w = $("left").contentWindow; if (!w || w.location.pathname !== "/katy" || typeof w.brijRoster !== "function") return; } catch (e) { return; }
		try { w.brijRoster(JSON.parse(ev.data).html); } catch (e) {}
	});
	// katydid's jobs changed (jobs.ts): /katy, when the left frame shows it, redraws its Jobs from it in place.
	src.addEventListener("jobs", function (ev) {
		if (es !== src) return;
		up();
		var w = null;
		try { w = $("left").contentWindow; if (!w || w.location.pathname !== "/katy" || typeof w.brijJobs !== "function") return; } catch (e) { return; }
		try { w.brijJobs(JSON.parse(ev.data).html); } catch (e) {}
	});
	// Who Katy thinks with changed (provider.ts): /katy, when the left frame shows it, redraws its Provider section.
	src.addEventListener("provider", function (ev) {
		if (es !== src) return;
		up();
		var w = null;
		try { w = $("left").contentWindow; if (!w || w.location.pathname !== "/katy" || typeof w.brijProvider !== "function") return; } catch (e) { return; }
		try { w.brijProvider(JSON.parse(ev.data).html); } catch (e) {}
	});
	src.addEventListener("ping", function () { if (es !== src) return; up(); renderHeader(); });
	src.addEventListener("bye", function (ev) {
		if (es !== src) return;
		var why = "";
		try { why = JSON.parse(ev.data).why || ""; } catch (e) {}
		lost("brij stopped" + (why ? " (" + why + ")" : ""));
	});
	src.onerror = function () { if (es === src) lost(""); };
}
// Lost brij: close, say so, and try again with backoff (1, 2, 4, 8, then every 15 s).
function lost(why) {
	if (es) { es.close(); es = null; }
	S.approvals = [];
	renderApprovals();
	if (why) S.why = why;
	if (retryTimer) { renderHeader(); return; }
	S.conn = "disconnected";
	S.attempt += 1;
	var wait = Math.min(15000, 1000 * Math.pow(2, Math.min(S.attempt - 1, 4)));
	S.nextAt = Date.now() + wait;
	fetch("/api/state", { cache: "no-store" }).then(function (r) { S.authLost = r.status === 401; renderHeader(); }).catch(function () {});
	retryTimer = setTimeout(function () { retryTimer = null; connect(); }, wait);
	renderHeader();
}
function retryNow() {
	if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
	connect();
}
setInterval(function () {
	if (connected() && Date.now() - S.lastPing > 50000) lost("no word from brij for 50 s");
	if (!connected()) renderHeader();
	if (S.approvals.length) renderApprovals();
	if (S.messages.some(function (m) { return m.state === "held" || m.state === "sent" || m.state === "queued"; })) liveFeed();
	else if (Object.keys(kept).some(function (id) { return !kept[id].shown && Date.now() - kept[id].since >= KEPT_MS; })) liveFeed();
}, 1000);
window.addEventListener("online", retryNow);
$("connretry").onclick = retryNow;
$("feed").addEventListener("scroll", feedScrolled, { passive: true });
$("newbelow").onclick = toNewest;
render();
connect();
// brij's copy of this device's UI state fills in what this browser lost (a cleared browser): never over what it has.
fetch("/api/ui?device=" + encodeURIComponent(DEVICE), { cache: "no-store" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (ui) {
	if (!ui) return;
	var l = ui.layout || {};
	try {
		if (l.panelWidth && !localStorage.getItem(WIDTH_KEY)) { localStorage.setItem(WIDTH_KEY, String(l.panelWidth)); document.body.style.setProperty("--panel-w", l.panelWidth + "px"); }
		if (l.left && !localStorage.getItem(LEFT_KEY) && l.left !== "/katy") showLeft(l.left);
		Object.keys(ui.drafts || {}).forEach(function (k) { if (!localStorage.getItem(draftKey(k))) localStorage.setItem(draftKey(k), ui.drafts[k]); });
	} catch (e) {}
	if (!$("text").value && ui.drafts && ui.drafts.main) { $("text").value = ui.drafts.main; grow($("text")); }
	Fold.restore(l, ui.seen);
	liveFeed();
}).catch(function () {});
`;

/** The page, its script carrying the response's CSP nonce. */
export function page(nonce: string, approverKey = "", meta: { boot?: string; version?: string; hero?: string; heroName?: string } = {}): string {
	// The header's hero name: brij's state keeps it current; this is the first paint's.
	const heroName = meta.heroName || "hero";
	const heroTip = `The hero: ${heroName}. Opens /hero`;
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Brij</title>
<style>${CSS}${TOAST_CSS}${DIALOG_CSS}</style>
</head>
<body>
<div id="connstrip" role="alert" data-testid="conn-strip" hidden><span id="conntext"><b id="connmsg"></b><span id="conndetail" aria-live="off"></span></span><button type="button" id="connretry" data-testid="conn-retry">Retry now</button></div>
<header id="bar"><div id="hl" class="hside"><button type="button" id="home" data-testid="home" aria-label="Brij home" title="Home: where things stand"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M3 10.5V6.8Q12 1.6 21 6.8v3.7Q12 6.2 3 10.5Z"/><path d="M1.8 19.5Q12 12.2 22.2 19.5"/><path d="M9.2 21.5v-5.2a2.8 2.8 0 0 1 5.6 0v5.2"/></svg><span class="brand">Brij</span></button><span class="sep" aria-hidden="true">\u00b7</span><a id="heroname" data-testid="hero-name" href="/hero" title="${esc(heroTip)}">${esc(heroName)}</a></div><a id="dashtitle" data-testid="dash-title"></a><div id="hr" class="hside"><span id="conn" class="conn">connecting...</span><button type="button" id="presencenow" class="glyph" data-testid="presence-now" hidden></button><span id="focuswrap" class="focuswrap" hidden><button type="button" id="focus" data-testid="focus" aria-haspopup="dialog" aria-expanded="false" aria-controls="focuspop"><svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true" focusable="false"><circle cx="8" cy="8" r="5"/><circle cx="8" cy="8" r="1.6" fill="currentColor" stroke="none"/><path d="M8 .8v2.6M8 12.6v2.6M.8 8h2.6M12.6 8h2.6"/></svg><span class="helper" id="focushelp" data-testid="focus-helper" aria-hidden="true" hidden>\u{1F91D}</span><span class="fname" id="focusname"></span></button><div id="focuspop" class="focuspop" role="dialog" aria-label="Katy's focus: the main checkout, and Focus on" data-testid="focus-pop" hidden></div></span><button type="button" class="glyph" id="leftkaty" data-testid="left-katy" title="Katy: connecting..." aria-label="Katy (connecting...)"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg><span class="dot" id="session" data-testid="katy-status"></span></button></div></header>
<div id="banner" role="status"></div>
<div id="body">
<main id="main" aria-label="View">
<form id="leftbar" data-testid="left-bar"><button type="button" id="leftclose" data-testid="left-close" title="Back to the chat">Close</button><a id="lefthero" data-testid="left-hero" href="/hero" title="${esc(heroTip)}">${esc(heroName)}</a><a id="leftdash" data-testid="left-dash"></a><button type="button" id="leftback" data-testid="left-back" title="Back: what this frame showed before" aria-label="Back" disabled>\u2190</button><input id="lefturl" data-testid="left-url" aria-label="URL shown on the left" spellcheck="false"><button type="submit" data-testid="left-go">Go</button><a id="leftopen" class="glyph" data-testid="left-open" target="_blank" rel="noopener noreferrer" title="Open in a new tab" aria-label="Open in a new tab"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><path d="M15 3h6v6"/><path d="M10 14 21 3"/></svg></a></form>
<div id="leftload" class="leftload" data-testid="left-loading-bar" hidden><span></span></div>
<div id="leftwait" data-testid="left-wait" hidden><p>Loading <code id="leftwaiturl"></code>…</p></div>
<span id="leftsay" class="sr" role="status" aria-live="polite" data-testid="left-say"></span>
<iframe id="left" data-testid="left-frame" title="View" referrerpolicy="no-referrer"></iframe>
<details id="leftcontext" data-testid="pane-context" hidden></details>
</main>
<div id="grip" role="separator" aria-orientation="vertical" aria-label="Resize the chat (double-click resets)" title="Drag to resize the chat; double-click resets"></div>
<aside id="panel" aria-labelledby="comms-title">
<div id="commshead" data-testid="comms-head"><h2 id="comms-title">Comms <span class="with">with katy</span></h2><span class="tsearch" role="search"><input type="search" id="tsearch" data-testid="thread-search" placeholder="Search threads (/)" aria-label="Search threads: titles, messages and Decide options" title="Filter the threads to those whose title, messages or Decide options contain this (/ to jump here, Esc to clear)" autocomplete="off" spellcheck="false"><span id="tsearchn" data-testid="search-count" aria-live="polite" hidden></span></span><button type="button" id="sweep" class="sweep" data-testid="sweep" disabled title="Sweep: Katy isn't serving the chat yet" aria-label="Sweep"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M21 3l-8.5 8.5"/><path d="M10 10l4 4-2.6 2.6a4.6 4.6 0 0 1-6.5 0l-1.5-1.5a4.6 4.6 0 0 1 0-6.5z"/><path d="M3.4 15.6 1.5 17.5M6 18.2 4.6 21M8.6 19.5 8 22.5"/></svg><span>Sweep</span></button></div>
<div id="approvals" aria-live="assertive"></div>
<div id="efforts" role="toolbar" aria-label="Efforts" data-testid="efforts" hidden></div>
<div id="views" role="toolbar" aria-label="Threads"></div>
<div id="viewsnote" data-testid="views-note"></div>
<div id="announce" class="sr" role="status" aria-live="polite" data-testid="announce"></div>
<div id="feed"></div>
<form id="composer"><div class="box"><button type="button" id="newbelow" class="newbelow" data-testid="new-below" title="More below: go to the newest" aria-label="More below: go to the newest" hidden>More below <span aria-hidden="true">&#8595;</span></button><div class="newin" id="newin" data-testid="new-thread-in" aria-live="polite" hidden></div><div class="cmds" id="cmds" role="listbox" aria-label="Commands" data-testid="commands" hidden></div><div class="tabs" id="tabs" role="tablist" aria-label="Composer tabs" data-testid="composer-tabs" hidden></div><div class="attach" id="attach"></div><textarea id="text" rows="2" placeholder="New thread: Enter sends, Shift+Enter for a new line" title="Enter sends after a 10 s countdown (Enter again or Send sends it now, Esc stops it to edit); the Send button sends at once. Shift+Enter adds a line. Paste or drop a screenshot to attach it." autofocus></textarea><div class="cool" id="cool" aria-live="polite"></div></div><button class="primary" id="send" type="submit" title="Send now, no countdown">Send</button></form>
</aside>
</div>
<div id="toasts" data-testid="toasts"></div>
<script nonce="${nonce}">var APPROVER = ${JSON.stringify(approverKey)};var BOOT = ${JSON.stringify(meta.boot ?? "")};var VERSION = ${JSON.stringify(meta.version ?? "")};var HERO = ${JSON.stringify(meta.hero ?? "").replace(/</g, "\\u003c")};var SWEEP_MAX = ${SWEEP_MAX};var PARKED_SWEEP_WEIGHT = ${PARKED_SWEEP_WEIGHT};var TITLE_MAX = ${TITLE_MAX};${RICH}${FEAT_LINE}${THREAD_NAME}${THREAD_SEARCH}${TOAST}${DIALOG}${JS}</script>
</body>
</html>
`;
}

const KATY_CSS = String.raw`
:root{--bg:#f7f7f5;--panel:#fff;--ink:#1d1f23;--mute:#666b75;--line:#e3e3df;--busy:#1f7a3d;--accent:#2563eb;--bad:#c53030;--warn:#8a5a00;--on:#fff;--ok:#17703d;--rest:#6b46c1;color-scheme:light}
@media (prefers-color-scheme:dark){:root{--bg:#111316;--panel:#191c21;--ink:#e4e6ea;--mute:#9aa1ad;--line:#2a2e35;--busy:#4cc07a;--accent:#7aa7ff;--bad:#f06a6a;--warn:#e0a640;--on:#111316;--ok:#3fbf73;--rest:#b197fc;color-scheme:dark}}
body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.45 system-ui,-apple-system,Segoe UI,sans-serif}
#top{padding:10px 16px;border-bottom:1px solid var(--line);background:var(--panel)}#top h1{font-size:15px;margin:0}#top p{margin:4px 0 0;font-size:13px;overflow-wrap:anywhere}#top .st{font-size:12px;border-radius:9px;padding:0 7px;border:1px solid var(--line);color:var(--mute)}#top .st.listening{color:var(--on);background:var(--busy);border-color:var(--busy)}#top .st.busy{color:var(--on);background:var(--warn);border-color:var(--warn)}#top .st.stale{color:var(--on);background:var(--bad);border-color:var(--bad)}
section{padding:10px 16px}.mute{color:var(--mute)}a{color:var(--accent)}
.agents{list-style:none;margin:0;padding:0;display:grid;gap:8px}
.agent{background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:8px 12px}
.agent .head{display:flex;flex-wrap:wrap;gap:8px;align-items:baseline}.agent .name{font-weight:600}
.agent .st{font-size:12px;border-radius:9px;padding:0 7px;border:1px solid var(--line);color:var(--mute)}.agent .st.blocked{border-color:var(--warn);color:var(--warn)}
.agent.busy .st{color:var(--on);background:var(--busy);border-color:var(--busy)}
.agent.busy .st.waiting{min-width:0;max-width:100%;overflow-wrap:anywhere;color:var(--ink);background:none;border-style:dashed}.agent .st.waiting .age,.agent .note .age{white-space:nowrap}
.agent .when{margin-left:auto;font-size:12px;color:var(--mute)}
.agent dl{display:grid;grid-template-columns:max-content 1fr;gap:2px 10px;margin:6px 0 0;font-size:13px}
.agent dt{color:var(--mute)}.agent dd{margin:0;overflow-wrap:anywhere}.agent code{font-size:12px}
.hire{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:0 0 10px}.hire label{font-weight:600}
.hire input{flex:1 1 12em;min-width:0;max-width:20em;padding:4px 8px;border-radius:6px;border:1px solid var(--line);background:var(--bg);color:var(--ink);font:13px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
button{font:inherit;font-size:13px;padding:3px 12px;border-radius:7px;border:1px solid var(--line);background:var(--panel);color:var(--ink);cursor:pointer}button:hover{border-color:var(--accent)}button:disabled{opacity:.5;cursor:default}
button.fire{margin-left:8px;padding:0 10px;font-size:12px;color:var(--bad);border-color:var(--bad)}@media (pointer:coarse){button.fire,.hire button{min-height:32px;min-width:44px}}
.hire .say{flex-basis:100%;font-size:12.5px}.hire .say.err{color:var(--bad)}.hire .say:empty{display:none}
.full{margin:0 0 10px;padding:6px 10px;border:1px solid var(--warn);border-left-width:4px;border-radius:6px;color:var(--warn);font-size:13px}
.find{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:0 0 10px}.find .say{flex-basis:100%;font-size:12.5px}.find .say.err{color:var(--bad)}.find .say:empty{display:none}@media (pointer:coarse){.find button{min-height:32px}}
.agent{min-width:0}.agent .name{white-space:nowrap}.task{margin:6px 0 0;font-size:13px;min-width:0}.task summary{cursor:pointer;display:list-item;border-radius:4px}.task .ttl{font-weight:600}
.task .brief{display:block;margin-left:1.1em;color:var(--mute);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.task[open] .brief{white-space:normal;overflow-wrap:anywhere}
.task .more{margin:2px 0 0 1.1em;font-size:12px}.note{margin:4px 0 0;font-size:12.5px;font-style:italic}
section h2{font-size:14px;margin:0 0 8px}.brains{list-style:none;margin:0;padding:0;display:grid;gap:6px}
.brain a{display:flex;flex-wrap:wrap;gap:4px 8px;align-items:baseline;background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:7px 12px;color:var(--ink);text-decoration:none;min-height:24px}
.brain a:hover{border-color:var(--accent)}.brain .name{font-weight:600;overflow-wrap:anywhere}.brain .when{margin-left:auto;font-size:12px;color:var(--mute)}
.brain .tag{font-size:12px;border-radius:9px;padding:0 7px;border:1px solid var(--line);color:var(--mute)}.brain .tag.current{color:var(--on);background:var(--busy);border-color:var(--busy)}.brain .tag.orphaned{color:var(--warn);border-color:var(--warn)}.brain .tag.leftover{color:var(--mute);border-style:dashed}
@media (pointer:coarse){.brain a{min-height:44px;align-items:center}}
section .lead{margin:-4px 0 8px;font-size:12.5px}
.watch{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:0 0 10px}.watch label{font-weight:600;flex-basis:100%}
.watch input,.watch select{min-width:0;padding:4px 8px;border-radius:6px;border:1px solid var(--line);background:var(--bg);color:var(--ink);font:13px system-ui,-apple-system,Segoe UI,sans-serif}
.watch input{flex:2 1 16em}.watch select{flex:1 1 10em;max-width:100%}
.watch .say{flex-basis:100%;font-size:12.5px}.watch .say.err{color:var(--bad)}.watch .say:empty{display:none}
@media (pointer:coarse){.watch input,.watch select,.watch button{min-height:44px}}
.wait{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:0 0 10px}.wait input{width:6em;padding:4px 8px;border-radius:6px;border:1px solid var(--line);background:var(--bg);color:var(--ink);font:13px system-ui,-apple-system,Segoe UI,sans-serif}.wait p{flex-basis:100%;margin:0}
.wait .say{font-size:12.5px}.wait .say.err{color:var(--bad)}.wait .say:empty{display:none}
@media (pointer:coarse){.wait input,.wait button,#soundtest,#notifyask{min-height:44px}}
.watches{list-style:none;margin:0;padding:0;display:grid;gap:8px}
.watchrow{background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:8px 12px;min-width:0}
.watchrow .head{display:flex;flex-wrap:wrap;gap:4px 8px;align-items:baseline}.watchrow .name{font-weight:600;overflow-wrap:anywhere}
.watchrow .tag{font-size:12px;border-radius:9px;padding:0 7px;border:1px solid var(--line);color:var(--mute)}.watchrow button.fire{margin-left:auto}
.watchrow dl{display:grid;grid-template-columns:max-content 1fr;gap:2px 10px;margin:6px 0 0;font-size:13px}
.watchrow dt{color:var(--mute)}.watchrow dd{margin:0;overflow-wrap:anywhere;min-width:0}.watchrow dd.err{color:var(--bad)}
@media (pointer:coarse){.watchrow button.fire{min-height:44px;min-width:44px}}
.doc{display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap}
button.copy{display:inline-grid;place-items:center;padding:0;width:24px;height:24px;color:var(--mute);border-radius:5px}button.copy:hover{color:var(--accent)}
button.copy .ok{display:none;color:var(--busy);font-size:13px;line-height:1}button.copy.done svg{display:none}button.copy.done .ok{display:block}
@media (pointer:coarse){button.copy{width:44px;height:44px}}
button:focus-visible,summary:focus-visible,a:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
[hidden]{display:none!important}
#presencerow{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center;margin-top:8px}#presencerow .lbl{font-size:13px;font-weight:600}#presencerow #presence{margin-left:0}#presencerow #presence button{font-size:13px;padding:4px 12px}#presencerow .say{flex-basis:100%;font-size:13px}
${PRESENCE_CSS}`;

/** How often `/katy` reloads itself while shown: each load reads katy:agents and katy:status (the latter costly). */
export const KATY_RELOAD_MS = 60_000;
/** How often `/katy` moves on its waiting chips' and stale notes' ages while shown, between reloads and roster draws. */
export const KATY_AGE_TICK_MS = 15_000;
// /katy's script: Hire and Fire through brij's page (the frame's parent, same origin), and the reload while shown; a
// doc's copy button, an expanded task kept open across reloads, and the pool redrawn in place when brij's page hands it
// a new one (brijRoster, from brij's `roster` event).
export const KATY_JS = String.raw`
(function () {
	var copySay = document.getElementById("copysay");
	function wireCopy(root) { root.querySelectorAll("[data-copy]").forEach(function (b) {
		b.addEventListener("click", function () {
			var id = b.getAttribute("data-copy"), kind = b.getAttribute("data-kind") || "doc";
			function ok() { b.classList.add("done"); if (copySay) copySay.textContent = "Copied the " + kind + " quid"; setTimeout(function () { b.classList.remove("done"); }, 1500); }
			function fallback() {
				var t = document.createElement("textarea");
				t.value = id; t.setAttribute("readonly", ""); t.style.position = "fixed"; t.style.opacity = "0";
				document.body.appendChild(t); t.select();
				var done = false;
				try { done = document.execCommand("copy"); } catch (e) {}
				document.body.removeChild(t); b.focus();
				if (done) ok(); else if (copySay) copySay.textContent = "Couldn't copy: the quid is " + id;
			}
			if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(id).then(ok, fallback); else fallback();
		});
	}); }
	wireCopy(document);
	var OPEN = "brij.katy.open";
	// An expanded task stays open across reloads and pool redraws: the names open are kept in this tab.
	function wireTasks(root) {
		var opened = [];
		try { opened = JSON.parse(sessionStorage.getItem(OPEN) || "[]"); } catch (e) {}
		root.querySelectorAll("details[data-task]").forEach(function (d) {
			var name = d.getAttribute("data-task");
			if (opened.indexOf(name) >= 0) d.open = true;
			d.addEventListener("toggle", function () {
				var now = [];
				try { now = JSON.parse(sessionStorage.getItem(OPEN) || "[]"); } catch (e) {}
				now = now.filter(function (n) { return n !== name; });
				if (d.open) now.push(name);
				try { sessionStorage.setItem(OPEN, JSON.stringify(now)); } catch (e) {}
			});
		});
	}
	wireTasks(document);
	var host = null;
	var framed = false;
	try { framed = window.parent !== window && window.parent.location.origin === location.origin; if (framed && typeof window.parent.brijHire === "function") host = window.parent; } catch (e) {}
	// The pilot's presence (Ship, Tidy, Rest): brij's page draws its switch into this box, live, and sets it with its
	// approver key (brijPresenceMount); standalone, or under a page older than this view, the row stays hidden.
	var prow = document.getElementById("presencerow");
	if (prow && host && typeof host.brijPresenceMount === "function") { prow.hidden = false; host.brijPresenceMount(document.getElementById("presence")); }
	// A watch's katy thread (brij#157) opens in brij's chat, as /brij's Decides do; standalone, its link opens brij.
	if (typeof document.addEventListener === "function") document.addEventListener("click", function (ev) {
		var a = ev.target && ev.target.closest ? ev.target.closest("a[data-thread]") : null;
		if (!a || !framed || ev.button !== 0 || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
		var opener = null;
		try { opener = window.parent.brijOpenThread; } catch (e) {}
		if (typeof opener !== "function") return;
		ev.preventDefault();
		opener(a.getAttribute("data-thread"));
	});
	// The pool's controls (Find work, Hire, Fire): found and wired on load, and again each time the pool is redrawn.
	var form, input, say, fires, find, findSay;
	// One key per page load: a second ask from this page is the same request, never a second thread.
	var findIdem = "fw" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
	// Katy asked to find work from this page load: Find work stays off until it reloads, a pool redraw too.
	var findAsked = false;
	var busy = false;
	var asking = false;
	// PR watches (nosedive-katy#247): add and drop through brij's page too (brijWatchPr, brijUnwatchPr).
	var wform = document.getElementById("watchform");
	var wurl = document.getElementById("watchurl");
	var wthread = document.getElementById("watchthread");
	var wsay = document.getElementById("watchsay");
	var drops = document.querySelectorAll("[data-drop]");
	function wirePool() {
		form = document.getElementById("hire");
		input = document.getElementById("hirename");
		say = document.getElementById("hiresay");
		fires = document.querySelectorAll("[data-fire]");
		find = document.getElementById("findwork");
		findSay = document.getElementById("findsay");
		if (find && findAsked) find.disabled = true;
		// Find work for idle agents asks through brij's page too (brijFindWork, which sends the Focus chip's effort).
		if (find && !find.disabled && !(host && typeof host.brijFindWork === "function")) {
			find.disabled = true;
			find.setAttribute("data-off", "");
			find.title = framed ? "Reload brij to ask Katy from here: its page is older than this view" : "Open this in brij's left frame to ask Katy for work";
			if (find.parentNode) find.parentNode.title = find.title;
		}
		if (!host) {
			if (form) form.hidden = true;
			fires.forEach(function (b) { b.hidden = true; });
			var lone = document.getElementById("standalone");
			if (lone) { lone.hidden = false; if (framed) lone.textContent = "Reload brij to hire or fire here: its page is older than this view."; }
			return;
		}
		if (find) find.addEventListener("click", function () {
			if (find.disabled) return;
			start();
			host.brijFindWork(findIdem).then(function (r) {
				busy = false;
				if (r && r.ok) findAsked = true;
				// Asked: the button stays off until the page reloads, so a repeat click can't open a second thread.
				actions().forEach(function (b) { if (b.getAttribute("data-off") === null && !(b === find && r && r.ok)) b.disabled = false; });
				if (!findSay) return;
				findSay.className = r && r.ok ? "say" : "say err";
				findSay.textContent = r && r.ok ? (r.auto ? "Katy is starting low-risk work in " : "Asked Katy to find work in ") + (r.effort === "hero" || r.effort === "main" ? "the hero" : "the " + r.effort + " effort") + (r.auto ? " itself (Tidy): each start is noted in the thread now open in the chat." : ": Katy answers in the thread now open in the chat.") : (r && r.error) || "brij isn't answering";
			}, function () {
				busy = false;
				actions().forEach(function (b) { if (b.getAttribute("data-off") === null) b.disabled = false; });
				if (findSay) { findSay.className = "say err"; findSay.textContent = "brij isn't answering"; }
			});
		});
		if (form) form.addEventListener("submit", function (ev) {
			ev.preventDefault();
			var name = input.value.trim().toLowerCase();
			if (name && !new RegExp(input.getAttribute("pattern")).test(name)) { if (say) { say.className = "say err"; say.textContent = "A name is first-last, like ada-voss: lowercase letters and digits, joined by dashes."; } return; }
			start();
			host.brijHire(name).then(done, function () { done(null); });
		});
		fires.forEach(function (b) {
			b.addEventListener("click", function () {
				var name = b.getAttribute("data-fire");
				// While the pilot reads the question the frame never reloads under it (idle): a native confirm paused the timer too.
				asking = true;
				askPilot({ title: "Fire " + name + "?", text: "It leaves katy's roster, so katy runs one subagent fewer at once. Hire it again any time.", yes: "Fire", danger: true }).then(function (yes) {
					asking = false;
					if (!yes || busy) return;
					start();
					host.brijFire(name).then(done, function () { done(null); });
				});
			});
		});
	}
	function done(r) {
		busy = false;
		if (r && r.ok) { location.reload(); return; }
		if (say) { say.className = "say err"; say.textContent = (r && r.error) || "brij isn't answering"; }
		actions().forEach(function (b) { if (b.getAttribute("data-off") === null) b.disabled = false; });
	}
	// The buttons a request turns off and back on: all but the layout's own (a heading, ↑/↓, Reset layout), which only
	// the layout's script sets (nosedive-brij#192), so the ↑ at the top and the ↓ at the bottom stay off.
	function actions() { return Array.prototype.filter.call(document.querySelectorAll("button"), function (b) { return !/(^|\s)(disc|mv|lay)(\s|$)/.test(b.className || ""); }); }
	function start() {
		busy = true;
		if (say) { say.className = "say"; say.textContent = ""; }
		if (findSay) { findSay.className = "say"; findSay.textContent = ""; }
		actions().forEach(function (b) { b.disabled = true; });
	}
	wirePool();
	// Not while a pane is dragged (nosedive-brij#192).
	function dragging() { return Boolean(typeof document.querySelector === "function" && document.querySelector(".pane.dragging")); }
	// Not while the pilot types or has typed a name, a request runs, or katy's refusal or Find work's word is showing.
	function idle() { return !busy && !asking && !dragging() && !(waitIn && (document.activeElement === waitIn || waitIn.value !== waitIn.getAttribute("data-was"))) && !(waitSay && waitSay.textContent) && !(input && (document.activeElement === input || input.value !== input.defaultValue)) && !(say && say.textContent) && !(findSay && findSay.textContent) && !(wurl && (document.activeElement === wurl || wurl.value)) && !(wthread && (document.activeElement === wthread || wthread.selectedIndex > 0)) && !(wsay && wsay.textContent); }
	// Nor while no one can see it: the tab is hidden, or brij's page hides this frame (another view in it, the phone's
	// sheet closed). Each load asks katy for its status, which is costly, so a hidden frame asks nothing; a tick it
	// skipped reloads it as soon as its tab shows again.
	function shown() {
		if (document.visibilityState === "hidden") return false;
		try { var f = window.frameElement; if (f && typeof f.getClientRects === "function" && !f.getClientRects().length) return false; } catch (e) {}
		return true;
	}
	// A waiting chip's age and a stale note's (nosedive-brij#187) move on between roster draws and reloads (a reload
	// waits while the pilot types, and roster events may stop): counted as page.ts's shortAge counts, from data-since.
	function shortAge(iso, now) {
		var t = Date.parse(iso);
		if (!isFinite(t)) return "";
		var m = Math.max(0, Math.round((now - t) / 60000));
		return m < 1 ? "<1m" : m < 60 ? m + "m" : m < 2880 ? Math.round(m / 60) + "h" : Math.round(m / 1440) + "d";
	}
	// Only the age spans tickingAge draws (span[data-age]): another element with a data-since keeps its text.
	function tickAges() {
		var now = Date.now();
		document.querySelectorAll("span[data-age]").forEach(function (s) {
			var short = shortAge(s.getAttribute("data-since"), now);
			if (!short) return;
			var text = "· " + (s.getAttribute("data-age") === "note" ? (short === "<1m" ? "just now" : short + " ago") : short);
			if (s.textContent !== text) s.textContent = text;
		});
	}
	setInterval(function () { if (shown()) tickAges(); }, ${KATY_AGE_TICK_MS});
	var missed = false;
	setInterval(function () { if (!shown()) { missed = true; return; } if (idle()) location.reload(); }, ${KATY_RELOAD_MS});
	if (typeof document.addEventListener === "function") document.addEventListener("visibilitychange", function () { if (missed && shown() && idle()) location.reload(); });
	// A page older than this view has no brijWatchPr: the watches show, but add and drop wait for a reload.
	if (!host || typeof host.brijWatchPr !== "function") {
		if (wform) wform.hidden = true;
		drops.forEach(function (b) { b.hidden = true; });
	}
	// "Katy reviews approval cards" (nosedive-katy#292): switched through brij's page (brijApprovalReview), which holds
	// the approver key; standalone, or a page older than this view, it only shows the setting.
	// A setting's words in Preferences' summary (nosedive-brij#192), for when the pane is shut: its part's data-pref-sum,
	// then the section's data-sum from every part's, into the pane's heading.
	function prefSum(el, words) {
		var part = el && el.closest ? el.closest("[data-pref-sum]") : null;
		var sec = document.querySelector('[data-testid="katy-prefs"]');
		if (!part || !sec) return;
		part.setAttribute("data-pref-sum", words || "");
		var all = [];
		sec.querySelectorAll("[data-pref-sum]").forEach(function (p) { var w = p.getAttribute("data-pref-sum"); if (w) all.push(w); });
		sec.setAttribute("data-sum", all.join(" · ") || "none");
		if (typeof window.brijSum === "function") window.brijSum("prefs");
	}
	var rtoggle = document.getElementById("reviewtoggle");
	var rsay = document.getElementById("reviewsay");
	// The toggle comes disabled (nosedive-brij#192): Preferences may stream in before this script, and a click then would
	// switch the box without telling Katy. It turns on here, once its handler is in.
	if (rtoggle) {
		if (!host || typeof host.brijApprovalReview !== "function") {
			rtoggle.disabled = true;
			rtoggle.title = framed ? "Reload brij to switch this here: its page is older than this view" : "Open this in brij's left frame to switch it";
		} else rtoggle.addEventListener("change", function () {
			var want = rtoggle.checked;
			rtoggle.disabled = true;
			busy = true;
			host.brijApprovalReview(want).then(function (r) {
				busy = false;
				rtoggle.disabled = false;
				var on = r && r.ok ? r.on : !want;
				rtoggle.checked = on;
				if (rsay) rsay.textContent = rsay.getAttribute(on ? "data-on" : "data-off") || "";
				prefSum(rtoggle, rtoggle.getAttribute(on ? "data-sum-on" : "data-sum-off"));
			}, function () { busy = false; rtoggle.disabled = false; rtoggle.checked = !want; });
		});
		if (host && typeof host.brijApprovalReview === "function") rtoggle.disabled = false;
	}
	// "New approval cards" (nosedive-brij#180): the approve wait (katy-rpc 1.28.19), set through brij's page
	// (brijApproveWait), which holds the approver key; the sound on new cards, off by default, kept per pilot in this
	// browser by brij's page (brijCardSound), with Test sound; and whether this browser lets brij notify, with a button to
	// allow it (the only time brij asks). Standalone, or in a page older than this view, they only show.
	var waitForm = document.getElementById("waitform");
	var waitIn = document.getElementById("waitsecs");
	var waitSay = document.getElementById("waitsay");
	var waitSrc = waitForm && waitForm.querySelector('[data-testid="katy-wait-source"]');
	if (waitForm && waitIn) {
		if (!host || typeof host.brijApproveWait !== "function") {
			waitIn.disabled = true;
			waitForm.querySelector("button").disabled = true;
			waitIn.title = framed ? "Reload brij to set this here: its page is older than this view" : "Open this in brij's left frame to set it";
		} else waitForm.addEventListener("submit", function (ev) {
			ev.preventDefault();
			var secs = Number(waitIn.value);
			var min = Number(waitIn.getAttribute("min")), max = Number(waitIn.getAttribute("max"));
			if (!Number.isInteger(secs) || secs < min || secs > max) { if (waitSay) { waitSay.className = "say err"; waitSay.textContent = "A whole number of seconds from " + min + " to " + max + "."; } return; }
			busy = true;
			waitIn.disabled = true;
			host.brijApproveWait(secs).then(function (r) {
				busy = false;
				waitIn.disabled = false;
				if (r && r.ok) { waitIn.value = String(r.wait.seconds); waitIn.setAttribute("data-was", String(r.wait.seconds)); if (waitSrc) waitSrc.textContent = "(set here; " + min + " to " + max + ")"; prefSum(waitIn, "cards wait " + r.wait.seconds + " s"); if (waitSay) { waitSay.className = "say"; waitSay.textContent = ""; } }
				else if (waitSay) { waitSay.className = "say err"; waitSay.textContent = (r && r.error) || "brij isn't answering"; }
			}, function () { busy = false; waitIn.disabled = false; });
		});
	}
	var stoggle = document.getElementById("soundtoggle");
	var stest = document.getElementById("soundtest");
	if (stoggle && stest) {
		if (!host || typeof host.brijCardSound !== "function") {
			stoggle.disabled = true;
			stest.disabled = true;
			stoggle.title = framed ? "Reload brij to set this here: its page is older than this view" : "Open this in brij's left frame to set it";
		} else {
			var soundSum = function () { prefSum(stoggle, stoggle.checked ? "sound on" : "sound off"); };
			stoggle.checked = host.brijCardSound() === true;
			soundSum();
			stoggle.addEventListener("change", function () { stoggle.checked = host.brijCardSound(stoggle.checked) === true; soundSum(); });
			stest.addEventListener("click", function () { if (!host.brijCardChime()) stest.title = "This browser can't play it"; });
			// They come disabled, Test sound off to the request loops too (data-off): on once wired (nosedive-brij#192).
			stoggle.disabled = false;
			stest.disabled = false;
			stest.removeAttribute("data-off");
		}
	}
	var nsay = document.getElementById("notifysay");
	var nask = document.getElementById("notifyask");
	function notifyShow() {
		if (!nsay) return;
		var st = typeof Notification === "undefined" ? "unsupported" : Notification.permission;
		nsay.textContent = st === "granted" ? "Browser notifications for new cards: on, while brij isn't in front." : st === "denied" ? "Browser notifications for new cards: blocked in this browser's site settings." : st === "unsupported" ? "Browser notifications for new cards: this browser has none." : "Browser notifications for new cards: off until you allow them.";
		if (nask) nask.hidden = st !== "default";
		prefSum(nsay, st === "granted" ? "notifications on" : st === "denied" ? "notifications blocked" : st === "unsupported" ? "" : "notifications off");
	}
	notifyShow();
	if (nask) nask.addEventListener("click", function () {
		try {
			var p = Notification.requestPermission(notifyShow);
			if (p && typeof p.then === "function") p.then(notifyShow, notifyShow);
		} catch (e) { notifyShow(); }
	});
	// Katy's roster changed (nosedive-brij#169): brij's page hands over the pool section as brij drew it (its roster
	// event), and it replaces this one in place, no reload: the scroll, the tasks expanded, the focus and the words under
	// Hire and Find work stay. Not while a request runs, a question is open, or the pilot is in the Hire field or has typed
	// a name there: the newest pool waits, and is drawn once that ends.
	var nextPool = null;
	var poolWait = null;
	function typing() { return Boolean(input && (document.activeElement === input || input.value !== input.defaultValue)); }
	// Where the focus is in the pool, as a selector the redrawn pool has too (null: not in the pool, or nothing to find it by).
	function focusIn(root) {
		var a = document.activeElement;
		if (!a || !root.contains || !root.contains(a)) return null;
		if (a.id) return "#" + a.id;
		var q = function (v) { return typeof CSS !== "undefined" && CSS.escape ? CSS.escape(v) : String(v).replace(/["\\]/g, "\\$&"); };
		var attrs = ["data-fire", "data-copy"];
		for (var i = 0; i < attrs.length; i++) { var v = a.getAttribute(attrs[i]); if (v !== null) return "[" + attrs[i] + '="' + q(v) + '"]'; }
		var d = a.tagName === "SUMMARY" && a.parentNode && a.parentNode.getAttribute ? a.parentNode.getAttribute("data-task") : null;
		if (d !== null && d !== undefined) return 'details[data-task="' + q(d) + '"] > summary';
		var href = a.tagName === "A" ? a.getAttribute("href") : null;
		return href ? 'a[href="' + q(href) + '"]' : null;
	}
	function redrawPool() {
		poolWait = null;
		if (nextPool === null) return;
		if (busy || asking || typing()) { poolWait = setTimeout(redrawPool, 1000); return; }
		var old = document.querySelector('[data-testid="katy-pool"]');
		var t = document.createElement("template");
		t.innerHTML = nextPool;
		nextPool = null;
		var fresh = t.content.querySelector('[data-testid="katy-pool"]');
		if (!old || !old.parentNode || !fresh) return;
		var focus = focusIn(old);
		var words = [say, findSay].map(function (s) { return s && s.textContent ? { id: s.id, text: s.textContent, cls: s.className } : null; });
		var x = window.scrollX || 0, y = window.scrollY || 0;
		old.parentNode.replaceChild(fresh, old);
		wireCopy(fresh);
		wireTasks(fresh);
		wirePool();
		// Its summary into the Team pane's heading (nosedive-brij#192).
		if (typeof window.brijSum === "function") window.brijSum("pool");
		words.forEach(function (w) { var s = w && document.getElementById(w.id); if (s) { s.textContent = w.text; s.className = w.cls; } });
		var f = focus ? fresh.querySelector(focus) : null;
		if (f && typeof f.focus === "function") f.focus({ preventScroll: true });
		if (typeof window.scrollTo === "function") window.scrollTo(x, y);
	}
	window.brijRoster = function (html) {
		if (typeof html !== "string") return;
		nextPool = html;
		if (!poolWait) redrawPool();
	};
	// A roster event the streamed page kept before this script ran (katyShell's brijRoster): drawn now.
	var early = window.brijRosterEarly;
	window.brijRosterEarly = null;
	if (typeof early === "string") window.brijRoster(early);
	if (!host) return;
	if (typeof host.brijWatchPr !== "function") return;
	// A watch's add or drop: katy's refusal shows under the form; done, the frame reloads to list it as katy has it. Only
	// an add that went through clears the form: a Drop leaves a draft being typed as it is.
	// The PR watches' summary again from the rows left (nosedive-brij#192), worded as watchesSection words it, so a shut
	// pane never counts a watch the pilot dropped.
	function watchSum() {
		var slot = document.getElementById("slot-watches"), sec = slot && slot.querySelector("[data-sum]");
		if (!sec) return;
		var n = 0, replies = 0, failing = 0;
		sec.querySelectorAll("[data-watch]").forEach(function (w) { n++; replies += Number(w.getAttribute("data-replies")) || 0; if (w.getAttribute("data-failing") !== null) failing++; });
		sec.setAttribute("data-sum", !n ? "none" : n + " PR " + (n === 1 ? "thread" : "threads") + (replies ? ", " + replies + " " + (replies === 1 ? "reply" : "replies") : ""));
		if (failing) sec.setAttribute("data-hot", failing + " failing"); else sec.removeAttribute("data-hot");
		if (typeof window.brijSum === "function") window.brijSum("watches");
	}
	function watched(adding) {
		return function (r) {
			busy = false;
			if (r && r.ok) {
				if (adding) { if (wurl) wurl.value = ""; if (wthread) wthread.selectedIndex = 0; location.reload(); return; }
				var row = document.querySelector('[data-watch="' + r.dropped + '"]');
				if (row && row.parentNode) row.parentNode.removeChild(row);
				watchSum();
			} else if (wsay) { wsay.className = "say err"; wsay.textContent = (r && r.error) || "brij isn't answering, so it may or may not have reached Katy: check the list before trying again"; }
			actions().forEach(function (b) { if (b.getAttribute("data-off") === null) b.disabled = false; });
		};
	}
	if (wform) wform.addEventListener("submit", function (ev) {
		ev.preventDefault();
		var url = wurl ? wurl.value.trim() : "";
		var thread = wthread ? wthread.value : "";
		if (!/^https:\/\/\S+$/.test(url)) { if (wsay) { wsay.className = "say err"; wsay.textContent = "Paste a PR's or comment thread's https URL (GitHub or Azure DevOps)."; } return; }
		if (!thread) { if (wsay) { wsay.className = "say err"; wsay.textContent = "Pick the katy thread its replies go to."; } return; }
		start();
		if (wsay) { wsay.className = "say"; wsay.textContent = "Katy is reading the PR…"; }
		// New thread (katy-rpc 1.28.0) sends no thread: katy finds the PR's own or starts one.
		host.brijWatchPr(url, thread === "new" ? "" : thread).then(watched(true), function () { watched(true)(null); });
	});
	drops.forEach(function (b) {
		b.addEventListener("click", function () {
			asking = true;
			askPilot({ title: "Stop watching this PR thread?", text: "Katy hears no more of its replies.", yes: "Stop watching", danger: true }).then(function (yes) {
				asking = false;
				if (!yes || busy) return;
				start();
				var id = b.getAttribute("data-drop");
				host.brijUnwatchPr(id).then(function (r) { watched(false)(r && r.ok ? { ok: true, dropped: id } : r); }, function () { watched(false)(null); });
			});
		});
	});
})();
`;

const esc = (v: string) => v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
/**
 * How long since `iso`, from `now`, in one unit: minutes under an hour, hours under two days, else days, each rounded; null
 * when it doesn't parse. `ago` and `shortAge` both word it, so a chip and its row agree.
 */
function age(iso: string | null, now: number): { n: number; unit: "min" | "h" | "d" } | null {
	const t = iso ? Date.parse(iso) : NaN;
	if (!Number.isFinite(t)) return null;
	const m = Math.max(0, Math.round((now - t) / 60_000));
	return m < 60 ? { n: m, unit: "min" } : m < 48 * 60 ? { n: Math.round(m / 60), unit: "h" } : { n: Math.round(m / 1440), unit: "d" };
}
/** How long ago `iso` was, from `now`: "just now", "12 min ago", "3 h ago", "2 d ago" (the frame's clock may be elsewhere). */
export function ago(iso: string | null, now: number): string {
	const a = age(iso, now);
	return !a ? "" : a.n < 1 ? "just now" : `${a.n} ${a.unit} ago`;
}
/** katy's session as brij's state carries it (chat.ts katyView): its state, and who holds it. */
export type KatySession = { state: string; session?: string; harness?: string; host?: string; since?: string; mode?: string };
const SESSION_STATE: Record<string, string> = { listening: "listening", busy: "busy", stale: "stale", disconnected: "no session" };
/**
 * A feat or dive on an agent's card: its title, else its name, linked to brij's reader when brij can serve it; the quid
 * only behind a copy-to-clipboard button.
 */
function poolDoc(d: PoolDoc, kind: "feat" | "dive"): string {
	const label = d.title || d.name;
	const shown = !label
		? `<span class="mute" title="brij finds no ${kind} doc with this quid in this hero">not in this hero</span>`
		: d.href
			? `<a href="${esc(d.href)}" title="Open the ${kind}'s doc in the reader">${esc(label)}</a>`
			: `<span title="The doc is only in this agent's own clone, which brij's reader doesn't open">${esc(label)}</span>`;
	return `<span class="doc">${shown}<button type="button" class="copy" data-copy="${esc(d.id)}" data-kind="${kind}" data-testid="katy-copy" title="Copy the quid ${esc(d.id)}" aria-label="Copy ${kind} quid"><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M10.5 3.5v-.5a1.5 1.5 0 0 0-1.5-1.5H4A1.5 1.5 0 0 0 2.5 3v5A1.5 1.5 0 0 0 4 9.5h.5" fill="none" stroke="currentColor" stroke-width="1.4"/></svg><span class="ok" aria-hidden="true">✓</span></button></span>`;
}
/**
 * What a busy agent is on (what katy told it, and that more arrives as it reports): the task Katy gave it, its brief's
 * line clipped under it, the row expanding for the whole line, its type and start; and, until a worktree or PR lands,
 * a quiet note that details arrive as it reports back.
 */
function poolTask(a: PoolAgent, now: number, names: Record<string, string> = {}): string {
	if (!a.busy) return "";
	const t = a.task;
	if (t?.job) return jobTask(a.name, t, t.job, now, names);
	const started = t ? [t.type ? `${t.type} subagent` : "subagent", t.since ? `started by Katy ${ago(t.since, now)}` : "started by Katy"].join(", ") : "";
	const task = t
		? `<details class="task" data-task="${esc(a.name)}" data-testid="katy-task"><summary><span class="ttl">${esc(t.title)}</span>${t.brief ? `<span class="brief" data-testid="katy-brief">${esc(t.brief)}</span>` : ""}</summary><p class="more mute">${esc(started)}. Only this line of Katy's brief is kept; the rest stays between Katy and the agent.</p></details>`
		: "";
	const note = !a.worktree && !a.pr ? `<p class="note mute" data-testid="katy-note">${t ? "Details arrive as it reports back." : "Katy hasn't said what it's on: details arrive as it reports back."}</p>` : "";
	return task + note;
}
/**
 * A seat a katydid local job holds (katy-rpc 1.30.0): "job" and the job's title, its harness, how long it has run, and its
 * brij thread by the name the chat shows it, a link that opens it in the chat (`no thread` when it has none). No
 * "details arrive" note: a job reports through its thread and Katy's handoff, never katy:agent --worktree.
 */
function jobTask(name: string, t: PoolTask, job: PoolJob, now: number, names: Record<string, string>): string {
	const thread = job.thread
		? `<a href="/" data-thread="${esc(job.thread)}" data-testid="katy-seat-thread" title="Open in the chat (thread ${esc(job.thread)})">${esc(names[job.thread] ?? `thread ${job.thread.slice(0, 8)}`)}</a>`
		: `<span class="mute">no thread</span>`;
	const bits = [job.harness ? `<span class="hn">${esc(job.harness)}</span>` : "", t.since ? `<span class="mute">katydid job, started ${esc(ago(t.since, now))}</span>` : `<span class="mute">katydid job</span>`, thread].filter(Boolean).join(` <span aria-hidden="true">·</span> `);
	return `<div class="task" data-task="${esc(name)}" data-testid="katy-seat-job" data-job="${esc(job.id)}"><span class="ttl">${esc(t.title)}</span><p class="more">${bits}</p></div>`;
}
/** How long since `iso`, from `now`, short for a chip: "<1m", "4m", "3h", "2d" (or "" when it doesn't parse), as `ago` counts. */
export function shortAge(iso: string | null, now: number): string {
	const a = age(iso, now);
	return !a ? "" : a.n < 1 ? "<1m" : `${a.n}${a.unit === "min" ? "m" : a.unit}`;
}
/** A moment as "2026-12-18 22:36 UTC" (the frame's clock may be elsewhere), or "" when it doesn't parse. */
function utcText(iso: string): string {
	const t = Date.parse(iso);
	if (!Number.isFinite(t)) return "";
	const d = new Date(t).toISOString();
	return `${d.slice(0, 10)} ${d.slice(11, 16)} UTC`;
}
/** A moment as a `<time>` worded as `utcText` words it, or "" when it doesn't parse. */
function utcTime(iso: string): string {
	const text = utcText(iso);
	return text ? `<time datetime="${esc(new Date(Date.parse(iso)).toISOString())}">${text}</time>` : "";
}
/**
 * An age that /katy's script moves on between roster draws (KATY_JS's tick): " · 4m" on a chip, " · 2h ago" on a note
 * ("just now" while the age rounds to under a minute, as shortAge's "<1m": under 30 s), with the moment it counts from
 * in `data-since`; "" when it doesn't parse.
 */
function tickingAge(iso: string, now: number, kind: "chip" | "note"): string {
	const short = shortAge(iso, now);
	if (!short) return "";
	const text = kind === "chip" ? short : short === "<1m" ? "just now" : `${short} ago`;
	return ` <span class="age" data-since="${esc(new Date(Date.parse(iso)).toISOString())}" data-age="${kind}">· ${esc(text)}</span>`;
}
/**
 * A busy agent waiting on background work of its own (katy-rpc 1.27.5; poolView keeps `waiting` on busy agents only): a
 * chip "waiting: <what> · <age>" that wraps rather than clips, its age moving on between roster draws, and, hidden to the
 * eye but in its accessible name, since when; the tooltip words since when the same way, for the mouse. A note named by
 * its own content (role and aria-labelledby).
 */
function waitChip(a: PoolAgent, now: number): string {
	const w = a.waiting;
	if (!w) return "";
	const sinceText = utcText(w.since);
	const since = utcTime(w.since);
	const tip = `Waiting on ${w.what}${sinceText ? `, since ${sinceText}` : ""}: background work of its own; Katy counts it busy until that work ends`;
	// role="note" can be named, and aria-labelledby its own id names it from its own content: one wording, no label to drift.
	const id = `katy-wait-${esc(a.name)}`;
	return `<span class="st waiting" id="${id}" role="note" aria-labelledby="${id}" data-testid="katy-waiting" title="${esc(tip)}">waiting: ${esc(w.what)}${tickingAge(w.since, now, "chip")}${since ? `<span class="sr">, since ${since}</span>` : ""}</span>`;
}
/**
 * An idle agent whose wait went stale (katy's waiting timeout turned it idle; poolView keeps `staleWait` on idle agents
 * only): a quiet note, for as long as katy sends it, "wait went stale: <what> · 2h ago" in plain sight (a touch screen
 * has no tooltip), the age moving on between roster draws; when the wait began and went stale in its accessible name,
 * and in its tooltip worded the same way.
 */
function staleNote(a: PoolAgent, now: number): string {
	const w = a.staleWait;
	if (!w) return "";
	const sinceText = utcText(w.since);
	const atText = utcText(w.at);
	const since = utcTime(w.since);
	const at = utcTime(w.at);
	const tip = `It waited on ${w.what}${sinceText ? ` since ${sinceText}` : ""}, until Katy's waiting timeout turned it idle${atText ? ` at ${atText}` : ""}`;
	const sr = since || at ? `<span class="sr">${since ? `, waiting since ${since}` : ""}${at ? `, stale since ${at}` : ""}</span>` : "";
	const id = `katy-stale-${esc(a.name)}`;
	return `<p class="note mute" id="${id}" role="note" aria-labelledby="${id}" data-testid="katy-stale-wait" title="${esc(tip)}">wait went stale: ${esc(w.what)}${tickingAge(w.at, now, "note")}${sr}</p>`;
}
function poolAgent(a: PoolAgent, now: number, canFire = false, names: Record<string, string> = {}): string {
	const rows: string[] = [];
	if (a.worktree) rows.push(`<dt>worktree</dt><dd><code>${esc(a.worktree)}</code></dd>`);
	if (a.repo) rows.push(`<dt>repo</dt><dd><code title="${esc(a.repo)}">${esc(repoName(a.repo))}</code></dd>`);
	if (a.branch) rows.push(`<dt>branch</dt><dd><code>${esc(a.branch)}</code></dd>`);
	if (a.pr) rows.push(`<dt>PR</dt><dd><a href="${esc(a.pr)}" target="_blank" rel="noopener noreferrer" title="${esc(a.pr)}">${esc(prLabel(a.pr))}</a></dd>`);
	if (a.feat) rows.push(`<dt>feat</dt><dd>${poolDoc(a.feat, "feat")}</dd>`);
	if (a.dive) rows.push(`<dt>dive</dt><dd>${poolDoc(a.dive, "dive")}</dd>`);
	const when = a.busy ? [a.since ? `since ${ago(a.since, now)}` : "", a.activeAt ? `active ${ago(a.activeAt, now)}` : ""].filter(Boolean).join(", ") : "";
	return `<li class="agent ${a.busy ? "busy" : "idle"}" data-testid="katy-agent" data-agent="${esc(a.name)}" data-busy="${a.busy}"><div class="head"><span class="name">${esc(a.name)}</span><span class="st">${a.busy ? "busy" : "idle"}</span>${waitChip(a, now)}${a.blocked ? `<span class="st blocked" data-testid="katy-blocked" title="Its approval card has waited since ${esc(ago(a.blocked.since, now))}: it waits for you; in Tidy katy fills a free slot meanwhile">blocked</span>` : ""}${!a.busy && canFire ? `<button type="button" class="fire" data-testid="katy-fire" data-fire="${esc(a.name)}" aria-label="Fire ${esc(a.name)}">Fire</button>` : ""}${when ? `<span class="when">${esc(when)}</span>` : ""}</div>${staleNote(a, now)}${poolTask(a, now, names)}${rows.length ? `<dl>${rows.join("")}</dl>` : ""}</li>`;
}

/**
 * `/katy`'s Brains (nosedive-brij#65): katy's local brains as katy:status lists them, the current one first, then each
 * parked effort's by last change; each its effort's name (or "main", or for an orphan the folder katy kept), a current,
 * leftover or orphaned tag, when it last changed and its size, linked to its read-only page. A leftover (a copy under its
 * effort's old name, beside the effort's own brain) shares its effort's name, so its tag tells the two apart; a legacy one
 * (katy hasn't moved it to the id yet) looks like any other. An older katy (no `brains`) gets a short note, as does one
 * that couldn't read them (`brainsError`); no katy, nothing.
 */
export function brainsSection(brains: Brains | null, now: number, staleSince: number | null = null): string {
	if (!brains) return "";
	// A kept answer shown while brij reads katy:status again (nosedive-brij#164) says how old it is.
	const age = staleSince === null ? "" : `<p class="mute lead" data-testid="katy-brains-age">As Katy listed them ${esc(ago(new Date(staleSince).toISOString(), now))}; brij is reading them again for the next load.</p>`;
	// The pane's heading says Brains (nosedive-brij#192); its summary, how many and the current one.
	const head = age;
	if (!brains.rows) return `<section data-testid="katy-brains"${sumAttrs("not read")}>${head}<p class="mute" data-testid="katy-brains-why">Katy's brains: ${esc(brains.why)}.</p></section>`;
	if (!brains.rows.length) return `<section data-testid="katy-brains"${sumAttrs("none")}>${head}<p class="mute">Katy keeps no brains yet.</p></section>`;
	const current = brains.rows.find((b) => b.current);
	const n = brains.rows.length;
	const sum = `${n} ${n === 1 ? "brain" : "brains"}${current ? `, current: ${brainLabel(current)}` : ""}`;
	const row = (b: BrainRow) => {
		const tag = b.current ? `<span class="tag current">current</span>` : b.orphaned ? `<span class="tag orphaned" title="${esc(ORPHANED_TITLE)}">orphaned</span>` : b.leftover ? `<span class="tag leftover" title="${esc(LEFTOVER_TITLE)}">leftover</span>` : "";
		const when = [b.changedAt ? `changed ${ago(b.changedAt, now)}` : "", size(b.bytes)].filter(Boolean).join(" · ");
		const label = brainLabel(b);
		return `<li class="brain" data-testid="katy-brain" data-key="${esc(b.key)}" data-current="${b.current}" data-orphaned="${b.orphaned}" data-leftover="${b.leftover}" data-legacy="${b.legacy}"><a href="${esc(brainHref(b.key))}" title="Open ${esc(label)}'s brain, read-only"><span class="name">${esc(label)}</span>${tag}${when ? `<span class="when">${esc(when)}</span>` : ""}</a></li>`;
	};
	return `<section data-testid="katy-brains"${sumAttrs(sum)}>${head}<ul class="brains">${brains.rows.map(row).join("")}</ul></section>`;
}

/** How long until `iso`, from `now`: "in 12 min", "in 3 h", "in 2 d", or "now" once past. */
export function untilWhen(iso: string | null, now: number): string {
	const t = iso ? Date.parse(iso) : NaN;
	if (!Number.isFinite(t)) return "";
	const m = Math.round((t - now) / 60_000);
	return m < 1 ? "now" : m < 60 ? `in ${m} min` : m < 48 * 60 ? `in ${Math.round(m / 60)} h` : `in ${Math.round(m / 1440)} d`;
}

/**
 * `/katy`'s PR watches (nosedive-katy#247), under the pool: each comment thread katy watches (its PR, linked to the
 * thread; the comment thread; the katy thread its replies go to; who was asked; when katy last checked; when it expires;
 * the replies so far; the last check's error), with Drop; and a form to add one (a PR's or comment thread's URL, and the
 * open katy thread its replies go to). Both go through brij's page (`brijWatchPr`, `brijUnwatchPr`), as Hire does. Only
 * from a katy that has `watch-pr` (katy-rpc 1.27.0): `watches` is null otherwise, and the section is left out. The katy
 * thread reads by its name as the chat shows it (`names`, threadNames; brij#157), a link that opens it in the chat, its
 * id only in the tooltip. With `newThread` (a katy at katy-rpc 1.28.0, PR_WATCH_NEW_THREAD) the picker offers New thread
 * first, sending no thread: katy finds the PR's own thread or starts one on the first reply. So the form works with no
 * open thread too; before it, it is off until one is open. A watch with no thread yet says where its first reply goes.
 */
export function watchesSection(watches: Watches | null, threads: ThreadChoice[], now: number, names: Record<string, string> = {}, newThread = false): string {
	if (!watches) return "";
	// The pane's heading says PR watches (nosedive-brij#192); its summary, how many, their replies and any failing.
	const head = `<p class="mute lead">Katy turns each new reply on these PR comment threads into an item in its own thread.</p>`;
	const options = threads.map((t) => `<option value="${esc(t.id)}">${esc(t.title)}</option>`).join("");
	// The first option is the select's default: New thread when katy can start one (katy-rpc 1.28.0), else a prompt to pick.
	const first = newThread ? `<option value="new" selected data-testid="katy-watch-newthread">New thread</option>` : `<option value="" selected>Replies go to…</option>`;
	const none = !threads.length && !newThread;
	const note = !threads.length
		? `<span class="say mute" data-testid="katy-watch-nothread">${newThread ? "No open katy thread: the replies go to a new one." : "No open katy thread to send replies to: start one in the chat first."}</span>`
		: "";
	const form = `<form class="watch" id="watchform" data-testid="katy-watch-add" novalidate><label for="watchurl">Watch a PR thread</label><input id="watchurl" name="url" type="url" inputmode="url" placeholder="PR or comment URL (GitHub or Azure DevOps)" autocomplete="off" spellcheck="false" aria-describedby="watchsay"${none ? " disabled" : ""}><select id="watchthread" name="thread" aria-label="The katy thread its replies go to" data-testid="katy-watch-thread"${none ? " disabled" : ""}>${first}${options}</select><button type="submit"${none ? " disabled data-off" : ""}>Watch</button><span class="say" id="watchsay" role="status"></span>${note}</form>`;
	if (!watches.rows) return `<section data-testid="katy-watches"${sumAttrs("not read")}>${head}<p class="mute" data-testid="katy-watches-why">Katy's PR watches: ${esc(watches.why)}.</p></section>`;
	const row = (w: WatchRow) => {
		const rows = [
			w.katyThread
				? `<dt>thread</dt><dd><a href="/" data-thread="${esc(w.katyThread)}" data-testid="katy-watch-thread-link" title="Open in the chat (thread ${esc(w.katyThread)})">${esc(watchThreadName({ katyThread: w.katyThread, katyThreadTitle: w.katyThreadTitle }, names))}</a></dd>`
				: `<dt>thread</dt><dd class="mute" data-testid="katy-watch-thread-none">none yet: ${esc(NO_THREAD_YET)}</dd>`,
			w.asked ? `<dt>asked</dt><dd>${esc(w.asked)}</dd>` : "",
			`<dt>checked</dt><dd>${esc(w.lastCheckedAt ? ago(w.lastCheckedAt, now) : "not yet")}${w.replies ? ` · ${w.replies} ${w.replies === 1 ? "reply" : "replies"}` : ""}</dd>`,
			w.expiresAt ? `<dt>expires</dt><dd>${esc(untilWhen(w.expiresAt, now))}</dd>` : "",
			w.lastError ? `<dt>error</dt><dd class="err">${esc(w.lastError)}</dd>` : "",
		].join("");
		return `<li class="watchrow" data-testid="katy-watch" data-watch="${esc(w.id)}" data-replies="${w.replies}"${w.lastError ? " data-failing" : ""}><div class="head"><a class="name" href="${esc(w.threadUrl)}" target="_blank" rel="noopener noreferrer" title="${esc(w.threadUrl)}">${esc(watchLabel(w.pr))}</a><span class="tag">${esc(threadLabel(w.thread))}</span><button type="button" class="fire" data-testid="katy-watch-drop" data-drop="${esc(w.id)}" aria-label="Stop watching ${esc(watchLabel(w.pr))}">Drop</button></div><dl>${rows}</dl></li>`;
	};
	const list = watches.rows.length ? `<ul class="watches">${watches.rows.map(row).join("")}</ul>` : `<p class="mute" data-testid="katy-watches-none">Katy watches no PR threads.</p>`;
	const n = watches.rows.length;
	const replies = watches.rows.reduce((t, w) => t + w.replies, 0);
	const failing = watches.rows.filter((w) => w.lastError).length;
	const sum = !n ? "none" : `${n} PR ${n === 1 ? "thread" : "threads"}${replies ? `, ${replies} ${replies === 1 ? "reply" : "replies"}` : ""}`;
	return `<section data-testid="katy-watches"${sumAttrs(sum, failing ? `${failing} failing` : "")}>${head}${form}${list}</section>`;
}

/**
 * `/katy`, the left frame's default: katy's agent pool, as brij read it from `katy:agents`:
 * each roster name busy (the task Katy gave it, its worktree, repo when outside the hero, branch, PR, feat and dive by
 * title with a copy button for the quid, since when, last activity) or idle, busy first. Framable by brij's own page only, standalone too.
 *
 * Hire and Fire (hire a new agent, fire an idle one): a Hire form with a suggested first-last name, and Fire on each
 * idle card while more than one agent is left. They call brij's page (`brijHire`, `brijFire`), which holds the
 * approver key, so they work in brij's left frame (and its phone sheet), not standalone. The roster's length is how
 * many subagents katy runs at once. In brij's frame its pool is redrawn in place as katy's roster changes (brij's
 * `roster` event, nosedive-brij#169). It reloads itself every 60 s (KATY_RELOAD_MS), except while the pilot types a name
 * or a request runs, or while it is hidden (its tab, or brij's frame). With every name busy it says
 * "Roster full" (katy-rpc 1.26.38's `full`, else derived from the roster), worded by katy's `limit` (soft or hard).
 * Under the pool, katydid's Jobs (jobsSection), katy's PR watches (watchesSection), then its Brains (brainsSection).
 */
export function katyPage(pool: Pool = { agents: null, why: "brij hasn't read katy's agents yet" }, now = Date.now(), nonce = "", session: KatySession | null = null, serving = session !== null, brains: Brains | null = null, watches: Watches | null = null, threads: ThreadChoice[] = [], chatNames: Record<string, string> = {}, newThread = false, review: ApprovalReview = null, wait: ApproveWait = null, jobs: Jobs = { here: false }): string {
	const body: Record<KatySlot, string> = {
		pool: poolSection(pool, now, serving, chatNames),
		jobs: jobsSection(jobs, now, chatNames),
		prefs: katyPrefs(review, wait),
		watches: orEmpty("watches", watchesSection(watches, threads, now, chatNames, newThread)),
		brains: orEmpty("brains", brainsSection(brains, now)),
	};
	return `${katyHead(session, now)}
${katyPanes((p) => `<div class="slot" id="slot-${p.slot}" data-testid="katy-slot-${p.slot}">${body[p.slot]}</div>`)}
${katyLayoutScript(nonce)}
${katyTail(nonce)}`;
}

/**
 * `/katy`'s Preferences: under Approval cards, katy's settings, the review toggle and the approve wait (each from a katy
 * that has it); under This browser, the new cards' sound and notifications (nosedive-brij#180), always.
 */
export function katyPrefs(review: ApprovalReview, wait: ApproveWait = null): string {
	return prefsSection({ cards: [reviewPref(review), waitPref(wait)], browser: alertPrefs() });
}

/**
 * The header's one line, "Katy is <state>", and katy's session faded beside it (nosedive-brij#192): listening, busy
 * (messages queue), gone quiet (stale), away (no session) or not connected (katy:rpc isn't serving brij).
 */
function katyState(session: KatySession | null, now: number): { h1: string; sess: string } {
	const chip = (cls: string, word: string) => `<span class="st${cls ? ` ${cls}` : ""}" data-testid="katy-state">${esc(word)}</span>`;
	if (!session) return { h1: `Katy is ${chip("", "not connected")}`, sess: "katy:rpc isn't serving brij yet" };
	if (!session.session) return { h1: `Katy is ${chip("", "away")}`, sess: "no katy session: messages wait for the next Katy" };
	const who = `${esc(session.harness ?? "")} session <code>${esc(String(session.session).slice(0, 8))}</code>${session.since ? `, connected ${esc(ago(session.since, now))}` : ""}${session.mode ? ` · ${esc(session.mode)} mode` : ""}`;
	if (session.state === "stale") return { h1: `Katy has ${chip("stale", "gone quiet")}`, sess: `${who} · not heard from lately` };
	if (session.state === "busy") return { h1: `Katy is ${chip("busy", "busy")}`, sess: `${who} · messages queue until it is free` };
	return { h1: `Katy is ${chip(esc(session.state), SESSION_STATE[session.state] ?? session.state)}`, sess: who };
}

/** `/katy`'s top: the document's head, then its one-line header, all it can show before katy answers. */
function katyHead(session: KatySession | null, now: number, extraHead = ""): string {
	const { h1, sess } = katyState(session, now);
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<noscript><meta http-equiv="refresh" content="${KATY_RELOAD_MS / 1000}"></noscript>
<title>Katy - Brij</title>
<style>${KATY_CSS}${KATY_LAYOUT_CSS}${JOBS_CSS}${PROVIDER_CSS}${DIALOG_CSS}</style>${KATY_LAYOUT_NOSCRIPT}${extraHead}
</head>
<body>
<div id="top"><h1>${h1}</h1><span class="sess mute" data-testid="katy-session">${sess}</span><button type="button" class="lay" id="resetlayout" data-testid="katy-reset-layout" title="Put every section back in its first place, Preferences shut" hidden>Reset layout</button><div id="presencerow" data-testid="katy-presence" hidden><span class="lbl" id="presencelbl">Your presence</span><span id="presence" role="radiogroup" aria-labelledby="presencelbl" data-testid="presence"></span><span class="say mute" id="presencesay"></span></div></div>`;
}

/** The layout's script (KATY_LAYOUT_JS), right after the panes, under this response's nonce: it runs before the first paint. */
function katyLayoutScript(nonce: string): string {
	return `<script nonce="${esc(nonce)}">${KATY_LAYOUT_JS}</script>`;
}

/** `/katy`'s end: the copy announcer and its one script (Hire, Fire, the reload), then the document's close. */
function katyTail(nonce: string): string {
	return `${katyScript(nonce)}${katyClose()}`;
}
/**
 * The copy announcer and `/katy`'s one script. It wires the pool's and the PR watches' controls (Copy, Hire, Fire, Find
 * work, Watch, Drop), so the streamed page sends it once those two sections are in, before the brains (links only).
 */
export function katyScript(nonce: string): string {
	return `<span class="sr" id="copysay" role="status" aria-live="polite"></span>
<script nonce="${esc(nonce)}">${DIALOG}${KATY_JS}${JOBS_JS}</script>
`;
}
/** The document's close. */
export function katyClose(): string {
	return `</body>
</html>
`;
}

/**
 * `/katy`'s four sections, each read from katy on its own: the pool (katy:agents), Preferences (katy's settings), PR
 * watches, Brains (katy:status), in their panes' default order (KATY_PANES).
 */
export const KATY_SLOTS = KATY_PANES.map((p) => ({ key: p.slot, label: p.label }));
export type KatySlot = (typeof KATY_PANES)[number]["slot"];

/**
 * `/katy` streamed (nosedive-brij#164): its top and a placeholder per section go out at once, so the frame paints the
 * moment it navigates; each section follows as katy answers its read, in whatever order they come, each a hidden
 * `fill-<key>` block and one line of script (this response's nonce) that moves it into its placeholder, which drops
 * `aria-busy`. The page's own script (katyScript: Hire, Fire, the reload) follows as soon as the pool and the PR watches,
 * whose controls it wires, are in; then katyClose once the brains are. Without script, the blocks show as they come,
 * below the placeholders. katyPage is the same page in one piece.
 */
export function katyShell(nonce: string, session: KatySession | null, now = Date.now(), provider = ""): string {
	// The placeholders' text fades in only after a moment, so a quick read (a reload, katy warm) doesn't flash it.
	const head = `<style>.slot[aria-busy=true] .loading{opacity:0;animation:slotin .2s .3s forwards}@keyframes slotin{to{opacity:1}}@media (prefers-reduced-motion:reduce){.slot[aria-busy=true] .loading{animation:none;opacity:1}}</style><noscript><style>.slot{display:none}${provider ? "#slot-provider{display:block}" : ""}.fill[hidden]{display:block!important}</style></noscript>`;
	// Who Katy thinks with is one small file, so its pane comes whole; without katydid there is none.
	// Each placeholder in its pane (nosedive-brij#192), so the layout is applied before any section comes.
	const slots = katyPanes((p) => `<div class="slot" id="slot-${p.slot}" data-testid="katy-slot-${p.slot}" aria-busy="true"><section><p class="mute loading" data-testid="katy-loading">Reading ${esc(p.label)}…</p></section></div>`, provider);
	// brijFill: one section's block into its placeholder, then the placeholder no longer busy, and its summary into its
	// pane's heading. brijRoster, until the page's script replaces it: a roster event (nosedive-brij#169) that comes before
	// the script is kept for it to draw, unless the pool section is filled after it, which is then as new. A jobs event is
	// kept even then (Copilot on nosedive-brij#219): it may have been read after the section was, and the Jobs script
	// (JOBS_JS) draws it only if so, by the sections' data-read; with that script in already, brijFill hands it over.
	const fill = `window.brijRosterEarly=null;window.brijRoster=function(h){window.brijRosterEarly=h;};window.brijJobsEarly=null;window.brijJobs=function(h){window.brijJobsEarly=h;};function brijFill(k){var f=document.getElementById("fill-"+k),s=document.getElementById("slot-"+k);if(!f||!s)return;s.textContent="";while(f.firstChild)s.appendChild(f.firstChild);f.parentNode.removeChild(f);s.removeAttribute("aria-busy");if(k==="pool")window.brijRosterEarly=null;if(k==="jobs"&&typeof window.brijJobsEarly==="string"&&window.brijJobs&&window.brijJobs.live){var e=window.brijJobsEarly;window.brijJobsEarly=null;window.brijJobs(e);}if(typeof window.brijSum==="function")window.brijSum(k);}`;
	return `${katyHead(session, now, head)}
${slots}
<script nonce="${esc(nonce)}">${fill}</script>
${katyLayoutScript(nonce)}
${provider ? `<script nonce="${esc(nonce)}">${PROVIDER_JS}</script>\n` : ""}`;
}

/** One `/katy` section as it arrives: its HTML in a hidden block, and the line that moves it into its placeholder. */
export function katyFill(nonce: string, key: KatySlot, html: string): string {
	return `<div class="fill" id="fill-${key}" hidden>${html}</div><script nonce="${esc(nonce)}">brijFill(${JSON.stringify(key)})</script>\n`;
}

/** `/katy`'s pool: katy's session's roster (katy:agents), with Find work, Hire, Fire and Roster full. */
export function poolSection(pool: Pool, now: number, serving: boolean, chatNames: Record<string, string> = {}): string {
	let body: string;
	const names = pool.agents?.map((a) => a.name) ?? [];
	const hire = pool.agents
		? `<form class="hire" id="hire" data-testid="katy-hire" novalidate><label for="hirename">Hire an agent</label><input id="hirename" name="name" value="${esc(suggestName(names))}" placeholder="first-last, or empty for katy to pick" pattern="${AGENT_NAME.source}" autocomplete="off" spellcheck="false" aria-describedby="hiresay"><button type="submit" id="hiresubmit">Hire</button><span class="say" id="hiresay" role="status"></span></form><p class="mute" id="standalone" hidden>Open this in brij's left frame to hire or fire.</p>`
		: "";
	// Find work for idle agents (brij#58): on only while katy serves brij and a roster slot is free; else off, saying why.
	const off = findWorkWhy(serving, pool);
	const idle = pool.agents?.filter((a) => !a.busy).length ?? 0;
	const tip = off ?? `Ask Katy to find work for the ${idle} idle ${idle === 1 ? "agent" : "agents"}, in the effort you're focused on`;
	const find = `<div class="find" data-testid="katy-find" title="${esc(tip)}"><button type="button" id="findwork" data-testid="katy-find-work" title="${esc(tip)}"${off ? " disabled data-off" : ""}>Find work for idle agents</button><span class="say" id="findsay" role="status"></span></div>`;
	if (!pool.agents) body = `${find}<p class="mute" data-testid="katy-pool-why">Katy's agent pool: ${esc(pool.why)}.</p>`;
	else if (!pool.agents.length) body = `${find}${hire}<p class="mute">Katy's roster is empty: the first hire also fills katy's default roster.</p>`;
	else {
		const busy = pool.agents.filter((a) => a.busy).length;
		const n = pool.agents.length;
		// Roster full (katy-rpc 1.26.38 `full`; derived for an older katy). katy's `limit` says what that means: "soft"
		// still starts a new subagent, without a roster name; "hard" (or a katy that doesn't say) holds it back.
		const full = !rosterFull(pool)
			? ""
			: pool.limit === "soft"
				? `<p class="full" data-testid="katy-full" role="status">Roster full: every agent is busy; new subagents run without a roster name until one is free.</p>`
				: `<p class="full" data-testid="katy-full" role="status">Roster full: hire one or wait. Every agent is busy, so katy starts no new subagent until one is free.</p>`;
		body = `${find}${hire}${full}<p class="mute" data-testid="katy-limit">${n} ${n === 1 ? "agent" : "agents"}, ${busy} busy: katy runs up to ${n} at once (hiring adds one, firing takes one off).</p><ul class="agents">${pool.agents.map((a) => poolAgent(a, now, n > 1, chatNames)).join("")}</ul>`;
	}
	const { sum, hot } = poolSum(pool);
	return `<section data-testid="katy-pool"${sumAttrs(sum, hot)}>${body}</section>`;
}

/**
 * The Team pane's summary (nosedive-brij#192), shown even while it is open: "2 agents: 1 busy, 1 idle", and what wants
 * the pilot, "1 waiting · 1 blocked · roster full", in `--warn`.
 */
export function poolSum(pool: Pool): { sum: string; hot: string } {
	if (!pool.agents) return { sum: "not read yet", hot: "" };
	const n = pool.agents.length;
	if (!n) return { sum: "no agents", hot: "" };
	const busy = pool.agents.filter((a) => a.busy).length;
	const waiting = pool.agents.filter((a) => a.busy && a.waiting).length;
	const blocked = pool.agents.filter((a) => a.blocked).length;
	const hot = [waiting ? `${waiting} waiting` : "", blocked ? `${blocked} blocked` : "", rosterFull(pool) ? "roster full" : ""].filter(Boolean).join(" · ");
	return { sum: `${n} ${n === 1 ? "agent" : "agents"}: ${busy} busy, ${n - busy} idle`, hot };
}
