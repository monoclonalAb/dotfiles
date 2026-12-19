"""Tests for bin/pi parking: a fake `pi` on PATH in a pseudo-terminal. No model is called."""

import base64
import hashlib
import json
import os
import re
import pty
import select
import fcntl
import shutil
import signal
import struct
import subprocess
import tempfile
import termios
import threading
import time
import unittest
from pathlib import Path

WRAPPER = Path(__file__).resolve().parents[2] / "bin" / "pi"

# Each run appends what it saw to FAKE_PI_LOG, then does the next FAKE_PI_PLAN
# step: park (write FAKE_SESSION to PI_PARK_FILE), park7 (also exit 7), quit, quit3,
# restart (park and ask for an immediate reopen, as /restart does).
FAKE_PI = """#!/usr/bin/python3
import json, os, select, sys, termios, time, tty
log = os.environ["FAKE_PI_LOG"]
runs = len(open(log).read().splitlines()) if os.path.exists(log) else 0
plan = os.environ.get("FAKE_PI_PLAN", "park,quit").split(",")
step = plan[runs] if runs < len(plan) else "quit"
got = b""
if runs and os.environ.get("FAKE_PI_READ"):
    old = termios.tcgetattr(0)
    tty.setraw(0)
    end = time.time() + 0.6
    while time.time() < end:
        if select.select([0], [], [], 0.05)[0]:
            got += os.read(0, 1024)
    termios.tcsetattr(0, termios.TCSANOW, old)
with open(log, "a") as f:
    f.write(json.dumps({"args": sys.argv[1:], "pid": os.getpid(), "ppid": os.getppid(),
                        "park_file": os.environ.get("PI_PARK_FILE"), "park_pid": os.environ.get("PI_PARK_PID"),
                        "park_args": os.environ.get("PI_PARK_ARGS"), "park_now": os.environ.get("PI_PARK_NOW"),
                        "token": os.environ.get("OSC7577_TOKEN"),
                        "stdin": got.hex()}) + "\\n")
if step.startswith(("park", "restart")) and "PI_PARK_FILE" in os.environ:
    if step == "restart":
        open(os.environ["PI_PARK_FILE"] + ".now", "w").close()
    with open(os.environ["PI_PARK_FILE"], "w") as f:
        f.write(os.environ["FAKE_SESSION"])
sys.exit(0 if step == "restart" else int(step[4:] or 0))
"""

IDLE = b"\x1b]7501;state=idle:app=pi\x1b\\"
NOTE = b"Pi closed while idle"
FOCUS_IN, FOCUS_OUT = b"\x1b[I", b"\x1b[O"
CLICK, RELEASE = b"\x1b[<0;12;7M", b"\x1b[<0;12;7m"
TOKEN = "test-token-7577"


def resume_reports(output, token=TOKEN):
    """The OSC 7577 reports in `output`, decoded, after checking each one's mac as herdr-core does."""
    reports = []
    for body, mac in re.findall(rb"\x1b\]7577;(.*?):mac=([0-9a-f]{64})\x1b\\", bytes(output)):
        body = body.decode()
        assert hashlib.sha256(f"{body}:{token}".encode()).hexdigest() == mac.decode(), body
        pairs = dict(pair.split("=", 1) for pair in body.split(":"))
        if "argv" in pairs:
            pairs["argv"] = [base64.b64decode(e).decode() for e in pairs["argv"].split(",")]
        if "cwd" in pairs:
            pairs["cwd"] = base64.b64decode(pairs["cwd"]).decode()
        reports.append(pairs)
    return reports


class Terminal:
    """The wrapper on a pseudo-terminal, with everything it prints collected."""

    def __init__(self, args, env, argv=None, size=None):
        self.master, slave = pty.openpty()
        if size:
            self.resize(*size)
        # The pseudo-terminal is the controlling terminal, so closing it hangs up like a closed tab.
        self.proc = subprocess.Popen(argv or [str(WRAPPER), *args], stdin=slave, stdout=slave, stderr=slave, env=env,
                                     start_new_session=True, preexec_fn=lambda: fcntl.ioctl(0, termios.TIOCSCTTY, 0))
        os.close(slave)
        self.output = bytearray()
        threading.Thread(target=self._read, daemon=True).start()

    def _read(self):
        # Never blocked in read, so the main thread can close the master.
        while self.master is not None:
            try:
                if not select.select([self.master], [], [], 0.05)[0]:
                    continue
                chunk = os.read(self.master, 4096)
            except (OSError, TypeError, ValueError):
                return
            if not chunk:
                return
            self.output += chunk

    def resize(self, rows, cols):
        # The kernel sends the terminal's foreground process group SIGWINCH.
        fcntl.ioctl(self.master, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))

    def type(self, data):
        os.write(self.master, data)

    def wait_for(self, check, timeout=10):
        end = time.time() + timeout
        while time.time() < end:
            if check():
                return True
            time.sleep(0.02)
        return False

    def hang_up(self):
        master, self.master = self.master, None
        time.sleep(0.1)
        os.close(master)

    def close(self):
        if self.proc.poll() is None:
            self.proc.kill()
            self.proc.wait()
        if self.master is not None:
            os.close(self.master)


class PiParkingTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp)
        bin_dir = self.tmp / "bin"
        bin_dir.mkdir()
        (bin_dir / "pi").write_text(FAKE_PI)
        (bin_dir / "pi").chmod(0o755)
        self.log = self.tmp / "runs.jsonl"
        self.session = str(self.tmp / "it's a session.jsonl")
        self.env = {
            "PATH": f"{bin_dir}:/usr/bin:/bin",
            "HOME": str(self.tmp / "home"),
            "XDG_STATE_HOME": str(self.tmp / "state"),
            "FAKE_PI_LOG": str(self.log),
            "FAKE_SESSION": self.session,
        }

    def start(self, *args, argv=None, size=None, **env):
        terminal = Terminal(args, {**self.env, **env}, argv, size)
        self.addCleanup(terminal.close)
        return terminal

    def runs(self):
        return [json.loads(line) for line in self.log.read_text().splitlines()] if self.log.exists() else []

    def parked(self, terminal):
        self.assertTrue(terminal.wait_for(lambda: NOTE in terminal.output), terminal.output)

    def test_a_parked_run_waits_then_reopens_its_session_with_the_replayed_flags(self):
        t = self.start("-a", "--model", "m", "--name", "n", "--session-id", "abc", "--session-dir", "/s d/x",
                       "-ne", "-e", "builtin:mcp", "--", "hello", "--no-tools")
        self.parked(t)
        self.assertIn(IDLE, t.output)
        [first] = self.runs()
        self.assertEqual(first["args"], ["-a", "--model", "m", "--name", "n", "--session-id", "abc", "--session-dir",
                                         "/s d/x", "-ne", "-e", "builtin:mcp", "--no-skills", "--tui-mode", "fullscreen",
                                         "--", "hello", "--no-tools"])
        self.assertEqual((first["ppid"], first["park_pid"]), (t.proc.pid, str(t.proc.pid)))
        self.assertTrue(first["park_file"].startswith(self.env["XDG_STATE_HOME"]))
        self.assertEqual(first["park_args"], "-a\n--session-dir\n/s d/x\n-ne\n-e\nbuiltin:mcp\n--no-skills\n--tui-mode\nfullscreen\n",
                         "the replayed flags, one per line, for herdr-app-resume to label")
        self.assertEqual(first["park_now"], str(t.proc.pid), "tells /restart this wrapper reopens at once on PI_PARK_FILE.now")
        self.assertIsNone(t.proc.poll())

        t.type(FOCUS_OUT)
        t.type(FOCUS_OUT + FOCUS_OUT)
        time.sleep(0.5)
        self.assertEqual(len(self.runs()), 1, "a focus-out alone does not reopen it")

        t.type(b"x")
        self.assertTrue(t.wait_for(lambda: len(self.runs()) == 2))
        self.assertEqual(self.runs()[1]["args"], ["-a", "--session-dir", "/s d/x", "-ne", "-e", "builtin:mcp",
                                                  "--no-skills", "--tui-mode", "fullscreen", "--session", self.session])
        self.assertEqual(t.proc.wait(10), 0)

    def test_focus_or_any_key_reopens_it(self):
        for wake in (FOCUS_IN, CLICK, b"\x1b[<64;5;5M", b"\x03", b"\x04", b"q"):
            with self.subTest(wake=wake):
                self.log.unlink(missing_ok=True)
                t = self.start()
                self.parked(t)
                t.type(wake)
                self.assertTrue(t.wait_for(lambda: len(self.runs()) == 2))
                self.assertEqual(self.runs()[1]["args"][-2:], ["--session", self.session])
                self.assertEqual(t.proc.wait(10), 0)

    def test_mouse_reporting_is_on_only_while_parked(self):
        t = self.start(FAKE_PI_PLAN="park,quit")
        self.parked(t)
        self.assertIn(b"\x1b[?1000h\x1b[?1006h", t.output)
        t.type(b"x")
        self.assertEqual(t.proc.wait(10), 0)
        self.assertIn(b"\x1b[?1006l\x1b[?1000l", t.output)

    def with_node(self):
        # Node beside the fake pi, so the wrapper can draw lib/pi/idle-screen.mjs; no real Pi on PATH.
        node = shutil.which("node")
        if not node:
            self.skipTest("no node on PATH")
        (self.tmp / "bin" / "node").symlink_to(node)

    def graph_drawn(self, t):
        return t.wait_for(lambda: any(0x2800 < ord(ch) <= 0x28FF for ch in t.output.decode(errors="replace")))

    def left_in(self, t):
        # Processes still in the wrapper's process group (the pseudo-terminal made it the leader).
        return subprocess.run(["pgrep", "-g", str(t.proc.pid)], capture_output=True, text=True).stdout.split()

    def test_a_parked_pane_animates_a_graph_on_the_alternate_screen_until_it_wakes(self):
        self.with_node()
        t = self.start(size=(24, 80))
        self.parked(t)
        self.assertTrue(self.graph_drawn(t), "a braille graph")
        self.assertIn(b"\x1b[?1049h\x1b[?25l", t.output, "the alternate screen, without a cursor")
        first = t.output.decode(errors="replace")
        self.assertIn("Click or press a key to reopen this conversation.", first)
        self.assertIn(";5H", first, "centred in 80 columns: 72 wide from column 5")

        # Each frame after the first ends with one reset, even when nothing moved.
        drawn = t.output.count(b"\x1b[2J")
        frames = t.output.count(b"\x1b[0m")
        time.sleep(2)
        rate = (t.output.count(b"\x1b[0m") - frames) / 2
        self.assertTrue(10 <= rate <= 14, f"{rate} frames a second, not 12")
        self.assertEqual(t.output.count(b"\x1b[2J"), drawn, "frames change cells, they do not clear")
        player = subprocess.run(["pgrep", "-g", str(t.proc.pid), "-f", "idle-screen.zsh"], capture_output=True, text=True).stdout.split()
        self.assertEqual(len(player), 1, "one process animates")
        rss = int(subprocess.run(["ps", "-o", "rss=", "-p", player[0]], capture_output=True, text=True).stdout)
        self.assertLess(rss, 10_000, f"{rss} KB held while parked")
        node = subprocess.run(["pgrep", "-g", str(t.proc.pid), "-f", "^node .*idle-screen.mjs"], capture_output=True, text=True).stdout.split()
        self.assertEqual(node, [], "Node worked out the frames and exited")
        self.assertEqual(len(self.runs()), 1)

        t.type(b"x")
        self.assertTrue(t.wait_for(lambda: len(self.runs()) == 2))
        self.assertEqual(t.proc.wait(10), 0)
        self.assertIn(b"\x1b[?25h\x1b[?1049l", t.output, "back to the main screen for Pi")
        self.assertEqual(self.left_in(t), [], "the animation stopped")
        self.assertEqual(list((Path(self.env["XDG_STATE_HOME"]) / "pi-park").iterdir()), [])

    def test_a_resize_draws_the_parked_screen_again_for_the_new_size(self):
        self.with_node()
        t = self.start(size=(24, 80))
        self.parked(t)
        self.assertTrue(self.graph_drawn(t))
        drawn = t.output.count(b"\x1b[2J")
        before = len(t.output)
        t.resize(30, 100)
        self.assertTrue(t.wait_for(lambda: t.output.count(b"\x1b[2J") == drawn + 1 and NOTE in t.output[before:]))
        self.assertIn(b";15H", t.output[before:], "drawn again for 100 columns: from column 15")
        os.killpg(t.proc.pid, signal.SIGWINCH)  # the same size: nothing to draw again
        time.sleep(0.5)
        self.assertEqual(t.output.count(b"\x1b[2J"), drawn + 1)
        self.assertEqual(len(self.runs()), 1, "a resize does not reopen it")

    def test_without_node_a_parked_pane_shows_the_note(self):
        t = self.start(size=(24, 80))
        self.parked(t)
        self.assertIn(b"\x1b[2;3HPi closed while idle to free memory. Click or press a key", t.output)

    def test_stopping_a_parked_wrapper_leaves_nothing_reading_or_drawing_on_the_terminal(self):
        self.with_node()
        t = self.start(size=(24, 80))
        self.parked(t)
        self.assertTrue(self.graph_drawn(t))
        park = Path(self.env["XDG_STATE_HOME"]) / "pi-park"
        self.assertTrue(t.wait_for(lambda: (park / f"{t.proc.pid}.key").exists()))
        time.sleep(0.2)
        t.proc.terminate()
        self.assertEqual(t.proc.wait(5), 143, "a stop is not held up until a key arrives")
        self.assertEqual(list(park.iterdir()), [])
        self.assertEqual(self.left_in(t), [], "no key reader left to take the next key, no animation left drawing")

    def test_the_animation_ends_when_the_wrapper_is_killed(self):
        self.with_node()
        t = self.start(size=(24, 80))
        self.parked(t)
        self.assertTrue(self.graph_drawn(t))
        os.kill(t.proc.pid, signal.SIGKILL)  # no trap runs
        t.proc.wait(5)
        def animation_left():
            return subprocess.run(["pgrep", "-g", str(t.proc.pid), "-f", "idle-screen"], capture_output=True, text=True).stdout.split()
        self.assertTrue(t.wait_for(lambda: not animation_left(), timeout=3), animation_left())

    def test_a_click_or_focus_wakes_it_without_its_mouse_reports_reaching_pi(self):
        # Clicking the pane that is already focused sends a press and a release; clicking
        # another one sends focus-in first. Neither may reach Pi (a click there could open a link).
        wheel16 = b"\x1b[<64;1000;1000M"  # 16 bytes: od would print a repeat of it as "*"
        for gestures in ([CLICK, RELEASE], [FOCUS_IN, CLICK, RELEASE], [FOCUS_IN],
                         [FOCUS_IN + CLICK * 8, RELEASE], [FOCUS_IN, wheel16 * 3, RELEASE]):
            with self.subTest(gestures=gestures):
                self.log.unlink(missing_ok=True)
                t = self.start(FAKE_PI_READ="1")
                self.parked(t)
                for gesture in gestures:
                    t.type(gesture)
                    time.sleep(0.04)
                self.assertTrue(t.wait_for(lambda: len(self.runs()) == 2))
                self.assertEqual(bytes.fromhex(self.runs()[1]["stdin"]), b"")
                self.assertEqual(t.proc.wait(10), 0)

    def test_keys_typed_after_waking_reach_pi(self):
        t = self.start(FAKE_PI_READ="1")
        self.parked(t)
        t.type(b"x")
        time.sleep(0.1)
        t.type(b"yz")
        self.assertTrue(t.wait_for(lambda: len(self.runs()) == 2))
        self.assertEqual(bytes.fromhex(self.runs()[1]["stdin"]), b"yz")
        self.assertEqual(t.proc.wait(10), 0)

    def test_a_note_from_hc_send_wakes_it_and_reaches_pi_as_its_first_message(self):
        # hc send types the note, then presses Enter about 0.2 s later.
        short = '<hc from="t7">piece-a: ready. See "/tmp/a b/it\'s café".status.md</hc>'
        long = '<hc from="t7">' + "word " * 600 + "</hc>"
        for note in (short, long):
            with self.subTest(length=len(note)):
                self.log.unlink(missing_ok=True)
                t = self.start(FAKE_PI_READ="1")
                self.parked(t)
                data = note.encode()
                for start in range(0, len(data), 1000):
                    t.type(data[start:start + 1000])
                    time.sleep(0.1)
                time.sleep(0.2)
                t.type(b"\r")
                self.assertTrue(t.wait_for(lambda: len(self.runs()) == 2))
                self.assertEqual(self.runs()[1]["args"][-4:], ["--session", self.session, "--", note])
                self.assertEqual(bytes.fromhex(self.runs()[1]["stdin"]), b"", "the Enter does not reach Pi as well")
                self.assertEqual(t.proc.wait(10), 0)

    def test_notes_from_two_senders_at_once_both_reach_pi(self):
        # Two workers ring a parked coordinator together: the second note, or a stray
        # key, can follow the first note's Enter in the same read.
        first, second = '<hc from="t7">piece-a: ready</hc>', "<hc from=\"t9\">piece-b: it's\nblocked</hc>"
        for after in (second.encode() + b"\r", b"y"):
            with self.subTest(after=after):
                self.log.unlink(missing_ok=True)
                t = self.start(FAKE_PI_READ="1")
                self.parked(t)
                t.type(first.encode())
                time.sleep(0.2)
                t.type(b"\r" + after)
                self.assertTrue(t.wait_for(lambda: len(self.runs()) == 2))
                notes = [first] if after == b"y" else [first, second]
                self.assertEqual(self.runs()[1]["args"][-3 - len(notes):], ["--session", self.session, "--", *notes])
                self.assertEqual(t.proc.wait(10), 0)

    def test_a_note_that_never_gets_its_enter_is_dropped_like_a_key(self):
        t = self.start()
        self.parked(t)
        t.type(b'<hc from="t7">half a note')
        self.assertTrue(t.wait_for(lambda: len(self.runs()) == 2))
        self.assertEqual(self.runs()[1]["args"][-2:], ["--session", self.session])
        self.assertEqual(t.proc.wait(10), 0)

    def test_quitting_passes_the_status_through_and_a_failed_park_is_not_parked(self):
        for plan, code in (("quit3", 3), ("quit", 0), ("park7", 7)):
            with self.subTest(plan=plan):
                self.log.unlink(missing_ok=True)
                t = self.start(FAKE_PI_PLAN=plan)
                self.assertEqual(t.proc.wait(10), code)
                self.assertNotIn(NOTE, t.output)
                self.assertEqual(len(self.runs()), 1)

    def test_closing_a_parked_pane_in_a_shell_leaves_no_park_file(self):
        t = self.start(argv=["/bin/zsh", "-fic", f"'{WRAPPER}'; exit 7"])
        self.parked(t)
        park = Path(self.env["XDG_STATE_HOME"]) / "pi-park"
        self.assertTrue(t.wait_for(lambda: sorted(p.suffix for p in park.iterdir()) == ["", ".key"]), list(park.iterdir()))
        os.kill(t.proc.pid, signal.SIGHUP)
        t.hang_up()
        self.assertTrue(t.wait_for(lambda: not list(park.iterdir()), timeout=5), list(park.iterdir()))

    def test_an_unusable_park_folder_still_runs_pi(self):
        state = Path(self.env["XDG_STATE_HOME"])
        state.mkdir()
        (state / "pi-park").write_text("not a folder")
        t = self.start(FAKE_PI_PLAN="park")
        self.assertEqual(t.proc.wait(10), 0)
        [run] = self.runs()
        self.assertEqual(run["pid"], t.proc.pid)

    def test_an_empty_value_is_replayed_as_given(self):
        t = self.start("--session-dir", "", "--no-approve")
        self.parked(t)
        t.type(b"x")
        self.assertTrue(t.wait_for(lambda: len(self.runs()) == 2))
        self.assertEqual(self.runs()[1]["args"][:3], ["--session-dir", "", "--no-approve"])

    def test_a_restart_reopens_at_once_without_waiting(self):
        t = self.start("-a", "--model", "m", "--", "hello", FAKE_PI_PLAN="restart,quit")
        self.assertEqual(t.proc.wait(10), 0)
        self.assertEqual([r["args"] for r in self.runs()][1], ["-a", "--no-skills", "--tui-mode", "fullscreen", "--session", self.session])
        self.assertNotIn(NOTE, t.output)
        self.assertEqual(list((Path(self.env["XDG_STATE_HOME"]) / "pi-park").iterdir()), [])

    def test_a_parked_start_waits_before_running_pi(self):
        # What herdr-core runs (or pi-resume types) in a terminal a reboot brought back while it was parked.
        t = self.start("--parked", "-a", "--session", self.session, FAKE_PI_PLAN="quit")
        self.parked(t)
        self.assertIn(IDLE, t.output)
        time.sleep(0.3)
        self.assertEqual(self.runs(), [], "no Pi until you come back")
        t.type(FOCUS_IN)
        self.assertTrue(t.wait_for(lambda: len(self.runs()) == 1))
        self.assertEqual(self.runs()[0]["args"], ["-a", "--no-skills", "--tui-mode", "fullscreen", "--session", self.session])
        self.assertEqual(t.proc.wait(10), 0)

    def test_a_parked_start_without_a_session_or_a_terminal_just_runs_pi(self):
        t = self.start("--parked", FAKE_PI_PLAN="quit")
        self.assertEqual(t.proc.wait(10), 0)
        self.assertEqual([r["args"] for r in self.runs()], [["--no-skills", "--tui-mode", "fullscreen"]])
        self.assertNotIn(NOTE, t.output)
        self.log.unlink()
        proc = subprocess.Popen([str(WRAPPER), "--parked", "--session", self.session], env={**self.env, "FAKE_PI_PLAN": "quit"},
                                stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        proc.communicate(timeout=10)
        [run] = self.runs()
        self.assertEqual((run["pid"], run["args"][:2]), (proc.pid, ["--session", self.session]))

    def test_while_parked_it_tells_herdr_core_how_to_bring_it_back_after_a_reboot(self):
        t = self.start("-a", "--session-dir", "-ns", "--model", "m", "--", "hello", OSC7577_TOKEN=TOKEN)
        self.parked(t)
        [report] = resume_reports(t.output)
        self.assertEqual(report["pid"], str(t.proc.pid), "owned by the wrapper, which stays while Pi is closed")
        self.assertLess(abs(int(report["time"]) - time.time()), 30)
        self.assertEqual(report["argv"], ["pi", "--parked", "-a", "--session-dir", "-ns", "--tui-mode", "fullscreen",
                                          "--session", self.session],
                         "the replayed flags without the --no-skills the wrapper adds; a value that looks like it stays")
        self.assertEqual(report["cwd"], os.getcwd())
        self.assertEqual(self.runs()[0]["token"], TOKEN, "Pi gets the token too, to report while it runs")
        t.type(b"x")
        self.assertTrue(t.wait_for(lambda: len(self.runs()) == 2))
        self.assertTrue(t.wait_for(lambda: len(resume_reports(t.output)) == 2))
        self.assertEqual(resume_reports(t.output)[1], {"pid": str(t.proc.pid), "time": resume_reports(t.output)[1]["time"],
                                                       "clear": "1"}, "cleared before Pi reports its own")
        self.assertEqual(t.proc.wait(10), 0)

    def test_a_parked_start_reports_at_once_and_without_a_token_nothing_is_reported(self):
        t = self.start("--parked", "-a", "--session", self.session, FAKE_PI_PLAN="quit", OSC7577_TOKEN=TOKEN)
        self.parked(t)
        [report] = resume_reports(t.output)
        self.assertEqual(report["argv"], ["pi", "--parked", "-a", "--tui-mode", "fullscreen", "--session", self.session],
                         "the same command again: a second reboot works too")
        t = self.start()
        self.parked(t)
        self.assertNotIn(b"\x1b]7577;", t.output)

    def test_no_skills_is_added_once(self):
        # Pi repeats its flags in the command a reboot runs; one more --no-skills each time would pile up.
        for args in (["--no-skills", "-a"], ["-ns", "--", "hi"]):
            with self.subTest(args=args):
                self.log.unlink(missing_ok=True)
                t = self.start(*args, FAKE_PI_PLAN="quit")
                self.assertEqual(t.proc.wait(10), 0)
                [run] = self.runs()
                self.assertEqual(sum(a in ("--no-skills", "-ns") for a in run["args"]), 1, run["args"])

    def test_runs_that_cannot_be_replayed_still_exec(self):
        for args, env in ((["-p", "hi"], {}), (["--no-tools"], {}), (["--no-session"], {}), (["--tools", "read"], {}),
                          (["--session-dir", "/two\nlines"], {}),
                          ([], {"PI_PARK_AFTER": "0"}), (["auth", "status"], {})):
            with self.subTest(args=args, env=env):
                self.log.unlink(missing_ok=True)
                t = self.start(*args, FAKE_PI_PLAN="park", **env)
                self.assertEqual(t.proc.wait(10), 0)
                [run] = self.runs()
                self.assertEqual(run["pid"], t.proc.pid, "Pi replaced the wrapper")
                self.assertIsNone(run["park_file"])
                self.assertNotIn(NOTE, t.output)

    def test_without_a_terminal_it_execs(self):
        proc = subprocess.Popen([str(WRAPPER), "hello"], env={**self.env, "FAKE_PI_PLAN": "park"},
                                stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        proc.communicate(timeout=10)
        self.assertEqual(proc.returncode, 0)
        [run] = self.runs()
        self.assertEqual(run["pid"], proc.pid)
        self.assertIsNone(run["park_file"])


if __name__ == "__main__":
    unittest.main()
