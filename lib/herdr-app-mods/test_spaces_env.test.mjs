// node --test lib/herdr-app-mods/*.test.mjs
// Behaviour of herdr/plugins/spaces-env/spaces_env.py, against the app mod.
import assert from "node:assert/strict";
import test from "node:test";
import { loadMod } from "./load.mjs";

const { default: SpacesEnv, adoptOwner, assign, blank, closeOrder, closeQuestion, dotOf, machineOf, ownerAssign, normalise, onMachine, pickTarget, planFocused, planMachine, planMove, planSend, planToggle, reconcile, visible } = await loadMod("spaces-env");
const state = (assignments, active = "personal", mru = {}) =>
  normalise({ active, assign: assignments, mru: { personal: [], work: [], ...mru } });

test("unknown Spaces default to Personal, new ones to the active environment", () => {
  const first = reconcile(blank(), ["a", "b"]);
  assert.deepEqual(first.state.assign, { a: "personal", b: "personal" });
  assert.deepEqual(first.added, ["a", "b"]);
  const later = reconcile({ ...first.state, active: "work" }, ["a", "b", "c"], { fresh: "work" });
  assert.equal(later.state.assign.c, "work");
});

test("gone Spaces are forgotten everywhere", () => {
  const { state: next } = reconcile(state({ a: "personal", b: "work" }, "personal", { work: ["b"] }), ["a"], { gone: ["b"] });
  assert.equal("b" in next.assign, false);
  assert.deepEqual(next.mru.work, []);
});

test("garbage state is normalised", () => {
  const s = normalise({ active: "nope", assign: { a: "work", b: "mars" }, mru: { work: ["a", "a", 3] } });
  assert.deepEqual(s, { active: "personal", assign: { a: "work" }, mru: { personal: [], work: ["a"] }, machine: null, last: {} });
});

test("toggle goes to the other environment's most recent Space, and back", () => {
  const s = state({ p1: "personal", w1: "work", w2: "work" }, "personal", { work: ["w2", "w1"] });
  const plan = planToggle(s, ["p1", "w1", "w2"], "p1");
  assert.equal(plan.dest, "work");
  assert.equal(plan.target, "w2");
  assert.equal(plan.state.active, "work");
  assert.equal(planToggle(plan.state, ["p1", "w1", "w2"], "w2").target, "p1");
});

test("toggling into an empty environment returns on the next toggle", () => {
  const into = planToggle(state({ p1: "personal" }), ["p1"], "p1");
  assert.equal(into.target, null);
  assert.equal(into.state.active, "work");
  assert.equal(planToggle(into.state, ["p1"], "p1").dest, "personal");
});

test("in a Space of the other environment, toggle leaves the environment shown", () => {
  // Personal shows while you are in w1, as after C-a : sent it to Work.
  const plan = planToggle(state({ p1: "personal", w1: "work" }, "personal", { personal: ["p1"], work: ["w1"] }), ["p1", "w1"], "w1");
  assert.equal(plan.dest, "work");
  assert.equal(plan.target, "w1");
});

test("send stays in the source while it has another Space", () => {
  const plan = planSend(state({ p1: "personal", p2: "personal" }, "personal", { personal: ["p1", "p2"] }), ["p1", "p2"], "p1");
  assert.equal(plan.dest, "work");
  assert.equal(plan.remaining, "p2");
  assert.equal(plan.state.assign.p1, "work");
  assert.equal(plan.state.active, "personal");
});

test("sending the last Space follows it", () => {
  const plan = planSend(state({ p1: "personal" }), ["p1"], "p1");
  assert.equal(plan.remaining, null);
  assert.equal(plan.state.active, "work");
});

test("a group move sends every picked Space; you stay where you are unless yours goes", () => {
  const s = state({ p1: "personal", p2: "personal", p3: "personal", w1: "work" }, "personal", { personal: ["p1", "p2", "p3"], work: ["w1"] });
  const order = ["p1", "p2", "p3", "w1"];
  // You are in p1 and move p2 and p3: p1 stays shown, nothing else changes.
  let plan = planMove(s, order, ["p2", "p3"], "work", "p1");
  assert.deepEqual(plan.moved, ["p2", "p3"]);
  assert.equal(plan.remaining, null);
  assert.equal(plan.state.active, "personal");
  assert.deepEqual(plan.state.assign, { p1: "personal", p2: "work", p3: "work", w1: "work" });
  assert.deepEqual(plan.state.mru.work, ["p2", "p3", "w1"]);
  // Yours goes too: stay in Personal at the Space left there.
  plan = planMove(s, order, ["p1", "p2"], "work", "p1");
  assert.equal(plan.remaining, "p3");
  assert.equal(plan.state.active, "personal");
  // Every Personal Space goes: follow them to Work.
  plan = planMove(s, order, ["p1", "p2", "p3"], "work", "p1");
  assert.equal(plan.remaining, null);
  assert.equal(plan.state.active, "work");
  // Spaces already there are not moved again.
  assert.deepEqual(planMove(s, order, ["w1", "p2", "p2"], "work", "p1").moved, ["p2"]);
});

test("closing several Spaces asks once, naming them and what it ends", () => {
  assert.deepEqual(closeQuestion(["old spike"], []), { title: "Close 1 Space?", detail: "old spike. Their folders and branches stay." });
  assert.deepEqual(closeQuestion(["a", "b", "c"], ["idle", "idle"]),
    { title: "Close 3 Spaces?", detail: "a, b and c. Ends 2 conversations. Their folders and branches stay." });
  assert.equal(closeQuestion(["a", "b"], ["working", "idle"]).detail, "a and b. Ends 2 conversations: 1 working. Their folders and branches stay.");
  assert.equal(closeQuestion(["a", "b"], ["blocked", "review", "review", "working", "saved"]).detail,
    "a and b. Ends 5 conversations: 1 needs you, 2 unread and 1 working. Their folders and branches stay.");
  assert.equal(closeQuestion(["a", "b"], ["blocked", "blocked"]).detail, "a and b. Ends 2 conversations: 2 need you. Their folders and branches stay.");
  // More than five: the first five and how many more.
  assert.match(closeQuestion(["a", "b", "c", "d", "e", "f", "g"], []).detail, /^a, b, c, d, e and 2 more\. /);
  // The Space you are in closes last; a dot falls back to the app's status.
  assert.deepEqual(closeOrder(["a", "b", "c"], "b"), ["a", "c", "b"]);
  assert.equal(dotOf({ address: "t1", status: "done" }), "review");
  assert.equal(dotOf({ address: "t1", status: "done" }, { t1: "saved" }), "saved");
});

test("C-a D and C-a : act on the sidebar's picks, else on the Space you are in", (t) => {
  const ran = [];
  const opened = [];
  let shared = {
    "spaces-env": { active: "personal", assign: { a: "personal", b: "personal", c: "personal", w: "work" }, mru: { personal: ["b", "a", "c"], work: ["w"] } },
    "spaces-tree.order": ["a", "b", "c", "w"],
  };
  globalThis.herdrStub = {
    spaces: () => ["a", "b", "c", "w"].map((id) => ({ id, name: `space ${id}`, active: id === "b" })),
    agents: () => [{ address: "t1", space: "a", status: "working" }, { address: "t2", space: "c", status: "idle" }, { address: "t3", space: "w", status: "blocked" }],
    run: (name, args) => ran.push(args ? [name, args] : [name]),
    openOverlay: (o) => opened.push(o),
    shared: (key) => shared[key],
    setShared: (key, value) => { shared = { ...shared, [key]: value }; },
  };
  t.after(() => { delete globalThis.herdrStub; });
  const env = new SpacesEnv();
  env.focus = "b";
  env.started = true;
  // Nothing picked: C-a D is the app's own close of the Space you are in.
  env.command("close");
  assert.deepEqual(ran, [["space.close", { id: "b" }]]);
  assert.equal(opened.length, 0);
  // a and c picked: one question about both, whose answer closes them.
  shared = { ...shared, "spaces-tree.picked": ["a", "c", "gone"] };
  ran.length = 0;
  env.command("close");
  assert.deepEqual(ran, []);
  assert.equal(opened[0].mod, "confirm");
  assert.equal(opened[0].props.title, "Close 2 Spaces?");
  assert.equal(opened[0].props.detail, "space a and space c. Ends 2 conversations: 1 working. Their folders and branches stay.");
  assert.deepEqual(opened[0].props.command, { name: "spaces-env.close-now:a,c" });
  // The group bar and menu name their Spaces themselves.
  env.command("close:c,b");
  assert.deepEqual(opened[1].props.command, { name: "spaces-env.close-now:c,b" });
  // Confirmed: each closes, the Space you are in last, and the picks go.
  env.command("close-now:b,c");
  assert.deepEqual(ran, [["space.close", { id: "c", confirmed: true }], ["space.close", { id: "b", confirmed: true }]]);
  assert.deepEqual(shared["spaces-tree.picked"], []);
  // C-a : with a and c picked sends both to Work; you stay in b, in Personal.
  shared = { ...shared, "spaces-tree.picked": ["a", "c"] };
  ran.length = 0;
  env.command("send");
  assert.equal(shared["spaces-env"].assign.a, "work");
  assert.equal(shared["spaces-env"].assign.c, "work");
  assert.equal(shared["spaces-env"].assign.b, "personal");
  assert.equal(shared["spaces-env"].active, "personal");
  assert.deepEqual(shared["spaces-tree.picked"], []);
  assert.deepEqual(ran, []);
  // Nothing picked: C-a : sends the Space you are in, as before.
  env.command("send");
  assert.equal(shared["spaces-env"].assign.b, "work");
});

test("C-a : leaves you on the Space you sent, in the environment and on the computer you were in", (t) => {
  const ran = [];
  let current = "p1";
  let shared = {
    "spaces-env": { active: "personal", assign: { p1: "personal", p2: "personal", p3: "personal", p4: "personal", w1: "work", "mini/w2": "work" },
      mru: { personal: ["p1", "p2", "p3", "p4"], work: ["mini/w2", "w1"] }, machine: null, last: {} },
    "spaces-tree.order": ["p1", "p2", "p3", "p4", "w1", "mini/w2"],
  };
  globalThis.herdrStub = {
    spaces: () => ["p1", "p2", "p3", "p4", "w1", "mini/w2"].map((id) => ({ id, name: id, machine: machineOf(id), active: id === current })),
    run: (name, args) => { ran.push([name, args]); if (name === "space.select") current = args.id; },
    shared: (key) => shared[key],
    setShared: (key, value) => { shared = { ...shared, [key]: value }; },
  };
  t.after(() => { delete globalThis.herdrStub; });
  const env = new SpacesEnv();
  env.started = true;
  env.sync();
  // 10:00: in p1, C-a : sends it to Work. You stay in p1, with Personal still showing here.
  env.command("send");
  assert.deepEqual(ran.filter(([name]) => name === "space.select"), []);
  assert.equal(current, "p1");
  assert.equal(shared["spaces-env"].assign.p1, "work");
  assert.equal(shared["spaces-env"].active, "personal");
  assert.equal(shared["spaces-env"].machine, null);
  // 10:00: C-a : again puts p1 back. Personal still shows.
  env.command("send");
  assert.equal(shared["spaces-env"].assign.p1, "personal");
  assert.equal(shared["spaces-env"].active, "personal");
  env.command("send");
  // 10:01: C-a ; shows Work, where p1 is now the most recent Space.
  env.command("toggle");
  assert.equal(current, "p1");
  assert.equal(shared["spaces-env"].active, "work");
  // 10:02: in p2 (Personal), C-a : with p2 and p3 picked sends both. You stay in p2.
  current = "p2";
  env.sync();
  shared = { ...shared, "spaces-tree.picked": ["p2", "p3"] };
  ran.length = 0;
  env.command("send");
  assert.equal(shared["spaces-env"].assign.p2, "work");
  assert.equal(shared["spaces-env"].assign.p3, "work");
  assert.deepEqual(ran.filter(([name]) => name === "space.select"), []);
  assert.equal(current, "p2");
  assert.equal(shared["spaces-env"].active, "personal");
  assert.equal(shared["spaces-env"].machine, null);
  // 10:03: p2 and p4 picked, the last two of Personal: Work shows, as nothing is left here.
  shared = { ...shared, "spaces-tree.picked": ["p2", "p4"] };
  env.command("send");
  assert.equal(shared["spaces-env"].assign.p4, "work");
  assert.equal(current, "p2");
  assert.equal(shared["spaces-env"].active, "work");
});

test("focus moves the active environment and the MRU", () => {
  const next = planFocused(state({ p1: "personal", w1: "work", w2: "work" }, "personal", { work: ["w1", "w2"] }), "w2");
  assert.equal(next.active, "work");
  assert.deepEqual(next.mru.work, ["w2", "w1"]);
  assert.equal(pickTarget(next, "work", ["p1", "w1", "w2"]), "w2");
});

test("the sidebar shows the active environment and the focused Space", () => {
  const s = state({ p1: "personal", w1: "work", w2: "work" }, "work");
  assert.deepEqual(visible(s, ["p1", "w1", "w2"], "p1"), ["p1", "w1", "w2"]);
  assert.deepEqual(visible(s, ["p1", "w1", "w2"], "w1"), ["w1", "w2"]);
});

test("assign moves a Space to the front of its environment", () => {
  const s = assign(state({ a: "personal", b: "work" }, "personal", { work: ["b"] }), "a", "work");
  assert.deepEqual(s.mru.work, ["a", "b"]);
  assert.deepEqual(s.mru.personal, []);
});

// Computers (C-a '): ids on another computer carry its name, "mini/sp1".
const ORDER = ["p1", "w1", "mini/p2", "mini/w2"];
const COMPUTERS = [null, "mini"];
const both = (extra = {}) => state({ p1: "personal", w1: "work", "mini/p2": "personal", "mini/w2": "work" }, "personal", extra);

test("a Space's computer is its id's prefix", () => {
  assert.equal(machineOf("sp1"), null);
  assert.equal(machineOf("mini/sp1"), "mini");
  assert.deepEqual(onMachine(ORDER, "mini"), ["mini/p2", "mini/w2"]);
  assert.deepEqual(onMachine(ORDER, null), ["p1", "w1"]);
});

test("focus moves the active computer and records its last Space", () => {
  const next = planFocused(both(), "mini/w2");
  assert.equal(next.machine, "mini");
  assert.equal(next.active, "work");
  assert.deepEqual(next.last, { mini: "mini/w2" });
  assert.deepEqual(planFocused(next, "p1").last, { mini: "mini/w2", "": "p1" });
});

test("the sidebar shows the active environment on the active computer, and the focused Space", () => {
  const s = { ...both(), machine: "mini" };
  assert.deepEqual(visible(s, ORDER, "mini/p2"), ["mini/p2"]);
  assert.deepEqual(visible(s, ORDER, "p1"), ["p1", "mini/p2"]);
  assert.deepEqual(visible({ ...s, machine: null }, ORDER, "p1"), ["p1"]);
});

test("switching computers returns to the Space last used there, and back", () => {
  let s = planFocused(planFocused(both(), "mini/w2"), "p1");
  const there = planMachine(s, ORDER, COMPUTERS);
  assert.equal(there.dest, "mini");
  assert.equal(there.target, "mini/w2");
  assert.equal(there.state.machine, "mini");
  s = planFocused(there.state, there.target);
  const back = planMachine(s, ORDER, COMPUTERS);
  assert.equal(back.dest, null);
  assert.equal(back.target, "p1");
});

test("with no last Space there: the active environment's most recent, else the other's, else none", () => {
  assert.equal(planMachine(both(), ORDER, COMPUTERS).target, "mini/p2");
  assert.equal(planMachine({ ...both(), active: "work" }, ORDER, COMPUTERS).target, "mini/w2");
  const onlyWork = state({ p1: "personal", "mini/w2": "work" });
  assert.equal(planMachine(onlyWork, ["p1", "mini/w2"], COMPUTERS).target, "mini/w2");
  const empty = planMachine(state({ p1: "personal" }), ["p1"], COMPUTERS);
  assert.equal(empty.dest, "mini");
  assert.equal(empty.target, null);
  assert.equal(empty.state.machine, "mini");
});

test("a last Space that is gone falls back, and reconcile forgets it", () => {
  const s = { ...both(), last: { mini: "mini/gone" } };
  assert.equal(planMachine(s, ORDER, COMPUTERS).target, "mini/p2");
  assert.deepEqual(reconcile(s, ORDER, { gone: ["mini/gone"] }).state.last, {});
});

test("with one computer there is nowhere to go; one that went away leads home", () => {
  assert.equal(planMachine(both(), ORDER, [null]).stay, true);
  const lost = planMachine({ ...both(), machine: "old" }, ORDER, COMPUTERS);
  assert.equal(lost.dest, null);
  assert.equal(lost.target, "p1");
});

test("previous and a named computer", () => {
  const three = [null, "mini", "zed"];
  assert.equal(planMachine(both(), ORDER, three, { step: -1 }).dest, "zed");
  assert.equal(planMachine(both(), ORDER, three, { to: "mini" }).dest, "mini");
  assert.equal(planMachine({ ...both(), machine: "mini" }, ORDER, three, { to: "" }).dest, null);
});

test("the environment keys stay on the active computer", () => {
  const s = { ...planFocused(both({ work: ["w1", "mini/w2"] }), "mini/p2") };
  const plan = planToggle(s, onMachine(ORDER, s.machine), "mini/p2");
  assert.equal(plan.target, "mini/w2");
  const send = planSend(s, onMachine(ORDER, s.machine), "mini/p2");
  assert.equal(send.remaining, null);
});

// Each computer's own app decides its Spaces' Personal/Work.
test("another computer's assignments come under this app's ids, without its view of a third", () => {
  const raw = { active: "work", assign: { sp1: "work", sp2: "personal", "zed/sp9": "work", sp3: "mars" } };
  assert.deepEqual(ownerAssign(raw, "mini"), { "mini/sp1": "work", "mini/sp2": "personal" });
  assert.deepEqual(ownerAssign(undefined, "mini"), {});
});

test("the first read takes every live Space's environment from its computer", () => {
  // This app filed them all under Personal when the computer was added.
  const s = state({ p1: "personal", "mini/a": "personal", "mini/b": "personal" }, "personal", { personal: ["mini/a", "p1", "mini/b"] });
  const owner = { "mini/a": "work", "mini/b": "personal", "mini/closed": "work" };
  const { state: next, changed } = adoptOwner(s, owner, {}, new Set(["mini/a", "mini/b"]));
  assert.deepEqual(changed, ["mini/a"]);
  assert.equal(next.assign["mini/a"], "work");
  assert.equal("mini/closed" in next.assign, false);
  assert.deepEqual(next.mru, { personal: ["p1", "mini/b"], work: ["mini/a"] });
  assert.equal(s.assign["mini/a"], "personal"); // the input is untouched
});

test("a change made there wins; a move made here stays while that computer still says the same", () => {
  const live = new Set(["mini/a"]);
  // Moved to Work here with C-a :, but that app was not listening: it still says Personal.
  const movedHere = state({ "mini/a": "work" });
  assert.deepEqual(adoptOwner(movedHere, { "mini/a": "personal" }, { "mini/a": "personal" }, live).changed, []);
  // That app said Work last time and says Personal now: the move made there wins.
  const there = adoptOwner(movedHere, { "mini/a": "personal" }, { "mini/a": "work" }, live);
  assert.deepEqual(there.changed, ["mini/a"]);
  assert.equal(there.state.assign["mini/a"], "personal");
});

test("a computer with none of the other environment: its latest Space on another computer", () => {
  // This laptop has only Personal; Work lives on the other Mac.
  const s = planFocused(state({ p1: "personal", "mini/w1": "work", "mini/w2": "work" }, "personal", { work: ["mini/w2", "mini/w1"] }), "p1");
  const all = ["p1", "mini/w1", "mini/w2"];
  const plan = planToggle(s, onMachine(all, null), "p1", all);
  assert.equal(plan.dest, "work");
  assert.equal(plan.target, "mini/w2");
  // Focus there moves the computer with it.
  assert.equal(planFocused(plan.state, plan.target).machine, "mini");
  // Only when it is empty everywhere does the toggle stay put.
  assert.equal(planToggle(state({ p1: "personal" }), ["p1"], "p1", ["p1"]).target, null);
});
