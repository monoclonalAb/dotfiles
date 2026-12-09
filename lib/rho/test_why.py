"""Tests for bin/why with a temporary HOME, a real Git repository, made-up Pi and
OMP sessions, a fake `gh` and the real `rg`."""

import json
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[2] / "bin" / "why"
RG = shutil.which("rg") or shutil.which("rg", path="/opt/homebrew/bin")
LINE = "  return new Intl.NumberFormat(locale, { style: 'currency', currencyDisplay })"
MONEY = f"export function formatMoney(amount, locale) {{\n{LINE}\n}}\n"
BEFORE = "2026-12-03T10:42:00Z"   # the agent's edit
COMMITTED = "2026-12-03T12:00:00Z"
AFTER = "2026-12-05T09:00:00Z"    # a later edit, which the commit can't hold


@unittest.skipUnless(RG, "ripgrep (rg) is needed")
class WhyTest(unittest.TestCase):
    def setUp(self):
        self.home = Path(tempfile.mkdtemp()).resolve()
        self.addCleanup(shutil.rmtree, self.home)
        self.repo = self.home / "Desktop/projects/app"
        self.repo.mkdir(parents=True)
        self.git("init", "-q", "-b", "main")
        self.git("remote", "add", "origin", "git@github.com:acme/app.git")
        (self.repo / "src").mkdir()
        self.sessions = self.home / ".pi/agent/sessions"
        prompts = self.home / ".pi/agent/prompts"
        prompts.mkdir(parents=True)
        (prompts / "rho.md").write_text("---\ndescription: x\n---\n# rho\n\nTask: $ARGUMENTS\n\nThe goal is many small merged PRs.\n")
        self.ledger = self.home / ".local/share/rho/ledger.tsv"
        fake_bin = self.home / "fake-bin"
        fake_bin.mkdir()
        self.gh_answer = self.home / "gh-answer.json"
        self.gh_calls = self.home / "gh-calls.txt"
        # Fake gh: logs its arguments, then prints gh-answer.json or, when it is
        # missing, fails like an unreachable GitHub.
        (fake_bin / "gh").write_text(f"""#!/bin/sh
echo "$@" >> "{self.gh_calls}"
[ -f "{self.gh_answer}" ] || {{ echo "error connecting to api.github.com" >&2; exit 1; }}
cat "{self.gh_answer}"
""")
        (fake_bin / "gh").chmod(0o755)
        self.env = {"HOME": str(self.home), "PATH": f"{fake_bin}:/usr/bin:/bin:{Path(RG).parent}", "TZ": "UTC"}

    def git(self, *args, env=None):
        return subprocess.run(["git", *args], cwd=self.repo, check=True, capture_output=True, text=True,
                              env={**os.environ, **(env or {})}).stdout

    def commit(self, subject, text=MONEY):
        (self.repo / "src/money.ts").write_text(text)
        self.git("add", "-A")
        self.git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", subject,
                 env={"GIT_AUTHOR_DATE": COMMITTED, "GIT_COMMITTER_DATE": COMMITTED})
        return self.git("rev-parse", "HEAD").strip()

    def session(self, name, entries, root=None, started=None):
        stem = f"{started.replace(':', '-').replace('.', '-')}_{name}" if started else name
        path = (root or self.sessions) / "--folder--" / f"{stem}.jsonl"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("".join(json.dumps(entry, separators=(",", ":"), ensure_ascii=False) + "\n" for entry in entries))  # as Pi writes it
        return path

    def why(self, *args, code=0, env=None):
        result = subprocess.run([str(SCRIPT), *args], cwd=self.repo, capture_output=True, text=True,
                                env={**self.env, **(env or {})})
        self.assertEqual(result.returncode, code, result.stdout + result.stderr)
        return result.stdout + result.stderr


def header(cwd, at="2026-12-03T10:00:00Z"):
    return {"type": "session", "version": 3, "id": "s", "timestamp": at, "cwd": str(cwd)}


def user(text, at="2026-12-03T10:01:00Z"):
    return {"type": "message", "timestamp": at, "message": {"role": "user", "content": [{"type": "text", "text": text}]}}


def assistant(*parts, at=BEFORE):
    return {"type": "message", "timestamp": at, "message": {"role": "assistant", "content": list(parts)}}


def said(text):
    return {"type": "text", "text": text}


def edit(path, new_text=LINE, old_text="x", call="t"):
    return {"type": "toolCall", "id": call, "name": "edit",
            "arguments": {"path": str(path), "edits": [{"oldText": old_text, "newText": f"{new_text}\n}}"}]}}


def tool_result(text, at="2026-12-03T12:05:00Z", call="r", error=False):
    return {"type": "message", "timestamp": at,
            "message": {"role": "toolResult", "toolCallId": call, "isError": error,
                        "content": [{"type": "text", "text": text}]}}


class LedgerAndPullRequest(WhyTest):
    def test_ledger_names_the_conversation_and_the_edit_that_wrote_the_line(self):
        sha = self.commit("Show NZ$ for NZD invoices (#12)")
        worktree = self.home / ".herdr/worktrees/app/fix-currency"
        path = self.session("writer", [
            header(worktree),
            user("# rho\n\nTask: invoices show the wrong currency symbol\n\nThe goal is many small merged PRs."),
            assistant(said("The same formatter feeds the emails, so I'll fix formatMoney()."),
                      edit(worktree / "src/money.ts")),
        ])
        self.ledger.parent.mkdir(parents=True)
        self.ledger.write_text(f"2026-12-03\tacme/app\thttps://github.com/acme/app/pull/12\tproject"
                               f"\tgpt @ {sha[:8]}\t1\t{path}\n")
        out = self.why("src/money.ts:2:5")
        self.assertIn(f"src/money.ts:2, last changed in {sha[:8]} on 3 Dec 2026: Show NZ$ for NZD invoices (#12)", out)
        self.assertIn("Pull request: https://github.com/acme/app/pull/12", out)
        self.assertIn(f"Ledger: 2026-12-03, proved by project, reviewer gpt @ {sha[:8]}, 1 round", out)
        self.assertIn("Conversation 1 of 1 (named in the ledger)", out)
        self.assertIn("in ~/.herdr/worktrees/app/fix-currency", out)
        self.assertIn("Wrote this line at 3 Dec 2026 10:42.", out)
        self.assertIn('You had said: "Task: invoices show the wrong currency symbol"', out)
        self.assertIn("The agent said just before: \"The same formatter feeds the emails, so I'll fix formatMoney().\"", out)
        self.assertIn(f"pi --fork ~/.pi/agent/sessions/--folder--/writer.jsonl", out)
        self.assertFalse(self.gh_calls.exists(), "the subject's (#12) should spare a GitHub request")

    def test_an_old_ledger_line_falls_back_to_conversations_mentioning_the_pull_request(self):
        self.commit("Show NZ$ for NZD invoices (#12)")
        self.ledger.parent.mkdir(parents=True)
        self.ledger.write_text("2026-12-03\tapp\tPR #12 (abc1234)\tby-hand\tnone\t0\n"
                               "2026-12-03\tother\tPR #12 (def5678)\tby-hand\tnone\t0\n"
                               "2026-12-04\tapp\tPR #123 (aaa1111)\tby-hand\tnone\t0\n"
                               "2026-12-04\tacme/app\thttps://github.com/acme/app/pull/13\tby-hand\tnone\t0\n")
        self.session("mentions", [header(self.repo), user("open the PR"),
                                  tool_result("https://github.com/acme/app/pull/12\n")])
        self.session("another-number", [header(self.repo), user("open the PR"),
                                        tool_result("https://github.com/acme/app/pull/123\n")])
        out = self.why("src/money.ts", "2")
        self.assertEqual(out.count("Ledger:"), 1, out)
        self.assertIn("Ledger: 2026-12-03, proved by by-hand, reviewer none, 0 rounds", out)
        self.assertIn("Conversation 1 of 1 (mentions the pull request)", out)
        self.assertIn("No edit in it added this exact line", out)
        self.assertNotIn("another-number", out)

    def test_the_pull_request_comes_from_github_when_the_subject_has_none(self):
        sha = self.commit("Show NZ$ for NZD invoices")
        self.gh_answer.write_text(json.dumps([
            {"number": 3, "merge_commit_sha": "f" * 40, "merged_at": None},
            {"number": 7, "merge_commit_sha": sha, "merged_at": "2026-12-03T12:00:00Z"},
        ]))
        out = self.why("src/money.ts:2")
        self.assertIn("Pull request: https://github.com/acme/app/pull/7", out)
        self.assertEqual(self.gh_calls.read_text().split(), ["api", f"repos/acme/app/commits/{sha}/pulls"])

    def test_a_ledger_line_without_a_pull_request_is_tied_through_its_conversation(self):
        self.commit("Show NZ$ for NZD invoices")
        path = self.session("writer", [header(self.repo), user("fix it"), assistant(edit("src/money.ts"))])
        other = self.session("other-task", [header(self.repo), user("something else")])
        self.ledger.parent.mkdir(parents=True)
        self.ledger.write_text(f"2026-12-03\tacme/app\tmain\tby-hand\tnone\t0\t{path}\n"
                               f"2026-12-02\tacme/app\tmain\ttests-only\tnone\t0\t{other}\n")
        out = self.why("src/money.ts:2")
        self.assertIn("Ledger: 2026-12-03, proved by by-hand, reviewer none, 0 rounds", out)
        self.assertNotIn("tests-only", out)
        self.assertIn("writer.jsonl", out)

    def test_a_ledger_line_is_not_tied_through_a_conversation_whose_edit_failed(self):
        self.commit("Show NZ$ for NZD invoices")
        path = self.session("failed", [header(self.repo), user("fix it"), assistant(edit("src/money.ts", call="e")),
                                        tool_result("oldText not found", call="e", error=True)])
        self.ledger.parent.mkdir(parents=True)
        self.ledger.write_text(f"2026-12-03\tacme/app\tmain\tby-hand\tnone\t0\t{path}\n")
        out = self.why("src/money.ts:2")
        self.assertNotIn("Ledger:", out)
        self.assertIn("No conversation found", out)

    def test_only_a_subject_ending_in_its_number_spares_github(self):
        for index, subject in enumerate(("Merge pull request #5 from team/topic", "Update (#42) docs")):
            with self.subTest(subject=subject):
                sha = self.commit(subject, text=f"// version {index}\n" + MONEY)
                self.gh_answer.write_text(json.dumps([{"number": 12, "merge_commit_sha": sha, "merged_at": "x"}]))
                self.assertIn("Pull request: https://github.com/acme/app/pull/12", self.why("src/money.ts:1"))

    def test_github_over_ssh_on_port_443_is_recognised(self):
        self.git("remote", "set-url", "origin", "ssh://git@ssh.github.com:443/acme/app.git")
        self.commit("Show NZ$ for NZD invoices (#12)")
        self.assertIn("Pull request: https://github.com/acme/app/pull/12", self.why("src/money.ts:2"))

    def test_without_github_the_commit_is_searched_and_github_named_in_a_note(self):
        sha = self.commit("Show NZ$ for NZD invoices")
        self.session("committed", [header(self.repo), user("commit it"),
                                   tool_result(f"[main {sha[:7]}] Show NZ$ for NZD invoices\n")])
        out = self.why("src/money.ts:2")
        self.assertNotIn("Pull request:", out)
        self.assertIn("Conversation 1 of 1 (mentions the commit)", out)
        self.assertIn("GitHub didn't say which pull request has this commit (error connecting to api.github.com).", out)


class FindingTheEdit(WhyTest):
    def test_the_edit_search_skips_later_edits_and_other_repositories(self):
        self.commit("Show NZ$ for NZD invoices (#12)")
        self.session("writer", [
            header(self.repo),
            user("first request"),
            assistant(said("Answer to the first request."), at="2026-12-03T10:02:00Z"),
            user("now fix the symbol", at="2026-12-03T10:40:00Z"),
            assistant(edit("src/money.ts")),
        ])
        self.session("later", [header(self.repo, AFTER), user("tidy", AFTER),
                               assistant(edit(self.repo / "src/money.ts"), at=AFTER)])
        (self.home / "work/billing/.git").mkdir(parents=True)  # another repository, still on disk
        self.session("elsewhere", [header(self.home / "work/billing"), user("same code elsewhere"),
                                   assistant(edit(self.home / "work/billing/src/money.ts"))])
        out = self.why("src/money.ts:2")
        self.assertIn("Conversation 1 of 1 (has an edit with this line's text)", out)
        self.assertIn('You had said: "now fix the symbol"', out)
        self.assertNotIn("The agent said just before", out, "the earlier turn's answer isn't what preceded the edit")
        self.assertNotIn("later.jsonl", out)
        self.assertNotIn("elsewhere.jsonl", out)

    def test_edits_to_another_file_failed_edits_and_kept_context_do_not_count(self):
        self.commit("Show NZ$ for NZD invoices (#12)")
        self.session("writer", [
            header(self.repo),
            user("fix the symbol"),
            assistant(edit("src/money.ts", call="good"), at="2026-12-03T10:42:00Z"),
            tool_result("ok", call="good"),
            user("retry", at="2026-12-03T11:00:00Z"),
            assistant(edit("src/money.ts", call="bad"), at="2026-12-03T11:01:00Z"),
            tool_result("oldText not found", call="bad", error=True),
            user("tidy the comment", at="2026-12-03T11:10:00Z"),
            assistant(edit("src/money.ts", old_text=f"// old\n{LINE}", call="context"), at="2026-12-03T11:11:00Z"),
            user("and the other file", at="2026-12-03T11:20:00Z"),
            assistant(edit("money.ts", call="root-file"), at="2026-12-03T11:21:00Z"),
        ])
        omp = self.home / ".omp/agent/sessions"
        self.session("omp-other-section", [user("edit two files"), assistant(
            {"type": "toolCall", "name": "edit", "arguments": {
                "input": f"*** Begin Patch\n[src/money.ts]\n+// note\n[examples/sample.ts]\n+{LINE}\n"}})], root=omp)
        out = self.why("src/money.ts:2")
        self.assertIn("Wrote this line at 3 Dec 2026 10:42.", out)
        self.assertIn('You had said: "fix the symbol"', out)
        self.assertNotIn("omp-other-section", out)

    def test_an_edit_to_a_file_of_the_same_name_in_a_subfolder_does_not_count(self):
        (self.repo / "money.ts").write_text(MONEY)
        self.commit("Show NZ$ for NZD invoices (#12)")
        self.session("writer", [header(self.repo), user("fix it"), assistant(edit("src/money.ts"))])
        out = self.why("money.ts:2")
        self.assertNotIn("Wrote this line", out)

    def test_keeping_a_copy_at_another_depth_is_not_writing_the_line(self):
        self.commit("Show NZ$ for NZD invoices (#12)")
        deeper = "    " + LINE.strip()
        self.session("writer", [
            header(self.repo), user("fix it"), assistant(edit("src/money.ts")),
            user("reword the comment", at="2026-12-03T11:00:00Z"),
            assistant(edit("src/money.ts", old_text=f"// a\n{deeper}", new_text=f"// b\n{deeper}"),
                      at="2026-12-03T11:01:00Z"),
        ])
        self.assertIn("Wrote this line at 3 Dec 2026 10:42.", self.why("src/money.ts:2"))

    def test_a_line_reindented_since_the_edit_still_counts(self):
        self.commit("Show NZ$ for NZD invoices (#12)")
        self.session("writer", [header(self.repo), user("fix it"),
                                assistant(edit("src/money.ts", new_text="\t" + LINE.strip()))])
        self.assertIn("Wrote this line at 3 Dec 2026 10:42.", self.why("src/money.ts:2"))

    def test_any_file_of_a_patch_can_be_the_one(self):
        (self.repo / "money.ts").write_text(MONEY)
        self.commit("Show NZ$ for NZD invoices (#12)")
        self.session("omp-two-files", [user("both"), assistant({"type": "toolCall", "name": "edit", "arguments": {
            "input": f"[{self.repo}/src/money.ts]\n+{LINE}\n[{self.repo}/money.ts]\n+{LINE}\n"}})],
            root=self.home / ".omp/agent/sessions")
        self.assertIn("Wrote this line at 3 Dec 2026 10:42.", self.why("money.ts:2"))

    def test_a_deleted_folder_counts_only_in_a_known_layout(self):
        (self.repo / "money.ts").write_text(MONEY)
        self.commit("Show NZ$ for NZD invoices (#12)")
        self.session("moved", [header(self.home / "old/app"), user("fix it"),
                               assistant(edit(self.home / "old/app/src/money.ts"))])
        self.assertNotIn("Wrote this line", self.why("money.ts:2"))
        self.session("worktrunk", [header(self.home / ".worktrees/app/fix"), user("fix it"),
                                   assistant(edit(self.home / ".worktrees/app/fix/money.ts"))])
        self.session("gone-main", [header(self.home / "gone/app"), user("fix it"),
                                   assistant(edit(self.home / "gone/app/money.ts"))])
        out = self.why("money.ts:2")
        self.assertIn("worktrunk.jsonl", out)
        self.assertIn("gone-main.jsonl", out)
        self.assertNotIn("moved.jsonl", out)

    def test_an_indentation_change_counts_as_writing_the_line(self):
        self.commit("Show NZ$ for NZD invoices (#12)")
        self.session("writer", [header(self.repo), user("dedent it"),
                                assistant(edit("src/money.ts", old_text="    " + LINE))])
        self.assertIn("Wrote this line at 3 Dec 2026 10:42.", self.why("src/money.ts:2"))

    def test_an_omp_patch_that_removes_and_re_adds_the_line_does_not_count(self):
        self.commit("Show NZ$ for NZD invoices (#12)")
        self.session("omp-kept", [user("edit around it"), assistant(
            {"type": "toolCall", "name": "edit", "arguments": {
                "input": f"*** Begin Patch\n[src/money.ts]\n-{LINE}\n+{LINE}\n+// note\n"}})],
            root=self.home / ".omp/agent/sessions")
        self.assertNotIn("omp-kept", self.why("src/money.ts:2"))

    def test_a_relative_path_is_read_from_the_conversations_folder(self):
        self.commit("Show NZ$ for NZD invoices (#12)")
        self.session("writer", [header(self.repo / "src"), user("fix it"), assistant(edit("money.ts"))])
        self.assertIn("Wrote this line at 3 Dec 2026 10:42.", self.why("src/money.ts:2"))

    def test_newer_conversations_cannot_crowd_out_the_writer(self):
        self.commit("Show NZ$ for NZD invoices (#12)")
        self.session("writer", [header(self.repo), user("fix the symbol"), assistant(edit("src/money.ts"))],
                     started="2026-12-03T10:00:00.000Z")
        for day in range(21):
            at = f"2026-12-{day + 5:02d}T09:00:00.000Z"
            self.session(f"later{day}", [header(self.repo, at), user("touch it", at),
                                         assistant(edit("src/money.ts"), at=at)], started=at)
        out = self.why("src/money.ts:2")
        self.assertIn("Conversation 1 of 1 (has an edit with this line's text)", out)
        self.assertIn("_writer.jsonl", out)

    def test_a_write_counts_and_an_edit_just_after_the_commit_is_clock_drift(self):
        self.commit("Show NZ$ for NZD invoices (#12)")
        self.session("writer", [header(self.repo), user("write the file"), assistant(
            {"type": "toolCall", "id": "w", "name": "write",
             "arguments": {"path": "src/money.ts", "content": MONEY}}, at="2026-12-03T12:02:00Z")])
        out = self.why("src/money.ts:2")
        self.assertIn("Wrote this line at 3 Dec 2026 12:02.", out)

    def test_a_line_in_another_script_counts_as_text(self):
        line = "你好世界"
        self.commit("Greet (#12)", text=f"a\n{line}\n")
        self.session("writer", [header(self.repo), user("greet"), assistant(edit("src/money.ts", new_text=line))])
        out = self.why("src/money.ts:2")
        self.assertIn("Wrote this line at 3 Dec 2026 10:42.", out)

    def test_a_markdown_message_that_is_not_a_template_is_kept_whole(self):
        self.commit("Show NZ$ for NZD invoices (#12)")
        self.session("writer", [header(self.repo), user("# Plan\n\nFirst part.\n\nSecond part."),
                                assistant(edit("src/money.ts"))])
        self.assertIn('You had said: "# Plan First part. Second part."', self.why("src/money.ts:2"))

    def test_without_ripgrep_the_search_is_skipped_with_a_note(self):
        self.commit("Show NZ$ for NZD invoices (#12)")
        self.session("writer", [header(self.repo), user("fix"), assistant(edit("src/money.ts"))])
        out = self.why("src/money.ts:2", env={"PATH": "/usr/bin:/bin"})
        self.assertIn("ripgrep (rg) isn't installed, so conversations weren't searched.", out)

    def test_an_omp_patch_counts_and_is_reopened_with_omp(self):
        self.commit("Show NZ$ for NZD invoices (#12)")
        omp = self.home / ".omp/agent/sessions"
        self.session("omp", [
            {"v": 1, "type": "header", "title": "Currency symbols", "source": "cli", "updatedAt": BEFORE},
            user("fix the symbol"),
            assistant({"type": "toolCall", "name": "edit",
                       "arguments": {"input": f"*** Begin Patch\n[src/money.ts]\n-old\n+{LINE}\n"}}),
        ], root=omp)
        out = self.why("src/money.ts:2")
        self.assertIn("Title: Currency symbols", out)
        self.assertIn("Wrote this line at 3 Dec 2026 10:42.", out)
        self.assertIn("Reopen it (adds to it): omp --resume ~/.omp/agent/sessions/--folder--/omp.jsonl", out)

    def test_a_short_line_lists_conversations_without_naming_an_edit(self):
        self.commit("Show NZ$ for NZD invoices (#12)")
        self.session("mentions", [header(self.repo), user("open it"),
                                  tool_result("https://github.com/acme/app/pull/12")])
        out = self.why("src/money.ts:3")
        self.assertIn("The line is too short to tell which edit wrote it", out)
        self.assertIn("Conversation 1 of 1 (mentions the pull request)", out)
        self.assertNotIn("No edit in it", out)

    def test_a_line_of_punctuation_lists_conversations_without_naming_an_edit(self):
        self.commit("Rule (#12)", text="a\n------\n")
        self.session("writer", [header(self.repo), user("rule"), assistant(edit("src/money.ts", new_text="------"))])
        out = self.why("src/money.ts:2")
        self.assertIn("The line is too short to tell which edit wrote it", out)
        self.assertNotIn("Wrote this line", out)

    def test_no_conversation_says_so(self):
        self.commit("Show NZ$ for NZD invoices (#12)")
        out = self.why("src/money.ts:2")
        self.assertIn("No conversation found", out)


class Errors(WhyTest):
    def test_an_uncommitted_line_exits_1(self):
        self.commit("Show NZ$ for NZD invoices (#12)")
        (self.repo / "src/money.ts").write_text(MONEY.replace("currencyDisplay })", "currencyDisplay, x })"))
        self.assertIn("src/money.ts:2 isn't committed yet", self.why("src/money.ts:2", code=1))

    def test_usage_and_git_errors_exit_2(self):
        self.commit("Show NZ$ for NZD invoices (#12)")
        self.assertIn("usage: why <file>:<line>", self.why(code=2))
        self.assertIn("usage:", self.why("src/money.ts", code=2))
        self.assertIn("no such file: nope.ts", self.why("nope.ts:1", code=2))
        self.assertIn("has only 3 lines", self.why("src/money.ts:9", code=2))
        outside = self.home / "loose.txt"
        outside.write_text("a\n")
        self.assertIn("is not in a Git repository", self.why(f"{outside}:1", code=2))


if __name__ == "__main__":
    unittest.main()
