# Pi Tasks

`C-a t` opens a popup form: describe the work, pick a model and thinking level,
press Enter. The launcher names the task, creates a new branch and worktree Space
through Herdr, and starts Pi there as the Space's **only tab**. It only ever starts
Pi. It is a local Herdr plugin, not a Herdr patch or a Pi extension.

## Using the form

```text
 Pi task · beacon                                          named by gpt-6-astra
 ──────────────────────────────────────────────────────────────────────────────
 Describe the task
 ──────────────────────────────────────────────────────────────────────────────
 claude-opus-5-5 · xhigh · from main · leave changes · more

 ⏎ start  ⇥ options  ^L model  ⇧⇥ effort  esc close  @ files  / prompts
```

The task input is Pi's own editor with your `~/.pi/agent/keybindings.json`
overrides, so normal Pi editing keys work. As in Pi, its border takes the thinking
level's colour. Under it is one row of options. The bottom line shows what the keys
do for whatever is focused, and any status or error.

| Key | Action |
| --- | --- |
| `Enter` | Start the task. On an option: choose or switch it |
| `Tab` | Move to the options, then through them and back to the task |
| `←` / `→`, `↑` | Move between options; back to the task |
| `Ctrl+J` / `Shift+Enter` | Newline |
| `@` / `/` | Complete a file in this checkout / a Pi prompt template (`Tab` accepts) |
| `↑` (in the task) | Recall a previous task for this repository |
| `Shift+Tab` | Cycle thinking effort |
| `Ctrl+L` | Model picker |
| `Ctrl+P` / `Shift+Ctrl+P` | Cycle models (Pi's `enabledModels`, else all available) |
| `Ctrl+V` / Alacritty `Cmd+V` | Paste a clipboard image as `[img #N]` (text paste still works) |
| `Ctrl+C` | Clear the draft (it is copied to the clipboard first); twice within 500 ms closes |
| `Esc` | Close (or leave a picker) |

**Colours** follow the shared Catppuccin flavour (see [Theme](../../../docs/THEME.md)).
The popup reads the colours that `theme` writes into Herdr's generated config each
time it opens. Without them it uses the terminal's own colours.

**Drafts are kept.** Closing the popup any way other than starting the task (Esc,
Ctrl+D, or Herdr closing it) saves the draft, images included, for that repository.
The next `C-a t` there restores it. Starting the task clears it.

**Options, left to right:**

- **Model / effort.** The model defaults to the last one used for this repository
  (shared across its worktrees), else the model a plain `pi` starts with. Like Pi,
  that is the first of Pi's `enabledModels`, or `defaultModel` only when it is one
  of them (or when there is no list). An unavailable model must be re-chosen; it
  never silently switches provider.
- **from main.** By default the task starts from the source checkout's committed
  `HEAD` when the form opened. Switching to `from origin/main` (or whatever
  `origin/HEAD` names) fetches that branch when you press Enter and starts there.
  The choice is remembered per repository. The fetch updates only the
  `origin/<branch>` tracking ref.
- **leave / bring changes** (only when the source has uncommitted work). `leave`
  keeps them in the source. `bring` copies tracked edits, staged files and untracked
  files into the new checkout. Your source checkout is only read. Bringing changes
  needs `from main` (the current commit).
- **more.** Branch (skips naming), a custom base (overrides the start point) and an
  absolute checkout path outside the source.

Images: PNG, JPEG, GIF or WebP, up to 8 images / 20 MiB per popup. Delete the
marker to drop one. A text-only model is rejected before anything is created.
Images go only to the new Pi conversation, never to task naming.

Cancelling before Start creates nothing except the saved draft. After Start, wait
for the result, because Git operations already issued cannot be cancelled.

## Naming

Start makes one short, tool-free request that turns the task into a 2–6 word name
such as `task/fix-login-spinner`, plus the Space and Pi session name. It asks for no
thinking: with thinking on, even at its lowest level, a reasoning model can answer
the task instead of naming it. A model that cannot turn thinking off uses its
provider's default. The top right of the form shows which model will do it:

1. `naming_model` from `~/.config/herdr/plugins/config/martinro.task-launcher/config.toml`,
   for example `naming_model = "lithosai/deepseek-ai/DeepSeek-V4.1-Flash"`.
2. Otherwise the model a plain `pi` starts with (as for the form's default above).
3. Otherwise the task's own model.
4. Otherwise the first model in Pi's `enabledModels` that is not skipped below.

Models that must go through the `omp-anthropic-route` Pi extension (direct Anthropic
with a Claude subscription login) are skipped. This launcher loads no Pi
extensions, so it never sends that traffic. A `/template` task is named after the
template's description. Set a branch under **more** to skip naming.

Naming is built not to fail on one bad reply:

1. A reply that holds a name is tidied, not rejected: a `Title:` label, markdown,
   a preamble line, punctuation, a slug, or a name over 48 characters (cut at a
   word). Only a reply with no name in it, or a sentence of prose (the model
   answered the task), counts as a failure.
2. If a model fails that way, errors, or takes over 15 s, the next model in the
   list above tries. A lone naming model tries twice. All tries share 30 s.
3. Only if every try fails does the task start as `task/untitled-task-<id>`. The
   popup then says why, including what each model replied.

## Pi in the task tab

- **No trust prompt.** Pi asks to trust every new folder that has `.pi` settings.
  The launcher reuses the decision you already saved for the source checkout (or a
  parent folder) and passes `--approve` or `--no-approve`. If you never decided for
  the source, Pi asks as usual. Nothing is added to `~/.pi/agent/trust.json`.
- **Session ID.** Pi starts with `--session-id <task id>`. To reopen the
  conversation later, run `pi --session-id <task id>` (or `pi -c`) in the checkout.
- **`.worktreeinclude`.** If the main checkout has this file (gitignore syntax, the
  same convention as Claude Code), ignored paths it lists are cloned into the new
  checkout before Pi starts. Typical entries are `.env` and `node_modules/`. On APFS
  the clones are instant and use no extra space. Existing files are never
  overwritten. Failures show as a Herdr notification and Pi still starts.

## Setup

Requires the patched Herdr 0.9.5, npm Pi (tested with 1.2.0) on Node 22.19+, and
the `pi` wrapper from `bin/`, which adds `--no-skills` and fullscreen mode. The
launcher sets a minimal `PATH` and uses the nvm default Node; it never sources shell
configuration. It reads Pi's cached model catalogue without loading extensions, so
extension-only models are not listed.

Pi's public API covers almost everything the launcher needs. The keybinding manager
and clipboard readers (`PRIVATE_MODULES` in `pi-runtime.mjs`) are internal files
that only the npm package has. **Pi's managed installer is therefore unsupported.**
`--check` names any file or API a new Pi release has removed.

```sh
dotfiles-link check             # review, then dotfiles-link apply
herdr plugin link ~/.config/herdr/plugins/task-launcher --enabled
theme apply                     # regenerates config.toml with the C-a t binding
herdr config check
sh ~/.config/herdr/plugins/task-launcher/launch.sh --check   # dependency check only
```

Edits to the linked plugin files apply the next time the popup opens.

## In the Herdr app

The Herdr desktop app has no plugins, so its `popups` mod
([`herdr-app/mods/popups`](../../../herdr-app/mods/popups/main.js), see
[HERDR-APP.md](../../../docs/HERDR-APP.md#popups)) opens the same form for `C-a t`:
`launch.sh form` in an app dialog, with `HERDR_TASK_BACKEND=app` and the focused
pane's folder in `HERDR_TASK_SOURCE`. The form, naming, drafts, history,
preferences and Pi tab are the same; only the five Herdr socket calls change.
[`app-rpc.mjs`](app-rpc.mjs) does them with git and `herdr-app do`:

1. The worktree goes to `~/.herdr/worktrees/<repo>/<branch, slashes as dashes>`,
   where the app's own worktree dialog puts them, so the Spaces tree nests it
   under its repository.
2. A Space named after the task opens there, then a tab running `launch.sh run`.
3. The Space's first shell tab is closed, leaving Pi as its only tab.
4. Notices that terminal Herdr shows as a toast (`.worktreeinclude` failures) are
   printed in the Pi tab.

The form's colours come from the app's Catppuccin theme file for the current
flavour instead of Herdr's generated config. State is shared with terminal Herdr
(the directory below), so a draft started in one shows up in the other.

### On another computer

In a Space that lives on another computer (Settings → Machines), `C-a t` starts
the task on that computer. A program there cannot reach the app window you are
at, so the form hands the Space back through a file. Example, at this Mac in the
`beacon` Space of `erics-macbook-pro-2`:

1. You press `C-a t`. The popups mod reads that computer's home folder and its
   launcher's `version` (0.3 or later is needed; older gets "too old to start a
   task from here: pull dotfiles there").
2. The form opens over `hc run --on erics-macbook-pro-2`, in the Space's folder,
   with `HERDR_TASK_BACKEND=handoff` and `HERDR_TASK_HANDOFF` set to a file in
   that computer's `handoffs/` folder (see below). It uses that computer's Pi,
   models, logins, drafts and history.
3. You press Enter. The form names the task and makes the worktree there, then
   writes `{ name, folder, argv }` to the handoff file instead of calling
   `herdr-app`.
4. The popups mod, checking once a second, finds the file, deletes it, and runs
   `space.new` on that computer with `argv` (`launch.sh run`): Pi is the Space's
   only tab, and the Space takes focus here.

If the Space cannot open, a notice gives the `launch.sh run <task-id>` command to
run on that computer. Closing the form without starting a task opens nothing.
The `handoff` backend value is new so an older launcher refuses it ("Open Pi
Tasks from inside Herdr.") before any Git change.

## State and recovery

State lives in `~/.local/state/herdr/plugins/martinro.task-launcher/`. Everything
is private (mode 600):

- `preferences/<repo-hash>.json`: last model, thinking level and start point.
- `drafts/<repo-hash>.json`: the unsent draft, with its images.
- `history/<repo-hash>.json`: the last 20 started tasks, for `↑`.
- `requests/<task-id>.json`: the handoff from the popup to the Pi tab (task text,
  images, session ID, trust decision).
- `requests/<task-id>.runner`: the Pi tab's process ID while it runs.
- `handoffs/<id>.json`: a Space a form on this computer made for an app window
  on another one, until that window opens it (seconds).
  [On another computer](#on-another-computer) has the steps.

A request is deleted when Pi exits normally or when you close its tab or Space.
Each `C-a t` also sweeps requests no Pi tab can use any more: the checkout was
deleted, the tab's process died, or the request is over 30 days old.

**If Pi exits with an error,** its tab offers:

- `Enter`: resume this task's conversation. If Pi never saved one, it starts again
  with the original task.
- `new`: a fresh conversation with the original task.
- `q`: close. The request is kept, so
  `sh ~/.config/herdr/plugins/task-launcher/launch.sh run <task-id>` can run it
  later. Never do this while the original tab is still open.

**On launcher errors** the form keeps your text. If the worktree was created but
copying changes or opening Pi failed, retry reuses that checkout. If a reply was
lost, the form shows the branch and disables retry; inspect the Space before
trying again. Worktrees and branches are cleaned up by hand (`C-a C-g`).

## Verification

```sh
node --test herdr/plugins/task-launcher/*.test.mjs
PYTHONDONTWRITEBYTECODE=1 python3 herdr/plugins/task-launcher/pty-smoke.py
```

Both use temporary Git repositories, fake Herdr/Pi and a loopback naming provider;
`app-rpc.test.mjs` runs a whole launch against a fake `herdr-app`.
Neither reads or writes the real clipboard or contacts a provider. The PTY check
also closes a running Pi tab's terminal to prove its files are removed. For a
native UI check, use a separate Herdr instance with its own socket and state, keep
the task text empty, and never send test keys to an existing agent pane. Real
task startup needs its own approval.
