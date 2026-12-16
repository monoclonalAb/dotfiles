#!/usr/bin/python3
"""Live check of the tour's findings (review-analyse tour), with the real agent.

  /usr/bin/python3 lib/review-analyse/findings-live.py <link> --expect <path>:<line> [...]
  /usr/bin/python3 lib/review-analyse/findings-live.py --against-devin <link> [...]

Takes each pull request's snapshot and tour (kept per snapshot and model, so
asking again is free), which sends it to the tour model: give public or
sandbox pull requests only. With --expect, checks a finding sits within two
lines of each planted bug (pass or FAIL; exit 1 on a FAIL). With
--against-devin, a metric, not a check: of Devin's review comments on the
pull request's head, how many have a finding in the same file within five
lines.
"""

import json
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[2]
COMMAND = str(ROOT / "bin/review-analyse")


def analyse(*args):
    result = subprocess.run([COMMAND, *args], capture_output=True, text=True)
    if result.returncode != 0:
        raise SystemExit(f"review-analyse {args[0]}: {result.stderr.strip()}")
    return json.loads(result.stdout)


def findings(link):
    snap = analyse("snapshot", link)
    tour = analyse("tour", link, snap["snapshot"])
    if tour["status"] != "ready":
        raise SystemExit(f"{link}: no tour: {tour['reason']}")
    return snap, tour["findings"]


def expect(link, places):
    _snap, found = findings(link)
    fine = True
    for place in places:
        path, line = place.rsplit(":", 1)
        hit = next((f for f in found if f["path"] == path and abs(f["line"] - int(line)) <= 2), None)
        print(f"{'pass' if hit else 'FAIL'}: {place} {('— ' + hit['severity'] + ': ' + hit['title']) if hit else 'has no finding'}")
        fine = fine and bool(hit)
    for f in found:
        print(f"  found {f['severity']} {f['path']}:{f['line']} {f['title']}")
    return fine


def against_devin(links):
    hits = total = 0
    for link in links:
        owner, repo, _, number = link.rstrip("/").split("/")[-4:]
        snap, found = findings(link)
        comments = json.loads(subprocess.run(["gh", "api", f"repos/{owner}/{repo}/pulls/{number}/comments", "--paginate"],
                                             capture_output=True, text=True, check=True).stdout)
        # Findings are on the new file's lines: only Devin's comments on those compare.
        devin = [c for c in comments if "devin" in c["user"]["login"] and c["commit_id"] == snap["head"] and (c.get("line") or c.get("original_line"))
                 and c.get("side", "RIGHT") == "RIGHT"]
        matched = [c for c in devin if any(f["path"] == c["path"] and abs(f["line"] - (c.get("line") or c["original_line"])) <= 5 for f in found)]
        hits, total = hits + len(matched), total + len(devin)
        print(f"{link}: {len(found)} findings; Devin {len(devin)}, of which {len(matched)} near one of ours")
    print(f"overlap: {hits} of {total} of Devin's comments")
    return True


if __name__ == "__main__":
    args = sys.argv[1:]
    if args[:1] == ["--against-devin"]:
        sys.exit(0 if against_devin(args[1:]) else 1)
    if len(args) >= 3 and args[1] == "--expect":
        sys.exit(0 if expect(args[0], args[2:]) else 1)
    sys.exit(__doc__)
