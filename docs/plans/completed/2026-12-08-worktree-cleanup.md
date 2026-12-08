# Clean up finished worktrees from the Herdr app

**Status:** Complete
**Scope:** `bin/worktree-cleanup`, `lib/worktree-cleanup/`, the `popups` mod,
`herdr-app/keys.json`, docs. Deletes worktree folders and closes Herdr Spaces
when used.

## Objective

One key (`C-a C-x`) shows every worktree on this Mac sorted into Finished, Your
call and Kept, and removes the ticked ones with their Spaces, without losing
uncommitted work, unread conversations or branches. It repeats by hand what was
done once on 2026-12-08 (49 worktrees removed, 57 Spaces down to 51).

## Non-goals

- Deleting branches, local or on GitHub.
- Worktrees on another computer, or `/rho`'s `/tmp` worktrees.
- A native (gpui) dialog: the popup terminal matches `C-a t` and `C-a R`.

## Decisions

- **Logic in one tested Python script, UI in the same script (curses):** the
  safety rules need git, `gh`, `lsof`, `ps`, `hc` and `herdr-app`, which a mod
  can only reach through `exec`; a script is testable with fakes like
  `bin/review`, and also usable from a shell (`--list`, `--json`).
- **Three groups, only Finished pre-ticked:** a worktree with nothing
  committed but a Space, an unread or Saved conversation, or ignored files that
  differ from the main checkout is removable but never ticked for you.
- **An open pull request on the branch name wins over a merged one at HEAD:**
  found live (`task/make-phone-validation-more-tolerant`: #501 merged at HEAD,
  #503 open on the same branch), so the branch is still in use.
- **Recheck before each removal**, skipping a worktree whose group got worse,
  whose HEAD moved or that gained a Space; `git worktree remove` without
  `--force`.
- **Pull requests per repository:** one `gh pr list --state all --limit 300`
  per GitHub repository, then `--head <branch>` only for branches it misses.
- **Ignored files** are checked only for worktrees that could go (the slow
  part); known generated folders and copies identical to the main checkout
  do not count.

## Verification

- `PYTHONDONTWRITEBYTECODE=1 /usr/bin/python3 -m unittest discover -s lib/worktree-cleanup -p 'test_*.py'`
  — passed, 18 tests (2026-12-08).
- `node --test lib/herdr-app-mods/*.test.mjs` — passed, 228 tests, including the
  popup command, key and palette entry.
- `worktree-cleanup --list` on this Mac — passed: 48 worktrees in about 8 s,
  0 Finished, 8 Your call, 40 Kept, nothing changed.
- `herdr-app check ~/.config/herdr-app/mods/popups` — passed; `herdr-app status`
  shows no errors after `touch -h` on the popups files and `keys.json`.
- The checklist screen against real data, rendered in a pseudo-terminal
  (pyte, 130×36) — looked right. Not seen in the live popup.

## Risks and recovery

- A removed worktree comes back with the `restore` command in
  `~/.local/state/worktree-cleanup/removed.jsonl`; an ended Pi conversation
  with `pi --session <file>` from the same line.

## Outcome

Live on this Mac after `dotfiles-link apply` linked `~/.local/bin/worktree-cleanup`.
Not yet run through `C-a C-x` in the live window or from the palette. Other
computers need a `git pull` and `dotfiles-link apply`.
