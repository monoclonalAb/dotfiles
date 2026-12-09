// node --test lib/herdr-app-mods/*.test.mjs
// popups: C-a t in another computer's Space runs Pi Tasks there and opens the
// Space the form hands back; C-a v / C-a V review an agent on the computer it
// runs on; C-a C-x opens the worktree clean-up.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { loadMod } from "./load.mjs";

const { default: Popups, machineOf, addressOn, launcherVersion, handsOff, handedOffSpace, formEnded } = await loadMod("popups");

const there = "/Users/eric";
const argv = ["/usr/bin/env", "HERDR_TASK_ID=1234", "HERDR_TASK_BACKEND=app", "/bin/sh", `${there}/dotfiles/herdr/plugins/task-launcher/launch.sh`, "run"];
const space = { name: "fix login spinner", folder: `${there}/.herdr/worktrees/beacon/task-fix-login-spinner`, argv };
const waitReply = (reason) => ({ code: 0, stdout: JSON.stringify({ ended: reason === "exit", reason }), stderr: "" });

// A stand-in app and other computer: records what the mod asks of them.
function fakeApp({ version = "0.3.0-local", handoffAfter = 2, exitAfter = 99 } = {}) {
  const calls = { hc: [], exec: [], reads: [], run: [], overlays: [], notes: [] };
  let waits = 0;
  globalThis.herdrStub = {
    spaces: () => [{ id: "sp1", machine: null }, { id: "erics-macbook-pro-2/sp9", machine: "erics-macbook-pro-2" }],
    // hc(args) and exec(command, args, options) share one stand-in.
    exec: async (first, args, options) => {
      if (Array.isArray(first)) {
        calls.hc.push(first);
        if (first[0] === "run") return { code: 0, stdout: JSON.stringify({ address: "erics-macbook-pro-2/t7" }), stderr: "" };
        if (first[0] === "wait") return waitReply(++waits >= exitAfter ? "exit" : "timeout");
        return { code: 0, stdout: "", stderr: "" };
      }
      calls.exec.push([first, args, options]);
      if (first === "/bin/sh") return version ? { code: 0, stdout: `${there}\nid = "martinro.task-launcher"\nversion = "${version}"\n`, stderr: "" }
        : { code: 1, stdout: `${there}\n`, stderr: "cat: No such file or directory" };
      return { code: 0, stdout: "", stderr: "" };
    },
    readTextFile: async (path, options) => {
      calls.reads.push([path, options]);
      return waits >= handoffAfter ? JSON.stringify(space) : null;
    },
    run: (name, args) => { calls.run.push([name, args]); return null; },
    openOverlay: (spec) => { calls.overlays.push(spec); return "o1"; },
    notify: (n) => { calls.notes.push(n); return "n1"; },
  };
  return calls;
}

test("a Space's computer comes from its machine; this computer's Spaces have none", () => {
  const list = [{ id: "sp1", machine: null }, { id: "erics-macbook-pro-2/sp9", machine: "erics-macbook-pro-2" }];
  assert.equal(machineOf("sp1", list), null);
  assert.equal(machineOf("erics-macbook-pro-2/sp9", list), "erics-macbook-pro-2");
  assert.equal(machineOf("gone", list), null);
});

test("only a launcher that hands Spaces back (0.3 or later) is started on another computer", () => {
  assert.deepEqual(launcherVersion('id = "x"\nversion = "0.3.0-local"\n'), [0, 3]);
  assert.equal(handsOff(launcherVersion('version = "0.3.0-local"')), true);
  assert.equal(handsOff(launcherVersion('version = "1.0.0"')), true);
  assert.equal(handsOff(launcherVersion('version = "0.2.0-local"')), false);
  assert.equal(handsOff(launcherVersion('min_herdr_version = "0.8.2"')), false, "not the launcher's own version");
  assert.equal(handsOff(launcherVersion("")), false);
});

test("a handed-off Space needs a folder and a program; an empty name is left to the app", () => {
  assert.deepEqual(handedOffSpace(JSON.stringify(space)), space);
  assert.deepEqual(handedOffSpace(JSON.stringify({ ...space, name: "" })), { folder: space.folder, argv });
  assert.throws(() => handedOffSpace(JSON.stringify({ ...space, folder: "beacon" })), /no folder/);
  assert.throws(() => handedOffSpace(JSON.stringify({ ...space, argv: [] })), /no program/);
  assert.throws(() => handedOffSpace(JSON.stringify({ ...space, argv: ["sh", 1] })), /no program/);
  assert.throws(() => handedOffSpace("{"));
});

test("the form has ended when hc wait says it exited or it is gone; a lost connection is an error", () => {
  assert.equal(formEnded(waitReply("timeout")), false);
  assert.equal(formEnded(waitReply("exit")), true);
  assert.equal(formEnded({ code: 3, stdout: JSON.stringify({ error: { kind: "not_found", message: 'no terminal "t7"' } }), stderr: "" }), true);
  assert.throws(() => formEnded({ code: 1, stdout: JSON.stringify({ error: { kind: "unreachable", message: "machine offline" } }), stderr: "" }), /machine offline/);
  assert.throws(() => formEnded({ code: 1, stdout: "", stderr: "hc: broken" }), /hc: broken/);
});

test("C-a t in another computer's Space runs the form there, in that Space's folder", async () => {
  const calls = fakeApp();
  globalThis.herdrStub.focused = () => ({ space: "erics-macbook-pro-2/sp9", cwd: `${there}/beacon` });
  const popups = new Popups();
  const waiting = [];
  popups.openHandedOff = async (...args) => { waiting.push(args); };
  await popups.command("task");
  assert.deepEqual(calls.exec[0][2], { on: "erics-macbook-pro-2" }, "the launcher is looked up there");
  const [run] = calls.hc;
  const handoff = run.find((a) => a.startsWith("HERDR_TASK_HANDOFF=")).slice("HERDR_TASK_HANDOFF=".length);
  assert.match(handoff, /^\/Users\/eric\/\.local\/state\/herdr\/plugins\/martinro\.task-launcher\/handoffs\/[a-z0-9-]+\.json$/);
  assert.deepEqual(run.slice(0, run.indexOf("--")), ["run", "--bg", "--json", "--no-parent", "--no-notify", "--rm",
    "--on", "erics-macbook-pro-2", "--cwd", `${there}/beacon`, "--label", "herdr-app.popup=1"]);
  assert.deepEqual(run.slice(run.indexOf("--") + 1), ["/usr/bin/env",
    `PATH=${there}/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin`,
    "HERDR_TASK_BACKEND=handoff", `HERDR_TASK_HANDOFF=${handoff}`,
    `HERDR_TASK_SOURCE=${JSON.stringify({ cwd: `${there}/beacon`, workspaceId: "erics-macbook-pro-2/sp9" })}`,
    "/bin/sh", `${there}/.config/herdr/plugins/task-launcher/launch.sh`, "form"]);
  assert.equal(calls.overlays[0].layout.children[1].content.terminal, "erics-macbook-pro-2/t7");
  assert.deepEqual(waiting, [["erics-macbook-pro-2", "erics-macbook-pro-2/t7", handoff]]);
});

test("the Space the form hands back opens on its computer, once", async () => {
  const calls = fakeApp({ handoffAfter: 2 });
  const handoff = `${there}/.local/state/herdr/plugins/martinro.task-launcher/handoffs/x.json`;
  await new Popups().openHandedOff("erics-macbook-pro-2", "erics-macbook-pro-2/t7", handoff);
  assert.deepEqual(calls.hc.map((a) => a.slice(0, 2)), [["wait", "erics-macbook-pro-2/t7"], ["wait", "erics-macbook-pro-2/t7"]]);
  assert.deepEqual(calls.reads.map(([, options]) => options), [{ on: "erics-macbook-pro-2" }, { on: "erics-macbook-pro-2" }]);
  assert.deepEqual(calls.exec.at(-1), ["/bin/rm", ["-f", handoff], { on: "erics-macbook-pro-2" }], "the handoff is used once");
  assert.deepEqual(calls.run, [["space.new", { ...space, machine: "erics-macbook-pro-2", focus: true }]]);
  assert.deepEqual(calls.notes, []);
});

test("a form closed without starting a task opens nothing", async () => {
  const calls = fakeApp({ handoffAfter: Infinity, exitAfter: 3 });
  await new Popups().openHandedOff("erics-macbook-pro-2", "erics-macbook-pro-2/t7", `${there}/h.json`);
  assert.equal(calls.hc.length, 3);
  assert.deepEqual(calls.run, []);
});

test("another computer without the launcher, or with an old one, gets no form", async () => {
  let calls = fakeApp({ version: "0.2.0-local" });
  await assert.rejects(new Popups().remoteTask("erics-macbook-pro-2", there, "{}"), /too old to start a task from here: pull dotfiles there/);
  assert.deepEqual(calls.hc, []);
  calls = fakeApp({ version: null });
  await assert.rejects(new Popups().remoteTask("erics-macbook-pro-2", there, "{}"), /not set up on erics-macbook-pro-2/);
  assert.deepEqual(calls.hc, []);
});

test("C-a t in this computer's Space still runs the form here", async () => {
  const calls = fakeApp();
  globalThis.herdrStub.focused = () => ({ space: "sp1", cwd: "/home/dotfiles" });
  await new Popups().command("task");
  assert.deepEqual(calls.exec, [], "no other computer is asked");
  const [run] = calls.hc;
  assert.deepEqual(run.slice(0, run.indexOf("--")), ["run", "--bg", "--json", "--no-parent", "--no-notify", "--rm",
    "--cwd", "/home/dotfiles", "--label", "herdr-app.popup=1"]);
  assert.deepEqual(run.slice(run.indexOf("--") + 1), ["/usr/bin/env",
    "PATH=/home/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin", "HERDR_TASK_BACKEND=app",
    `HERDR_TASK_SOURCE=${JSON.stringify({ cwd: "/home/dotfiles", workspaceId: "sp1" })}`,
    "/bin/sh", "/home/.config/herdr/plugins/task-launcher/launch.sh", "form"]);
});

test("a remote terminal's address loses its computer's name there; this computer's stays", () => {
  assert.equal(addressOn("eric", "eric/t9"), "t9");
  assert.equal(addressOn(null, "t9"), "t9");
  assert.throws(() => addressOn("eric", "other/t9"), /not on eric/);
});

// An agent here (t1 in sp1) and one on the other computer, machine "eric", whose
// home differs from this one's.
const away = "/Users/ericzheng";
function reviewApp({ focus, reviewerThere = true }) {
  const calls = fakeApp();
  Object.assign(globalThis.herdrStub, {
    spaces: () => [{ id: "sp1", machine: null }, { id: "eric/sp9", machine: "eric" }],
    agents: () => [{ address: "t1", space: "sp1", tab: "tb1" }, { address: "eric/t9", space: "eric/sp9", tab: "eric/tb9" }],
    terminals: () => [{ address: "t1", cwd: "/home/dotfiles" }, { address: "eric/t9", cwd: `${away}/dotfiles`, foreground: { cwd: `${away}/dotfiles/bin` } }],
    focused: () => ({ terminal: focus, tab: focus === "t1" ? "tb1" : "eric/tb9" }),
  });
  const hc = globalThis.herdrStub.exec;
  globalThis.herdrStub.exec = async (first, args, options) => {
    if (Array.isArray(first)) return hc(first, args, options);
    calls.exec.push([first, args, options]);
    return reviewerThere ? { code: 0, stdout: `${away}\n`, stderr: "" } : { code: 1, stdout: `${away}\n`, stderr: "" };
  };
  return calls;
}

test("C-a v on another computer's agent runs herdr-review there, aimed at the agent as that computer knows it", async () => {
  const calls = reviewApp({ focus: "eric/t9" });
  await new Popups().command("review");
  assert.deepEqual(calls.exec.map(([, , options]) => options), [{ on: "eric" }], "its home is looked up there");
  const [run] = calls.hc;
  assert.deepEqual(run.slice(0, run.indexOf("--")), ["run", "--bg", "--json", "--no-parent", "--no-notify", "--rm",
    "--on", "eric", "--cwd", `${away}/dotfiles/bin`, "--label", "herdr-app.popup=1"]);
  assert.deepEqual(run.slice(run.indexOf("--") + 1), ["/usr/bin/env",
    `PATH=${away}/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin`,
    "HERDR_REVIEW_TERMINAL=t9", `${away}/.local/bin/herdr-review`]);
  assert.equal(calls.overlays[0].layout.children[0].content.props.title, "Review changes on eric");
});

test("C-a V on another computer's agent reviews its whole branch there", async () => {
  const calls = reviewApp({ focus: "eric/t9" });
  await new Popups().command("review-branch");
  const [run] = calls.hc;
  assert.deepEqual(run.slice(-3), ["HERDR_REVIEW_TERMINAL=t9", `${away}/.local/bin/herdr-review`, "--branch"]);
  assert.equal(calls.overlays[0].layout.children[0].content.props.title, "Review branch on eric");
});

test("another computer without herdr-review gets no popup, and says what to do", async () => {
  const calls = reviewApp({ focus: "eric/t9", reviewerThere: false });
  await assert.rejects(new Popups().command("review"), /herdr-review is not set up on eric: pull dotfiles there/);
  assert.deepEqual(calls.hc, []);
  assert.deepEqual(calls.overlays, []);
});

test("C-a v on this computer's agent still runs here", async () => {
  const calls = reviewApp({ focus: "t1" });
  await new Popups().command("review");
  assert.deepEqual(calls.exec, [], "no other computer is asked");
  const [run] = calls.hc;
  assert.deepEqual(run.slice(0, run.indexOf("--")), ["run", "--bg", "--json", "--no-parent", "--no-notify", "--rm",
    "--cwd", "/home/dotfiles", "--label", "herdr-app.popup=1"]);
  assert.deepEqual(run.slice(run.indexOf("--") + 1), ["/usr/bin/env",
    "PATH=/home/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
    "HERDR_REVIEW_TERMINAL=t1", "/home/.local/bin/herdr-review"]);
  assert.equal(calls.overlays[0].layout.children[0].content.props.title, "Review changes");
});

test("C-a C-x and the palette open the worktree clean-up in a popup, from home", async () => {
  const calls = fakeApp();
  globalThis.herdrStub.focused = () => ({ space: "sp1", cwd: "/home/dotfiles" });
  await new Popups().command("cleanup");
  const [run] = calls.hc;
  assert.deepEqual(run.slice(run.indexOf("--cwd"), run.indexOf("--cwd") + 2), ["--cwd", "/home"]);
  assert.deepEqual(run.slice(run.indexOf("--") + 1), ["/usr/bin/env",
    "PATH=/home/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin", "/home/.local/bin/worktree-cleanup"]);
  assert.equal(calls.overlays[0].layout.children[0].content.props.title, "Clean up worktrees");
  const keys = JSON.parse(readFileSync(new URL("../../herdr-app/keys.json", import.meta.url), "utf8"));
  assert.equal(keys["layout:eric"]["ctrl-a ctrl-x"], "popups.cleanup");
  assert.equal(keys.global["ctrl-a ctrl-x"], undefined, "only where the popups mod listens");
  const mod = JSON.parse(readFileSync(new URL("../../herdr-app/mods/popups/mod.json", import.meta.url), "utf8"));
  assert.deepEqual(mod.palette.map((e) => [e.title, e.command]), [["Clean up worktrees", "popups.cleanup"]]);
});

test("the clean-up's list is checked in the background every minute while the window shows, one check at a time", async () => {
  const calls = fakeApp();
  let visible = true;
  globalThis.herdrStub.window = () => ({ visible });
  const every = [];
  const cx = { notify() {}, spawn: (task) => { task(cx); }, timer: { every: (ms, fn) => every.push([ms, fn]), after() {} } };
  const popups = new Popups();
  popups.init({}, cx);
  assert.deepEqual(every.map(([ms]) => ms), [60000]);
  const look = every[0][1];
  look(cx);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(calls.exec, [["/home/.local/bin/worktree-cleanup", ["--refresh", "--if-older", "600"], { timeout: 180000 }]]);
  visible = false;
  look(cx);
  await new Promise((r) => setImmediate(r));
  assert.equal(calls.exec.length, 1, "not while the window is hidden");
  visible = true;
  let finish;
  globalThis.herdrStub.exec = (first, args, options) => { calls.exec.push([first, args, options]); return new Promise((r) => { finish = r; }); };
  look(cx);
  look(cx);
  assert.equal(calls.exec.length, 2, "a check still running is not started again");
  finish({ code: 0, stdout: "", stderr: "" });
  await new Promise((r) => setImmediate(r));
  look(cx);
  assert.equal(calls.exec.length, 3);
});
