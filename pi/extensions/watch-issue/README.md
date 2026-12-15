# Watch issue

Opt-in Pi extension that acts as a **SEP-3415 MCP Events (`io.modelcontextprotocol/events`)** client over IAP SSH, streaming investigator replies and comments on a `little-404-lads` triage issue into the current session while you keep working.

## Commands

- `/watch <issue-id>` — subscribe to `issue.message` for an issue (investigator replies and comments only; skips your own posts, watcher ticks, and Beach Time pager events).
- `/watch <issue-id> --all` — include watcher and Beach Time comments too.
- `/watch off` — send `notifications/cancelled`, close the SSH process, and stop watching.
- `/watch status` — show current watch state, connection status, and saved cursor.

## How it works

1. Spawns `gcloud compute ssh little-404-lads-agent --tunnel-through-iap ... sudo -u opencode bun /opt/little-404-lads/agent/bin/errors-mcp.ts`.
2. Negotiates MCP `2026-07-28` via `server/discover`, confirms `capabilities.extensions["io.modelcontextprotocol/events"]`, and opens `events/stream` for `issue.message`.
3. Handles `notifications/events/active` (adopting the server's `heartbeatMs * 3` watchdog), `notifications/events/event`, `notifications/events/heartbeat`, `notifications/events/error`, and `notifications/events/terminated`.
4. Persists active watch state and cursor via `pi.appendEntry("watch-issue", ...)`, reconnects with exponential backoff (`2s` to `30s`) from the saved cursor after sleep or drops, and stops cleanly on permanent SEP-3415 rejections (`-32023` etc.).
5. Delivers each new message with `pi.sendMessage(..., { triggerTurn: true })` (`deliverAs: "steer"` for direct question answers, `"followUp"` for general comments), with every untrusted board field inside `<board_message>` and `<` escaped.
6. Does nothing in sessions where `/watch` is not turned on. `park-idle` still parks an idle Pi session after two hours; reopening resumes from the saved cursor so replies posted while parked arrive once.

## Verification

```sh
bun test ./pi/extensions/watch-issue/index.test.ts
```
