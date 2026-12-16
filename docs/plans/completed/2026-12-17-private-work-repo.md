# Keep work set-up in a private repository

**Status:** Complete
**Scope:** `bin/dotfiles-link`, `pi/extensions/selective-skills.ts`,
`pi/skills/pr/`, `pi/prompts/rho.md`, `omp/TOOLING.md`,
`lib/workspace-context-mcp/`, docs; the private
`~/dotfiles-work` repository and its links under `~/.pi/agent/skills/`,
`~/Desktop/projects/DE/` and `~/.herdr/worktrees/`.

## Objective

Work-only set-up that names customers or internal process lives in a private
repository, versioned and backed up, and reaches agents only in work sessions.
This public repository keeps only generic hooks and paths.

## Non-goals

- Rewriting this repository's public history.
- Moving MCP registrations, `/slack` or `watch-issue` (listed in the audit as
  later candidates).

## Context and constraints

- This repository is public. The audit that chose what to move names
  customers, so it lives in the private repository
  (`docs/2026-12-17-dotfiles-audit.md` there).
- The DE workspace guide was plain files outside any repository.

## Acceptance criteria

- [x] `~/dotfiles-work` exists with its own `links`, README and AGENTS.md, and
      is pushed to a private GitHub repository.
- [x] `dotfiles-link --repo ~/dotfiles-work` deploys it, and neither
      repository's check reports the other's links.
- [x] The review-tier skill is on in sessions under `~/Desktop/projects/DE`
      and their Herdr worktrees, and absent elsewhere.
- [x] The `pr` skill's tier step names no organisation.
- [x] Customer GCP project IDs are out of this repository's current files.

## Approach

1. Add `--repo DIR` to `dotfiles-link`.
2. Move the work set-up into `~/dotfiles-work` and link it back.
3. Scope the review-tier skill to the DE folder and make the `pr` skill's tier
   step depend on it being loaded.

## Progress

- [x] Work set-up moved into `~/dotfiles-work` and linked back (47 links).
- [x] Customer GCP project map moved out of `omp/TOOLING.md`.
- [x] Private GitHub repository created and pushed.

## Decisions

- **Same linker, `--repo DIR`:** reuses `dotfiles-link`'s safety checks instead
  of a second script. Its unlisted and stale checks only consider the checkout
  being linked.
- **Skills linked into `~/.pi/agent/skills/`, scoped by `selective-skills.ts`:**
  no `pi/settings.json` change; OMP also sees the skill, unscoped.
- **Herdr pointers listed per file:** mirroring `~/.herdr/worktrees/` would
  make every check walk every worktree.

## Verification

- `PYTHONDONTWRITEBYTECODE=1 /usr/bin/python3 -m unittest discover -s lib/dotfiles-link -p 'test_*.py'`
  (repository root) — passed, 30 tests; the new `--repo` test fails on the
  previous script.
- `node --test pi/extensions/selective-skills.test.mjs` — passed.
- `node --test lib/workspace-context-mcp/*.test.mjs` — passed, 36 tests; the
  new symlink test fails on the previous `layers.mjs`, which listed the linked
  guides and cards with `Dirent.isFile()` and found none.
  `bin/workspace-context-mcp doctor` on the real workspace: 34 cards and
  6 guides.
- Both `links` files applied to one empty temporary home, then both checks —
  passed, nothing to review.
- Real Pi SDK sessions with a fake model: review-tier loaded in a DE repository
  and a Herdr worktree of it, not in this repository; the DE guide still loads
  through its link — passed.

## Risks and recovery

- A tool that writes by replacing a file would turn a link into a plain file;
  `dotfiles-link --repo ~/dotfiles-work check` then reports a conflict.
- To undo: move each file from `~/dotfiles-work` back over its link.

## Outcome

Work set-up lives in `~/dotfiles-work` and is linked into place; this
repository only names its paths. Neutral names for the customer examples in
tests and docs follow in a separate PR. Customer GCP project IDs remain in
public Git history, which is not rewritten.
