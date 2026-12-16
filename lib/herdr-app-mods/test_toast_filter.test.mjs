// node --test lib/herdr-app-mods/*.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { loadMod } from "./load.mjs";

const { shows, rings, QUIET } = await loadMod("toast-filter");
// What Herdr 0.1.17 posted for a test agent in Space "toast test".
const focus = { name: "agent.focus", args: { terminal: "t1bp" } };
const blocked = { title: "fake needs you", body: "toast test / 1", level: "error", action: focus };
const done = { title: "fake finished", body: "toast test / 1", level: "info", action: focus };

test("conversation alerts show", () => {
  assert.equal(shows(blocked), true);
  assert.equal(shows(done), true);
  assert.equal(shows({ ...done, title: "Pi is done" }), true, "reworded: the action still marks it");
  assert.equal(shows({ ...done, action: undefined }), true, "no action: the title still marks it");
});

test("errors show", () => {
  assert.equal(shows({ title: "Popup failed", body: "boom", level: "error" }), true);
  assert.equal(shows({ title: "Pi conversation not resumed", body: "t7 was busy.", level: "error" }), true);
});

test("everything else is dropped", () => {
  for (const n of [
    { title: "Personal · dotfiles", level: "info", timeout: 2000 },
    { title: "Active: Personal", body: "Personal 19 · Work 32", level: "info" },
    { title: "Marked read", level: "info", timeout: 2000 },
    { title: "Resumed Pi", body: "t7: fix login", level: "info", timeout: 4000 },
    { title: "No current Space to send", level: "warning" },
    { title: "Sent api to Work", level: "info", timeout: 2500 },
  ]) assert.equal(shows(n), false, n.title);
  assert.equal(shows(null), false);
});

test("a fan-out worker's finished alert is dropped, unless its status file says it needs you", () => {
  // spaces-tree.fanout: t1bp is a worker whose status file says ready.
  assert.equal(shows(done, { t1bp: "ready" }), false);
  assert.equal(shows(done, { t1bp: null }), false, "a worker whose file says nothing yet");
  assert.equal(shows(done, { t1bp: "needs-you" }), true);
  assert.equal(shows(blocked, { t1bp: "ready" }), true, "a dialog in a worker still needs you");
  assert.equal(shows(done, { t2: "ready" }), true, "not a worker");
});

test("the finished sound plays for the finished alerts that show, once Herdr's own is silent", () => {
  const quiet = { enabled: true, done: QUIET };
  assert.equal(rings(done, {}, quiet), true, "not a worker");
  assert.equal(rings(done, { t1bp: "ready" }, quiet), false, "a worker that doesn't need you");
  assert.equal(rings(done, { t1bp: null }, quiet), false, "a worker whose file says nothing yet");
  assert.equal(rings(done, { t1bp: "needs-you" }, quiet), true);
  assert.equal(rings(done, { t1bp: "blocked" }, quiet), true);
  assert.equal(rings(blocked, {}, quiet), false, "Herdr plays the needs-you sound itself");
  assert.equal(rings({ title: "Popup failed", level: "error" }, {}, quiet), false);
  assert.equal(rings({ title: "Resumed Pi", level: "info" }, {}, quiet), false, "a dropped note");
  assert.equal(rings(done, {}, { enabled: false, done: QUIET }), false, "sounds off");
  assert.equal(rings(done, {}, { enabled: true }), false, "Herdr's own sound plays");
  assert.equal(rings(done, {}, { enabled: true, done: "my.mp3" }), false, "a sound picked in Settings plays");
  assert.equal(rings(done, {}, undefined), false);
});
