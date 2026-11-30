# Restore working workstation configuration links

**Status:** Complete
**Scope:** Existing dotfiles deployment under this Mac's home; Zsh PATH typo;
Pi compact footer compatibility with the installed runtime.

## Objective

Restore the workstation's managed shell, editor, terminal and helper configuration
after the repository moved from nested Stow paths to its current flat layout.

## Context and constraints

- Initial `bin/dotfiles-link check`: 0 correct links, 110 creates, 139 repairs,
  6 dangling removals, and 2 real-file conflicts.
- Preserve the existing untracked completed reconciliation plan and the unrelated
  provider-native compaction plan.
- Keep local `~/.pi/agent/settings.json` (provider/model preferences) and
  `~/.local/bin/tailscale` (working application launcher) unchanged.
- Do not install packages, restart applications, regenerate theme state, read
  credential/session stores, or start a live Pi session.

## Acceptance criteria

- [x] All reviewed nonconflicting managed links resolve to current sources.
- [x] Only the two intentionally retained local overrides remain in link checks.
- [x] A clean interactive shell loads the managed config and helper commands.
- [x] Existing local overrides remain byte-for-byte unchanged; rollback metadata
  records every affected symlink outside the repository.

## Approach

1. Rehearse the full manifest in an empty temporary home and test the linker.
2. Record existing link values and apply only the reviewed creates, repairs and
   dangling removals, using the linker's guarded per-target operations.
3. Correct the obsolete Spicetify home path in the canonical Zsh source.
4. Check live link resolution, shell startup, and offline Pi extension loading.

## Progress

- [x] Located obsolete deployed paths and reproduced missing ZDOTDIR/aliases.
- [x] Rehearsed 251 manifest links successfully in a temporary home.
- [x] Restored 139 dangling links, created 110 missing links, removed 6 obsolete
  dangling links, and verified every resulting target.
- [x] Corrected Spicetify's path to `$HOME/.spicetify` in `zsh/zshrc`.
- [x] Fixed compact-ui's lazy footer crash when installed Pi 0.87.1 lacks
  `getMcpServers`; config-file MCP counts remain available.
- [x] Validated outcomes and recorded recovery information.

## Decisions

- **Preserve local overrides:** existing Pi preferences select a different
  provider/model from the repository; silently replacing them would change user
  choices. The local Tailscale launcher already runs the same application.
- **Scope deployment to nonconflicting targets:** full `dotfiles-link apply`
  correctly refuses with either override present. Use its existing guarded
  operations for reviewed nonconflicting targets; never remove the overrides to
  force a full apply.
- **No Herdr upgrade:** installed stock Herdr 0.9.0 reports three unsupported
  custom UI keys. Repairing links does not install the repository's patched
  binary, regenerate configuration, or replace the running server. This known
  integration gap remains visible rather than removing desired custom settings.

## Verification

- `bin/dotfiles-link check` — failed before repair with the counts above.
- Empty-home `apply --quiet` then `check --quiet` — passed, 251 links; no docs or
  archive paths deployed.
- `PYTHONDONTWRITEBYTECODE=1 /usr/bin/python3 -m unittest discover -s lib/dotfiles-link -p 'test_*.py'`
  — passed, 29 tests.
- `bin/dotfiles-link check --quiet` after repair — exits 1 only for the two
  intentionally retained real files: 249 links correct, zero creates, repairs,
  removals or review warnings.
- Clean-environment PTY `/bin/zsh -lic` from `/private/tmp` — passed with no
  startup warnings: correct ZDOTDIR, managed ls alias, brew/gls/nvim/node/pi and
  helper command resolution, and correct Spicetify PATH entry.
- `/bin/zsh -n` for each of `zsh/{zshrc,zshenv,zprofile}` — passed.
- Isolated `bun test ./pi/extensions/compact-ui/index.test.ts` — passed, 9 tests
  and 32 assertions, including actual footer rendering with and without the API.
- Delegated isolated offline Pi loader and strict public-type checks — passed
  for all 15 repository extension entry points against installed Pi 0.87.1.
  No real session or network requests; loader alone does not test session hooks.
- `theme status` — state preserved, Latte/1.0; Alacritty overlay exists; no tmux
  server or Neovim instances. Herdr config diagnostic reports the gap below.
- `herdr config check` — failed: installed Herdr 0.9.0 does not recognize
  `ui.dim_unfocused_panes`, `ui.focused_pane_heavy_borders`, or
  `ui.unfocused_pane_opacity`; these are features of the repository's custom build.
- Full real Pi session and normal Neovim startup — not run: Pi may poll
  account/MCP endpoints and Neovim may install missing parsers/tools.
- `git diff --check` — passed.

## Risks and recovery

Configuration becomes available to consumers immediately through repaired links.
Original link targets and missing paths are recorded in
`/Users/ericzheng/Documents/Codex/2026-11-03/why-ar/work/dotfile-link-recovery.json`;
the two protected local files' SHA-256 hashes were unchanged after repair.
Rollback must refuse to overwrite paths changed after this repair.

## Outcome

Managed configuration now resolves to current repository sources and a fresh
shell loads it successfully. Pi's compact footer handles this Mac's older runtime.
Local Pi preferences, the Tailscale launcher, generated theme/Herdr state, and
unrelated work were preserved. The two real-file manifest conflicts and the
stock Herdr/custom-config mismatch remain explicitly reported. No installs,
application restarts, commits, pushes, or live provider requests were performed.
