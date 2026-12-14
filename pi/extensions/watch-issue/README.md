# Watch issue

Opt-in Pi extension that streams replies and comments on a `little-404-lads` triage issue into the current session over IAP SSH, so you can keep fixing code while the investigator on `little-404-lads-agent` checks logs and answers questions.

## Commands

- `/watch <issue-id>` — watch an issue (investigator answers and comments only; skips your own posts, watcher ticks, and Beach Time pager events).
- `/watch <issue-id> --all` — include watcher and Beach Time comments too.
- `/watch off` — stop watching and close the SSH process.
- `/watch status` — show current watch state, connection status, and last seen message ID.

## How it works

1. Spawns `gcloud compute ssh little-404-lads-agent --tunnel-through-iap ... sudo -u opencode bun /opt/little-404-lads/agent/bin/errors-mcp.ts --watch <id>`.
2. Persists active watch state and the last seen board message ID via `pi.appendEntry("watch-issue", ...)`.
3. Delivers each new message with `pi.sendMessage(..., { triggerTurn: true })` (`deliverAs: "steer"` for direct question answers, `"followUp"` for general comments), wrapped in `<board_message>` tags as untrusted evidence data.
4. Reconnects with exponential backoff (`2s` to `30s`) and `--after <lastMessageId>` after sleep or tunnel drops, deduplicating by message ID so missed replies arrive once.
5. Does nothing in sessions where `/watch` is not turned on.
6. `park-idle` still parks an idle Pi session after two hours (its `gcloud` child reads a piped unix socket, like an MCP server), stopping the watch while parked; reopening the session resumes the watch with `--after <lastMessageId>` so replies posted while parked still arrive once.

## Verification

```sh
bun test ./pi/extensions/watch-issue/index.test.ts
```
