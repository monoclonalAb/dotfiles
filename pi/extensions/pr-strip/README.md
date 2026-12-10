# Per-conversation PR strip

Display-only Pi extension that pins a single line above the input box (`aboveEditor` widget) tracking every GitHub pull request mentioned in the current conversation:

```text
 PRs  #412 open ✓ approved · #415 draft ◔ · #408 merged
```

- **Clickable PR numbers:** Each `#number` is an OSC 8 terminal hyperlink to the pull request on GitHub (when the terminal supports hyperlinks) and cycles through distinct theme colours so multiple PRs stand apart at a glance.
- **Per-state colours:** `open` (green), `draft` (muted), `merged` (accent/violet), `closed` (red), plus CI checks (`✓` / `✗` / `◔`) and review decisions (`approved` / `changes`, compacted to `★` / `!` on narrow terminals).
- **Multi-repo safe:** When a conversation tracks PRs across more than one repository, each number is prefixed with its repo name (`repo#123`).
- **Auto-detection & persistence:** Tracks only PRs developed in this conversation—PRs created with `gh pr create` in bash, the PR for the checked-out feature branch once this conversation has worked on that branch (so stacked branches accumulate cleanly), and anything added with `/pr add`. Working on a branch means a bash command that switched to it, pushed it, or ran `gh pr create|ready|edit|merge|close|reopen` while it was checked out; the conversation remembers it (a `branch` session entry), so a PR opened later for that branch still joins. Several conversations can share one checkout: when one of them switches it to a branch and opens a PR, the others leave that PR out, though one they already track is still marked as checked out. Never scrapes arbitrary PR URLs from chat messages or file reads. Takes zero lines when no PRs are tracked.
- **Polling:** Runs `gh pr view` in the background in interactive TUI sessions only (every 60s for open/draft PRs, every 15 minutes for merged/closed PRs). Nothing is added to or rewritten in model context.
- **Herdr app sidebar:** In the Herdr desktop app (`HC_TERMINAL_ID` set) it also labels its terminal with the tracked PRs, oldest first, as JSON under `pr-strip.prs` (`[{"repo":"acme/web","number":412,"state":"open","title":"…","current":true}]`; `current` marks the checked-out branch's PR, at most the newest 20). The sidebar shows one of them on the conversation's row ([HERDR-APP.md](../../../docs/HERDR-APP.md#the-window)). It writes only when the list or a state changes, and waits for `gh`'s first answers after a start. The label stays when Pi quits, so a parked Pi keeps its PR; a new conversation in the terminal replaces it. `hc get <t> | jq '.labels["pr-strip.prs"]'` shows it.

## Commands

- `/pr` or `/pr list` — show tracked PRs with titles, states, and URLs
- `/pr add <url | owner/repo#123 | #123>` — track a PR (un-dismissing it if previously removed)
- `/pr remove <number | owner/repo#123 | url>` (aliases: `rm`, `drop`) — hide a PR from this conversation
- `/pr refresh` — refresh all tracked PRs immediately
- `/pr clear` — clear all tracked PRs from this conversation

## Verification

```sh
bun test ./pi/extensions/pr-strip/index.test.ts
bin/dotfiles-link check
```
