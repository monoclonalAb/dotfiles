// node --test lib/herdr-app-mods/*.test.mjs
// Review mode's findings (docs/plans/active/2026-11-25-review-mode.md, step
// 5): the tour's possible bugs on their lines, the last snapshot's carried
// over (open where their line's words still are, stale where not, never
// fixed), and Mark invalid kept in the state file.
import assert from "node:assert/strict";
import test from "node:test";
import { loadMod } from "./load.mjs";

const { default: Nav, OPEN, SNAPSHOT, FILE, TAB, THREADS, SUBJECT, TOUR, FINDINGS, MARKS, findingsIn, earlierFindings, statePath } = await loadMod("review-nav");
const { default: Page, numbered, withMarkers, marksIn } = await loadMod("review-page");

const LINK = "https://github.com/example/app/pull/7";
const SNAP = `${"a".repeat(40)}:${"b".repeat(40)}:main`;
const OLD = `${"c".repeat(40)}:${"b".repeat(40)}:main`;
const STATE = statePath("/home", LINK);
const LINES = ["@@ -10,4 +10,5 @@", " keep", "-old line", "+new line", "+added", " end"];
const finding = (id, line, over = {}) => ({ id, severity: "red", path: "src/a.ts", side: "RIGHT", line, text: "new line", title: `Bug ${id}`, explanation: "Why", suggested_fix: "Fix", ...over });
const pr = { id: "PR7", number: 7, url: LINK, title: "Seven", repo: "example/app", author: "sam", base: "main", head: "b", draft: false, body: "", files: 1, checks: { total: 0 }, labels: [], reviewers: [], chip: "review" };
const snapshot = { pr: LINK, status: "ready", snapshot: SNAP, head: "a".repeat(40), merge_base: "b".repeat(40), base: "main", changed_files: 1, additions: 2, deletions: 1,
  files: [{ path: "src/a.ts", old_path: null, status: "modified", additions: 2, deletions: 1, binary: false, too_large: false }] };

function app(t, { carry, files = new Map() } = {}) {
  const state = new Map(), calls = [], timers = [];
  globalThis.herdrStub = {
    shared: (k) => state.get(k),
    setShared: (k, v) => state.set(k, v),
    window: () => ({ visible: true }),
    exec: async (command, args) => {
      calls.push([command, ...args]);
      if (command.endsWith("review-analyse") && args[0] === "carry") {
        const given = JSON.parse(args.find((a) => a.startsWith("--findings=")).slice("--findings=".length));
        return { code: 0, stdout: JSON.stringify({ pr: args[1], snapshot: args[2], findings: carry(given) }), stderr: "" };
      }
      if (command.endsWith("review-analyse") && args[0] === "diff") return { code: 0, stdout: JSON.stringify({ path: "src/a.ts", from: 0, lines: LINES, more: false, too_large: false }), stderr: "" };
      return new Promise(() => {});
    },
    readTextFile: async (path) => (/\.svg$/.test(path) ? null : files.get(path) ?? null),
    writeTextFile: async (path, text, expected) => {
      if (/\.svg$/.test(path)) return;
      if ((files.get(path) ?? null) !== expected) throw new Error("stale snapshot");
      files.set(path, text);
    },
  };
  t.after(() => { delete globalThis.herdrStub; });
  const cx = { notify() {}, spawn: (task) => task(cx), timer: { every() {}, after: (ms, fn) => timers.push({ ms, fn }) }, focus_handle: () => ({ focus() {} }) };
  const wait = async () => {
    for (let round = 0; round < 3; round++) {
      for (let i = 0; i < 20; i++) await new Promise((done) => setImmediate(done));
      while (timers.length) { timers.sort((a, b) => a.ms - b.ms); timers.shift().fn(cx); }
    }
  };
  return { state, calls, files, cx, wait, carries: () => calls.filter(([c, a]) => c.endsWith("review-analyse") && a === "carry") };
}

test("an open finding sits under its line of the new file; a stale one at the top of its file", () => {
  const rows = withMarkers(numbered(LINES), "src/a.ts", [], [], [finding("F1", 11), finding("F2", 40, { status: "stale" }), finding("F3", 12, { path: "src/b.ts" })]
    .map((f) => ({ status: "open", ...f })));
  const shape = rows.map((r) => r.kind === "finding" ? `finding ${r.finding.id}` : `${r.kind} ${r.new ?? r.old ?? ""}`);
  assert.deepEqual(shape, ["finding F2", "hunk ", "same 10", "del 11", "add 11", "finding F1", "add 12", "same 13"]);
});

test("a new snapshot's findings: the tour's, then the last snapshot's still open there, carried over and kept", async (t) => {
  const kept = JSON.stringify({ pr: LINK, snapshots: {
    [OLD]: { at: 2, findings: [{ ...finding("F-old", 11), status: "open" }, { ...finding("F-gone", 30), status: "stale" }, { ...finding("F-both", 12), status: "open" }] },
    ["older:" + OLD]: { at: 1, findings: [{ ...finding("F-ancient", 5), status: "open" }] },
  } });
  const a = app(t, { files: new Map([[STATE, kept]]), carry: (given) => given.map((f) => ({ ...f, status: f.id === "F-old" ? "open" : "stale", line: 21 })) });
  a.state.set(OPEN, pr);
  a.state.set(SNAPSHOT, snapshot);
  a.state.set(THREADS, { pr: LINK, snapshot: SNAP, status: "ready", threads: [] });
  a.state.set(TOUR, { pr: LINK, snapshot: SNAP, status: "ready", findings: [finding("F-new", 11), finding("F-both", 12)] });
  new Nav().init(undefined, a.cx);
  await a.wait();
  const [[, , , , given]] = a.carries();
  assert.deepEqual(JSON.parse(given.slice("--findings=".length)).map((f) => f.id), ["F-old"], "only the latest snapshot's open ones, not ones the tour found again");
  assert.deepEqual(a.state.get(FINDINGS).findings.map((f) => [f.id, f.status, f.line]), [["F-new", "open", 11], ["F-both", "open", 12], ["F-old", "open", 21]]);
  const saved = JSON.parse(a.files.get(STATE)).snapshots[SNAP];
  assert.deepEqual(saved.findings.map((f) => f.id), ["F-new", "F-both", "F-old"]);
  assert.ok(saved.at > 2, "the latest, for the next push");
  assert.deepEqual(earlierFindings(a.files.get(STATE), LINK, "another").map((f) => f.id), ["F-new", "F-both", "F-old"]);
});

test("with tours off, findings are the carried ones alone; a restart works them out again", async (t) => {
  const kept = JSON.stringify({ pr: LINK, snapshots: { [OLD]: { at: 1, findings: [{ ...finding("F-old", 11), status: "open" }] } } });
  const a = app(t, { files: new Map([[STATE, kept]]), carry: (given) => given.map((f) => ({ ...f, status: "stale" })) });
  a.state.set(OPEN, pr);
  a.state.set(SNAPSHOT, snapshot);
  a.state.set(THREADS, { pr: LINK, snapshot: SNAP, status: "ready", threads: [] });
  a.state.set(TOUR, { pr: LINK, snapshot: SNAP, status: "off" });
  a.state.set(FINDINGS, { pr: LINK, snapshot: SNAP, status: "loading", request: "gone" });
  new Nav().init(undefined, a.cx);
  await a.wait();
  assert.equal(a.carries().length, 1);
  assert.deepEqual(a.state.get(FINDINGS).findings.map((f) => [f.id, f.status]), [["F-old", "stale"]]);
  new Nav().init(undefined, a.cx);
  await a.wait();
  assert.equal(a.carries().length, 1, "worked out once");
});

test("Mark invalid is kept, survives toggling and restarts, and the file list counts it out", async (t) => {
  const a = app(t);
  a.state.set(OPEN, pr);
  a.state.set(SNAPSHOT, snapshot);
  a.state.set(TAB, "files");
  a.state.set(FILE, { pr: LINK, snapshot: SNAP, path: "src/a.ts" });
  a.state.set(THREADS, { pr: LINK, snapshot: SNAP, status: "ready", threads: [] });
  a.state.set(FINDINGS, { pr: LINK, snapshot: SNAP, status: "ready", findings: [{ ...finding("F1", 11), status: "open" }, { ...finding("F2", 12, { severity: "orange" }), status: "open" }] });
  const page = new Page();
  page.init(undefined, a.cx);
  page.render(a.cx);
  await a.wait();
  page.render(a.cx);
  page.clicked(`${SNAP}\nsrc/a.ts\nfinding\nF1`, [], a.state.get(FILE), a.cx);
  assert.deepEqual(a.state.get(SUBJECT), { pr: LINK, snapshot: SNAP, path: "src/a.ts", kind: "finding", finding: "F1" });
  assert.ok(page.render(a.cx));
  assert.deepEqual(findingsIn(a.state.get(FINDINGS).findings, a.state.get(MARKS).marks, "src/a.ts"), { count: 2, worst: "red" });

  page.toggleMark(LINK, "F1", a.cx);
  await a.wait();
  assert.deepEqual(marksIn(a.files.get(STATE), LINK), { F1: "invalid" });
  assert.deepEqual(findingsIn(a.state.get(FINDINGS).findings, a.state.get(MARKS).marks, "src/a.ts"), { count: 1, worst: "orange" }, "the list's count leaves it out");

  // A restart, from the file alone.
  a.state.delete(MARKS);
  a.state.delete("review-mode.drafts");
  const again = new Page();
  again.init(undefined, a.cx);
  again.render(a.cx);
  await a.wait();
  assert.deepEqual(a.state.get(MARKS).marks, { F1: "invalid" });
  again.toggleMark(LINK, "F1", a.cx);
  await a.wait();
  again.toggleMark(LINK, "F1", a.cx);
  await a.wait();
  assert.deepEqual(marksIn(a.files.get(STATE), LINK), { F1: "invalid" }, "off and on again: still invalid");
});

test("an open finding on a line the diff doesn't show sits at the top of its file", () => {
  const rows = withMarkers(numbered(LINES), "src/a.ts", [], [], [{ ...finding("F-far", 29), status: "open", in_diff: false }, { ...finding("F1", 11), status: "open", in_diff: true }]);
  assert.deepEqual(rows.filter((r) => r.kind === "finding").map((r) => [r.finding.id, rows.indexOf(r)]), [["F-far", 0], ["F1", 5]]);
});

test("findings a full state file refuses to keep still show, with why", async (t) => {
  const full = JSON.stringify({ pr: LINK, snapshots: { [OLD]: { viewed: ["x".repeat((1 << 20) - 300)] } } });
  const a = app(t, { files: new Map([[STATE, full]]), carry: (given) => given });
  a.state.set(OPEN, pr);
  a.state.set(SNAPSHOT, snapshot);
  a.state.set(THREADS, { pr: LINK, snapshot: SNAP, status: "ready", threads: [] });
  a.state.set(TOUR, { pr: LINK, snapshot: SNAP, status: "ready", findings: [finding("F1", 11)] });
  new Nav().init(undefined, a.cx);
  await a.wait();
  assert.deepEqual(a.state.get(FINDINGS).findings.map((f) => f.id), ["F1"]);
  assert.match(a.state.get(FINDINGS).error, /1 MiB/);
});

test("an older findings run that finishes last doesn't overwrite the newer one's on disk", async (t) => {
  const kept = JSON.stringify({ pr: LINK, snapshots: { [OLD]: { at: 1, findings: [{ ...finding("F-old", 11), status: "open" }] } } });
  let release;
  const held = new Promise((done) => { release = done; });
  const a = app(t, { files: new Map([[STATE, kept]]), carry: (given) => given.map((f) => ({ ...f, status: "open" })) });
  const exec = globalThis.herdrStub.exec;
  let first = true;
  globalThis.herdrStub.exec = async (command, args) => {
    if (args[0] === "carry" && first) { first = false; await held; }
    return exec(command, args);
  };
  a.state.set(OPEN, pr);
  a.state.set(SNAPSHOT, snapshot);
  a.state.set(THREADS, { pr: LINK, snapshot: SNAP, status: "ready", threads: [] });
  const nav = new Nav();
  nav.init(undefined, a.cx);
  nav.findings(LINK, SNAP, null, a.cx); // tours on a click: the carried ones alone, held
  nav.findings(LINK, SNAP, { status: "ready", findings: [finding("F-new", 12)] }, a.cx); // then the tour
  await a.wait();
  release();
  await a.wait();
  assert.deepEqual(JSON.parse(a.files.get(STATE)).snapshots[SNAP].findings.map((f) => f.id), ["F-new", "F-old"]);
});

test("a mark saved for one pull request after another opened leaves the other's marks alone", async (t) => {
  const a = app(t);
  a.state.set(OPEN, pr);
  a.state.set(SNAPSHOT, snapshot);
  const page = new Page();
  page.init(undefined, a.cx);
  const write = globalThis.herdrStub.writeTextFile;
  let release;
  const held = new Promise((done) => { release = done; });
  globalThis.herdrStub.writeTextFile = async (...args) => { await held; return write(...args); };
  page.toggleMark(LINK, "F1", a.cx);
  const other = "https://github.com/example/app/pull/8";
  a.state.set(MARKS, { pr: other, marks: { F9: "invalid" } });
  release();
  await a.wait();
  assert.deepEqual(a.state.get(MARKS), { pr: other, marks: { F9: "invalid" } });
});

test("a line of a file named finding, thread or draft opens the comment box", async (t) => {
  for (const name of ["finding", "thread", "draft"]) {
    const a = app(t);
    a.state.set(OPEN, pr);
    a.state.set(SNAPSHOT, { ...snapshot, files: [{ ...snapshot.files[0], path: name }] });
    a.state.set(TAB, "files");
    a.state.set(FILE, { pr: LINK, snapshot: SNAP, path: name });
    a.state.set(THREADS, { pr: LINK, snapshot: SNAP, status: "ready", threads: [] });
    const page = new Page();
    page.init(undefined, a.cx);
    page.render(a.cx);
    await a.wait();
    page.render(a.cx);
    const rows = withMarkers(numbered(LINES), name, [], [], []);
    const at = rows.findIndex((r) => r.kind === "add");
    page.clicked(page.rowKey(SNAP, name, rows, at), rows, a.state.get(FILE), a.cx);
    assert.equal(a.state.get(SUBJECT)?.kind, "line", name);
  }
});

test("the Files list says when findings couldn't be kept", async (t) => {
  const a = app(t);
  a.state.set(OPEN, pr);
  a.state.set(SNAPSHOT, snapshot);
  a.state.set(TAB, "files");
  a.state.set(FINDINGS, { pr: LINK, snapshot: SNAP, status: "ready", findings: [{ ...finding("F1", 11), status: "open" }], error: "the review's state file would pass 1 MiB; findings not kept" });
  const nav = new Nav();
  nav.init(undefined, a.cx);
  assert.match(nav.filesStatus(), /findings not kept/);
});

test("an older run held at its write doesn't overwrite a newer run's findings when it retries", async (t) => {
  const kept = JSON.stringify({ pr: LINK, snapshots: { [OLD]: { at: 1, findings: [{ ...finding("F-old", 11), status: "open" }] } } });
  const a = app(t, { files: new Map([[STATE, kept]]), carry: (given) => given.map((f) => ({ ...f, status: "open" })) });
  const write = globalThis.herdrStub.writeTextFile;
  let release, first = true;
  const held = new Promise((done) => { release = done; });
  globalThis.herdrStub.writeTextFile = async (...args) => {
    if (first && !/\.svg$/.test(args[0])) { first = false; await held; }
    return write(...args);
  };
  a.state.set(OPEN, pr);
  a.state.set(SNAPSHOT, snapshot);
  a.state.set(THREADS, { pr: LINK, snapshot: SNAP, status: "ready", threads: [] });
  const nav = new Nav();
  nav.init(undefined, a.cx);
  nav.findings(LINK, SNAP, null, a.cx); // held at its first write
  await a.wait();
  nav.findings(LINK, SNAP, { status: "ready", findings: [finding("F-new", 12)] }, a.cx);
  await a.wait();
  release();
  await a.wait();
  assert.deepEqual(JSON.parse(a.files.get(STATE)).snapshots[SNAP].findings.map((f) => f.id), ["F-new", "F-old"]);
});

test("a finding outside the diff offers no comment on its line, which GitHub wouldn't take", (t) => {
  const a = app(t);
  a.state.set(OPEN, pr);
  a.state.set(SNAPSHOT, snapshot);
  const page = new Page();
  page.init(undefined, a.cx);
  assert.equal(page.commentable({ ...finding("F-far", 29), status: "open", in_diff: false }), false);
  assert.equal(page.commentable({ ...finding("F1", 11), status: "open", in_diff: true }), true);
  assert.equal(page.commentable({ ...finding("F2", 11), status: "stale" }), false);
});

test("an older run whose read comes late doesn't write over a newer run's findings", async (t) => {
  const kept = JSON.stringify({ pr: LINK, snapshots: { [OLD]: { at: 1, findings: [{ ...finding("F-old", 11), status: "open" }] } } });
  const a = app(t, { files: new Map([[STATE, kept]]), carry: (given) => given.map((f) => ({ ...f, status: "open" })) });
  const read = globalThis.herdrStub.readTextFile;
  let release, reads = 0;
  const held = new Promise((done) => { release = done; });
  globalThis.herdrStub.readTextFile = async (path) => {
    // Reads: the Viewed ticks at start, then the older run for carrying and
    // to save. Hold the last.
    if (path === STATE && ++reads === 3) await held;
    return read(path);
  };
  a.state.set(OPEN, pr);
  a.state.set(SNAPSHOT, snapshot);
  a.state.set(THREADS, { pr: LINK, snapshot: SNAP, status: "ready", threads: [] });
  const nav = new Nav();
  nav.init(undefined, a.cx);
  nav.findings(LINK, SNAP, null, a.cx); // its save's read is held
  await a.wait();
  nav.findings(LINK, SNAP, { status: "ready", findings: [finding("F-new", 12)] }, a.cx);
  await a.wait();
  assert.deepEqual(JSON.parse(a.files.get(STATE)).snapshots[SNAP].findings.map((f) => f.id), ["F-new", "F-old"], "the newer run saved");
  release();
  for (let i = 0; i < 5; i++) await a.wait(); // long enough for the older run to finish
  assert.deepEqual(JSON.parse(a.files.get(STATE)).snapshots[SNAP].findings.map((f) => f.id), ["F-new", "F-old"]);
});
