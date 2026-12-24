// node --test lib/herdr-app-mods/*.test.mjs
// The cases of herdr/plugins/next-agent/test_next_agent.py, against the app mod.
import assert from "node:assert/strict";
import test from "node:test";
import { loadMod } from "./load.mjs";

const {
  default: NextAgent, afterJump, blank, bucket, dot, effectiveStatus, fanBucket, groupKeep, normalise, observe, pickJump, pickLatest, planBack, setKept,
  READ, SAVED, marksOf, sharedBucket, readLabels, savedLabels, seedLabels, withPending, landed,
} = await loadMod("next-agent");
const finished = (entry = blank(), seq = 2) => observe(observe(entry, "working", false, 1), "done", false, seq);

test("focusing one pane keeps the sibling unread", () => {
  const sibling = finished();
  const seen = observe(finished(), "idle", true, 3);
  assert.equal(bucket("idle", seen), null);
  // The app downgrades the sibling to idle too when the tab is shown.
  assert.equal(bucket("idle", observe(sibling, "idle", false, 3)), "done");
});

test("a blocked raise survives the downgrade to idle", () => {
  const blocked = observe(blank(), "blocked", false, 1);
  assert.equal(bucket("idle", observe(blocked, "idle", false, 2)), "blocked");
});

test("a completion is recovered when its done status was never observed", () => {
  const entry = observe(observe(blank(), "working", false, 1), "idle", false, 2);
  assert.equal(bucket("idle", entry), "done");
});

test("an idle agent that never worked is not a candidate", () => {
  assert.equal(bucket("idle", observe(blank(), "idle", false, 1)), null);
});

test("a working agent is never a candidate and clears unread", () => {
  const entry = observe(finished(), "working", false, 3);
  assert.equal(entry.unread, false);
  assert.equal(bucket("working", entry), null);
});

test("a recycled address resets the entry", () => {
  const old = finished(blank(100));
  assert.equal(old.unread, true);
  const fresh = observe(old, "idle", false, 1, 200);
  assert.equal(fresh.unread, false);
  assert.equal(fresh.created, 200);
});

test("focus records the seen seq, so later work raises it again", () => {
  const seen = observe(finished(), "idle", true, 5);
  assert.equal(bucket("idle", observe(seen, "idle", false, 5)), null);
  const again = observe(observe(seen, "working", false, 6), "idle", false, 7);
  assert.equal(bucket("idle", again), "done");
});

test("garbage and partial entries upgrade", () => {
  assert.deepEqual(normalise(null), blank());
  const legacy = normalise({ status: "done", unread: true });
  assert.equal(legacy.raised, "done");
  assert.equal(legacy.kept, false);
});

test("a saved conversation stays saved while you come and go", () => {
  let entry = setKept(observe(blank(), "idle", true, 1), true, "idle", 1);
  entry = observe(entry, "idle", true, 1);
  entry = observe(entry, "idle", false, 1);
  entry = observe(entry, "idle", true, 1);
  assert.equal(bucket("idle", entry), "saved");
  assert.equal(dot("idle", bucket("idle", entry)), "saved");
});

test("saving a conversation that asks you something moves it to Saved until you answer", () => {
  let entry = setKept(observe(blank(), "blocked", true, 1), true, "blocked", 1);
  entry = observe(entry, "blocked", false, 1);
  assert.equal(dot("blocked", bucket("blocked", entry)), "saved");
  entry = observe(entry, "working", true, 2);
  assert.equal(entry.kept, false);
  assert.equal(dot("working", bucket("working", entry)), "working");
});

test("replying marks it read", () => {
  let entry = setKept(blank(), true, "idle", 1);
  entry = observe(entry, "working", true, 2);
  entry = observe(entry, "idle", true, 3);
  assert.equal(entry.kept, false);
  assert.equal(bucket("idle", entry), null);
});

test("pressing again marks it read", () => {
  const kept = setKept(blank(), true, "idle", 1);
  assert.equal(bucket("idle", setKept(kept, false, "idle", 1)), null);
});

test("saved while working stays saved when it finishes", () => {
  let entry = setKept(observe(blank(), "working", true, 1), true, "working", 1);
  assert.equal(bucket("working", observe(entry, "working", false, 1)), "saved");
  entry = observe(entry, "idle", true, 2);
  assert.equal(bucket("idle", entry), "saved");
});

test("an unreviewed completion keeps the review dot after the tab downgrade", () => {
  assert.equal(dot("idle", bucket("idle", observe(finished(), "idle", false, 3))), "review");
});

test("focusing drops it to the idle dot", () => {
  assert.equal(dot("idle", bucket("idle", observe(finished(), "idle", true, 3))), "idle");
});

test("a focused completion while the window is in the background is already reviewed", () => {
  assert.equal(bucket("done", observe(observe(blank(), "working", true, 1), "done", true, 2)), null);
});

test("a done you already looked at stays read while the app keeps reporting it", () => {
  const seen = observe(finished(), "done", true, 3);
  assert.equal(bucket("done", observe(seen, "done", false, 4)), null);
  // A new turn that finishes is new again.
  assert.equal(bucket("done", observe(observe(seen, "working", false, 5), "done", false, 6)), "done");
});

test("an unfocused completion still raises review", () => {
  assert.equal(dot("done", bucket("done", finished())), "review");
});

test("a blocked agent keeps the blocked dot while focused", () => {
  assert.equal(dot("blocked", bucket("blocked", observe(blank(), "blocked", true, 1))), "blocked");
});

test("a working agent shows the working dot", () => {
  assert.equal(dot("working", bucket("working", observe(blank(), "working", false, 1))), "working");
});

test("blocked has priority over an unreviewed completion", () => {
  assert.equal(pickJump([{ address: "t1", bucket: "done" }, { address: "t2", bucket: "blocked" }], "t9").target.address, "t2");
});

test("jumps cycle on from the focused agent", () => {
  const list = [{ address: "t1", bucket: "done" }, { address: "t2", bucket: "done" }, { address: "t3", bucket: null }];
  assert.equal(pickJump(list, "t1").target.address, "t2");
  assert.equal(pickJump(list, "t2").target.address, "t1");
});

test("jumps skip saved conversations", () => {
  const list = [{ address: "t1", bucket: "saved" }, { address: "t2", bucket: "done" }, { address: "t3", bucket: "saved" }];
  assert.equal(pickJump(list, "t9").target.address, "t2");
  assert.deepEqual(pickJump([{ address: "t1", bucket: "saved" }], "t9"), { message: "No agent needs attention" });
  assert.deepEqual(pickLatest([{ address: "t1", bucket: "saved", seq: 9 }], "t9"), { message: "No other agent needs attention" });
});

test("only the unread conversation in front of you is not refocused", () => {
  assert.deepEqual(pickJump([{ address: "t1", bucket: "done" }], "t1"), { message: "No other agent needs attention" });
});

test("no attention does not jump", () => {
  assert.deepEqual(pickJump([{ address: "t1", bucket: null }], "t2"), { message: "No agent needs attention" });
});

test("latest goes to the agent that most recently came to need you", () => {
  const list = [{ address: "t1", bucket: "blocked", seq: 4 }, { address: "t2", bucket: "done", seq: 9 }, { address: "t3", bucket: null, seq: 12 }];
  assert.equal(pickLatest(list, "t9").target.address, "t2");
  assert.equal(pickLatest(list, "t2").target.address, "t1", "never the one in front of you");
  assert.deepEqual(pickLatest([{ address: "t3", bucket: null, seq: 1 }], "t9"), { message: "No other agent needs attention" });
});

test("a jump chain returns to the original shell, and back again", () => {
  let chain = afterJump({}, "shell", "a1");
  chain = afterJump(chain, "a1", "a2");
  assert.deepEqual(chain, { origin: "shell", last: "a2" });
  const back = planBack(chain, "a2", new Set(["shell", "a1", "a2"]));
  assert.equal(back.target, "shell");
  assert.equal(planBack(back.chain, "shell", new Set(["shell", "a2"])).target, "a2");
});

test("a chain restarts from wherever the person moved to", () => {
  assert.deepEqual(afterJump({ origin: "shell", last: "a1" }, "elsewhere", "a2"), { origin: "elsewhere", last: "a2" });
});

// --- Shared marks: the same To review and Saved on every computer -------------

const marks = (turn, labels = {}) => marksOf({ turn, labels });

test("marks read the core's turn and the two labels, ignoring junk", () => {
  assert.deepEqual(marksOf({ turn: 4, labels: { [READ]: "3", [SAVED]: "4" } }), { turn: 4, read: 3, saved: 4 });
  assert.deepEqual(marksOf({ labels: { [READ]: "x", [SAVED]: "-1" } }), { turn: null, read: null, saved: null });
  assert.deepEqual(marksOf(undefined), { turn: null, read: null, saved: null });
});

test("without a turn or a read label the ledger decides", () => {
  assert.equal(sharedBucket("idle", marks(null, { [READ]: "1" })), undefined);
  assert.equal(sharedBucket("idle", marks(3)), undefined);
});

test("a turn that ended after the last read is to review, until it is read", () => {
  assert.equal(sharedBucket("done", marks(3, { [READ]: "2" })), "done");
  assert.equal(sharedBucket("idle", marks(3, { [READ]: "2" })), "done");
  assert.equal(sharedBucket("idle", marks(3, { [READ]: "3" })), null);
  assert.equal(sharedBucket("done", marks(3, { [READ]: "3" })), null, "a done already read stays read");
  assert.equal(sharedBucket("working", marks(3, { [READ]: "2" })), null);
  assert.equal(sharedBucket("blocked", marks(3, { [READ]: "3" })), "blocked", "a question needs you even once seen");
});

test("read while working, a finish you did not see is to review", () => {
  // Turn 3 is working; you look (read=3); it stops: turn 4.
  assert.equal(sharedBucket("working", marks(3, readLabels(marks(3), true))), null);
  assert.equal(sharedBucket("idle", marks(4, readLabels(marks(3), true))), "done");
});

test("only the conversation in front of you is marked, and only once per turn", () => {
  assert.deepEqual(readLabels(marks(3), true), { [READ]: "3" });
  assert.deepEqual(readLabels(marks(3, { [READ]: "2" }), true), { [READ]: "3" });
  assert.equal(readLabels(marks(3, { [READ]: "3" }), true), null);
  assert.equal(readLabels(marks(3), false), null);
  assert.equal(readLabels(marks(null), true), null);
});

test("saved lasts until you reply, also when saved while it works", () => {
  const idle = marks(3, savedLabels("idle", marks(3), true));
  assert.equal(sharedBucket("idle", idle), "saved");
  assert.equal(sharedBucket("blocked", idle), "saved", "saved even while it asks you something");
  assert.equal(sharedBucket("working", idle), null, "your reply starts turn 3's work");
  assert.equal(sharedBucket("idle", { ...idle, turn: 4 }), "done", "and its finish is new");

  const working = savedLabels("working", marks(3), true);
  assert.equal(sharedBucket("working", marks(3, working)), "saved");
  assert.equal(sharedBucket("idle", marks(4, working)), "saved", "its finish keeps it saved");
  assert.equal(sharedBucket("working", marks(4, working)), null, "until you reply");
});

test("pressing C-a m again unsaves and marks read", () => {
  const saved = { [READ]: "3", [SAVED]: "3" };
  const after = withPending(marks(3, saved), savedLabels("idle", marks(3, saved), false));
  assert.equal(after.saved, null);
  assert.equal(sharedBucket("idle", after), null);
  assert.equal(landed({ labels: { [READ]: "3" } }, { [READ]: "3", [SAVED]: "" }), true);
  assert.equal(landed({ labels: saved }, { [READ]: "3", [SAVED]: "" }), false);
});

test("the first labels carry over what the ledger knew: read and saved, never unread", () => {
  const read = observe(observe(blank(), "working", false, 1), "idle", true, 2);
  assert.deepEqual(seedLabels("idle", marks(5), read), { [READ]: "5" });
  assert.deepEqual(seedLabels("idle", marks(5), setKept(read, true, "idle", 2)), { [READ]: "5", [SAVED]: "5" });
  assert.equal(seedLabels("idle", marks(5), finished()), null, "unread: another computer that read it wins");
  assert.equal(seedLabels("idle", marks(5, { [READ]: "4" }), read), null, "already labelled");
  assert.equal(seedLabels("idle", marks(null), read), null);
});

// Two Herdr apps on one conversation: this Mac's, which reaches the other Mac
// over ssh (address "erics-macbook-pro-2/t5"), and the other Mac's own ("t5").
// The fake core holds the terminal's turn and labels; `hc label` writes there.
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((done) => setImmediate(done)); };

function twoMacs(t) {
  const core = { status: "done", turn: 1, created_ms: 100, labels: {} };
  const apps = {
    here: { address: "erics-macbook-pro-2/t5", focused: false, visible: true, store: new Map() },
    there: { address: "t5", focused: false, visible: true, store: new Map() },
  };
  let at = apps.here;
  const calls = [];
  const storage = { getItem: (k) => at.store.get(k) ?? null, setItem: (k, v) => at.store.set(k, String(v)) };
  const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
  globalThis.herdrStub = {
    agents: () => [{ address: at.address, pane: "p1", status: core.status, focused: at.focused, seq: core.turn }],
    terminals: () => [{ address: at.address, state: "live", created_ms: core.created_ms, turn: core.turn, labels: { ...core.labels } }],
    focused: () => (at.focused ? { pane: "p1", terminal: at.address } : null),
    window: () => ({ visible: at.visible }),
    shared: () => undefined,
    // hc(args) reaches the stand-in as one array.
    exec: async (args) => {
      calls.push(args);
      if (args[0] === "label") {
        for (const kv of args.slice(2)) {
          const [k, v] = [kv.slice(0, kv.indexOf("=")), kv.slice(kv.indexOf("=") + 1)];
          if (v === "") delete core.labels[k];
          else core.labels[k] = v;
        }
      }
      return { code: 0, stdout: "{}", stderr: "" };
    },
  };
  t.after(() => {
    delete globalThis.herdrStub;
    if (before) Object.defineProperty(globalThis, "localStorage", before);
    else delete globalThis.localStorage;
  });
  const cx = { notify() {}, spawn() {}, timer: { every() {}, after() {} } };
  const mods = {};
  for (const name of Object.keys(apps)) {
    at = apps[name];
    mods[name] = new NextAgent();
    mods[name].init(undefined, cx);
  }
  // What `name`'s sidebar shows for the conversation after its next look.
  const shows = async (name) => {
    at = apps[name];
    const { buckets } = mods[name].sync();
    await settle();
    return buckets[at.address];
  };
  const press = (name, command) => { at = apps[name]; mods[name].command(command); };
  return { core, apps, calls, shows, press };
}

test("reading a conversation on one Mac clears To review on the other", async (t) => {
  const { core, apps, calls, shows } = twoMacs(t);
  assert.equal(await shows("here"), "done");
  assert.equal(await shows("there"), "done");

  // 10:05 at the other Mac: you click the conversation and read it.
  apps.there.focused = true;
  assert.equal(await shows("there"), null);
  assert.deepEqual(calls.at(-1), ["label", "t5", `${READ}=1`]);
  assert.equal(await shows("here"), null, "this Mac follows");

  // 10:20: you reply there, it works and finishes while you look elsewhere.
  apps.there.focused = false;
  Object.assign(core, { status: "working" });
  await shows("there");
  Object.assign(core, { status: "done", turn: 2 });
  assert.equal(await shows("here"), "done");
  assert.equal(await shows("there"), "done");

  // 10:25 back at this Mac: reading it here clears it there.
  apps.here.focused = true;
  assert.equal(await shows("here"), null);
  assert.deepEqual(calls.at(-1), ["label", "erics-macbook-pro-2/t5", `${READ}=2`]);
  assert.equal(await shows("there"), null);
});

test("saving on one Mac shows Saved on the other until you reply", async (t) => {
  const { core, apps, shows, press } = twoMacs(t);
  apps.here.focused = true;
  await shows("here");
  press("here", "toggle-unread");
  assert.equal(await shows("here"), "saved");
  assert.equal(await shows("there"), "saved");

  // Pressing it again on the other Mac takes it out there and here.
  apps.here.focused = false;
  apps.there.focused = true;
  press("there", "toggle-unread");
  assert.equal(await shows("there"), null);
  assert.equal(await shows("here"), null);

  // Saved again, then a reply: it leaves Saved on both.
  press("there", "toggle-unread");
  assert.equal(await shows("here"), "saved");
  core.status = "working";
  assert.equal(await shows("here"), null);
  assert.equal(await shows("there"), null);
});

test("C-a m and the sidebar's group menu save or unsave every picked conversation", async (t) => {
  const core = {
    t1: { status: "done", turn: 3, created_ms: 1, labels: {} },
    t2: { status: "idle", turn: 2, created_ms: 2, labels: {} },
    t3: { status: "done", turn: 4, created_ms: 3, labels: {} },
  };
  let shared = {};
  const store = new Map();
  const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) } });
  globalThis.herdrStub = {
    agents: () => Object.entries(core).map(([address, c], i) => ({ address, pane: `p${i}`, status: c.status, focused: false, seq: c.turn })),
    terminals: () => Object.entries(core).map(([address, c]) => ({ address, state: "live", created_ms: c.created_ms, turn: c.turn, labels: { ...c.labels } })),
    focused: () => null,
    window: () => ({ visible: true }),
    shared: (key) => shared[key],
    setShared: (key, value) => { shared = { ...shared, [key]: value }; },
    notify: () => "",
    exec: async (args) => {
      if (args[0] === "label") {
        for (const kv of args.slice(2)) {
          const [k, v] = [kv.slice(0, kv.indexOf("=")), kv.slice(kv.indexOf("=") + 1)];
          if (v === "") delete core[args[1]].labels[k];
          else core[args[1]].labels[k] = v;
        }
      }
      return { code: 0, stdout: "{}", stderr: "" };
    },
  };
  t.after(() => {
    delete globalThis.herdrStub;
    if (before) Object.defineProperty(globalThis, "localStorage", before);
    else delete globalThis.localStorage;
  });
  const mod = new NextAgent();
  mod.init(undefined, { notify() {}, spawn() {}, timer: { every() {}, after() {} } });
  const shows = async () => { const { buckets } = mod.sync(); await settle(); return buckets; };
  await shows();
  // t1 and t2 picked: C-a m saves both (t3 is left alone) and drops the picks.
  shared["spaces-tree.picked-conversations"] = ["t1", "t2", "gone"];
  mod.command("toggle-unread");
  let b = await shows();
  assert.equal(b.t1, "saved");
  assert.equal(b.t2, "saved");
  assert.equal(b.t3, "done");
  assert.deepEqual(shared["spaces-tree.picked-conversations"], []);
  // Picked again, all saved: C-a m takes both out of Saved, marked read.
  shared["spaces-tree.picked-conversations"] = ["t1", "t2"];
  mod.command("toggle-unread");
  b = await shows();
  assert.equal(b.t1, null);
  assert.equal(b.t2, null);
  // The group menu names its conversations: save t3, then mark it read.
  mod.command("save:t3");
  assert.equal((await shows()).t3, "saved");
  mod.command("read:t3");
  assert.equal((await shows()).t3, null);
  // Save unless every picked one is saved already.
  assert.equal(groupKeep(["saved", "done"]), true);
  assert.equal(groupKeep(["saved", "saved"]), false);
});

test("a focused conversation is not marked read while the window is off screen", async (t) => {
  const { apps, calls, shows } = twoMacs(t);
  // The other Mac's display is asleep with this conversation in front.
  Object.assign(apps.there, { focused: true, visible: false });
  await shows("there");
  assert.equal(calls.filter((c) => c[0] === "label").length, 0);
  assert.equal(await shows("here"), "done", "still to review on this Mac");
  // It wakes, and you see it.
  apps.there.visible = true;
  await shows("there");
  assert.equal(await shows("here"), null);
});

test("a failed label write is not retried at once", async (t) => {
  const { apps, calls, shows } = twoMacs(t);
  const exec = globalThis.herdrStub.exec;
  globalThis.herdrStub.exec = async (args) => { calls.push(args); return { code: 1, stdout: "", stderr: "unreachable" }; };
  apps.here.focused = true;
  await shows("here");
  await shows("here");
  await shows("here");
  assert.equal(calls.filter((c) => c[0] === "label").length, 1);
  globalThis.herdrStub.exec = exec;
});

test("back reports a missing or current origin", () => {
  assert.deepEqual(planBack({}, "p1", new Set()), { message: "No pane to return to" });
  assert.equal(planBack({ origin: "gone" }, "p1", new Set(["p1"])).message, "Previous pane is gone");
  assert.equal(planBack({ origin: "p1" }, "p1", new Set(["p1"])).message, "Already on the previous pane");
});

test("a fan-out worker's finished turn is not To review; one whose status file asks counts as blocked until read", () => {
  assert.equal(fanBucket("done", undefined), "done", "not a worker");
  assert.equal(fanBucket("done", "ready"), null);
  assert.equal(fanBucket("done", null), null, "a worker whose file says nothing yet");
  assert.equal(fanBucket(null, "needs-you", "working"), "blocked", "still working on other parts, but asking you");
  assert.equal(fanBucket(null, "needs-you", "idle"), null, "already read while idle, even if its status file was never edited");
  assert.equal(fanBucket(null, "needs-you", "error"), null, "already read after an error");
  assert.equal(fanBucket("done", "blocked"), "blocked");
  assert.equal(fanBucket("saved", "ready"), "saved", "C-a m still wins");
  assert.equal(fanBucket("blocked", "ready"), "blocked", "a dialog still needs you");
  assert.equal(dot("idle", fanBucket("done", "ready")), "idle");
  assert.equal(dot("idle", fanBucket("done", "needs-you")), "blocked");
});

test("an errored turn raises Needs you until you read it, while a real blocked dialog stays", () => {
  assert.equal(effectiveStatus({ status: "blocked" }, { status: "error" }), "error");
  assert.equal(effectiveStatus({ status: "blocked" }, { status: { state: "error" } }), "error");
  assert.equal(effectiveStatus({ status: "blocked" }, { status: "blocked" }), "blocked");
  // Shared labels: unread error is blocked, read error clears, real blocked stays.
  assert.equal(sharedBucket("error", { turn: 16, read: 15, saved: null }), "blocked");
  assert.equal(sharedBucket("error", { turn: 16, read: 16, saved: null }), null);
  assert.equal(sharedBucket("blocked", { turn: 16, read: 16, saved: null }), "blocked");
  // Ledger fallback: unfocused error raises blocked, focusing clears it, unfocusing stays clear.
  const errored = observe(observe(blank(), "working", false, 1), "error", false, 2);
  assert.equal(bucket("error", errored), "blocked");
  const seen = observe(errored, "error", true, 2);
  assert.equal(bucket("error", seen), null);
  const away = observe(seen, "error", false, 2);
  assert.equal(bucket("error", away), null);
});
