# Reconcile this workstation with dotfiles desired state

**Status:** Complete
**Scope:** Active Stow packages, Homebrew dependencies, Pi/OMP installation and plugins, generated theme/Herdr configuration, and stale host-specific paths

## Objective

Make this Mac consume every active tracked configuration and satisfy every declared dependency without overwriting credentials, histories, application data, current theme choices, or unrelated software.

## Non-goals

- Remove formulae, casks, applications, or runtime data merely because the Brewfile does not declare them.
- Stow archived packages or documentation.
- Replace secrets, Git identity, Pi/OMP sessions, Herdr session state, or other intentionally local configuration.
- Interrupt the running Herdr server or active terminal applications solely to pick up on-disk updates.

## Context and constraints

- The worktree was clean before the audit.
- Package-level Stow dry-runs were clean except for an unmanaged `~/.local/bin/pi`, a real `~/.config/gh/config.yml`, and missing links from newer `omp` and `pi` package content.
- The real GitHub config has the same effective values as the tracked source; `hosts.yml` remains local and untouched.
- The unmanaged Pi launcher belongs to an npm installation under `~/.local/lib`; the tracked wrapper needs a second Pi executable later on `PATH` before it can own `~/.local/bin/pi` safely.
- The Brewfile audit found 31 missing formulae, 20 outdated declared formulae, six manually installed or missing declared casks, and one outdated declared cask. Undeclared software is not evidence of drift because the Brewfile is not a cleanup manifest.
- Active OMP JSON contains `/Users/eric/...` paths that do not exist on this Mac. Current Mason tools live under `/Users/ericzheng/.local/share/nvim/mason/`; the active nvm runtime is under `/Users/ericzheng/.nvm/versions/node/`.
- OMP 18.1.9 is installed through its standalone updater. Comparison with v18.1.5 found an unchanged Claude Code fingerprint; v18.1.9 centralises the same session header, adds a prompt-cache-key fallback, and adds general API-key head caching that explicitly skips the already-anchored OAuth head.
- Theme selection, Herdr topology/plugin ledgers, OMP/Pi state, application preferences, and credentials are runtime state rather than drift.

## Acceptance criteria

- [x] Every active Stow package has a clean package-only dry-run, including `bin`, `gh`, `omp`, and `pi`.
- [x] Every Brewfile dependency is installed and current according to `brew bundle check`.
- [x] Tracked active configuration contains no stale `/Users/er/...` paths and every replacement executable exists.
- [x] The tracked Pi wrapper delegates to a working npm-managed Pi installation and the deployed extensions load.
- [x] Approved OMP plugins are installed and discoverable.
- [x] Theme, Herdr, shell, tmux, Neovim, OMP, Pi, GitHub CLI, and relevant config parsers pass focused live checks.
- [x] Intentionally local state and undeclared applications remain untouched.

## Approach

1. Repair non-portable tracked paths and setup instructions at their canonical owners.
2. Install the underlying Pi runtime, migrate the two real-file Stow conflicts into a timestamped recovery directory, and stow all active packages.
3. Bring declared Homebrew dependencies and approved OMP plugins into the recorded state, handling cask ownership explicitly rather than deleting application data.
4. Regenerate owned outputs, re-link integrations where documented, and exercise each live-safe consumer.
5. Record evidence, move this plan to `completed/`, and leave the repository with only the intentional reconciliation changes.

## Progress

- [x] Read repository architecture, engineering, quality, setup, and execution-plan guidance.
- [x] Audited every active package independently with Stow.
- [x] Classified package-manager drift, Stow conflicts, runtime state, stale host paths, and the OMP transport version boundary.
- [x] Repaired tracked paths/setup ownership, advanced the reviewed OMP route, migrated both real-file conflicts, installed Pi 0.84.4, and stowed the missing `bin`, `gh`, `omp`, and `pi` leaves.
- [x] Verified every affected boundary and re-ran all package-only Stow dry-runs.

## Decisions

- **Preserve undeclared software:** the Brewfile declares required and preferred tools, not an exclusive cleanup set; removing 130 extra formulae or six extra casks would be destructive and unrelated.
- **Preserve runtime choices:** the current Latte/1.0 theme, credentials, histories, plugin ledgers, and sessions are valid local state even when they differ from bootstrap defaults.
- **Use recoverable conflict migration:** real files displaced for Stow will be moved into `~/.local/state/dotfiles-reconcile/2026-09-04/`, not deleted.
- **Advance the reviewed Anthropic route to OMP 18.1.9:** the v18.1.5..v18.1.9 source comparison found the same Claude Code 2.1.257 / SDK 0.112.1 fingerprint, equivalent OAuth headers and betas, and no conflicting OAuth cache change. The adapter already sends the authoritative session id; retain fail-safe equality checks for future versions and use OMP's standalone updater instead of the absent Homebrew formula.
- **Keep administrator-owned applications outside the Brewfile:** Homebrew disables the Alacritty cask after its Gatekeeper check, while Tailscale's package requires an interactive administrator prompt. Preserve the working Alacritty 0.17.0-dev and Tailscale 1.102.3 bundles, document their separate installation, and provide the documented Tailscale CLI wrapper. Remove the redundant Temurin cask because Homebrew `jdtls` owns a working OpenJDK dependency.
- **Use the configured Python and TypeScript servers:** replace the stale `basedpyright` declaration with `ty`, which both Neovim and OMP select. Register TypeScript's fixed version-5 runtime under a custom OMP server key so Homebrew TypeScript 7 cannot switch the project to the incompatible native server.

## Verification

- `git status --short` — passed before changes: clean.
- Package-only `stow -n -v -t "$HOME" <package>` for all 13 active top-level packages, including `docs` — passed after reconciliation with no links or conflicts proposed.
- `brew bundle check --verbose --file=Brewfile` — passed: every declared formula and cask is satisfied.
- Active-path search plus `jq empty` and executable checks — passed: no `/Users/er/...` remains; OMP LSP, DAP, and MCP JSON parse; TypeScript 5.9.3 and each configured executable exist.
- `bun test ./pi/.pi/agent/extensions/omp-anthropic-route/*.test.ts` and focused `bun build` — passed: 11 tests, zero failures, and a successful bundle.
- `pi --version`, `pi --list-models`, and the wrapper's `--skill` rejection path — passed with Pi 0.84.4 and all deployed extensions loading.
- `omp --version`, `omp update --check`, `omp plugin list`, and fresh-process TypeScript/Python LSP symbol lookups — passed with OMP 18.1.9, all three approved plugins, `alignSystemBlocks`, and `ENVIRONMENTS`.
- `theme apply`, `theme status`, `herdr config check`, `herdr status server`, and `herdr plugin list` — passed; Latte/1.0 regenerated, Herdr 0.8.2 remained compatible, and both tracked plugins are enabled.
- PTY-backed `zsh -ic`, nvm Node/npm/npx resolution, isolated tmux configuration load, and headless Neovim `checkhealth` — passed.
- `gh auth status`, `gcloud version`, `bq version`, Tailscale CLI, Ghostty config load, Alacritty/WezTerm versions, and AeroSpace restart/reload — passed. AeroSpace client/server are both 0.21.3-Beta after the cask update.
- Local Markdown link validation — passed for 34 active files with no broken relative links.

## Risks and recovery

- Homebrew cask adoption may reject manually installed or older app bundles; preserve application data and use cask replacement only for the bundle itself.
- Formula upgrades can change behaviour across tools; verify the commands consumed by tracked configuration after the bundle converges.
- Replacing the Pi launcher before installing a downstream executable would make `pi` unusable; install and test the nvm-global package first.
- Do not restart Herdr while it owns the current session. Installed/configuration changes may activate on its next natural restart.
- Restore displaced real files from the recovery directory and re-stow the affected package to recover from a migration error.

## Outcome

The workstation now consumes every active Stow package, satisfies the Brewfile, and runs the configured shell, editor, terminal, workspace, agent, cloud, and GitHub paths. Real-file conflicts and obsolete broken shims remain recoverable under `~/.local/state/dotfiles-reconcile/2026-09-04/`; credentials, sessions, undeclared software, and local theme choices were preserved.
