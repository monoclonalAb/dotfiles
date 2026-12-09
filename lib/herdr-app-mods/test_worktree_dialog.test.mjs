// node --test lib/herdr-app-mods/*.test.mjs
// worktree-dialog: Enter in Remove worktree closes the dialog and the Space at
// once; deleting the folder (seconds for a checkout with node_modules) happens
// after, without the dialog.
import assert from "node:assert/strict";
import test from "node:test";
import { loadMod } from "./load.mjs";

const { default: WorktreeDialog } = await loadMod("worktree-dialog");

const main = "/Users/eric/Desktop/projects/DE/ckc-de04";
const top = "/Users/eric/.herdr/worktrees/ckc-de04/fix-uptick-images-and-forwards";
const settle = async (rounds = 5) => { for (let i = 0; i < rounds; i++) await new Promise((r) => setImmediate(r)); };
const removing = ([args]) => args[0] === "worktree" && args[1] === "remove";

// A stand-in app showing one worktree Space with one live terminal, and git
// answering as it does for that worktree. `removal`: what `git worktree
// remove` answers (a promise that never settles: a deletion still going).
// The terminal stops `stopsAfter` looks after the Space closes.
function fakeApp({ dirty = false, removal = { code: 0, stdout: "", stderr: "" }, stopsAfter = 2 } = {}) {
  const calls = { git: [], run: [], closed: [], notes: [] };
  let looks = 0;
  const closed = () => calls.run.some(([name]) => name === "space.close");
  const stopped = () => closed() && looks >= stopsAfter;
  const ok = (stdout) => ({ code: 0, stdout, stderr: "" });
  const answer = (args) => {
    const line = args.join(" ");
    if (line === "rev-parse --show-toplevel") return ok(`${top}\n`);
    if (line === "rev-parse --path-format=absolute --git-common-dir") return ok(`${main}/.git\n`);
    if (line.endsWith("status --porcelain")) return ok(dirty ? " M src/mail.ts\n" : "");
    if (line === "rev-parse --absolute-git-dir") return ok(`${main}/.git/worktrees/fix-uptick-images-and-forwards\n`);
    if (line.includes("--get-regexp")) return { code: 1, stdout: "", stderr: "" }; // no submodules
    if (line.endsWith("worktree list --porcelain")) {
      return ok(`worktree ${main}\nHEAD 1111111\nbranch refs/heads/main\n\nworktree ${top}\nHEAD 2222222\nbranch refs/heads/fix-uptick-images-and-forwards\n`);
    }
    if (line.startsWith("worktree remove")) return removal;
    throw new Error(`unexpected git ${line}`);
  };
  globalThis.herdrStub = {
    props: () => ({ space: "sp1", folder: top, action: "remove", overlay: "o1" }),
    spaces: () => [{ id: "sp1", name: "fix uptick images", folder: top, machine: null, active: true, tabs: [{ id: "tb1" }] }],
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
    run: (name, args) => { calls.run.push([name, args]); return null; },
    closeOverlay: (id) => { calls.closed.push(id); return null; },
    notify: (n) => { calls.notes.push(n); return "n1"; },
  };
  return calls;
}

const cx = { notify() {}, spawn: (task) => { task(cx); }, sleep: () => settle(1), focus_handle: () => ({ focus() {} }), timer: { after() {}, every() {} } };

// Opens the dialog as Remove worktree does, waits for its checks, presses Enter.
async function pressEnter() {
  const dialog = new WorktreeDialog();
  dialog.init({}, cx);
  await settle();
  dialog.key({ key: "enter" }, cx);
  await settle();
  return dialog;
}

test("Enter in Remove worktree closes the dialog and the Space at once, before the folder is deleted", async () => {
  const app = fakeApp({ removal: new Promise(() => {}) });
  await pressEnter();
  assert.deepEqual(app.run.find(([name]) => name === "space.close"), ["space.close", { id: "sp1", confirmed: true }]);
  assert.deepEqual(app.closed, ["o1"], "the dialog is gone while the folder is still being deleted");
});
