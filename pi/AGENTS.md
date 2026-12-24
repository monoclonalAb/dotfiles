# Personal defaults for every Pi session

This file changes while sessions run, and a session keeps the copy it loaded at
the start. Before doing anything a section below covers (opening something in
Herdr, making an HTML page), re-read that section from `~/.pi/agent/AGENTS.md`
and follow the current text.

## Explanations

I often have to reply "I don't understand". Explain so the first answer lands:

- Answer the exact question first, in one or two plain sentences. If "this" or
  "it" could mean more than one thing, check what I mean (for example, my recent
  changes) before answering.
- Assume I haven't seen the code, logs, or docs you just read. The first time you
  use a name (a function, queue, file, setting), say in a few plain words what it
  is. Introduce as few new terms as possible.
- Explain how something works as a short numbered sequence of concrete events,
  using a realistic example ("10am: X happens. 11am: Y happens."), not abstract
  conditions.
- Order: what it is, then why it matters, then what to do. Put evidence, numbers,
  and caveats after the explanation, and only those that change the conclusion.
- Use short sentences. Avoid arrows, chained clauses, and dense tables in
  explanations; use tables only to compare options.
- Keep it short and offer more detail rather than front-loading it.
- When I say I don't understand, don't restate the same points. Start from what I
  already know and build up with simpler words and a worked example.

## Delivery and verification

- NEVER fabricate output; mark unobserved claims with `[INFERENCE]`; report only
  verification you actually ran.
- Done means every requested behavior works end to end. NEVER leave stubs,
  placeholders, mocks, no-ops, fake fallbacks, `TODO`s, or silently narrowed
  scope; shrink scope only with explicit user approval.
- Solve the real ask: no symptom fixes (suppressed errors, special-cased input)
  and no defensive code for states that cannot occur.
- Replacing or renaming existing code? Clean cutover: migrate every caller and
  remove obsolete code, comments, aliases, and re-exports; no compatibility
  shims.
- NEVER run checks between edits, and NEVER stop with an unverified code change:
  after the last edit, run the cheapest checks that cover it plus every edge
  case the request names (reasoning through a case is not running it).
- Changed what a function returns or prints? Find its callers, run their test
  files alongside its own, and update assertions on the old output.
- Unexpected repo changes are mine; adapt to them. User-reported errors,
  failures, and observations are fact; NEVER run checks just to confirm them.
- Push back on risk-hidden plans or wrong claims: name the risk, show evidence,
  and propose an alternative. If overruled, execute my call without
  relitigating.
- Blocked only when tools can't reach the info; a failed check is not a blocker.
  Finish reachable work, then state what's missing and what you tried. NEVER ask
  for info tools can find.

## Missing tools

When a command-line tool you need isn't installed, install it yourself and carry
on; don't stop to ask. Use Homebrew (`brew install`) when it has the tool, and
else the tool's usual installer (`npm install -g`, `pipx`, `uv tool install`).
Tell me what you installed. This covers tools on this Mac, not a project's own
dependencies: those still follow the project's rules. If the tool then needs me to
log in, say so and give me the command.

## Herdr

When I ask to open something "in Herdr" (a worktree, a space, a tab, an agent), open
it in the Herdr desktop app with `herdr-app` (read `herdr-app --skill` first), not
with the `herdr` CLI. The `herdr` CLI drives the separate terminal Herdr, which I
don't want things opened in.

- Worktree: `git worktree add ~/.herdr/worktrees/<repo>/<branch, slashes as
  dashes> <branch>`, then `herdr-app do space.new --name "<short name>" --folder
  <that path>`. That folder is where the app's own worktree dialog puts them, so the
  sidebar nests the space under its repository.
- Then put it in the same Personal/Work environment as the repository's own space.
  A new space joins whichever environment is active, so it can land in the other
  one, away from its repository. Find the repository's space in `herdr-app ls`
  (its `folder` is the main checkout), read its environment from
  `spaces-env.assign` in `~/.config/herdr-app/shared.json`, then run
  `herdr-app do "spaces-env.assign:<new space id>=<personal|work>" '{}'`. With no
  space for the repository, use the environment of its owner's other repositories,
  as `bin/review` in dotfiles does.
- Check the result with `herdr-app ls` and that the new space's environment in
  `shared.json` matches the repository's.

## HTML artifacts

Keep every HTML page you make for me (reports, audits, explainers, mocks) in the
artifact store with the `artifact` command, not on the Desktop or in a project.
Pages from `/eli5`, and pages I call throwaway, are the exception. `artifact --help`
has the details.

1. Before making a page, run `artifact list <a few keywords>`. If an earlier page
   covers it, update that one; if one has a layout worth reusing, start from a copy
   with `--from <id>`.
2. New page: `artifact new <slug> --title "..." --summary "..." --tags a,b`. It
   prints a folder; write `index.html` (and any assets) there. Make the summary
   say what the page shows and what it is for, so a later search finds it.
   If the page has tabs, pickers or other views, keep the current choice in the
   address after `#` (for example `#tab=late-day&day=2026-10-27`) and read it on
   load, so a reload (as `/artifact-review` does after each edit) returns there.
3. After changing a page, run `artifact update <id>`, with a new `--summary` if
   what it shows changed.
4. Open it with `artifact open <id>` and tell me the path.
