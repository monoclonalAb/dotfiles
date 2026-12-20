# Agent tools: Pi and OMP

**Status:** Operator guide. **Pi is the primary coding agent on this Mac; OMP is
secondary.** Register and verify agent capabilities for Pi first; OMP entries are
optional extras. Ownership: [`ARCHITECTURE.md`](ARCHITECTURE.md#4-agent-configuration).

| Folder | Linked to | Holds |
| --- | --- | --- |
| [`pi/`](../pi/) | `~/.pi/agent/` | Pi settings, models, extensions, prompts (also linked to `~/.omp/agent/prompts/`), global MCP servers, global and scoped skills (shared with OMP) |
| [`omp/`](../omp/) | `~/.omp/agent/` | OMP config, models and hotkeys (ported from Pi), MCP catalogue, subagents, [tooling catalogue](../omp/TOOLING.md) |
| [`.pi/`](../.pi/), [`.omp/`](../.omp/) | not linked | This repository's own project settings |

## Pi

After changing an extension, prompt or MCP file, run `/reload` in idle Pi
sessions. Pi writes `/settings`, `/model` and changelog updates through the
tracked [`settings.json`](../pi/settings.json) link, so they show up as repository
diffs; review and commit them like any other change.

[`pi/keybindings.json`](../pi/keybindings.json) changes Pi's default keys. It
unbinds `Ctrl+G` (`app.editor.external`, open the prompt in an external editor);
run `/reload` in open sessions after editing it.

### Models

[`pi/models.json`](../pi/models.json) adds DeepSeek V4.1 Flash (Base tier) through
LithosAI's OpenAI-compatible API. It is not in the `Ctrl+P` cycle; choose it with
`/model`, where [`pi/settings.json`](../pi/settings.json) pins it to max reasoning.
DeepSeek V4.1 Flash on DeepSeek's own API (`deepseek/deepseek-flash`, built into
Pi) is in `enabledModels` at high reasoning. It is the startup default for now
while in China (`defaultProvider` `deepseek`, `defaultModel` `deepseek-flash`);
to make Opus 5.5 the startup default again, set `defaultProvider` back to
`anthropic` and `defaultModel` to `claude-opus-5-5`. The API key comes from the
macOS keychain item `lithosai`; keep its value out of
this repository. To pick another model for one session:

```sh
pi --model lithosai/deepseek-ai/DeepSeek-V4.1-Flash
```

Opening `/model` reloads the model configuration. The entry allows low, high or
max reasoning, the advertised 1M-token context, and a conservative 32,768-token
output ceiling (not a verified LithosAI maximum; confirm in the provider's console
before raising it). Cost estimates use the published Base-tier rates. When
updating the entry, see the
[LithosAI Pi guide](https://docs.lithosai.com/agent-integrations/pi) and
[pricing](https://www.lithosai.com/pricing).

The same config adds [DeepSeek V4.1 Flash 1017 Uncensored (Dealign) on Chutes](https://chutes.ai/app/chute/chutes-dealignai-deepseek-v4-1-flash-1017-uncensored-tee)
to the `Ctrl+P` model cycle in place of GPT-6 Luna. Opus stays in the
`Ctrl+P` cycle. Create an inference key in [Chutes API Keys](https://chutes.ai/app/settings/api-keys)
and run `security add-generic-password -U -a pi -s chutes -w` in a terminal.
Paste the key at the hidden password prompt, not on the command line. Pi leaves
reasoning effort at the provider default.

Gemini 4 Neon (`google-vertex/gemini-4-neon`, built into Pi since 1.6.0) is in
the `Ctrl+P` cycle, in Gemini 4 Carbon's former place, and starts at medium
reasoning. High is the highest level that works: Pi 1.6.0 also offers xhigh but
stops with "Unsupported Google thinking level mapping" before sending. It goes
through Vertex AI, not a Gemini API key, because Google for Startups Cloud
credits sit on a Cloud billing account and cover Gemini on Vertex; whether they
cover AI Studio API-key usage is unclear. Sign in with `/login google-vertex`,
choose Application Default Credentials, and enter a project linked to the
credited billing account with location `global`. The project ID is stored in
`~/.pi/agent/auth.json`, not here. Gemini 4 Carbon
(`google-vertex/gemini-4-carbon`) is also built in and stays available from
`/model`, also starting at medium; its thinking blocks arrive as Google's
summariser's working notes ("Thinking Process: 1. Analyze the Request…"), shown
as they arrive. Neon's do not.

GPT-6.3 Astra on Codex (`openai-codex/gpt-6.3-astra`) is in the `Ctrl+P` cycle at
high reasoning. A `modelOverrides` entry in `pi/models.json` raises its context
window from Pi's built-in 272K to 1M tokens, so Pi compacts later. Input above
272K is billed at the higher tier. If Codex rejects a long request, Pi compacts
and retries once.

### Extensions

Global extensions live in [`pi/extensions/`](../pi/extensions/). Read its
[policy](../pi/extensions/README.md) before adding anything that touches model
context.

| Extension | Adds |
| --- | --- |
| `selective-skills.ts` | `/skill` enables skills per session (the [`pi`](../bin/pi) wrapper passes `--no-skills`), from the standard skill folders and the folders in the `skills` setting of [`pi/settings.json`](../pi/settings.json); the [`pr`](../pi/skills/pr/SKILL.md) and [`socratic-tutor`](../pi/skills/socratic-tutor/SKILL.md) skills are on in every session (`ALWAYS_ON_SKILLS`; `/skill list` shows them as `always`); `everyday-ai-frontend-styleguide` and `review-tier` start on in sessions under `~/Desktop/projects/DE` (worktrees of its repositories too) and are not offered elsewhere |
| `session-controls.ts` | `/drop` erases this session and starts a new one (Pi's `/new` keeps it) |
| `copy-session.ts` | `/copy-session`, or `/copy` through `modal-vim-navigation`, copies this session's file path (to paste into another session), without `/session`'s slow statistics |
| [`modal-vim-navigation`](../pi/extensions/modal-vim-navigation/README.md) | Vim editing of the prompt (the cursor's shape shows the mode; yanks and puts use the system clipboard), with the same keys scrolling the fullscreen transcript; clipboard images as `[img #N]` (Ctrl+V / Cmd+V); Ctrl+C copies the draft it clears; `/copy` runs `/copy-session` instead of copying the last reply |
| [`artifact-review`](../pi/extensions/artifact-review/README.md) | `/artifact-review <page>` opens a page in the browser; Option-click or select text to write notes, Send delivers them to the session, and edits reload the page (below) |
| [`agent-stuff`](../pi/extensions/agent-stuff/README.md) | `/btw`, `/goal`, `/session-breakdown` from mitsuhiko/agent-stuff |
| [`codex-fast`](../pi/extensions/codex-fast/README.md) | Codex fast mode (priority tier, uses more credits), on by default for the Codex models that support it; `fast` beside the model in the footer; `/fast` toggles it |
| [`quota-footer`](../pi/extensions/quota-footer/README.md) | Codex (blue) and Claude (yellow) usage in the footer; `/usage` for every saved account |
| [`quota-router`](../pi/extensions/quota-router/README.md) | `/accounts` picker: switch logins, choose main, manage saved accounts and automation; `/route` controls fallback when a login hits a limit |
| [`compact-ui`](../pi/extensions/compact-ui/README.md) | One-line startup header (enable **Quiet startup** in `/settings`) and a two-row coloured footer: folder and model, then statuses and usage |
| `mcp-idle-stop` | Stops the session's local (stdio) MCP servers after 10 idle minutes; Pi starts each again on the next call to its tools |
| `restart` | A line just above the input box when the session is out of date: a newer Pi is installed (`/restart` reopens the same conversation in a new Pi in the same pane; `/reload` does not update Pi itself), or extensions, prompt templates, settings, keybindings, `mcp.json` or AGENTS.md files changed since it started (`/reload`) (below) |
| [`pi-compat`](../pi/extensions/pi-compat/README.md) | After each Pi update, runs once the tests of the workflows that use Pi internals (Vim editing, Pi Tasks, account switching, compact footer, Claude via OMP and others); failures show in the footer, `pi-compat-check --status` has the logs |
| `token-speed` | Output tokens per second in the footer: a live `~` estimate while a reply streams, then the exact rate; `/tps` adds session and per-model averages |
| [`local-file-links`](../pi/extensions/local-file-links/README.md) | Clickable file links that open in Neovim |
| [`readable-transcript`](../pi/extensions/readable-transcript/README.md) | Frames thinking blocks behind a `│` rail and tidies `codemode` and multi-line `bash` script rows (display only) |
| [`park-idle`](../pi/extensions/park-idle/README.md) | Quits a Pi idle for two hours to free its memory; the [`pi`](../bin/pi) wrapper keeps the terminal and reopens the conversation on focus, a click or a key ([Herdr app](HERDR-APP.md#idle-conversations)) |
| `herdr-task-summary` | Conversation titles in the Herdr sidebar (small model request per task; see [`HERDR.md`](HERDR.md#agent-state)); titles only, no background conversation summaries |
| [`omp-anthropic-route`](../pi/extensions/omp-anthropic-route/README.md) | Sends Claude OAuth requests in OMP's reviewed shape (below) |

**After a Pi update.** A running Pi keeps the version it started with; the
conversation is in its session file, so a new process continues it:

1. Nov 20: a pane starts Pi 1.5.2. Nov 23: Pi 1.6.0 is installed.
2. Within a minute that pane shows, just above its input box: `Pi 1.6.0 is
   installed; this session runs 1.5.2. Type /restart to reopen it on 1.6.0.`
3. When you next use it, type `/restart`. Pi quits and the same conversation
   reopens on 1.6.0 in that pane. Pi never restarts by itself.

A Pi the [`pi`](../bin/pi) wrapper runs (a Pi started in a terminal, Pi Tasks
included, unless `PI_PARK_AFTER=0`) is reopened by the wrapper itself, with
the flags it repeats. Otherwise, as for a Pi or wrapper started before this,
the Herdr app is needed: a helper types `pi --session '<file>'` into the shell
that comes back.

A conversation with nothing typed yet has no session file: Pi writes it at the
first message. `/restart` then writes it first, so the new Pi keeps its `/name`,
`/skill` choices, model and thinking level. Pi itself would start such a
conversation on your defaults, so the extension sets the model and thinking
level back (unless the command line names `--model` or `--thinking`).

Meanwhile [`pi-compat`](../pi/extensions/pi-compat/README.md) tests the workflows
that use Pi internals against 1.6.0. If its footer shows `Pi 1.6.0: 2 checks
failed`, run `pi-compat-check --status` before restarting old sessions: they keep
working on 1.5.2 until you do.

**After an extension or setting changes.** The same line says what `/reload`
would load, for example `Changed since this session started: restart extension
and ~/dotfiles/AGENTS.md. Type /reload to load them.` It names added, edited or
removed extensions, prompt templates, `settings.json`, `keybindings.json`,
`mcp.json` and the AGENTS.md files the session loaded (a trusted project's `.pi/`
ones too). Tests, READMEs, skills and settings Pi records itself (the model and
thinking level you last picked, the changelog it showed) are left out. A Pi
update wins: `/restart` loads everything.

A Pi started before the `restart` extension existed shows neither: `/reload` it
once idle, or quit and run the `To resume this session` command Pi prints.

**Claude via OMP.** The first direct Claude OAuth request after starting Pi or
`/reload` does two things:

1. It tries to update Homebrew `omp` to the latest stable release. CLI updates
   trust upstream binaries but allow only version, build ID and hash changes in a
   reviewed formula recipe; the bridge code stays pinned. A failed or refused
   update only warns and keeps the installed CLI (retried next session). An `omp`
   earlier on PATH from another installer is left to it without a warning.
2. It sends one small synthetic request to check the requested model (uses
   quota). A missing CLI or failed check blocks instead of falling back.

Later requests with the same model and credential reuse the check. Pi's selected
login supplies both probe and inference credentials; OMP's saved login is not
used. `/accounts` switches and quota-router fallback therefore also apply to this
bridge. A new access token needs its own probe. Startup, model selection and reload
do nothing on their own; API keys, proxies and other providers are untouched.
`/omp-anthropic-route` shows the last request's cached status. Guards and recovery:
[request preflight](../pi/extensions/omp-anthropic-route/README.md#request-preflight).

### Prompts

Prompt templates in [`pi/prompts/`](../pi/prompts/) run only when invoked. The
[`links`](../links) file also mirrors them into `~/.omp/agent/prompts/`, so OMP
has the same commands. Use only placeholders both harnesses expand (`$ARGUMENTS`,
`$@`, `$1`); OMP leaves Pi's `${ARGUMENTS:-default}` form as literal text.

- `/discuss`: interview, then an implementation-ready summary.
- `/eli5 <topic>`: a throwaway visual HTML explainer.
- `/domain-first [scope]`, `/test-sweep [scope]`, `/feedback [correction]`.
- `/pr [notes]`: commit, push, and open or update a draft PR by following the
  [`pr` skill](../pi/skills/pr/SKILL.md). The skill holds the rules: it
  reads the whole branch diff, writes a short description sized to the change
  (matching the repo's PR template and title style), checks each sentence
  against the diff (with a fresh reader from `pi-agent` above about 300 changed
  lines), and attaches screenshots only when asked. It is on in every Pi session, so "open a draft PR" or "update the
  PR" in plain words follows the same rules; OMP loads it from the same folder.
  In work sessions (and so in `/rho` there) it also suggests a review tier,
  T0 to T2, labels the PR with it and ends by asking you to agree or override;
  an override edits the tier rules. Those rules are the team's `review-tier`
  skill, which lives in the private work repository (see
  [Skills](#skills-subagents-extensions-and-plugins)); without it the step is
  skipped.
- `/ship [notes]`: commit this task's changes and push straight to the current
  branch, even the default branch, with no PR. For changes small enough to skip
  review.
- `/ra [PR] [notes]` (review add): put a PR (blank: this branch's) on a list of PRs
  waiting for a reviewer, with a one-line summary the agent writes from it.
  `/rf` (review flush) turns the list into one message ("Could you review
  these…", one line and link per PR) and copies it to the clipboard. It takes
  off PRs merged or closed meanwhile but otherwise keeps the list; `/rf empty`
  clears it (the old list is kept in `last-emptied.json` beside it). Both call
  [`review-queue`](../bin/review-queue), which also works by hand (`list`,
  `remove`); the list is `~/.local/state/review-queue/queue.json`.
- `/slack <user> [notes]`: draft a Slack DM to that person listing the
  conversation's open PRs, grouped by area, one sentence each, in your usual
  wording. It saves a Slack draft for you to send and never sends; it stops if
  the person is outside `witheveryday.ai` and never drafts in an `ext-` channel.
- `/rho <task>`: the default way to work on a task (below).
- `/rho-verify [notes]`: give a project its own way to prove a change (below).
- `/poteto <task>`: work on the task in pstack's poteto-mode (below).

### HTML artifacts

HTML pages that agents make for you (reports, audits, explainers, mocks) live in
one store, `~/Desktop/artifacts/`, so a later session can find and reuse them.
The [`artifact`](../bin/artifact) command manages it, and the `HTML artifacts`
section of [`pi/AGENTS.md`](../pi/AGENTS.md) tells every Pi session to use it.
Set `ARTIFACTS_DIR` to move the store. `/eli5` pages stay throwaway.

A typical week:

1. Monday: an agent runs `artifact list pr audit`, finds nothing, then
   `artifact new pr-284-audit --title ... --summary ... --tags audit,pr`. That
   makes `2026-11-10-pr-284-audit/` with an `artifact.json` holding the title,
   summary, tags, project (the main Git checkout, even from a worktree) and Pi
   session file. The agent writes `index.html` into the folder.
2. Thursday: another session runs `artifact list audit`, finds Monday's page and
   starts the next one from a copy: `artifact new pr-301-audit --from pr-284 ...`.
3. Any time: `artifact open` shows a gallery of every page with a filter box;
   `artifact open pr-284` opens one page.

The `artifact.json` files are the index, read fresh by every `list`; the gallery
(`index.html` in the store) is rewritten after each change. To bring in an older
page, `artifact add <file or folder> --summary ...` copies it and leaves the
original. Nothing deletes pages; remove a folder by hand. The store is private
(`0700`) because pages can hold work data, and it is outside this repository.

To give feedback on a page by pointing at it, run `/artifact-review <id>` in the
Pi session that made it. The page opens from a local server with a review panel:
Option-click any part of it, or select text, write a note, and press Send. After
you confirm them in Pi, the notes arrive in that session as your message (after
the current step if Pi is busy), and the page reloads where you were when the agent changes it. Details
and limits: [`artifact-review`](../pi/extensions/artifact-review/README.md).

### rho and helper agents

`/rho <task>` ([`pi/prompts/rho.md`](../pi/prompts/rho.md)) is a personal
workflow modelled on the habits behind Lauren Tan's pstack results. The agent
restates the goal, writes a done check that can fail, follows a short checklist
(question, bug or feature, PR review or audit, AI decision change; or, read from
[`pi/prompts/rho/`](../pi/prompts/rho/), refactor, speed or a measured number,
multi-PR plan, and fan-out), proves the result on real data,
gets a second opinion from the other model family, and ships a small PR through
the `pr` skill. The reviewer is told the decisions behind the change, so it
checks them instead of guessing intent from the diff, and flags any part that
neither the goal nor a decision explains. On your own change that part moves
to its own PR; on someone else's it is a nit. It merges its own PR without
asking only where
[`rho-may-merge`](../bin/rho-may-merge) says yes (your own GitHub repositories
under `~/Desktop/projects/personal/`, worktrees included), CI passed, the last
review round read the code being merged, every review finding it kept is fixed,
and the PR leaves tests and CI, lint and review rules intact. It keeps a finding
only if it can happen on real input and has happened or would be serious. Review
rounds build on the earlier ones and stop at three. Each code task adds a line
to `~/.local/share/rho/ledger.tsv` (outside this repository) saying how it was
proved and reviewed and which conversation did it, so past work can be audited
without rereading sessions.

`why <file>:<line>` ([`bin/why`](../bin/why)) follows a line of code back to
the conversation that wrote it: the commit, its PR and ledger line, the edit,
what you had said before it and what the agent said just before it, and a
`pi --fork` command to ask that agent in a copy of the conversation. For work
from before the ledger named conversations, or outside `/rho`, it searches the
Pi and OMP session files for the PR (or the commit) and for edits containing
the line, keeping only edits made before the commit in this repository or one
of its worktrees.

`/rho` overrides repository
rules against committing, pushing or merging. It also covers overnight runs
("I'm away"), paced against the time you say you'll be back, and pausing through the [`agent-handoff`](../pi/skills/agent-handoff/SKILL.md)
skill. Whatever in the setup gets in its way (a missing login, a tool that fails
without saying why, a wrong instruction) goes to
`~/.local/share/rho/problems.tsv` (outside this repository), so harness problems
surface even when nobody was watching.

Fan-out ([`pi/prompts/rho/fanout.md`](../pi/prompts/rho/fanout.md)) is for
work that splits into three or more pieces that can run at once, such as an
approved multi-PR plan or a batch of PR audits. The conversation you started
becomes the coordinator. It writes a brief per piece and starts each as a `/rho`
conversation on GPT-6.3 Astra, whatever model the coordinator runs, in its own
Herdr Space (`herdr-app do space.new … --task`), started with `pi --approve`
so a new worktree doesn't wait at Pi's project-trust prompt. Each
worker keeps a status file under `~/.local/share/rho/fanout/<run>/` (outside
this repository) and rings the coordinator with `hc send` only when it needs
you, is ready, merged or blocked. The coordinator relays what doesn't need you,
writing to a worker's inbox file before ringing it, and answers "status" from
those files, with what needs you first. The files are the record; a note only
rings the bell, and one sent to a parked conversation wakes it and arrives as
its first message. In the Herdr sidebar the workers hang under the
coordinator's conversation, folded away unless they need you
([Fan-outs](HERDR-APP.md#fan-outs)).

`/rho` proves each change the way the project itself says to: its guide, its
check command and its saved cases. When a project has no way to run what a task
changed, `/rho` adds one to the project during the task by following
[`pi/prompts/rho-verify.md`](../pi/prompts/rho-verify.md): a command beside the
existing ones, a safe mode where a write leaves the code, and a line in the
project's guide saying what done means. It is fitted to the kind of project (web
page, backend, CLI or library), no bigger than the task needs, and there is no
separate verify skill or agent folder. It adds nothing for questions, docs-only
changes or someone else's PR. `/rho-verify [notes]` runs the same steps on
purpose. Status and next steps:
[plan](plans/active/2026-11-03-rho-workflow.md).

[`pi-agent`](../bin/pi-agent) runs a helper agent: a separate `pi -p` process
with no session, skills or MCP servers, and no extensions except
`omp-anthropic-route`, so it cannot touch the caller's Herdr pane. `-m other`
picks the other model family than the calling session (Claude or GPT), which is
how `/rho` gets its second opinion. `-m claude`, `gpt` (GPT-6.2 Sol), `fast`
(GPT-6 Luna) and pstack's names also work. `-f` loads `codex-fast`, which is
on by default, so a GPT child uses Codex fast mode (more ChatGPT credits);
without `-f` a child runs at the normal tier. `/rho` passes it to its reviewer,
and it does nothing for Claude. Each Claude child runs the route's preflight,
including one small probe request. See `pi-agent --help`.

### pstack

[pstack](https://github.com/cursor/plugins/tree/main/pstack) is Lauren Tan's set
of skills for verified agent work. It is kept as reference and a short
experiment until `/rho` replaces it; the plan removes it afterwards. Pi runs it
skills-only. The pstack Pi extension is not installed, because it registers
tools and adds instructions to every turn, which the
[extension policy](../pi/extensions/README.md) forbids.

The skills come from the Pi port
[`michael-denyer/pstack-claude`](https://github.com/michael-denyer/pstack-claude),
cloned outside this repository at a reviewed commit:

```sh
git clone https://github.com/michael-denyer/pstack-claude ~/.local/share/pstack
git -C ~/.local/share/pstack checkout 513c0886b79a   # v0.9.120
```

To update, run `git -C ~/.local/share/pstack fetch`, read
`git -C ~/.local/share/pstack log --stat HEAD..origin/main`, check out the
reviewed commit, and change the pin above.

- `/poteto <task>` ([`pi/prompts/poteto.md`](../pi/prompts/poteto.md)) is the
  entry point. The agent reads `poteto-mode` by path, and the prompt maps
  pstack's Claude Code tools to what exists here.
- `/skill` does not list pstack's skills: their entry in Pi's `skills` setting
  was removed on 2026-11-26 after none had been used. `/poteto` and `pi-agent -a`
  still read the clone by path.
- Subagents run through `pi-agent` (above), which maps pstack's `opus` and
  `fable` to Claude and `sonnet` and `haiku` to GPT-6.1 Sol and GPT-6 Luna.

### MCP servers

Pi's built-in MCP support reads two files; there is no MCP package to install.

| File | Owner | Use |
| --- | --- | --- |
| [`pi/mcp.json`](../pi/mcp.json), linked to `~/.pi/agent/mcp.json` | This repository | Global servers below |
| `<repo>/.pi/mcp.json` | Each project; read only once the project is trusted | Per-project enable or disable |

How it behaves:

- A project entry **replaces** the global entry of the same name. It must repeat
  the full `command` or `url`, plus `"enabled": false` to disable it.
- `/mcp` toggles are written to the file that defines the server. For global
  servers that is the tracked file, so review them like `settings.json` changes.
- Every enabled server connects when a session starts. After 10 minutes with no
  agent run, `mcp-idle-stop` stops the local (stdio) ones; `/mcp` shows them as
  disconnected, and the next call to a server's tools starts it again.
  [`pi-mcp-stop`](../bin/pi-mcp-stop) does the same at once for every session
  Herdr shows as done or idle, or only the terminals it is given, including
  sessions that never loaded `mcp-idle-stop` (`--dry-run` lists them).
  `pi mcp list` connects each one and reports errors; `/reload` applies changes to
  a running session.
- OAuth sign-ins (`pi mcp login <server>`) are stored in `~/.pi/agent/mcp-auth.json`.
- Tools default to `codemode` exposure: the model calls them from `codemode`
  scripts.
- Penpot stays only in the host-local `~/.config/mcp/mcp.json`, which Pi does not
  read: its token is part of the URL, and Pi does not expand variables in URLs.

The global servers:

- **gcloud** and **gcp-observability** use the same pinned packages as OMP and
  start with every session (needs Node and the gcloud CLI). They start through
  [`bin/npm-mcp`](../bin/npm-mcp), which installs the pinned version once into
  `~/.local/share/npm-mcp/<package>@<version>/` (with npm, on first start) and
  then runs Node on it directly. `npx` would leave an extra `npm exec` process
  of about 47 MB beside each server for the whole session. To change a pin, edit
  the version in `pi/mcp.json` and `omp/mcp.json`; the next start installs it,
  and the old version's folder can be deleted. gcloud is read-only
  only because of the `-c` [allowlist](../omp/gcloud-mcp-allowlist.json); keep it.
  Neither restricts projects: they use your Google IAM, so pass explicit project
  IDs. If auth has expired, run `gcloud auth login` and
  `gcloud auth application-default login`, then `/mcp reconnect <server>`.
  Calling `run_gcloud_command` with `{"args":["version"]}` must be rejected by the
  allowlist.
- **chrome-devtools** is Google's
  [Chrome DevTools MCP](https://github.com/ChromeDevTools/chrome-devtools-mcp),
  Pi's browser for checking pages (browser-use, below, is for doing tasks on
  websites). It starts headless Google Chrome (no window to disturb
  AeroSpace) at 1440×900 with a throwaway profile, so no saved logins, and with
  usage statistics and CrUX lookups off. Open a page with `new_page`, then pass
  the `pageId` it reports to the other tools (screenshots, clicks, console,
  network, Lighthouse). Files it saves go to the system temp folder. Chrome
  closes when `mcp-idle-stop` stops the server.
- **firestore** is the Firebase CLI's MCP server limited by `--tools` to reading:
  Firestore databases, collections, indexes and documents, security rules and
  projects. Asking for a write tool (`firestore_add_document`) answers "could not
  be found"; keep the list read-only when changing it. It signs in with
  Application Default Credentials (`gcloud auth application-default login`), or
  a `firebase login` account if there is one. Every Firestore tool needs an active
  project: the model calls `firebase_update_environment` with `active_project`,
  which saves that choice for the session's folder in the Firebase CLI's own
  settings on this Mac (as `firebase use` does); nothing in the repository or the
  cloud changes. [`bin/npm-mcp`](../bin/npm-mcp) runs the package's `firebase`
  command because the entry sets `NPM_MCP_BIN`.
- **paper** connects to Paper Desktop at `http://127.0.0.1:29979/mcp` when a file
  is open, and can edit the open design. While Paper is closed, each session start
  reports it as failed; run `/mcp reconnect paper` after opening Paper.
- **workspace-context** is this repository's own read-only index of every
  repository under `~/Desktop/projects` and `~/dotfiles`
  ([README](../lib/workspace-context-mcp/README.md)). It runs
  `~/.local/bin/workspace-context-mcp serve`, so `bin/` and `lib/` must be linked;
  `workspace-context-mcp doctor` inspects it without an agent. This repository's
  [`.pi/mcp.json`](../.pi/mcp.json) repeats the definition with the server
  enabled, so sessions started here connect it. OMP enables it too.
- **linear** and **notion** are hosted OAuth servers, turned off
  (`"enabled": false`). To use one, enable it in `/mcp` and sign in once with
  `pi mcp login linear` / `pi mcp login notion`.
- **exa** is Exa's hosted web search, giving Pi `web_search_exa`,
  `web_fetch_exa` and the metered `agent_run`. It signs in through OAuth at
  `https://mcp.exa.ai/mcp?login`; sign in once with `pi mcp login exa`. Without
  `?login` the server answers keyless on a small free plan, so Pi never offers
  a sign-in. Clients without OAuth can send an `x-api-key` header instead
  ([Exa MCP docs](https://exa.ai/docs/get-started/exa-mcp)).
- **firecrawl** is Firecrawl's hosted scraper, signed in through OAuth at
  `https://mcp.firecrawl.dev/v2/mcp-oauth`; sign in once with
  `pi mcp login firecrawl`. Only that URL supports sign-in: the keyless
  `https://mcp.firecrawl.dev/v2/mcp` (scrape, search and parse within daily
  limits) has no OAuth metadata, and logging in against it fails with
  `Unexpected token '<'`
  ([Firecrawl MCP docs](https://docs.firecrawl.dev/mcp-server)).
- **browser-use** drives a real browser for tasks on websites (sign-ups,
  settings, forms). It runs the pinned PyPI package through `uvx`
  (`--cli-mcp`, [docs](https://docs.browser-use.com/open-source/mcp)); to
  change the pin, edit the version in `pi/mcp.json` and `omp/mcp.json`. The
  model writes Python for `browser_exec` and checks pages with
  `browser_screenshot`. Which browser it drives:
  - Normally its own Chromium on a temporary profile, with no logins.
  - Your everyday Chrome, with its tabs and logins, only while you have ticked
    "Allow remote debugging for this browser instance" at
    `chrome://inspect/#remote-debugging` and clicked Allow when it connects.
    Untick it when the task is done.

  Usage telemetry is off (`ANONYMIZED_TELEMETRY=false`), and its
  `browser_feedback` tool, which reports to the browser-use team, is hidden.
  Cloud browsers (`browser_login`) need a paid Browser Use account and are not
  set up. While connected it holds about 130 MB (`uv` plus Python) until
  `mcp-idle-stop` stops it.
- **beacon** is a local HTTP server (`http://127.0.0.1:47321/mcp`) for the
  Beacon productivity app. Its `Authorization` header is a `!` command that
  reads the bearer secret from `~/.config/launchpad/secrets/mcp.secret` at
  connect time; keep that value outside this repository.
- **gmail** (read-only) and **gmail-send** both start
  [`bin/gmail-mcp`](../bin/gmail-mcp), which runs
  `~/Desktop/projects/personal/gmail-mcp/server.mjs` (override with
  `GMAIL_MCP_HOME`). On a new Mac, clone the private
  `monoclonalAb/gmail-mcp` repository there and run `npm ci`; setup is in
  its README. Their tools do not
  overlap, so disabling `gmail-send` in `/mcp` leaves reading intact. Each has
  its own Google sign-in (`gmail-mcp login read`, `gmail-mcp login send`),
  stored under `~/.config/gmail-mcp/`, outside this repository. Every send
  waits for a macOS confirmation dialog, which is why `gmail-send` has a
  240-second `timeout`.
- **slack** is Slack's hosted MCP server (`https://mcp.slack.com/mcp`,
  [docs](https://docs.slack.dev/ai/slack-mcp-server/)), with every scope it
  offers, so it can also send messages, react, create channels, upload files and
  edit canvases, lists and to-dos as you, with no confirmation step. Slack does not
  register clients itself, so Pi signs in as the internal Slack app "Pi Slack
  MCP" in the Everyday AI workspace (api.slack.com/apps), which has the Slack
  MCP Server turned on under Agents. Its client ID is in `pi/mcp.json`; the
  client secret stays in the login Keychain as `slack-mcp-client-secret` and is
  read at connect time. The app's redirect URL must match `callbackUrl`
  (`http://localhost:3118/callback`). `scope` must list only scopes the app has,
  since asking for any it lacks fails the sign-in; it now matches the server's
  advertised list. Sign in with `pi mcp login slack`; after changing scopes run
  `pi mcp logout slack` first, because login skips a server already signed in.
  Slack's server adds a "*Sent using* Pi Slack MCP" line under what three of its
  tools post (`slack_send_message`, `slack_schedule_message`, and
  `slack_complete_file_upload` when it shares the file), with no setting to stop
  it. So `pi/mcp.json` hides them, and the
  [`slack-post`](../pi/extensions/slack-post/index.ts) extension refuses any call
  to them as well and adds two tools in their place: `slack_post_message` (send
  now, or later with `post_at`) and `slack_post_file` (finish an upload and share
  it). They use Slack's own API with the token from this sign-in, so what they post
  shows as yours with no extra line. Drafts (`slack_send_message_draft`) still go
  through Slack's server; you send them yourself. A Pi started before this change
  keeps the old tools until `/reload`.

## OMP

### Settings, models and hotkeys

Ported from Pi on 2026-10-20; the two files are maintained separately.

- [`omp/config.yml`](../omp/config.yml): `xhigh` default thinking, hidden thinking
  blocks, quiet startup and `tui.vimMode` (Esc enters normal mode, as with Pi's
  Vim extension; OMP's mode edits the prompt rather than scrolling the
  transcript). `modelRoles` stay OMP's own; Pi's `enabledModels` is not ported
  because in OMP that key hides every other model.
- [`omp/models.yml`](../omp/models.yml): the same LithosAI DeepSeek V4.1 Flash
  entry as `pi/models.json` (`--model lithosai/deepseek-ai/DeepSeek-V4.1-Flash`).
- [`omp/keybindings.yml`](../omp/keybindings.yml): Pi's `Ctrl+L` model selector and
  `Alt+Enter` follow-up. `Ctrl+L` no longer starts live voice; use `/live`.

### MCP servers

[`omp/mcp.json`](../omp/mcp.json) is an opt-in catalogue. Globally enabled: the
read-only `gcloud` and `gcp-observability`, local
[`workspace-context`](../lib/workspace-context-mcp/README.md), and the servers
ported from `pi/mcp.json` (`linear`, `notion`, `exa`, `firecrawl`, `paper`,
`beacon`); `browser-use` is listed but off, since OMP has its own `browser`.
OMP keeps its own OAuth sign-ins: run `/mcp reauth <name>` once for linear,
notion and firecrawl. Everything else is disabled. This
repository enables Context7, DeepWiki and grep.app in
[`.omp/mcp.json`](../.omp/mcp.json).

To enable a reviewed server for one repository, add it to `<repo>/.omp/mcp.json`:

- Include the complete server definition; project files cannot use
  `enabledServers`.
- Put the file in the directory OMP is launched from; MCP project config is not
  searched up the tree.
- Keep `disabledServers: ["node_repl"]` to suppress the Codex-provided server.
  Never add a name a project needs there: the denylist outranks project files.
- Hosted OAuth credentials are keyed by profile and URL, so they work in a project
  file without signing in again.

Semgrep is CLI-only: `uv tool install semgrep`, then `semgrep scan --config auto`.
Its MCP catalogue entry stays disabled.

**Authentication and prerequisites:**

- Hosted OAuth: use `/mcp reauth <name>` rather than pasting a key for
  `github-mcp`, `sentry`, `linear`, `atlassian`, `notion`, `supabase`, `vercel`,
  `stripe`, `datadog`, `cloudflare-bindings` and `socket`.
- Slack is deliberately absent: its hosted server needs a registered Slack app
  and OAuth client. Add it only with the `oauth`/`auth` blocks from OMP's MCP
  config guide.
- CLI sign-in: `railway login`, `fly auth login`; `snyk` needs Snyk CLI 1.1296.2
  or newer.
- Local apps: Figma needs its desktop app with Dev Mode MCP enabled; Obsidian
  needs the Local REST API community plugin and its key; Qdrant needs a running
  Qdrant; Kubernetes needs Docker.
- Deliberately omitted (archived or superseded):
  `@modelcontextprotocol/server-postgres`,
  `@modelcontextprotocol/server-brave-search`,
  `@modelcontextprotocol/server-memory`,
  `@modelcontextprotocol/server-github`, the reference `puppeteer`/`sqlite` servers, and
  `@railway/mcp-server` (use `railway mcp`).

### Capabilities

This table describes OMP, not tools guaranteed in Pi or any model session. Other
repositories' activation state is host-local; inspect it before relying on it.
Prerequisites and alternatives: the [OMP tooling catalogue](../omp/TOOLING.md).

| Capability | OMP built-in | Alternatives | Enabled where |
| --- | --- | --- | --- |
| Library/API docs | `web_search` | Context7 · Ref.tools · GitMCP · AWS Knowledge/Docs · MS Learn · Cloudflare docs · Terraform registry | context7 (dotfiles MCP; elsewhere inspect project/plugin config) |
| Repo Q&A | — | DeepWiki · GitMCP · Octocode | deepwiki (dotfiles, de-dashboard) |
| Local workspace context | — | [`workspace-context`](../lib/workspace-context-mcp/README.md) (this repo, read-only stdio) | Pi global (`pi/mcp.json`); also OMP global |
| Public code search | `grep` (local only) | grep.app · Octocode · `gh search` via the `github` tool | grep (dotfiles, de-dashboard) |
| Browser drive + inspect | `browser` (Puppeteer, CDP, relay) | Playwright MCP · Chrome DevTools MCP | built-in |
| Semantic code intel | `lsp` (50+ servers) | Serena | built-in |
| Structural search/rewrite | `ast_grep` · `ast_edit` | ast-grep CLI · Comby | built-in |
| Static security | `security_scan` (model-driven, OAuth) | Semgrep · Snyk · Socket.dev | built-in + semgrep CLI |
| Repo/issue/PR | `github` tool · `issue://` · `pr://` | GitHub MCP hosted · GitHub MCP Docker | built-in |
| Web research | `web_search` (DuckDuckGo/Startpage keyless; Brave/Exa/Jina/Kagi/Perplexity/Tavily/SearXNG with keys) | Exa · Tavily · Firecrawl · Jina · Perplexity · Kagi | built-in |
| Memory | `mnemopi` (local SQLite) · `hindsight` (HTTP service) | Basic Memory · mem0 · Chroma · Qdrant · Obsidian | mnemopi |
| Second opinion | `task` subagents + `modelRoles` + `advisor` | PAL (ex-Zen) MCP | built-in |
| Context packing | `read` summaries · `task` scouts | Repomix | built-in |
| Debugging | `debug` (DAP: codelldb, debugpy, dlv, lldb-dap, rdbg, js-debug, …) | — | built-in |
| Databases | `read` handles SQLite directly | Postgres MCP Pro · Supabase | — |
| Notebooks | `eval` (persistent py/js kernels) | Jupyter MCP (Datalayer) | built-in |
| Observability | — | Sentry · Grafana · Datadog | — |
| Issue tracker / docs | — | Linear · Atlassian Rovo · Notion | linear (habithealth-de01) |
| Cloud investigation / infra | — | gcloud · GCP Observability · Vercel · Netlify · Railway · Fly · Cloudflare · Terraform · Kubernetes | gcloud + gcp-observability (global, read-only) |
| Design / payments | — | Figma Dev Mode · Stripe | — |
| LLM-app evals & tracing | — | Promptfoo (CLI) · Langfuse · Braintrust · LangSmith · Arize Phoenix · Opik | — |

For evals and tracing, use Promptfoo as a CLI by default:
`npx promptfoo@latest eval` takes YAML, runs locally, and gates CI without an MCP
server. Choose Langfuse when self-hosted tracing is needed; its MIT core has
cloud/self-host parity. The disabled `langfuse` entry is only for conversational
trace lookup.

### Skills, subagents, extensions and plugins

- **Skills:** the managed skills live in [`pi/skills/`](../pi/skills/)
  (`~/.pi/agent/skills/`), shared by both harnesses: Pi's `/skill` scans it
  natively, and [`omp/config.yml`](../omp/config.yml) adds it to OMP through
  `skills.customDirectories`. OMP also discovers `~/.omp/agent/skills/` (native,
  highest precedence, now unmanaged), `~/.claude/skills/`, `~/.agents/skills/`,
  project `<cwd>/.omp/skills/`, and project `<cwd>/.github/skills/`. Roots are
  non-recursive, one level below `skills/`, and need `name` and `description`
  frontmatter.
- **Private work set-up:** material that names customers or internal
  process lives in a separate private repository, `~/dotfiles-work`, never
  here. It holds work-only skills (`review-tier`), the DE workspace guide
  (`~/Desktop/projects/DE/AGENTS.md` and `agents/`) and Herdr worktree
  pointers, deployed with `dotfiles-link --repo ~/dotfiles-work`. Its own
  README lists what is there.
- **Skill scope:** keep only cross-repository skills in `pi/skills/`:
  `agent-handoff`, `pr`, `repo-recon`, `socratic-tutor` and `visual-verify`.
  [`socratic-tutor`](../pi/skills/socratic-tutor/SKILL.md) is Jane Street's
  skill from [`janestreet/agent_skills`](https://github.com/janestreet/agent_skills),
  unchanged from commit `7c6715c`, with its MIT
  [licence](../pi/skills/socratic-tutor/LICENSE.md); it teaches by questions
  when asked "teach me" or "quiz me". This repository keeps no
  repository-specific skills. Those belong in the repository they apply to
  (for example its `.agents/skills/`), or, for DE work, in the team's
  `shared-agent-skills` repository, which Pi's `skills` setting offers in
  `/skill` (for example `lintmax`, `kpi-tracking` and
  `perform-dangerous-action`). The former `pi/scoped-skills/` copies of those
  skills, `gcp-investigate`, `llm-eval`, `omp-repo-setup` and
  `secret-sast-sweep` were removed on 2026-11-26 after almost no use.
- **Custom subagents:** `~/.omp/agent/agents/*.md` and `<cwd>/.omp/agents/*.md`.
  Required frontmatter: `name`, `description`; optional: `tools`, `spawns`,
  `model`, `thinking-level`, `autoloadSkills`, `prewalk`, `advisor`. Bundled
  agents are `scout`, `designer`, `reviewer`, `security-reviewer`, `librarian`,
  `task` and `sonic`. `.claude/agents` is deliberately not scanned.
- **Extensions and hooks:** `~/.omp/agent/extensions/` (including `pi-rewind`) and
  `<cwd>/.omp/hooks/{pre,post}/`; both use TypeScript/JavaScript default-export
  factories. Pi's own extensions are listed [above](#extensions).
- **Plugins:** `omp plugin install <spec>` or `omp plugin link <path>`; state
  lives under `~/.omp/plugins/`.
- **Marketplaces:** `/marketplace add <owner/repo>`, then `/marketplace discover`.
  Catalogues live at `.omp-plugin/marketplace.json` or
  `.claude-plugin/marketplace.json`; the Claude Code plugin format is compatible.
