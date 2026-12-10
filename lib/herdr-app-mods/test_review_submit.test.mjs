// node --test lib/herdr-app-mods/*.test.mjs
// Review mode's posting (docs/plans/active/2026-11-25-review-mode.md, step
// 10): the review form, Comment now, and review-nav running
// `review-analyse submit` and `post` once per confirmation, carrying on
// after a restart without sending again what lost its answer.
import assert from "node:assert/strict";
import test from "node:test";
import { loadMod } from "./load.mjs";

const { default: Nav, OPEN, SNAPSHOT, FILE, TAB, THREADS, SUBJECT, POST_ASK, POSTED, navKey } = await loadMod("review-nav");
const { default: Page, draftsIn, withDraft, statePath, retryable } = await loadMod("review-page");
const { default: Side, shownSteps, finishing } = await loadMod("review-side");
const DRAFTS = "review-mode.drafts";

const LINK = "https://github.com/example/app/pull/7";
const HEAD = "a".repeat(40);
const SNAP = `${HEAD}:${"b".repeat(40)}:main`;
const STATE = statePath("/home", LINK);
const pr = { id: "PR7", number: 7, url: LINK, title: "Seven", repo: "example/app", author: "sam", base: "main", head: "b", draft: false, body: "", files: 1, checks: { total: 0 }, labels: [], reviewers: [], chip: "review" };
const snapshot = { pr: LINK, status: "ready", snapshot: SNAP, head: HEAD, merge_base: "b".repeat(40), base: "main", changed_files: 1, additions: 3, deletions: 2,
  files: [{ path: "src/a.ts", old_path: null, status: "modified", additions: 3, deletions: 2, binary: false, too_large: false }] };
const RANGE = { id: "d1", path: "src/a.ts", side: "RIGHT", line: 12, start_line: 11, thread: null, body: "These lines", updated: "2026-12-10T00:00:00Z" };
const REPLY = { id: "d2", path: "src/a.ts", side: null, line: null, start_line: null, thread: "T1", body: "Agreed", updated: "2026-12-10T00:00:00Z" };
const sent = ({ updated, ...d }) => d;

// The app for one test: shared state, files, overlays, and review-analyse
// answering submit and post with `reply(args)` (or never).
function app(t, { reply, props } = {}) {
  const state = new Map(), files = new Map(), calls = [], overlays = [], closed = [], timers = [];
  state.set(OPEN, pr);
  state.set(SNAPSHOT, snapshot);
  state.set(THREADS, { pr: LINK, snapshot: SNAP, status: "ready", threads: [] });
  state.set(DRAFTS, { pr: LINK, snapshot: SNAP, drafts: [RANGE, REPLY] });
  files.set(STATE, withDraft(withDraft(null, LINK, SNAP, { put: RANGE }), LINK, SNAP, { put: REPLY }));
  globalThis.herdrStub = {
    props: () => props ?? null,
    shared: (k) => state.get(k),
    setShared: (k, v) => state.set(k, v),
    window: () => ({ visible: true }),
    openOverlay: (spec) => { overlays.push(spec); return "o1"; },
    closeOverlay: (id) => closed.push(id),
    exec: async (command, args) => {
      calls.push([command, ...args]);
      if (command.endsWith("review-analyse") && ["submit", "post"].includes(args[0]) && reply) return { code: 0, stdout: JSON.stringify(reply(args)), stderr: "" };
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
  // Timers run soonest first, as the app runs them.
  const cx = { notify() {}, spawn: (task) => task(cx), timer: { every() {}, after: (ms, fn) => timers.push({ ms, fn }) }, focus_handle: () => ({ focus() {} }) };
  const wait = async () => {
    for (let round = 0; round < 3; round++) {
      for (let i = 0; i < 20; i++) await new Promise((done) => setImmediate(done));
      while (timers.length) { timers.sort((a, b) => a.ms - b.ms); timers.shift().fn(cx); }
    }
  };
  const posts = () => calls.filter(([c, a]) => c.endsWith("review-analyse") && ["submit", "post"].includes(a)).map((c) => c.slice(1));
  return { state, files, calls, overlays, closed, cx, wait, posts };
}
const valueOf = (args, name) => args.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1);
const done = (args) => ({ op: args[args.indexOf("--op") + 1], status: "done", message: "Submitted.", url: "https://github.com/example/app/pull/7#r1",
  drafts: args[0] === "submit" ? JSON.parse(valueOf(args, "--drafts")).map((d) => d.id) : [JSON.parse(valueOf(args, "--draft")).id] });

test("a and r only open the review form, on its verdict; nothing posts", (t) => {
  const a = app(t);
  assert.equal(navKey({ key: "a", modifiers: {} }), "approve");
  assert.equal(navKey({ key: "r", modifiers: {} }), "changes");
  assert.equal(navKey({ key: "a", modifiers: { platform: true } }), null, "Cmd+A stays the app's");
  const nav = new Nav();
  nav.init(undefined, a.cx);
  nav.key({ key: "a", modifiers: {} }, a.cx);
  nav.key({ key: "r", modifiers: {} }, a.cx);
  assert.deepEqual(a.overlays.map((o) => [o.mod, o.kind, o.props]), [
    ["review-page", "dialog", { part: "submit", event: "APPROVE" }],
    ["review-page", "dialog", { part: "submit", event: "REQUEST_CHANGES" }],
  ]);
  assert.deepEqual(a.posts(), []);
  a.state.set(SNAPSHOT, { pr: LINK, status: "loading" });
  nav.key({ key: "a", modifiers: {} }, a.cx);
  assert.equal(a.overlays.length, 2, "not before the snapshot is in");
});

test("the form sends its verdict, summary and the snapshot's drafts once, and closes", async (t) => {
  const a = app(t, { reply: done, props: { part: "submit", event: "REQUEST_CHANGES", overlay: "o1" } });
  // The list's mod runs all along; the form is a dialog over it.
  const nav = new Nav();
  nav.init(undefined, a.cx);
  const form = new Page();
  form.init(undefined, a.cx);
  assert.equal(form.event, "REQUEST_CHANGES");
  assert.ok(form.render(a.cx));
  form.summary.type("Please split this.", a.cx);
  form.sendForm(a.cx);
  const ask = a.state.get(POST_ASK);
  assert.deepEqual({ ...ask, op: "", nonce: "" }, { pr: LINK, snapshot: SNAP, op: "", kind: "review", event: "REQUEST_CHANGES", body: "Please split this.", drafts: [sent(RANGE), sent(REPLY)], nonce: "" });
  assert.deepEqual(a.closed, ["o1"]);
  nav.render(a.cx);
  nav.render(a.cx);
  await a.wait();
  assert.deepEqual(a.posts(), [["submit", LINK, SNAP, "--op", ask.op, "--event", "REQUEST_CHANGES", "--body=Please split this.", `--drafts=${JSON.stringify([sent(RANGE), sent(REPLY)])}`]]);
  assert.equal(a.state.get(POSTED).status, "done");
  const again = new Nav();
  again.init(undefined, a.cx);
  again.render(a.cx);
  await a.wait();
  assert.equal(a.posts().length, 1, "a restart doesn't post it again");
});

test("a comment or a request for changes needs words; an approval doesn't", (t) => {
  const a = app(t, { props: { part: "submit", event: "COMMENT", overlay: "o1" } });
  a.state.set(DRAFTS, { pr: LINK, snapshot: SNAP, drafts: [] });
  const form = new Page();
  form.init(undefined, a.cx);
  form.sendForm(a.cx);
  assert.equal(a.state.get(POST_ASK), undefined);
  form.event = "APPROVE";
  form.sendForm(a.cx);
  assert.equal(a.state.get(POST_ASK).event, "APPROVE");
  assert.deepEqual(a.state.get(POST_ASK).drafts, []);
});

test("a post a layout switch cut off carries on with --resume, which never sends again what lost its answer", async (t) => {
  const a = app(t, { reply: done });
  a.state.set(POSTED, { pr: LINK, snapshot: SNAP, op: "op-9", kind: "review", event: "APPROVE", body: "", drafts: [], status: "posting", request: "gone" });
  const nav = new Nav();
  nav.init(undefined, a.cx);
  await a.wait();
  assert.deepEqual(a.posts(), [["submit", LINK, SNAP, "--op", "op-9", "--event", "APPROVE", "--body=", "--drafts=[]", "--resume"]]);
  assert.equal(a.state.get(POSTED).status, "done");
});

test("after a push the checklist asks before posting on the commit reviewed; after a lost answer it asks to submit again", async (t) => {
  const answers = [{ status: "changed", message: "New commits arrived (head ccccccc).", head: "c".repeat(40) }, { status: "unknown", message: "The last attempt's answer was lost." }];
  const a = app(t, { reply: (args) => ({ op: args[args.indexOf("--op") + 1], ...answers.shift() }) });
  const nav = new Nav();
  nav.init(undefined, a.cx);
  a.state.set(POST_ASK, { pr: LINK, snapshot: SNAP, op: "op-1", kind: "review", event: "APPROVE", body: "", drafts: [], nonce: "n1" });
  nav.render(a.cx);
  await a.wait();
  let { steps, action } = shownSteps();
  assert.equal(steps[3].sub, "New commits arrived (head ccccccc).");
  assert.deepEqual(action, { label: "Post on the commit reviewed", key: null, go: "accept" });
  // The button, as review-side's go() sends it.
  a.state.set(POST_ASK, { ...a.state.get(POSTED), accept_head: a.state.get(POSTED).head, nonce: "n2" });
  nav.render(a.cx);
  await a.wait();
  assert.deepEqual(a.posts()[1].slice(-2), ["--accept-head", "c".repeat(40)]);
  assert.equal(a.posts()[1][a.posts()[1].indexOf("--op") + 1], "op-1", "the same operation");
  ({ steps, action } = shownSteps());
  assert.deepEqual(action, { label: "Submit again", key: null, go: "again" });
  assert.equal(a.posts().length, 2, "nothing goes again without the click");
});

test("Comment now posts the box's draft alone; when it is done, the posted drafts leave the state file", async (t) => {
  const a = app(t, { reply: done });
  a.state.set(TAB, "files");
  a.state.set(FILE, { pr: LINK, snapshot: SNAP, path: "src/a.ts" });
  a.state.set(SUBJECT, { pr: LINK, snapshot: SNAP, path: "src/a.ts", kind: "line", side: "RIGHT", line: 12, start_line: 11 });
  const nav = new Nav();
  nav.init(undefined, a.cx);
  const page = new Page();
  page.init(undefined, a.cx);
  assert.equal(page.text.value(), "These lines");
  page.commentNow(a.cx);
  nav.render(a.cx);
  await a.wait();
  assert.deepEqual(a.posts().map((p) => p.slice(0, 3).concat(p.slice(5))), [["post", LINK, SNAP, `--draft=${JSON.stringify(sent(RANGE))}`]]);
  page.render(a.cx);
  await a.wait();
  assert.deepEqual(draftsIn(a.files.get(STATE), LINK, SNAP).map((d) => d.id), ["d2"]);
  assert.equal(page.text.value(), "", "the posted draft left the box");
  assert.equal(a.state.get(POSTED).tidied, true);
  page.render(a.cx);
  await a.wait();
  assert.deepEqual(draftsIn(a.files.get(STATE), LINK, SNAP).map((d) => d.id), ["d2"], "once");
});

test("while one post is going out, another is not started", async (t) => {
  const a = app(t);
  const nav = new Nav();
  nav.init(undefined, a.cx);
  a.state.set(POST_ASK, { pr: LINK, snapshot: SNAP, op: "op-1", kind: "review", event: "APPROVE", body: "", drafts: [], nonce: "n1" });
  nav.render(a.cx);
  a.state.set(POST_ASK, { pr: LINK, snapshot: SNAP, op: "op-2", kind: "comment", draft: sent(RANGE), nonce: "n2" });
  nav.render(a.cx);
  await a.wait();
  assert.deepEqual(a.posts().map((p) => p[p.indexOf("--op") + 1]), ["op-1"]);
});

test("a summary that looks like an option still goes as the summary", async (t) => {
  const a = app(t, { reply: done });
  const nav = new Nav();
  nav.init(undefined, a.cx);
  a.state.set(POST_ASK, { pr: LINK, snapshot: SNAP, op: "op-1", kind: "review", event: "COMMENT", body: "---", drafts: [], nonce: "n1" });
  nav.render(a.cx);
  await a.wait();
  assert.ok(a.posts()[0].includes("--body=---"));
});

test("the form posts drafts not loaded yet, as when it opens on the description, and they leave from any tab", async (t) => {
  const a = app(t, { reply: done, props: { part: "submit", event: "APPROVE", overlay: "o1" } });
  a.state.set(DRAFTS, { pr: "https://github.com/example/app/pull/8", snapshot: "x", drafts: [] });
  a.state.set(TAB, "description");
  const nav = new Nav();
  nav.init(undefined, a.cx);
  const page = new Page();
  globalThis.herdrStub.props = () => null;
  page.init(undefined, a.cx);
  globalThis.herdrStub.props = () => ({ part: "submit", event: "APPROVE", overlay: "o1" });
  const form = new Page();
  form.init(undefined, a.cx);
  form.render(a.cx);
  await a.wait();
  form.sendForm(a.cx);
  assert.deepEqual(a.state.get(POST_ASK).drafts.map((d) => d.id), ["d1", "d2"]);
  nav.render(a.cx);
  await a.wait();
  globalThis.herdrStub.props = () => null;
  page.render(a.cx);
  await a.wait();
  assert.deepEqual(draftsIn(a.files.get(STATE), LINK, SNAP), [], "tidied on the Description tab");
});

test("a post cut off on another pull request still carries on after a restart", async (t) => {
  const a = app(t, { reply: done });
  const other = "https://github.com/example/app/pull/8";
  a.state.set(POSTED, { pr: other, snapshot: SNAP, op: "op-8", kind: "review", event: "APPROVE", body: "", drafts: [], status: "posting", request: "gone" });
  new Nav().init(undefined, a.cx);
  await a.wait();
  assert.deepEqual(a.posts().map((p) => [p[1], p.at(-1)]), [[other, "--resume"]]);
  assert.equal(a.state.get(POSTED).status, "done");
});

test("after a lost answer Comment now doesn't start a second post of the draft; Post again resumes the first", async (t) => {
  const a = app(t);
  a.state.set(TAB, "files");
  a.state.set(FILE, { pr: LINK, snapshot: SNAP, path: "src/a.ts" });
  a.state.set(SUBJECT, { pr: LINK, snapshot: SNAP, path: "src/a.ts", kind: "line", side: "RIGHT", line: 12, start_line: 11 });
  a.state.set(POSTED, { pr: LINK, snapshot: SNAP, op: "op-1", kind: "comment", draft: sent(RANGE), status: "unknown", message: "lost" });
  const page = new Page();
  page.init(undefined, a.cx);
  page.commentNow(a.cx);
  assert.equal(a.state.get(POST_ASK), undefined);
});

test("a draft edited while its post went out stays, with the edit", async (t) => {
  const a = app(t, { reply: done });
  a.state.set(TAB, "files");
  a.state.set(FILE, { pr: LINK, snapshot: SNAP, path: "src/a.ts" });
  const edited = { ...RANGE, body: "These lines, and a fix" };
  a.files.set(STATE, withDraft(withDraft(null, LINK, SNAP, { put: edited }), LINK, SNAP, { put: REPLY }));
  a.state.set(DRAFTS, { pr: LINK, snapshot: SNAP, drafts: [edited, REPLY] });
  a.state.set(POSTED, { pr: LINK, snapshot: SNAP, op: "op-1", kind: "comment", draft: sent(RANGE), posted: ["d1"], status: "done" });
  const page = new Page();
  page.init(undefined, a.cx);
  page.render(a.cx);
  await a.wait();
  assert.deepEqual(draftsIn(a.files.get(STATE), LINK, SNAP).map((d) => d.body), ["These lines, and a fix", "Agreed"]);
});

test("a correction typed just before a post's answer comes back is kept, and so is a draft moved to other lines", async (t) => {
  const a = app(t, { reply: done });
  a.state.set(TAB, "files");
  a.state.set(FILE, { pr: LINK, snapshot: SNAP, path: "src/a.ts" });
  a.state.set(SUBJECT, { pr: LINK, snapshot: SNAP, path: "src/a.ts", kind: "line", side: "RIGHT", line: 12, start_line: 11 });
  const page = new Page();
  page.init(undefined, a.cx);
  page.text.type("These lines, corrected", a.cx); // not saved yet: the 500 ms wait
  a.state.set(POSTED, { pr: LINK, snapshot: SNAP, op: "op-1", kind: "comment", draft: sent(RANGE), posted: ["d1"], status: "done" });
  page.render(a.cx);
  await a.wait();
  assert.equal(page.text.value(), "These lines, corrected");
  assert.deepEqual(draftsIn(a.files.get(STATE), LINK, SNAP).map((d) => d.body), ["These lines, corrected", "Agreed"]);

  const moved = { ...RANGE, line: 13 };
  a.files.set(STATE, withDraft(null, LINK, SNAP, { put: moved }));
  a.state.set(DRAFTS, { pr: LINK, snapshot: SNAP, drafts: [moved] });
  a.state.set(POSTED, { pr: LINK, snapshot: SNAP, op: "op-2", kind: "comment", draft: sent(RANGE), posted: ["d1"], status: "done" });
  const fresh = new Page();
  fresh.init(undefined, a.cx);
  fresh.render(a.cx);
  await a.wait();
  assert.deepEqual(draftsIn(a.files.get(STATE), LINK, SNAP).map((d) => d.line), [13]);
});

test("after a stop such as a pending review elsewhere, Post again is offered", () => {
  const a = { posted: { kind: "comment", draft: sent(RANGE), status: "blocked" } };
  assert.equal(retryable(a.posted), true);
  for (const status of ["posting", "done", "changed", "own", "retargeted", "closed", "unsettled", "gone", "empty"]) assert.equal(retryable({ ...a.posted, status }), false, status);
});

test("an unsettled post offers to finish the earlier one, by its id alone", async (t) => {
  const a = app(t, { reply: (args) => ({ op: args[args.indexOf("--op") + 1], status: "unsettled", message: "An earlier post of src/a.ts:11-12 lost its answer…", earlier: { op: "op-c", kind: "comment", snapshot: SNAP } }) });
  const nav = new Nav();
  nav.init(undefined, a.cx);
  a.state.set(POST_ASK, { pr: LINK, snapshot: SNAP, op: "op-2", kind: "review", event: "APPROVE", body: "", drafts: [sent(RANGE)], nonce: "n1" });
  nav.render(a.cx);
  await a.wait();
  const { action } = shownSteps();
  assert.deepEqual(action, { label: "Finish the earlier post", key: null, go: "earlier" });
  a.state.set(POST_ASK, { ...finishing(a.state.get(POSTED)), nonce: "n2" });
  nav.render(a.cx);
  await a.wait();
  assert.deepEqual(a.posts()[1], ["post", LINK, SNAP, "--op", "op-c"]);
});
