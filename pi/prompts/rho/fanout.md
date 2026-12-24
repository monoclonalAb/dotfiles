# Fan-out checklist (rho)

For work that splits into pieces that can run at the same time, each ending as
its own PR or audit: an approved multi-PR plan (`plan.md` step 6), or "audit
these PRs". This conversation becomes the coordinator. Each piece goes to a
worker: a full `/rho` conversation in its own Herdr Space, which I can step into.
Workers report to the coordinator, not to me. The coordinator handles what it
can and brings me only what needs me. It writes no code itself: steps 5 to 7 of
Every task happen in each worker, and the coordinator's step 8 is Finish below.

Don't fan out fewer than three pieces, pieces that change the same files, work
where each step depends on the last (a bug hunt), or work that turns on my taste
(wording, a layout). Do it in this conversation and say why.

## Set up

1. Make a folder for the run, `~/.local/share/rho/fanout/<slug>/`, and note your
   own terminal: `echo "$HC_TERMINAL_ID"`.
2. Write `run.md` there: the goal, the pieces with the files each owns (no file
   in two pieces), what they share (interfaces, names, a schema), which piece
   waits for which, and the merge order. Code that other pieces build on is its
   own first PR. Link a repo plan from `plan.md` rather than copying it.
3. Write `<piece>.brief.md` for each worker. Every brief stands alone: the goal,
   the files it owns and must not touch, what it waits for, its done check, the
   path to `run.md`, whether I'm away, and the worker rules below with your
   terminal and the run folder filled in. An audit's brief is the PR link,
   whether I'm away and the worker rules.
4. Start each worker in its own worktree and Herdr Space, made as the Herdr
   section of `~/.pi/agent/AGENTS.md` says. Use the piece's branch if one
   exists, else a new one from the base
   (`git worktree add -b <branch> <path> <base>`). Then, in one go, start Pi
   on the `rho.fanout_worker` model from `workflow-models` with the task, label
   the worker's terminal and put its Space in the same environment as the
   repo's. Workers run the configured `rho.fanout_worker` model whatever model
   this conversation runs (change it with `/workflow-models`), so their
   `-m other` reviewers use the opposite provider. `--approve` trusts the
   worktree's project files (`.pi/`, `.agents/skills`) for that Pi only, so a
   new worktree doesn't stop at Pi's "Trust project folder?" prompt:

   ```sh
   : "${HC_TERMINAL_ID:?run this from the coordinator conversation}"
   worker_model=$(workflow-models get rho.fanout_worker) &&
   out=$(herdr-app do space.new --name "<short name>" --folder "<worktree>" --argv "$(jq -nc --arg m "$worker_model" '["pi","--approve","--model",$m]')" --task "/rho <one line>. Read the full brief first: <brief>" --focus false) &&
   hc label "$(printf '%s' "$out" | jq -er .terminal)" rho.coordinator="$HC_TERMINAL_ID" rho.status="$HOME/.local/share/rho/fanout/<slug>/<piece>.status.md" &&
   herdr-app do "spaces-env.assign:$(printf '%s' "$out" | jq -er .space)=<personal|work>" '{}'
   ```

   The labels hang the worker under your conversation in the sidebar, folded
   away until its status file says it needs me. Not a tab in your own Space: a
   worker's own Space shows its branch and pull request. An audit needs no
   worktree (`/rho` makes one under `/tmp`): use the repo's checkout as the
   folder. Run at most six workers at once unless I say more.
5. Check each worker took its task: `hc get <terminal>` shows it working. If
   not, read its screen (`hc read`). Don't answer a dialog yourself: list the
   piece as waiting on me. Once it's clear, send
   `Read ~/.pi/agent/prompts/rho.md and follow it. Task: <one line>. Brief: <brief>`
   (a sent note starts with an `<hc>` tag, so `/rho` in it would not expand).
   Add each worker's Space and terminal to `run.md`. Tell me in a few lines
   what started, then stop.

## Worker rules (copy into every brief)

- Keep `<piece>.status.md` in the run folder current, overwritten at each
  milestone, not each step: the first line is `state:` with one of `working`,
  `needs-you`, `ready`, `merged` or `blocked`; then the PR link and head
  commit; then at most five plain lines. `ready` means checks and review passed
  and the PR waits for a merge; for an audit, that the verdict and findings are
  written. The sidebar reads this line, so a worker in `needs-you` or
  `blocked` shows even while its fan-out is folded.
- When the state changes to anything but `working`, or you change something
  other pieces build on, ring the coordinator with one line:
  `hc send <coordinator> "<piece>: <state>. See <status file>"`. Notes between
  you and the coordinator are not messages to a person and need no permission.
  If a send fails, carry on: the file is the record.
- Read `<piece>.inbox.md` in the run folder at the start of each of your turns.
- Don't merge until the pieces ahead of you in `run.md`'s merge order have
  merged.
- `needs-you` is a decision or an action only I can take (a key, an approval,
  anything on rho's always-ask list). Write it as one question with the options
  and your pick. Keep working on whatever the answer doesn't change.
- Stay inside your piece: don't touch another piece's files or start its work.
  If the plan is wrong, say so as `needs-you` rather than working around it.
- If I answer you here directly, update the status file.

## While they run

- The status files are the record, and a note only rings the bell, so on any
  note and whenever I ask for status, reread every status file. Check a PR's real
  state with `gh pr view` before calling it ready or merged; don't rebuild the
  picture from GitHub.
- To tell a worker something (my answer, a merged PR, a changed interface),
  append it to its `<piece>.inbox.md`, then, if the worker has started, ring it
  with `hc send`.
- When a worker reaches `needs-you`, `blocked`, `ready` or `merged`, tell me in
  this conversation: what finished, or what needs my decision with the options
  and your pick, and which workers you started next. Handle what doesn't need
  me (tell the pieces that wait on a merged PR to merge main, pass a changed
  interface to the pieces that use it, start the next worker), then say so in
  one line.
- Before starting a later worker, read this checklist again: it may have
  changed since the run began.
- On status, answer in this order: what needs me (each one question with the
  options and your pick), what is ready and its merge order, then one line per
  running worker. Send my answers on as above.
- Merges follow rho's merge rule. Where it doesn't allow one, merge only
  `ready` PRs, in `run.md`'s order, when I say, with
  `gh pr merge --match-head-commit <commit in the status file>`, and after each
  merge tell the pieces that wait on it.
- A worker that stopped without a status file, or whose Space is gone, is a
  gap, not a pass: start it again once, then report it.

## Finish

When every piece is merged, closed, blocked or, for an audit, ready, write one
report as in rho step 8: each PR and its state, the evidence, and anything
still waiting on me. For audits, one list: approve, fix first (with the
must-fix findings), then nits. Each worker writes a ledger line where rho
step 8 asks for one; the coordinator writes none. List the worker Spaces and
worktrees that can go; close them only when I say.
