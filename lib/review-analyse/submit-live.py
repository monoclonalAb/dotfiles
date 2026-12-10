#!/usr/bin/python3
"""Live check of `review-analyse post` and `submit` in the sandbox.

  /usr/bin/python3 lib/review-analyse/submit-live.py https://github.com/monoclonalAb/review-mode-sandbox/pull/<n>

Writes to GitHub with your login, so it refuses any other repository, and
the pull request must be opened by someone else (monoclonal-bot) so it can
be approved. On the pull request's first file with at least five added
lines, it posts a comment on lines 2-3 now and a reply to it now, then submits a Comment review
that replies to that thread and comments on line 5, then an Approve, then a
Request changes. Each operation is then asked again, which must post
nothing. It reads everything back from GitHub: the range on its lines, the
reply in its thread, each review's verdict, and exactly one review or
comment per operation. Prints pass or FAIL for each; exit 1 on any FAIL.
"""

import json
from pathlib import Path
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[2]
COMMAND = str(ROOT / "bin/review-analyse")
SANDBOX = "https://github.com/monoclonalab/review-mode-sandbox/pull/"
READ_BACK = """query($owner: String!, $repo: String!, $number: Int!) { repository(owner: $owner, name: $repo) { pullRequest(number: $number) {
  reviews(last: 100) { nodes { id state body commit { oid } comments(first: 100) { nodes { body } } } }
  reviewThreads(last: 100) { nodes { id path line startLine diffSide comments(first: 100) { nodes { body } } } } } } }"""


def analyse(*args):
    result = subprocess.run([COMMAND, *args], capture_output=True, text=True)
    if result.returncode != 0:
        raise SystemExit(f"review-analyse {args[0]}: {result.stderr.strip()}")
    return json.loads(result.stdout)


def main(link):
    if not link.lower().startswith(SANDBOX):
        raise SystemExit(f"only the sandbox: {SANDBOX}<n>")
    owner, repo, _, number = link.rstrip("/").split("/")[-4:]
    snap = analyse("snapshot", link)
    path = next((f["path"] for f in snap["files"] if f["additions"] >= 5 and not f["too_large"]), None)
    if not path:
        raise SystemExit("no file with five added lines to comment on")
    run = time.strftime("%Y%m%d%H%M%S")
    s = snap["snapshot"]
    rng = {"id": f"range-{run}", "path": path, "side": "RIGHT", "line": 3, "start_line": 2, "thread": None, "body": f"A range of lines ({run})."}
    checks = []
    check = lambda name, ok: checks.append((name, ok))

    now = analyse("post", link, s, "--op", f"now-{run}", "--draft", json.dumps(rng))
    check("comment now on lines 2-3 posted", now["status"] == "done")
    check("comment now asked again posts nothing", analyse("post", link, s, "--op", f"now-{run}", "--draft", json.dumps(rng))["status"] == "done")
    thread = next(t for t in analyse("threads", link, s)["threads"] if any(f"now-{run}" in c["body"] for c in t["comments"]))
    check("its thread is on lines 2-3 of the new file", thread["anchor"] == {"side": "RIGHT", "line": 3, "start_line": 2})

    reply = {"id": f"reply-{run}", "path": path, "side": None, "line": None, "start_line": None, "thread": thread["id"], "body": f"A reply ({run})."}
    quick = {**reply, "id": f"quick-{run}", "body": f"A reply now ({run})."}
    check("a reply now posted", analyse("post", link, s, "--op", f"quick-{run}", "--draft", json.dumps(quick))["status"] == "done")
    check("a reply now asked again posts nothing", analyse("post", link, s, "--op", f"quick-{run}", "--draft", json.dumps(quick))["status"] == "done")
    line = {"id": f"line-{run}", "path": path, "side": "RIGHT", "line": 5, "start_line": None, "thread": None, "body": f"One line ({run})."}
    ops = {"COMMENT": ([reply, line], "Comments from Review mode's check."), "APPROVE": ([], ""), "REQUEST_CHANGES": ([], "Changes, from Review mode's check.")}
    for event, (drafts, body) in ops.items():
        args = ["submit", link, s, "--op", f"{event.lower()}-{run}", "--event", event, "--body", body, "--drafts", json.dumps(drafts)]
        check(f"{event} review submitted", analyse(*args)["status"] == "done")
        check(f"{event} asked again posts nothing", analyse(*args)["status"] == "done")

    pr = json.loads(subprocess.run(["gh", "api", "graphql", "-f", f"query={READ_BACK}", "-f", f"owner={owner}", "-f", f"repo={repo}", "-F", f"number={number}"],
                                   capture_output=True, text=True, check=True).stdout)["data"]["repository"]["pullRequest"]
    reviews = pr["reviews"]["nodes"]
    for event, state in (("COMMENT", "COMMENTED"), ("APPROVE", "APPROVED"), ("REQUEST_CHANGES", "CHANGES_REQUESTED")):
        mine = [r for r in reviews if f"herdr-review {event.lower()}-{run} " in r["body"]]
        check(f"exactly one {event} review, {state}, on the snapshot's head", len(mine) == 1 and mine[0]["state"] == state and mine[0]["commit"]["oid"] == snap["head"])
    t = next(t for t in pr["reviewThreads"]["nodes"] if t["id"] == thread["id"])
    check("the reply is in the range's thread, once", sum(f"{reply['id']} -->" in c["body"] for c in t["comments"]["nodes"]) == 1)
    check("the reply now is in the range's thread, once", sum(f"{quick['id']} -->" in c["body"] for c in t["comments"]["nodes"]) == 1)
    lines = [x for x in pr["reviewThreads"]["nodes"] if any(f"{line['id']} -->" in c["body"] for c in x["comments"]["nodes"])]
    check("the line comment is one thread on line 5", len(lines) == 1 and (lines[0]["line"], lines[0]["diffSide"], lines[0]["path"]) == (5, "RIGHT", path))
    check("the comment now is one comment", sum(f"now-{run} {rng['id']} -->" in c["body"] for x in pr["reviewThreads"]["nodes"] for c in x["comments"]["nodes"]) == 1)
    for name, ok in checks:
        print(f"{'pass' if ok else 'FAIL'}: {name}")
    return 0 if all(ok for _, ok in checks) else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1]) if len(sys.argv) == 2 else "usage: submit-live.py <sandbox pull request link>")
