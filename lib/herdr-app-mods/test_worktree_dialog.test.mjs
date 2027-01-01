// node --test lib/herdr-app-mods/*.test.mjs
// worktree-dialog: Enter in Remove worktree closes the dialog and the Space at
// once; deleting the folder (seconds for a checkout with node_modules) happens
// after, without the dialog.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { loadMod } from "./load.mjs";

const { default: WorktreeDialog } = await loadMod("worktree-dialog");
const { default: PaneKeys } = await loadMod("pane-keys");

const main = "/Users/eric/Desktop/projects/DE/acme-de01";
const top = "/Users/eric/.herdr/worktrees/acme-de01/fix-report-images-and-forwards";
const settle = async (rounds = 5) => { for (let i = 0; i < rounds; i++) await new Promise((r) => setImmediate(r)); };
const removing = ([args]) => args[0] === "worktree" && args[1] === "remove";

// A stand-in app showing one worktree Space with one live terminal, and git
// answering as it does for that worktree. `removal`: what `git worktree
// remove` answers (a promise that never settles: a deletion still going).
// The terminal stops `stopsAfter` looks after the Space closes.
function fakeApp({ dirty = false, dirtyAtEnter = dirty, removal = { code: 0, stdout: "", stderr: "" }, stopsAfter = 2 } = {}) {
  const calls = { git: [], run: [], closed: [], notes: [] };
  // Mod commands ("worktree-dialog.remove:…") reach that mod's nextCommand().
  const commands = [];
  let waiting = null;
  let looks = 0;
  const closed = () => calls.run.some(([name]) => name === "space.close");
  const stopped = () => closed() && looks >= stopsAfter;
  const ok = (stdout) => ({ code: 0, stdout, stderr: "" });
  const answer = (args) => {
    const line = args.join(" ");
    if (line === "rev-parse --show-toplevel") return ok(`${top}\n`);
    if (line === "rev-parse --path-format=absolute --git-common-dir") return ok(`${main}/.git\n`);
    if (line.endsWith("status --porcelain")) return ok((calls.git.filter(([a]) => a.at(-1) === "--porcelain").length > 1 ? dirtyAtEnter : dirty) ? " M src/mail.ts\n" : "");
    if (line === "rev-parse --absolute-git-dir") return ok(`${main}/.git/worktrees/fix-report-images-and-forwards\n`);
    if (line.includes("--get-regexp")) return { code: 1, stdout: "", stderr: "" }; // no submodules
    if (line.endsWith("worktree list --porcelain")) {
      return ok(`worktree ${main}\nHEAD 1111111\nbranch refs/heads/main\n\nworktree ${top}\nHEAD 2222222\nbranch refs/heads/fix-report-images-and-forwards\n`);
    }
    if (line.startsWith("worktree remove")) return typeof removal === "function" ? removal() : removal;
    throw new Error(`unexpected git ${line}`);
  };
  globalThis.herdrStub = {
    props: () => ({ space: "sp1", folder: top, action: "remove", overlay: "o1" }),
    spaces: () => [{ id: "sp1", name: "fix report images", folder: top, machine: null, active: true, tabs: [{ id: "tb1" }] }],
    panes: () => [{ pane: "p1", tab: "tb1", terminal: "t5", cwd: top }],
    terminals: () => {
      if (closed()) looks++;
      return stopped() ? [] : [{ address: "t5", state: "live" }];
    },
    exec: async (command, args, options) => {
      assert.equal(command, "git");
      calls.git.push([args, options, { stopped: stopped() }]);
      return answer(args);
    },
    run: (name, args) => {
      calls.run.push([name, args]);
      if (name.startsWith("worktree-dialog.")) {
        commands.push(name.slice("worktree-dialog.".length));
        if (waiting) waiting(commands.shift());
      }
      return null;
    },
    nextCommand: () => (commands.length ? Promise.resolve(commands.shift()) : new Promise((r) => { waiting = r; })),
    closeOverlay: (id) => { calls.closed.push(id); return null; },
    notify: (n) => { calls.notes.push(n); return "n1"; },
  };
  return calls;
}

const context = { notify() {}, spawn: (task) => { task(context); }, sleep: () => settle(1), focus_handle: () => ({ focus() {} }), timer: { after() {}, every() {} } };

// Opens the dialog as Remove worktree does, waits for its checks, presses Enter.
async function pressEnter(cx = context) {
  const dialog = new WorktreeDialog();
  dialog.init({}, cx);
  await settle();
  dialog.key({ key: "enter" }, cx);
  await settle();
  return dialog;
}

// The copy in the eric layout's status bar, taking what dialogs hand it.
async function startWorker(cx = context) {
  globalThis.herdrStub.props = () => ({ part: "worker" });
  new WorktreeDialog().init({}, cx);
  await settle(20);
}

test("Enter in Remove worktree closes the dialog and the Space at once, before the folder is deleted", async () => {
  const app = fakeApp({ removal: new Promise(() => {}) });
  await pressEnter();
  assert.deepEqual(app.run.find(([name]) => name === "space.close"), ["space.close", { id: "sp1", confirmed: true }]);
  assert.deepEqual(app.closed, ["o1"], "the dialog is gone while the folder is still being deleted");
});

test("the status bar's copy deletes the folder once the Space's terminal has stopped, and says nothing when that works", async () => {
  const app = fakeApp({ stopsAfter: 3 });
  await pressEnter();
  await startWorker();
  const removal = app.git.filter(removing);
  assert.equal(removal.length, 1);
  assert.deepEqual(removal[0], [["worktree", "remove", top], { cwd: main, on: null, timeout: 600000 }, { stopped: true }]);
  assert.deepEqual(app.notes, []);
});

test("uncommitted changes the dialog warned about are deleted with it (--force), as in the app's dialog", async () => {
  const app = fakeApp({ dirty: true });
  await pressEnter();
  await startWorker();
  assert.deepEqual(app.git.filter(removing).map(([args]) => args), [["worktree", "remove", "--force", top]]);
});

test("changes made after the dialog opened keep it open and close nothing, as in the app's dialog", async () => {
  const app = fakeApp({ dirty: false, dirtyAtEnter: true });
  const dialog = await pressEnter();
  await startWorker();
  assert.equal(dialog.error, "It changed since this opened. Enter again removes it anyway.");
  assert.deepEqual(app.closed, []);
  assert.deepEqual(app.run, []);
  assert.deepEqual(app.git.filter(removing), []);
});

test("a removal git fails shows a toast naming the worktree, with git's reason", async () => {
  // What git says when a file in the folder can't be deleted (chflags uchg).
  const reason = `error: failed to delete '${top}': Operation not permitted`;
  const app = fakeApp({ removal: { code: 255, stdout: "", stderr: reason } });
  await pressEnter();
  await startWorker();
  assert.equal(app.notes.length, 1);
  assert.equal(app.notes[0].level, "error");
  assert.equal(app.notes[0].title, "Worktree fix-report-images-and-forwards not removed");
  assert.equal(app.notes[0].body, reason);
});

test("a removal Herdr can't run (the other computer went away) still shows a toast", async () => {
  const app = fakeApp({ removal: () => Promise.reject(new Error("machine erics-macbook-pro-2 is unreachable")) });
  await pressEnter();
  await startWorker();
  assert.deepEqual(app.notes.map((n) => [n.title, n.body]),
    [["Worktree fix-report-images-and-forwards not removed", "Error: machine erics-macbook-pro-2 is unreachable"]]);
});

test("a terminal still running 10 s after its Space closed keeps the folder, with a toast", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 0 });
  const app = fakeApp({ stopsAfter: Infinity });
  const slow = { ...context, spawn: (task) => { task(slow); }, sleep: async (ms) => { t.mock.timers.tick(ms); await settle(1); } };
  await pressEnter(slow);
  await startWorker(slow);
  await settle(400);
  assert.deepEqual(app.git.filter(removing), []);
  assert.equal(app.notes.length, 1);
  assert.equal(app.notes[0].title, "Worktree fix-report-images-and-forwards not removed");
  assert.equal(app.notes[0].body, "Its terminals hadn't stopped 10 s after its Space closed. C-a g in its repository opens it again.");
});

test("C-a g, G and C-g open this dialog, in the eric layout, whose status bar holds the copy that finishes removals", () => {
  const keys = JSON.parse(readFileSync(new URL("../../herdr-app/keys.json", import.meta.url), "utf8"));
  assert.deepEqual(["ctrl-a g", "ctrl-a shift-g", "ctrl-a ctrl-g"].map((k) => keys["layout:eric"][k]),
    ["pane-keys.worktree:open", "pane-keys.worktree:new", "pane-keys.worktree:remove"]);
  for (const k of ["ctrl-a g", "ctrl-a shift-g", "ctrl-a ctrl-g"]) assert.equal(keys.global[k], undefined, "only where the worker is");
  const overlays = [];
  globalThis.herdrStub = {
    focused: () => ({ pane: "p1", tab: "tb1", cwd: top }),
    spaces: () => [{ id: "sp1", active: true }],
    openOverlay: (spec) => { overlays.push(spec); return "o1"; },
  };
  for (const action of ["open", "new", "remove"]) new PaneKeys().command(`worktree:${action}`, context);
  assert.deepEqual(overlays.map((o) => [o.mod, o.props.action]), [["worktree-dialog", "open"], ["worktree-dialog", "new"], ["worktree-dialog", "remove"]]);
  const blocks = [];
  const walk = (node) => { if (node?.content?.mod) blocks.push(node.content); (node?.children ?? []).forEach(walk); };
  walk(JSON.parse(readFileSync(new URL("../../herdr-app/layouts/eric.json", import.meta.url), "utf8")));
  assert.deepEqual(blocks.filter((b) => b.mod === "worktree-dialog"), [{ mod: "worktree-dialog", props: { part: "worker" } }]);
});
