# Pi extension policy

Extensions in this directory must be context-neutral by default. They may add commands, UI, rendering, metadata, or local runtime behavior, but must not add to or rewrite model-visible input.

Do not use extensions here to:

- register active custom tools or add tool prompt metadata
- transform user input
- inject or rewrite the system prompt
- inject, replace, filter, or rewrite conversation messages or tool results
- rewrite provider request payloads
- discover additional skills or prompts that change model context

Relevant APIs and hooks requiring explicit review include `registerTool`, `input`, `before_agent_start`, `context`, `message_end`, `tool_result`, `before_provider_request`, `sendMessage`, `sendUserMessage`, and `resources_discover`.

Prefer command-only, UI-only, or metadata-only extensions. Keep any model-context-changing behavior outside the auto-discovered extension set unless it is deliberately approved.

Display-only extensions (no approval needed, but keep them that way):

- [`local-file-links/`](local-file-links/README.md) rewrites the link targets of
  rendered assistant Markdown so the terminal can open them. Messages are unchanged.
- [`readable-transcript/`](readable-transcript/README.md) frames thinking blocks
  behind one continuous `│` blockquote rail with a `Thinking` heading and tidies
  `codemode` and multi-line `bash` tool rows (human-readable nested call args,
  one-line JSON return summaries when collapsed, unescaped `[key]` sections when
  expanded). Rendering only: sessions, tool execution and model input are unchanged.
- `modal-vim-navigation/` owns the editor (Vim editing, transcript keys, the
  terminal cursor's shape). Its `[img #N]` markers expand to Pi's
  native image file references when the draft is submitted, and it reads the
  clipboard only on an explicit paste (Ctrl+V, Cmd+V, Vim's `p` and `P`). Ctrl+C
  copies a nonempty draft it clears, and Vim's yanks, deletes and changes copy
  their text, as Neovim's `clipboard=unnamedplus` does.
  An exact `/copy` submitted with Enter, or with Alt+Enter while Pi is idle, is
  sent as `/copy-session` (a local command; see its README), so it never reaches
  the model. Queued with Alt+Enter while Pi works, `/copy` is sent unchanged, as
  text for the model.
- `herdr-app-resume/` labels its Herdr app terminal with the session file and
  shell pid (`pi.session`, `pi.shell`), the flags the `pi` wrapper repeats
  (`pi.args`) and, once `park-idle` parks, `pi.parked=1`, so the app's
  `pi-resume` mod can reopen the conversation after a reboot, parked if it was,
  when herdr-core has not already (Pi, and the `pi` wrapper while parked, report
  their own resume command with OSC 7577).
  A quit clears them all. Labels only; nothing reaches the model.
- `herdr-task-summary/` publishes a Herdr pane title (in the Herdr app, `hc`
  labels on its terminal: `task_summary`, `task_summary_pending`,
  `task_summary_error`). It observes user messages
  without changing them and names the task with a separate, tool-free
  `ctx.modelRegistry.complete` request containing only recent user text (never the
  system prompt, tool output or images). That request reads
  `naming.session_title` and `naming.session_title_fallback` from
  [`pi/workflow-models.json`](../workflow-models.json) (editable via
  `/workflow-models`), then falls back to the conversation's model, skipping missing
  logins and preferred models that fail in this Pi process (network, auth,
  timeout and provider errors, not rejected output); it costs provider usage.
  Titles are saved in `~/.local/state/pi/herdr-task-summary/titles.json` (at most
  32, merged across Pi processes) and nothing is written to the session, so
  reopening or unparking an unchanged conversation asks for no new title. When
  naming fails, the timestamped reason goes to the pane's display-only
  `task_summary_error` token; a successful title or a new empty session clears
  it. It only generates titles; there is no separate conversation-summary
  request.
- `token-speed/` shows output tokens per second in the footer and reports
  session and per-model averages through `/tps`. While a reply streams it shows
  a `~` estimate (streamed characters ÷ 4, Pi's own heuristic, over time since
  the request started); once the reply ends, and while its tools run, it shows
  the exact rate from the usage and monotonic duration Pi records on the
  message. It observes only read-only notifications (`message_start`,
  `message_update`, `tool_execution_start`, lifecycle), writes nothing to the
  session and adds nothing to model context. The number uses the theme's code
  colour, so it stays distinct from the quota percentages.
- `quiet-mcp-notices/` softens Pi's startup MCP warning: when every problem it
  lists is a failed connection, the long yellow warning becomes one info line
  naming the unavailable servers and pointing to `/mcp` for the errors. Config
  errors, sign-ins, demoted tools and all other notifications are unchanged. It
  wraps the shared `ctx.ui.notify` at `session_start`; display only, nothing
  reaches the model.

Herdr's official `herdr-agent-state.ts` is generated outside this repository by
`herdr integration install pi` (see the [Herdr setup](../../docs/HERDR.md#install)).
It is the lifecycle-status owner; `herdr-task-summary/` is not a replacement for it.
The audited v8 integration reports state and session identity over local IPC without
registering tools, injecting messages, or changing model context. Keep it Herdr-owned
rather than vendoring or adding a competing lifecycle reporter here.

Approved exceptions:

- `selective-skills.ts` only contributes skills explicitly enabled by the user through `/skill`, keeps that selection session-local, and starts every new session with no skills enabled, except two lists. `ALWAYS_ON_SKILLS` (`pr`, approved 2026-11-20; `socratic-tutor`, approved 2026-11-26) loads in every session, old or new, but only from Pi's own `~/.pi/agent/skills/`, so a project's skill of the same name never takes its place. It adds each skill's name, description and path to the system prompt; the model reads the instructions only when a task matches, such as opening or updating a PR, or "teach me" and "quiz me" for `socratic-tutor`. `/skill list` shows them as `always`, `/skill off` cannot remove them, and the footer count includes them (a new session shows `| 2 skills`). `FOLDER_SKILLS` holds the folder skills: a new session inside `~/Desktop/projects/DE`, or in a Git worktree (such as a Herdr task under `~/.herdr/worktrees/`) whose main checkout is there, starts with `everyday-ai-frontend-styleguide` on (the footer shows `| 3 skills` with the always-on skills; `/skill off` sticks for that session), and `/skill` does not offer that skill outside the folder. `/skill` offers skills from Pi's standard and compatible skill folders, plus any file or folder listed in Pi's `skills` setting (user `settings.json` or a trusted project's `.pi/settings.json`). The `pi` wrapper's `--no-skills` stops Pi loading that list itself; include/exclude pattern entries are skipped, and a listed folder never replaces a same-named skill from the standard folders.
- `slack-post/` (added 2026-12-10 at the owner's request; the hook and file tool added 2026-12-11) stops Pi posting to Slack with the "*Sent using* Pi Slack MCP" line. Slack's hosted server adds that line under what three of its tools post (`slack_send_message`, `slack_schedule_message`, and `slack_complete_file_upload` when it shares a file), and has no setting to stop it. [`pi/mcp.json`](../mcp.json) hides the three, and a `tool_call` hook refuses any call to them in any MCP namespace (codemode's nested calls included), telling the model what to use instead; it stays on even if the `mcp.json` setting is lost or a project overrides it. In their place it registers two tools in the slack server's namespace, `deferred` like that server's own (reached from codemode, never declared to the model): `mcp__slack__slack_post_message` (`chat.postMessage`, or `chat.scheduleMessage` with `post_at`) and `mcp__slack__slack_post_file` (`files.completeUploadExternal`, for an upload started with the server's `slack_get_file_upload_url`). They use the user token Pi stored in `~/.pi/agent/mcp-auth.json` when it signed in to that server, so what they post shows as yours with no extra line. The two tools are registered only while the user's `mcp.json` has the slack server enabled, and send only when the model calls them, as the server's tools did.
- [`agent-stuff/`](agent-stuff/README.md) (vendored subset) submits prompts only when `/btw` or `/goal` is invoked. `/btw` runs a separate side session with read/search tools (plus `bash` when the main chat has it, limited by instruction rather than enforcement) and adds to the main context only when you choose to inject its summary. `/goal` registers its tools and appends the objective in `before_agent_start` only after opt-in, and its `context` hook filters only its own messages; Escape, errors, pause or clear stop automatic continuation.
- [`artifact-review/`](artifact-review/README.md) (approved 2026-11-25) calls `sendUserMessage` only after you start a review with `/artifact-review` and approve a batch of notes in Pi, which shows you the message first (Send on the page asks for that approval; Enter alone keeps the notes): the message is your notes, what each points at and what was on screen, the page's file, project and making session, and one line saying the page reloads on change and that a script-built page needs its script changed. It is delivered as a follow-up while Pi is busy. The review server listens on 127.0.0.1 behind a random token and closes when the session ends; it registers no tools and changes no other context.
- [`watch-issue/`](watch-issue/README.md) (opt-in via `/watch <issue-id>`) calls `sendMessage` (`triggerTurn: true`; `deliverAs: "steer"` for direct question answers and `"followUp"` for general comments) only while a watch is explicitly turned on in the current session. It speaks MCP `2026-07-28` + SEP-3415 MCP Events (`server/discover` + `events/stream` for `issue.message`) against `errors-mcp.ts` on `little-404-lads-agent` over IAP SSH, keeps all untrusted board text inside `<board_message>` tags with `<` escaped as evidence data, stores only the active issue ID and last seen cursor as `watch-issue` session entries so reopened sessions (including after `park-idle`) catch up once, registers no tools, and does nothing in sessions without `/watch`.
- [`codex-fast/`](codex-fast/README.md) uses `before_provider_request` to set `service_tier: "priority"` on reviewed `openai-codex` models. It is on by default (approved 2026-11-26; it was opt-in before): every session and `/reload` starts on, and `/fast off` lasts for the rest of the session. It changes nothing else, and nothing for other models.
- [`quota-router/`](quota-router/README.md) moves a parked login under the provider id through Pi's locked credential store when the active account hits a usage limit, so Pi's own retry continues on the same model. Its `message_end` handler only appends a `[quota-router: …]` note to the `errorMessage` of a failed assistant message (so the retry policy recognises Codex's limit text), and only when a parked account exists.
- [`omp-anthropic-route/`](omp-anthropic-route/README.md) rewrites only direct Anthropic OAuth HTTP traffic into the reviewed OMP request shape and removes Pi's built-in documentation-locator block (project/user context stays). The first direct Claude OAuth request per runtime may upgrade Homebrew `omp` to the latest stable upstream release, permitting only version/build-ID/binary-hash substitutions in a reviewed formula recipe; a failed or refused update warns and keeps the installed CLI, and an `omp` from another installer earlier on PATH is left alone. The wire adapter stays pinned; CLI binaries are trusted upstream, not individually reviewed. Pi remains the credential owner: the bridge preserves each request's selected Pi login and never resolves OMP's saved login. One synthetic request verifies each model/credential pair before real traffic; failed probes stay blocked for that pair instead of falling back, and account changes or token refreshes get a separate check. Startup, model selection and reload are passive. API-key and proxy traffic are untouched. The route never hides Pi's warning that Claude subscription requests may use paid extra usage; that warning is turned off separately, by choice, in [`pi/settings.json`](../settings.json) (`warnings.anthropicExtraUsage`; **Anthropic extra usage** in `/settings` turns it back on).

This README is a development policy only. Pi does not load it into model context, and Pi has no capability sandbox that automatically enforces the policy; extension source must still be reviewed.

## Runtime controls

- [`workflow-models/`](workflow-models/README.md) registers `/workflow-models`
  to view and switch every workflow model slot in
  [`pi/workflow-models.json`](../workflow-models.json) (namers, `/rho`,
  Review mode tours, and any new slot added there). Command-only and
  UI-only; nothing reaches the model.
- [`compact-ui/`](compact-ui/README.md) replaces the quiet-startup header with one expandable line, and redraws Pi's footer in two rows (folder and model, then extension statuses and usage figures) with each value coloured. The footer's text is Pi's own. It wraps `render` on Pi's own footer class rather than setting an extension footer, so the layout holds while `/new` or `/reload` loads extensions again.
- [`quota-footer/`](quota-footer/README.md) polls quota endpoints with Pi's own logins in interactive sessions and shows usage in the footer; `/usage` covers every saved account. Claude readings are cached privately per login outside Git.
- `mcp-idle-stop/` stops the session's local (stdio) MCP server processes once Pi has had no agent run for 10 minutes (`PI_MCP_IDLE_STOP_SECONDS` overrides it). A server that starts while Pi is idle, as after `/mcp reconnect`, restarts the clock, and a stop that finds Pi busy (compacting, say) waits another 10 minutes. `/mcp` then shows them as disconnected, and Pi starts one again on the next call to its tools. It wraps `child_process.spawn` to record the detached children Pi spawns, and signals only the process groups of those whose command and arguments are a stdio server in the `mcp.json` files Pi read. Tools, server instructions and the model's `mcp_servers` section are unchanged.
- [`pr-strip/`](pr-strip/README.md) shows one line above the input box (`aboveEditor` widget) tracking only pull requests developed in the current conversation: PRs created via `gh pr create` in `bash`, the PR for the checked-out feature branch once the conversation has switched to, pushed or run `gh pr` on that branch (not when another conversation in the same checkout did), and PRs added with `/pr add` (never scraping arbitrary URLs from chat or file reads). It polls `gh pr view` in the background (60s for open/draft, 15m for merged/closed). Each PR number is a clickable OSC 8 hyperlink in its own theme colour, alongside its coloured state, CI check glyph and review decision. `/pr` adds, removes, refreshes, lists or clears tracked PRs; tracked PRs and removals are saved as non-model-visible `pr-strip` session entries so they survive `/resume` and `/reload`. In the Herdr app it also labels its terminal with them (`pr-strip.prs`), so the sidebar can show the conversation's PR on its row. Interactive TUI sessions only; nothing reaches the model.
- `restart/` shows one line above the input box (`Pi <version> is installed; this session runs <version>. Type /restart …`, an `aboveEditor` widget) when the `package.json` this Pi process started from names another version than the one running (checked every minute). Otherwise the line names what `/reload` would load differently (`Changed since this session started: … Type /reload to load them.`): extension code files (not tests or READMEs), prompt templates, `settings.json` (ignoring the keys Pi records itself), `keybindings.json`, `mcp.json`, the trusted project's `.pi/` equivalents and the context files Pi listed for the system prompt, compared by content against a snapshot taken at session start ([`resources.ts`](restart/resources.ts)); it reads only files whose size or time changed. `/restart` reopens the conversation in a new Pi process. Under the `pi` wrapper it writes the session file to `PI_PARK_FILE` and creates `PI_PARK_FILE.now`, then quits, and the wrapper starts Pi again at once (any terminal, Pi Tasks too). Otherwise it starts the detached `relaunch.mjs` and quits; the helper waits for that Pi to exit and for a shell to be in front of its Herdr app terminal, then types `pi --session '<file>'` with `hc send`. A conversation with no messages yet has no session file (Pi writes it at the first message), so just before quitting `/restart` writes one from what Pi holds in memory (its header and entries, such as `/name` and `/skill` choices), never over an existing file, and removes it again if Pi stays open. Pi restores the model and thinking level from a session only once it has messages, so at startup the extension sets back, in a session with none, the last ones recorded before that process started; not when the command line names `--model`, `--provider` or `--thinking`, and not on `/reload`, `/new`, `/resume` or a fork. It refuses, keeping Pi open, while Pi is working, for a conversation not saved to a file (`--no-session`), and, without the wrapper, when `hc` does not answer or outside the Herdr app, where it shows the command instead. It never restarts or reloads by itself, and nothing reaches the model.
- [`park-idle/`](park-idle/README.md) quits Pi after two idle hours (`PI_PARK_AFTER` seconds) when the `pi` wrapper started it, writing the session file to `PI_PARK_FILE` so the wrapper can reopen it. It observes lifecycle events and raw terminal input (Pi's stdin, so scrolling counts) only to reset its timer, runs `ps`, `lsof` and `hc` read-only checks (children of Pi, its listening ports, `hc` sub-terminals), and adds nothing to model context.
- [`pi-compat/`](pi-compat/README.md) starts `bin/pi-compat-check --if-new` in the background (detached, one run across sessions) when the installed Pi version has no saved check, and shows a running or failed check as a footer status, with a one-time notice per Pi process. The check runs the suites of the workflows that rely on Pi internals. Interactive sessions only; it registers no tools or commands and adds nothing to model context.

Workflows that only need a prompt belong in [`../prompts/`](../prompts/) as templates,
not extensions: they enter context only when the user invokes them.
