---
description: Show the review list as one message to send a reviewer; "/rf empty" clears the list
argument-hint: "[empty]"
---
# Review list: message or empty

Arguments (blank means none): $ARGUMENTS

If the arguments say `empty`, run `review-queue empty`, reply with its one line,
and stop.

Otherwise:

1. Run `review-queue message`. It does not change the list, except to take off
   PRs that are merged or closed.
2. Show the message exactly as printed, in a fenced `text` block, so I can copy
   it. Say whether it is on the clipboard.
3. Pass on the command's other notes in plain words: PRs taken off because they
   are merged or closed, PRs still in draft, PRs it could not check. For
   drafts, offer to mark them ready with `gh pr ready <link>`; do not run it
   unless I say so.
4. End with one line: the list stays until `/rf empty`.

Do not send the message anywhere yourself. If the list is empty, say so.
