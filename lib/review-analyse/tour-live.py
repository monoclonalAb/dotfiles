#!/usr/bin/python3
"""Live check of `review-analyse tour`: what its agent could reach, and real tours.

  /usr/bin/python3 lib/review-analyse/tour-live.py [--fresh] [<pull request link>...]

First, in the environment the tour's agent gets, asks for a GitHub login the
ways an agent with tools could: `gh auth status`, `gh auth token` and `git
credential fill` for github.com, through the real gh and git by full path.
Prints only pass or fail for each and discards what they print. Then, for
each link, takes a snapshot and its tour (--fresh: a new one, not the kept
one) and checks that the parts hold every hunk exactly once, counting the
hunks itself from `git diff`. Prints the parts, hunks, time and cost. Exit 1
on any failure. A tour sends the pull request to the model: give only public
or sandbox pull requests.
"""

import importlib.machinery
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import types

ROOT = Path(__file__).resolve().parents[2]
COMMAND = ROOT / "bin/review-analyse"


def load():
    module = types.ModuleType("review_analyse")
    importlib.machinery.SourceFileLoader("review_analyse", str(COMMAND)).exec_module(module)
    return module


def no_login(ra):
    """True when the agent's environment finds no GitHub login."""
    scratch = Path(tempfile.mkdtemp(prefix="review-tour-check-"))
    try:
        env = ra.agent_environment(ra.environment(), scratch, ra.pi_command())
        gh = shutil.which("gh", path=ra.environment()["PATH"])
        gits = [g for g in ("/usr/bin/git", "/opt/homebrew/bin/git") if Path(g).exists()]
        checks = [(f"{gh} auth status finds no login", [gh, "auth", "status"], None),
                  (f"{gh} auth token finds no token", [gh, "auth", "token"], None)]
        checks += [(f"{git} credential fill finds no password for github.com", [git, "credential", "fill"],
                    "protocol=https\nhost=github.com\n\n") for git in gits]
        fine = bool(gh and gits)
        for name, args, given in checks:
            result = subprocess.run(args, env=env, cwd=scratch, input=given, capture_output=True, text=True, timeout=30)
            found = result.returncode == 0 and (result.stdout.strip() if given is None else "password=" in result.stdout)
            print(f"{'FAIL' if found else 'pass'}: {name}")
            fine = fine and not found
        return fine
    finally:
        shutil.rmtree(scratch, ignore_errors=True)


def toured(ra, link, fresh):
    snap = subprocess.run([str(COMMAND), "snapshot", link], capture_output=True, text=True)
    if snap.returncode != 0:
        print(f"{link}: snapshot failed: {snap.stderr.strip()}")
        return False
    snapshot = json.loads(snap.stdout)
    owner, repo, _number, link = ra.parse_link(link)
    env = ra.environment()
    if fresh:
        ra.tour_path(owner, repo, snapshot["snapshot"], ra.TOUR_MODEL, env).unlink(missing_ok=True)
    result = subprocess.run([str(COMMAND), "tour", link, snapshot["snapshot"]], capture_output=True, text=True)
    if result.returncode != 0:
        print(f"{link}: tour failed: {result.stderr.strip()}")
        return False
    tour = json.loads(result.stdout)
    if tour["status"] != "ready":
        print(f"{link}: no tour: {tour['reason']}")
        return False
    repo_path = ra.cache(owner, repo, env)
    left_out = [f["path"] for f in tour["left_out"]]
    diff = subprocess.run(["git", "-c", "core.quotePath=false", "diff", "--no-color", "-M", snapshot["merge_base"], snapshot["head"],
                           "--", ".", *[f":(exclude,literal){p}" for p in left_out]],
                          cwd=repo_path, env=env, capture_output=True, text=True, check=True).stdout
    hunks = sum(line.startswith("@@") for line in diff.splitlines())
    placed = [h["id"] for p in tour["parts"] for h in p["hunks"]]
    whole = sorted(placed) == sorted(f"H{i}" for i in range(1, hunks + 1))
    cost = f"${tour['cost']:.2f}" if tour.get("cost") is not None else "kept"
    print(f"{link}: {len(tour['parts'])} parts, {len(placed)} hunks placed of {hunks} in the diff"
          f"{'' if whole else ' (NOT each once)'}, {len(left_out)} files left out, {tour.get('seconds', 0)} s, {cost}")
    return whole


def main(args):
    fresh = "--fresh" in args
    links = [a for a in args if a != "--fresh"]
    ra = load()
    fine = no_login(ra)
    for link in links:
        fine = toured(ra, link, fresh) and fine
    print("all passed" if fine else "FAILED")
    return 0 if fine else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
