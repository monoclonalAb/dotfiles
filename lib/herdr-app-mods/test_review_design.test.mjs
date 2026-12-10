// node --test lib/herdr-app-mods/*.test.mjs
// Review mode's flow: a pull request opens on its Description tab with the
// list still on the left; the Files tab turns the left into its files; the
// right column is a "Your review" checklist. The three mods share state
// through herdr's shared().
import assert from "node:assert/strict";
import test from "node:test";
import { loadMod } from "./load.mjs";

const { default: Nav, OPEN, SNAPSHOT, FILE, VIEWED, TAB, TOGGLE } = await loadMod("review-nav");
const { tabsFor, ago, toggleViewed } = await loadMod("review-page");
const { default: Side, reviewSteps, nextUnviewed, shownSteps } = await loadMod("review-side");
const stepsShown = () => shownSteps().steps;

const pr = (n, over = {}) => ({
  id: `PR${n}`, number: n, url: `https://github.com/example/app/pull/${n}`, title: `Pull request ${n}`,
  repo: "example/app", author: "sam", base: "main", head: `branch-${n}`, draft: false, body: "", additions: 3,
  deletions: 1, files: 2, mergeState: "BLOCKED", mergeable: "MERGEABLE", reviewDecision: "REVIEW_REQUIRED",
  checks: { state: "SUCCESS", passed: 4, total: 4 }, labels: [], reviewers: [], chip: "review", ...over,
});
const list = (...prs) => ({ at: Date.now(), sections: [{ key: "review", title: "Needs your review", prs, more: 0, missing: 0, incomplete: false }] });
const files = (...paths) => paths.map((path) => ({ path, old_path: null, status: "modified", additions: 1, deletions: 1, binary: false, too_large: false }));
const SNAP = `${"a".repeat(40)}:${"b".repeat(40)}:main`;

// The app's shared state, exec and files for one test. review-analyse
// answers `snapshot` with `answer` (or never). The pull request icons the
// mods write beside themselves go to `assets`, so `disk` holds only the
// review's state files.
const isIcon = (path) => /\/mods\/review-[a-z]+\/\.pr-[a-z]+\.svg$/.test(path);
function app(t, { answer, files: disk = new Map() } = {}) {
  const state = new Map();
  const calls = [];
  const assets = new Map();
  globalThis.herdrStub = {
    shared: (k) => state.get(k),
    setShared: (k, v) => state.set(k, v),
    window: () => ({ visible: true }),
    exec: (command, args) => {
      calls.push([command, ...args]);
      if (command.endsWith("review-analyse") && args[0] === "snapshot" && answer) return Promise.resolve({ code: 0, stdout: JSON.stringify(answer(args[1])), stderr: "" });
      return new Promise(() => {});
    },
    readTextFile: async (path) => (isIcon(path) ? assets : disk).get(path) ?? null,
    writeTextFile: async (path, text, expected) => {
      const files = isIcon(path) ? assets : disk;
      if ((files.get(path) ?? null) !== expected) throw new Error("stale snapshot");
      files.set(path, text);
    },
  };
  t.after(() => { delete globalThis.herdrStub; });
  return { state, calls, disk, assets };
}
const cx = { notify() {}, spawn: (task) => task(cx), timer: { every() {}, after() {} }, focus_handle: () => ({ focus() {} }) };
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((done) => setImmediate(done)); };
const press = (nav, key) => nav.key({ key, modifiers: {} }, cx);
const snapshotOf = (url) => ({ pr: url, snapshot: SNAP, head: "a".repeat(40), merge_base: "b".repeat(40), base: "main", changed_files: 2, additions: 2, deletions: 2, files: files("src/a.ts", "src/b.ts") });

test("Enter opens a pull request on its description; Enter again goes to its files; Esc comes back", async (t) => {
  const { state } = app(t, { answer: snapshotOf });
  const nav = new Nav();
  nav.init(undefined, cx);
  nav.list = list(pr(1), pr(2));
  nav.selected = pr(1).url;

  press(nav, "enter");
  await settle();
  assert.equal(state.get(OPEN).url, pr(1).url);
  assert.equal(state.get(TAB), "description");
  assert.equal(nav.inFiles(), false, "the list stays on the left");
  assert.equal(state.get(FILE)?.path, "src/a.ts", "the first file is ready for the Files tab");

  press(nav, "enter");
  assert.equal(state.get(TAB), "files");
  assert.equal(nav.inFiles(), true);
  press(nav, "j");
  assert.equal(state.get(FILE).path, "src/b.ts");

  press(nav, "escape");
  assert.equal(state.get(TAB), "description");
  assert.equal(state.get(FILE).path, "src/b.ts", "coming back to Files returns to the same file");

  press(nav, "j");
  assert.equal(nav.selected, pr(2).url, "back in the list, j moves through pull requests");
  press(nav, "enter");
  assert.equal(state.get(OPEN).url, pr(2).url);
  assert.equal(state.get(TAB), "description");
});

test("the Files view follows the shared tab, so the page's tabs and the checklist's button can switch it", (t) => {
  const { state } = app(t);
  const nav = new Nav();
  nav.init(undefined, cx);
  state.set(OPEN, pr(1));
  state.set(TAB, "files");
  assert.equal(nav.inFiles(), true);
  state.set(TAB, "checks");
  assert.equal(nav.inFiles(), false);
});

test("a snapshot left loading by a layout switch is taken again", (t) => {
  const { state, calls } = app(t);
  state.set(OPEN, pr(1));
  state.set(TAB, "files");
  state.set(SNAPSHOT, { pr: pr(1).url, status: "loading", request: "gone" });
  const nav = new Nav();
  nav.init(undefined, cx);
  assert.deepEqual(calls.filter(([c, a]) => c.endsWith("review-analyse") && a === "snapshot").map((c) => c[2]), [pr(1).url]);
  assert.equal(state.get(TAB), "files", "and the tab stays");
});

test("a Viewed click in the middle column is saved once by the list's mod", async (t) => {
  const { state, disk } = app(t);
  state.set(OPEN, pr(1));
  state.set(SNAPSHOT, { ...snapshotOf(pr(1).url), status: "ready" });
  state.set(VIEWED, { pr: pr(1).url, snapshot: SNAP, paths: [] });
  state.set(FILE, { pr: pr(1).url, snapshot: SNAP, path: "src/a.ts" });
  const nav = new Nav();
  nav.init(undefined, cx);
  toggleViewed(state.get(FILE));
  assert.deepEqual({ ...state.get(TOGGLE), nonce: 0 }, { pr: pr(1).url, snapshot: SNAP, path: "src/a.ts", nonce: 0 });
  nav.render(cx);
  nav.render(cx);
  await settle();
  assert.deepEqual(state.get(VIEWED).paths, ["src/a.ts"]);
  assert.equal(disk.size, 1);
  const saved = [...disk.values()][0];

  // A restart doesn't replay the old click.
  const again = new Nav();
  again.init(undefined, cx);
  again.render(cx);
  await settle();
  assert.equal([...disk.values()][0], saved);
  assert.deepEqual(state.get(VIEWED).paths, ["src/a.ts"]);
});

test("the tabs: Description, Files, Guide and Checks with their counts", () => {
  assert.deepEqual(tabsFor(pr(1), null).map((x) => [x.key, x.label, x.count]), [["description", "Description", null], ["files", "Files", 2], ["guide", "Guide", null], ["checks", "Checks", 4]]);
  assert.deepEqual(tabsFor(pr(1, { checks: { state: null, passed: 0, total: 0 } }), { status: "ready", changed_files: 9 }).map((x) => x.count), [null, 9, null, null]);
  assert.deepEqual(tabsFor(pr(1), { status: "ready", changed_files: 9 }, { status: "ready", parts: [{}, {}, {}] }).map((x) => x.count), [null, 9, 3, 4]);
  assert.equal(tabsFor(pr(1), { status: "ready", changed_files: 9 }, { status: "loading" })[2].count, null);
});

test("ages read like GitHub's", () => {
  const now = Date.parse("2026-11-27T13:00:00Z");
  assert.equal(ago("2026-11-27T12:59:40Z", now), "just now");
  assert.equal(ago("2026-11-27T12:15:00Z", now), "45 minutes ago");
  assert.equal(ago("2026-11-27T10:00:00Z", now), "3 hours ago");
  assert.equal(ago("2026-11-26T12:00:00Z", now), "1 day ago");
  assert.equal(ago(undefined, now), null);
});

test("the checklist: read the description, then the files; the tour waits for the snapshot; a review can be submitted", () => {
  const all = files("a.ts", "b.ts", "c.ts");
  const at = (tab, viewed, f = all) => reviewSteps({ tab, files: f, viewed });

  let r = at("description", []);
  assert.deepEqual(r.steps.map((s) => s.state), ["now", "todo", "todo", "todo"]);
  assert.equal(r.done, 0);
  assert.deepEqual(r.action, { label: "Start with the files", key: "↵", go: "files" });

  r = at("files", ["a.ts"]);
  assert.deepEqual(r.steps.map((s) => s.state), ["done", "now", "todo", "todo"]);
  assert.equal(r.steps[1].sub, "1 of 3 viewed · next: b.ts");
  assert.equal(r.done, 1);
  assert.deepEqual(r.action, { label: "Next file", key: null, go: "next" });

  r = at("description", ["a.ts", "b.ts", "c.ts"]);
  assert.deepEqual(r.steps.map((s) => s.state), ["done", "done", "todo", "now"], "no tour: submitting comes next");
  assert.equal(r.steps[1].sub, "3 of 3 viewed");
  assert.equal(r.done, 2);
  assert.deepEqual(r.action, { label: "Submit review", key: null, go: "form" });

  r = at("files", [], null);
  assert.equal(r.steps[1].sub, "Taking a snapshot…");
  assert.equal(r.action, null);
  assert.equal(r.steps[2].sub, "After the snapshot");
  assert.equal(r.steps[3].sub, "Comment, approve or request changes");
});

test("Next file goes to the next one not yet viewed, wrapping round", () => {
  const all = files("a.ts", "b.ts", "c.ts");
  assert.equal(nextUnviewed(all, ["b.ts"], "a.ts"), "c.ts");
  assert.equal(nextUnviewed(all, ["c.ts"], "b.ts"), "a.ts");
  assert.equal(nextUnviewed(all, [], null), "a.ts");
  assert.equal(nextUnviewed(all, ["a.ts", "b.ts", "c.ts"], "a.ts"), null);
});

test("the diff's rows register no click handlers; the list's own on_item_click does (the app throws otherwise)", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("../../herdr-app/mods/review-page/main.js", import.meta.url), "utf8");
  // The Files diff, the Guide's hunks, and the row both draw with.
  for (const [from, to] of [["uniform_list(\"review-diff-lines\"", ".h(Math.max(0, this.height))"], ["uniform_list(\"review-guide-lines\"", ".h(Math.max(0, this.guideHeight))"], ["\nfunction diffRow(", "\n}\n"]]) {
    const start = source.indexOf(from);
    const end = source.indexOf(to, start);
    assert.ok(start > 0 && end > start + 100, `found ${from} and its end`);
    assert.doesNotMatch(source.slice(start, end), /on_click|on_mouse/);
  }
  assert.match(source, /\.on_item_click\(/);
});

test("two Viewed actions in a row tick and then untick, even before the first is saved", async (t) => {
  const { state, disk } = app(t);
  state.set(OPEN, pr(1));
  state.set(SNAPSHOT, { ...snapshotOf(pr(1).url), status: "ready" });
  state.set(VIEWED, { pr: pr(1).url, snapshot: SNAP, paths: [] });
  const write = globalThis.herdrStub.writeTextFile;
  globalThis.herdrStub.writeTextFile = async (...args) => { await new Promise((done) => setTimeout(done, 5)); return write(...args); };
  const nav = new Nav();
  nav.init(undefined, cx);
  nav.tick("src/a.ts", cx);
  nav.tick("src/a.ts", cx);
  await new Promise((done) => setTimeout(done, 40));
  assert.deepEqual(state.get(VIEWED).paths, []);
  assert.doesNotMatch([...disk.values()][0], /src\/a\.ts/);
});

test("a restart between the snapshot and its Viewed ticks reads the ticks", async (t) => {
  const disk = new Map([["/home/.local/state/herdr-review/example/app/1.json", JSON.stringify({ pr: pr(1).url, snapshots: { [SNAP]: { viewed: ["src/b.ts"] } } })]]);
  const { state } = app(t, { files: disk });
  state.set(OPEN, pr(1));
  state.set(SNAPSHOT, { ...snapshotOf(pr(1).url), status: "ready" });
  const nav = new Nav();
  nav.init(undefined, cx);
  await settle();
  assert.deepEqual(state.get(VIEWED), { pr: pr(1).url, snapshot: SNAP, paths: ["src/b.ts"] });
});

test("Enter on an open pull request whose snapshot failed takes it again", async (t) => {
  const { state, calls } = app(t);
  const nav = new Nav();
  nav.init(undefined, cx);
  nav.list = list(pr(1));
  nav.selected = pr(1).url;
  state.set(OPEN, pr(1));
  state.set(TAB, "description");
  state.set(SNAPSHOT, { pr: pr(1).url, status: "error", error: "offline" });
  press(nav, "enter");
  assert.equal(state.get(TAB), "files");
  assert.equal(state.get(SNAPSHOT).status, "loading");
  assert.equal(calls.filter(([c, a]) => c.endsWith("review-analyse") && a === "snapshot").length, 1);
});

test("the checklist remembers the description was read, counts every changed file, and says when the snapshot failed", () => {
  const all = files("a.ts", "b.ts");
  let r = reviewSteps({ tab: "description", files: all, viewed: [], read: true });
  assert.equal(r.steps[0].state, "done", "Esc back to the description keeps it read");
  r = reviewSteps({ tab: "files", files: all, viewed: ["a.ts", "b.ts"], total: 3 });
  assert.equal(r.steps[1].sub, "2 of 3 viewed");
  assert.equal(r.steps[1].state, "now", "files past the listed 500 are not reviewed");
  r = reviewSteps({ tab: "files", files: null, viewed: [], failed: "offline" });
  assert.equal(r.steps[1].sub, "Snapshot failed: offline · ↵ on the pull request tries again");
  r = reviewSteps({ tab: "files", files: all, viewed: ["a.ts"] });
  assert.deepEqual(r.action, { label: "Next file", key: null, go: "next" }, "j goes to the next row, not the next unviewed file");
});

test("four quick Viewed presses end unticked, whatever order the saves finish in", async (t) => {
  const { state } = app(t);
  state.set(OPEN, pr(1));
  state.set(SNAPSHOT, { ...snapshotOf(pr(1).url), status: "ready" });
  state.set(VIEWED, { pr: pr(1).url, snapshot: SNAP, paths: [] });
  // Each write waits until the test lets it through.
  const write = globalThis.herdrStub.writeTextFile;
  const held = [];
  globalThis.herdrStub.writeTextFile = (...args) => (isIcon(args[0]) ? write(...args) : new Promise((done) => held.push(() => done(write(...args)))));
  const writes = async (n) => { while (held.length < n) await new Promise((done) => setImmediate(done)); };
  const nav = new Nav();
  nav.init(undefined, cx);
  for (let i = 0; i < 3; i++) nav.tick("src/a.ts", cx);
  await writes(1);
  held[0](); // save 1 (on) finishes
  await writes(2);
  held[1](); // save 2 (off) finishes
  await writes(3); // save 3 (on) is writing
  nav.tick("src/a.ts", cx); // press 4
  held[2]();
  await writes(4);
  held[3]();
  await settle();
  assert.equal(held.length, 4);
  assert.deepEqual(state.get(VIEWED).paths, []);
});

test("leaving the description before the snapshot is in still counts as reading it", () => {
  const state = new Map();
  globalThis.herdrStub = { shared: (k) => state.get(k), setShared: (k, v) => state.set(k, v) };
  try {
    state.set(OPEN, pr(1));
    state.set(SNAPSHOT, { pr: pr(1).url, status: "loading", request: "r" });
    state.set(TAB, "files");
    new Side().render();
    state.set(TAB, "description");
    state.set(SNAPSHOT, { ...snapshotOf(pr(1).url), status: "ready" });
    state.set(VIEWED, { pr: pr(1).url, snapshot: SNAP, paths: [] });
    assert.equal(stepsShown(state)[0].state, "done");
  } finally { delete globalThis.herdrStub; }
});

test("no Next file button when the only unread files are past the listed ones", () => {
  const r = reviewSteps({ tab: "files", files: files("a.ts", "b.ts"), viewed: ["a.ts", "b.ts"], total: 3 });
  assert.equal(r.steps[1].sub, "2 of 3 viewed");
  assert.deepEqual(r.action, { label: "Submit review", key: null, go: "form" });
});

test("the list and the page write the sidebar's pull request icons beside themselves, once", async (t) => {
  const { assets } = app(t);
  const { default: Page, PR_ICONS: pageIcons } = await loadMod("review-page");
  const { PR_ICONS: navIcons } = await loadMod("review-nav");
  assert.deepEqual(pageIcons, navIcons, "both draw the same icons");
  const nav = new Nav();
  nav.init(undefined, cx);
  const page = new Page();
  page.init(undefined, cx);
  await settle();
  assert.deepEqual([...assets.keys()].sort(), ["draft", "open"].flatMap((s) => [`/home/.config/herdr-app/mods/review-nav/.pr-${s}.svg`, `/home/.config/herdr-app/mods/review-page/.pr-${s}.svg`]).sort());
  assert.equal(assets.get("/home/.config/herdr-app/mods/review-nav/.pr-open.svg"), navIcons.open);
  assert.equal(nav.icons, true);
  assert.equal(page.icons, true);
  // A second start finds them in place and writes nothing.
  const before = new Map(assets);
  globalThis.herdrStub.writeTextFile = async () => { throw new Error("no write expected"); };
  const again = new Nav();
  again.init(undefined, cx);
  await settle();
  assert.equal(again.icons, true);
  assert.deepEqual(assets, before);
});
