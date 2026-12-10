// node --test lib/herdr-app-mods/*.test.mjs
// Review mode's tour (docs/plans/active/2026-11-25-review-mode.md, step 4):
// opening a pull request asks `review-analyse tour` for its snapshot's tour
// once the snapshot is in; the Guide tab shows it a part at a time, the left
// column its outline, and the checklist counts the parts seen.
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { loadMod } from "./load.mjs";

const { default: Nav, OPEN, SNAPSHOT, TAB, TOUR, PART, ASK } = await loadMod("review-nav");
const { default: Page } = await loadMod("review-page");
const { reviewSteps } = await loadMod("review-side");

const pr = (n) => ({
  id: `PR${n}`, number: n, url: `https://github.com/example/app/pull/${n}`, title: `Pull request ${n}`, repo: "example/app",
  author: "sam", base: "main", head: `branch-${n}`, draft: false, body: "", additions: 3, deletions: 1, files: 2,
  checks: { state: "SUCCESS", passed: 1, total: 1 }, labels: [], reviewers: [], chip: "review",
});
const list = (...prs) => ({ at: Date.now(), sections: [{ key: "review", title: "Needs your review", prs, more: 0, missing: 0, incomplete: false }] });
const SNAP = `${"a".repeat(40)}:${"b".repeat(40)}:main`;
const snapshotOf = (url) => ({
  pr: url, snapshot: SNAP, head: "a".repeat(40), merge_base: "b".repeat(40), base: "main", changed_files: 2, additions: 2, deletions: 2,
  files: [{ path: "src/a.ts", old_path: null, status: "modified", additions: 1, deletions: 1, binary: false, too_large: false },
    { path: "src/b.ts", old_path: null, status: "modified", additions: 1, deletions: 1, binary: false, too_large: false }],
});
const hunk = (id, path, start, count) => ({ id, path, start, count, header: "@@ -1,2 +1,2 @@" });
const tourOf = (url, snapshot = SNAP) => ({
  pr: url, snapshot, status: "ready", overview: "Renames a and b.", findings: [],
  parts: [
    { title: "Rename a", explanation: "Why a", concern: "Check a", hunks: [hunk("H1", "src/a.ts", 0, 3)] },
    { title: "Rename b", explanation: "Why b", concern: "", hunks: [hunk("H2", "src/b.ts", 0, 3), hunk("H3", "src/b.ts", 3, 4)] },
    { title: "Docs", explanation: "Why docs", concern: "", hunks: [hunk("H4", "src/a.ts", 3, 2)] },
  ],
});
// A piece of `review-analyse diff`: `count` lines from `from`, a hunk header first.
const piece = (from, count) => ({ lines: ["@@ -10,2 +10,2 @@", ...Array.from({ length: count - 1 }, (_, i) => (i % 2 ? `+new ${from + i}` : `-old ${from + i}`))], more: false });

// The app's shared state and exec for one test. review-analyse answers
// with `answers[command](args)`, a promise the test may hold back;
// `options` are Review mode's settings, as layoutOptions() gives them.
function app(t, answers = {}, options = {}) {
  const state = new Map();
  const calls = [];
  globalThis.herdrStub = {
    layoutOptions: () => options,
    shared: (k) => state.get(k),
    setShared: (k, v) => state.set(k, v),
    window: () => ({ visible: true }),
    exec: (command, args) => {
      calls.push([command, ...args]);
      const answer = command.endsWith("review-analyse") ? answers[args[0]] : null;
      if (!answer) return new Promise(() => {});
      return Promise.resolve(answer(args)).then((reply) => ({ code: 0, stdout: JSON.stringify(reply), stderr: "" }));
    },
  };
  t.after(() => { delete globalThis.herdrStub; });
  return { state, calls };
}
const cx = { notify() {}, spawn: (task) => task(cx), timer: { every() {}, after() {} }, focus_handle: () => ({ focus() {} }) };
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((done) => setImmediate(done)); };
const press = (nav, key) => nav.key({ key, modifiers: {} }, cx);
const asked = (calls, what) => calls.filter(([c, a]) => c.endsWith("review-analyse") && a === what).map((c) => c.slice(2));

test("opening a pull request asks for its tour once the snapshot is in", async (t) => {
  const { state, calls } = app(t, { snapshot: ([, url]) => snapshotOf(url), tour: ([, url, snapshot]) => tourOf(url, snapshot) });
  const nav = new Nav();
  nav.init(undefined, cx);
  nav.list = list(pr(1));
  nav.selected = pr(1).url;
  press(nav, "enter");
  await settle();
  assert.deepEqual(asked(calls, "tour"), [[pr(1).url, SNAP]]);
  assert.equal(state.get(TOUR).status, "ready");
  assert.equal(state.get(TOUR).parts.length, 3);
});

test("a tour that comes back after another pull request was opened is dropped", async (t) => {
  let release;
  const late = new Promise((done) => { release = done; });
  const { state } = app(t, {
    snapshot: ([, url]) => snapshotOf(url),
    tour: ([, url, snapshot]) => (url === pr(1).url ? late.then(() => tourOf(url, snapshot)) : { pr: url, snapshot, status: "fallback", reason: "no changed lines to tour" }),
  });
  const nav = new Nav();
  nav.init(undefined, cx);
  nav.list = list(pr(1), pr(2));
  nav.open(pr(1), cx);
  await settle();
  nav.open(pr(2), cx);
  await settle();
  release();
  await settle();
  assert.equal(state.get(TOUR).pr, pr(2).url);
  assert.equal(state.get(TOUR).status, "fallback");
});

test("a tour still being written when a layout switch restarted the list is asked for again; a written one is not", (t) => {
  const { state, calls } = app(t);
  state.set(OPEN, pr(1));
  state.set(SNAPSHOT, { ...snapshotOf(pr(1).url), status: "ready" });
  state.set(TOUR, { pr: pr(1).url, snapshot: SNAP, status: "loading", request: "gone" });
  new Nav().init(undefined, cx);
  assert.deepEqual(asked(calls, "tour"), [[pr(1).url, SNAP]]);

  state.set(TOUR, tourOf(pr(1).url));
  new Nav().init(undefined, cx);
  assert.equal(asked(calls, "tour").length, 1);

  // A tour of an older snapshot is not this one's.
  state.set(TOUR, tourOf(pr(1).url, `${"c".repeat(40)}:${"b".repeat(40)}:main`));
  new Nav().init(undefined, cx);
  assert.equal(asked(calls, "tour").length, 2);
});

test("in the Guide, j and k move through the parts, each part shown counts as seen, and Esc goes back", (t) => {
  const { state } = app(t);
  state.set(OPEN, pr(1));
  state.set(SNAPSHOT, { ...snapshotOf(pr(1).url), status: "ready" });
  state.set(TOUR, tourOf(pr(1).url));
  state.set(TAB, "guide");
  const nav = new Nav();
  nav.init(undefined, cx);
  nav.render(cx);
  assert.deepEqual(state.get(PART), { pr: pr(1).url, snapshot: SNAP, index: 0, seen: [0] }, "the first part shows, and is seen");
  press(nav, "j");
  press(nav, "j");
  press(nav, "j");
  assert.deepEqual(state.get(PART), { pr: pr(1).url, snapshot: SNAP, index: 2, seen: [0, 1, 2] });
  press(nav, "k");
  assert.equal(state.get(PART).index, 1);
  press(nav, "escape");
  assert.equal(state.get(TAB), "description");
  assert.equal(nav.inGuide(), false);
});

test("the Guide shows a part's hunks from the snapshot's diff, where the tour says each starts", async (t) => {
  const { state, calls } = app(t, { diff: (args) => piece(Number(args[args.indexOf("--from") + 1]), Number(args[args.indexOf("--lines") + 1])) });
  state.set(OPEN, pr(1));
  state.set(SNAPSHOT, { ...snapshotOf(pr(1).url), status: "ready" });
  state.set(TOUR, tourOf(pr(1).url));
  state.set(PART, { pr: pr(1).url, snapshot: SNAP, index: 1, seen: [0, 1] });
  state.set(TAB, "guide");
  const page = new Page();
  page.init(undefined, cx);
  page.render(cx);
  await settle();
  assert.deepEqual(asked(calls, "diff"), [
    [pr(1).url, SNAP, "--from", "0", "--lines", "3", "--", "src/b.ts"],
    [pr(1).url, SNAP, "--from", "3", "--lines", "4", "--", "src/b.ts"],
  ]);
  const rows = page.part.rows;
  assert.deepEqual(rows.map((r) => r.kind), ["file", "hunk", "del", "add", "file", "hunk", "del", "add", "del"]);
  assert.deepEqual(rows.filter((r) => r.kind === "file").map((r) => r.text), ["src/b.ts", "src/b.ts"]);
  assert.deepEqual([rows[2].old, rows[3].new], [10, 10], "line numbers from each hunk's header");
  assert.equal(page.part.loading, false);
  assert.ok(page.render(cx));
});

test("without a tour the Guide says why and asks for no diff", (t) => {
  const { state, calls } = app(t);
  state.set(OPEN, pr(1));
  state.set(SNAPSHOT, { ...snapshotOf(pr(1).url), status: "ready" });
  state.set(TOUR, { pr: pr(1).url, snapshot: SNAP, status: "fallback", reason: "the agent left out 1 of 4 hunks" });
  state.set(TAB, "guide");
  const page = new Page();
  page.init(undefined, cx);
  assert.ok(page.render(cx));
  const nav = new Nav();
  nav.init(undefined, cx);
  assert.ok(nav.render(cx));
  assert.deepEqual(asked(calls, "diff"), []);
  assert.equal(state.get(PART), undefined);
});

test("the checklist's tour step: written, walked part by part, and why there is none", () => {
  const files = snapshotOf(pr(1).url).files;
  const tour = tourOf(pr(1).url);
  const at = (over) => reviewSteps({ tab: "description", files, viewed: [], ...over });

  assert.equal(at({ tour: { status: "loading" } }).steps[2].sub, "Writing the tour…");
  assert.equal(at({ tour: { status: "fallback", reason: "too big for a tour (more than 600 hunks)" } }).steps[2].sub, "No tour: too big for a tour (more than 600 hunks)");
  assert.equal(at({ tour: { status: "error", error: "the tour ran out of time (300 s)" } }).steps[2].sub, "Tour failed: the tour ran out of time (300 s)");

  // Files read, tour written: the button offers it.
  let r = at({ viewed: ["src/a.ts", "src/b.ts"], tour });
  assert.deepEqual(r.steps.map((s) => s.state), ["done", "done", "now", "todo"]);
  assert.equal(r.steps[2].sub, "0 of 3 parts seen");
  assert.deepEqual(r.action, { label: "Walk the tour", key: null, go: "guide" });

  r = at({ tab: "guide", tour, part: { index: 0, seen: [0] } });
  assert.equal(r.steps[2].state, "now");
  assert.equal(r.steps[2].sub, "1 of 3 parts seen · next: part 2");
  assert.deepEqual(r.action, { label: "Next part", key: null, go: "next-part" });

  r = at({ tab: "guide", viewed: ["src/a.ts", "src/b.ts"], tour, part: { index: 2, seen: [0, 1, 2] } });
  assert.deepEqual(r.steps.map((s) => s.state), ["done", "done", "done", "now"]);
  assert.equal(r.done, 3);
  assert.deepEqual(r.action, { label: "Submit review", key: null, go: "form" }, "after the last part, the review");
});

test("Review mode's settings: tours when a pull request opens or on a click, written by GPT-6.2 Sol unless another is chosen", () => {
  const { options } = JSON.parse(readFileSync(new URL("../../herdr-app/layouts/review.json", import.meta.url), "utf8"));
  assert.deepEqual(Object.keys(options), ["tours", "tour_model"]);
  for (const [key, o] of Object.entries(options)) {
    // The app's rules for a choice (~/.config/herdr-app/AGENTS.md, "Layout options").
    assert.match(key, /^[a-z_][a-z0-9_]*$/);
    assert.equal(o.kind, "choice");
    const values = o.choices.map((c) => c.value);
    assert.ok(values.length >= 2 && values.length <= 6 && new Set(values).size === values.length, key);
    assert.ok(values.includes(o.default) && o.choices.every((c) => c.label), key);
  }
  assert.deepEqual([options.tours.default, options.tours.choices.map((c) => c.value)], ["open", ["open", "click"]]);
  assert.equal(options.tour_model.default, "openai-codex/gpt-6.2-sol");
  for (const c of options.tour_model.choices) assert.match(c.value, /^openai-codex\/[\w.-]+$/, "a model Pi reaches without extensions");
});

test("the chosen model writes the tour", async (t) => {
  const { calls } = app(t, { snapshot: ([, url]) => snapshotOf(url), tour: ([, url, snapshot]) => tourOf(url, snapshot) }, { tours: "open", tour_model: "openai-codex/gpt-6-luna" });
  const nav = new Nav();
  nav.init(undefined, cx);
  nav.open(pr(1), cx);
  await settle();
  assert.deepEqual(asked(calls, "tour"), [[pr(1).url, SNAP, "--model", "openai-codex/gpt-6-luna"]]);
});

test("with tours on a click, opening asks for none; Write the tour asks once, and a restart doesn't ask again", async (t) => {
  const { state, calls } = app(t, { snapshot: ([, url]) => snapshotOf(url), tour: ([, url, snapshot]) => tourOf(url, snapshot) }, { tours: "click", tour_model: "openai-codex/gpt-6.2-sol" });
  const nav = new Nav();
  nav.init(undefined, cx);
  nav.open(pr(1), cx);
  await settle();
  assert.deepEqual(asked(calls, "tour"), []);
  assert.deepEqual(state.get(TOUR), { pr: pr(1).url, snapshot: SNAP, status: "off" });
  assert.equal(reviewSteps({ tab: "guide", files: snapshotOf(pr(1).url).files, viewed: [], tour: state.get(TOUR) }).steps[2].sub, "Written on a click, in Guide");

  // A restart leaves it off.
  new Nav().init(undefined, cx);
  assert.deepEqual(asked(calls, "tour"), []);

  // The Guide's Write the tour, as review-page sets it.
  state.set(TAB, "guide");
  const page = new Page();
  page.init(undefined, cx);
  assert.ok(page.render(cx));
  state.set(ASK, { pr: pr(1).url, snapshot: SNAP, nonce: "click-1" });
  nav.render(cx);
  nav.render(cx);
  state.set(ASK, { pr: pr(1).url, snapshot: SNAP, nonce: "click-2" }); // clicked again while it is written
  nav.render(cx);
  await settle();
  assert.deepEqual(asked(calls, "tour"), [[pr(1).url, SNAP, "--model", "openai-codex/gpt-6.2-sol"]]);
  assert.equal(state.get(TOUR).status, "ready");

  const again = new Nav();
  again.init(undefined, cx);
  again.render(cx);
  await settle();
  assert.equal(asked(calls, "tour").length, 1, "the click is not replayed");

  // Opened again later, off again: the old click still doesn't count.
  state.set(TOUR, { pr: pr(1).url, snapshot: SNAP, status: "off" });
  const later = new Nav();
  later.init(undefined, cx);
  later.render(cx);
  await settle();
  assert.equal(asked(calls, "tour").length, 1);
});
