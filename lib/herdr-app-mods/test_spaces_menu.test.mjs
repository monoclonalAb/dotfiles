// node --test lib/herdr-app-mods/*.test.mjs
// The sidebar's group menu and dialog for picked rows, and the keys that do the same.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { loadMod } from "./load.mjs";

const { default: SpacesMenu, closePlan, menuItems, removeNote, worktreeFacts } = await loadMod("spaces-menu");

test("the menu on picked Spaces moves, removes their worktrees or closes them all", () => {
  const items = menuItems({ kind: "spaces", ids: ["a", "b", "c"], dest: "work", worktrees: ["b", "c"],
    keys: { move: "C-a :", close: "C-a D", remove: "C-a C-g" } });
  assert.deepEqual(items.map((it) => it.label), ["Move 3 Spaces to Work", "Deselect", "Remove 2 worktrees\u2026", "Close 3 Spaces\u2026"]);
  assert.equal(items[0].command, "spaces-env.move:work=a,b,c");
  assert.equal(items[0].hint, "C-a :");
  assert.equal(items[1].unpick, true);
  // Remove asks in this mod's dialog, for the worktrees alone.
  assert.deepEqual(items[2].dialog, { action: "remove", ids: ["b", "c"] });
  assert.equal(items[2].hint, "C-a C-g");
  // Close goes through spaces-env, which asks once before closing them all.
  assert.equal(items[3].command, "spaces-env.close:a,b,c");
  assert.equal(items[3].hint, "C-a D");
  // No worktree picked: no Remove, and the line goes above Close.
  const plain = menuItems({ kind: "spaces", ids: ["a"], dest: null, worktrees: [] });
  assert.deepEqual(plain.map((it) => [it.label, Boolean(it.rule)]), [["Deselect", false], ["Close 1 Space\u2026", true]]);
  assert.deepEqual(menuItems({ ids: [] }), []);
  assert.deepEqual(menuItems(), []);
});

test("the menu on picked conversations saves, marks read or closes them all", () => {
  const ids = ["t1", "t2"];
  const keys = { save: "C-a m", close: "C-a c" };
  assert.deepEqual(menuItems({ kind: "conversations", ids, dots: ["review", "idle"], keys }).map((it) => it.label),
    ["Save 2 conversations for later", "Mark 2 conversations read", "Deselect", "Close 2 conversations\u2026"]);
  const items = menuItems({ kind: "conversations", ids, dots: ["review", "idle"], keys });
  assert.equal(items[0].command, "next-agent.save:t1,t2");
  assert.equal(items[0].hint, "C-a m");
  assert.equal(items[1].command, "next-agent.read:t1,t2");
  assert.deepEqual(items[3].dialog, { action: "close", ids });
  assert.equal(items[3].hint, "C-a c");
  // Nothing unread: no Mark read. All saved: Remove from Saved, as C-a m would.
  assert.deepEqual(menuItems({ kind: "conversations", ids, dots: ["idle", "working"] }).map((it) => it.label),
    ["Save 2 conversations for later", "Deselect", "Close 2 conversations\u2026"]);
  const saved = menuItems({ kind: "conversations", ids, dots: ["saved", "saved"] });
  assert.deepEqual(saved.map((it) => it.label), ["Remove 2 conversations from Saved", "Deselect", "Close 2 conversations\u2026"]);
  assert.equal(saved[0].command, "next-agent.read:t1,t2");
});

test("only a linked worktree, unlocked and where its terminals are, can be removed", () => {
  const ok = (out) => ({ ok: true, out });
  const top = ok("/w/fix");
  const common = ok("/r/.git");
  const list = "worktree /r\nHEAD 1\nbranch refs/heads/main\n\nworktree /w/fix\nHEAD 2\nbranch refs/heads/fix";
  assert.deepEqual(worktreeFacts({ top, common, list, status: "", branch: "fix" }), { top: "/w/fix", main: "/r", branch: "fix", dirty: 0 });
  assert.equal(worktreeFacts({ top, common, list, status: " M a\n?? b\n", branch: "fix" }).dirty, 2);
  assert.deepEqual(worktreeFacts({ top: { ok: false, out: "" }, common }), { skip: "not in a git repository" });
  assert.deepEqual(worktreeFacts({ top: ok("/r"), common }), { skip: "a main checkout, not a worktree" });
  // Its Space was made there, but its terminals now work in another checkout:
  // the row the sidebar showed may not be this worktree.
  assert.deepEqual(worktreeFacts({ top, common, here: "/w/other", list }), { skip: "its terminals work in another checkout" });
  assert.deepEqual(worktreeFacts({ top, common, list: `${list}\nlocked` }), { skip: "locked" });
  assert.deepEqual(worktreeFacts({ top, common, list: `${list}\nlocked on a stick` }), { skip: "locked: on a stick" });
  // What the dialog says about each.
  assert.deepEqual(removeNote(null), { text: "checking\u2026", tone: "dim", go: false });
  assert.deepEqual(removeNote({ skip: "locked" }), { text: "Stays: locked.", tone: "dim", go: false });
  assert.deepEqual(removeNote({ top: "/w/fix", dirty: 3, branch: "fix" }), { text: "3 uncommitted changes: they will be lost.", tone: "blocked", go: true });
  assert.deepEqual(removeNote({ top: "/w/fix", dirty: 0, branch: "fix" }), { text: "Branch fix stays.", tone: "muted", go: true });
});

test("closing picked conversations closes their panes, and a Space whose panes are all picked whole", () => {
  const agents = [
    { address: "t1", pane: "p1", space: "s1" },
    { address: "t2", pane: "p2", space: "s1" },
    { address: "t3", pane: "p3", space: "s2" },
  ];
  const panes = [
    { pane: "p1", tab: "a" }, { pane: "p2", tab: "a" }, { pane: "p9", tab: "b" }, // s1 keeps a shell in tab b
    { pane: "p3", tab: "c" },
  ];
  const spaces = [{ id: "s1", tabs: [{ id: "a" }, { id: "b" }] }, { id: "s2", tabs: [{ id: "c" }] }];
  assert.deepEqual(closePlan(["t1", "t3"], agents, panes, spaces), { spaces: ["s2"], panes: ["p1"] });
  assert.deepEqual(closePlan(["t1", "t2"], agents, panes, spaces), { spaces: [], panes: ["p1", "p2"] });
  assert.deepEqual(closePlan(["gone"], agents, panes, spaces), { spaces: [], panes: [] });
});

test("the keys act on the picks in the eric layout, and stay the app's own elsewhere", () => {
  const keys = JSON.parse(readFileSync(new URL("../../herdr-app/keys.json", import.meta.url), "utf8"));
  const eric = keys["layout:eric"];
  assert.equal(eric["ctrl-a shift-d"], "spaces-env.close");
  assert.equal(eric["ctrl-a shift-;"], "spaces-env.send");
  assert.equal(eric["ctrl-a ctrl-g"], "pane-keys.worktree:remove");
  assert.equal(eric["ctrl-a m"], "next-agent.toggle-unread");
  assert.equal(eric["ctrl-a c"], "pane-keys.close");
  assert.equal(eric["cmd-shift-w"], "pane-keys.close");
  assert.equal(keys.global["ctrl-a shift-d"], "space.close");
  assert.equal(keys.global["ctrl-a c"], "pane.close");
  assert.equal(keys.global["cmd-shift-w"], "pane.close");
});

test("the dialog asks git about each picked Space, draws, and removes only what it showed", async (t) => {
  const ran = [];
  const gits = [];
  let p = { action: "remove", ids: ["s1", "s2"] };
  const answers = {
    "rev-parse --show-toplevel": (cwd) => (cwd === "/w/fix" ? "/w/fix" : "/r"),
    "rev-parse --path-format=absolute --git-common-dir": () => "/r/.git",
    "worktree list --porcelain": () => "worktree /r\n\nworktree /w/fix\nbranch refs/heads/fix",
    "symbolic-ref --short -q HEAD": () => "fix",
  };
  globalThis.herdrStub = {
    props: () => p,
    spaces: () => [{ id: "s1", name: "fix", folder: "/w/fix", tabs: [{ id: "a" }] }, { id: "s2", name: "repo", folder: "/r", tabs: [{ id: "b" }] }],
    panes: () => [{ pane: "p1", tab: "a", terminal: "t1", cwd: "/w/fix" }, { pane: "p2", tab: "b", terminal: "t2", cwd: "/r" }],
    agents: () => [{ address: "t1", pane: "p1", space: "s1", status: "done", title: "Fix login" }],
    terminals: () => [],
    run: (name, args) => ran.push([name, args]),
    exec: async (cmd, args, opts) => {
      gits.push(args.join(" "));
      if (args.includes("status")) return { code: 0, stdout: "", stderr: "" };
      const key = Object.keys(answers).find((k) => args.join(" ").endsWith(k));
      return key ? { code: 0, stdout: answers[key](opts.cwd), stderr: "" } : { code: 0, stdout: "", stderr: "" };
    },
  };
  t.after(() => { delete globalThis.herdrStub; });
  const cx = { notify() {}, spawn() {}, sleep: async () => {}, focus_handle: () => ({ focus() {} }) };
  const dialog = new SpacesMenu();
  dialog.init({}, cx);
  for (const row of dialog.rows) row.facts = await dialog.inspect(row.id);
  assert.deepEqual(dialog.rows.map((r) => r.facts), [{ top: "/w/fix", main: "/r", branch: "fix", dirty: 0 }, { skip: "a main checkout, not a worktree" }]);
  assert.ok(dialog.render(cx));
  // Removing it: its Space closes first, then git removes the folder, without --force.
  const outcome = await dialog.removeOne(dialog.rows[0], cx);
  assert.deepEqual(outcome, { ok: true, text: "Removed; branch fix stays." });
  assert.deepEqual(ran, [["space.close", { id: "s1", confirmed: true }]]);
  assert.equal(gits.at(-1), "worktree remove /w/fix");
  // The conversations dialog draws too.
  p = { action: "close", ids: ["t1"] };
  const close = new SpacesMenu();
  close.init({}, cx);
  assert.deepEqual(close.rows.map((r) => [r.name, r.where, r.dot]), [["Fix login", "fix", "review"]]);
  assert.ok(close.render(cx));
  // And the menu, from props without an action.
  p = { kind: "spaces", ids: ["s1", "s2"], worktrees: ["s1"] };
  const menu = new SpacesMenu();
  menu.init({}, cx);
  assert.ok(menu.render(cx));
});
