---
description: Add a PR to the list waiting for a reviewer, with a one-line summary
argument-hint: "[PR links or numbers; blank = this branch's PR] [notes]"
---
# Add to the review list

Add pull requests to my list of PRs waiting for a reviewer. `/rf`
later turns the list into one message I send to someone.

Arguments (blank means the current branch's PR): $ARGUMENTS

1. Find each PR. Use a link as given. A bare number (`123`, `#123`) is that PR
   in the current repository. With no PR in the arguments, use the current
   branch's PR (`gh pr view --json url`). If there is none, say so and stop; do
   not open one (`/pr` does that).
2. Read what it changes: `gh pr view <pr> --json url,title,body,state,isDraft,files`.
   If the title and description leave it unclear, read `gh pr diff <pr>`. If
   this session made the PR, you already know. Skip a merged or closed PR and
   say so.
3. Write one line for a reviewer who has never seen it: what it changes, in
   plain words, about 15 words at most. Start with a verb ("Fixes", "Adds",
   "Moves"). No "This PR", no repository name or number (the link shows them),
   no full stop at the end. Fold in notes from the arguments a reviewer should
   know, such as "small" or "urgent".
4. Run `review-queue add <url> "<line>"`. A PR already on the list gets its
   line replaced.
5. Reply in one or two lines: the line you added and how many PRs are on the
   list. Mention it if the PR is still a draft.
