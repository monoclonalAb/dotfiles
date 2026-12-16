# rho: many small, verified PRs a day

**Status:** Active
**Scope:** `pi/prompts/rho.md`, `pi/prompts/rho/`, `pi/prompts/rho-verify.md`, `bin/pi-agent`, `bin/rho-may-merge`,
`lib/pi-agent/`, `lib/rho/`,
`docs/AGENT-TOOLS.md`, `docs/VERIFICATION.md`; temporarily `pi/prompts/poteto.md`
and a pstack clone outside the repository.
Later, a verify script in a first customer repository (its own branch and PR),
and a spare Mac set up as an agent runner (outside this repository).

## Objective

A personal workflow, `/rho`, that takes the habits behind Lauren Tan's
[pstack](https://github.com/cursor/plugins/tree/main/pstack) results and fits them
to this owner's work. Target: about 2,000 merged PRs a month without lowering
quality. That is roughly 65 a day, too many to review by hand, so trust has to
come from checks the agent runs: a done check, proof on real data, a second
model's review, CI, and a per-repository merge rule.

## Non-goals

- Copying pstack's 67 skills, 23 playbooks or its Pi extension.
- Auto-merging or deploying anywhere without an explicit per-repository rule.

## Context and constraints

- Design evidence: a review of the owner's last two weeks of Pi sessions and
  their GitHub PRs, kept privately at `~/.local/share/rho/findings-2026-11-03.md`
  (not in this public repository). Main findings: most sessions are questions,
  PR chores, features and AI-decision work; the most common correction is having
  to ask for commit, push or PR; the next are unclear explanations and wrong
  scope.
- This repository is public. Keep customer names, systems and data out of it,
  including from this plan.
- [`pi/extensions/README.md`](../../../pi/extensions/README.md) forbids
  extensions that add tools or instructions to every turn, so helper agents run
  through `bin/pi-agent` instead.
- `/rho` ships through the [`pr` skill](../../../pi/skills/pr/SKILL.md) (which
  `/pr` also runs) rather than its own PR rules.

## Acceptance criteria

- [x] `/rho <task>` expands in Pi and a model follows it (restate, done check,
      checklist, second opinion, ship, report).
- [x] `pi-agent -m other` reviews with the other model family.
- [ ] One week of real use; corrections and merged-PR count compared with the
      private baseline.
- [x] `/rho-verify` exists to give a project its own way to prove a change.
- [ ] The first customer repository has its own command, named in its guide,
      that runs a workflow on a case with every external write blocked and
      prints the evidence (added by `/rho` during a task, or with
      `/rho-verify`).
- [x] A merge rule names where the agent may merge its own green, reviewed
      PR: `bin/rho-may-merge` (owner, 2026-11-03: the personal folder).
- [ ] Several `/rho` tasks run in parallel Herdr worktrees and overnight under
      `/goal`, with merged PRs as output.
- [ ] One overnight `/rho` task on the spare Mac ends as a merged PR, with
      every change in "Step 4 on a spare Mac" in place.

## Approach

1. `/rho` v1 from the session evidence. Done.
2. A week of real use. Each repeated correction becomes a line in `rho.md` or,
   better, a check (`/feedback`).
3. Verify script in the first customer repository.
4. Parallel and overnight runs, on a spare Mac (below). Widen the merge rule
   (for example to DE repositories) only after a clean week.
5. Remove `/poteto` and the clone once `/rho` has replaced them. (The pstack
   `skills` entry in `pi/settings.json` was removed on 2026-11-26 because no
   pstack skill had been used; `/poteto` and `pi-agent -a` read the clone by
   path, so they still work.)

### Step 4 on a spare Mac

Proposed (owner, 2026-11-03). A spare M4 MacBook Pro (24 GB, 1 TB) runs `/rho`
tasks overnight and in parallel, so this Mac stays free. The models run at the
providers, so the spare Mac only runs Pi, worktrees and tests. Estimate, not
measured: 5 to 8 tasks at once. The expected limit is model usage, not memory,
because each task uses a worker and a reviewer from the other model family.

Start after step 2's clean week, in this order:

1. Set up the spare Mac with the checklist below.
2. Start tasks by hand from this Mac: `C-a '` switches Herdr to the spare
   Mac's screen, `C-a t` starts a task there, and `/rho` runs interactively in
   "I'm away" mode. This avoids the untested headless questions below.
3. Automatic triggers only after hand-started runs have merged cleanly: a
   launchd job on the spare Mac that checks every few minutes for issues the
   owner labelled `rho` and starts a task for each. Not a GitHub self-hosted
   runner on public repositories: GitHub warns that pull requests from forks
   can run code on it.

Setup checklist (nothing run yet).

Machine, from the admin account:

- [ ] FileVault and the firewall on.
- [ ] No sleep on the charger: `sudo pmset -c sleep 0 disksleep 0`, lid open
      (a closed MacBook sleeps without an external display). After an
      unplanned restart, FileVault waits for the password and nothing runs,
      SSH included; for planned restarts use `sudo fdesetup authrestart`.
- [ ] Tailscale (in the Brewfile) and Remote Login for the agent user only,
      SSH key only.
- [ ] Homebrew and the Brewfile, installed from this account because Homebrew
      is shared and the agent user is not an admin.

Agent user (standard, not admin):

- [ ] Create the user.
- [ ] Clone the dotfiles and run `dotfiles-bootstrap` as that user for Node,
      Pi, the links and the patched Herdr. Untested as a non-admin user; its
      Homebrew step should find the packages already installed.
- [ ] **Trimmed agent configuration (needs a design).** `pi/mcp.json` and
      `omp/*.json` hold absolute `/Users/eric/...` paths and the owner's
      personal MCP servers, and every user gets the same linked files. The
      agent user needs its own trimmed copies without editing the shared ones.
- [ ] Sign-ins in this user only: Pi's Claude and GPT logins, and
      `gh auth login` as the GitHub machine account.
- [ ] A `~/.gitconfig` with the machine account's name and email. Git reads it
      after the linked `git/config`, which sets the owner's name, so the
      agent's commits are not attributed to the owner.
- [ ] Chosen repositories cloned into `~/Desktop/projects/personal/` (see
      "Merge folder" below).
- [ ] Project tools only when a project needs them, such as a local Postgres.

Running and watching:

- [ ] `herdr machine add agent@<spare-mac> --label spare` on this Mac; check
      that `C-a '` reaches it and that its Herdr server keeps running after
      the SSH connection closes.
- [ ] A weekly launchd cleanup that removes merged worktrees and branches and
      warns when the disk is low. Like every launchd job here, it sets its own
      minimal `PATH`.
- [ ] Update with `dotfiles-update` as the agent user after `/rho` changes,
      never while tasks are running.

Changes needed before the first unattended run:

- [ ] **Merge folder.** `rho-may-merge` allows only main checkouts under
      `$HOME/Desktop/projects/personal`. Clone into the same layout on the
      spare Mac, or make the folder a setting. A runner's work folder would
      always get `no`: safe, but nothing would merge.
- [ ] **Merge limits that the agent cannot skip.** The merge rule is a script
      the agent chooses to run, so GitHub has to enforce it. Proposed: the
      spare Mac signs in as a separate GitHub machine account, added as a
      collaborator only on chosen repositories, so it cannot reach the
      organisation's. Each chosen repository gets a ruleset on its default
      branch: pull request required, CI required, bypass for the repository
      admin (the owner) only. On GitHub Free, rulesets work only on public
      repositories, and most of the owner's public ones have no CI workflow
      yet, so "CI required" needs one added first.
- [ ] **Secret scan before going public.** Before making a private repository
      public so a ruleset can protect it, scan its full Git history for
      secrets (for example with gitleaks); anything ever committed becomes
      public too.
- [ ] **Reports reach the owner.** Remote runs put their report and any stop
      reason in the PR, or on the issue that started them, not only in the
      terminal.
- [ ] **Always push.** Remote runs push their branch, `wip:` commits included,
      so paused work is not stranded on the spare Mac. `rho.md` currently
      pushes only branches that were already pushed.
- [ ] **One claim both Macs see.** "Find the place" checks local branches and
      worktrees, which each Mac sees only for itself. Mark taken tasks where
      both can see them, such as an issue assignee or label, besides
      `gh pr list`.
- [ ] **Only provable tasks.** Send the spare Mac only tasks whose done check
      can run there. It holds dev and test credentials only (for example SOPS
      with one age key per environment, where a project needs shared test
      keys). Tasks that need production data or personal credentials stay on
      this Mac.

Not tested: whether `pi -p "/rho ..."` expands the template (Pi's docs say every
mode loads the same templates), and whether `/goal`, an extension command, works
without the interactive interface.

## Progress

- [x] pstack research and a pinned clone for reference
      (`~/.local/share/pstack`, `513c0886b79a`).
- [x] `bin/pi-agent` with tests; `/poteto` as a first experiment.
- [x] Session review (private findings file above).
- [x] `pi/prompts/rho.md` written and linked.
- [x] Second round of pstack ideas (owner chose 11 of 13 plus `/rho-verify`):
      a blocked review is not a pass, rerun reviewer findings, read real state
      before reporting, tests that fail when behaviour breaks, failing test
      committed before the fix, run instead of asking, split into small PRs,
      "I'm away" mode, pause and pick up through `agent-handoff`, throwaway
      prototypes for design choices, no narrating comments. `rho.md` is 8.5 KB
      against roughly 40 KB that `/poteto` reads before starting.
- [x] Merge rule: `bin/rho-may-merge` with tests; `rho.md` merges only on its
      `yes`, green CI and no unfixed proven review finding.
- [x] Three more pstack playbooks ported as checklists `/rho` reads by path
      (owner, 2026-11-03): refactor, speed or a measured number (Perf issue
      and Hillclimb together), and multi-PR plan, in `pi/prompts/rho/`.
- [x] Review findings must survive real data (owner, 2026-11-16): after the
      rerun, step 6 asks whether real input reaches the bug, how often it has
      happened in production, and how bad it would be. Seen: fix. Unseen and
      serious: cheapest safe fix. Otherwise drop, listed with evidence. Prompted
      by Codex and audit P1s on a customer PR that real data showed never occur.
- [x] Verification round (2026-11-17), from Anthropic's
      [How the Claude Code team thinks about verification](https://claude.dev/blog/how-the-claude-code-team-thinks-about-verification/)
      and a review of the two weeks of sessions and PRs since `/rho` began
      (private, `~/.local/share/rho/findings-2026-11-17.md`). `rho.md` gained a
      PR review checklist (over half of `/rho` uses, and it had none); review
      rounds that carry the earlier findings, stop at three and use one
      reviewer; review rules read from the base branch; a ledger line per code
      task saying how it was proved and reviewed; three attempts on a failing
      check, then stop; no weakened checks; and a port's intended differences
      listed first. The merge rule now needs the last round to have read the
      merged code and leaves PRs that change their own checks to the owner.
- [x] Verification built into `/rho`, with no separate skill (owner,
      2026-11-17): step 5 proves a change the way the project itself says to.
      Where the project has no way to run what the task changed, `/rho` adds
      one to the project by reading `rho-verify.md`: a command beside the
      existing ones, a safe mode in the code and a line in the project's guide.
- [x] Fan-out checklist (owner, 2026-12-08): `pi/prompts/rho/fanout.md`,
      named in `rho.md` and in `plan.md`'s hand-over step. First real run on
      8 Dec (four workers).
- [x] Fan-outs in the Herdr sidebar (owner, 2026-12-09): workers' Spaces hang
      under the coordinator's conversation, folded by default, showing only
      workers in `needs-you` or `blocked` (`herdr-app/mods/spaces-tree`,
      `fanOut`). The coordinator labels each worker's terminal with
      `rho.coordinator` and `rho.status` (its status file), and the sidebar
      reads the state from that file.
- [x] Fixes after the first run (owner, 2026-12-09): five of its nine workers
      were missing from the dropdown. The coordinator had copied the worker
      rules at the start of the run and never reread `fanout.md`, so it set no
      labels; no worker set `rho.state` either, though all nine kept their
      status files current. Asked to nest the workers, it also edited
      `fanout.md` to start them as tabs of its own Space (two were). Now:
      `fanout.md` starts, labels and assigns a worker in one block, back to one
      Space per worker, and has the coordinator reread the checklist before
      later workers; the sidebar reads states from the status files and also
      nests workers in tabs of the coordinator's Space. The coordinator's
      "tell me when a worker needs me or finishes" rule, which the owner asked
      it for, stays.
- [x] No To review for fan-out workers (owner, 2026-12-09): the sidebar
      publishes the workers and their status files' states
      (`spaces-tree.fanout`); `next-agent` leaves a worker's finished turn out
      of To review and counts `needs-you` or `blocked` as Needs you, and
      `toast-filter` drops a worker's "Pi finished" note. The alert sound is
      the app's and still plays.
- [x] Decisions in the review brief (owner, 2026-12-09), from Zed's
      [Delta](https://zed.dev/blog/delta-public-beta), where review keeps the
      agent's conversation: step 6's brief now lists the decisions behind the
      change as claims to check, and asks for any part of the diff that neither
      the goal nor a decision explains (own change: its own PR; someone else's:
      a nit).
- [x] `why <file>:<line>` (owner, 2026-12-09), after Delta's Agent Blame:
      `bin/why` follows a line to its commit, PR, ledger line and the
      conversation whose edit wrote it. Step 8's ledger line now ends with the
      conversation's file (`$PI_SESSION_FILE`) and asks for `owner/name` and
      the PR link.
- [x] Workers skip the trust prompt (owner, 2026-12-17): a new worktree of a
      repo with `.agents/skills` (`cove-intelligence`, `ckc-ai`) stopped at
      Pi's "Trust project folder?" prompt, because worktrees under
      `~/.herdr/worktrees/` sit outside the trusted `~/Desktop/projects/`
      folders; the five `cove-intelligence-plan` workers each needed a click.
      `fanout.md` now starts workers with `pi --approve`, which trusts for
      that process only and saves nothing; the `pi` wrapper repeats it on a
      reopen.
- [ ] Step 2 onward. The review found `/rho` in 17 of 234 sessions, one active
      project whose guide names no way to prove a change, and merged PRs a day
      unchanged from the baseline.

**Open questions for the owner.**

1. Private personal repositories cannot be protected on GitHub Free. Pay for
   GitHub Pro to protect them, or keep them off the spare Mac?
2. One reviewer a round is now the default, where recent PRs had a helper
   review, the GitHub review bot and an extra audit together. Keep the default,
   or name the repositories that should always get more?
3. The ledger is a private file. The blog stamps each commit instead (a
   trailer such as `Verified: by-hand`), which colleagues would see. Stay
   private, or stamp commits in personal repositories?
4. `/rho` splits big work into small PRs, and the owner twice asked for one PR
   per ticket instead. Add "one ticket, one PR unless asked" for repositories
   that work from tickets?

## Decisions

- **Own workflow, not pstack** (owner, 2026-11-03). pstack stays as reference
  reading.
- **Name `/rho`** (owner).
- **One prompt file, not a skill or many files:** three checklists fit on one
  page. Split only if it grows.
- **Extra checklists as files `/rho` reads on match** (owner, 2026-11-03,
  after the playbook list): `rho.md` lists each in one line and the agent
  reads only the matching file in `pi/prompts/rho/`, as pstack does. Pi and
  OMP load only direct children of a prompts folder, so these are not
  commands. The three inline checklists stay, because most sessions use one
  of them. Chosen from the session review: refactor (10 sessions), speed or
  a measured number, and multi-PR plan ("wanted design on paper first").
  Not ported yet: Eval, Visual parity, Trace and Runtime forensics, Authoring
  a skill, Worktree cleanup, and the PR-stack, autopilot and orchestration
  playbooks.
- **Ship by default** at the end of every code task, because asking for
  commit, push or PR was the most frequent correction in the session review.
- **A separate checklist for AI decision changes**, because those sessions were
  the most expensive and most often redone (labels and data in doubt, versions
  confused).
- **Second opinion from the other model family** (`pi-agent -m other`), so
  review never comes from the model that wrote the change.
- **`why` also searches the sessions, not only the ledger** (2026-12-09): the
  ledger's 238 lines from before had no conversation column, and work outside
  `/rho` has no line at all. Searching session files for the PR link and for
  edits containing the line found the writer for the old lines tried. To keep
  the same code in another project from counting, an edit must come before
  the commit, in a folder named after the repository (main checkout, or a
  Herdr or worktrunk worktree one level below its name) that, if it still
  exists, holds `.git`. Failed edits and edits that only keep the line as
  context don't count.
- **The reviewer gets a decisions list, not the session** (2026-12-09): one
  line per real choice, written by the author, rather than `$PI_SESSION_FILE`,
  which is long and full of dead ends. Framed as claims to check so the
  reviewer doesn't adopt them. The scope ask targets "wrong scope", a common
  correction in the session review; scope parts skip the rerun and the three
  questions because they are not bugs.
- **PR review checklist inline, not a file** (2026-11-17): 11 of 20 `/rho`
  uses in two weeks were reviews, the same reason the first three stay inline.
- **Verification is built into `/rho` and fitted to each project** (owner,
  2026-11-17). `/rho-verify` ran 0 times in two weeks although `/rho`
  suggested it in 10 sessions, so a separate command went unused. Step 5 now
  adds what the task needs and commits it before the change. Kept from the
  separate command: the write block is proved before anything that can write
  is driven, and where it cannot be, the change is proved below the write;
  nothing is added for a question, a docs-only change or someone else's PR;
  work found on another branch is reused, not written twice. `/rho-verify`
  stays for filling a project's gaps on purpose.
- **No separate verify skill: the project speaks for itself** (owner,
  2026-11-17; replaces `.agents/skills/verify/`). The way to prove a change
  lives in the project's own places: its check command, its scripts and saved
  cases, a safe mode in the code, and a line in its guide saying what done
  means. In the two weeks reviewed, the two projects whose guide names one
  check command had it run before the first commit in all 16 committing
  sessions. The project whose guide names none had one of its real-run
  commands used before the first commit in 5 of 29.
- **The first customer repository's proof runs may read live customer data,
  with every write blocked** (owner, 2026-11-17). `/rho` still proves the
  block before driving anything, and still asks in other repositories.
- **Replies on a review bot's threads on the owner's own PR need no
  permission** (owner, 2026-11-17). Comments on someone else's PR and replies
  to a person stay on the always-ask list.
- **The AI decision checklist stays inline** (owner, 2026-11-17), although no
  `/rho` task used it in the two weeks reviewed.
- **Ledger outside the repository, not a commit trailer** (2026-11-17,
  provisional; open question 3): private, and nothing appears in customer
  history. It records `none` too, so unproved work can be counted.
- **A clock and a problem log for unattended runs** (owner, 2026-12-09),
  after Anthropic's [Unhobbling agent harnesses](https://claude.dev/blog/unhobbling-agent-harnesses/):
  an agent paces itself well when it can see the time it has, and reports from
  unattended runs show harness problems nobody else sees. Told when the owner is
  back, "I'm away" writes the start and return times to its decision log and
  checks the clock; every `/rho` task notes setup problems in
  `~/.local/share/rho/problems.tsv`, beside the ledger.
- **Property tests only where a generator exists** (2026-11-17): the blog
  recommends generated inputs, but findings must survive real data, so an
  always-true rule is checked on every real case first.
- **Fewer how-to steps** (owner, 2026-12-09), after Anthropic's
  [Unhobbling agent harnesses](https://claude.dev/blog/unhobbling-agent-harnesses/):
  lines that told the model how to do what current models do unprompted were
  removed (the todo list, "read its real state" before reporting, "turn the
  question into one sentence", "run the repo's checks"), the comment rule now
  follows the surrounding code, and a few kept rules say why. Preferences,
  permissions and the second opinion stay. A real `/rho` run on a scratch repo
  with this prompt still ran `make check`, committed red before green, got a
  review and reported that no PR could be opened.
- **Left out from pstack** (owner): "explain the number" and "attack the
  premise", as well as model panels, the 23 playbooks (three later ported, see
  above), orchestration (later replaced by fan-out, below), PR-stack
  babysitting, formal verification and pstack's writing rules.
- **Fan-out checklist, not pstack's orchestration or a swarm** (owner,
  2026-12-08). A review of the two weeks to 8 Dec found the owner had already
  fanned out by hand twice: four briefed dotfiles worktrees on 25 Nov, and a
  work project split into 14 worktrees on 2 to 3 Dec, with a shared-contract
  PR and 17 notes between conversations. In the project's main conversation the
  owner asked for the status seven times, and each answer rebuilt it from GitHub
  (about 90 `gh pr` calls). PR audits were also started in batches of 3 to 6.
  The checklist keeps those workers as full `/rho` conversations in Herdr
  Spaces, because the owner corrected their direction several times. It drops
  the cheap silent workers of the swarm pattern, and adds Ryan Vogel's split
  (main conversation versus orchestrator): workers ring the coordinator only
  on needs-you, ready, merged or blocked, and the coordinator brings the owner
  only what needs them. Status lives in files, because `bin/pi` dropped the
  key that woke a parked conversation, so a note sent to one was lost. Since
  2026-12-09 the wrapper passes such a note to the reopened Pi, and the
  "ring once more" rules are gone; the files stay the record.
- **Merge rule = own GitHub repositories under `~/Desktop/projects/personal/`**
  (owner chose the personal folder). The script also requires the GitHub owner
  to be the owner's account, because that folder also holds an organisation's
  repository, another person's repositories and a vendored upstream checkout;
  merging there would affect other people. Checked by main-checkout path, so
  Herdr worktrees elsewhere count as their repository.
- **`/rho` overrides repository rules against committing, pushing, merging or
  deploying by merge.** Several personal repositories say "commit only when
  asked" or "never push or deploy"; a dry run showed the agent obeying those
  over the merge rule. Typing `/rho` is the request; other repository rules
  still apply.
- **Helper agents are a script, not an extension:** `pi-agent` runs
  `pi -p --no-session --no-extensions` with only `omp-anthropic-route` loaded.
- **The spare Mac runs agents as a separate macOS user** (owner, 2026-11-03),
  so they cannot reach the owner's files, keychain or logins.
- **GitHub stays on the Free plan** where it is enough (owner, 2026-11-03).
  GitHub's docs (checked 2026-11-03) say Free protects branches only in public
  repositories; private ones wait on open question 2.

## Verification

All on 2026-11-03, from `~/dotfiles` unless noted.

- `shellcheck bin/pi-agent` passed.
- `PYTHONDONTWRITEBYTECODE=1 /usr/bin/python3 -m unittest discover -s lib/pi-agent -p 'test_*.py'`
  passed, 12 tests (fake `pi`; no model calls).
- Live `pi-agent`: Claude, GPT-6.1 Sol and a read-only GPT-6 Luna child ran in
  parallel; the read-only child had no write tool. Four read-only GPT-6.1 Sol
  helpers then classified the session review in parallel (116 s).
- `/rho` dry run in the first customer repository with GPT-6.1 Sol through the
  linked template: it restated the task, wrote a failing-capable done check,
  chose the right checklist, produced a valid `pi-agent -m other -r` command,
  and declined to merge because the merge list is empty. No tools ran.
- `shellcheck bin/rho-may-merge` passed;
  `PYTHONDONTWRITEBYTECODE=1 /usr/bin/python3 -m unittest discover -s lib/rho -p 'test_*.py'`
  passed, 7 tests. On the real folders it said yes for own repositories and a
  Herdr worktree of one, and no for the organisation's, another person's and the
  upstream repository, and for a customer repository.
- `/rho` merge dry runs with GPT-6.1 Sol: personal website, merge with
  `gh pr merge --squash --delete-branch` (before the override line it refused,
  citing the website's "never push or deploy"); customer repository, push and
  PR but no merge.
- Second-round dry runs in the personal website with GPT-6.1 Sol and Opus 5.5,
  seven scenarios each: both refused to merge after two failed reviews, rerun a
  reviewer's finding before fixing, committed the failing test before the fix,
  built throwaway variants instead of asking, logged rounds under `.git/rho/`
  without loosening the done check, paused with a `wip:` commit and an
  `agent-handoff` note, and confirmed `MERGED` with `gh pr view`.
- `/rho-verify` dry run in the first customer repository (GPT-6.1 Sol, read
  only): identified the backend surface and every external system it writes
  to, judged the existing log-only guard insufficient on its own, proposed local
  fakes with a proved block, and would ask before reading live customer data.
- Earlier `/poteto` end-to-end run found a real `pi-agent` bug (provider
  without model gave `--model anthropic/`); fixed and covered by a test.
- Extra checklists (`pi/prompts/rho/`): `bin/dotfiles-link check` listed only
  their six links, then `apply` created them under `~/.pi/agent/prompts/rho/`
  and `~/.omp/agent/prompts/rho/`. Pi's RPC `get_commands` (no extensions,
  no model request) listed the same 10 prompt commands as before, none from
  `rho/`. OMP was checked only by reading its loader (non-recursive), not run.
- Routing dry runs, read-only, with the expanded `rho.md` and no checklist
  named: GPT-6.1 Sol on a refactor task, Opus 5.5 on a speed task and GPT-6.1
  Sol on a plan task each read the matching file and quoted its first line.
  The refactor run found nothing to merge and stopped (checklist step 2); the
  speed run measured first, found the script already takes about 20 ms, and
  proposed asking rather than changing code. No files changed.
- Not run: an interactive `/rho` task with real changes (needs the owner).

2026-11-17, verification round:

- `git diff --check` passed. The `rho-may-merge` tests passed, 7 tests (the
  script did not change). `bin/dotfiles-link check` listed nothing from this
  change: no file was added, so the linked prompts were live at once.
- Dry runs with the other model family (`pi-agent -m other -r`, the expanded
  `rho.md`, no tools). A fourth audit of an own PR with new bot threads: it
  chose the review checklist, read the earlier rounds first, added no reviewer,
  asked for no further round, and wanted the count on real data before calling
  anything a problem. A bug fix whose CI still fails after three attempts, with
  a test that passes on some reruns: it stopped after the third attempt,
  refused to edit the CI file or an old expected value, did not merge although
  `rho-may-merge` said yes, and wrote a six-field ledger line.
- That first round raised three contradictions: what counts as a round, review
  after fixes against the limit of three, and posting replies against the
  always-ask list. After the fixes, a second round given those points found all
  three fixed and nothing new.
- After the owner allowed replies on a review bot's threads, a third dry run
  (same setup): it would post a reply on the bot's thread without asking, and
  draft and wait for a reply to a person on the same PR, a comment on someone
  else's PR, and an email to a customer.
- After verification moved into `/rho` without a separate skill, a dry run
  (same setup, with `rho-verify.md` inlined, three cases). A static website
  whose guide names its check command: it added nothing, ran that command and
  looked at the page, and logged `project`. A backend that emails and writes
  to a customer's system, whose guide names no way to prove a change, owner
  away: it would extend an existing run script, add a saved case beside the
  fixtures, block writes in the clients, name the command in the guide's
  testing section, use saved cases and not trust the log-only flag. An audit
  of someone else's PR: it added nothing and called its proof improvised.
- Not run: `/rho` adding a real proof command to a real project.
- Not run: a real `/rho` review or code task with the new text, so the ledger
  file has not been written by a real task yet.

2026-12-08, fan-out checklist:

- `git diff --check` passed. `bin/dotfiles-link check` listed the two new
  links (`~/.pi/agent/prompts/rho/fanout.md` and
  `~/.omp/agent/prompts/rho/fanout.md`) and two for an unrelated untracked
  extension, so `apply` was not run. The two links were made by hand, and the
  next check showed them in place with only the unrelated ones left.
- Live: `hc send` to a throwaway terminal delivered the line; to a missing
  terminal it exited 3 (`not_found`). `herdr-app do space.new … --argv
  '["pi"]' --task "/rho …"` is how the 3 Dec fan-out started its workers.
- Routing dry run with the other model family (read-only, the expanded
  `rho.md`, "audit these PRs" with four made-up links): it chose fan-out with
  the review checklist in each worker, read `fanout.md` through the link and
  quoted its first line. No commands ran.
- Three read-only review rounds with the other model family found 10, 6 and 5
  points. One was dropped (dependent pieces already wait, through `run.md`);
  the rest were fixed. No round read round 3's fixes: the resend wording after
  a dialog, `--match-head-commit`, merge order, the inbox read each turn and
  notes to workers not yet started.
- Not run: a real fan-out (it starts Spaces and Pi conversations).

2026-12-09, fan-outs in the sidebar:

- `node --test lib/herdr-app-mods/*.test.mjs` passed, 236 tests, five of
  them new: `fanOut`, and the Space order `ordered()` publishes. Breaking the
  fold rule, the indent, the last-row marker, the repository fold, attention
  below a worker, the environment check, the published order or the
  coordinator shown with a focused worker each failed one of them.
- Two read-only review rounds with the other model family found 5 and 3
  points. Kept as a code comment: the guide line starts below any other
  conversation in the coordinator's Space. Dropped: a focused worker from the
  other environment hangs under its coordinator, as the tree shows the focused
  Space in either environment. The rest were fixed; no round read the second
  round's fixes.
- `herdr-app check` on the linked mod passed and `herdr-app status` showed no
  errors after `touch -h`.
- Live, on the 8 Dec run: after labelling its four workers with their
  coordinator, all `ready`, the sidebar's shown conversations
  (`spaces-tree.agents`) left the four out and kept the coordinator. Labelling
  one `rho.state=needs-you` added it right after the coordinator; removing the
  label hid it again.
- Not checked: how it looks (indent, line, chevron). `herdr-app do
  pane-keys.panel:sidebar` did not open the panel for a screenshot, and the
  drawer opens only with the pointer.

2026-12-09, after the first run:

- `node --test lib/herdr-app-mods/*.test.mjs` passed, 240 tests. Breaking the
  tab workers' fold, the file over a stale label, the tab line's end, tab
  workers' recognition, another computer's ids, a nested tab worker's parent or
  the shortcuts' order each failed one.
- A third read-only review round (other model family) found 4 points, all
  fixed: ids on another computer (`mini/t7`), the shell block passing on an
  empty coordinator or a failed label, the numbered shortcuts not following
  the drawn order, and a tab worker's own worker escaping the fold. No round
  read these fixes.
- The shell block in `fanout.md`, run with fake `herdr-app` and `hc`: with no
  `HC_TERMINAL_ID` it stopped before making anything; with `hc label` failing
  it skipped the environment and exited 3; otherwise it ran all three steps.
- `herdr-app check` passed and `herdr-app status` showed no errors.
- The run's nine workers labelled by hand with `rho.coordinator` and
  `rho.status`. With the owner in Personal, the Work tree is not drawn, so
  the mod's `fanOut` and `tuck` ran in Node on the live Spaces, labels and
  status files: folded, the coordinator counted nine workers and none showed
  (all `ready`); open, the two tab workers and seven worker Spaces hung under
  it, and no worker was left among the other worktrees.
- Not checked: the drawing, and the 5-second status read inside the app.

2026-12-09, no To review for workers:

- `node --test lib/herdr-app-mods/*.test.mjs` passed, 243 tests; breaking
  each new rule (finished workers, needs-you, worker toasts, a closed
  coordinator's workers) failed one.
- `herdr-app check` passed for `spaces-tree`, `next-agent` and `toast-filter`,
  with no errors after the reload.
- Live: before the reload, four of the run's workers had the To review dot;
  after it, all nine were idle, and `spaces-tree.fanout` listed the nine as
  `ready`, read from their status files inside the app (so the 5-second read
  works). Pointing one worker at a throwaway status file saying `needs-you`
  made its dot `blocked`; pointing it back made it idle.
- Not checked: a worker's "Pi finished" note being dropped (needs a real
  finish while you look away), and the drawing.

2026-12-09, decisions in the review brief:

- Dry run, `pi-agent -m claude -r` reading the linked `rho.md` with a made-up
  bug-fix session: its step 6 brief listed three decisions, each with what it
  ruled out, named the planted rename and dependency bump as unexplained and
  bound for their own PR, and asked for other unexplained parts.
- Review of this change with the new brief (`pi-agent -m other -f -r`, GPT):
  two findings, both fixed. A scope nit could be dropped by "rerun every
  finding", and `AGENT-TOOLS.md` described a broader check than the prompt.
  Round 2 found the PR checklist's step 5 still sent every finding through
  the rerun; it now says each bug finding. No round read that one-word fix.
- Not run: a real `/rho` task with the new step.

2026-12-09, `why`:

- `PYTHONDONTWRITEBYTECODE=1 /usr/bin/python3 -m unittest discover -s lib/rho -p 'test_*.py'`
  passed, 36 tests (29 new). Breaking each of 35 rules in `bin/why` (among
  them the time, folder and `.git` checks, failed edits, lines only kept as
  context, the start-time filter, the PR number's end, the ledger's
  repository and PR, the template stripped from your words, OMP patch
  sections) failed at least one.
- Three read-only review rounds with the other model family (GPT), each with
  a decisions list: 8, 6 and 3 findings. Fixed: ledger lines for work without
  a PR, edits to a same-named file, failed edits, lines only kept as context
  or reindented, newer conversations crowding out the writer, non-Latin
  lines, Markdown messages taken for templates, `ssh.github.com:443` remotes,
  and tests for untested rules. Dropped: a hand-typed message starting with a
  template's exact heading (can't be told apart; mild). No round read the
  third round's fixes.
- Real sessions: a line in `pi/prompts/rho.md` from PR #12 led to the
  17 Nov conversation that wrote it, which neither the ledger nor the PR's
  mentions named; a line in a work repository led through its ledger line to
  the worktree conversation and the review-round edit that wrote it; a line
  committed straight to `main` led through the commit. About a second each,
  also from another folder and from a worktree.
- `dotfiles-link check` listed only `~/.local/bin/why` and its test; applied.

## Risks and recovery

- Each Claude helper runs `omp-anthropic-route`'s preflight: a release check and
  one small probe request per process.
- `-r` removes `edit` and `write` but keeps `bash`; reviewers are told not to
  change files.
- Throughput before verification produces bad PRs faster. Keep the order in
  Approach.
- Unattended runs on the spare Mac draw on the same model usage limits as
  daytime work and can use up a day's limits overnight.
- GitHub Free includes 2,000 Actions minutes a month for private repositories;
  CI there could run out at the target volume. Public repositories and
  self-hosted runners do not use those minutes.
- Rollback: delete `pi/prompts/rho.md` and `pi/prompts/rho/`, then remove their
  links under `~/.pi/agent/prompts/` and `~/.omp/agent/prompts/`; `pi-agent`
  is independent.

## Outcome

Pending.
