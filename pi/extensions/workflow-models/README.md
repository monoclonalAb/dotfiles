# Workflow models (`/workflow-models`)

Command-only, context-neutral Pi extension for viewing and changing the models
used by background workflows and subagents:

- Pi sidebar title naming (`herdr-task-summary`)
- Herdr Pi Tasks launcher naming (`task-launcher`)
- `/rho` second-opinion reviewers, fast readers, and fan-out workers (`bin/pi-agent`, `pi/prompts/rho/fanout.md`)
- Review mode PR tour writer (`bin/review-analyse`)

Every slot lives in [`../../workflow-models.json`](../../workflow-models.json)
(linked to `~/.pi/agent/workflow-models.json`). Adding a new slot there makes it
appear and be editable in `/workflow-models` and `bin/workflow-models`
automatically.

## Commands

- `/workflow-models`: open the searchable TUI viewer and model picker.
- `/workflow-models list`: show all slots and their current models.
- `/workflow-models set <slot> <provider/id>`: change one slot directly.
- `/workflow-models check`: run `workflow-models check` to catch any hardcoded
  workflow model outside `pi/workflow-models.json`.

## Checks

```sh
bun test ./pi/extensions/workflow-models/index.test.ts
python3 -m unittest discover -s lib/workflow-models -v
bin/workflow-models check
```
