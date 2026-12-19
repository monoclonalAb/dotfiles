// node --test lib/herdr-app-mods/*.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { loadMod } from "./load.mjs";

const { lightsPadding, sidebarDocked, attentionCapacity, attentionStrip } = await loadMod("tab-bar");

const mac = { platform: "macos", titlebar: "none", fullscreen: false };
const root = (order, sidebar = {}) => ({
  id: "root", traffic_lights: [12, 16],
  children: order.map((id) => (id === "sidebar" ? { id, size: { px: 300 }, ...sidebar } : { id })),
});

test("a sidebar on the right leaves the window buttons' room to the tab bar", () => {
  assert.equal(lightsPadding(root(["work", "sidebar"]), mac, 1), 76);
  assert.equal(lightsPadding(root(["work", "sidebar"]), mac, 0.5), 152);
});

test("a shown sidebar on the left already makes room", () => {
  assert.equal(lightsPadding(root(["sidebar", "work"]), mac, 1), 10);
  assert.equal(lightsPadding(root(["sidebar", "work"], { size: { px: 44 } }), mac, 1), 32);
  assert.equal(lightsPadding(root(["sidebar", "work"], { hidden: true }), mac, 1), 76);
});

test("no window buttons over the layout, no room", () => {
  assert.equal(lightsPadding(root(["work", "sidebar"]), { ...mac, fullscreen: true }, 1), 10);
  assert.equal(lightsPadding(root(["work", "sidebar"]), { ...mac, titlebar: "system" }, 1), 10);
  assert.equal(lightsPadding(root(["work", "sidebar"]), { platform: "linux", titlebar: "none" }, 1), 10);
  assert.equal(lightsPadding({ id: "root", children: [] }, mac, 1), 10);
});

const panelTree = ({ hidden = true, active = "sidebar" } = {}) => ({
  id: "root",
  children: [{
    id: "work-body",
    children: [{
      id: "panel",
      hidden,
      children: [{ id: "panel-body", active }],
    }],
  }],
});

test("sidebarDocked is true only when the panel is open on the sidebar", () => {
  assert.equal(sidebarDocked(panelTree({ hidden: false, active: "sidebar" })), true);
  assert.equal(sidebarDocked(panelTree({ hidden: true, active: "sidebar" })), false);
  assert.equal(sidebarDocked(panelTree({ hidden: false, active: "files" })), false);
  assert.equal(sidebarDocked({ id: "root", children: [] }), false);
});

test("attentionCapacity scales with bar width and caps between 0 and 5", () => {
  assert.equal(attentionCapacity(0), 4);
  assert.equal(attentionCapacity(300), 0);
  assert.equal(attentionCapacity(500), 1);
  assert.equal(attentionCapacity(1000), 2);
  assert.equal(attentionCapacity(1492), 4);
  assert.equal(attentionCapacity(2400), 5);
});

test("attentionStrip orders blocked before review, rolls overflow into more, and tracks running", () => {
  const b1 = { address: "t1", pane: "p1", dot: "blocked", title: "migrate store", age: "3m" };
  const b2 = { address: "t2", pane: "p2", dot: "blocked", title: "db lock", age: "1m" };
  const r1 = { address: "t3", pane: "p3", dot: "review", title: "fix login", age: "12m" };
  const r2 = { address: "t4", pane: "p4", dot: "review", title: "docs", age: "5m" };

  assert.equal(attentionStrip(null).empty, true);
  assert.equal(attentionStrip({ blocked: [], review: [], running: 0 }).empty, true);

  const runningOnly = attentionStrip({ blocked: [], review: [], running: 2 }, 4);
  assert.equal(runningOnly.empty, false);
  assert.deepEqual(runningOnly.pills, []);
  assert.equal(runningOnly.more, 0);
  assert.equal(runningOnly.running, 2);

  const capped = attentionStrip({ blocked: [b1, b2], review: [r1, r2], running: 1 }, 3);
  assert.deepEqual(capped.pills.map((x) => x.address), ["t1", "t2", "t3"]);
  assert.equal(capped.more, 1);
  assert.equal(capped.moreBlocked, 0);
  assert.deepEqual(capped.hidden.map((x) => x.address), ["t4"]);
  assert.equal(capped.running, 1);

  const narrow = attentionStrip({ blocked: [b1, b2], review: [r1], running: 0 }, 1);
  assert.deepEqual(narrow.pills.map((x) => x.address), ["t1"]);
  assert.equal(narrow.more, 2);
  assert.equal(narrow.moreBlocked, 1);
});
