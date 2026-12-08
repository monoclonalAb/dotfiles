# Per-conversation PR strip

Display-only Pi extension that pins a single line above the input box (`aboveEditor` widget) tracking every GitHub pull request mentioned in the current conversation:

```text
 PRs  #412 open ✓ approved · #415 draft ◔ · #408 merged
```

- **Clickable PR numbers:** Each `#number` is an OSC 8 terminal hyperlink to the pull request on GitHub (when the terminal supports hyperlinks) and cycles through distinct theme colours so multiple PRs stand apart at a glance.
- **Per-state colours:** `open` (green), `draft` (muted), `merged` (accent/violet), `closed` (red), plus CI checks (`✓` / `✗` / `◔`) and review decisions (`approved` / `changes`, compacted to `★` / `!` on narrow terminals).
- **Multi-repo safe:** When a conversation tracks PRs across more than one repository, each number is prefixed with its repo name (`repo#123`).
- **Auto-detection & persistence:** Tracks only PRs developed in this worktree—PRs created with `gh pr create` in bash, the PR for the worktree's checked-out feature branch (so stacked branches in one worktree accumulate cleanly), and anything added with `/pr add`. Never scrapes arbitrary PR URLs from chat messages or file reads. Takes zero lines when no PRs are tracked.
- **Polling:** Runs `gh pr view` in the background in interactive TUI sessions only (every 60s for open/draft PRs, every 15 minutes for merged/closed PRs). Nothing is added to or rewritten in model context.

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
