"""The p10k prompt (zsh/p10k.zsh) drawn by real zsh in a tmux pane of a set width, in a temporary HOME."""

import os
import shutil
import subprocess
import tempfile
import time
import unittest
from pathlib import Path

P10K = Path(__file__).resolve().parents[2] / "zsh" / "p10k.zsh"
THEME = Path("/opt/homebrew/share/powerlevel10k/powerlevel10k.zsh-theme")
# A Herdr worktree as `git worktree add` names it: the branch, slashes as dashes.
WORKTREE = ".herdr/worktrees/raywhite-crm-migration/task-audit-contact-merging-across-property-addresses"
BRANCH = "task/audit-contact-merging-across-property-addresses"


@unittest.skipUnless(shutil.which("tmux") and THEME.exists(), "needs tmux and Homebrew's powerlevel10k")
class PromptWidth(unittest.TestCase):
    def setUp(self):
        # Resolved, as zsh sees it, so the prompt shows it as `~`.
        self.home = Path(tempfile.mkdtemp(prefix="p10k-prompt-")).resolve()
        self.addCleanup(shutil.rmtree, self.home, True)
        zdotdir = self.home / "zdotdir"
        zdotdir.mkdir()
        (zdotdir / ".zshrc").write_text(f"source {THEME}\nsource {P10K}\n")
        self.socket = f"p10k-prompt-{os.getpid()}"
        self.addCleanup(subprocess.run, ["tmux", "-L", self.socket, "kill-server"], capture_output=True)

    def repo(self, path, branch):
        folder = self.home / path
        folder.mkdir(parents=True)
        subprocess.run(["git", "init", "-q", "-b", branch, folder], check=True)
        return folder

    def prompt(self, folder, width, shows):
        """The prompt's first screen row and the cursor's row and column, once the screen `shows` the text."""
        tmux = ["tmux", "-L", self.socket]
        env = f"env -i HOME={self.home} ZDOTDIR={self.home / 'zdotdir'} PATH=/usr/bin:/bin LANG=en_US.UTF-8 TERM=xterm-256color"
        subprocess.run([*tmux, "-f", "/dev/null", "new-session", "-d", "-x", str(width), "-y", "10",
                        "-c", folder, f"{env} zsh -i"], check=True)
        deadline = time.monotonic() + 15
        while True:
            screen = subprocess.run([*tmux, "capture-pane", "-p"], capture_output=True, text=True).stdout
            if shows in screen.replace("\n", "") or time.monotonic() > deadline:
                break
            time.sleep(0.1)
        cursor = subprocess.run([*tmux, "display", "-p", "#{cursor_y} #{cursor_x}"],
                                capture_output=True, text=True).stdout.split()
        subprocess.run([*tmux, "kill-server"], capture_output=True)
        return (screen.splitlines() or [""])[0].rstrip(), int(cursor[0]), int(cursor[1])

    def test_long_worktree_folder_shrinks_to_keep_the_prompt_on_one_line(self):
        folder = self.repo(WORKTREE, BRANCH)
        row, cursor_row, cursor_column = self.prompt(folder, 80, "task/audit")
        self.assertEqual(cursor_row, 0, f"the prompt wrapped onto a second line:\n{row}")
        self.assertLess(cursor_column, 80, row)
        self.assertIn("task/audit", row, "the branch is still shown")

    def test_folder_is_not_shortened_when_the_pane_has_room(self):
        folder = self.repo("Desktop/projects/personal/beacon/apps/desktop", "main")
        row, cursor_row, _ = self.prompt(folder, 200, "main")
        self.assertEqual(cursor_row, 0, row)
        self.assertIn("~/Desktop/projects/personal/beacon/apps/desktop main", row)


if __name__ == "__main__":
    unittest.main()
