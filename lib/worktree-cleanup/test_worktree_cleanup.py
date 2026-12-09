"""worktree-cleanup checks with real git worktrees in a temporary HOME and fake
herdr-app, hc, gh, lsof and ps; never touch the real app, core or GitHub."""

from importlib.machinery import SourceFileLoader
from importlib.util import module_from_spec, spec_from_loader
import calendar
import fcntl
import json
import os
from pathlib import Path
import pty
import select
import struct
import subprocess
import tempfile
import termios
import threading
import time
import unittest

SOURCE = Path(__file__).resolve().parents[2] / "bin" / "worktree-cleanup"
loader = SourceFileLoader("worktree_cleanup", str(SOURCE))
wc = module_from_spec(spec_from_loader(loader.name, loader))
loader.exec_module(wc)

NOW = calendar.timegm((2026, 12, 8, 12, 0, 0, 0, 0, 0))
MERGED_AT = "2026-12-06T12:00:00Z"

# Each fake logs its arguments and answers from FAKE_STATE.
FAKE_APP = r'''#!/usr/bin/python3
import json, os, sys
path = os.environ["FAKE_STATE"]
state = json.load(open(path))
args = sys.argv[1:]
open(os.environ["FAKE_LOG"], "a").write(json.dumps(["herdr-app", *args]) + "\n")
if state.get("app_down"):
    sys.stderr.write("no running Herdr window\n"); sys.exit(1)
if args == ["ls"]:
    import time; time.sleep(state.get("slow", 0))
    print(json.dumps({"spaces": state["spaces"]}))
elif args[:2] == ["do", "space.close"]:
    sid = args[args.index("--id") + 1]
    assert args[args.index("--confirmed") + 1] == "true"
    state["spaces"] = [s for s in state["spaces"] if s["id"] != sid]
    state["procs"] = [p for p in state["procs"] if p.get("space") != sid]
    json.dump(state, open(path, "w"))
    print(json.dumps({"ok": True}))
else:
    print(json.dumps({"error": "unknown"})); sys.exit(1)
'''

FAKE_HC = r'''#!/usr/bin/python3
import json, os, sys
state = json.load(open(os.environ["FAKE_STATE"]))
args = sys.argv[1:]
if args[:2] == ["ls", "--json"]:
    print(json.dumps({"terminals": state.get("terminals", [])}))
elif args[0] == "get" and args[1] in state.get("details", {}):
    print(json.dumps(state["details"][args[1]]))
else:
    print(json.dumps({"error": {"kind": "not_found"}})); sys.exit(3)
'''

FAKE_GH = r'''#!/usr/bin/python3
import json, os, sys
state = json.load(open(os.environ["FAKE_STATE"]))
args = sys.argv[1:]
open(os.environ["FAKE_LOG"], "a").write(json.dumps(["gh", *args]) + "\n")
if state.get("gh_error"):
    sys.stderr.write(state["gh_error"] + "\n"); sys.exit(1)
prs = state.get("prs", {}).get(args[args.index("--repo") + 1], [])
if "--head" in args:
    prs = [p for p in prs if p["headRefName"] == args[args.index("--head") + 1]]
print(json.dumps(prs))
'''

FAKE_LSOF = r'''#!/usr/bin/python3
import json, os
state = json.load(open(os.environ["FAKE_STATE"]))
for p in state.get("procs", []):
    print(f"p{p['pid']}\nc{p['name']}\nfcwd\nn{p['cwd']}")
'''

FAKE_PS = r'''#!/usr/bin/python3
import json, os
state = json.load(open(os.environ["FAKE_STATE"]))
for pid, ppid in state.get("parents", {}).items():
    print(f"{pid} {ppid}")
'''


def sh(*args, cwd=None):
    return subprocess.run(args, cwd=cwd, check=True, capture_output=True, text=True).stdout.strip()


class Fixture(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.home = os.path.realpath(self.tmp.name)
        self.bin = Path(self.home, ".local/bin")
        self.bin.mkdir(parents=True)
        for name, body in (("herdr-app", FAKE_APP), ("hc", FAKE_HC), ("gh", FAKE_GH), ("lsof", FAKE_LSOF), ("ps", FAKE_PS)):
            p = self.bin / name
            p.write_text(body)
            p.chmod(0o755)
        self.state_path = Path(self.home, "state.json")
        self.log_path = Path(self.home, "log.jsonl")
        self.state = {"spaces": [], "terminals": [], "details": {}, "procs": [], "parents": {}, "prs": {"owner/app": []}}
        self.save()
        self.env = {
            "HOME": self.home, "PATH": f"{self.bin}:/usr/bin:/bin:/usr/sbin:/sbin",
            "FAKE_STATE": str(self.state_path), "FAKE_LOG": str(self.log_path),
            "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": "/dev/null",
            "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@example.com",
            "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@example.com", "TERM": "xterm-256color",
        }
        self._env = dict(os.environ)
        os.environ.update({k: v for k, v in self.env.items() if k.startswith("GIT_")})
        # origin with one commit on main, and the main checkout cloned from it.
        origin = Path(self.home, "origin.git")
        sh("git", "init", "-q", "--bare", "-b", "main", str(origin))
        seed = Path(self.home, "seed")
        sh("git", "clone", "-q", str(origin), str(seed))
        Path(seed, "README.md").write_text("app\n")
        Path(seed, ".gitignore").write_text("node_modules/\n.env.local\nscratch/\n")
        sh("git", "add", ".", cwd=seed)
        sh("git", "commit", "-qm", "start", cwd=seed)
        sh("git", "push", "-q", "origin", "main", cwd=seed)
        self.main = Path(self.home, "code/app")
        sh("git", "clone", "-q", str(origin), str(self.main))
        sh("git", "remote", "set-url", "origin", "https://github.com/owner/app.git", cwd=self.main)
        self.root = Path(self.home, ".herdr/worktrees/app")

    def tearDown(self):
        os.environ.clear()
        os.environ.update(self._env)
        self.tmp.cleanup()

    def save(self):
        self.state_path.write_text(json.dumps(self.state))

    def worktree(self, name, commits=0, branch=None):
        path = self.root / name
        branch = branch or f"task/{name}"
        sh("git", "worktree", "add", "-q", "-b", branch, str(path), "origin/main", cwd=self.main)
        for n in range(commits):
            Path(path, f"{name}-{n}.txt").write_text(f"{n}\n")
            sh("git", "add", ".", cwd=path)
            sh("git", "commit", "-qm", f"{name} {n}", cwd=path)
        return str(path), branch, sh("git", "rev-parse", "HEAD", cwd=path)

    def pr(self, number, branch, head, state="MERGED", draft=False):
        self.state["prs"]["owner/app"].append({
            "number": number, "state": state, "isDraft": draft, "title": f"PR {number}",
            "url": f"https://github.com/owner/app/pull/{number}", "headRefName": branch, "headRefOid": head,
            "mergedAt": MERGED_AT if state == "MERGED" else None, "closedAt": MERGED_AT if state != "OPEN" else None,
            "updatedAt": MERGED_AT,
        })
        self.save()

    def space(self, sid, path, name, pi=None, shell_pid=None):
        """A Space made in `path` with one terminal: Pi when `pi` gives its hc
        status/labels, else a shell."""
        address = f"t{sid}"
        self.state["spaces"].append({"id": sid, "name": name, "folder": path, "machine": None, "tabs": [
            {"id": f"tb{sid}", "terminals": [{"terminal": address, "app": "pi" if pi else None,
                                              "status": (pi or {}).get("state")}]}]})
        self.state["terminals"].append({"address": address, "cwd": path, "where": f"{name} / 1"})
        pid = shell_pid or 1000 + len(self.state["spaces"])
        detail = {"address": address, "pid": pid, "cwd": path, "turn": (pi or {}).get("turn", 0),
                  "labels": (pi or {}).get("labels", {}), "foreground": {"name": "zsh", "cwd": path},
                  "status": {"app": "pi", "state": pi["state"]} if pi else None}
        self.state["details"][address] = detail
        self.state["procs"].append({"pid": pid, "name": "zsh", "cwd": path, "space": sid})
        self.state["procs"].append({"pid": pid + 500, "name": "node", "cwd": path, "space": sid})
        self.state["parents"][str(pid + 500)] = str(pid)
        self.save()
        return address

    def scan(self):
        _, items = wc.scan(self.env, now=NOW)
        return {os.path.basename(i["path"]): i for i in items}

    def calls(self, tool):
        if not self.log_path.exists():
            return []
        return [c for c in map(json.loads, self.log_path.read_text().splitlines()) if c[0] == tool]


class Classify(Fixture):
    def test_a_merged_pull_request_and_an_empty_worktree_are_finished(self):
        _, branch, head = self.worktree("merged", commits=1)
        self.pr(7, branch, head)
        self.worktree("empty")
        items = self.scan()
        self.assertEqual(items["merged"]["group"], wc.FINISHED)
        self.assertEqual(wc.summary(items["merged"]), "#7 merged 2d ago")
        self.assertEqual(items["empty"]["group"], wc.FINISHED)
        self.assertEqual(wc.summary(items["empty"]), "nothing beyond main")
        self.assertNotIn("app", {os.path.basename(i) for i in items}, "the main checkout is never listed")

    def test_unsaved_or_unfinished_work_is_kept(self):
        path, _, _ = self.worktree("dirty")
        Path(path, "notes.txt").write_text("draft\n")
        self.worktree("commits", commits=2)
        _, branch, head = self.worktree("open", commits=1)
        self.pr(8, branch, head, state="OPEN", draft=True)
        _, branch, head = self.worktree("after", commits=1)
        self.pr(9, branch, head)
        Path(self.root / "after", "more.txt").write_text("more\n")
        sh("git", "add", ".", cwd=self.root / "after")
        sh("git", "commit", "-qm", "after the PR", cwd=self.root / "after")
        path, _, _ = self.worktree("locked")
        sh("git", "worktree", "lock", path, cwd=self.main)
        items = self.scan()
        reasons = {name: (i["group"], i["reasons"][0]) for name, i in items.items()}
        self.assertEqual(reasons["dirty"], (wc.KEEP, "1 uncommitted change"))
        self.assertEqual(reasons["commits"], (wc.KEEP, "2 commits not on main, no PR"))
        self.assertEqual(reasons["open"], (wc.KEEP, "#8 draft"))
        self.assertEqual(reasons["after"], (wc.KEEP, "1 commit after #9"))
        self.assertEqual(reasons["locked"][0], wc.KEEP)
        self.assertIn("locked", reasons["locked"][1])

    def test_a_branch_reused_for_a_new_open_pull_request_is_kept(self):
        _, branch, head = self.worktree("reused", commits=1)
        self.pr(10, branch, head)
        self.pr(11, branch, "f" * 40, state="OPEN")
        item = self.scan()["reused"]
        self.assertEqual((item["group"], item["reasons"][0]), (wc.KEEP, "#11 open"))

    def test_a_space_with_a_read_conversation_is_finished_but_one_in_use_is_not(self):
        cases = {
            "read": ({"state": "idle", "turn": 3, "labels": {"next-agent.read": "3"}}, wc.FINISHED, None),
            "working": ({"state": "working", "turn": 3, "labels": {"next-agent.read": "2"}}, wc.KEEP, "pi is working"),
            "asking": ({"state": "blocked", "turn": 3, "labels": {"next-agent.read": "2"}}, wc.KEEP, "pi needs you"),
            "unread": ({"state": "done", "turn": 3, "labels": {"next-agent.read": "2"}}, wc.ASK, "unread reply from pi"),
            "saved": ({"state": "idle", "turn": 3, "labels": {"next-agent.read": "3", "next-agent.saved": "3"}}, wc.ASK, "saved for later"),
        }
        for n, (name, (pi, _, _)) in enumerate(cases.items()):
            path, branch, head = self.worktree(name, commits=1)
            self.pr(20 + n, branch, head)
            self.space(f"sp{n}", path, f"space {name}", pi=pi)
        items = self.scan()
        for name, (_, group, reason) in cases.items():
            self.assertEqual(items[name]["group"], group, name)
            if reason:
                self.assertEqual(items[name]["reasons"][0], reason, name)
        self.assertEqual(wc.label(items["read"]), "space read")

    def test_a_space_with_nothing_committed_is_your_call(self):
        path, _, _ = self.worktree("idea")
        self.space("sp1", path, "look into it", pi={"state": "idle", "turn": 1, "labels": {"next-agent.read": "1"}})
        item = self.scan()["idea"]
        self.assertEqual((item["group"], item["reasons"]), (wc.ASK, ["nothing committed; its conversation may hold findings"]))

    def test_a_program_outside_its_space_or_another_terminal_keeps_it(self):
        path, branch, head = self.worktree("server", commits=1)
        self.pr(30, branch, head)
        self.state["procs"].append({"pid": 4242, "name": "node", "cwd": path + "/web"})
        self.state["parents"]["4242"] = "1"
        path2, branch2, head2 = self.worktree("visited", commits=1)
        self.pr(31, branch2, head2)
        self.state["terminals"].append({"address": "t99", "cwd": path2, "where": "app / 2"})
        self.save()
        items = self.scan()
        self.assertEqual((items["server"]["group"], items["server"]["reasons"][0]), (wc.KEEP, "in use by node"))
        self.assertEqual((items["visited"]["group"], items["visited"]["reasons"][0]), (wc.KEEP, "a terminal in app / 2 is in it"))

    def test_ignored_files_count_only_when_they_differ_from_the_main_checkout(self):
        Path(self.main, ".env.local").write_text("KEY=main\n")
        for name, env, extra in (("same", "KEY=main\n", None), ("differs", "KEY=other\n", None), ("deps", None, "node_modules/x/index.js"),
                                 ("scratch", None, "scratch/probe.ts")):
            path, branch, head = self.worktree(name, commits=1)
            self.pr(40 + len(name), branch, head)
            if env:
                Path(path, ".env.local").write_text(env)
            if extra:
                Path(path, extra).parent.mkdir(parents=True, exist_ok=True)
                Path(path, extra).write_text("x\n")
        items = self.scan()
        self.assertEqual(items["same"]["group"], wc.FINISHED)
        self.assertEqual(items["deps"]["group"], wc.FINISHED)
        self.assertEqual((items["differs"]["group"], items["differs"]["reasons"]), (wc.ASK, ["ignored files: .env.local"]))
        self.assertEqual((items["scratch"]["group"], items["scratch"]["reasons"]), (wc.ASK, ["ignored files: scratch/"]))

    def test_without_github_only_worktrees_with_nothing_new_are_finished(self):
        self.worktree("empty")
        self.worktree("work", commits=1)
        self.state["gh_error"] = "gh: not logged in"
        self.save()
        items = self.scan()
        self.assertEqual(items["empty"]["group"], wc.FINISHED)
        self.assertEqual(items["work"]["group"], wc.KEEP)
        self.assertEqual(items["work"]["reasons"][0], "1 commit not on main; GitHub: gh: not logged in")

    def test_a_stray_folder_is_listed_as_kept_and_the_app_must_be_running(self):
        Path(self.root, "leftover/.harness").mkdir(parents=True)
        item = self.scan()["leftover"]
        self.assertEqual((item["group"], item["reasons"]), (wc.KEEP, ["not a git worktree"]))
        self.state["app_down"] = True
        self.save()
        with self.assertRaisesRegex(wc.CleanupError, "not running"):
            wc.scan(self.env, now=NOW)

    def test_a_linked_worktree_a_space_was_made_in_outside_the_folder_counts_too(self):
        path = os.path.join(self.home, "elsewhere/app-fix")
        sh("git", "worktree", "add", "-q", "-b", "fix", path, "origin/main", cwd=self.main)
        self.space("sp1", path + "/src", "fix")
        os.makedirs(path + "/src", exist_ok=True)
        self.assertIn("app-fix", self.scan())


class Remove(Fixture):
    def test_removing_closes_its_space_then_the_worktree_and_keeps_the_branch(self):
        path, branch, head = self.worktree("done", commits=1)
        self.pr(7, branch, head)
        self.space("sp1", path, "done task", pi={"state": "idle", "turn": 2, "labels": {
            "next-agent.read": "2", "pi.session": "/s/one.jsonl", "task_summary": "Fix the thing"}})
        world, items = wc.scan(self.env, now=NOW)
        ok, message = wc.remove(world, items[0], now=NOW, settle=2)
        self.assertTrue(ok, message)
        self.assertEqual(message, "removed, closed 1 Space")
        self.assertFalse(os.path.exists(path))
        self.assertEqual(sh("git", "rev-parse", branch, cwd=self.main), head, "the branch stays")
        closes = [c for c in self.calls("herdr-app") if c[1:3] == ["do", "space.close"]]
        self.assertEqual(closes, [["herdr-app", "do", "space.close", "--id", "sp1", "--confirmed", "true"]])
        line = json.loads(Path(self.home, wc.LOG).read_text())
        self.assertEqual(line["outcome"], "removed")
        self.assertEqual(line["conversations"], [{"title": "Fix the thing", "session": "/s/one.jsonl"}])
        self.assertEqual(line["restore"], f"git -C {self.main} worktree add {path} {branch}")

    def test_a_worktree_that_changed_since_the_list_is_left_alone(self):
        path, branch, head = self.worktree("busy", commits=1)
        self.pr(7, branch, head)
        self.space("sp1", path, "busy")
        world, items = wc.scan(self.env, now=NOW)
        Path(path, "new.txt").write_text("new\n")
        ok, message = wc.remove(world, items[0], now=NOW)
        self.assertFalse(ok)
        self.assertEqual(message, "changed since the list: 1 uncommitted change")
        self.assertTrue(os.path.exists(path))
        self.assertEqual([c for c in self.calls("herdr-app") if c[1:2] == ["do"]], [], "no Space closed")

    def test_a_finished_worktree_that_gets_an_unread_reply_is_left_alone(self):
        path, branch, head = self.worktree("late", commits=1)
        self.pr(7, branch, head)
        address = self.space("sp1", path, "late", pi={"state": "idle", "turn": 2, "labels": {"next-agent.read": "2"}})
        world, items = wc.scan(self.env, now=NOW)
        self.assertEqual(items[0]["group"], wc.FINISHED)
        self.state["details"][address]["turn"] = 3
        self.save()
        ok, message = wc.remove(world, items[0], now=NOW)
        self.assertFalse(ok)
        self.assertIn("unread reply", message)
        self.assertTrue(os.path.exists(path))


class KeptList(Fixture):
    def lists(self):
        return len([c for c in self.calls("herdr-app") if c[1:] == ["ls"]])

    def test_a_kept_list_younger_than_max_age_needs_no_scan(self):
        self.worktree("done")
        items, at = wc.refresh(self.env)
        self.assertEqual([os.path.basename(i["path"]) for i in items], ["done"])
        self.assertEqual(self.lists(), 1)
        again, at_again = wc.refresh(self.env, max_age=600)
        self.assertEqual((again, at_again), (items, at))
        self.assertEqual(self.lists(), 1, "the kept list, no scan")
        wc.refresh(self.env, max_age=0)
        self.assertEqual(self.lists(), 2)
        self.assertEqual(wc.read_cache(self.env)["items"][0]["group"], wc.FINISHED)

    def test_a_check_started_during_another_takes_its_list(self):
        item = {"path": "/x/done", "group": wc.FINISHED, "reasons": [], "spaces": [], "conversations": []}
        got = []
        with wc.scan_lock(self.env):
            waiter = threading.Thread(target=lambda: got.append(wc.refresh(self.env)))
            waiter.start()
            time.sleep(0.3)
            self.assertEqual(got, [], "waits for the scan in progress")
            wc.write_cache(self.env, [item], time.time())
        waiter.join(10)
        self.assertEqual(got[0][0], [item])
        self.assertEqual(self.lists(), 0)

    def test_only_a_list_this_version_wrote_is_used_and_removed_worktrees_leave_it(self):
        path = Path(self.home, wc.CACHE, "list.json")
        path.parent.mkdir(parents=True)
        for text in ("{", '{"version": 0, "at": 1, "items": []}', '{"version": 1, "at": 1, "items": [{"path": 3}]}'):
            path.write_text(text)
            self.assertIsNone(wc.read_cache(self.env), text)
        keep = {"path": "/x/b", "group": wc.KEEP, "reasons": ["1 uncommitted change"], "spaces": [], "conversations": []}
        wc.write_cache(self.env, [{**keep, "path": "/x/a", "group": wc.FINISHED, "reasons": []}, keep], 123)
        wc.forget(self.env, {"/x/a"})
        self.assertEqual(wc.read_cache(self.env), {"version": 1, "at": 123, "items": [keep]})


class Checklist(unittest.TestCase):
    def items(self):
        return [{"path": p, "group": g, "reasons": r, "spaces": [], "conversations": [], "size_kb": 10}
                for p, g, r in (("/a", wc.FINISHED, []), ("/b", wc.ASK, ["x"]), ("/c", wc.KEEP, ["1 uncommitted change"]))]

    def test_finished_rows_start_ticked_and_kept_ones_never_tick(self):
        lst = wc.Checklist(self.items())
        self.assertEqual(lst.ticked, {"/a"})
        lst.move(1)
        lst.toggle()
        self.assertEqual(lst.ticked, {"/a", "/b"})
        lst.move(1)
        lst.toggle()
        self.assertEqual(lst.ticked, {"/a", "/b"})
        self.assertEqual(lst.message, "Kept: 1 uncommitted change")
        lst.move(5)
        self.assertEqual(lst.cursor, 2)

    def test_a_newer_scan_keeps_your_ticks_and_the_highlighted_row(self):
        lst = wc.Checklist(self.items())
        lst.toggle()  # untick /a
        lst.move(1)
        lst.toggle()  # tick /b
        newer = self.items()
        newer.insert(0, {"path": "/new", "group": wc.FINISHED, "reasons": [], "spaces": [], "conversations": [], "size_kb": 1})
        newer[2]["group"], newer[2]["reasons"] = wc.KEEP, ["pi is working"]  # /b
        lst.update(newer)
        self.assertEqual(lst.ticked, {"/new"}, "/a stays unticked, /b is Kept now")
        self.assertEqual(lst.current()["path"], "/b")

    def test_a_ticks_every_finished_row_or_clears_them(self):
        lst = wc.Checklist(self.items())
        lst.tick_all()
        self.assertEqual(lst.ticked, set())
        lst.tick_all()
        self.assertEqual(lst.ticked, {"/a"})
        self.assertEqual([r[0] for r in lst.rows()], ["head", "item", "head", "item", "head", "item"])


class CommandLine(Fixture):
    def run_tui(self, keys, wait_for, timeout=20):
        pid, fd = pty.fork()
        if pid == 0:
            os.environ.clear()
            os.environ.update(self.env)
            os.execv(str(SOURCE), [str(SOURCE)])
        fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", 30, 120, 0, 0))
        seen = b""

        def until(text, timeout=20):
            nonlocal seen
            end = time.time() + timeout
            while time.time() < end:
                if text.encode() in seen:
                    return True
                r, _, _ = select.select([fd], [], [], 0.1)
                if r:
                    try:
                        seen += os.read(fd, 65536)
                    except OSError:
                        break
            return text.encode() in seen

        try:
            for key, text in zip(keys, wait_for):
                self.assertTrue(until(text, timeout), f"never showed {text!r}: {seen[-600:]!r}")
                os.write(fd, key)
            # Keep reading: a full pseudo-terminal would stop the program mid-exit.
            end = time.time() + 20
            while time.time() < end:
                done, status = os.waitpid(pid, os.WNOHANG)
                if done:
                    return os.waitstatus_to_exitcode(status), seen
                r, _, _ = select.select([fd], [], [], 0.1)
                if r:
                    try:
                        seen += os.read(fd, 65536)
                    except OSError:
                        pass
            os.kill(pid, 9)
            os.waitpid(pid, 0)
            self.fail(f"did not exit: {seen[-600:]!r}")
        finally:
            os.close(fd)

    def test_the_checklist_removes_the_ticked_worktrees_after_a_yes(self):
        path, branch, head = self.worktree("done", commits=1)
        self.pr(7, branch, head)
        self.space("sp1", path, "done task", pi={"state": "idle", "turn": 1, "labels": {"next-agent.read": "1"}})
        kept, _, _ = self.worktree("work", commits=1)
        code, screen = self.run_tui([b"\r", b"y", b"\r"], ["FINISHED", "? y / n", "Enter close"])
        self.assertEqual(code, 0)
        self.assertFalse(os.path.exists(path))
        self.assertTrue(os.path.exists(kept))
        self.assertIn(b"enter remove 1", screen)
        self.assertIn(b"closed 1 Space", screen)

    def test_the_checklist_opens_on_the_kept_list_and_checks_again_behind_it(self):
        path, branch, head = self.worktree("done", commits=1)
        self.pr(7, branch, head)
        stale = {"path": "/gone/old-task", "name": "old-task", "repo": "app", "group": wc.FINISHED, "reasons": [],
                 "spaces": [], "conversations": [], "size_kb": 4}
        wc.write_cache(self.env, [stale], time.time() - 300)
        self.state["slow"] = 3
        self.save()
        started = time.time()
        code, screen = self.run_tui([b"q"], ["old-task"], timeout=2.5)
        self.assertEqual(code, 0)
        self.assertLess(time.time() - started, 2.5, "no wait for the scan")
        self.assertIn(b"checking again", screen)

    def test_the_kept_list_gives_way_to_the_new_check(self):
        path, branch, head = self.worktree("done", commits=1)
        self.pr(7, branch, head)
        stale = {"path": "/gone/old-task", "name": "old-task", "repo": "app", "group": wc.FINISHED, "reasons": [],
                 "spaces": [], "conversations": [], "size_kb": 4}
        wc.write_cache(self.env, [stale], time.time() - 300)
        code, screen = self.run_tui([b"q"], ["just now"])
        self.assertEqual(code, 0)
        self.assertEqual([i["path"] for i in wc.read_cache(self.env)["items"]], [path])

    def test_refresh_in_the_background_checks_only_when_the_list_is_old(self):
        self.worktree("done")
        args = [str(SOURCE), "--refresh", "--if-older", "600"]
        out = subprocess.run(args, env=self.env, capture_output=True, text=True)
        self.assertEqual((out.returncode, out.stdout), (0, ""), out.stderr)
        self.assertEqual(len(wc.read_cache(self.env)["items"]), 1)
        out = subprocess.run(args, env=self.env, capture_output=True, text=True)
        self.assertEqual(out.returncode, 0)
        self.assertEqual(len([c for c in self.calls("herdr-app") if c[1:] == ["ls"]]), 1, "the second run kept the list")

    def test_q_closes_the_checklist_without_changing_anything(self):
        path, branch, head = self.worktree("done", commits=1)
        self.pr(7, branch, head)
        code, _ = self.run_tui([b"q"], ["FINISHED"])
        self.assertEqual(code, 0)
        self.assertTrue(os.path.exists(path))

    def test_list_and_json_change_nothing(self):
        path, branch, head = self.worktree("done", commits=1)
        self.pr(7, branch, head)
        out = subprocess.run([str(SOURCE), "--list"], env=self.env, capture_output=True, text=True)
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertIn("Finished (1)", out.stdout)
        self.assertIn("#7 merged", out.stdout)
        out = subprocess.run([str(SOURCE), "--json"], env=self.env, capture_output=True, text=True)
        self.assertEqual(json.loads(out.stdout)[0]["group"], "finished")
        self.assertTrue(os.path.exists(path))
        self.state["app_down"] = True
        self.save()
        out = subprocess.run([str(SOURCE), "--list"], env=self.env, capture_output=True, text=True)
        self.assertEqual(out.returncode, 1)
        self.assertIn("not running", out.stderr)


if __name__ == "__main__":
    unittest.main()
