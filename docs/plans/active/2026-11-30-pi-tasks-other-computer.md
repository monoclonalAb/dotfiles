# Pi Tasks from another computer's Space

**Status:** Active
**Scope:** `herdr-app/mods/popups`, `herdr/plugins/task-launcher`, their docs; the
other Mac's dotfiles checkout (deployment only).

## Objective

`C-a t` in the Herdr app, in a Space that lives on another computer (Settings →
Machines, for example `erics-macbook-pro-2`), starts the Pi task on that computer:
its repository, worktree, Pi and logins. The new Space opens and takes focus in
the window you are at. Before this, the form started on this Mac in the other
computer's folder and failed with `cannot start "/usr/bin/env": No such file or
directory`.

## Non-goals

- Terminal Herdr's `C-a t` (its plugins already run on the machine's server).
- Making the local app path use the handoff, or changing its shell-tab cleanup.
- Reviews (`C-a v`) of agents on another computer.

## Context and constraints

- A program on the other computer cannot call this window: its terminals get only
  that computer's `hc` socket (checked: no app socket in a remote terminal's
  environment), and `herdr-app` there talks to that computer's own window.
- The app's mod API can run commands and read files there (`exec`/`readTextFile`
  with `on`) and start Spaces there (`space.new {machine, argv}`).
- `hc wait <t> --timeout 1 --json` answers `reason: "timeout"` (exit 0) while the
  form runs, `reason: "exit"` when it ends, and exit 3 `not_found` once a `--rm`
  terminal is gone.
- The other computer runs its own copy of the launcher from its dotfiles checkout,
  so it needs this change too (`git pull` there).

## Acceptance criteria

- [x] Remote `C-a t` runs the form on that computer, in that Space's folder (unit test).
- [x] The form makes the worktree there and writes the Space to a handoff file
  instead of calling `herdr-app`; the popups mod opens it with Pi as its only tab
  (unit tests, real Git).
- [x] An older launcher there is refused before the form opens, with what to do
  (unit test; the real other Mac reports `0.2.0-local` today).
- [x] Local `C-a t` is unchanged (unit test, PTY smoke).
- [ ] Live: a real task from a Space on `erics-macbook-pro-2` (needs the pull there).

## Approach

1. Launcher: `HERDR_TASK_BACKEND=handoff` + `HERDR_TASK_HANDOFF=<file>`;
   `app-rpc.mjs` writes `{name, folder, argv}` there; `TaskLaunch` skips the
   shell-tab cleanup for a handoff. Version 0.3.0 marks support.
2. Popups mod: find the Space's machine, check the launcher version there, open
   the form with `hc run --on`, wait for the handoff, open the Space.
3. Tests, docs, then the live check after the other computer has the change.

## Progress

- [x] Steps 1–3 in source; unit tests pass (see Verification).
- [x] Deployed: `203ba0d` pushed; `git pull --ff-only` on `erics-macbook-pro-2`
  (launcher `0.3.0-local`; there `launch.sh --check` OK with npm Pi 1.7.0, and
  `app-rpc`/`task` tests passed, 42).
- [ ] Run a real task from one of its Spaces.

## Decisions

- One-way handoff file instead of a request/reply relay: the only call that needs
  this window is the Space itself, and `space.new {argv}` makes Pi its only tab.
- `handoff` is its own backend value so an older launcher fails before any Git
  change ("Open Pi Tasks from inside Herdr.") instead of driving the other
  computer's window; the mod also checks the version first.
- The mod polls the handoff once a second with `hc wait --timeout 1`, which also
  returns at once when the form exits.

## Verification

2026-11-30, this Mac (`Erics-MacBook-Pro-3`):

- Before: `hc run --cwd /Users/eric/Desktop/projects/personal/beacon -- /usr/bin/true`
  (what the old `C-a t` did in that Space) failed with `cannot start "/usr/bin/true":
  No such file or directory`.
- `node --test herdr/plugins/task-launcher/*.test.mjs`: passed, 101 (1 new: a
  handed-off launch makes the worktree, writes the handoff 0600, calls no `herdr-app`).
- `node --test lib/herdr-app-mods/*.test.mjs`: passed, 204 (9 new in
  `test_popups.test.mjs`).
- `python3 herdr/plugins/task-launcher/pty-smoke.py`: passed (terminal Herdr path).
- `launch.sh form` with `HERDR_TASK_BACKEND=handoff HERDR_TASK_HANDOFF=relative.json`
  in a PTY: stops at once with "HERDR_TASK_HANDOFF must be an absolute file path."
- `herdr-app check` on `popups`: passed (its "stranded script tasks" warning also
  shows for the unchanged mod); after `touch -h`, `herdr-app status`: `"errors": []`.
- The mod's probe over `hc exec --on erics-macbook-pro-2` prints `/Users/eric` and
  `version = "0.2.0-local"`: the old launcher there would be refused.
- Empty-home link check: passed. `dotfiles-link check`: one create, the new test file
  under `~/.local/lib/herdr-app-mods/` (not applied; nothing runs it from there).
- Not run: a real task from a remote Space, and whether the dialog shows a remote
  terminal (overlays take layout blocks, which show remote terminals in tabs).
