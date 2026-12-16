# Herdr app

**Status:** Operator guide. The Herdr desktop app (`/Applications/Herdr.app`,
`herdr-app`, tested with 0.1.12 and herdr-core `hc` 0.1.17) is taking over as the
main Herdr setup; terminal Herdr ([HERDR.md](HERDR.md)) stays as a backup. This repository gives it the terminal setup's
theme, keys, sidebar and plugins. The move is tracked in the
[migration plan](plans/active/2026-11-04-herdr-app-migration.md).

The app is a window over **herdr-core** (`hc`), a background program that runs
every terminal and agent. Closing or updating the window leaves agents running.
It reads only `~/.config/herdr-app/`; nothing in `~/.config/herdr/` applies.
Its own manual is `~/.config/herdr-app/AGENTS.md`, rewritten on every start.

## Where things live

| Path | What it does |
| --- | --- |
| [`herdr-app/keys.json`](../herdr-app/keys.json) | Every key. `global` keeps the app's `Cmd` keys and the `C-a` prefix keys that map to app commands; `layout:eric` adds the keys that need this repository's mods |
| [`herdr-app/layouts/eric.json`](../herdr-app/layouts/eric.json) | The window: a copy of the shipped `main` layout with the Spaces tree as a drawer on the right edge (a `floating` block), one right-hand panel that pins the Spaces tree or shows Files, a tab bar without buttons, a status bar that hosts the mods below, attention pane headers and a 2 px focus border |
| [`herdr-app/layouts/review.json`](../herdr-app/layouts/review.json) | [Review mode](#review-mode): a top bar like the tab bar and three cards (the sidebar's on either side, a pane's in the middle), one Review mode mod each |
| [`herdr-app/themes/`](../herdr-app/themes/) | Catppuccin Latte, Frappé, Macchiato and Mocha, from the same palettes as Alacritty and Neovim |
| [`herdr-app/mods/`](../herdr-app/mods/) | `tab-bar` (the app's own tab bar without its `+`, Files and Changes buttons), `spaces-tree` (the sidebar: the drawer, and the right-hand panel's sidebar view), `spaces-menu` (the sidebar's menu and dialog for [several picked rows](#several-spaces-or-conversations-at-once)), `next-agent`, `spaces-env`, `popups`, `pane-keys`, `theme-keys`, `pi-resume` (status bar), `attention-pane` (pane headers), `conversation-picker` (a popup), `mission-control` (a dialog), `toast-filter` ([notifications](#notifications)), `worktree-dialog` ([removing a worktree](#removing-a-worktree): a dialog, and a status bar copy), `review-nav`, `review-page`, `review-side` ([Review mode](#review-mode)) |
| [`lib/herdr-app-mods/`](../lib/herdr-app-mods/) | Tests for the mods' rules, with the app's modules stubbed |
| [`bin/herdr-import`](../bin/herdr-import) | Rebuilds the terminal Herdr session in the app |

Also app-aware: [`bin/theme`](../bin/theme) (writes the flavour into the app's
`settings.json`), [`bin/herdr-review`](../bin/herdr-review) (sends with `hc`),
[`bin/review`](../bin/review) ([pull request reviews](#pull-request-reviews)),
[`bin/worktree-cleanup`](../bin/worktree-cleanup) ([cleaning up worktrees](#cleaning-up-worktrees)),
the [Pi Tasks launcher](../herdr/plugins/task-launcher/README.md#in-the-herdr-app)
(`app-rpc.mjs`) and the
[`herdr-task-summary`](../pi/extensions/herdr-task-summary/summary.ts) Pi
extension (titles as `hc` labels), and the
[`pr-strip`](../pi/extensions/pr-strip/README.md) one (a conversation's pull
requests as the `pr-strip.prs` label). The
[`herdr-app-resume`](../pi/extensions/herdr-app-resume/index.ts) Pi extension
exists only for the app ([after a reboot](#after-a-reboot)). All three act only for an
interactive Pi: a `pi -p` that an agent runs from its shell inherits the
agent's `HC_TERMINAL_ID` but leaves that terminal's title and labels alone.

### How the app sees these files

Every file is its own symlink (the `herdr-app/` line in [`links`](../links)), so
the app's own files (`settings.json`, `shared.json`, `data/`, `layouts/.state/`)
stay out of the repository. Two consequences:

1. The app notices an edit only when something in its folder changes. After
   editing a file here, `touch -h` its link, for example
   `touch -h ~/.config/herdr-app/mods/spaces-tree/main.js`. Then check
   `herdr-app status` for `errors` (and `keys.error` or `layout.error` in
   `~/.config/herdr-app/`).
2. A mod is one `main.js`. The app resolves a linked file to its place in this
   repository and refuses imports from there, so a mod cannot import its own
   helper file. Its pure rules are exported from `main.js` instead, and the tests
   load it with stand-ins for `gpui-kit`, `gpui-base` and `herdr`. Linking whole
   mod folders is no fix: the app writes an 800 KB `gpui-kit.d.ts` and a
   `jsconfig.json` into every mod folder.
3. Images (`svg()`, `image()`, a layout's `preview`) load the same way, so they
   cannot be links either. `spaces-tree` keeps its pull-request icons and the
   `eric` layout's Settings preview as text in `main.js` and writes them as hidden
   files in its own folder (`.pr-*.svg`, `.layout-preview.svg`) when it starts;
   `review-nav` and `review-page` do the same with their `.pr-*.svg`;
   hidden files do not reload the mod. JSON files (layouts, themes, keys) are
   fine as links.

Check a mod after any edit: `herdr-app check ~/.config/herdr-app/mods/<name>`.
Check the linked folder, never the repository's: `check` writes the app's
`gpui-kit.d.ts` and `jsconfig.json` into the folder it checks, and the next
`dotfiles-link apply` would link them.

If `keys.json` is missing, the app at once writes its defaults over the path, so
replace a link with `ln -s` to a temporary name and `mv -f` rather than deleting
it first. The app's original keys are kept at
`~/.local/state/herdr-app/keys.json.pre-dotfiles`.

## The window

Switch to it once with `herdr-app do layout.switch --name eric` (or `Ctrl+Shift+L`
to cycle layouts). `Ctrl+Alt+Shift+Esc` always resets to the shipped `main`
layout if a file breaks the window.

- **Sidebar drawer:** the sidebar hides, with nothing showing, and comes out
  when the pointer rests at the window's right edge. Example:
  1. 10:00: you move the pointer to the window's right edge and hold it there
     a moment. The sidebar slides out over the panes. The panes keep their
     size, so nothing rewraps.
  2. 10:01: you click a conversation and go there. The sidebar stays out
     while the pointer is on it.
  3. 10:01: you move the pointer back to the panes. A moment later the
     sidebar slides back out of sight.

  The edge is the window's last 14 px (about 10 points at zoom 0.7), and the
  pointer has to rest there 0.12 s, so passing through does not open it. It is
  the window's edge, not the screen's: with AeroSpace's 10 px gap, a pointer
  pushed past the window into the gap is off the window, so come back onto its
  edge. The sidebar shuts 0.3 s after the pointer leaves it, and at once when
  another app comes in front. `spaces-tree` reads the pointer every 50 ms
  (`pointerZone`, `revealStep`) and slides the `sidebar-drawer` float in
  `eric.json` by its width.
- **Right-hand panel:** one area beside the panes with two views. `C-a b`
  (or `Cmd+B`) pins the sidebar there: it stays open, the panes make room,
  and the drawer goes. `C-a f` shows the app's Files. The key of the view
  already showing closes the panel. Example: `C-a b` pins the sidebar; `C-a f`
  swaps it for Files, and the drawer is back; `C-a b` pins the sidebar again;
  `C-a b` once more closes the panel, leaving the drawer. The view stays as you
  left it when you change Space. The app's Changes view is left out.
  The drawer and the pinned sidebar are two copies of `spaces-tree`. Only the
  one in use asks git and GitHub and sets the agent order; the other draws
  nothing. Each copy has its own storage (the app keys a float's apart), so
  folds and conversation ages are shared state (`spaces-tree.folds`,
  `spaces-tree.since`).
- **Sidebar:** at the top, a pinned band lists every conversation on every
  computer, Personal and Work alike, in four sections: the ones that need you (`◆ Needs you`),
  then the ones finished unread (`● To review`), then the ones you saved for
  later with `C-a m` (`■ Saved`), then the ones running (`◐ Running`). Each
  row shows its Space or repository, the pull request (the conversation's
  own, else its worktree's) and how long it has been in that state. Within a
  section the active environment's rows come first; the other environment's
  follow, tagged with its name (`Personal`), as in the
  [conversation picker](#conversation-picker). Click a row to jump there (into
  the other environment too), or a heading to fold that section. A
  section with no rows is left out; the band hides when all are idle. Below
  it is one tree: repository, then its worktree Spaces (branch icon), then the conversations in each Space.
  A Pi conversation's row ends with the one pull request it is on, as the
  [`pr-strip`](../pi/extensions/pr-strip/README.md) extension tracks them: its
  state icon, its number and how many other open ones it has. Hover lists
  them all.

  1. 10:00: the conversation opens #50, then #56 stacked on it, and has #56's
     branch checked out. Its row ends `#56 +1`.
  2. 11:00: #50 merges. The row ends `#56`.
  3. 12:00: #56 merges too. The row keeps `#56`, its icon now purple.

  A branch's pull request counts only for a conversation that switched to,
  pushed or ran `gh pr` on that branch. Example: four conversations share the
  main checkout. At 10:00 the fourth switches it to `fix/retry` and opens #373.
  Only the fourth row ends `#373`; the other three show none.

  When no open one is checked out, the newest open one shows. A conversation
  whose pull requests span repositories names the repository (`web#12`). The row leaves
  the pull request out when it is the only one and the Space's row already
  names it. A parked Pi keeps the last states it saw until it reopens.

  Each pane running Neovim has a row too, drawn differently: the green Neovim
  logo instead of a dot, and its name in the terminal font. Rows go tab by tab,
  so tab 2's conversations and Neovim panes sit together, in pane order. The
  name is the file Neovim's title names (`options.lua`, or `lua/` for an Oil
  folder view, set in [`nvim/lua/options.lua`](../nvim/lua/options.lua)), else
  the pane's or a named tab's name, else its folder. Click it to go there. These rows have no
  state, so the top band, the counts, `C-a u` and `C-a M-1..9` leave them out;
  a folded Space shows how many (Neovim logo and a number).
  Each Space's row ends with its repository and branch, `main` included, so
  branches line up at the right edge; commits ahead or behind sit just left
  of them, and the fold chevron and counts follow the name
  (`code-slop ●1      ↑2 main`). A worktree named after its branch, or showing
  its pull request, leaves them out. Only the active environment's Spaces
  on the computer you are on show, plus the one you are in
  ([Switching computers](#switching-computers)). Click a Space's counts (`◆1 ●2`) to fold its
  conversations, a repository's chevron to fold its worktrees. Shift-click or
  Cmd-click Spaces or conversations to act on several at once
  ([Several Spaces or conversations at once](#several-spaces-or-conversations-at-once)). A `/rho`
  fan-out's workers hang under the conversation that started them
  ([Fan-outs](#fan-outs)). No Settings or
  Add machine buttons at the bottom: `Cmd+,` or `C-a S` opens Settings, where
  Machines adds one. A Pi
  conversation you have not written in yet (`New conversation`) is left out
  until you send it something, and gets no `C-a M-1..9` number. It has no
  buttons: `C-a s` or `Cmd+N` makes a Space. At the bottom, **Reviews** lists
  [pull request reviews](#pull-request-reviews) instead of the tree. The
  tree's scrollbar is a faint 3 px line at its right edge, shown only while the
  pointer is on the tree. It shows where you are; scroll with the trackpad or
  wheel, as it cannot be dragged. When you go to a conversation (a top band
  row, `C-a u`, the [conversation picker](#conversation-picker), a click in a
  pane), the tree scrolls just enough to show its row; a shell, or a
  conversation in a folded Space, shows its Space's row. It keeps the row in
  view while the tree changes, as when a jump into the other environment
  swaps its Spaces a moment later. The shut drawer does this when it next
  slides out. A row already on screen stays put. Scroll the tree yourself and
  it stays where you put it until you go somewhere else.
- **Tab bar:** only the tabs, from the left edge. New tab: `Cmd+T` or
  `C-a C-c`. No window buttons (close, minimise, full screen): macOS always
  keeps them, so the layout's `traffic_lights` puts them outside the window at
  `[-200, -200]`. Quit with `Cmd+Q`; AeroSpace places the window. To bring
  them back, set it to `[12, 6]` (for `zoom` 0.7; the buttons ignore zoom, so
  at another zoom set the second number to 21 × zoom − 7.5); the tabs then
  leave them room.
- **Status bar, right:** `Personal | Work` (click: toggle) and the attention
  counts, which leave Saved conversations out (click: next agent).
- **Split panes:** the selected pane stays bright. The other panes fade toward
  the theme background (`pane.veil` in the `eric` layout). Click any pane to
  select it. A dialog does not dim the selected pane, and zooming shows one
  pane at full brightness.
- **Pane headers:** a blocked pane's header is red ("◆ Needs you"), a finished but
  unreviewed one peach ("● To review"), a saved one purple ("■ Saved").

### Several Spaces or conversations at once

Shift-click picks a run of rows in the sidebar, and Cmd-click picks or drops
one: Spaces (review rows too) or conversations, one kind at a time. Then the
bar at the bottom of the sidebar, the right-click menu on a picked row and the
keys act on all of them. Example, the Spaces `dotfiles`, `fix login`, `old
spike` and `beacon`, in that order, and you in `fix login`:

1. 17:00: you Shift-click `beacon`. `fix login`, `old spike` and `beacon` are
   picked: each gets an accent outline, and the bar says "3 Spaces selected".
2. 17:01: you Cmd-click `fix login`, which drops it. Two are picked.
3. 17:02: you right-click `old spike`. Instead of its own menu, a menu for
   both opens: **Move 2 Spaces to Work**, **Deselect**, **Remove 2
   worktrees…** and **Close 2 Spaces…**, each with its key.
4. 17:02: you choose **Remove 2 worktrees…** (or press `C-a C-g`, or
   **Remove…** in the bar). One dialog lists both, each with its folder and
   what it loses: "3 uncommitted changes: they will be lost", or "Branch
   old-spike stays". `Enter` removes them one after another, as the app's own
   Remove worktree does: it closes the Space, waits for its terminals to end,
   then runs `git worktree remove`. A main checkout or a locked worktree is
   listed as staying.
5. 17:05: instead, you click anywhere else (a pane, an empty part of the
   sidebar). The picks go, as in Finder.

**Close… / `C-a D`** asks once ("Close 2 Spaces?", naming them and what that
ends) and closes them. **Move to Work / `C-a :`** sends them to Work. You stay
in the Space you are in, also when it went too: Personal still shows, with that
Space in the sidebar until you leave it, and `C-a ;` then shows Work. Only when
Personal has no Space left on this computer does Work show instead. Folders and
branches stay in both cases.

Conversations work the same way. Shift-click from the conversation you are
in, then right-click one of the picked rows: **Save 2 conversations for
later**, **Mark 2 conversations read** (when one is unread or Saved),
**Deselect** and **Close 2 conversations…**. When all are Saved, the first
item is **Remove 2 conversations from Saved** instead. Close asks once in a
dialog, then closes their panes; a Space whose panes are all picked closes
whole. Right-clicking a conversation that is not picked opens its pane menu,
as in its terminal.

What the keys do with picks, in the `eric` layout:

| Key | Nothing picked | Spaces picked | Conversations picked |
| --- | --- | --- | --- |
| `C-a D` | Closes this Space (the app asks) | Asks once, closes them | Closes this Space (the app asks) |
| `C-a :` | Sends this Space | Sends them | Sends this Space |
| `C-a C-g` | Removes this worktree ([its dialog](#removing-a-worktree)) | One dialog for their worktrees | Removes this worktree |
| `C-a m` | Saves this conversation | Saves this conversation | Saves them all, or unsaves them when all are Saved |
| `C-a c`, `Cmd+Shift+W` | Closes this pane | Closes this pane | One dialog, then closes them |

Picks go on any plain left click: on a row (which then does what a click
does), on an empty part of the sidebar, or anywhere outside it, including a
menu item or a dialog button, so they go once you act. They also go when the
drawer slides shut or another app comes in front, so a key never acts on picks
you cannot see; with the sidebar pinned (`C-a b`) they stay until you click.
A Shift-click or Cmd-click keeps them, and so do the fold chevrons and counts.
A Shift-click range starts at the last row you Cmd-clicked, else at the Space
or conversation you are in; Shift-Cmd-click adds the range to the picks.
Dragging a Space still reorders it. A picked row that leaves the list (folded
away, closed, sent to the other environment) is no longer picked. The narrow
rail has no picks.

`spaces-tree` keeps the picks as the shared `spaces-tree.picked` (Space ids)
and `spaces-tree.picked-conversations` (terminals). The
[`spaces-menu`](../herdr-app/mods/spaces-menu/main.js) mod is both the menu and
the dialog that removes worktrees or closes conversations. The rest are
commands of the status bar mods, where keys always arrive:
[`spaces-env`](../herdr-app/mods/spaces-env/main.js)'s
`move:<env>=<id>,<id>` (which also tells another computer's app about its
Spaces) and `close:<id>,<id>` (the app's `confirm` dialog, whose answer runs
`close-now`: each Space closes, the one you are in last);
[`next-agent`](../herdr-app/mods/next-agent/main.js)'s `save:<t>,<t>` and
`read:<t>,<t>`; and [`pane-keys`](../herdr-app/mods/pane-keys/main.js)'
`close` and `worktree:remove`, which open the dialog when something is picked.
In another layout these keys stay the app's own.

### Fan-outs

A `/rho` fan-out ([`fanout.md`](../pi/prompts/rho/fanout.md)) starts one
worker conversation per piece of work, each in its own Space. In the sidebar,
those Spaces hang under the conversation that started them (the coordinator),
one step further in, with a thin line back to it. The coordinator's row shows
how many workers it has and a chevron.

1. 10:00: the coordinator starts four workers. Its row ends `4 ›`, and no
   worker shows: a fan-out starts folded.
2. 11:30: one worker needs your decision. Its Space appears under the
   coordinator.
3. 11:40: you answer, and the worker goes back to work. Its Space folds away.
4. Click the chevron to see every worker, whatever its state; click it again
   to fold.

Folded, a worker shows only when its state is `needs-you` or `blocked`, its
conversation is blocked (◆), or you are in it. Finished and running workers
stay out of the tree.

A worker reports to its coordinator, and the coordinator tells you what
matters, so a worker's finished turn is never ● To review: not in the band at
the top, the status bar counts, `C-a u`, its dot or its pane header, and its
"Pi finished" note is dropped (the sound still plays). A worker whose status
file says `needs-you` or `blocked` counts as ◆ Needs you everywhere instead, and
its note shows. Running workers still show under Running in the band. The
sidebar publishes the workers and their states (`spaces-tree.fanout`);
`next-agent` and `toast-filter` read them.

As it starts each worker, the coordinator puts two labels on the worker's
terminal: `rho.coordinator=<its own terminal>` makes the link, and
`rho.status=<the worker's status file>` names the file whose `state:` line the
sidebar reads every 5 seconds. The workers keep that file up to date anyway, so
they label nothing themselves; a `rho.state` label still counts when the file
says nothing. A worker started as a tab in the coordinator's own Space hangs
under the coordinator there, and while folded it is left out of that Space's
counts. A worker whose coordinator is in the other environment, or gone, stays
in its usual place, as does a worker in a repository's main checkout with
worktrees under it. Both copies of the sidebar share which fan-outs are open
(`spaces-tree.folds`).

To link a run started before these labels, label each worker by hand, for
example `hc label t21h rho.coordinator=t1z9
rho.status=$HOME/.local/share/rho/fanout/<run>/<piece>.status.md`.

### Notifications

The notes in the bottom-right corner show only conversation alerts and errors.
Example:

1. 10:00: `fix login` asks a question while you are in another Space. "Pi needs
   you" shows, with its Space and tab; click it to go there. 10:05: another
   agent finishes unseen: "Pi finished".
2. 10:06: `C-a ;` switches to Work. No note; the `Personal | Work` pill shows it.
3. 10:07: `C-a t` cannot open its popup. A red "Popup failed" note shows.

Everything else is dropped: Space switches, `C-a m`'s "Saved until you reply", "Resumed
Pi", the app's own info notes, and a fan-out worker's "Pi finished"
([Fan-outs](#fan-outs)). The `toast-filter` mod does this; the layout's
`toast` field hands it every note, the app's and every mod's. Kept notes look like
the app's own (`toast` mod, copied from 0.1.17). The alert sounds are separate and
still play (Settings → Alerts). [Review mode](#review-mode) uses the same
filter; another layout shows every note.

Each conversation has one dot. Example, three agents in one Space:

1. 10:00: `fix login` works: `◐`.
2. 10:05: it finishes while you are in another pane: `●` (to review).
3. 10:06: `migrate store` asks a question: `◆`. `C-a u` goes there first, then
   to `fix login`.
4. 10:07: you focus `fix login`: `○` (read). Its split neighbour keeps its own
   dot; only focusing that pane reads it.
5. 10:08: you want to come back to `fix login` tomorrow. `C-a m` moves it to
   Saved (`■`). `C-a u` and the status bar counts now skip it, even if it was
   asking you something.
6. Next day: you click it under Saved and send it a message. It leaves Saved
   and shows `◐` again. `C-a m` a second time also takes it out (as read).

The dots are the same on every computer that shows the conversation: this
Mac's app, and another Mac's own app when this one reaches it over ssh
([Switching computers](#switching-computers)). Example, `fix login` running on
`erics-macbook-pro-2`:

1. 10:00: it finishes. Both apps show `●`.
2. 10:05: at the other Mac, you click it and read it. Its `●` goes in both
   apps.
3. 10:20: you reply there; it finishes while you are away: `●` in both again.
4. 10:25: back here, `C-a m` saves it. Both show `■`.

The `next-agent` mod writes what you read and save as two labels on the
conversation's terminal (`next-agent.read`, `next-agent.saved`, each a `turn`
number; `hc get <t> | jq .labels` shows them). They live in the core of the
computer the conversation runs on, so every app connected to it sees them at
once. Only a conversation focused while the window is on screen counts as
read: a laptop whose display is asleep does not read the conversation left in
front of it. Both computers need this version of the mod. A conversation no
app has labelled yet keeps each app's own dot.

Pi conversations are named by the `herdr-task-summary` extension (a 2–6 word
title). Other agents show their own title, else their tab or program name.
For a recap, read the latest reply or ask the agent directly. The extension
only generates titles, not conversation summaries. Run `/reload` in idle Pi
sessions after updating the extension; new sessions use the updated code.

### Motion

This repository's mods animate what they draw. The app runs the animations
itself, so they use no timers:

- **Sidebar:** switching Space or conversation fades the highlight from the
  old row to the new one. Folding slides the rows shut or open. A new Space or
  conversation, or the other environment's Spaces after `C-a ;`, opens in. A
  dot that changes fades in. The drawer slides out and back.
- **Pane headers:** the red and peach tints fade in and out, a changed dot
  fades in, and the hover buttons fade in.
- **Status bar:** the `Personal | Work` highlight slides, and a changed count
  fades in.
- **[Conversation picker](#conversation-picker):** results slide to their new
  places as you type, the selection glides, and the list grows and shrinks.
- **[Mission control](#mission-control):** see below.

The app's own parts do not animate, and its files offer no setting for it: tabs,
terminals, pane borders and focus, splits, zoom, and its dialogs and toasts.
Nor does reordering a worktree by dragging.

A new row has to be drawn shut once before it can open, because the app
animates only a change. So each mod draws it shut, then redraws it 32 ms later.

## Keys

The prefix is `C-a`, as in terminal Herdr and tmux. These need the `eric`
layout, except the resize keys; the rest of [HERDR.md's keys](HERDR.md#keys)
work everywhere, except `C-a H/J/K/L`: they resize panes here, so they no longer
change tabs or move worktrees.

| Key | Action |
| --- | --- |
| `C-a w`, `Cmd+P` | [Conversation picker](#conversation-picker): type part of a conversation's or Neovim pane's name, `Enter` goes there |
| `C-a C-w` | [Mission control](#mission-control): every agent at once |
| `C-a u` / `C-a U` | Next conversation needing you / back to where the jumps started |
| `C-a m` | Save this conversation for later (sidebar's Saved) until you reply; again: unsave it, marked read. With [conversations picked](#several-spaces-or-conversations-at-once), all of them |
| `C-a o` | The conversation that most recently came to need you (terminal Herdr: the latest notification's pane) |
| `C-a ;` / `C-a :` | Toggle Personal/Work / send this Space, or [every picked one](#several-spaces-or-conversations-at-once), to the other one, staying in your Space |
| `C-a D` | Close this Space (the app asks first), or ask once and close [every picked Space](#several-spaces-or-conversations-at-once) |
| `C-a '` / `C-a "` | [Next / previous computer](#switching-computers), at the Space you last used there |
| `C-a S-1..9`, `Ctrl+1..9`, `C-a S-←/→` | Spaces of the active environment on this computer, in sidebar order |
| `C-a t` | Pi Tasks: a new worktree Space running Pi |
| `C-a R` | [Review a pull request](#pull-request-reviews): a popup asks for its link, then its `/rho audit` starts in a Space of its own |
| `C-a v` / `C-a V` | Review the agent's changes / whole branch in tuicr |
| `C-a e` | This terminal's history in `$EDITOR` |
| `C-a C-x` | [Clean up finished worktrees](#cleaning-up-worktrees): a popup lists them, the finished ones ticked, and removes what you tick |
| `C-a h/j/k/l`, `Cmd+Alt+arrows` | The pane in that direction; in a zoomed tab, unzooms first |
| `C-a H/J/K/L`, `Ctrl+Alt+arrows` | [Resize](#resizing-panes): move the pane's edge left / down / up / right; after `C-a H/J/K/L`, `H/J/K/L` alone repeat |
| `` C-a ` ``, `C-a Tab` / `C-a S-Tab` | Last pane, next / previous pane in this tab |
| `C-a [` / `C-a ]` | [Back / forward](#back-and-forward) through the panes you were in, in any tab or Space |
| `Cmd+[` / `Cmd+]`, `C-a S-↑` / `C-a S-↓` | Previous / next agent (the app's order) |
| `C-a M-1..9` | The n-th conversation in the sidebar |
| `C-a g` / `C-a G` / `C-a C-g` | Open / new / [remove](#removing-a-worktree) worktree (a copy of the app's dialog); `C-a C-g` with [Spaces picked](#several-spaces-or-conversations-at-once): one dialog for their worktrees |
| `C-a c`, `Cmd+Shift+W` | Close this pane; with [conversations picked](#several-spaces-or-conversations-at-once), ask once and close them |
| `C-a b`, `Cmd+B` | Pin the sidebar in the right-hand panel; again: close the panel, back to the [drawer](#the-window) |
| `C-a f` | Files in the right-hand panel; again: close the panel |
| `C-a p` | [Review mode](#review-mode); there, `C-a p` again comes back here |
| `Ctrl+Shift+T` | Next [Catppuccin flavour](THEME.md) for everything: latte, frappe, macchiato, mocha (`theme cycle`) |

`C-a w`, `Cmd+P` and `C-a C-w` work in every layout. `C-a C-a` sends a literal `C-a`. Keys a mod handles reach it only while its block
is on screen, which is why those mods sit in the status bar: no key hides it.

### Switching computers

With another Mac added (Settings → Machines), the sidebar shows one
computer's Spaces at a time, as terminal Herdr's `C-a '` did. It has no
computer headers; the computer's name sits small at the bottom right of the
sidebar. Example, this Mac and `erics-macbook-pro-2`:

1. 10:00: you are in `dotfiles` on this Mac. The sidebar lists this Mac's
   Spaces, and the bottom right says `This computer`.
2. 10:01: `C-a '` goes to `beacon`, the Space you last used on
   `erics-macbook-pro-2`. Now only its Spaces show, and the bottom right says
   `erics-macbook-pro-2`.
3. 10:05: `C-a '` again: back to `dotfiles`. Clicking the name at the bottom
   right does the same.
4. 10:10: a conversation on the other Mac asks a question. It still shows in
   the top band, and `C-a u` still goes there; the view switches with it.

Personal/Work applies within the computer you are on: `C-a ;` goes to the
other environment's latest Space there, or, if that computer has none, to its
latest Space on another computer (Work on a laptop with only Personal Spaces
goes to the other Mac). Each computer's own Herdr app decides
whether its Spaces are Personal or Work. This app reads that every 15 seconds
(its `~/.config/herdr-app/shared.json`), and `C-a :` on another computer's
Space tells that computer's app too. A move made here while that app is closed
stays until the Space is moved there. `C-a '` skips a computer that is not
connected; a header with its state (or **Connect**) shows only when the
computer you are on is asleep or needs a login. A computer with no Spaces gets a
**New space** row; `C-a s`
makes a Space on the computer of the one you are in, and so does `C-a t`
([Popups](#popups)). [Mission control](#mission-control) follows the computer too. The
[`spaces-env`](../herdr-app/mods/spaces-env/main.js) mod keeps the choice.

Closing the Space you are in leaves you at the same place in the sidebar: in
the row that moves up into its place, or the row above when it was the last.
The app alone shows the next Space in its own list, which can be far away: that
list has this Mac's Spaces first, then the other Mac's, whatever their
environment. Example, a sidebar of `ckc-de04` and its worktrees `fix-a`, `fix-b`
and `fix-c`:

1. 10:00: you are in `fix-b`. `C-a C-g` removes its worktree.
2. `fix-b` goes, `fix-c` moves up into its row, and you are in `fix-c`.
3. 10:05: `C-a C-g` in `fix-c`, now the last row: you are in `fix-a`.

With no Space of that environment left on that computer, you go to the other
environment's latest one there; with none at all there, you stay where the app
went.

**Zoom (`C-a z`).** In the `eric` layout, `pane-keys` keeps the zoomed pane and
the pane you type into the same, as tmux does. The app alone would move focus
to a pane its zoom hides, so you would type into a pane you cannot see.
Example, a tab with `fix login` and `migrate store` split side by side:

1. 10:00: you zoom `fix login` with `C-a z`.
2. 10:05: `C-a u` (or the sidebar, `C-a w`, `Cmd+]`, `C-a Tab`) goes to
   `migrate store`. The tab unzooms and shows both, focus on `migrate store`.
3. 10:06: `C-a z` again zooms `migrate store`. `C-a h` unzooms and moves left.
4. A pane header's zoom button zooms that pane and moves focus to it.

### Back and forward

`C-a [` and `C-a ]` work like a browser's Back and Forward, for panes.
They are undo and redo for where you are, not for what you typed. Example:

1. 10:00: you are in `fix login`. 10:05: you click `migrate store` in the
   sidebar. 10:10: `C-a h` moves to the Neovim pane beside it.
2. `C-a [` goes back to `migrate store`; `C-a [` again, to `fix login`.
3. `C-a ]` goes forward to `migrate store`, then to Neovim.
4. If instead, while back on `fix login`, you go anywhere by another key or a
   click, the panes that were ahead are dropped, as a browser drops Forward.

Every move counts: other tabs and Spaces, Personal and Work alike. Each pane
is listed once, at its latest visit, so going back and forth between two
panes does not fill the list. Closed panes are skipped. `Cmd+[` / `Cmd+]`
stay the app's previous / next agent.

### Resizing panes

`C-a H/J/K/L` and `Ctrl+Alt+arrows` run the app's own `pane.resize` (Herdr app
0.1.17 or later). Each press moves the edge nearest the focused pane by 40 px
(about 4 columns) in the key's direction, the same as dragging it, as tmux's
`resize-pane` does.
Example, `fix login` and `migrate store` side by side:

1. Focus is in `fix login`, on the left. `C-a L` moves its right edge right:
   `fix login` grows.
2. Focus is in `migrate store`, the last pane. It has no right edge, so `C-a L`
   moves its left edge right: `migrate store` shrinks.
3. `C-a H` moves the same edges back. `C-a J` / `C-a K` do the same for the
   nearest top/bottom split.

`Ctrl+Alt+arrows` do the same; hold one to keep resizing. They work in every
layout, and so does `C-a H/J/K/L`, one step per press.

In the `eric` layout, after `C-a H/J/K/L`, `H`, `J`, `K` and `L` alone keep
resizing, as tmux's `bind -r` does: `C-a H H H H` moves an edge four steps. The
repeat ends 500 ms after the last press, or at any other key, which is then not
typed (`Esc` just ends it). Meanwhile `pane-keys` holds the keyboard, so the
pane's focus border goes until it ends.

A pane stops where dragging would stop it. In a zoomed tab, or with no split in
that direction, nothing moves. Dragging an edge still works.

## Conversation picker

`C-a w` or `Cmd+P` opens a search bar at the top of the window, like Spotlight,
for conversations. It replaces the app's own picker of tabs and Spaces on those
keys. Example, five agents running:

1. 10:00: you are in `Build conversation picker` and want the panel sketch.
2. `C-a w`, then type `pan`. `Sketch herdr right-side panel` is the **Top hit**
   and is selected; the right half shows its Space, its state and the end of its
   screen.
3. `Enter`. You are in that pane, even if it is in another Space or in Work.
4. 10:05: `C-a w`, then `Enter` with nothing typed. With nothing typed the list
   is **Recent**, conversations and Neovim panes by last visit, so this goes
   back to `Build conversation picker`.

- It searches every agent and every Neovim pane in every Space, Personal and
  Work alike; plain shells are left out. A conversation from the other
  environment says so (`Work`).
- A Neovim pane looks as in the sidebar (green logo, name in the terminal font)
  and, when you type, is listed under **Editors**, after **Conversations**.
  `nvim` or `editor` finds them all.
- Each typed word has to match its title, Space, branch, named tab, program,
  machine or environment (`dot sync` finds `Theme sync` in `dotfiles`). Title
  matches rank first; between equals, the one you visited last.
- Words match at their start, anywhere, by initials (`flr`: `Fix login
  redirect`), or with a few letters skipped (`lgn`: `login`).
- `↑` / `↓` or `Ctrl+N` / `Ctrl+P` move; `Enter` or a click goes; `Esc` closes.

Visits are recorded by `pane-keys` (the `eric` layout's status bar) in the shared
`pane-keys.recent` list. In another layout the picker still works, but no new
visits are recorded: Recent shows those recorded before, then sidebar order.
The preview is text read every 2 seconds while the picker is open; it never
types into or resizes a terminal.

## Mission control

`C-a C-w` opens a dialog showing every agent of the active environment on
the computer you are on at once, like Tern's Mission Control. Plain shells are left out. `C-a C-w` again
or `Esc` closes it.

- Each Space with an agent is a heading, in sidebar order. Under it, each agent
  is a card with its sidebar dot and title and the last lines of its screen.
- A red border means the agent needs you; a peach border means it finished and
  you haven't looked yet.
- It opens on the agent you are in (marked "here"), else the first one. Arrows
  or `h`/`j`/`k`/`l` move; `Enter` or a click goes to that agent's pane.
- On opening, the rows fade and rise in one after another. Scrolling is smooth,
  and the selection ring glides to the next card. The app draws this itself,
  so it uses no timer and stops when the dialog closes.

The cards are text, refreshed every 2 seconds while the dialog is open. They
are not live terminals, so opening it never resizes or types into a terminal.

## Popups

`C-a t`, `C-a v`, `C-a V`, `C-a e`, `C-a R` and `C-a C-x` open a terminal in a dialog with a small bar.
The dialog closes when its program exits; closing it first (click outside or
`×`) ends the program. `Esc` goes to the program.

- **Pi Tasks** is the same form as in terminal Herdr, with the same drafts,
  history and preferences. In the app it makes the worktree in
  `~/.herdr/worktrees/<repo>/<branch>` (where the app's own worktree dialog puts
  them), a Space named after the task, and Pi as its only tab.
  In another computer's Space the form runs on that computer (its repository,
  Pi and logins) and the new Space opens there. That computer needs the same
  dotfiles: an older launcher there gets "too old to start a task from here:
  pull dotfiles there" ([details](../herdr/plugins/task-launcher/README.md#on-another-computer)).
- **Review** runs `herdr-review` on the focused agent, or the only agent in the
  tab. `:wq` sends the comments with `hc send`, which refuses an agent waiting on
  a question; the comments then stay in tuicr and go to the clipboard.
  For an agent on another computer (Settings → Machines) it runs on that
  computer, where the agent's changes are: its tuicr, theme and clipboard. That
  computer needs the same dotfiles linked, else you get "herdr-review is not set
  up on <machine>".

## Pull request reviews

`C-a R` starts `/rho audit <link>` in a Space of its own, so reviews stay out
of the Space you work in. Example:

1. 10:00: you press `C-a R`. A popup asks for a pull request link; you paste
   one (`Cmd+V`) and press `Enter`.
2. A Space named after the pull request (`#163 Disable BWOF drafts`) opens in
   your clone of that repository, running Pi on `/rho audit <link>`, in Work
   for a work repository even while you are in Personal. You stay where you
   are. The popup says where it went (`under Reviews in Work`) and closes
   itself after a moment (`Enter` closes it at once).
3. The sidebar lists it under **Reviews** at the bottom, not in the tree: the
   pull request's state icon, its repository and the conversation's dot (`◐`
   while it audits, `●` when the verdict is ready, `◆` if it asks you
   something). Its conversation also shows in the top band like any other.
4. 10:20: you click the row and read the verdict. When the pull request is
   merged or closed, its row dims; close the Space with `C-a D` or its
   right-click menu.

- The same link again opens nothing new: the popup says it is already under
  Reviews.
- A mistake (not a pull request link, no clone, `gh` signed out) stays in the
  popup until `Enter`. `Ctrl-C` in the popup cancels.
- From any shell: `review <link>`. `review --dry-run <link>` shows the Space it
  would make (name, folder, environment, command) and changes nothing.
- The clone is the first one whose GitHub remote matches: from the open Spaces
  (the folder each was made in and where its terminals are now), then
  `~/Desktop/projects` (three folders deep) and the folders directly in `~`.
  Without one, nothing starts and the popup says to clone it. Pi starts in its
  main checkout; `/rho` reads the change in its own `/tmp` worktree.
- The review joins Personal or Work with a Space that already shows that
  repository. With none open, it joins the one most Spaces of the same GitHub
  owner are in (an `everyday-artificial-intelligence` repository goes to Work),
  else the one you are in.
- [`bin/review`](../bin/review) labels the Space's terminal
  `review.pr=<link>`; that label is what puts it under Reviews.

## Removing a worktree

`C-a C-g` removes the worktree the Space is in, after asking. Example:

1. 14:00: in the Space `fix uptick images`, you press `C-a C-g`. The dialog
   says it closes the Space and deletes
   `~/.herdr/worktrees/ckc-de04/fix-uptick-images` and that the branch stays,
   and warns if anything in it is uncommitted.
2. 14:00:05: you press `Enter`. The dialog and the Space close at once.
3. About two seconds later the folder is gone. Nothing shows unless that fails;
   then a toast names the worktree and gives git's reason. A failed
   `git worktree remove` can leave part of the folder behind, no longer a
   worktree.

- The dialog is [`worktree-dialog`](../herdr-app/mods/worktree-dialog/main.js),
  a copy of the app's own (its `mod.json` says which version), because the app
  puts back its shipped mods on every start. Only Remove differs: the copy in
  the status bar waits for the Space's terminals to stop, then runs
  `git worktree remove`. App updates to the dialog don't reach the copy.
- Uncommitted changes, or unpushed submodule commits, that appear after the
  dialog opened still keep it open: "Enter again removes it anyway".
- Right-click on a Space, then Remove worktree, still opens the app's own
  dialog, which waits for the deletion.

## Cleaning up worktrees

`C-a C-x`, or **Clean up worktrees** in the command palette (`Cmd+Shift+P`),
opens a checklist of the worktrees that Pi Tasks and the app's worktree dialog
leave in `~/.herdr/worktrees`. Example:

1. 17:00: you press `C-a C-x`. The list shows at once, from the last check
   (top line: "Checked 6 min ago · checking again…"). About ten seconds
   later the new check replaces it in place ("Checked just now"), keeping the
   row you are on and anything you ticked or unticked.
2. It lists three groups. **Finished**, already ticked: `update passives and
   non-passives`, whose pull request #321 merged yesterday, and `mcp-idle-stop`,
   whose Space you closed last week. **Your call**, not ticked: `audit issue
   thoroughly`, with nothing committed and a Pi reply you have not read.
   **Kept**, which cannot be ticked: `fix finances section bugs`, with 32
   uncommitted changes.
3. `j`/`k` move. The lines at the bottom say what the highlighted worktree
   holds and what removing it does ("closes 1 Space and ends 1 conversation,
   deletes … (555 MB). The branch stays."). `Space` ticks or unticks it; `a`
   ticks every Finished one, or none.
4. `Enter`, then `y`. Each ticked worktree's Spaces close, then
   `git worktree remove` deletes its folder. A line per worktree says it was
   removed, or why it was skipped. `Enter` closes the popup.

The groups:

- **Finished:** its pull request is merged or closed with no commits after
  it, or it holds nothing the main branch lacks. Nothing in it is uncommitted,
  nothing outside its Space uses the folder, and every conversation in its
  Space is read, idle and not Saved.
- **Your call:** removable, but look first: an unread or Saved conversation, a
  program such as Neovim open in its Space, git-ignored files that differ from
  the main checkout's (an edited `.env.local`, scratch scripts), a Space with
  nothing committed (findings may live only in its conversation), or a Space
  whose terminals now work in another folder.
- **Kept:** uncommitted or untracked changes, commits in no pull request, an
  open or draft pull request (also a new one on a merged branch's name), an
  agent working or asking, a program or another Space's terminal in the folder,
  a locked worktree, or a folder that is not a worktree.

- Each worktree is checked again just before it goes. If anything changed (a
  new commit or file, an unread reply, a new Space), it is skipped.
- Branches stay. `~/.local/state/worktree-cleanup/removed.jsonl` has a line
  per worktree with its branch and commit, the `git worktree add` command that
  brings it back, and each ended conversation's session file
  (`pi --session <file>` reopens it).
- It looks at this computer only: `~/.herdr/worktrees` (or
  `worktrees.directory` in the app's `settings.json`), Worktrunk's
  `~/.worktrees`, and any linked worktree a Space here was made in. The app
  must be running, since its Spaces decide what is in use.
- The list is kept in `~/.cache/worktree-cleanup/list.json`. The `popups` mod
  looks every minute while the window shows and runs
  `worktree-cleanup --refresh --if-older 600`, which checks again, at low
  priority, only once that list is 10 minutes old. So the list you first see
  is at most about ten minutes old (older after the window was hidden), and
  one opened within a minute of a check is not checked again. Only the very
  first run, with no list kept, waits for "Checking worktrees…". One check
  runs at a time; a second waits and takes its list. Removing holds the same
  lock, then drops the removed worktrees from the kept list.
- From a shell, `worktree-cleanup --list` checks and prints the groups,
  removing nothing; `worktree-cleanup` alone is the checklist.

## Review mode

`C-a p` turns the window into a screen for reviewing GitHub pull requests: the
`review` layout. `C-a p` there brings back the `eric` layout. The
[Review mode plan](plans/active/2026-11-25-review-mode.md) builds it in steps;
so far it lists your pull requests and shows one's description with an
overview by an agent, its diff (file by file, or as a guided tour) with its
review threads, and checks, with a checklist of the review beside them; you
can write draft comments and post them with your review. It looks like the
`eric` layout: the same frosted window, a top bar drawn like the tab bar with
the pull request's tabs as its pills, the sidebar's card, headings and rows on
either side, and a pane's card with a pane header in the middle. Its design is
the Paper file "Review", frames "E · Herdr look" on its "Review mode" page
(earlier designs are on its "Archive" page). Example:

1. 10:00: you are in `fix login`, with the `dotfiles` repository folded in the
   sidebar and Files showing in the right-hand panel. `C-a p` shows Review mode.
   On the left, **Needs your review** lists the open pull requests waiting for
   your review, then **Yours** the open ones you wrote, each with its state.
2. 10:01: `j` twice and `Enter` (or a click) opens `example-app #42` on its
   **Description** tab. The middle card's header shows its title, repository
   and state; below it, who wants to merge which branch into which, its size,
   and its text. The list stays on the left. On the right,
   **Your review** lists four steps: read the description, read the files,
   walk the tour, submit. The last is not available yet. Meanwhile an agent
   writes the pull request's tour; within a minute or so its **Overview**
   appears above the text.
3. 10:02: `Enter` again (or **Files** in the top bar, or **Start with the files**)
   turns the left into the pull request's files and shows the first one's
   diff. `j`/`k` go through the files; `v` (or **Viewed** above the diff)
   ticks the shown file. The checklist counts the ticks and offers **Next
   file**, the next one not yet viewed. `Esc` (or **All pull requests**) goes
   back to the list and the description; Files opens on the same file again.
   **Checks** says whether the checks passed and links to them on GitHub.
4. 10:04: with every file viewed, the checklist offers **Walk the tour** (or
   **Guide** in the top bar). The left lists the tour's parts; the middle
   shows part 1 of 6: its title, why its hunks go together, what to check, and
   the hunks themselves, from any files. `j`/`k` (or **Previous** and **Next
   part**) move through the parts, and each one shown counts as seen.
5. 10:06: back in **Files**, `alice`'s thread sits under line 11 of
   `src/review/queue.ts`. A click on it opens a panel under the diff with her
   comments and a box for your reply; typing saves it as a draft. A click on
   line 42, then Shift and a click on line 44, opens the panel on lines 42-44
   for a comment of your own. Each draft shows under its line, and the
   checklist counts them. Nothing is sent to GitHub yet.
6. 10:07: `r` opens the review form on **Request changes**, `a` on
   **Approve**, and **Submit review** in the checklist on **Comment**. It lists the drafts that
   go with it and the commit they are on. **Submit review** posts them as one
   review with your login, and the checklist says **Submitted**; the posted
   drafts leave this Mac. **Comment now** in the panel posts one draft on its
   own.
7. 10:08: `C-a p` again (or **Agents** at the right of the top bar). You are back in `fix login`, `dotfiles` is still
   folded and the panel still shows Files. Next time, `#42` is still open.

The list is GitHub's pull request search, as `gh search prs --state=open
--archived=false` runs it but most recently updated first, every page,
loaded each time Review mode opens and every 2 minutes while the window
shows. Review mode opens at once on the list kept in
`~/.cache/herdr-review/list.json`, marked `Refreshing…` until the new one is
in (about 3 s: both searches, then the details in batches of 6 pull requests
side by side). A hidden copy of `review-nav` in the `eric` layout's status bar
(`{ "part": "warm" }`) reloads that file once it is 2 minutes old, looking every
15 seconds while the window shows (and within 15 seconds of it showing again
after being hidden), so the list you first see is at most about 2 minutes old,
except in the first seconds after a long-hidden window shows again.
It only writes that file; the open pull request is left to Review mode. GitHub
returns at most 1000 results per
search: past that, a section says how many more there are on GitHub. When
GitHub says a search may be incomplete, or gives no details for some pull
requests, the section says so. An open pull request that leaves the list
(merged, closed, or no longer waiting for you) stays in the middle marked
`No longer listed`. Each pull request
shows one state, the first that applies: Draft, Conflicts, CI failing, Checks
running, Changes requested, Ready to merge, Review required, Blocked, Unknown.
Ready to merge means GitHub says it merges cleanly, never just that it is
approved. GitHub answers Unknown until it has worked a merge out, so the list
asks again after 5, 10 and 20 seconds. If `gh` fails (signed out, offline),
its message shows in red above the list.

Opening a pull request takes a **snapshot** with
[`bin/review-analyse snapshot`](../bin/review-analyse): it fetches the pull
request into a cached copy of its repository,
`~/.cache/herdr-review/<owner>/<repo>` (commits and folders only; file
contents come when a diff needs them), and pins its head, where it branched
off and the branch it targets. Files, counts and diffs all come from that
snapshot, so a push while you read changes nothing on screen; opening the pull
request again takes a new one. A merged or closed pull request is compared with
its base as it was then, so it still shows its own files. The header's counts
are the snapshot's too. A pull request with more than 500 changed files lists
up to the first 500 (fewer if their names are very long) and says how many
more. Diffs come in pieces
of 2000 lines or 2 MiB (`Load 2000 more lines` at the end), with mode changes
and renames noted above the first hunk; a binary file, or one with
more than 20,000 changed lines, says `Too large to show here` with a link to
GitHub. The first snapshot of a repository clones it, which can take a while
for a big one; later ones fetch only what is new. The cache can be deleted at
any time. Viewed ticks are saved in the pull request's state file (below), per
snapshot, so a new snapshot starts unticked.

The pull request's **review threads** come with the snapshot, from
[`bin/review-analyse threads`](../bin/review-analyse) (a GraphQL query, never a
change): each sits as one line under the line it is on, marked resolved or
outdated. A thread made on an older commit, or on the whole file, sits at the
top of its file. A file too large to show shows no threads. A click opens the **comment panel** under the diff: the
thread's comments and a box for a reply. A click on a line opens it on that
line, and Shift with a click on another line of the same hunk and side makes
a range. What you type is a **draft**, saved in the state file a moment after
you stop typing (and when the panel closes or the layout switches), and shown
under its line; emptying the box or **Delete draft** removes it. Drafts belong
to the snapshot they were written on.

The tour's agent also looks for bugs. Its **findings** sit one row under the
line each is on in Files: **Bug** (red), **Likely bug** (orange) or **Minor**
(grey), and the file list counts each file's open ones; one on a line the diff
doesn't show sits at the top of its file. A click opens the
finding in the panel: what goes wrong and when, a suggested fix, **Comment on
this line** (a draft on it; not for one outside the diff, which GitHub
wouldn't take) and **Mark invalid**. After a push, the new
snapshot keeps the last one's findings it can still place: one whose line's
words are still there stays open on that line, wherever it moved; one whose
line changed, or whose file the pull request no longer changes or Files can't
show, goes stale ("its line changed") and is never taken as fixed. Marks are the pull request's, so a finding marked invalid stays
so after a push. Example: `total()` skips the first price; the tour finds it
on line 9; you push a fix to `lastItem()` on line 4: `total`'s finding stays
open on line 9, and `lastItem`'s shows as changed.

**Posting** goes through [`bin/review-analyse submit`](../bin/review-analyse)
(the review form: the drafts as one review, then your verdict and summary) or
`post` (**Comment now**: one draft at once), with your GitHub login. Only
`review-nav` runs them, once per confirmation. Before anything goes out, each
post is recorded in `~/.local/state/herdr-review/<owner>/<repo>/<number>.ops.json`
and each step's phase saved before the step, and everything posted carries a
hidden marker (`<!-- herdr-review <operation> [<draft>] -->`). So a post whose
answer was lost is found on GitHub, never sent twice:

1. 10:07: you submit; GitHub makes the pending review, but its answer is lost
   (a dropped connection).
2. 10:07: the checklist says what went wrong and offers **Submit again**.
3. 10:08: you click it. `submit` finds the pending review by its marker,
   submits it, and GitHub has exactly one review.

A post cut off by `C-a p` carries on when Review mode opens again, except a
step whose answer was lost and that GitHub doesn't show: that waits for
**Submit again**. A review submitted on GitHub part way counts only the comments in it as
posted; the rest stay drafts. Nothing is posted when the pull request got new commits since its
snapshot (the checklist offers **Post on the commit reviewed**: the comments
stay on the lines you read) or a new target branch (open it again to review it
against that), when you have a pending
review started elsewhere (finish or discard it on GitHub first), or when you
approve or request changes on your own pull request. A comment or a request
for changes needs a summary or a comment; an approval doesn't. A draft goes to
GitHub once, whichever post takes it: one already posted (with the same words
and lines) is left out, and one whose earlier post lost its answer stops the
post: **Finish the earlier post** (in the checklist, or the panel for a
comment) finishes that one, or delete the draft if it's on GitHub. A reply whose thread is gone from GitHub stops it
too (delete that draft), as does a comment or request for changes left with
nothing to say. Posted drafts leave this Mac, unless you edited them while they
were going out.

Once the snapshot is in, [`bin/review-analyse tour`](../bin/review-analyse)
asks an agent for its **tour**: Pi with GPT-6.2 Sol and no tools at all, so
nothing in the pull request can make it run a command. Its prompt holds the
title, the description, every hunk labelled `H1`, `H2`, … and the changed
files whole when under 100 KB, bounded in total; it runs in an empty home of
its own with no GitHub login, and gets 5 minutes. It answers with an overview
and parts, each a group of hunks with an explanation and what a reviewer
should check. The agent reads each hunk's first 300 lines. A reply that does
not put every hunk in exactly one part, or a pull request with more than 600
hunks or 400,000 characters of them to read, gets no tour: the Guide says why
and points to Files. A tour is kept per snapshot under
`~/.cache/herdr-review/_tours/`, so opening the pull request again costs
nothing until it gets new commits or another tour model is chosen; one of
trident's (35 hunks) took 54 seconds
and about $0.13 by Pi's prices.

Two settings in Settings > Look, shown while Review mode is on screen, say
when and by which model tours are written (`review.json`'s `options`, saved in
the app's own `settings.json`):

- **Tours:** *When it opens* (the default) writes one for each pull request
  you open, which sends it to the model, work repositories included. *On a
  click* writes none until **Write the tour** in the Guide tab.
- **Tour model:** GPT-6.2 Sol (the default), GPT-6.1 Sol or GPT-6 Luna. Each
  model's tour of a snapshot is kept on its own.

The columns are three mods: `review-nav` (left: your pull requests, or the open
one's files or tour), `review-page` (middle: the open pull request; with props
`{ "part": "bar" }` it is also the top bar that drags the window and holds the
tabs) and `review-side` (right: the Your review checklist, with checks,
reviewers and labels at its foot). The cards round them (fill, border, corners)
are drawn by [`review.json`](../herdr-app/layouts/review.json) with the `eric`
layout's sidebar and pane values, which a test compares with `eric.json`. The open pull request is the shared `review-mode.open`,
which `review-nav` sets and the other two show, as with its snapshot
(`review-mode.snapshot`), the file shown (`review-mode.file`), its Viewed files
(`review-mode.viewed`), its tour (`review-mode.tour`) and the tab
(`review-mode.tab`) and part of the tour shown (`review-mode.part`), which any
of them can change. A click on **Write the tour** is passed to `review-nav` as
`review-mode.ask-tour`, so only `review-nav` starts tours. A click on **Viewed** above the diff is passed to `review-nav` as
`review-mode.toggle`, so only `review-nav` writes Viewed ticks; `review-page`
writes the drafts, shares them as `review-mode.drafts`, and keeps what the
comment panel shows in `review-mode.subject`. The threads are
`review-mode.threads`, read by `review-nav`. The review form (`review-page` with
props `{ "part": "submit", "event": ... }`, a dialog) and **Comment now** put
what to post in `review-mode.post-ask`; `review-nav` posts it and keeps how it
went in `review-mode.posted`. `review-nav`
takes the keyboard when Review mode opens: `j`/`k` or the arrows move, `Enter`
opens, and on the open pull request goes to its files; `a` and `r` open the
review form on Approve or Request changes, never posting by themselves; it ignores any
key with Ctrl, Alt, Cmd or Shift, so chords reach their bindings. `C-a p` is
bound only in the `layout:eric` and `layout:review` sections
of `keys.json`, so it never goes to a third layout; `Cmd+Shift+L` still cycles
through them all. Keys bound only in `layout:eric` (`C-a u`, `C-a t`, `C-a ;`
and the other keys of this repository's mods) do nothing in Review mode.

Switching layouts restarts each layout's mods. Coming back, the sidebar and
the status bar mods start again and reload what they keep in storage (folds,
unread marks, recent visits, and each Space's repository and branch, so the
sidebar's tree shows at once while git is asked again); the focused pane and the panel's view and width
belong to the app and do not change. ``C-a ` ``, `C-a [` and `C-a ]`
forget the panes before, which `pane-keys` keeps only while it runs, so they
do nothing until you move to another pane.

### State of a pull request's review

The three mods share one JSON file per pull request. They cannot share their
own storage, which is per mod and props.

- **Path:** `~/.local/state/herdr-review/<owner>/<repo>/<number>.json`, owner
  and repository lower-cased as GitHub treats them. A mod's `writeTextFile`
  creates the folders.
- **`pr`:** the pull request's link, `https://github.com/<owner>/<repo>/pull/<number>`.
  A file whose `pr` does not match its path is ignored.
- **`snapshots`:** an object keyed by snapshot id. Each value holds what was
  recorded while reviewing that snapshot: `viewed` (paths), `drafts`, and
  `findings` with `at` (when they were worked out, so the next snapshot carries
  the latest), each added by its own step of the plan. A draft is
  `{ id, path, side, line, start_line, thread, body, updated }`: `side` is
  `RIGHT` for the new lines and `LEFT` for the removed ones, `start_line` is
  null unless it covers several lines, and `thread` is the review thread a
  reply answers; a reply keeps its thread's path, and its `side`, `line` and
  `start_line` are null.
- **`marks`:** marks on findings, `{ <finding id>: "invalid" }`, for the
  whole pull request: a finding's id comes from its file, its line's words and
  its title, so it survives a push.
- **Snapshot id:** `<head commit>:<merge-base commit>:<base branch>`, full
  hashes, as `bin/review-analyse snapshot` pins them. Branch names cannot
  contain `:`, so the id splits unambiguously, and a pull request moved to
  another base gets a new id even when its head stays the same.
- **Writing:** read the file, change only your own part, keep keys you do not
  know, and save with `writeTextFile(path, text, expected)` using the text you
  read as `expected`. If another view saved first, the write is refused: read
  again and re-apply only your change. `review-nav` writes `viewed` and
  `findings`, and `review-page` writes `drafts` and `marks`, this way.
- **Size:** under 1 MiB, the most `readTextFile` reads. A save that would make
  it larger is not written; the mod says so and keeps the change on screen.

The file is your review work and lives outside this repository. Deleting it
forgets that pull request's Viewed ticks, marks and drafts. Drafts posted to
GitHub leave it. The posting records beside it (`<number>.ops.json`, written
only by `review-analyse`) are what lets a cut-off post finish without posting
twice; delete them only when no post is under way.

## After a reboot

herdr-core keeps terminals running while the window is closed or updated. A
reboot or logout ends their programs; each terminal then comes back as a fresh
shell in its last folder, in the same pane. Pi conversations reopen by
themselves, as terminal Herdr's `resume_agents_on_restore` did:

1. 09:00: `t7` runs Pi. The `herdr-app-resume` extension labels it with its
   session file and its shell's pid (`hc get t7 | jq .labels`).
2. 18:00: the Mac restarts. `t7` comes back as a new shell with a new pid.
3. 18:01: the app's `pi-resume` mod sees the labels and the changed pid, and types
   `pi --session '<file>'` into `t7`, with the flags the run had that a reopen
   repeats, such as `--approve` (the `pi.args` label).

A conversation that was [parked](#idle-conversations) when the Mac stopped
(`pi.parked=1`) comes back parked: the mod types `pi --parked … --session
'<file>'`, the pane shows the parked note, and Pi starts only when you focus it.
So a restart does not reopen every parked conversation at once, and shows no
"Resumed Pi" note for them.

Quitting Pi clears the labels, so a conversation you ended stays ended. If
something other than a shell is in front of the recovered terminal, or the
session file is gone, nothing is typed and an error note gives the command. Other
agents (OMP) come back as shells.

## Idle conversations

A Pi conversation left idle for two hours quits to free its memory (~180 MB,
plus any MCP servers that `mcp-idle-stop` has not already stopped), and comes
back when you return to it:

1. 10:20: Pi in `t7` finishes a reply. You work elsewhere.
2. 12:20: nothing has reached it for two hours. The
   [`park-idle`](../pi/extensions/park-idle/README.md) extension quits Pi. The
   `pi` wrapper keeps the terminal, shows an animated wave fading to a flat line
   above "Pi closed while idle to free memory", and still reports an idle Pi, so
   the sidebar row, its dot, Mission control and `next-agent` (an unread finish
   stays unread) are unchanged.
3. 15:00: you click `t7`. The app tells the terminal it has focus, and the same
   conversation is back in about a second. If `t7` already had focus (you left
   Herdr with it selected), the click itself does it: switching back to the app
   sends no focus. Any key also brings it back; the key or click that wakes it
   never reaches Pi. A note typed by `hc send` (a fan-out worker ringing its
   coordinator) wakes it too, and reaches Pi as its first message.

It never quits with a draft in the editor or an open dialog, while the agent
works, while a `!` command or a Ctrl+G editor runs, while an `/artifact-review`
page is open, while an `hc` sub-terminal is live, or after `/tree` moved to an
earlier point. It keeps the `herdr-app-resume` labels and adds `pi.parked`, so
after a reboot it comes back still parked ([above](#after-a-reboot)). Quitting Pi yourself still ends
the conversation. Only Pi started after this was installed parks: older
sessions keep running until you restart them.

## Theme

`theme set <flavour>`, `theme cycle`, `Ctrl+Shift+T` and the Alacritty hotkeys
also set `theme` and `appearance` in `~/.config/herdr-app/settings.json`, which
the app applies at once. `theme status` shows the app's line. `theme`'s opacity
does not apply here. The app's own theme menu keeps a light and a dark theme for
the layout, which win over `settings.json`'s `theme`. So `theme` also sends a
running window `app.theme`, which replaces the half matching the flavour. With
the app closed, only `appearance` reaches it, and the flavour it shows can be
stale until the next `theme cycle` or `theme set`.

The window is frosted glass instead. `window_blur` in
[`layouts/eric.json`](../herdr-app/layouts/eric.json) blurs the desktop behind it,
and each Catppuccin theme file gives three colours some transparency: `canvas`
(behind everything, `3d` = 24%), `chrome` (the tab bar and sidebar, `4e` = 31%)
and `background` (the panes, `5e` = 37%). They stack, so panes end up about 52%
solid, the tab bar 47%, the sidebar 63% and the gaps 24%. A terminal cell can't be
partly see-through, so boxes that programs paint stay solid, such as Pi's tool
panels and your own messages. How strongly the desktop is
blurred is macOS's choice; Herdr 0.1.16 only has blur on or off, and off makes the
window solid. Neovim turns off its own
background inside the app ([`nvim/lua/theme.lua`](../nvim/lua/theme.lua)). To
make it less see-through, raise those alpha suffixes; `ff` is solid. The app
re-reads a theme file when its theme changes or when it starts. `herdr-app shot`
draws the app without the desktop, so it cannot show this effect.

The terminal font is Maple Mono NF, set by `font` in
[`layouts/eric.json`](../herdr-app/layouts/eric.json) and installed by the
[`Brewfile`](../Brewfile), for its handwriting-style italics (Neovim comments,
Pi's "Thinking"). The app takes one font for everything, so the italics can't
come from a second family. Without the font installed, the app falls back to
JetBrains Mono. The mods use `ui_font`, Nunito (same file, also in the
Brewfile), a rounded font that sits well next to Maple Mono.
A newly installed font shows after the app restarts.

The sidebar is the exception: it uses SF Pro Rounded at medium weight, with
Space names and headings semibold, and its grey text one step darker than the
theme's (lighter on the dark flavours). Nunito is one variable-font file, and
the app draws only its regular weight, so bold text in Nunito shows regular.
SF Pro Rounded has a file per weight. It is not in the Brewfile (it comes from
[Apple's fonts page](https://developer.apple.com/fonts/)); which font the
sidebar shows without it has not been checked. The font, the weights and the darker greys
are set in [`spaces-tree`](../herdr-app/mods/spaces-tree/main.js)
(`SIDEBAR_FONT`, `ink`).

## Moving the terminal Herdr session

`herdr-import` reads `~/.config/herdr/session.json` and makes each workspace a
Space: same name, tabs and splits, every pane in its folder, and Pi panes running
`pi --session <file>` on their conversation. Spaces join their Personal/Work
environment. It skips workspaces it already imported
(`~/.local/state/herdr-app/import.json`).

It never resumes a conversation terminal Herdr still has open: two Pi processes on
one session file can corrupt it. So the move is one sitting, for example:

1. 21:00: every agent is idle. Note anything a pane runs besides Pi (a dev
   server): it comes back as a plain shell.
2. 21:01: `herdr-import --dry-run` lists what will be made.
3. 21:02: `herdr server stop`. Every terminal Herdr pane ends; the conversations
   are safe on disk.
4. 21:03: `herdr-import`. Spaces appear in the app with Pi reopened.

To move one workspace at a time instead: copy `session.json`, close that
workspace in terminal Herdr, then `herdr-import --from <copy> --workspace w3`.
`--shells-only` rehearses without resuming anything.

Lost in the move: split sizes (all come back even; drag or
[resize](#resizing-panes)), scrollback,
and programs other than Pi.

## What the app cannot do

Terminal Herdr settings with no app equivalent:

- **Copy mode, resize mode (`C-a Space`), pane rename:** the app has no command
  for them. Select with the mouse and `Cmd+C`. Resize with
  [`Ctrl+Alt+arrows` or `C-a H/J/K/L`](#resizing-panes), or drag a pane's
  edge. There is no copy-on-select.
- **Attention-coloured pane borders:** the pane header carries the colour
  instead.
- **Alerts:** the app's own sound and corner toast when an agent needs you or
  finishes unseen (Settings → Alerts); `ui.toast` settings do not apply, and the
  `eric` layout shows only those notes and errors ([Notifications](#notifications)). The app
  bundle includes macOS notification delivery, but whether it posts to
  Notification Center has not been checked here.
- **Output after a reboot:** closing the window and updating the app or
  herdr-core keep every terminal's output; a reboot or logout loses it
  (`experimental.pane_history` kept it). Pi conversations still reopen with their
  history ([above](#after-a-reboot)).
- **Detach and config reload:** not needed; the window can close at any time and
  reloads files itself.

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| An edit here does nothing | The app did not see it: `touch -h` the link under `~/.config/herdr-app/`, then `herdr-app status` |
| `C-a H/J/K/L` or `Ctrl+Alt+arrows` move nothing | The tab is zoomed (`C-a z` unzooms), there is no split that way, or the pane is as small as dragging allows. On an app older than 0.1.17 (`herdr-app --version`) `pane.resize` does not exist |
| `C-a u`, `C-a ;` or `C-a t` does nothing | Another layout is showing (`herdr-app status` → `layout`): `herdr-app do layout.switch --name eric` |
| `herdr-app status` lists `resolves outside the application directory` | A mod imports another file; mods must be one `main.js` (see above) |
| The sidebar does not come out at the right edge | The sidebar is pinned in the panel (`C-a b` unpins it), Herdr is not the app in front (click it first), or the drawer was dragged to another edge: open it there and drag it back to the right edge, where it settles. `herdr-app status` shows where it is under `floats` |
| The sidebar shows every Space | spaces-env is not loaded: the status bar has no `Personal | Work` pill. Switch to `eric` |
| Another computer's Spaces are all Personal, or differ from its own app | That computer's Herdr app keeps the real list. Check `hc exec --on <machine> cat .config/herdr-app/shared.json \| jq '."spaces-env".assign'`; this app takes it within 15 s while the window is in front |
| `●` To review or `■` Saved differs between two computers | The other computer's app has an older `next-agent`: pull dotfiles there, then `touch -h ~/.config/herdr-app/mods/next-agent/main.js` there. A conversation neither app has labelled yet (no `next-agent.read` in `hc get <t> \| jq .labels`) keeps each app's dot until you focus it once |
| A worktree shows its branch, not its pull request | Lookups run every 30 s for the shown Space, 5 min for others, and need `gh auth status` to pass. The cache is the `spaces-tree` mod's localStorage in `~/.config/herdr-app/data/` |
| A Pi conversation did not reopen after a reboot | It started before the `herdr-app-resume` extension existed (no `pi.session` label): reopen it by hand with `pi --session <file>`; `/reload` running ones once idle |
| A review Space shows in the tree, not under Reviews | Its terminal lost the `review.pr` label (`hc get <t> \| jq .labels`). `hc label <t> review.pr=<link>` puts it back |
| A Pi conversation stays `Pi` or `Naming…` | Its Pi started before the extension learned `hc` labels: `/reload` it once idle. `hc get <t> \| jq .labels` shows `task_summary_error` |
