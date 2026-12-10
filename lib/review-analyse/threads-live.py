#!/usr/bin/python3
"""Live, read-only check of `review-analyse threads` against GitHub.

  /usr/bin/python3 lib/review-analyse/threads-live.py <pull request link>...

For each link: takes a snapshot (fetching into ~/.cache/herdr-review/), reads
its review threads, and checks each thread placed on the snapshot's lines
has that line, on that side, in its file's diff, as Review mode draws it.
Also checks the count against GitHub's. Prints counts and every thread
that misses; exits 1 if any. Reads GitHub only.
"""

import json
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[2]
COMMAND = str(ROOT / "bin/review-analyse")
HUNK = re.compile(r"^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@")


def analyse(*args):
    result = subprocess.run([COMMAND, *args], capture_output=True, text=True)
    if result.returncode != 0:
        raise SystemExit(f"review-analyse {args[0]}: {result.stderr.strip()}")
    return json.loads(result.stdout)


def diff_lines(link, snapshot, path):
    """(side, line) of every line of the file's diff, as review-page numbers them."""
    seen, start = set(), 0
    old = new = 0  # a hunk can go on into the next piece
    while True:
        piece = analyse("diff", link, snapshot, "--from", str(start), "--", path)
        for text in piece["lines"]:
            m = HUNK.match(text)
            if m:
                old, new = int(m.group(1)), int(m.group(2))
            elif text.startswith("+"):
                seen.add(("RIGHT", new)); new += 1
            elif text.startswith("-"):
                seen.add(("LEFT", old)); old += 1
            elif not text.startswith("\\"):
                seen |= {("RIGHT", new), ("LEFT", old)}; old += 1; new += 1
        start += len(piece["lines"])
        if not piece["more"]:
            return seen


def main(links):
    fine = True
    for link in links:
        snap = analyse("snapshot", link)
        said = analyse("threads", link, snap["snapshot"])
        owner, repo, _, number = link.rstrip("/").split("/")[-4:]
        total = int(subprocess.run(["gh", "api", "graphql", "-f", f"query=query{{repository(owner:\"{owner}\",name:\"{repo}\"){{pullRequest(number:{number}){{reviewThreads{{totalCount}}}}}}}}",
                                    "--jq", ".data.repository.pullRequest.reviewThreads.totalCount"], capture_output=True, text=True, check=True).stdout)
        placed = [t for t in said["threads"] if t["anchor"]]
        lines = {}
        missed = []
        for t in placed:
            if t["path"] not in lines:
                lines[t["path"]] = diff_lines(link, snap["snapshot"], t["path"])
            a = t["anchor"]
            ends = [(a["side"], a["line"])] + ([(a["side"], a["start_line"])] if a["start_line"] else [])
            if not all(end in lines[t["path"]] for end in ends):
                missed.append(f"  {t['path']} {a}: not in the diff")
        count_ok = len(said["threads"]) + said["more"] == total
        print(f"{link}: {len(said['threads'])} threads (GitHub: {total}), {len(placed)} on the snapshot's lines, {len(missed)} of them missing from the diff")
        print("\n".join(missed)) if missed else None
        fine = fine and count_ok and not missed
    print("all on their lines" if fine else "DIFFERENT")
    return 0 if fine else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
