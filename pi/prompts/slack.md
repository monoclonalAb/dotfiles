---
description: Draft a Slack DM listing this session's open PRs, grouped by category
argument-hint: "<user> [notes]"
---
# Draft a Slack message about open PRs

Draft a Slack DM to **$1** listing the open pull requests from this session.
Save it as a draft for me to review; never send it. Extra instructions (blank
means none): ${@:2}

1. **Find the PRs.** Take every pull request opened or updated in this
   conversation, plus any I name in the extra instructions. Check each one is
   still open: `gh pr view <url> --json url,number,title,state,body`. Leave
   out merged and closed ones. If none are open, tell me and stop.
2. **Find the person.** Look up $1 with the Slack tools (`slack_search_users`).
   If no one matches, or more than one person does, ask me which. If they
   don't have a `witheveryday.ai` email, stop and ask: PR details are
   internal. Never draft in a channel starting `ext-`.
3. **Match my style.** Read my last few messages to them in our DM
   (`slack_search_public_and_private` with `from:<@me> in:<@them>`, newest
   first) and match their wording and tone.
4. **Group the PRs** into short, plain categories: the feature or area each
   belongs to, like "Waiting-on-client relay". Keep stacked PRs together, in
   stack order.
5. **Describe each PR in one sentence:** what it changes, in plain words, from
   its description and diff rather than its title. Start with a verb ("Close…",
   "Attach…"). Use NZ spelling.
6. **Format** it exactly like this, with a blank line between categories and
   nothing before or after. The draft tool takes standard Markdown, so
   `**Category**` shows bold in Slack:

   ```
   **Category**
   - [#123](https://github.com/org/repo/pull/123) => One-sentence description.
   - [#124](https://github.com/org/repo/pull/124) => One-sentence description.

   **Another category**
   - [#125](https://github.com/org/repo/pull/125) => One-sentence description.
   ```

7. **Save the draft** with `slack_send_message_draft` in our DM (their user ID
   works as `channel_id`). If a draft already exists there, don't replace it:
   show me the text and say so.

Finish with the draft text and the DM link.
