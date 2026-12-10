// node --test lib/herdr-app-mods/*.test.mjs
// Review mode's draft comments (docs/plans/active/2026-11-25-review-mode.md,
// step 9): the review threads shown read-only on their lines, line, range and
// reply comments kept as drafts in the pull request's state file with their
// snapshot, and nothing sent to GitHub.
import assert from "node:assert/strict";
import test from "node:test";
import { loadMod } from "./load.mjs";

const { default: Nav, OPEN, SNAPSHOT, FILE, TAB, THREADS, SUBJECT, withViewed, saveViewed, viewedIn } = await loadMod("review-nav");
const { default: Page, numbered, withMarkers, draftsIn, withDraft, saveDraft, statePath, MAX_STATE } = await loadMod("review-page");
const { reviewSteps } = await loadMod("review-side");
const DRAFTS = "review-mode.drafts";

const LINK = "https://github.com/example/app/pull/7";
const SNAP = `${"a".repeat(40)}:${"b".repeat(40)}:main`;
const OLD = `${"c".repeat(40)}:${"b".repeat(40)}:main`;
const STATE = statePath("/home", LINK);

// Two hunks of src/a.ts: lines 10-13 old, 10-14 new; then 40-41 old, 41-42 new.
const LINES = [
  "@@ -10,4 +10,5 @@ function a() {", " keep", "-old line", "+new line", "+added", " end",
  "@@ -40,2 +41,2 @@ function b() {", "-gone", "+here", " last",
];
const thread = (id, anchor, over = {}) => ({
  id, path: "src/a.ts", resolved: false, outdated: false, file: false, anchor, more_comments: 0,
  comments: [{ id: `${id}-1`, database_id: 1, author: "alice", body: "Why this?\nMore words.", created: "2026-12-01T10:00:00Z", url: "u", pending: false }],
  ...over,
});
const THREAD_ROWS = [
  thread("T-new", { side: "RIGHT", line: 11, start_line: null }),
  thread("T-old", { side: "LEFT", line: 11, start_line: null }),
  thread("T-gone", null, { outdated: true }),
];

test("threads and drafts sit under their lines, replies after their thread, the rest first", () => {
  const drafts = [
    { id: "d1", path: "src/a.ts", side: "RIGHT", line: 12, start_line: 11, thread: null, body: "Range" },
    { id: "d2", path: "src/a.ts", side: null, line: null, start_line: null, thread: "T-new", body: "Reply" },
    { id: "d3", path: "src/b.ts", side: "RIGHT", line: 11, start_line: null, thread: null, body: "Other file" },
    { id: "d4", path: "src/a.ts", side: null, line: null, start_line: null, thread: "T-deleted", body: "Reply to a thread no longer there" },
  ];
  const rows = withMarkers(numbered(LINES), "src/a.ts", THREAD_ROWS, drafts);
  const shape = rows.map((r) => r.kind === "thread" ? `thread ${r.thread.id}` : r.kind === "draft" ? `draft ${r.draft.id}`
    : `${r.kind} ${r.old ?? "-"}/${r.new ?? "-"} h${r.hunk}`);
  assert.deepEqual(shape, [
    "thread T-gone", "draft d4",
    "hunk -/- h0", "same 10/10 h0", "del 11/- h0", "thread T-old",
    "add -/11 h0", "thread T-new", "draft d2", "add -/12 h0", "draft d1", "same 12/13 h0",
    "hunk -/- h1", "del 40/- h1", "add -/41 h1", "same 41/42 h1",
  ]);
});

test("drafts are kept per snapshot, with everything else in the state file", () => {
  const before = JSON.stringify({ pr: LINK, later: 1, snapshots: { [SNAP]: { viewed: ["src/a.ts"] }, [OLD]: { drafts: [{ id: "x", body: "old" }] } } });
  const a = { id: "a", path: "src/a.ts", side: "RIGHT", line: 11, start_line: null, thread: null, body: "One" };
  let text = withDraft(before, LINK, SNAP, { put: a });
  text = withDraft(text, LINK, SNAP, { put: { ...a, id: "b", body: "Two" } });
  text = withDraft(text, LINK, SNAP, { put: { ...a, body: "One, edited" } });
  assert.deepEqual(draftsIn(text, LINK, SNAP).map((d) => [d.id, d.body]), [["a", "One, edited"], ["b", "Two"]], "edited in place");
  assert.deepEqual(draftsIn(withDraft(text, LINK, SNAP, { remove: "a" }), LINK, SNAP).map((d) => d.id), ["b"]);
  assert.deepEqual(viewedIn(text, LINK, SNAP), ["src/a.ts"]);
  assert.deepEqual(draftsIn(text, LINK, OLD).map((d) => d.body), ["old"]);
  assert.equal(JSON.parse(text).later, 1);
  assert.throws(() => withDraft(JSON.stringify({ pr: "https://github.com/example/app/pull/8" }), LINK, SNAP, { put: a }), /another pull request/);
});

// A disk that refuses a write whose expected text is out of date, as
// writeTextFile does; `racer` writes once, just before the first write.
function disk(text = null, racer = null) {
  const d = { text, writes: 0 };
  d.read = async () => d.text;
  d.write = async (_path, next, expected) => {
    if (racer) { const r = racer; racer = null; d.text = await r(d.text); }
    if (expected !== d.text) throw new Error("stale snapshot");
    d.text = next;
    d.writes += 1;
  };
  return d;
}

test("two views saving at once keep both edits: a stale save re-applies only its own", async () => {
  const mine = { id: "mine", path: "src/a.ts", side: "RIGHT", line: 11, start_line: null, thread: null, body: "Mine" };
  const theirs = { ...mine, id: "theirs", body: "Theirs" };
  const d = disk(null, (t) => withDraft(t, LINK, SNAP, { put: theirs }));
  await saveDraft(d, "/home", LINK, SNAP, { put: mine });
  assert.deepEqual(draftsIn(d.text, LINK, SNAP).map((x) => x.id).sort(), ["mine", "theirs"]);

  // A Viewed tick from the list's mod racing a draft.
  const e = disk(null, (t) => withViewed(t, LINK, SNAP, "src/a.ts", true));
  await saveDraft(e, "/home", LINK, SNAP, { put: mine });
  assert.deepEqual([draftsIn(e.text, LINK, SNAP).map((x) => x.id), viewedIn(e.text, LINK, SNAP)], [["mine"], ["src/a.ts"]]);
  const f = disk(null, (t) => withDraft(t, LINK, SNAP, { put: theirs }));
  await saveViewed(f, "/home", LINK, SNAP, "src/a.ts", true);
  assert.deepEqual([draftsIn(f.text, LINK, SNAP).map((x) => x.id), viewedIn(f.text, LINK, SNAP)], [["theirs"], ["src/a.ts"]]);
});

test("a draft that would take the state file past 1 MiB is not saved", async () => {
  const d = disk(JSON.stringify({ pr: LINK, snapshots: { [SNAP]: { viewed: ["x".repeat(MAX_STATE - 300)] } } }));
  const before = d.text;
  await assert.rejects(saveDraft(d, "/home", LINK, SNAP, { put: { id: "a", path: "a", side: "RIGHT", line: 1, start_line: null, thread: null, body: "y".repeat(400) } }), /1 MiB/);
  assert.equal(d.text, before);
});

// The app for one test: shared state, files, exec (review-analyse's diff and
// threads answered), and timers run when the test says.
function app(t, files = new Map()) {
  const state = new Map();
  const calls = [];
  const timers = [];
  globalThis.herdrStub = {
    shared: (k) => state.get(k),
    setShared: (k, v) => state.set(k, v),
    window: () => ({ visible: true }),
    exec: async (command, args) => {
      calls.push([command, ...args]);
      if (command.endsWith("review-analyse") && args[0] === "diff") return { code: 0, stdout: JSON.stringify({ path: args.at(-1), from: 0, lines: LINES, more: false, too_large: false }), stderr: "" };
      if (command.endsWith("review-analyse") && args[0] === "snapshot") return { code: 0, stdout: JSON.stringify({ ...snapshot, status: undefined }), stderr: "" };
      if (command.endsWith("review-analyse") && args[0] === "threads") return { code: 0, stdout: JSON.stringify({ pr: args[1], snapshot: args[2], threads: THREAD_ROWS, more: 0 }), stderr: "" };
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
  const cx = { notify() {}, spawn: (task) => task(cx), timer: { every() {}, after: (_ms, fn) => timers.push(fn) }, focus_handle: () => ({ focus() {} }) };
  const tick = async () => { for (let i = 0; i < 20; i++) await new Promise((done) => setImmediate(done)); };
  const wait = async () => { await tick(); while (timers.length) timers.shift()(cx); await tick(); };
  return { state, calls, files, cx, wait };
}

const pr = { id: "PR7", number: 7, url: LINK, title: "Seven", repo: "example/app", author: "sam", base: "main", head: "b", draft: false, body: "", files: 1, checks: { total: 0 }, labels: [], reviewers: [], chip: "review" };
const snapshot = { pr: LINK, status: "ready", snapshot: SNAP, head: "a".repeat(40), merge_base: "b".repeat(40), base: "main", changed_files: 1, additions: 3, deletions: 2,
  files: [{ path: "src/a.ts", old_path: null, status: "modified", additions: 3, deletions: 2, binary: false, too_large: false }] };

// Review mode on src/a.ts's diff: the page rendered once, its diff and
// drafts loaded, the threads in.
async function filesView(t, files) {
  const a = app(t, files);
  a.state.set(OPEN, pr);
  a.state.set(SNAPSHOT, snapshot);
  a.state.set(TAB, "files");
  a.state.set(FILE, { pr: LINK, snapshot: SNAP, path: "src/a.ts" });
  a.state.set(THREADS, { pr: LINK, snapshot: SNAP, status: "ready", threads: THREAD_ROWS });
  const page = new Page();
  page.init(undefined, a.cx);
  page.render(a.cx);
  await a.wait();
  page.render(a.cx);
  return { ...a, page };
}
const rowsOf = (state) => withMarkers(numbered(LINES), "src/a.ts", THREAD_ROWS, state.get(DRAFTS)?.drafts ?? []);
const keyOf = (state, find) => `${SNAP}\nsrc/a.ts\n${rowsOf(state).findIndex(find)}`;

test("a comment on a line and a reply to a thread are drafts in the state file, and come back after C-a p twice", async (t) => {
  const { state, files, cx, wait, page, calls } = await filesView(t);
  assert.deepEqual(state.get(DRAFTS), { pr: LINK, snapshot: SNAP, drafts: [] });

  // Click the added line 12, type.
  page.clicked(keyOf(state, (r) => r.kind === "add" && r.new === 12), rowsOf(state), state.get(FILE), cx);
  assert.deepEqual(state.get(SUBJECT), { pr: LINK, snapshot: SNAP, path: "src/a.ts", kind: "line", side: "RIGHT", line: 12, start_line: null });
  assert.equal(page.text.focused, true);
  page.text.type("Should this be async?", cx);
  await wait();

  // Click T-old's marker and reply.
  page.clicked(`${SNAP}\nsrc/a.ts\nthread\nT-old`, rowsOf(state), state.get(FILE), cx);
  assert.deepEqual(state.get(SUBJECT), { pr: LINK, snapshot: SNAP, path: "src/a.ts", kind: "thread", thread: "T-old" });
  assert.equal(page.text.value(), "", "a new reply starts empty");
  page.text.type("Because of the old API.", cx);
  await wait();

  const saved = draftsIn(files.get(STATE), LINK, SNAP);
  assert.deepEqual(saved.map((d) => [d.path, d.side, d.line, d.start_line, d.thread, d.body]), [
    ["src/a.ts", "RIGHT", 12, null, null, "Should this be async?"],
    ["src/a.ts", null, null, null, "T-old", "Because of the old API."],
  ]);
  assert.deepEqual(state.get(DRAFTS).drafts, saved);
  // On screen: the comment under line 12, the reply under T-old.
  const shape = rowsOf(state).map((r) => r.kind === "draft" ? `draft ${r.draft.body}` : r.kind === "thread" ? `thread ${r.thread.id}` : `${r.kind} ${r.new ?? r.old}`);
  assert.equal(shape[shape.indexOf("add 12") + 1], "draft Should this be async?");
  assert.equal(shape[shape.indexOf("thread T-old") + 1], "draft Because of the old API.");

  // C-a p twice: each switch starts the mods again, from shared state.
  for (let i = 0; i < 2; i++) {
    const again = new Page();
    again.init(undefined, cx);
    again.render(cx);
    await wait();
    assert.equal(again.text.value(), "Because of the old API.", "the panel reopens on the reply");
  }
  // And from the file alone, as after the app restarts.
  state.delete(DRAFTS);
  state.set(SUBJECT, { pr: LINK, snapshot: SNAP, path: "src/a.ts", kind: "line", side: "RIGHT", line: 12, start_line: null });
  const fresh = new Page();
  fresh.init(undefined, cx);
  fresh.render(cx);
  await wait();
  assert.equal(fresh.text.value(), "Should this be async?", "the panel reopens on the line's comment");

  // Nothing went to GitHub: the page only read the diff.
  assert.ok(calls.every(([c, a]) => c.endsWith("review-analyse") && a === "diff"), JSON.stringify(calls));
});

test("Shift-click makes a range in the same hunk and moves the typed comment to it; another hunk starts afresh", async (t) => {
  const { state, files, cx, wait, page } = await filesView(t);
  const click = (find) => page.clicked(keyOf(state, find), rowsOf(state), state.get(FILE), cx);
  click((r) => r.kind === "same" && r.new === 13);
  page.text.type("These three lines", cx);
  await wait();
  page.shift = true;
  click((r) => r.kind === "add" && r.new === 11);
  await wait();
  assert.deepEqual(state.get(SUBJECT), { pr: LINK, snapshot: SNAP, path: "src/a.ts", kind: "line", side: "RIGHT", line: 13, start_line: 11 });
  assert.equal(page.text.value(), "These three lines");
  assert.deepEqual(draftsIn(files.get(STATE), LINK, SNAP).map((d) => [d.line, d.start_line, d.body]), [[13, 11, "These three lines"]], "moved, not copied");

  click((r) => r.kind === "add" && r.new === 41);
  assert.deepEqual(state.get(SUBJECT), { pr: LINK, snapshot: SNAP, path: "src/a.ts", kind: "line", side: "RIGHT", line: 41, start_line: null }, "no range across hunks");
  assert.equal(page.text.value(), "");
  page.shift = false;
  click((r) => r.kind === "del" && r.old === 40);
  assert.equal(state.get(SUBJECT).side, "LEFT");
});

test("emptying the box or Delete draft removes the draft", async (t) => {
  const { state, files, cx, wait, page } = await filesView(t);
  page.clicked(keyOf(state, (r) => r.kind === "add" && r.new === 12), rowsOf(state), state.get(FILE), cx);
  page.text.type("First", cx);
  await wait();
  page.text.type("", cx);
  await wait();
  assert.deepEqual(draftsIn(files.get(STATE), LINK, SNAP), []);
  page.text.type("Second", cx);
  await wait();
  page.discard(cx);
  await wait();
  assert.deepEqual(draftsIn(files.get(STATE), LINK, SNAP), []);
  assert.equal(page.text.value(), "");
});

test("the list's mod reads the threads once the snapshot is in, and again after a restart while they load", async (t) => {
  const { state, calls, cx, wait } = app(t);
  const opener = new Nav();
  opener.init(undefined, cx);
  opener.open(pr, cx);
  await wait();
  assert.deepEqual(calls.filter(([, a]) => a === "threads").map((c) => c.slice(2)), [[LINK, SNAP]], "read once the snapshot is in");
  assert.equal(state.get(THREADS).threads.length, 3);
  calls.length = 0;

  const nav = new Nav();
  state.set(OPEN, pr);
  state.set(SNAPSHOT, snapshot);
  state.set(THREADS, { pr: LINK, snapshot: SNAP, status: "loading", request: "gone" });
  nav.init(undefined, cx);
  await wait();
  assert.deepEqual(calls.filter(([, a]) => a === "threads").map((c) => c.slice(2)), [[LINK, SNAP]]);
  assert.equal(state.get(THREADS).status, "ready");
  new Nav().init(undefined, cx);
  await wait();
  assert.equal(calls.filter(([, a]) => a === "threads").length, 1, "read threads are not read again");
  // Reads only: nothing it runs writes to GitHub.
  for (const [command, ...args] of calls) {
    const text = args.join(" ");
    assert.ok(command.endsWith("review-analyse") ? ["threads", "tour", "snapshot", "diff"].includes(args[0]) : !/mutation|-X (POST|PATCH|PUT|DELETE)| pr (review|comment|merge)/.test(text), text);
  }
});

test("the checklist counts the drafts, not posted", () => {
  assert.equal(reviewSteps({ tab: "files", files: [], viewed: [], drafts: 2 }).steps[3].sub, "2 drafts, not posted · posting comes later");
  assert.equal(reviewSteps({ tab: "files", files: [], viewed: [] }).steps[3].sub, "Not available yet");
});

test("closing the panel gives the keyboard back to the list, after its render (the app refuses focus during one)", async (t) => {
  const { state, cx, wait } = app(t);
  let rendering = false, focused = 0;
  const navCx = { ...cx, focus_handle: () => ({ focus() { if (rendering) throw new Error("FocusHandle.focus() cannot run during render or layout"); focused += 1; } }) };
  state.set(OPEN, pr);
  state.set(SNAPSHOT, snapshot);
  state.set(THREADS, { pr: LINK, snapshot: SNAP, status: "ready", threads: [] });
  state.set(TAB, "files");
  const nav = new Nav();
  nav.init(undefined, navCx);
  const render = () => { rendering = true; try { nav.render(navCx); } finally { rendering = false; } };
  state.set(SUBJECT, { pr: LINK, snapshot: SNAP, path: "src/a.ts", kind: "line", side: "RIGHT", line: 12, start_line: null });
  render();
  const before = focused;
  state.set(SUBJECT, null);
  render();
  await wait();
  assert.equal(focused, before + 1);
});

test("clicking the line you are typing on, or another line and back before the save, keeps the text and one draft", async (t) => {
  const { state, files, cx, wait, page } = await filesView(t);
  const click = (find) => page.clicked(keyOf(state, find), rowsOf(state), state.get(FILE), cx);
  click((r) => r.kind === "add" && r.new === 12);
  page.text.type("Half a thought", cx);
  click((r) => r.kind === "add" && r.new === 12);
  assert.equal(page.text.value(), "Half a thought");
  click((r) => r.kind === "same" && r.new === 13);
  click((r) => r.kind === "add" && r.new === 12);
  assert.equal(page.text.value(), "Half a thought");
  page.text.type("Half a thought, finished", cx);
  await wait();
  assert.deepEqual(draftsIn(files.get(STATE), LINK, SNAP).map((d) => [d.line, d.body]), [[12, "Half a thought, finished"]]);
});

const clickLine = ({ page, state, cx }, n) => page.clicked(keyOf(state, (r) => r.kind !== "del" && r.new === n && ["add", "same"].includes(r.kind)), rowsOf(state), state.get(FILE), cx);

test("after Close, a click on the same line opens the panel on its draft again", async (t) => {
  const a = await filesView(t);
  clickLine(a, 12);
  a.page.text.type("Should this be async?", a.cx);
  await a.wait();
  const subject = a.state.get(SUBJECT);
  a.page.closePanel(a.cx);
  assert.equal(a.state.get(SUBJECT), null);
  clickLine(a, 12);
  assert.deepEqual(a.state.get(SUBJECT), subject);
  assert.equal(a.page.text.value(), "Should this be async?");
});

test("a save that comes back before a later one doesn't hide the later draft", async (t) => {
  const a = await filesView(t);
  const write = globalThis.herdrStub.writeTextFile;
  const held = [];
  globalThis.herdrStub.writeTextFile = (...args) => (args[0] === STATE ? new Promise((done) => held.push(() => done(write(...args)))) : write(...args));
  const until = async (n) => { while (held.length < n) await new Promise((done) => setImmediate(done)); };
  clickLine(a, 12);
  a.page.text.type("Should this be async?", a.cx);
  clickLine(a, 13);
  a.page.text.type("This needs a test", a.cx);
  clickLine(a, 11);
  await until(1);
  held[0](); // line 12's save comes back; line 13's is writing
  await until(2);
  clickLine(a, 13);
  assert.equal(a.page.text.value(), "This needs a test");
  held[1]();
  await a.wait();
  assert.deepEqual(draftsIn(a.files.get(STATE), LINK, SNAP).map((d) => [d.line, d.body]), [[12, "Should this be async?"], [13, "This needs a test"]]);
});

test("a draft the state file refused is not kept on screen as saved", async (t) => {
  const full = JSON.stringify({ pr: LINK, snapshots: { [OLD]: { viewed: ["x".repeat(MAX_STATE - 200)] } } }, null, 1);
  const a = await filesView(t, new Map([[STATE, full]]));
  clickLine(a, 12);
  a.page.text.type("Could we add a timeout test here?", a.cx);
  await a.wait();
  assert.match(a.page.saveError, /1 MiB/);
  assert.equal(a.files.get(STATE), full);
  assert.deepEqual(a.state.get(DRAFTS).drafts, [], "what a restarted page would show as saved");
  assert.equal(a.page.text.value(), "Could we add a timeout test here?", "the words stay in the box");
});

test("Shift-clicking onto a range that already has a draft opens that draft, and leaves the box's draft where it was", async (t) => {
  const a = await filesView(t);
  clickLine(a, 11);
  a.page.shift = true;
  clickLine(a, 13);
  a.page.shift = false;
  a.page.text.type("About lines 11 to 13", a.cx);
  await a.wait();
  clickLine(a, 11);
  a.page.text.type("About line 11 alone", a.cx);
  await a.wait();
  a.page.shift = true;
  clickLine(a, 13);
  await a.wait();
  assert.equal(a.page.text.value(), "About lines 11 to 13");
  assert.deepEqual(draftsIn(a.files.get(STATE), LINK, SNAP).map((d) => [d.start_line, d.line, d.body]), [[11, 13, "About lines 11 to 13"], [null, 11, "About line 11 alone"]]);
});
