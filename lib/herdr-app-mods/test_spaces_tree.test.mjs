// node --test lib/herdr-app-mods/*.test.mjs
// Pull-request rules of herdr/plugins/pr-status/pr_status.py, titles and moves, against the app mod.
import assert from "node:assert/strict";
import test from "node:test";
import { loadMod } from "./load.mjs";

const { DRAWER_DWELL, DRAWER_LINGER, FANOUT_LABEL, FANOUT_STATE, FANOUT_STATUS, PR_TTL, activityGroups, activitySummary, convIndent, fanOut, keyHint, pickClick, fanWorkers, sameMachine, statusState, tuck, activityWhere, applyOutcome, bandRows, byTab, conversationTitle, currentEntry, drawerSize, editorTitle, formatAge, ghOutcome, gitWhere, ink, inView, isEditor, liveCopy, mixHex, opaque, pointerZone, prDue, prFromGh, revealSpan, revealStep, spanShows, stripTitle, thumbGeometry, trackSince, unstarted, worktreeMove } = await loadMod("spaces-tree");

test("gh output maps to the four states", () => {
  assert.deepEqual(prFromGh({ number: 12, title: "Fix", state: "OPEN", isDraft: false }), { number: 12, title: "Fix", state: "open" });
  assert.equal(prFromGh({ number: 12, title: "Fix", state: "OPEN", isDraft: true }).state, "draft");
  assert.equal(prFromGh({ number: 12, state: "MERGED" }).state, "merged");
  assert.equal(prFromGh({ number: 12, state: "CLOSED" }).state, "closed");
  assert.equal(prFromGh({ number: 0, state: "OPEN" }), null);
  assert.equal(prFromGh({ number: 3, state: "WEIRD" }), null);
});

test("gh failures keep the last result; no pull request clears it", () => {
  assert.equal(ghOutcome({ code: 1, stderr: "no pull requests found for branch \"x\"" }).outcome, "none");
  assert.deepEqual(ghOutcome({ code: 4, stderr: "To get started with GitHub CLI, please run:  gh auth login\nmore" }),
    { outcome: "error", detail: "To get started with GitHub CLI, please run:  gh auth login" });
  assert.equal(ghOutcome({ code: 0, stdout: "{" }).outcome, "error");
  const kept = applyOutcome({ checkout: "/c", branch: "b", pr: { number: 1, title: "t", state: "open" }, at: 0 }, { outcome: "error", detail: "x" }, 5);
  assert.equal(kept.pr.number, 1);
  assert.equal(kept.at, 5);
  assert.equal(applyOutcome(kept, { outcome: "none", pr: null }, 6).pr, null);
});

test("a changed checkout or branch forgets the old pull request", () => {
  const entry = { checkout: "/c", branch: "a", pr: { number: 1 }, at: 100 };
  assert.equal(currentEntry(entry, "/c", "a"), entry);
  assert.deepEqual(currentEntry(entry, "/c", "b"), { checkout: "/c", branch: "b", pr: null, at: 0 });
});

test("the shown Space is looked up more often than others, finished ones least", () => {
  const open = { pr: { state: "open" }, at: 0 };
  assert.equal(prDue(open, true, PR_TTL.current), true);
  assert.equal(prDue(open, false, PR_TTL.current), false);
  assert.equal(prDue(open, false, PR_TTL.other), true);
  assert.equal(prDue({ pr: { state: "merged" }, at: 0 }, false, PR_TTL.other), false);
  assert.equal(prDue({ pr: { state: "merged" }, at: 0 }, false, PR_TTL.final), true);
});

test("titles lose the program's leading mark", () => {
  assert.equal(stripTitle("π - .config"), ".config");
  assert.equal(stripTitle("π > Fix the login spinner"), "Fix the login spinner");
  assert.equal(stripTitle("⠋ Working on it"), "Working on it");
});

test("a conversation is named by its summary, a telling title, a named tab, then its program", () => {
  const row = { title: "π - beacon", cwd: "/Users/e/beacon", spaceName: "beacon", tabName: "2", tabNamed: false, program: "Pi" };
  assert.deepEqual(conversationTitle({ ...row, summary: "Repair login redirect" }), { text: "Repair login redirect", strong: true });
  assert.deepEqual(conversationTitle({ ...row, title: "π > Migrate the store" }), { text: "Migrate the store", strong: true });
  assert.deepEqual(conversationTitle(row), { text: "Pi", strong: false });
  // The app reports an untitled terminal by its address.
  assert.deepEqual(conversationTitle({ ...row, title: "t15", address: "t15" }), { text: "Pi", strong: false });
  assert.deepEqual(conversationTitle({ ...row, pending: true }), { text: "Naming…", strong: false });
  assert.deepEqual(conversationTitle({ ...row, tabName: "review", tabNamed: true }), { text: "review", strong: false });
});

test("a pane is an editor while Neovim runs in it, never an agent or a mod pane", () => {
  const nvim = { key: "nvim", name: "Neovim", shell: false, agent: false };
  assert.equal(isEditor({ pane: "p1", terminal: "t1", program: nvim }), true);
  assert.equal(isEditor({ pane: "p1", terminal: "t1", program: { key: "shell", shell: true, agent: false } }), false);
  assert.equal(isEditor({ pane: "p1", terminal: "t1", program: { key: "pi", agent: true } }), false);
  assert.equal(isEditor({ pane: "p1", terminal: null, mod: "files", program: nvim }), false);
  assert.equal(isEditor(null), false);
});

test("an editor is named by the file in Neovim's title, then the pane, a named tab, then its folder", () => {
  const row = { title: "", address: "t14n", name: null, tabName: "1", tabNamed: false, cwd: "/Users/e/cppshell" };
  // Neovim's default titlestring, modified or not, and a bare file name.
  assert.equal(editorTitle({ ...row, title: "main.cpp + (~/cppshell/src) - Nvim" }), "main.cpp");
  assert.equal(editorTitle({ ...row, title: "init.lua (~/dotfiles/nvim) - NVIM" }), "init.lua");
  assert.equal(editorTitle({ ...row, title: "shell.cpp" }), "shell.cpp");
  assert.equal(editorTitle({ ...row, title: "~/cppshell/src/shell.cpp" }), "shell.cpp");
  // This repository's nvim/lua/options.lua titles: a file, an Oil folder, nothing open yet.
  assert.equal(editorTitle({ ...row, title: "options.lua - Nvim" }), "options.lua");
  assert.equal(editorTitle({ ...row, title: "src/ - Nvim" }), "src/");
  assert.equal(editorTitle({ ...row, title: "100% - Nvim" }), "100%");
  assert.equal(editorTitle({ ...row, title: "Nvim" }), "cppshell");
  // No title (the app reports an untitled terminal by its address): the folder.
  assert.equal(editorTitle(row), "cppshell");
  assert.equal(editorTitle({ ...row, title: "t14n" }), "cppshell");
  assert.equal(editorTitle({ ...row, title: "nvim" }), "cppshell");
  assert.equal(editorTitle({ ...row, tabName: "notes", tabNamed: true }), "notes");
  assert.equal(editorTitle({ ...row, name: "scratch", tabName: "notes", tabNamed: true }), "scratch");
  assert.equal(editorTitle({ ...row, cwd: null }), "Neovim");
});

test("a Space's rows go tab by tab, then pane by pane, conversations and editors mixed", () => {
  const rows = [
    { tab: "tab1", pane: "p1", kind: "agent" },
    { tab: "tab2", pane: "p4", kind: "agent" },
    { tab: "tab1", pane: "p2", kind: "editor" },
    { tab: "tab2", pane: "p3", kind: "editor" },
  ];
  const sorted = byTab(rows, ["tab1", "tab2"], ["p1", "p2", "p3", "p4"]);
  assert.deepEqual(sorted.map((r) => r.pane), ["p1", "p2", "p3", "p4"]);
  // Tabs in the Space's order, not the panes' order.
  assert.deepEqual(byTab(rows, ["tab2", "tab1"], ["p1", "p2", "p3", "p4"]).map((r) => r.pane), ["p3", "p4", "p1", "p2"]);
  // An unknown tab or pane goes last, in its first order.
  assert.deepEqual(byTab([{ tab: "x", pane: "q" }, ...rows], ["tab1", "tab2"], ["p1", "p2", "p3"]).map((r) => r.pane), ["p1", "p2", "p3", "p4", "q"]);
});

test("a Pi conversation stays out of the sidebar until it starts", () => {
  const fresh = { task_summary: "New conversation" };
  assert.equal(unstarted(fresh, "idle"), true);
  // Its first request: the title is being generated, then it works.
  assert.equal(unstarted({ ...fresh, task_summary_pending: "1" }, "idle"), false);
  assert.equal(unstarted(fresh, "working"), false);
  assert.equal(unstarted(fresh, "review"), false);
  assert.equal(unstarted(fresh, "blocked"), false);
  // Naming failed: it has requests but kept the empty title.
  assert.equal(unstarted({ ...fresh, task_summary_error: "no model selected" }, "idle"), false);
  assert.equal(unstarted({ task_summary: "Repair login redirect" }, "idle"), false);
  // Other agents have no task summary.
  assert.equal(unstarted({}, "idle"), false);
  assert.equal(unstarted(undefined, "idle"), false);
});

test("a Space row names its branch, main included, unless its name or pull request says it", () => {
  const g = (branch) => ({ name: "dotfiles", branch });
  assert.deepEqual(gitWhere(g("main"), { name: ".config" }), { repo: "dotfiles", branch: "main" });
  assert.deepEqual(gitWhere(g("master"), { name: "dotfiles" }), { repo: "", branch: "master" });
  assert.deepEqual(gitWhere(g("spike"), { name: ".config" }), { repo: "dotfiles", branch: "spike" });
  assert.deepEqual(gitWhere(g(null), { name: ".config" }), { repo: "dotfiles", branch: "detached" });
  // A worktree under its repository, named after its branch or showing its pull request.
  assert.deepEqual(gitWhere(g("fix-login"), { tree: true, name: "Fix-Login" }), { repo: "", branch: "" });
  assert.deepEqual(gitWhere(g("fix-login"), { tree: true, name: "#4 Fix login", pr: { number: 4 } }), { repo: "", branch: "" });
  assert.deepEqual(gitWhere(g("fix-login"), { tree: true, name: "login work" }), { repo: "", branch: "fix-login" });
});

test("a worktree moves among its repository's worktrees and stops at either end", () => {
  const rows = [
    { id: "main", repo: "r", nested: false },
    { id: "w1", repo: "r", nested: true },
    { id: "w2", repo: "r", nested: true },
    { id: "other", repo: "s", nested: true },
  ];
  assert.deepEqual(worktreeMove(rows, "w2", "up"), { neighbour: "w1" });
  assert.deepEqual(worktreeMove(rows, "w1", "down"), { neighbour: "w2" });
  assert.equal(worktreeMove(rows, "w1", "up").message, "Already the first worktree");
  assert.equal(worktreeMove(rows, "w2", "down").message, "Already the last worktree");
  assert.equal(worktreeMove(rows, "main", "down").message, "Only a linked worktree moves, within its repository");
});

test("Shift-click picks the rows from the Space you are in, Cmd-click adds or drops one", () => {
  const order = ["a", "b", "c", "d", "e"];
  const shift = { range: true };
  const cmd = { toggle: true };
  // 10:00: you are in b. Shift-click d picks b, c and d.
  let s = pickClick({}, order, "d", shift, "b");
  assert.deepEqual(s, { picked: ["b", "c", "d"], anchor: "b" });
  // Shift-click a instead: the range turns round the same anchor.
  assert.deepEqual(pickClick(s, order, "a", shift, "b").picked, ["a", "b"]);
  // Cmd-click c drops it; Cmd-click e adds it and is the next range's anchor.
  s = pickClick(s, order, "c", cmd, "b");
  assert.deepEqual(s.picked, ["b", "d"]);
  s = pickClick(s, order, "e", cmd, "b");
  assert.deepEqual(s, { picked: ["b", "d", "e"], anchor: "e" });
  // Shift-click c now picks c..e alone; with Cmd too it adds them to the picks.
  assert.deepEqual(pickClick(s, order, "c", shift, "b").picked, ["c", "d", "e"]);
  assert.deepEqual(pickClick(s, order, "c", { range: true, toggle: true }, "b").picked, ["b", "c", "d", "e"]);
  // A plain click drops every pick.
  assert.deepEqual(pickClick(s, order, "a", {}, "b"), { picked: [], anchor: null });
});

test("a pick range starts at the clicked row when neither anchor nor current Space is drawn", () => {
  const order = ["a", "b", "c"];
  assert.deepEqual(pickClick({ anchor: "gone" }, order, "b", { range: true }, "elsewhere"), { picked: ["b"], anchor: "b" });
  // Rows no longer drawn drop out; a click on one changes nothing else.
  assert.deepEqual(pickClick({ picked: ["a", "gone"], anchor: "a" }, order, "gone", { toggle: true }), { picked: ["a"], anchor: "a" });
});

test("a key in the group bar's tips and menu reads as the docs write it", () => {
  assert.equal(keyHint("ctrl-a shift-d"), "C-a D");
  assert.equal(keyHint("ctrl-a shift-;"), "C-a :");
  assert.equal(keyHint("ctrl-a ctrl-x"), "C-a C-x");
  assert.equal(keyHint("cmd-b"), "Cmd+B");
  assert.equal(keyHint("cmd-shift-enter"), "Cmd+Shift+Enter");
  assert.equal(keyHint("cmd-shift-w"), "Cmd+Shift+W");
  assert.equal(keyHint(""), "");
  assert.equal(keyHint(undefined), "");
});

// The tree itself, outside the app (its init is not run): only nest() is used.
const { default: SpacesTree } = await loadMod("spaces-tree");

test("a folded repository's worktrees stay listed but hidden, so folding can slide them shut", () => {
  const tree = new SpacesTree();
  tree.foldedRepos = new Set(["r"]);
  const main = { w: { id: "main" }, g: { repo: "r", linked: false } };
  const wt = (id, active = false) => ({ w: { id, active }, g: { repo: "r", linked: true } });
  const hidden = (rows) => rows.map((r) => [r.w.id, Boolean(r.hidden)]);
  assert.deepEqual(hidden(tree.nest([main, wt("w1"), wt("w2")], true)), [["main", false], ["w1", true], ["w2", true]]);
  // The shown Space keeps its repository open; the full list (folding off) hides nothing.
  assert.deepEqual(hidden(tree.nest([main, wt("w1", true), wt("w2")], true)), [["main", false], ["w1", false], ["w2", false]]);
  assert.deepEqual(hidden(tree.nest([main, wt("w1"), wt("w2")], false)), [["main", false], ["w1", false], ["w2", false]]);
});

test("a fan-out's workers hang under the conversation that started them; shut, only those that need me show", () => {
  const tree = new SpacesTree();
  tree.foldedRepos = new Set();
  const wt = (id, { repo = "r", active = false } = {}) => ({ w: { id, active }, g: { repo, linked: true } });
  const main = { w: { id: "main" }, g: { repo: "r", linked: false } };
  // 10:00: the coordinator in worktree c starts three workers; o is an unrelated worktree.
  const rows = tree.nest([main, wt("c"), wt("o"), wt("w1"), wt("w2"), wt("w3")], true);
  const agents = [["tc", "c"], ["to", "o"], ["t1", "w1"], ["t2", "w2"], ["t3", "w3"]].map(([address, space]) => ({ address, space }));
  const worker = (state) => ({ [FANOUT_LABEL]: "tc", ...(state ? { [FANOUT_STATE]: state } : {}) });
  // 11:00: w1's PR is ready, w2 asks me a question, w3 has written no state yet and finished a turn.
  const labels = { t1: worker("ready"), t2: worker("needs-you"), t3: worker(), to: {} };
  const view = ({ rows }) => rows.map((r) => [r.w.id, Boolean(r.hidden), r.fanout ? r.fanout.depth : 0, Boolean(r.fanout?.last)]);
  const shut = fanOut(rows, { agents, labels, dots: { t3: "review" } });
  assert.deepEqual(view(shut), [
    ["main", false, 0, false], ["c", false, 0, false],
    ["w1", true, 1, false], ["w2", false, 1, true], ["w3", true, 1, false],
    ["o", false, 0, false],
  ]);
  assert.deepEqual(shut.fans, { tc: { workers: 3, shown: 1, spaced: 1 } });
  // Under the coordinator conversation's title, one step in from the worktree's own conversations.
  const w2 = shut.rows.find((r) => r.w.id === "w2");
  assert.equal(w2.fanout.icon, 44 + 19);
  assert.equal(convIndent(w2), 44 + 19 + 22);
  assert.equal(w2.fanout.sameRepo, true);
  // The repository's chevron counts only the worktrees still under it (c and o).
  assert.equal(shut.rows[0].kids, 2);
  // Open: every worker, the last one closing the line.
  const opened = fanOut(rows, { agents, labels, open: new Set(["tc"]) });
  assert.deepEqual(view(opened).filter(([id]) => id.startsWith("w")), [["w1", false, 1, false], ["w2", false, 1, false], ["w3", false, 1, true]]);
  // Shut, a worker shows when its dot is blocked, its state is blocked, or it is the shown Space.
  const shownIds = (out) => out.rows.filter((r) => r.fanout && !r.hidden).map((r) => r.w.id);
  assert.deepEqual(shownIds(fanOut(rows, { agents, labels: { ...labels, t2: worker("working") }, dots: { t1: "blocked" } })), ["w1"]);
  assert.deepEqual(shownIds(fanOut(rows, { agents, labels: { ...labels, t2: worker("blocked") } })), ["w2"]);
  const active = tree.nest([main, wt("c"), wt("w1"), wt("w3", { active: true })], true);
  assert.deepEqual(shownIds(fanOut(active, { agents, labels: { ...labels, t3: worker("working") } })), ["w3"]);
});

test("a worker stays where it was without its coordinator, and nothing is lost to odd labels", () => {
  const tree = new SpacesTree();
  tree.foldedRepos = new Set();
  const wt = (id, repo = "r") => ({ w: { id }, g: { repo, linked: true } });
  const ids = (out) => out.rows.map((r) => [r.w.id, r.fanout ? r.fanout.depth : 0]);
  const agent = (address, space) => ({ address, space });
  // The coordinator's Space is in the other environment (not listed): w1 stays put.
  assert.deepEqual(ids(fanOut([wt("w1"), wt("o")], { agents: [agent("tc", "c"), agent("t1", "w1")], labels: { t1: { [FANOUT_LABEL]: "tc" } } })),
    [["w1", 0], ["o", 0]]);
  // A worker in another repository's main checkout (an audit) keeps that repository's worktrees under it.
  const other = { w: { id: "m2" }, g: { repo: "r2", linked: false } };
  const rows = tree.nest([wt("c"), other, wt("k", "r2")], true);
  assert.deepEqual(ids(fanOut(rows, { agents: [agent("tc", "c"), agent("t2", "m2")], labels: { t2: { [FANOUT_LABEL]: "tc" } } })),
    [["c", 0], ["m2", 0], ["k", 0]]);
  // Another repository's plain Space moves, naming its repository; a worker that coordinates its own fan-out nests one step further.
  const nested = fanOut([wt("c"), wt("x", "r3"), wt("y")], {
    agents: [agent("tc", "c"), agent("tx", "x"), agent("ty", "y")],
    labels: { tx: { [FANOUT_LABEL]: "tc" }, ty: { [FANOUT_LABEL]: "tx" } },
    open: new Set(["tc", "tx"]),
  });
  assert.deepEqual(ids(nested), [["c", 0], ["x", 1], ["y", 2]]);
  assert.equal(nested.rows[1].fanout.sameRepo, false);
  assert.equal(nested.rows[2].fanout.icon, convIndent(nested.rows[1]) + 19);
  // Two conversations naming each other, or one naming itself: every row still listed once.
  const odd = fanOut([wt("a"), wt("b"), wt("s")], {
    agents: [agent("ta", "a"), agent("tb", "b"), agent("ts", "s")],
    labels: { ta: { [FANOUT_LABEL]: "tb" }, tb: { [FANOUT_LABEL]: "ta" }, ts: { [FANOUT_LABEL]: "ts" } },
  });
  assert.deepEqual(odd.rows.map((r) => r.w.id).sort(), ["a", "b", "s"]);
});

test("folded, a worker that needs me shows with the workers above it; a folded repository hides them all", () => {
  const tree = new SpacesTree();
  const wt = (id, active = false) => ({ w: { id, active }, g: { repo: "r", linked: true } });
  const main = { w: { id: "main" }, g: { repo: "r", linked: false } };
  const agents = [["tc", "c"], ["tx", "x"], ["ty", "y"]].map(([address, space]) => ({ address, space }));
  // c started x, and x started y, which now asks me something.
  const labels = { tx: { [FANOUT_LABEL]: "tc" }, ty: { [FANOUT_LABEL]: "tx", [FANOUT_STATE]: "needs-you" } };
  const shownIds = (out) => out.rows.filter((r) => !r.hidden).map((r) => r.w.id);
  tree.foldedRepos = new Set();
  assert.deepEqual(shownIds(fanOut(tree.nest([main, wt("c"), wt("x"), wt("y")], true), { agents, labels })), ["main", "c", "x", "y"]);
  // The repository folded: none of them, though y needs me; going to y shows the way to it.
  tree.foldedRepos = new Set(["r"]);
  assert.deepEqual(shownIds(fanOut(tree.nest([main, wt("c"), wt("x"), wt("y")], true), { agents, labels })), ["main"]);
  assert.deepEqual(shownIds(fanOut(tree.nest([main, wt("c"), wt("x"), wt("y", true)], true), { agents, labels })), ["main", "c", "x", "y"]);
  // A worker kept apart from its coordinator (another environment, in the full order) stays put.
  tree.foldedRepos = new Set();
  const apart = fanOut(tree.nest([main, wt("c"), wt("o"), wt("x")], false), { agents, labels, together: (c, w) => w.w.id !== "x" });
  assert.deepEqual(apart.rows.map((r) => [r.w.id, Boolean(r.fanout)]), [["main", false], ["c", false], ["o", false], ["x", false]]);
  // Going to a worker in another repository, under a coordinator whose repository is folded: the coordinator shows too.
  tree.foldedRepos = new Set(["r"]);
  const away = { w: { id: "x", active: true }, g: { repo: "r2", linked: false } };
  assert.deepEqual(shownIds(fanOut(tree.nest([main, wt("c"), wt("o"), away], true), { agents, labels })), ["main", "c", "x"]);
});

test("the published Space order follows the tree, workers under their coordinator", (t) => {
  // c (a worktree of a) started w, an audit in b's main checkout; b's worktree k is in Personal, u is unrelated.
  const space = (id, folder) => ({ id, name: id, folder, machine: null, tabs: [] });
  const sp = [space("a", "/a"), space("c", "/wt/a/c"), space("u", "/u"), space("w", "/b"), space("k", "/wt/b/k")];
  const env = { active: "work", machine: null, assign: { a: "work", c: "work", u: "work", w: "work", k: "personal" } };
  globalThis.herdrStub = {
    spaces: () => sp,
    panes: () => [],
    agents: () => [{ address: "tc", space: "c", status: "idle" }, { address: "tw", space: "w", status: "idle" }],
    terminals: () => [{ address: "tc", labels: {} }, { address: "tw", labels: { [FANOUT_LABEL]: "tc" } }],
    shared: (k) => (k === "spaces-env" ? env : undefined),
  };
  t.after(() => { delete globalThis.herdrStub; });
  const tree = new SpacesTree();
  tree.foldedRepos = new Set();
  tree.openFanouts = new Set();
  tree.shown = new Set(sp.map((s) => s.id));
  tree.born = {};
  const g = (repo, linked) => ({ name: repo, branch: "main", repo, linked });
  tree.git = Object.fromEntries([["/a", g("a", false)], ["/wt/a/c", g("a", true)], ["/u", g("u", false)], ["/b", g("b", false)], ["/wt/b/k", g("b", true)]]
    .map(([folder, git]) => [JSON.stringify([null, folder]), git]));
  const { full, shown } = tree.ordered();
  assert.deepEqual(shown.map((r) => r.w.id), ["a", "c", "w", "u"]);
  // Work's Spaces in the shown order; Personal's k keeps its place.
  assert.deepEqual(full.map((r) => r.w.id), ["a", "c", "w", "u", "k"]);
  assert.deepEqual(tree.fans, { tc: { workers: 1, shown: 0, spaced: 0 } });
});

test("a worker's state comes from the state line of the status file its coordinator named", () => {
  assert.equal(FANOUT_STATUS, "rho.status");
  assert.equal(statusState("state: ready\nPR: https://github.com/o/r/pull/346 @ abc\nProved: tests"), "ready");
  assert.equal(statusState("state: `needs-you`\nWhich option?"), "needs-you");
  assert.equal(statusState("  State: Blocked"), "blocked");
  assert.equal(statusState("PR: none yet"), null);
  assert.equal(statusState(null), null);
  // 11:00: w1's file says needs-you though its terminal carries no state label: it shows, folded.
  const tree = new SpacesTree();
  tree.foldedRepos = new Set();
  const wt = (id) => ({ w: { id }, g: { repo: "r", linked: true } });
  const agents = [{ address: "tc", space: "c" }, { address: "t1", space: "w1" }, { address: "t2", space: "w2" }];
  const labels = { t1: { [FANOUT_LABEL]: "tc" }, t2: { [FANOUT_LABEL]: "tc", [FANOUT_STATE]: "needs-you" } };
  const shownIds = (out) => out.rows.filter((r) => r.fanout && !r.hidden).map((r) => r.w.id);
  assert.deepEqual(shownIds(fanOut([wt("c"), wt("w1"), wt("w2")], { agents, labels, states: { t1: "needs-you" } })), ["w1", "w2"]);
  // The file is newer than a label left behind: w2's file says ready.
  assert.deepEqual(shownIds(fanOut([wt("c"), wt("w1"), wt("w2")], { agents, labels, states: { t1: "ready", t2: "ready" } })), []);
  // Once next-agent has cleared a worker's dot to idle, it folds away even if its file still says needs-you.
  assert.deepEqual(shownIds(fanOut([wt("c"), wt("w1"), wt("w2")], { agents, labels, states: { t1: "needs-you" }, dots: { t1: "idle", t2: "blocked" } })), ["w2"]);
});

test("a worker started as a tab in its coordinator's Space hangs under the coordinator there", () => {
  const wt = (id) => ({ w: { id }, g: { repo: "r", linked: true } });
  // c holds the coordinator tc and, in tabs 2 and 3, workers t8 and t6; w1 is a worker in its own Space.
  const agents = [
    { address: "tc", space: "c" }, { address: "t8", space: "c" }, { address: "t6", space: "c" }, { address: "to", space: "c" },
    { address: "t1", space: "w1" },
  ];
  const worker = { [FANOUT_LABEL]: "tc" };
  const labels = { t8: worker, t6: worker, t1: worker };
  const shut = fanOut([wt("c"), wt("w1")], { agents, labels, states: { t6: "needs-you", t8: "ready", t1: "ready" } });
  assert.deepEqual(shut.tucked, { t8: { coordinator: "tc", hidden: true }, t6: { coordinator: "tc", hidden: false } });
  assert.deepEqual(shut.fans, { tc: { workers: 3, shown: 1, spaced: 0 } });
  // In the Space: each worker right after its coordinator, the other conversation after them.
  const row = (address) => ({ agent: { address } });
  const view = (rows) => rows.map((x) => [x.agent.address, x.worker ? [x.worker.hidden, x.worker.last] : null]);
  assert.deepEqual(view(tuck([row("t8"), row("tc"), row("to"), row("t6")], shut.tucked, shut.fans)),
    [["tc", null], ["t8", [true, false]], ["t6", [false, true]], ["to", null]]);
  // Open, with w1's Space shown below: the line runs on past the tab workers.
  const opened = fanOut([wt("c"), wt("w1")], { agents, labels, open: new Set(["tc"]) });
  assert.deepEqual(opened.fans, { tc: { workers: 3, shown: 3, spaced: 1 } });
  assert.deepEqual(view(tuck([row("tc"), row("t8"), row("t6")], opened.tucked, opened.fans)),
    [["tc", null], ["t8", [false, false]], ["t6", [false, false]]]);
  // The conversation you are in shows, folded.
  const here = fanOut([wt("c")], { agents: agents.map((a) => (a.address === "t8" ? { ...a, focused: true } : a)), labels });
  assert.equal(here.tucked.t8.hidden, false);
  // Editors and other rows keep their places; nothing is dropped.
  assert.deepEqual(tuck([{ editor: { pane: "p" } }, row("t8")], { t8: { coordinator: "gone", hidden: false } }).length, 2);
  // tc started t8, and t8 started t9 in the same Space, which asks me: t9 sits under t8, and t8 shows with it.
  const deeper = fanOut([wt("c")], {
    agents: [{ address: "tc", space: "c" }, { address: "t8", space: "c" }, { address: "t9", space: "c" }],
    labels: { t8: worker, t9: { [FANOUT_LABEL]: "t8" } }, states: { t9: "needs-you" },
  });
  assert.deepEqual(tuck([row("tc"), row("t9"), row("t8")], deeper.tucked, deeper.fans).map((x) => [x.agent.address, x.worker ? [x.worker.hidden, x.worker.depth] : null]),
    [["tc", null], ["t8", [false, 1]], ["t9", [false, 2]]]);
});

test("the numbered shortcuts and a Space's counts follow the drawn rows, without folded workers", () => {
  const tree = new SpacesTree();
  const w = { id: "c", tabs: [{ id: "tb1" }, { id: "tb2" }, { id: "tb3" }] };
  const agent = (address, tab) => ({ address, space: "c", tab, pane: `p-${address}` });
  // Tab 1: the coordinator, tab 2: another conversation, tab 3: a worker.
  tree.agentList = [agent("to", "tb2"), agent("tw", "tb3"), agent("tc", "tb1")];
  tree.paneList = [{ pane: "p-tc", tab: "tb1" }, { pane: "p-to", tab: "tb2" }, { pane: "p-tw", tab: "tb3" }];
  tree.fans = { tc: { workers: 1, shown: 1, spaced: 0 } };
  tree.tucked = { tw: { coordinator: "tc", hidden: false } };
  assert.deepEqual(tree.drawnAgents(w).map((a) => a.address), ["tc", "tw", "to"]);
  tree.tucked = { tw: { coordinator: "tc", hidden: true } };
  assert.deepEqual(tree.drawnAgents(w).map((a) => a.address), ["tc", "to"]);
});

test("the sidebar publishes each fan-out worker whose coordinator is still there, with its state", () => {
  const agents = ["tc", "t1", "t2", "t3", "mini/tk", "mini/t4"].map((address) => ({ address }));
  const labels = {
    t1: { [FANOUT_LABEL]: "tc" }, t2: { [FANOUT_LABEL]: "tc", [FANOUT_STATE]: "needs-you" },
    t3: { [FANOUT_LABEL]: "gone" }, "mini/t4": { [FANOUT_LABEL]: "tk" },
  };
  // t1's file says ready; t2 has only its label; t3's coordinator closed; mini/t4 runs on mini.
  assert.deepEqual(fanWorkers(agents, labels, { t1: "ready" }), { t1: "ready", t2: "needs-you", "mini/t4": null });
});

test("a fan-out on another computer nests by the ids its labels carry there", () => {
  assert.equal(sameMachine("mini/t2", "t1"), "mini/t1");
  assert.equal(sameMachine("t2", "t1"), "t1");
  assert.equal(sameMachine("mini/t2", "vps/t1"), "vps/t1");
  assert.equal(sameMachine("mini/t2", undefined), undefined);
  const wt = (id) => ({ w: { id }, g: { repo: "r", linked: true } });
  const out = fanOut([wt("mini/c"), wt("mini/w1")], {
    agents: [{ address: "mini/tc", space: "mini/c" }, { address: "mini/t1", space: "mini/w1" }],
    labels: { "mini/t1": { [FANOUT_LABEL]: "tc" } }, open: new Set(["mini/tc"]),
  });
  assert.deepEqual(out.rows.map((r) => [r.w.id, Boolean(r.fanout)]), [["mini/c", false], ["mini/w1", true]]);
  assert.deepEqual(out.fans, { "mini/tc": { workers: 1, shown: 1, spaced: 1 } });
});

test("an opened fan-out stays open in the other copy of the sidebar", (t) => {
  const state = {};
  globalThis.herdrStub = { shared: (k) => state[k], setShared: (k, v) => { state[k] = structuredClone(v); } };
  t.after(() => { delete globalThis.herdrStub; });
  const drawer = new SpacesTree();
  drawer.foldedRepos = drawer.foldedSpaces = drawer.folded = drawer.foldedActivity = new Set();
  drawer.openFanouts = new Set(["tc"]);
  drawer.saveFolds();
  const panel = new SpacesTree();
  panel.adoptShared();
  assert.deepEqual([...panel.openFanouts], ["tc"]);
});

test("activity rows split into Needs you, To review, Saved and Running sections, never idle", () => {
  const items = [
    { address: "t1", dot: "idle", title: "Read one" },
    { address: "t2", dot: "review", title: "Finished first" },
    { address: "t3", dot: "working", title: "Running one" },
    { address: "t4", dot: "blocked", title: "Needs answer" },
    { address: "t5", dot: "review", title: "Finished second" },
    { address: "t6", dot: "working", title: "Running two" },
    { address: "t7", dot: "saved", title: "Come back later" },
  ];
  const grouped = activityGroups(items);
  assert.deepEqual(grouped.blocked.map((x) => x.address), ["t4"]);
  assert.deepEqual(grouped.review.map((x) => x.address), ["t2", "t5"]);
  assert.deepEqual(grouped.saved.map((x) => x.address), ["t7"]);
  assert.deepEqual(grouped.running.map((x) => x.address), ["t3", "t6"]);
  assert.deepEqual(grouped.counts, { blocked: 1, review: 2, saved: 1, running: 2 });
});

test("activity subtitles name the repo, pull request, non-default branch, remote machine and multi-tab", () => {
  assert.equal(
    activityWhere({
      spaceName: "fix-login",
      git: { name: "beacon", branch: "task/fix-login", linked: true },
      pr: { number: 293, title: "Fix login spinner", state: "draft" },
    }),
    "beacon · #293 Fix login spinner",
  );
  assert.equal(
    activityWhere({
      spaceName: "fix-sync",
      git: { name: "beacon", branch: "task/fix-sync", linked: true },
      pr: null,
    }),
    "beacon · fix-sync",
  );
  assert.equal(
    activityWhere({
      spaceName: ".config",
      git: { name: "dotfiles", branch: "main", linked: false },
    }),
    ".config",
  );
  assert.equal(
    activityWhere({
      spaceName: ".config",
      git: { name: "dotfiles", branch: "herdr-sidebar-activity", linked: false },
    }),
    ".config · herdr-sidebar-activity",
  );
  assert.equal(
    activityWhere({
      spaceName: "website",
      git: { name: "website", branch: "main", linked: false },
      tabName: "blog",
      tabNamed: true,
      tabCount: 3,
      machine: "vps",
    }),
    "vps · website · blog",
  );
  assert.equal(
    activityWhere({
      spaceName: "website",
      git: { name: "website", branch: "main", linked: false },
      tabName: "1",
      tabNamed: false,
      tabCount: 2,
    }),
    "website",
  );
});

const { PRS_LABEL, conversationPr, conversationPrs } = await loadMod("spaces-tree");

test("a conversation's pull requests come from pr-strip's label, odd entries dropped", () => {
  assert.equal(PRS_LABEL, "pr-strip.prs");
  const label = JSON.stringify([
    { repo: "acme/web", number: 12, state: "merged", title: "Fix login" },
    { repo: "acme/web", number: 13, state: null, current: true },
    { repo: "acme/web", number: 0, state: "open" },
    { number: 14, state: "open" },
    { repo: "acme/web", number: 15, state: "weird", title: 7 },
  ]);
  assert.deepEqual(conversationPrs({ [PRS_LABEL]: label }), [
    { repo: "acme/web", number: 12, state: "merged", title: "Fix login", current: false },
    { repo: "acme/web", number: 13, state: null, title: "", current: true },
    { repo: "acme/web", number: 15, state: null, title: "", current: false },
  ]);
  assert.deepEqual(conversationPrs({ [PRS_LABEL]: "{" }), []);
  assert.deepEqual(conversationPrs({ [PRS_LABEL]: "{}" }), []);
  assert.deepEqual(conversationPrs({ [PRS_LABEL]: "" }), []);
  assert.deepEqual(conversationPrs(undefined), []);
});

test("a conversation row shows one pull request: the checked-out open one, else the newest open, else the last", () => {
  const pr = (number, state, extra = {}) => ({ repo: "acme/web", number, state, title: `PR ${number}`, current: false, ...extra });
  assert.equal(conversationPr([]), null);
  assert.equal(conversationPr(undefined), null);

  // A stack of three open ones with the middle one checked out.
  let shown = conversationPr([pr(50, "open"), pr(56, "draft", { current: true }), pr(57, "open")]);
  assert.deepEqual([shown.pr.number, shown.more, shown.ref], [56, 2, "#56"]);
  assert.equal(shown.tip, "#57 open \u00b7 PR 57\n#56 draft, checked out \u00b7 PR 56\n#50 open \u00b7 PR 50");

  // The checked-out one merged: the newest open one, merged ones not counted.
  shown = conversationPr([pr(45, "merged"), pr(47, "open"), pr(48, "merged", { current: true }), pr(53, "closed")]);
  assert.deepEqual([shown.pr.number, shown.more], [47, 0]);

  // None open: the checked-out one, else the newest.
  assert.equal(conversationPr([pr(45, "merged", { current: true }), pr(47, "merged")]).pr.number, 45);
  assert.equal(conversationPr([pr(45, "merged"), pr(47, "closed")]).pr.number, 47);

  // One gh has not answered for yet counts as open.
  shown = conversationPr([pr(60, "open"), pr(61, null)]);
  assert.deepEqual([shown.pr.number, shown.more], [61, 1]);
  assert.match(shown.tip, /^#61 loading/);

  // Across repositories, the number carries its repository's name.
  shown = conversationPr([pr(70, "open", { repo: "acme/strada-de01" }), pr(118, "open", { repo: "acme/deploy-guardian" })]);
  assert.deepEqual([shown.ref, shown.more], ["deploy-guardian#118", 1]);
  assert.match(shown.tip, /^deploy-guardian#118 open/);
});

test("a top band row names its conversation's own pull request, in the main checkout too", () => {
  const tree = new SpacesTree();
  tree.since = {};
  tree.prs = { w1: { checkout: "/w1", branch: "step-3", pr: { number: 50, title: "Step 3", state: "open" }, at: 1 } };
  const label = (list) => ({ task_summary: "Build review mode", [PRS_LABEL]: JSON.stringify(list) });
  const shown = [
    { w: { id: "main", name: "dotfiles", active: false, tabs: [{ id: "tb1", name: "1", named: false }] }, g: { name: "dotfiles", repo: "r", branch: "main", linked: false } },
    { w: { id: "w1", name: "feat-reviewer-mode", active: false, tabs: [{ id: "tb2", name: "1", named: false }] }, g: { name: "dotfiles", repo: "r", branch: "step-3", linked: true } },
  ];
  const opts = {
    agents: [
      { address: "t1", pane: "p1", space: "main", tab: "tb1", status: "done", title: "π", program: { name: "Pi" }, focused: false },
      { address: "t2", pane: "p2", space: "w1", tab: "tb2", status: "done", title: "π", program: { name: "Pi" }, focused: false },
      { address: "t3", pane: "p3", space: "w1", tab: "tb2", status: "done", title: "π", program: { name: "Pi" }, focused: false },
    ],
    panes: [{ pane: "p1", tab: "tb1" }, { pane: "p2", tab: "tb2" }, { pane: "p3", tab: "tb2" }],
    terminals: [
      { address: "t1", state: "live", labels: label([{ repo: "o/dotfiles", number: 69, state: "open", title: "Shorten goal" }]) },
      { address: "t2", state: "live", labels: label([{ repo: "o/dotfiles", number: 56, state: "open", title: "List speed", current: true }, { repo: "o/dotfiles", number: 57, state: "draft", title: "List warm" }]) },
      { address: "t3", state: "live", labels: { task_summary: "Unrelated question" } },
    ],
    dots: { t1: "review", t2: "review", t3: "review" },
    now: 1_000,
  };
  const where = Object.fromEntries(tree.activity(shown, opts).review.map((x) => [x.address, x.where]));
  assert.deepEqual(where, {
    t1: "dotfiles \u00b7 #69 Shorten goal",
    t2: "dotfiles \u00b7 #56 List speed",
    // Without its own, a conversation keeps its worktree's.
    t3: "dotfiles \u00b7 #50 Step 3",
  });
});

test("state timestamps seed once, hold steady until the dot changes, reset on recycled addresses and prune dead terminals", () => {
  const first = trackSince(
    { stale: { dot: "review", at: 500, created: 10 }, garbage: "bad" },
    [
      { address: "t1", dot: "working", created: 100, seedAt: 1_000 },
      { address: "t2", dot: "review", created: 200, seedAt: null },
    ],
    5_000,
    new Set(["t1", "t2"]),
  );
  assert.deepEqual(first, {
    t1: { dot: "working", at: 1_000, created: 100 },
    t2: { dot: "review", at: 5_000, created: 200 },
  });

  // Unchanged dots keep their timestamp; an empty live set during startup keeps unseen entries.
  const steady = trackSince(first, [{ address: "t1", dot: "working", created: 100, seedAt: 2_000 }], 9_000, new Set());
  assert.equal(steady.t1.at, 1_000);
  assert.equal(steady.t2.at, 5_000);

  // A dot transition stamps now (ignoring old seedAt), and a recycled terminal resets.
  const moved = trackSince(
    steady,
    [
      { address: "t1", dot: "blocked", created: 100, seedAt: 1_000 },
      { address: "t2", dot: "review", created: 999, seedAt: null },
    ],
    12_000,
    new Set(["t1", "t2"]),
  );
  assert.equal(moved.t1.at, 12_000);
  assert.equal(moved.t1.dot, "blocked");
  assert.equal(moved.t2.at, 12_000);
  assert.equal(moved.t2.created, 999);
});

test("folded repositories and folded Spaces still surface their due and running conversations in the top band", () => {
  const tree = new SpacesTree();
  tree.foldedRepos = new Set(["r"]);
  tree.foldedSpaces = new Set(["w1"]);
  tree.prs = { w1: { checkout: "/w1", branch: "fix-a", pr: { number: 42, title: "Fix A", state: "open" }, at: 1_000 } };
  tree.since = {};

  const mainRow = {
    w: { id: "main", name: "app", active: false, tabs: [{ id: "tb1", name: "1", named: false }] },
    g: { name: "app", repo: "r", branch: "main", linked: false },
  };
  const wtRow = {
    w: { id: "w1", name: "fix-a", active: false, tabs: [{ id: "tb2", name: "1", named: false, working_since: 60_000 }] },
    g: { name: "app", repo: "r", branch: "fix-a", linked: true },
  };
  const shown = tree.nest([mainRow, wtRow], true);
  assert.equal(shown[1].hidden, true);

  const model = tree.activity(shown, {
    agents: [
      { address: "t1", pane: "p1", space: "main", tab: "tb1", status: "idle", title: "π - app", program: { name: "Pi" }, focused: false },
      { address: "t2", pane: "p2", space: "w1", tab: "tb2", status: "working", title: "π - fix-a", program: { name: "Pi" }, focused: false },
      { address: "t3", pane: "p3", space: "w1", tab: "tb2", status: "done", title: "π - fix-a", program: { name: "Pi" }, focused: false },
      { address: "t4", pane: "missing", space: "w1", tab: "tb2", status: "blocked", title: "orphan", program: { name: "Pi" }, focused: false },
    ],
    panes: [
      { pane: "p1", tab: "tb1", terminal: "t1", cwd: "/app" },
      { pane: "p2", tab: "tb2", terminal: "t2", cwd: "/w1" },
      { pane: "p3", tab: "tb2", terminal: "t3", cwd: "/w1" },
    ],
    terminals: [
      { address: "t1", state: "live", created_ms: 10, labels: { task_summary: "Idle task" } },
      { address: "t2", state: "live", created_ms: 20, labels: { task_summary: "Port batch worker" } },
      { address: "t3", state: "live", created_ms: 30, labels: { task_summary: "Audit PR threads" } },
    ],
    dots: { t1: "idle", t2: "working", t3: "review", t4: "blocked" },
    now: 300_000,
  });

  assert.equal(model.blocked.length, 0);
  assert.equal(model.review.length, 1);
  assert.equal(model.review[0].address, "t3");
  assert.equal(model.review[0].title, "Audit PR threads");
  assert.equal(model.review[0].where, "app · #42 Fix A");
  assert.equal(model.running.length, 1);
  assert.equal(model.running[0].address, "t2");
  assert.equal(model.running[0].title, "Port batch worker");
  assert.equal(model.running[0].age, "4m");
});

test("invariants hold across generated combinations of dots, ages and repeat observations", () => {
  assert.equal(formatAge(-500), "<1m");
  assert.equal(formatAge(NaN), "<1m");
  assert.equal(formatAge(59_999), "<1m");
  assert.equal(formatAge(8 * 60_000), "8m");
  assert.equal(formatAge(80 * 60_000), "1h 20m");
  assert.equal(formatAge(14 * 3_600_000 + 25 * 60_000), "14h");
  assert.equal(formatAge(50 * 3_600_000), "2d");

  for (const ms of [-1e9, -1, 0, 1, 59_999, 60_000, 3_599_999, 3_600_000, 36_000_000, 86_400_000, 1e11, Infinity, NaN]) {
    const out = formatAge(ms);
    assert.ok(out.length > 0 && !out.includes("-") && !out.includes("NaN"), `bad age for ${ms}: ${out}`);
  }

  const dots = ["idle", "working", "review", "blocked", "saved"];
  for (let mask = 0; mask < 625; mask++) {
    const items = [0, 1, 2, 3].map((i) => ({
      address: `t${i}`,
      dot: dots[Math.floor(mask / 5 ** i) % 5],
      created: 100 + i,
      seedAt: 1_000 + i * 500,
    }));
    const g = activityGroups(items);
    assert.ok(g.blocked.every((x) => x.dot === "blocked"));
    assert.ok(g.review.every((x) => x.dot === "review"));
    assert.ok(g.saved.every((x) => x.dot === "saved"));
    assert.ok(g.running.every((x) => x.dot === "working"));
    assert.equal(g.counts.blocked, g.blocked.length);
    assert.equal(g.counts.review, g.review.length);
    assert.equal(g.counts.saved, g.saved.length);
    assert.equal(g.counts.running, g.running.length);
    assert.equal(g.blocked.length + g.review.length + g.saved.length + g.running.length, items.filter((x) => x.dot !== "idle").length);

    const live = new Set(items.map((x) => x.address));
    const once = trackSince({}, items, 10_000, live);
    const twice = trackSince(once, items, 25_000, live);
    assert.deepEqual(twice, once);
  }
});

const { REVIEW_LABEL, reviewRef, reviewsOf, splitReviews } = await loadMod("spaces-tree");

test("a Space is a review when one of its terminals carries bin/review's label", () => {
  const spaceList = [
    { id: "s1", tabs: [{ id: "tb1" }, { id: "tb2" }] },
    { id: "s2", tabs: [{ id: "tb3" }] },
    { id: "s3", tabs: [{ id: "tb4" }] },
  ];
  const paneList = [
    { pane: "p1", tab: "tb1", terminal: "t1" },
    { pane: "p2", tab: "tb2", terminal: "t2" },
    { pane: "p3", tab: "tb3", terminal: "t3" },
    { pane: "p4", tab: "tb4", terminal: null, mod: "files" },
  ];
  const link = "https://github.com/monoclonalab/dotfiles/pull/8";
  const terminalList = [
    { address: "t1", labels: { task_summary: "Fix login" } },
    { address: "t2", labels: { [REVIEW_LABEL]: link } },
    { address: "t3", labels: {} },
    // A labelled helper shown in no pane marks nothing.
    { address: "t9", labels: { [REVIEW_LABEL]: "https://github.com/a/b/pull/1" } },
  ];
  assert.equal(REVIEW_LABEL, "review.pr");
  assert.deepEqual(reviewsOf(spaceList, paneList, terminalList), { s1: link });
  assert.deepEqual(reviewRef(link), { owner: "monoclonalab", repo: "dotfiles", number: 8 });
  assert.equal(reviewRef("https://github.com/a/b/issues/3"), null);
});

test("a review in a repository's main checkout leaves the tree and never adopts its worktrees", () => {
  const tree = new SpacesTree();
  tree.foldedRepos = new Set();
  const row = (id, linked) => ({ w: { id }, g: { repo: "r", linked } });
  const link = "https://github.com/o/r/pull/8";
  // Only the review sits in the main checkout: the worktree stays at the top level.
  let split = splitReviews([row("review", false), row("w1", true)], { review: link });
  assert.deepEqual(split.review.map((r) => [r.w.id, r.review]), [["review", link]]);
  assert.deepEqual(tree.nest(split.tree, true).map((r) => [r.w.id, r.tree]), [["w1", null]]);
  // With the repository's own Space too, the worktree nests under that one.
  split = splitReviews([row("review", false), row("main", false), row("w1", true)], { review: link });
  assert.deepEqual(tree.nest(split.tree, true).map((r) => [r.w.id, Boolean(r.tree)]), [["main", false], ["w1", true]]);
});

test("a review's finished conversation reads as its repository and pull request in the top band", () => {
  const tree = new SpacesTree();
  tree.since = {};
  const review = {
    w: { id: "rv", name: "#8 Align the window buttons", active: false, tabs: [{ id: "tb1", name: "1", named: false }] },
    g: { name: "dotfiles", repo: "r", branch: "main", linked: false },
    review: "https://github.com/monoclonalab/dotfiles/pull/8",
  };
  const opts = {
    agents: [{ address: "t1", pane: "p1", space: "rv", tab: "tb1", status: "done", title: "π - dotfiles", program: { name: "Pi" }, focused: false }],
    panes: [{ pane: "p1", tab: "tb1", terminal: "t1", cwd: "/dotfiles" }],
    terminals: [{ address: "t1", state: "live", labels: {} }],
    dots: { t1: "review" },
    now: 1_000,
  };
  tree.prs = {};
  assert.equal(tree.activity([review], opts).review[0].where, "dotfiles · #8 Align the window buttons");
  tree.prs = { rv: { checkout: review.review, branch: "review", pr: { number: 8, title: "Align the Herdr window buttons", state: "merged" }, at: 1 } };
  assert.equal(tree.activity([review], opts).review[0].where, "dotfiles · #8 Align the Herdr window buttons");
});

test("the sidebar's grey text moves halfway to the foreground", () => {
  assert.equal(mixHex("#000000", "#ffffff", 0.5), "#808080");
  assert.equal(mixHex("#8c8fa1", "#4c4f69", 0), "#8c8fa1");
  assert.equal(mixHex("#8c8fa1", "#4c4f69", 1), "#4c4f69");
  assert.equal(mixHex("#e6e9ef74", "#4c4f69", 0.5), "#e6e9ef74");
  // Latte: muted becomes Subtext 1, dim the theme's muted (Subtext 0).
  const latte = ink({ foreground: "#4c4f69", muted: "#6c6f85", dim: "#8c8fa1", accent: "#8839ef" });
  assert.deepEqual(latte, { foreground: "#4c4f69", muted: "#5c5f77", dim: "#6c6f85", accent: "#8839ef" });
  // Mocha (dark): the same step makes them lighter.
  const mocha = ink({ foreground: "#cdd6f4", muted: "#a6adc8", dim: "#7f849c" });
  assert.ok(parseInt(mocha.dim.slice(1, 3), 16) > 0x7f);
});

test("a restarted sidebar draws the tree it last knew at once, then asks git again", async (t) => {
  // C-a p to Review mode and back restarts the eric layout's mods. git takes
  // seconds for every Space, and until it answers nothing says which Space is
  // a worktree of which repository.
  const store = new Map();
  const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
  });
  const asked = [];
  const branch = { "/code/app": "main", "/wt/app/fix": "fix" };
  let active = true;
  globalThis.herdrStub = {
    spaces: () => [{ id: "app", name: "app", folder: "/code/app", tabs: [] }, { id: "fix", name: "fix login", folder: "/wt/app/fix", tabs: [] }],
    panes: () => [],
    window: () => ({ active, platform: "macos" }),
    exec: async (command, args, { cwd } = {}) => {
      if (command !== "git") return { code: 1, stdout: "", stderr: "" };
      asked.push(cwd);
      if (args.includes("status")) return { code: 0, stdout: `# branch.head ${branch[cwd]}\n`, stderr: "" };
      if (args.includes("--show-toplevel")) return { code: 0, stdout: `${cwd}\n`, stderr: "" };
      return { code: 0, stdout: "/code/app/.git\n", stderr: "" };
    },
  };
  t.after(() => {
    delete globalThis.herdrStub;
    if (before) Object.defineProperty(globalThis, "localStorage", before);
    else delete globalThis.localStorage;
  });
  const cx = { notify() {}, spawn: (task) => task(cx), timer: { every() {}, after() {} } };
  const settled = async (tree) => { while (tree.refreshing) await new Promise((done) => setImmediate(done)); };
  const shape = (tree) => tree.ordered().shown.map((r) => [r.w.id, r.g?.branch ?? null, Boolean(r.tree)]);
  const nested = [["app", "main", false], ["fix", "fix", true]];

  const first = new SpacesTree();
  first.init({}, cx);
  first.checkNew(cx);
  await settled(first);
  assert.deepEqual(shape(first), nested);

  // Meanwhile the worktree changed branch, and the window is behind another
  // app, so only the restart itself can make the sidebar ask again.
  asked.length = 0;
  branch["/wt/app/fix"] = "fix-2";
  active = false;
  const again = new SpacesTree();
  again.init({}, cx);
  assert.deepEqual(shape(again), nested, "drawn before git answers");
  again.checkNew(cx);
  await settled(again);
  assert.deepEqual([...new Set(asked)].sort(), ["/code/app", "/wt/app/fix"]);
  assert.deepEqual(shape(again), [["app", "main", false], ["fix", "fix-2", true]]);
});

test("a kept git answer of the wrong shape is dropped, not drawn", (t) => {
  const good = { name: "app", branch: "main", ahead: 0, behind: 2, repo: JSON.stringify([null, "/code/app/.git"]), linked: false };
  const kept = { [JSON.stringify([null, "/code/app"])]: good };
  for (const [i, bad] of [{ branch: 42 }, { name: null }, { repo: "{}" }, { ahead: "2" }, { linked: "yes" }, { repo: "not json" }, { repo: [JSON.stringify([null, "/code/app/.git"])] }].entries()) {
    kept[JSON.stringify([null, `/bad/${i}`])] = { ...good, ...bad };
  }
  const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (k) => (k === "git" ? JSON.stringify(kept) : null), setItem() {} } });
  t.after(() => { if (before) Object.defineProperty(globalThis, "localStorage", before); else delete globalThis.localStorage; });
  const tree = new SpacesTree();
  tree.init({}, { notify() {}, spawn() {}, timer: { every() {}, after() {} } });
  assert.deepEqual(tree.git, { [JSON.stringify([null, "/code/app"])]: good });
});

test("the tree shows one computer's Spaces of the active environment", () => {
  const env = { active: "work", assign: { a: "work", "mini/b": "work", c: "personal" }, machine: "mini" };
  const a = { id: "a", machine: null }, b = { id: "mini/b", machine: "mini" }, c = { id: "c", machine: null };
  assert.equal(inView(env, a), false);
  assert.equal(inView(env, b), true);
  assert.equal(inView(env, c), false);
  // The focused Space shows wherever it is.
  assert.equal(inView(env, { ...c, active: true }), true);
  // State from before computers, or none: no computer filter.
  assert.equal(inView({ active: "work", assign: env.assign }, a), true);
  assert.equal(inView(undefined, c), true);
});

test("the activity band lists every computer's Spaces in both environments, the active one's first", () => {
  // Work is active, the sidebar shows mini: the band still lists this
  // computer's Work Space and both computers' Personal ones.
  const env = { active: "work", assign: { a: "work", "mini/b": "work", c: "personal", "mini/d": "personal" }, machine: "mini" };
  const row = (id, machine = null, active = false) => ({ w: { id, machine, active } });
  const rows = [row("c"), row("a"), row("mini/d", "mini"), row("mini/b", "mini"), row("e")];
  const band = bandRows(env, rows);
  assert.deepEqual(band.map((r) => [r.w.id, r.env ?? null]), [
    ["a", null], ["mini/b", null],
    // Unassigned Spaces are Personal, as in the tree.
    ["c", "Personal"], ["mini/d", "Personal"], ["e", "Personal"],
  ]);
  // The focused Space counts as the active environment's, untagged.
  assert.deepEqual(bandRows(env, [row("c", null, true), row("a")]).map((r) => [r.w.id, r.env ?? null]), [["c", null], ["a", null]]);
  // No environments yet: every Space, untagged, in order.
  assert.deepEqual(bandRows(undefined, rows), rows);
});

test("a band row from the other environment carries its name", () => {
  const tree = new SpacesTree();
  tree.since = {};
  tree.prs = {};
  const space = (id) => ({ id, name: id, active: false, tabs: [{ id: `tb-${id}`, name: "1", named: false }] });
  const model = tree.activity([{ w: space("w"), g: null }, { w: space("p"), g: null, env: "Personal" }], {
    agents: [
      { address: "t1", pane: "p1", space: "w", tab: "tb-w", status: "working", title: "π - w", program: { name: "Pi" }, focused: false },
      { address: "t2", pane: "p2", space: "p", tab: "tb-p", status: "blocked", title: "π - p", program: { name: "Pi" }, focused: false },
    ],
    panes: [{ pane: "p1", tab: "tb-w", terminal: "t1", cwd: "/w" }, { pane: "p2", tab: "tb-p", terminal: "t2", cwd: "/p" }],
    terminals: [{ address: "t1", state: "live", labels: {} }, { address: "t2", state: "live", labels: {} }],
    dots: { t1: "working", t2: "blocked" },
    now: 1_000,
  });
  assert.equal(model.running[0].env, null);
  assert.equal(model.blocked[0].env, "Personal");
});

// The eric layout's shape around the sidebar: the panel (C-a b pins the
// sidebar there) and the drawer floating over the work area.
const ericTree = ({ hidden = true, active = "sidebar", drawer = true, panelPx = 291 } = {}) => ({
  id: "root",
  children: [{
    id: "work",
    children: [
      { id: "tabs", size: { px: 42 } },
      {
        id: "work-body",
        floating: drawer ? [{ id: "sidebar-drawer", content: { mod: "spaces-tree" }, edge: "right", peek: 10 }] : undefined,
        children: [{ id: "main" }, { id: "panel", hidden, size: { px: panelPx }, min: 280, max: 900, children: [{ id: "panel-body", active, children: [{ id: "sidebar" }, { id: "files" }] }] }],
      },
      { id: "status", size: { px: 0 } },
    ],
  }],
});

test("one copy of the sidebar is live: the drawer, or the panel's while C-a b pins it there", () => {
  // Not pinned: the drawer.
  assert.equal(liveCopy(ericTree(), true), true);
  assert.equal(liveCopy(ericTree(), false), false);
  // Pinned: the panel's; the drawer draws nothing.
  assert.equal(liveCopy(ericTree({ hidden: false }), true), false);
  assert.equal(liveCopy(ericTree({ hidden: false }), false), true);
  // The panel showing Files: the drawer still.
  assert.equal(liveCopy(ericTree({ hidden: false, active: "files" }), true), true);
  assert.equal(liveCopy(ericTree({ hidden: false, active: "files" }), false), false);
  // No drawer (another layout, herdr-app check): the panel's, pinned or not.
  assert.equal(liveCopy(ericTree({ drawer: false }), false), true);
  assert.equal(liveCopy(null, false), true);
});

test("the drawer is as wide as the panel and as tall as the work area", () => {
  // Measured on 0.1.18 at zoom 0.7: a 928 px high window, its float 12 px in
  // from the top and bottom of the work area below the 42 px tab bar.
  assert.deepEqual(drawerSize(ericTree(), { width: 1462, height: 928 }, 0.7), { width: 291, height: 1246 });
  assert.equal(drawerSize(ericTree(), { width: 1462, height: 928 }, 1).height, 928 - 42 - 24 - 13);
  // The panel's limits hold; no width yet is the layout's default.
  assert.equal(drawerSize(ericTree({ panelPx: 100 }), null, 1).width, 280);
  assert.equal(drawerSize(ericTree({ panelPx: null }), null, 1).width, 368);
  // No window (tests, herdr-app check): a fixed height.
  assert.equal(drawerSize(ericTree(), null, 1).height, 480);
});

test("the drawer is opaque over the panes", () => {
  assert.equal(opaque("#e6e9ef74"), "#e6e9ef");
  assert.equal(opaque("#e6e9ef"), "#e6e9ef");
  assert.equal(opaque(undefined), undefined);
});

test("the resting copy asks git nothing, and asks it everything once C-a b makes it live", async (t) => {
  const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => null, setItem() {} } });
  let pinned = false;
  const asked = [];
  globalThis.herdrStub = {
    layout: () => ericTree({ hidden: !pinned }),
    spaces: () => [{ id: "app", name: "app", folder: "/code/app", tabs: [] }],
    panes: () => [],
    exec: async (command, args, { cwd } = {}) => {
      if (command !== "git") return { code: 1, stdout: "", stderr: "" };
      asked.push(cwd);
      if (args.includes("status")) return { code: 0, stdout: "# branch.head main\n", stderr: "" };
      if (args.includes("--show-toplevel")) return { code: 0, stdout: `${cwd}\n`, stderr: "" };
      return { code: 0, stdout: "/code/app/.git\n", stderr: "" };
    },
  };
  t.after(() => {
    delete globalThis.herdrStub;
    if (before) Object.defineProperty(globalThis, "localStorage", before);
    else delete globalThis.localStorage;
  });
  const cx = { notify() {}, spawn: (task) => task(cx), timer: { every() {}, after() {} } };
  const settled = async (tree) => { while (tree.refreshing) await new Promise((done) => setImmediate(done)); };
  // The panel's copy, while the drawer is live.
  const panel = new SpacesTree();
  panel.init({}, cx);
  panel.tick(cx);
  await settled(panel);
  assert.equal(panel.awake, false);
  assert.deepEqual(asked, []);
  // C-a b pins the sidebar: the panel's copy wakes and asks.
  pinned = true;
  panel.tick(cx);
  await settled(panel);
  assert.equal(panel.awake, true);
  assert.deepEqual([...new Set(asked)], ["/code/app"]);
  // Unpinned again: it rests and asks nothing more.
  asked.length = 0;
  pinned = false;
  panel.tick(cx);
  panel.tick(cx);
  await settled(panel);
  assert.equal(panel.awake, false);
  assert.deepEqual(asked, []);
  // Pinned once more: what it knew is asked again.
  pinned = true;
  panel.tick(cx);
  await settled(panel);
  assert.deepEqual([...new Set(asked)], ["/code/app"]);
});

test("a fold made in one copy shows in the other; folds kept before are shared once", (t) => {
  const kept = new Map([["folded.repos", JSON.stringify(["repo-a"])]]);
  const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  let storage = kept;
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v) } });
  const state = {};
  globalThis.herdrStub = { shared: (k) => state[k], setShared: (k, v) => { state[k] = structuredClone(v); } };
  t.after(() => {
    delete globalThis.herdrStub;
    if (before) Object.defineProperty(globalThis, "localStorage", before);
    else delete globalThis.localStorage;
  });
  const cx = { notify() {}, spawn() {}, timer: { every() {}, after() {} } };
  // The panel's copy has the folds from before; the drawer's storage is its own and empty.
  const panel = new SpacesTree();
  panel.init({}, cx);
  assert.deepEqual(state["spaces-tree.folds"], { machines: [], spaces: [], repos: ["repo-a"], activity: [] });
  storage = new Map();
  const drawer = new SpacesTree();
  drawer.init({}, cx);
  assert.deepEqual([...drawer.foldedRepos], ["repo-a"]);
  // Folding a Space in the drawer: the panel's copy draws it folded too.
  drawer.foldedSpaces.add("w1");
  drawer.saveFolds();
  panel.adoptShared();
  assert.deepEqual([...panel.foldedSpaces], ["w1"]);
  assert.deepEqual([...panel.foldedRepos], ["repo-a"]);
});

test("the list's thumb is as long as the share shown and moves with the scroll", () => {
  // Everything fits: no thumb.
  assert.equal(thumbGeometry(600, 600, 0), null);
  assert.equal(thumbGeometry(0, 900, 0), null);
  // Half the list shown: half as long, at the top, then at the bottom.
  assert.deepEqual(thumbGeometry(600, 1200, 0), { top: 0, height: 300 });
  assert.deepEqual(thumbGeometry(600, 1200, 600), { top: 300, height: 300 });
  // A long list keeps a thumb you can see.
  assert.equal(thumbGeometry(600, 60000, 0).height, 24);
});

test("the drawer opens when the pointer rests at the window's right edge, and shuts once it leaves", () => {
  // A 1462 px wide window at zoom 0.7; the drawer is 291 px wide.
  const zone = (x, open) => pointerZone(x, 1462, 0.7, 291, open);
  assert.equal(zone(1461, false), "edge");
  assert.equal(zone(1453, false), "edge"); // within 14 px (9.8 window px)
  assert.equal(zone(1445, false), "away"); // terminal text starts about here
  // On the open drawer it stays; past its left side it is away.
  assert.equal(zone(1300, true), "over");
  assert.equal(zone(1300, false), "away");
  assert.equal(zone(1000, true), "away");

  // 10:00:00.000 the pointer reaches the edge; passing through opens nothing.
  let step = revealStep(null, "edge", 0, false);
  assert.equal(step.act, null);
  step = revealStep(step.memo, "away", 50, false);
  assert.equal(step.act, null);
  // It rests there: open after the dwell.
  step = revealStep(step.memo, "edge", 100, false);
  step = revealStep(step.memo, "edge", 100 + DRAWER_DWELL - 1, false);
  assert.equal(step.act, null);
  step = revealStep(step.memo, "edge", 100 + DRAWER_DWELL, false);
  assert.equal(step.act, "open");
  // On the drawer, and a moment off it and back: it stays.
  step = revealStep(step.memo, "over", 1000, true);
  step = revealStep(step.memo, "away", 1100, true);
  step = revealStep(step.memo, "over", 1200, true);
  assert.equal(step.act, null);
  // Off it for good: shut after the linger.
  step = revealStep(step.memo, "away", 2000, true);
  assert.equal(revealStep(step.memo, "away", 2000 + DRAWER_LINGER - 1, true).act, null);
  assert.equal(revealStep(step.memo, "away", 2000 + DRAWER_LINGER, true).act, "close");
});

test("the list shows the focused row with a little room, else its Space's row", () => {
  const rows = [
    { key: "space-a", height: 30 }, { key: "conv-t1", height: 24 },
    { key: "space-b", height: 30 }, { key: "conv-t2", height: 0 }, { key: "conv-t3", height: 24 },
  ];
  // t3 starts after 30 + 24 + 30 + 0 = 84 px; 8 px of room either side.
  assert.deepEqual(revealSpan(rows, ["conv-t3", "space-b"]), { top: 76, height: 40 });
  // t2 is folded away (no height): its Space's row instead.
  assert.deepEqual(revealSpan(rows, ["conv-t2", "space-b"]), { top: 46, height: 46 });
  // No conversation (a shell); the room above the first row stops at the top.
  assert.deepEqual(revealSpan(rows, [null, "space-a"]), { top: 0, height: 38 });
  assert.equal(revealSpan(rows, ["conv-t9", "space-z"]), null);
  // In view: inside what shows, scrolled `at` px with `view` px showing.
  assert.equal(spanShows({ top: 76, height: 40 }, 0, 100), false);
  assert.equal(spanShows({ top: 76, height: 40 }, 16, 100), true);
  assert.equal(spanShows({ top: 76, height: 40 }, 80, 100), false);
  // Not laid out yet: nothing shows.
  assert.equal(spanShows({ top: 0, height: 38 }, 0, 0), false);
});

test("a jump keeps the row it went to in view until you scroll the list yourself", (t) => {
  const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => null, setItem() {} } });
  let focus = { space: "b", tab: "tb", pane: "p3", terminal: "t3" };
  const agent = (n, space, tab) => ({ address: `t${n}`, pane: `p${n}`, space, tab, status: "idle", title: `task ${n}`, program: { name: "Pi" }, focused: focus.pane === `p${n}` });
  globalThis.herdrStub = {
    spaces: () => [
      { id: "a", name: "a", folder: "/a", active: false, tabs: [{ id: "ta", name: "1" }] },
      { id: "b", name: "b", folder: "/b", active: true, tabs: [{ id: "tb", name: "1" }] },
    ],
    panes: () => [
      { pane: "p1", tab: "ta", terminal: "t1", cwd: "/a" },
      { pane: "p2", tab: "tb", terminal: "t2", cwd: "/b" },
      { pane: "p3", tab: "tb", terminal: "t3", cwd: "/b" },
      { pane: "p4", tab: "tb", terminal: "t4", cwd: "/b", program: { key: "shell", shell: true } },
    ],
    agents: () => [agent(1, "a", "ta"), agent(2, "b", "tb"), agent(3, "b", "tb")],
    terminals: () => [1, 2, 3, 4].map((n) => ({ address: `t${n}`, state: "live", labels: {} })),
    focused: () => focus,
  };
  t.after(() => {
    delete globalThis.herdrStub;
    if (before) Object.defineProperty(globalThis, "localStorage", before);
    else delete globalThis.localStorage;
  });
  // Frames it asks to draw again (follow looking a frame later).
  let again = 0;
  const cx = { notify() {}, spawn() {}, timer: { every() {}, after: () => { again += 1; } } };
  const tree = new SpacesTree();
  tree.init({}, cx);
  // The list's handle as the app last laid it out: 100 px showing, scrolled `y`.
  const asked = [];
  let y = 0;
  tree.scroll = { scroll_to_item: (i) => asked.push(i), offset: () => ({ x: 0, y }), viewport_size: () => ({ width: 300, height: 100 }) };
  // The rows as the list stacks them, and the span the marker covers.
  const rows = () => {
    tree.adoptShared();
    tree.drawn = new Set();
    tree.before = null;
    tree.agentList = tree.listed();
    tree.paneList = herdrStub.panes();
    tree.terminalList = herdrStub.terminals();
    tree.heights = [];
    tree.grouped({}, false, tree.ordered().shown);
    return tree.heights.map((r) => [r.key, r.height]);
  };
  assert.deepEqual(rows(), [["space-a", 30], ["conv-t1", 24], ["space-b", 30], ["conv-t2", 24], ["conv-t3", 24]]);
  // With another computer, each computer's header comes before its rows.
  tree.machines = [{ name: "mini", state: "connected" }];
  assert.deepEqual(rows(), [["machine-local", 26], ["space-a", 30], ["conv-t1", 24], ["space-b", 30], ["conv-t2", 24], ["conv-t3", 24],
    ["machine-mini", 26], ["machine-loading-mini", 28]]);
  tree.machines = [];

  // 10:00: C-a u goes to t3, below the 100 px showing (its row and room: 100 to
  // 140). The list is asked to scroll to the marker after its 2 Space cards,
  // and to draw again a frame later to see that it did.
  tree.render(cx);
  assert.deepEqual(asked, [2]);
  assert.equal(again, 1);
  // The scroll ran (40 px). A moment later the rows move (spaces-env switches
  // environments): it asks again, and the app leaves a row that shows alone.
  y = 40;
  tree.render(cx);
  assert.deepEqual(asked, [2, 2]);
  assert.equal(again, 1);
  // 10:01: you scroll back to the top yourself: the list stays there.
  y = 0;
  tree.unfollow();
  tree.render(cx);
  tree.render(cx);
  assert.deepEqual(asked, [2, 2]);
  // 10:02: you click t1 in the top band. Its row already shows: asked, nothing to look at again.
  focus = { space: "a", tab: "ta", pane: "p1", terminal: "t1" };
  tree.render(cx);
  assert.deepEqual(asked, [2, 2, 2]);
  assert.equal(again, 1);
  // 10:03: C-a U goes back to t3, and the scroll is lost (the drawer is still
  // sliding out): it looks again each frame, 10 frames at most.
  focus = { space: "b", tab: "tb", pane: "p3", terminal: "t3" };
  for (let i = 0; i < 20; i++) tree.render(cx);
  assert.equal(again, 1 + 10);
  // 10:04: a shell in Space b, folded: its Space's row (46 to 92), which shows,
  // so nothing to look at again.
  again = 0;
  focus = { space: "b", tab: "tb", pane: "p4", terminal: "t4" };
  tree.foldedSpaces.add("b");
  tree.saveFolds();
  rows();
  assert.deepEqual(revealSpan(tree.heights, ["edit-p4", "space-b"]), { top: 46, height: 46 });
  tree.render(cx);
  assert.equal(again, 0);
});

test("picked rows are shared, so the group bar, the menu and the keys act on the same ones", (t) => {
  const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => null, setItem() {} } });
  const ran = [];
  const opened = [];
  let shared = { "spaces-env": { active: "personal" } };
  let focus = { space: "b", tab: "tb", pane: "pb", terminal: "xb" };
  const ids = ["a", "b", "c", "d"];
  globalThis.herdrStub = {
    spaces: () => ids.map((id) => ({ id, name: id, folder: `/${id}`, active: id === "b", tabs: [{ id: `t${id}`, name: "1" }] })),
    panes: () => ids.map((id) => ({ pane: `p${id}`, tab: `t${id}`, terminal: `x${id}`, cwd: `/${id}` })),
    agents: () => ids.map((id) => ({ address: `x${id}`, pane: `p${id}`, space: id, tab: `t${id}`, status: id === "c" ? "done" : "idle",
      title: `task ${id}`, program: { name: "Pi" }, focused: focus.terminal === `x${id}` })),
    terminals: () => ids.map((id) => ({ address: `x${id}`, state: "live", labels: {} })),
    focused: () => focus,
    run: (name, args) => ran.push(args ? [name, args] : [name]),
    openOverlay: (o) => opened.push(o),
    shared: (key) => shared[key],
    setShared: (key, value) => { shared = { ...shared, [key]: value }; },
  };
  t.after(() => {
    delete globalThis.herdrStub;
    if (before) Object.defineProperty(globalThis, "localStorage", before);
    else delete globalThis.localStorage;
  });
  const cx = { notify() {}, spawn() {}, timer: { every() {}, after() {} } };
  const tree = new SpacesTree();
  tree.init({}, cx);
  tree.scroll = { scroll_to_item() {}, offset: () => ({ x: 0, y: 0 }), viewport_size: () => ({ width: 300, height: 400 }) };
  const shift = { modifiers: { shift: true } };
  const cmd = { modifiers: { platform: true } };
  const click = (id, e = {}) => {
    tree.clickSpace({ id }, e);
    tree.render(cx);
  };
  const talk = (id, e = {}) => {
    tree.clickConversation({ address: `x${id}`, pane: `p${id}` }, e);
    tree.render(cx);
  };
  const spacesPicked = () => shared["spaces-tree.picked"];
  const talksPicked = () => shared["spaces-tree.picked-conversations"];
  tree.render(cx);
  assert.deepEqual(tree.pickOrder, ["a", "b", "c", "d"]);
  assert.deepEqual(tree.talkOrder, ["xa", "xb", "xc", "xd"]);
  // You are in b. Shift-click d picks b, c and d; Cmd-click c drops it.
  click("d", shift);
  assert.deepEqual(spacesPicked(), ["b", "c", "d"]);
  click("c", cmd);
  assert.deepEqual(spacesPicked(), ["b", "d"]);
  // A right-click on one of them opens the group's menu, with both and the other environment.
  tree.rightClick("spaces", "d", () => assert.fail("not its own menu"));
  assert.equal(opened.at(-1).mod, "spaces-menu");
  assert.deepEqual(opened.at(-1).props.ids, ["b", "d"]);
  assert.equal(opened.at(-1).props.dest, "work");
  assert.deepEqual(opened.at(-1).props.worktrees, []);
  // Deselect in that menu (or a key once it has acted) empties the shared picks.
  shared = { ...shared, "spaces-tree.picked": [] };
  tree.render(cx);
  assert.equal(tree.picksOf("spaces").size, 0);
  // A right-click on a row not picked drops the picks and opens its own menu.
  click("a", cmd);
  click("c", cmd);
  let own = 0;
  tree.rightClick("spaces", "d", () => { own += 1; });
  assert.equal(own, 1);
  assert.deepEqual(spacesPicked(), []);
  // A plain click drops the picks and goes there.
  click("a", cmd);
  ran.length = 0;
  click("c");
  assert.deepEqual(spacesPicked(), []);
  assert.deepEqual(ran, [["space.select", { id: "c" }]]);

  // Conversations pick the same way, from the one you are in (xb), and
  // picking them drops the picked Spaces.
  click("a", cmd);
  talk("d", shift);
  assert.deepEqual(talksPicked(), ["xb", "xc", "xd"]);
  assert.deepEqual(spacesPicked(), []);
  tree.rightClick("conversations", "xc", () => assert.fail("not its pane menu"));
  assert.equal(opened.at(-1).props.kind, "conversations");
  assert.deepEqual(opened.at(-1).props.ids, ["xb", "xc", "xd"]);
  assert.deepEqual(opened.at(-1).props.dots, ["idle", "review", "idle"]);
  // A plain click on a conversation drops them and goes there.
  ran.length = 0;
  talk("a");
  assert.deepEqual(talksPicked(), []);
  assert.deepEqual(ran, [["pane.focus", { pane: "pa" }]]);

  // A press elsewhere: plain in the sidebar or any left press outside it drops
  // the picks; one with Shift or Cmd, or a right press outside, keeps them.
  talk("a", cmd);
  assert.equal(tree.clickAway({ button: "left", modifiers: { shift: true } }, false), false);
  assert.equal(tree.clickAway({ button: "right", modifiers: {} }, true), false);
  assert.deepEqual(talksPicked(), ["xa"]);
  assert.equal(tree.clickAway({ button: "left", modifiers: {} }, false), true);
  assert.deepEqual(talksPicked(), []);
  click("a", cmd);
  assert.equal(tree.clickAway({ button: "left", modifiers: { shift: true } }, true), true);
  assert.deepEqual(spacesPicked(), []);

  // A picked row that leaves the list (sent to Work elsewhere) is no longer picked.
  click("a", cmd);
  click("d", cmd);
  shared = { ...shared, "spaces-env": { active: "personal", assign: { d: "work" } } };
  tree.render(cx);
  assert.equal(tree.pickOrder.includes("d"), false);
  assert.deepEqual(spacesPicked(), ["a"]);
  // The drawer sliding shut drops them, so no key acts on picks out of sight.
  tree.slide(false, cx);
  assert.deepEqual(spacesPicked(), []);
});

test("activitySummary keeps blocked, review and the running count for tab-bar", () => {
  const act = activityGroups([
    { address: "t1", pane: "p1", dot: "blocked", title: "migrate", where: "app · main", env: "Work", since: 1000, age: "3m", focused: false, strong: true },
    { address: "t2", pane: "p2", dot: "review", title: "fix login", where: "app", env: null, since: 2000, age: "1m", focused: false, strong: true },
    { address: "t3", pane: "p3", dot: "saved", title: "later", where: "", env: null, since: 3000, age: "2h", focused: false, strong: false },
    { address: "t4", pane: "p4", dot: "working", title: "build", where: "", env: null, since: 4000, age: "1m", focused: true, strong: false },
  ]);
  assert.deepEqual(activitySummary(act), {
    blocked: [{ address: "t1", pane: "p1", dot: "blocked", title: "migrate", where: "app · main", env: "Work", age: "3m", focused: false }],
    review: [{ address: "t2", pane: "p2", dot: "review", title: "fix login", where: "app", env: null, age: "1m", focused: false }],
    running: 1,
  });
});
