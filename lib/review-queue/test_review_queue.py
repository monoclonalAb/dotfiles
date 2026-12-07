"""Tests for bin/review-queue with a temporary list, fake `gh` and fake `pbcopy`."""

import json
import shutil
import subprocess
import tempfile
import threading
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[2] / "bin" / "review-queue"
WEB = "https://github.com/acme/web/pull/482"
API = "https://github.com/acme/api/pull/77"
OLD = "https://github.com/acme/web/pull/400"


class ReviewQueueTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp()).resolve()
        self.addCleanup(shutil.rmtree, self.tmp)
        self.state = self.tmp / "state"
        fake_bin = self.tmp / "bin"
        fake_bin.mkdir()
        self.clipboard = self.tmp / "clipboard.txt"
        self.states = self.tmp / "states.json"
        self.states.write_text("{}")
        # Fake gh: answers `gh pr view <link> --json state,isDraft` from states.json;
        # a link missing from it fails like an unreachable GitHub.
        (fake_bin / "gh").write_text(f"""#!/usr/bin/python3
import json, sys
states = json.load(open("{self.states}"))
link = sys.argv[3]
if states.get("add-while-checking"):
    import subprocess
    subprocess.run(["{SCRIPT}", "add", *states.pop("add-while-checking")], check=True, stdout=subprocess.DEVNULL)
    json.dump(states, open("{self.states}", "w"))
if link not in states:
    sys.exit("gh: could not resolve")
print(json.dumps(states[link]))
""")
        (fake_bin / "pbcopy").write_text(f'#!/bin/sh\ncat > "{self.clipboard}"\n')
        for tool in ("gh", "pbcopy"):
            (fake_bin / tool).chmod(0o755)
        self.env = {"HOME": str(self.tmp / "home"), "REVIEW_QUEUE_DIR": str(self.state),
                    "PATH": f"{fake_bin}:/usr/bin:/bin"}

    def run_queue(self, *args, ok=True):
        result = subprocess.run([str(SCRIPT), *args], capture_output=True, text=True, env=self.env)
        if ok:
            self.assertEqual(result.returncode, 0, result.stderr)
        return result

    def github(self, **states):
        self.states.write_text(json.dumps(states))

    def links(self):
        return [item["link"] for item in json.loads((self.state / "queue.json").read_text())]

    def test_add_keeps_order_and_a_second_add_replaces_the_line(self):
        self.run_queue("add", WEB + "/files?w=1", "Fixes the login", "redirect loop")
        self.run_queue("add", API, "Adds  retries\nto webhooks")
        out = self.run_queue("add", "https://GitHub.com/acme/web/pull/482", "Fixes the redirect loop").stdout
        self.assertIn("updated: Fixes the redirect loop", out)
        self.assertIn("2 pull requests on the list", out)
        listed = self.run_queue("list").stdout
        self.assertEqual(listed, f"1. Fixes the redirect loop — {WEB}\n2. Adds retries to webhooks — {API}\n")

    def test_add_refuses_a_link_that_is_not_a_pull_request(self):
        result = self.run_queue("add", "https://github.com/acme/web/issues/5", "Something", ok=False)
        self.assertEqual(result.returncode, 1)
        self.assertIn("not a GitHub pull request link", result.stderr)
        self.assertFalse((self.state / "queue.json").exists())

    def test_remove_by_number_or_link(self):
        self.run_queue("add", WEB, "One")
        self.run_queue("add", API, "Two")
        self.run_queue("add", OLD, "Three")
        self.run_queue("remove", "2")
        self.run_queue("remove", OLD)
        self.assertEqual(self.links(), [WEB])
        self.assertIn("no entry 5", self.run_queue("remove", "5", ok=False).stderr)

    def test_message_sends_open_ones_drops_merged_and_keeps_the_rest(self):
        self.run_queue("add", WEB, "Fixes the redirect loop")
        self.run_queue("add", OLD, "Old change")
        self.run_queue("add", API, "Adds retries to webhooks")
        self.github(**{WEB: {"state": "OPEN", "isDraft": False}, OLD: {"state": "MERGED", "isDraft": False},
                       API: {"state": "OPEN", "isDraft": True}})
        result = self.run_queue("message")
        expected = ("Could you review these when you get a chance?\n\n"
                    f"- Fixes the redirect loop — {WEB}\n- Adds retries to webhooks — {API}\n")
        self.assertEqual(result.stdout, expected)
        self.assertEqual(self.clipboard.read_text(), expected)
        self.assertIn(f"took off the list, already merged: {OLD}", result.stderr)
        self.assertIn(f"still a draft: {API}", result.stderr)
        self.assertIn("the list still has 2 pull requests", result.stderr)
        self.assertEqual(self.links(), [WEB, API])
        self.assertEqual(self.run_queue("message").stdout, expected)

    def test_message_for_one_and_without_copying(self):
        self.run_queue("add", WEB, "Fixes the redirect loop")
        self.github(**{WEB: {"state": "OPEN", "isDraft": False}})
        result = self.run_queue("message", "--no-copy")
        self.assertTrue(result.stdout.startswith("Could you review this when you get a chance?"))
        self.assertFalse(self.clipboard.exists())

    def test_message_keeps_in_a_pull_request_github_cannot_answer_for(self):
        self.run_queue("add", WEB, "Fixes the redirect loop")
        result = self.run_queue("message")
        self.assertIn(WEB, result.stdout)
        self.assertIn(f"couldn't check on GitHub, kept in: {WEB}", result.stderr)
        self.assertEqual(self.links(), [WEB])

    def test_message_with_only_closed_ones_sends_nothing_and_drops_them(self):
        self.run_queue("add", OLD, "Old change")
        self.github(**{OLD: {"state": "CLOSED", "isDraft": False}})
        result = self.run_queue("message")
        self.assertEqual(result.stdout, "")
        self.assertIn("nothing to send", result.stderr)
        self.assertIn("the list is now empty", result.stderr)
        self.assertEqual(self.links(), [])
        self.assertFalse(self.clipboard.exists())

    def test_a_pull_request_added_while_checking_github_stays(self):
        self.run_queue("add", OLD, "Old change")
        self.github(**{OLD: {"state": "MERGED", "isDraft": False}, "add-while-checking": [API, "Late one"]})
        result = self.run_queue("message")
        self.assertNotIn(API, result.stdout)
        self.assertEqual(self.links(), [API])

    def test_message_of_an_empty_list_says_so(self):
        result = self.run_queue("message")
        self.assertEqual(result.stdout, "")
        self.assertIn("The list is empty", result.stderr)

    def test_empty_clears_the_list_and_keeps_the_old_one(self):
        self.run_queue("add", WEB, "Fixes the redirect loop")
        self.run_queue("add", API, "Adds retries to webhooks")
        out = self.run_queue("empty").stdout
        self.assertIn("emptied the list (2 pull requests)", out)
        self.assertEqual(self.links(), [])
        old = json.loads((self.state / "last-emptied.json").read_text())
        self.assertEqual([item["link"] for item in old], [WEB, API])
        self.assertEqual(self.run_queue("empty").stdout, "The list is already empty.\n")

    def test_adds_from_many_sessions_at_once_are_all_kept(self):
        links = [f"https://github.com/acme/web/pull/{n}" for n in range(1, 13)]
        threads = [threading.Thread(target=self.run_queue, args=("add", link, f"Change {link}")) for link in links]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        self.assertEqual(sorted(self.links()), sorted(links))


if __name__ == "__main__":
    unittest.main()
