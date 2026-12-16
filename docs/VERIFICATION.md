# Verification runbook

Run commands from the repository root unless stated otherwise. Choose only the
rows relevant to the change; there is no single repository-wide test command.
Read the check's source before executing it if its side effects are unfamiliar.
A missing prerequisite is a reported gap, not permission to install it silently.

## Source-only checks

These do not deploy configuration or intentionally contact running applications.
Use temporary directories outside the repository for generated output.

| Area | Command | Evidence and limitations |
| --- | --- | --- |
| Diff hygiene | `git diff --check` and `git status --short` | Whitespace and worktree changes, not correctness; inspect newly created files too |
| Shell syntax | [Shell syntax commands](#shell-syntax) below | Syntax only; use the interpreter in the affected script's shebang |
| Zsh syntax | [Shell syntax commands](#shell-syntax) below | Syntax only; does not exercise startup or commands |
| Zsh prompt width (`zsh/p10k.zsh`) | `PYTHONDONTWRITEBYTECODE=1 /usr/bin/python3 -m unittest discover -s lib/zsh-prompt -p 'test_*.py'` | Real zsh and Homebrew's powerlevel10k in a private tmux server, with a temporary HOME and Git repositories: a long Herdr worktree folder keeps the prompt on one 80-column line, and a 200-column pane shows a long path in full. Skipped without tmux or powerlevel10k |
| Links (`dotfiles-link`) | `PYTHONDONTWRITEBYTECODE=1 /usr/bin/python3 -m unittest discover -s lib/dotfiles-link -p 'test_*.py'`, then [the empty-home check](#documentation-and-links) | Fixture repository and temporary HOME; the second command applies the real `links` to a temporary directory. Neither reads or changes `$HOME` |
| New-Mac bootstrap install mode (`dotfiles-bootstrap`) | `PYTHONDONTWRITEBYTECODE=1 /usr/bin/python3 -m unittest discover -s lib/dotfiles-bootstrap -p 'test_*.py'` | Fixture repository and temporary HOME with an empty Brewfile and fake nvm and Herdr; runs the real `dotfiles-link` and `brew bundle check`. Covers the end-of-run failure list and exit status. Installs nothing; skipped without Homebrew and the Command Line Tools |
| Herdr attention ledger / jumps | `PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s herdr/plugins/next-agent -p 'test_*.py'` | Ledger and mocked focus API; no live server |
| Herdr next-agent terminal flow | `PYTHONDONTWRITEBYTECODE=1 python3 herdr/plugins/next-agent/pty-smoke.py` | Installed Herdr; isolated server/client in its own PTY with synthetic lifecycle reports. `HERDR_TEST_BIN=<binary>` tests a build-only binary |
| Herdr environment grouping | `PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s herdr/plugins/spaces-env -p 'test_*.py'` | Includes temporary-state concurrency tests; no live server |
| Herdr worktree PR status | `PYTHONDONTWRITEBYTECODE=1 python3.14 -m unittest discover -s herdr/plugins/pr-status -p 'test_*.py'`, then `PYTHONDONTWRITEBYTECODE=1 python3.14 herdr/plugins/pr-status/pty-smoke.py` | Real Git worktree, fake `gh` and fake/isolated Herdr; no GitHub requests. The PTY check needs a client with the `pr_*` tokens: set `HERDR_TEST_BIN=<binary>` for a build-only binary |
| Pi task launcher | `node --test herdr/plugins/task-launcher/*.test.mjs`, then `python3 herdr/plugins/task-launcher/pty-smoke.py` | Installed npm Pi/Node; temporary Git fixtures (including a local `origin`), fake Herdr/Pi, loopback naming provider, closed-tab hangup; `app-rpc.test.mjs` runs a launch against a fake `herdr-app`. No real clipboard or agent |
| Pi task launcher prerequisites | `env -i HOME="$HOME" PATH=/usr/bin:/bin /bin/sh herdr/plugins/task-launcher/launch.sh --check` | Minimal-PATH Pi/Node resolution; no model requests |
| `/rho` merge rule (`rho-may-merge`) and line history (`why`) | `PYTHONDONTWRITEBYTECODE=1 /usr/bin/python3 -m unittest discover -s lib/rho -p 'test_*.py'`, then `bin/why pi/prompts/rho.md:3` | Temporary repositories, worktree and HOME; `why`'s tests use made-up Pi and OMP sessions, a fake `gh` and the real `rg` (skipped without it). The second command reads your real sessions and may ask GitHub |
| Stop finished sessions' MCP servers (`pi-mcp-stop`) | `PYTHONDONTWRITEBYTECODE=1 /usr/bin/python3 -m unittest discover -s lib/pi-mcp-stop -p 'test_*.py'` | Real process trees of fake Pi sessions and stdio servers in a temporary HOME, fake `herdr-core`; never signals a live session |
| Pi wrapper parking (`bin/pi`) | `PYTHONDONTWRITEBYTECODE=1 /usr/bin/python3 -m unittest discover -s lib/pi -p 'test_*.py'` | Fake `pi` on `PATH` in a pseudo-terminal with a temporary HOME: a parked run waits, reports an idle Pi and reopens its session with the replayed flags on focus-in, a click or a key (not a focus-out; the click's mouse reports never reach Pi), also when started with `--parked`, and at once when `PI_PARK_FILE.now` asks (`/restart`); the animated graph on the alternate screen (Node linked beside the fake `pi`) at 12 frames a second from one zsh process under 10 MB with no Node left running, drawn again after a resize, or the note alone without Node; the animation ends on waking, on a stop and when the wrapper is killed; a stop leaves no key reader; quit and failure statuses pass through; non-interactive and non-replayable runs still `exec`. No real Pi or Herdr |
| Parked Pi's graph (`lib/pi/idle-screen.mjs`, played by `idle-screen.zsh`) | `node --test lib/pi/idle-screen.test.mjs` | Renders into a stand-in screen of many sizes and fails on text past an edge; whole loops of frames for a travelling and a breathing curve, each frame's changes applied to the last giving the next exactly, back to the first; the times, the theme's colours from a temporary HOME, one curve per session, and the command through a link as from `~/.local/lib`. Does not show it in a real terminal |
| pstack helper agents (`pi-agent`) | `PYTHONDONTWRITEBYTECODE=1 /usr/bin/python3 -m unittest discover -s lib/pi-agent -p 'test_*.py'`, then `pi-agent -m haiku -t low -p 'Reply exactly: ok'` | Fake `pi` on `PATH` and temporary HOME; no model request. The second command is one small real request |
| Herdr review popup | `PYTHONDONTWRITEBYTECODE=1 /usr/bin/python3 -m unittest discover -s lib/herdr-review -p 'test_*.py'` | Fake Herdr, `hc` and tuicr (both backends); with tuicr installed, also drives real tuicr in a PTY. No live Herdr or agent input |
| Worktree clean-up (`worktree-cleanup`) | `PYTHONDONTWRITEBYTECODE=1 /usr/bin/python3 -m unittest discover -s lib/worktree-cleanup -p 'test_*.py'`, then `worktree-cleanup --list` | Real Git worktrees in a temporary HOME with fake `herdr-app`, `hc`, `gh`, `lsof` and `ps`: which group each case lands in (merged, closed, open or reused pull request, commits after it, dirty, locked, conversations working, asking, unread or Saved, a program or terminal outside its Space, ignored files against the main checkout, GitHub signed out), removal closing the Space first and keeping the branch, the recheck that skips a changed worktree, the kept list (used while younger than `--if-older`, a second check waiting for the first, removed worktrees dropped from it), and the checklist driven in a pseudo-terminal, opening on the kept list before a slow check finishes. `--list` reads the real worktrees, app, core and GitHub and changes nothing |
| Pull request reviews (`review`) | `PYTHONDONTWRITEBYTECODE=1 /usr/bin/python3 -m unittest discover -s lib/review -p 'test_*.py'` | Fake `herdr-app`, `hc` and `gh`, real Git clones and worktrees in a temporary HOME; runs the Space's shell command with a fake Pi and the popup's prompt in a pseudo-terminal. No live app, GitHub request or agent |
| Herdr app mods' rules | `node --test lib/herdr-app-mods/*.test.mjs` | Imports each mod's `main.js` with stand-ins for the app's `gpui-kit`, `gpui-base` and `herdr` modules: next-agent's ledger and jumps and the labels that share To review and Saved between two computers' apps (a fake core), spaces-env (environments and computer switching, which Spaces the sidebar and Mission control show, and moving several Spaces at once), pull-request and title rules, the sidebar's folded worktrees and the tree a restarted sidebar draws before git answers, which row the sidebar scrolls to when focus moves, and that it stops after a scroll by hand, which panes count as Neovim editors, their names and their tab-by-tab order, pi-resume's recovery rule and the command it types (flags, `--parked`), mission-control's cards, grid and key moves, conversation-picker's matching, order and list layout (editors after conversations), the sidebar's review Spaces, its Shift- and Cmd-click picks of Spaces or conversations and the plain click that drops them, which the group bar, the `spaces-menu` menu and dialog and the keys act on (`C-a D` / `C-a :` in spaces-env, `C-a m` in next-agent, `C-a c` / `C-a C-g` in pane-keys; the focused Space or pane with nothing picked): one question before a group close, the Space you are in last, a worktree removed only after its Space closes and without `--force` unless the dialog named its uncommitted changes, a main checkout or locked worktree left alone, a Space whose panes are all picked closed whole, pane-keys' panel toggle, recent-conversation list (agents and editors), back/forward trail and its keys, zoom rule, resize keys (bound to the app's `pane.resize`) and resize repeat keys, toast-filter's rule (which notifications show), worktree-dialog's Remove (the dialog and Space close before the folder is deleted; the status bar copy deletes it once the Space's terminals stop, with `--force` for the uncommitted changes the dialog warned about, and shows a toast when git fails, Herdr can't run it, or a terminal outlives 10 s), theme-keys' `Ctrl+Shift+T` (`theme cycle`, bound only in the `eric` layout that holds the mod), popups' `C-a t` here and in another computer's Space (the launcher version check there, the form's `hc run --on`, opening the handed-back Space once), `C-a v` / `C-a V` here and on another computer's agent (`herdr-review` run there, aimed at the agent's address on that computer) and `C-a C-x` with its palette entry (the worktree clean-up popup, and its background check: every minute while the window shows, one at a time). Also checks that the configured panel and its keys expose only sidebar/Files, and that `C-a p` switches between the `eric` and `review` layouts and only there, with the review layout made of the three Review mode mods, its cards, gaps and top bar the same as the `eric` layout's sidebar, panes and tab bar (read from `eric.json`), and the mods' greys lightened as the sidebar's are. Review mode's pull request list against a fake `gh` that answers like GitHub (two pages, the 1000-result cap, incomplete results, a state chip per merge state, the UNKNOWN recheck), its keys, Viewed ticks in the state file (a lost race, the 1 MiB cap), the diff's line numbers, the pull request icons the mods write beside themselves, and the tabs, Enter on the open pull request, a Viewed click from the page and the Your review checklist. Its tour: asked for once the snapshot is in, and again after a restart while still being written; a late tour of another pull request dropped; the Guide's parts on `j`/`k`, each shown counted as seen; a part's hunks read from the snapshot's diff where the tour says; no tour, and the checklist's tour step; the Tours and Tour model settings (`review.json`'s options under the app's rules, the chosen model passed on, Write the tour asking once and never replayed after a restart). Its draft comments: threads and drafts under the right line and side, replies after their thread; drafts kept per snapshot with the rest of the state file, two writers (drafts or Viewed ticks) both kept, the 1 MiB cap; a line comment, a range made with Shift (moving the typed draft), a reply, emptying and Delete draft, the panel reopening on its draft after two restarts and after the app's, threads read once the snapshot is in, and nothing sent to GitHub. Its posting: `a` and `r` only open the review form; the form's verdict, summary and drafts posted once; a post cut off by a restart resumed with `--resume`; after a push, Post on the commit reviewed (`--accept-head`), and Submit again after a lost answer; Comment now; posted drafts leaving the state file; one post at a time. Its findings: open ones under their line and stale ones at the top; a new snapshot's findings, the tour's and the latest earlier snapshot's open ones carried over and kept with when; again after a restart, with tours off too; Mark invalid kept for the pull request, through toggles and restarts, and left out of the file list's count. Does not render a mod; use `herdr-app check` below |
| Review mode snapshots (`review-analyse`) | `PYTHONDONTWRITEBYTECODE=1 /usr/bin/python3 -m unittest discover -s lib/review-analyse -p 'test_*.py'` | Real Git repositories in a temporary HOME, a local bare repository standing in for GitHub through `url.insteadOf`, and a fake `gh`: files and +/- of added, removed, renamed and binary files, a merged pull request, a pull request over 8 MiB read in bounded pieces, a file too large to show, a push while the snapshot loads. Tours with a fake Pi: every hunk (labelled `H1`…) in exactly one part and where `diff` finds it, kept per snapshot and model; the agent's command line (no tools, extensions, skills or MCP) and environment (a home of its own, no tokens, no git configuration or credential); replies that fall back and are not kept; a run out of time stopped; two callers sharing one agent; too many hunks; an agent's error. Review threads from a fake `gh` in two pages: placed on the snapshot's current or original lines, or nowhere; ranges, cut bodies, pending comments; only GraphQL queries. Findings on lines of the head with their words, bad ones dropped; after a push, a moved line's finding open on its new line, a changed or removed one stale, never fixed. Posting against a fake GitHub with its rules: a review's range, removed-line and reply drafts on the commit reviewed, each once; answers lost after creating, replying and submitting, each ending in exactly one review; a request lost before GitHub not sent again on `--resume`; a pending review started elsewhere, a push before and during posting, a retarget, your own pull request, two submits at once, Comment now, a draft another post sent or left unsettled (also when an older post is asked again), a reply whose thread is gone, a verdict left with nothing to say, more than 99 drafts, bad drafts. No GitHub request or model |
| Review list (`review-queue`) | `PYTHONDONTWRITEBYTECODE=1 /usr/bin/python3 -m unittest discover -s lib/review-queue -p 'test_*.py'` | Temporary list, fake `gh` and `pbcopy`: add, replace, remove, the message leaving out and dropping merged and closed PRs while keeping the rest, `empty`, adds while GitHub is asked and from many sessions at once. No GitHub request or real clipboard |
| HTML artifact store (`artifact`) | `PYTHONDONTWRITEBYTECODE=1 /usr/bin/python3 -m unittest discover -s lib/artifact -p 'test_*.py'` | Temporary store, HOME and Git worktree, fake `open`; never touches the real store or a browser |
| Herdr session import (`herdr-import`) | `PYTHONDONTWRITEBYTECODE=1 /usr/bin/python3 -m unittest discover -s lib/herdr-import -p 'test_*.py'` | Fake `herdr-app` window and fake terminal Herdr server; split rebuilding, Pi resume, the still-open-conversation guard |
| Terminal Neovim opener | `PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s lib/terminal-links -p 'test_*.py'` | Hint TOML/argv and headless Neovim; GUI launches mocked |
| Workspace Context MCP | `node --test lib/workspace-context-mcp/*.test.mjs` | Temporary fixture workspace and a spawned stdio server; never reads the real workspace |
| Pi extensions (Bun) | `bun test ./pi/extensions/<name>/*.test.ts` — one command per extension | Installed npm Pi; mocked runtime/providers. Applies to `herdr-task-summary`, `herdr-app-resume`, `park-idle`, `compact-ui`, `quota-footer`, `quota-router`, `codex-fast`, `omp-anthropic-route`, `modal-vim-navigation`, `local-file-links`, `readable-transcript`, `token-speed`, `artifact-review`, `mcp-idle-stop`, `pr-strip`, `restart`, `pi-compat`, `slack-post`, `watch-issue` |
| Pi extensions (Node native) | `node --test pi/extensions/<name>/*.test.mjs` | Real Pi SDK sessions with isolated HOME and synthetic providers. Applies to `agent-stuff`, `quota-footer`, `quota-router`, `codex-fast`, `omp-anthropic-route`, `token-speed`, `artifact-review` (whose `browser.test.mjs` drives real headless Google Chrome on a temporary page and profile; skipped without Chrome), `mcp-idle-stop` (a fake stdio MCP server: stopped when idle, restarted by a codemode call), `slack-post` (a fake stdio server named `slack`: codemode calls to the three tools that add the "Sent using" line never reach it, with the hook alone and with `pi/mcp.json`'s `toolExposure` alone) |
| Pi always-on and `/skill` skills (`selective-skills.ts`) | `node --test pi/extensions/selective-skills.test.mjs` | Real Pi SDK sessions with isolated HOME, fixture skills and a faux provider: the always-on `pr` and `socratic-tutor` reach the model in new and older sessions, `/skill list`, `on`, `off` and `clear`, the footer count, and a `pr` outside `~/.pi/agent/skills/` stays optional. Does not read the real skills or render the TUI picker |
| Pi agent-stuff public API | `node pi/extensions/agent-stuff/typecheck.mjs` | Installed `tsc` and Pi public types |
| Pi update check runner (`pi-compat-check`) | `PYTHONDONTWRITEBYTECODE=1 /usr/bin/python3 -m unittest discover -s lib/pi-compat -p 'test_*.py'` | Fake suites, fake npm Pi and temporary state: results, `--if-new`, `--status`, the one-run lock, timeouts and termination; every file named in its `SUITES` exists. Does not run the real suites |
| Workflows that rely on Pi internals, against the installed Pi | `pi-compat-check` (from any folder) | Runs the 19 suites in [`SUITES`](../bin/pi-compat-check) (about 90 s) and saves the result under `~/.local/state/pi/compat/<version>/`, which the `pi-compat` extension reads: a run replaces the footer status in every Pi session. `--status` shows the last result |
| Pi terminal flows | `PYTHONDONTWRITEBYTECODE=1 python3 pi/extensions/<name>/pty-smoke.py` | Fullscreen Pi in its own PTY with isolated HOME. Applies to `quota-router` (account picker/main selection), `quota-footer` (which also covers `compact-ui`), `modal-vim-navigation` (cursor-shape sequences, Vim edits through a clipboard stand-in, transcript keys) and `pi-compat` (the deployed extension starts the real check script with a fixture suite; a saved failure shows in the footer) |

Run Pi suites as separate commands: some install module mocks for the installed
Pi packages. None make real provider requests, so they do not prove provider
acceptance, billing, or rendered UI.

### Closing the pane in pseudo-terminal tests

A terminal program that keeps files while it runs (a park file, a request, a pid
file) needs a test that closes its pane the way `hc kill` does, then checks the
files are gone:

1. Run it under the shell that starts it for real, interactive:
   `zsh -fic '<command>'`. Make the pseudo-terminal the controlling terminal
   (in Python, `start_new_session=True` and `TIOCSCTTY` in `preexec_fn`).
2. Bring it to the state that holds the file.
3. Send `SIGHUP` to the shell, then close the pseudo-terminal's master side.
4. Check that its state folder is empty.

Closing only the master is not enough: on 2026-11-25 the `pi` wrapper's park file
survived `hc kill` under zsh, and only this order reproduced it. Read the master
side with `select`, so closing it does not hang a reader blocked in `read` on
macOS.

### Shell syntax

Parse each file separately; passing several filenames to a shell does not check
all of them. The subshells below stop on a failed parse without exiting the
operator's shell.

```sh
(
  for file in bin/pi bin/dotfiles-update bin/install-herdr-focus bin/workspace-context-mcp bin/gmail-mcp bin/npm-mcp bin/tailscale; do
    sh -n "$file" || exit 1
  done
)
bash -n bin/theme
bash -n bin/dotfiles-bootstrap
sh -n herdr/plugins/task-launcher/launch.sh
(
  for file in zsh/zshenv zsh/zshrc zsh/zprofile; do
    zsh -n "$file" || exit 1
  done
)
```

## Documentation and links

1. Resolve relative Markdown links and local HTML `src`/`href` targets from the
   containing document, including heading fragments. Exclude illustrative code
   blocks and remote URLs from filesystem checks. Skill examples naming paths in
   other repositories are prerequisites, not missing dotfiles files.
2. Verify new/renamed headings still match incoming links. Check commands and
   factual claims against their source owner, not just link existence.
3. Confirm the whole `links` file applies to an empty home and deploys nothing
   from `docs/` or `.archive/`:

   ```sh
   (
     t=$(mktemp -d) || exit 1
     trap 'rm -rf "$t"' EXIT
     bin/dotfiles-link apply --quiet --home "$t" &&
       bin/dotfiles-link check --quiet --home "$t" &&
       ! find "$t" -type l -exec readlink {} + | grep -e '/docs/' -e '/\.archive/'
   )
   ```

   Expected: exit 0, and the second line reports nothing to create or review.
   This writes only inside the temporary directory.
4. For layout changes, run the read-only `bin/dotfiles-link check` against the
   real `$HOME` and inspect every proposed action and conflict. A pending
   `create` is not the same as a deployed file. Never resolve a conflict with
   deletion or a blanket move of app state.
5. If the check also lists unrelated pending actions, do not run `apply`. Create
   only your new link by hand from its exact `create <target> -> <source>` line
   (`ln -s "$PWD/<source>" <target>`), then re-run the check to confirm it no
   longer appears. Leave the other actions to their owner.

Link validation is currently a manual or ad-hoc check, not an enforced repository
command; see [Q-002](QUALITY.md#open-technical-debt).

## Host diagnostics and live checks

These read deployed configuration or run application code. Review prerequisites
and side effects first; use them when the affected live path is in scope.

| Area | Check | Boundary / caution |
| --- | --- | --- |
| Shell | `zsh -ic 'exit'`, then the affected command | Runs startup hooks and may write local caches. Record warnings even if exit status is 0 |
| Theme | `theme status`, then inspect the affected consumer | Diagnostic only; a status report does not prove visual updates. `theme apply`, `set`, `cycle`, and `opacity` write outputs and reload consumers |
| Herdr config | `herdr config check` | Checks generated deployed config, **not** an unstaged or ungenerated base-file edit |
| Herdr review target | `HERDR_ACTIVE_PANE_ID=<pane> HERDR_ACTIVE_TAB_ID=<tab> bin/herdr-review --check [--branch]` inside Herdr | Read-only: resolves the agent, directory, branch range and tuicr command; opens nothing |
| Pi Tasks native UI | [Pi Tasks verification](../herdr/plugins/task-launcher/README.md#verification) | Needs the deployed plugin and regenerated config; keep the task text empty |
| tmux | `tmux source-file ~/.config/tmux/tmux.conf` | Changes the running server and executes configured hooks/plugins; not syntax-only |
| Neovim | `nvim --headless '+qa'`, then `nvim +checkhealth` when appropriate | Startup can bootstrap/download plugins and language tools; only run against a reviewed, provisioned environment |
| Finished sessions' MCP servers | `pi-mcp-stop --dry-run` | Read-only: lists the servers of done and idle Pi sessions it would stop. Without `--dry-run` it stops them |
| HTML artifact store | `artifact list -n 5` | Reads the real store only; `new`, `add`, `update` and `index` write to it, and `open` starts the browser |
| Workspace Context MCP | `bin/workspace-context-mcp doctor`, then `call <tool> '<json>'` | Reads the real workspace roots; no writes or network |
| New-Mac bootstrap | `bin/dotfiles-bootstrap --check`; for a blank machine's view, `(t=$(mktemp -d) && env -i HOME="$t" PATH=/usr/bin:/bin bin/dotfiles-bootstrap --check; rm -rf "$t")` | Changes no configuration, but runs `brew bundle check`, `dotfiles-link check` and Herdr status queries, which may write their own caches and locks. The default mode installs software; never run it as a check |
| Pi MCP registration | `pi mcp list` from the project directory, then `/reload` and `/mcp` in Pi | Starts every enabled server (local launchers, gcloud, local HTTP) and exits 1 on a config error or a server that did not connect; reads project `.pi/mcp.json` only in trusted projects. `pi mcp add`/`remove` write through the link into the repository |
| Pi extension loading | Fresh Pi session and the affected command/UI | Startup hooks run. The [Anthropic route's OMP update check and model probe](../pi/extensions/omp-anthropic-route/README.md#request-preflight) wait for the first direct Claude OAuth request (including SDK/extension requests), which may upgrade OMP and uses probe quota |
| Review mode's pull request list against GitHub | `node lib/herdr-app-mods/review-list-live.mjs` | Loads your open pull requests as `review-nav` does, with the real `gh`, and compares each section with `gh search prs --state=open --archived=false --limit 1000`. Reads GitHub only; exit 1 if a section differs. `--json FILE` saves the list (with descriptions; keep it outside the repository) |
| Review mode tours with the real agent | `/usr/bin/python3 lib/review-analyse/tour-live.py [--fresh] <pull request link>...` | First, in the environment the tour's agent gets, checks that `gh auth status`, `gh auth token` and `git credential fill` find no GitHub login (prints pass or fail only). Then takes each pull request's snapshot and tour (`--fresh`: a new one) and checks every hunk of the diff is in exactly one part. Sends each pull request to GPT-6.2 Sol (about $0.13): give public or sandbox ones only. Exit 1 on any failure |
| Review mode posting in the sandbox | `/usr/bin/python3 lib/review-analyse/submit-live.py https://github.com/monoclonalAb/review-mode-sandbox/pull/<n>` | Writes to GitHub with your login and refuses any other repository; the pull request must be someone else's (`monoclonal-bot`'s #1). Posts a range comment and a reply now, then a Comment review (a reply and a line comment), an Approve and a Request changes, asks each again, and reads back the lines, threads, verdicts and exactly one review or comment per post. Exit 1 on any failure |
| Review mode findings with the real agent | `/usr/bin/python3 lib/review-analyse/findings-live.py <link> --expect <path>:<line>...` or `--against-devin <link>...` | Takes each tour (sending the pull request to the tour model: public or sandbox ones only). `--expect` checks a finding sits within two lines of each planted bug (sandbox PR #2: `cart.js:4` and `cart.js:9`); `--against-devin` counts Devin's comments on the head with a finding in the same file within five lines, a metric. Exit 1 on a failed `--expect` |
| Review mode threads against GitHub | `/usr/bin/python3 lib/review-analyse/threads-live.py <pull request link>...` | Takes a snapshot and its review threads, and checks each thread placed on the snapshot's lines has that line, on that side, in its file's diff, and the thread count against GitHub's. Reads GitHub; exit 1 on any difference. cli/cli #15250 (public) has current and outdated threads |
| Review mode snapshots against GitHub | `/usr/bin/python3 lib/review-analyse/snapshot-live.py <pull request link>...` | Takes a snapshot of each (fetching into `~/.cache/herdr-review/`) and compares its files and +/- with `gh pr view --json files` (GitHub stops at 100 files) and GitHub's paginated file list. Reads GitHub; exit 1 on any difference |
| Herdr app mods | `herdr-app check ~/.config/herdr-app/mods/<name>`, then `touch -h` the edited link and `herdr-app status` (expect `"errors": []`) | `check` loads and renders the mod once outside the window; `status` reports the running app's file and mod errors. `herdr-app shot <file.png>` saves the window for a visual check. Mods run `git`, `gh` and `hc` in the real environment. A new mod not linked yet: check it inside the temporary home of [the empty-home check](#documentation-and-links), never in the repository |
| Herdr app commands | `herdr-app do <mod>.<command>` (for example `next-agent.jump`) with the `eric` layout showing | Changes focus or opens dialogs in the live window. Test agents: `hc run --bg --no-parent -- <script>` reporting OSC 7501 (`\e]7501;state=done:app=fake\e\\`), never existing conversations |
| Herdr app Pi resume | In a throwaway Space, a fresh shell tab labelled `hc label <t> pi.session=<a throwaway conversation's file> pi.shell=1` (a recovered terminal: same labels, new shell) | `pi-resume` types `pi --session` into it and labels `pi.resumed`. Never use a file another Pi has open. A real recovery needs the holder lost (reboot); rehearse that on a separate core with `HC_SESSION=<name> XDG_STATE_HOME=<temporary dir>` |
| Pi `/restart` | A throwaway shell terminal (`hc run --bg --name restart-live --no-notify -- /bin/zsh -l`) running `PI_PACKAGE_DIR=<dir of links to Pi's package, with a copied package.json> pi --no-extensions --no-mcp -e pi/extensions/restart/index.ts --session <throwaway file>`; then edit that copy's version | Within a minute a line above the input box says `Pi <version> is installed; this session runs …`. Type `/restart` with `hc keys <t> / r e s t a r t` then `hc keys <t> enter`: `hc send` to an agent arrives as an `<hc from=…>` message to the model, not a command. A new Pi then opens the same file in that terminal. `hc kill` and `hc rm` it after |
| Pi `/reload` notice | The same throwaway terminal, started in a folder with its own `AGENTS.md`, running `pi --no-mcp --session <throwaway file whose folder that is>`; then edit that `AGENTS.md` | Within a minute the line says `Changed since this session started: …/AGENTS.md. Type /reload to load them.` (it also names extensions others changed meanwhile); `/reload`, typed with `hc keys`, removes it |
| Pull request review plan | `review --dry-run <link>` | Read-only: `gh pr view`, the clone, the environment and the Space's command. Without `--dry-run` it makes the Space and starts Pi; rehearse with `REVIEW_PI=<fake script>` and close the Space after |
| Herdr app review target | `HERDR_REVIEW_TERMINAL=<t> bin/herdr-review --check [--branch]` | Read-only: resolves the agent through `hc get`, its directory and the tuicr command |
| Herdr session import | `herdr-import --dry-run`, then `herdr-import --workspace <id> --shells-only --state <temporary file>` | The dry run only reads. The rehearsal makes one Space of shells in the live app (close it after) and records it only in the temporary file |
| Herdr app bootstrap | `bin/dotfiles-bootstrap --check` (its Herdr app step) | Reads the app's version, `theme status` and `herdr-app status` |
| Patched Herdr binary | `install-herdr-focus --build-only <temporary-output-path>`, then `HERDR_CONFIG_PATH=<staged config> <binary> config check` | Network/toolchain build plus the patch's tests; does not replace the installed binary. `--version` must include `dotfiles.<patch-hash>` |

Do not restart a live Herdr server, reload another agent conversation, or run
`dotfiles-update` just to obtain a green check. If safe integration verification
is unavailable, report the remaining boundary rather than weakening the check.

## Explicitly approved live Herdr handoff

Only when the user asks for it; never as routine verification. `server stop`
kills pane processes, so never use it as a fallback while agents are running.

1. Require `server.capabilities.live_handoff = true` and a compatible protocol in
   `herdr status --json`. Rehearse old → new with an isolated server first.
2. Record pane/Space/tab IDs, focus and pane PIDs. Back up the installed binary and
   generated config under `~/.local/state/herdr/deployments/`.
3. Stage the config from `config.base.toml` and `theme`'s `herdr_theme`, check it
   with the new binary, then install binary and config atomically.
4. Run `herdr server live-handoff` with the installed executable. Clients
   disconnect; the user reconnects with `herdr`.
5. Verify the new server PID/executable and unchanged pane processes, topology and
   focus. Handoff drops transient `task_summary` tokens and can clear unread
   attention flags ([Q-007](QUALITY.md)); do not send input to agents to repair them.
6. On failure, find which server owns the socket before restoring anything. Never
   blindly retry, kill pane processes, or overwrite concurrent changes.

## Report evidence

For each relevant check, record the exact command, observed result, and limitation:

- **Passed:** ran successfully against the relevant inputs.
- **Failed:** ran and found a problem; distinguish task-related and existing failures.
- **Blocked:** could not run because a named prerequisite or permission is missing.
- **Not run:** deliberately omitted, with the reason and any remaining manual step.

Tests from an earlier plan are historical evidence. Do not copy their results
into a new completion report without rerunning or explicitly labelling them as
historical. Prose-only changes do not justify increasing a [quality grade](QUALITY.md).
