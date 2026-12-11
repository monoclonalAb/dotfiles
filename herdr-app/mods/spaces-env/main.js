// Personal/Work environments: the terminal Herdr spaces-env plugin as an app mod.
// Lives in the status bar, where its key commands always arrive, and shows the
// active environment (click: toggle). The Spaces tree hides the other
// environment's Spaces, except the focused one.
//
// It also keeps the active computer (terminal Herdr's C-a ' machine switch):
// the Spaces tree shows one computer's Spaces at a time, and the environment
// keys stay on that computer. Focus moves it, so C-a u reaching another
// computer's conversation switches the view there. Closing the Space you are in
// does not: the app shows the next Space in its own list, so this goes to the
// sidebar row that takes its place (afterClose).
//
//   spaces-env.toggle           the other environment's most recent Space
//   spaces-env.send             move the current Space, or every Space picked in
//                               the sidebar, to the other environment (C-a :)
//   spaces-env.move:<env>=<id>,<id>  move those Spaces there (the sidebar's group bar and menu)
//   spaces-env.close            close the current Space (the app asks), or ask
//                               once and close every picked Space (C-a D)
//   spaces-env.close:<id>,<id>  ask once, then close those Spaces (the group bar and menu)
//   spaces-env.close-now:<id>,<id>  close them without asking (what the question runs)
//   spaces-env.select:<n>       the n-th Space the sidebar shows (1-9)
//   spaces-env.next / .prev     the next / previous one the sidebar shows
//   spaces-env.machine          the next connected computer, at the Space last used there
//   spaces-env.machine-prev     the previous one
//   spaces-env.machine-to:<name>  that computer ("": this one; the sidebar's headers)
//   spaces-env.assign:<id>=<env>  for scripts (bin/herdr-import)
//   spaces-env.status           a summary
//
// State: shared("spaces-env") = { active, assign: { spaceId: env }, mru,
// machine: name | null (this computer), last: { machine or "": spaceId } }.
//
// Each computer's own Herdr app decides its Spaces' environment: every 15 s this
// reads the other computers' spaces-env state (their shared.json) and takes what
// changed there, and C-a : on another computer's Space tells that app too
// (herdr-app do spaces-env.assign there). localStorage "owners" keeps what each
// said last, so a move made here while that app was not listening stays.
//
// Picks: Spaces Shift- or Cmd-clicked in the sidebar are the shared
// "spaces-tree.picked" (ids in the sidebar's order), which spaces-tree keeps
// only while they show. C-a : and C-a D act on them in place of the current
// Space; acting on a group drops the picks.
//
// The highlight slides to the active environment (natively, on a spring); it
// needs both labels' widths, so until they are measured the label is lit itself.

import { View, div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { spaces, machines, agents, run, exec, notify, openOverlay, theme, settings, shared, setShared, nextCommand, window } from "herdr";

// --- Rules (pure; tested by lib/herdr-app-mods) ------------------------------
// Personal/Work environments for Spaces: the rules of the terminal Herdr
// spaces-env plugin (herdr/plugins/spaces-env/spaces_env.py), ported for the
// app. Pure functions over { active, assign: { spaceId: env }, mru: { env: [ids] },
// machine, last }; every function returns a new state. A Space id names its
// computer: "<machine>/sp…" on another one, a bare "sp…" on this one.

export const ENVS = ["personal", "work"];
export const DEFAULT_ENV = "personal";
export const other = (env) => (env === "work" ? "personal" : "work");
export const title = (env) => env[0].toUpperCase() + env.slice(1);

const copy = (state) => JSON.parse(JSON.stringify(state));

// The computer a Space lives on: its id's machine prefix, null for this one.
export const machineOf = (id) => (typeof id === "string" && id.includes("/") ? id.split("/")[0] : null);
// `last` keys: the machine's name, "" for this computer.
const slot = (machine) => machine ?? "";
export const machineTitle = (machine) => machine ?? "This computer";

export function blank() {
  return { active: DEFAULT_ENV, assign: {}, mru: { personal: [], work: [] }, machine: null, last: {} };
}

export function normalise(raw) {
  const state = blank();
  if (!raw || typeof raw !== "object") return state;
  if (ENVS.includes(raw.active)) state.active = raw.active;
  for (const [id, env] of Object.entries(raw.assign ?? {})) if (ENVS.includes(env)) state.assign[id] = env;
  for (const env of ENVS) {
    const list = Array.isArray(raw.mru?.[env]) ? raw.mru[env] : [];
    state.mru[env] = [...new Set(list.filter((id) => typeof id === "string"))];
  }
  if (typeof raw.machine === "string" && raw.machine) state.machine = raw.machine;
  for (const [machine, id] of Object.entries(raw.last ?? {})) if (typeof id === "string") state.last[machine] = id;
  return state;
}

// Fold the live Spaces in: forget `gone` ids, give unassigned live ones `fresh`
// (default Personal), and rebuild each MRU from live members, appending missing
// ones in sidebar order. Returns { state, added }.
export function reconcile(state, order, { gone = [], fresh = DEFAULT_ENV } = {}) {
  const next = copy(state);
  for (const id of gone) delete next.assign[id];
  for (const [machine, id] of Object.entries(next.last ?? {})) if (gone.includes(id)) delete next.last[machine];
  const added = [];
  for (const id of order) {
    if (!(id in next.assign)) {
      next.assign[id] = fresh;
      added.push(id);
    }
  }
  const live = new Set(order);
  for (const env of ENVS) {
    const members = next.mru[env].filter((id) => next.assign[id] === env && (live.has(id) || !gone.length));
    for (const id of order) if (next.assign[id] === env && !members.includes(id)) members.push(id);
    next.mru[env] = members.filter((id) => !gone.includes(id));
  }
  return { state: next, added };
}

// Assign a Space and make it that environment's most recent one.
export function assign(state, id, env) {
  const next = copy(state);
  for (const e of ENVS) next.mru[e] = next.mru[e].filter((x) => x !== id);
  next.assign[id] = env;
  next.mru[env].unshift(id);
  return next;
}

export function touch(state, id) {
  const env = state.assign[id];
  if (!env) return state;
  const next = copy(state);
  next.mru[env] = [id, ...next.mru[env].filter((x) => x !== id)];
  return next;
}

// Most recently used live Space of env, falling back to sidebar order.
export function pickTarget(state, env, order) {
  const live = new Set(order);
  return state.mru[env].find((id) => live.has(id) && state.assign[id] === env)
    ?? order.find((id) => state.assign[id] === env) ?? null;
}

// The environment a toggle leaves. Focus normally keeps `active` in step with the
// focused Space; when they differ and the stored environment still has members,
// the focused Space wins. An empty stored environment is the limbo left by
// toggling into it, and the stored value wins so the next toggle returns.
export function currentEnv(state, focusedId, order) {
  const focusedEnv = state.assign[focusedId];
  if (ENVS.includes(focusedEnv) && focusedEnv !== state.active && order.some((id) => state.assign[id] === state.active)) return focusedEnv;
  return state.active;
}

// `order`: this computer's Spaces. `everywhere`: every computer's; when this one
// has none of the other environment, its most recent Space on another computer.
export function planToggle(state, order, focusedId, everywhere = order) {
  const from = currentEnv(state, focusedId, order);
  let next = focusedId ? touch(state, focusedId) : state;
  const dest = other(from);
  const target = pickTarget(next, dest, order) ?? pickTarget(next, dest, everywhere);
  next = { ...copy(next), active: dest };
  return { state: next, dest, target };
}

// Move a Space to the other environment; stay in the source when it has another
// Space (remaining), else follow the moved Space.
export function planSend(state, order, id) {
  const src = state.assign[id] ?? DEFAULT_ENV;
  const dest = other(src);
  let next = assign(state, id, dest);
  const remaining = pickTarget(next, src, order);
  next = { ...next, active: remaining ? src : dest };
  return { state: next, src, dest, remaining };
}

// Move several Spaces to `dest` (the sidebar's group bar). Only the Space you
// are in (`current`) changes where you are, as with planSend: stay in its
// environment at its most recent Space left (remaining), else follow it.
export function planMove(state, order, ids, dest, current) {
  const moved = [...new Set(ids)].filter((id) => (state.assign[id] ?? DEFAULT_ENV) !== dest);
  // Backwards, so the first id ends up the most recent there.
  const next = [...moved].reverse().reduce((s, id) => assign(s, id, dest), state);
  if (!moved.includes(current)) return { state: next, moved, dest, remaining: null };
  const src = state.assign[current] ?? DEFAULT_ENV;
  const remaining = pickTarget(next, src, order);
  return { state: { ...next, active: remaining ? src : dest }, moved, dest, remaining };
}

// The question before closing several Spaces at once: which ones (`names`, at
// most five, then how many more) and what it ends, from their conversations'
// dots (next-agent's), the busy and unread ones named.
export function closeQuestion(names, dots) {
  const n = (k, one, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
  const and = (list) => (list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}` : list[0] ?? "");
  const tally = (d) => dots.filter((x) => x === d).length;
  const busy = and([[tally("blocked"), "needs you", "need you"], [tally("review"), "unread", "unread"], [tally("working"), "working", "working"]]
    .filter(([k]) => k > 0).map(([k, one, many]) => n(k, one, many)));
  const which = names.length > 5 ? and([...names.slice(0, 5), `${names.length - 5} more`]) : and(names);
  const ends = dots.length ? ` Ends ${n(dots.length, "conversation")}${busy ? `: ${busy}` : ""}.` : "";
  return { title: `Close ${n(names.length, "Space")}?`, detail: `${which}.${ends} Their folders and branches stay.` };
}

// The order to close a group in: the Space you are in last, so the app does not
// show each of the others on the way.
export const closeOrder = (ids, current) => [...ids.filter((id) => id !== current), ...ids.filter((id) => id === current)];

// A conversation's dot, as the sidebar shows it: next-agent's, else the app's status.
export const dotOf = (a, dots = {}) => dots[a.address]
  ?? (a.status === "blocked" ? "blocked" : a.status === "done" ? "review" : a.status === "working" ? "working" : "idle");

// The person focused a Space: it becomes its environment's most recent and its
// computer's last one, and the active environment and computer follow it.
export function planFocused(state, id) {
  if (!id) return state;
  const next = id in state.assign ? touch(state, id) : assign(state, id, state.active);
  const machine = machineOf(id);
  return { ...next, active: next.assign[id], machine, last: { ...next.last, [slot(machine)]: id } };
}

// The Spaces of `order` on one computer.
export function onMachine(order, machine) {
  return order.filter((id) => machineOf(id) === (machine ?? null));
}

// The assignments another computer's app holds for its own Spaces (`raw`: its
// shared "spaces-env"), under the ids this app gives them ("<machine>/sp…").
// Its view of a third computer's Spaces is left out.
export function ownerAssign(raw, machine) {
  const out = {};
  for (const [id, env] of Object.entries(normalise(raw).assign)) if (!id.includes("/")) out[`${machine}/${id}`] = env;
  return out;
}

// Take another computer's assignments (`owner`) for its live Spaces (`live`).
// What it changed since it said `seen` (or says for the first time) wins; what
// it did not change leaves a move made here. A taken Space goes last in its
// environment's MRU: it was not used. Returns { state, changed: [ids] }.
export function adoptOwner(state, owner, seen = {}, live = null) {
  let next = state;
  const changed = [];
  for (const [id, env] of Object.entries(owner)) {
    if ((live && !live.has(id)) || !ENVS.includes(env) || next.assign[id] === env) continue;
    if (seen[id] === env && id in next.assign) continue;
    next = copy(next);
    for (const e of ENVS) next.mru[e] = next.mru[e].filter((x) => x !== id);
    next.assign[id] = env;
    next.mru[env].push(id);
    changed.push(id);
  }
  return { state: next, changed };
}

// Spaces the sidebar shows, in `order`: the active environment's on the active
// computer, and the focused Space wherever it belongs.
export function visible(state, order, focusedId) {
  return order.filter((id) => ((state.assign[id] ?? DEFAULT_ENV) === state.active && machineOf(id) === (state.machine ?? null)) || id === focusedId);
}

// Where switching to `machine` lands: the Space last used there, else the most
// recent of the active environment there, else of the other one; null when it
// has no Spaces.
export function machineTarget(state, machine, order) {
  const here = onMachine(order, machine);
  const last = state.last?.[slot(machine)];
  if (last && here.includes(last)) return last;
  return pickTarget(state, state.active, here) ?? pickTarget(state, other(state.active), here);
}

// The Space you were in (`was`) closed and the app showed `now`, the next one in
// its own list, which may be anywhere, even on another computer. `state` shows
// where you were; `before` is the sidebar's order while `was` was in it, `order`
// the live Spaces now. Where to go instead: the row that moves up into its place
// among that environment's Spaces on that computer, else the row above it, else
// the other environment's most recent Space there; null to stay.
export function afterClose(state, before, order, was, now) {
  const live = new Set(order);
  const rows = before.filter((id) => id === was || ((state.assign[id] ?? DEFAULT_ENV) === state.active && machineOf(id) === (state.machine ?? null)));
  const at = rows.indexOf(was);
  const near = [...rows.slice(at + 1), ...rows.slice(0, Math.max(at, 0)).reverse()].find((id) => live.has(id));
  const to = near ?? pickTarget(state, other(state.active), onMachine(order, state.machine));
  return to && to !== now ? to : null;
}

// Switch computers. `computers`: this one (null) and the connected others, in
// sidebar order; `step` +1 / -1 moves along them (wrapping), or `to` names one.
// Returns { state, dest, target }, or { stay: true } when there is nowhere else to go.
export function planMachine(state, order, computers, { step = 1, to } = {}) {
  const from = state.machine ?? null;
  let dest;
  if (to !== undefined) dest = to || null;
  else {
    const list = computers.length ? computers : [null];
    const at = list.indexOf(from);
    // A computer that went away counts as just before this one, so +1 comes home.
    dest = at < 0 ? (step > 0 ? list[0] : list[list.length - 1]) : list[(at + step + list.length) % list.length];
  }
  if (dest === from && to === undefined) return { stay: true, state, dest, target: null };
  return { state: { ...copy(state), machine: dest }, dest, target: machineTarget(state, dest, order) };
}

// --- The mod ------------------------------------------------------------------

export const KEY = "spaces-env";
// The Spaces tree publishes every Space id in its display order.
const ORDER = "spaces-tree.order";
// The Spaces picked in the sidebar (see Picks above).
export const PICKED = "spaces-tree.picked";
// The app's own question, and its size here.
const CONFIRM = { mod: "confirm", kind: "dialog", width: 440, height: 200 };

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// Another computer's app state, from its home; how often it is read.
const OWNER_FILE = ".config/herdr-app/shared.json";
const PULL_MS = 15000;
// How long after you leave a Space its closing still counts as why you left.
const CLOSE_MS = 2000;
const PILL_GAP = 2; // px between the labels
const PILL_SPRING = { response: 220, damping: 0.9 }; // the highlight's slide

export default class SpacesEnv extends View {
  init(_props, cx) {
    this.started = false;
    this.focus = null;
    try { this.seen = JSON.parse(localStorage.getItem("owners") ?? "{}") ?? {}; } catch { this.seen = {}; }
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        try { this.command(command); } catch (e) { notify({ title: "spaces-env", body: String(e?.message ?? e), level: "error" }); }
        cx.notify();
      }
    });
    this.pull(cx);
    cx.timer.every(PULL_MS, (cx) => this.pull(cx));
  }

  // Read each connected computer's own Personal/Work and take what changed there
  // (adoptOwner). While the window is in the background, only computers not
  // read yet.
  pull(cx) {
    if (this.pulling) return;
    const due = machines().filter((m) => m.name && m.layout === "ready" && (window().active || !(m.name in this.seen))).map((m) => m.name);
    if (!due.length) return;
    this.pulling = true;
    cx.spawn(async (cx) => {
      try {
        for (const m of due) {
          let owner;
          try {
            const r = await exec("cat", [OWNER_FILE], { on: m, timeout: 10000 });
            if (r.code !== 0) continue; // no Herdr app there: this app's choices stand
            owner = ownerAssign(JSON.parse(r.stdout)?.[KEY], m);
          } catch {
            continue;
          }
          const live = new Set(onMachine(this.order(), m));
          const { state, changed } = adoptOwner(normalise(shared(KEY)), owner, this.seen[m] ?? {}, live);
          if (changed.length) setShared(KEY, state);
          // Only live ones count as seen: one still loading here is taken once it shows.
          this.seen[m] = Object.fromEntries(Object.entries(owner).filter(([id]) => live.has(id)));
          try { localStorage.setItem("owners", JSON.stringify(this.seen)); } catch { /* outside the app */ }
        }
      } finally {
        this.pulling = false;
      }
      cx.notify();
    });
  }

  // A Space on another computer moved environment here: tell that computer's app.
  // If it is not listening, the next pull keeps this choice (adoptOwner).
  tell(id, env) {
    const m = machineOf(id);
    if (!m) return;
    exec("herdr-app", ["do", `${KEY}.assign:${id.slice(m.length + 1)}=${env}`], { on: m, timeout: 10000 }).catch(() => {});
  }

  // Spaces in the sidebar's order (the tree nests worktrees under their repo).
  order() {
    const live = spaces().map((s) => s.id);
    const tree = shared(ORDER);
    if (!Array.isArray(tree)) return live;
    const set = new Set(live);
    return [...tree.filter((id) => set.has(id)), ...live.filter((id) => !tree.includes(id))];
  }

  // Fold live Spaces and focus into the state; save it when it changed.
  sync() {
    let state = normalise(shared(KEY));
    const order = this.order();
    // A machine still loading lists no Spaces yet: forget only what a ready
    // machine no longer has.
    const ready = new Set(machines().filter((m) => m.layout === "ready").map((m) => m.name ?? null));
    const live = new Set(order);
    const gone = Object.keys(state.assign).filter((id) => !live.has(id) && ready.has(machineOf(id)));
    // Spaces already there when this starts default to Personal; later ones
    // join the environment you are in.
    ({ state } = reconcile(state, order, { gone, fresh: this.started ? state.active : DEFAULT_ENV }));
    if (order.length || ready.size) this.started = true;
    // A computer that was removed: back to this one.
    const known = new Set(machines().map((m) => m.name ?? null));
    if (state.machine && known.size && !known.has(state.machine)) state = { ...state, machine: null };
    const current = spaces().find((s) => s.active)?.id ?? null;
    // Until the app shows where afterClose goes, the Space it showed is no choice of yours.
    if (this.back && current !== this.back.from) this.back = null;
    if (current && current !== this.focus && !this.back) {
      // The Space you leave, where you were and the sidebar's order then, in case
      // the app moved you because it closed: it may drop it from spaces() a frame
      // or two later.
      this.left = this.focus
        ? { id: this.focus, to: current, at: Date.now(), active: state.active, machine: state.machine, order: this.rows ?? order }
        : null;
      this.focus = current;
      if (!this.left || live.has(this.left.id)) state = planFocused(state, current);
    }
    const left = this.left;
    if (left && (current !== left.to || Date.now() - left.at > CLOSE_MS)) this.left = null;
    else if (left && !live.has(left.id)) {
      this.left = null;
      const to = afterClose({ ...state, active: left.active, machine: left.machine }, left.order, order, left.id, current);
      if (to) this.back = { from: current, to };
      state = planFocused(state, to ?? current);
      this.focus = to ?? current;
    }
    if (current) this.rows = order;
    if (!same(state, normalise(shared(KEY)))) setShared(KEY, state);
    return { state, order, current };
  }

  // The live Spaces among `list` ("<id>,<id>"), in its order.
  live(list) {
    const ids = new Set(spaces().map((s) => s.id));
    return list.split(",").filter((id) => ids.has(id));
  }

  // The Spaces picked in the sidebar that are still there.
  picks() {
    const list = shared(PICKED);
    return Array.isArray(list) ? this.live(list.filter((id) => typeof id === "string" && !id.includes(",")).join(",")) : [];
  }

  unpick() {
    if ((shared(PICKED) ?? []).length) setShared(PICKED, []);
  }

  // Several Spaces to `env` (planMove), telling other computers' apps.
  moveGroup(ids, env, state, here, current) {
    this.unpick();
    const plan = planMove(state, here, ids, env, current);
    if (!plan.moved.length) return;
    setShared(KEY, plan.state);
    for (const id of plan.moved) this.tell(id, env);
    const what = plan.moved.length === 1 ? spaces().find((s) => s.id === plan.moved[0])?.name ?? plan.moved[0] : `${plan.moved.length} Spaces`;
    notify({ title: `Sent ${what} to ${title(env)}`, level: "info", timeout: 2500 });
    if (plan.remaining) this.select(plan.remaining, plan.state);
  }

  select(id, state, label) {
    run("space.select", { id });
    const s = spaces().find((x) => x.id === id);
    if (label) notify({ title: `${label} · ${s?.name ?? id}`, level: "info", timeout: 2000 });
    this.focus = id;
    setShared(KEY, planFocused(state, id));
  }

  command(raw) {
    const [command, value] = [raw.split(":")[0], raw.includes(":") ? raw.slice(raw.indexOf(":") + 1) : ""];
    const { state, order, current } = this.sync();
    const name = (id) => spaces().find((s) => s.id === id)?.name ?? id;
    // The environment keys stay on the active computer.
    const here = onMachine(order, state.machine);
    if (command === "toggle") {
      const plan = planToggle(state, here, current, order);
      setShared(KEY, plan.state);
      if (!plan.target) return notify({ title: `${title(plan.dest)} has no Spaces`, body: "New Spaces will start there.", level: "info" });
      this.select(plan.target, plan.state, title(plan.dest));
    } else if (command === "machine" || command === "machine-prev" || command === "machine-to") {
      const remote = machines().filter((m) => m.name);
      if (command === "machine-to" && value && !remote.some((m) => m.name === value)) {
        return notify({ title: `No computer named ${value}`, level: "warning" });
      }
      const computers = [null, ...remote.filter((m) => m.layout === "ready").map((m) => m.name).sort()];
      const plan = planMachine(state, order, computers, command === "machine-to" ? { to: value } : { step: command === "machine" ? 1 : -1 });
      if (plan.stay) {
        const away = remote.filter((m) => m.layout !== "ready").map((m) => m.name);
        return notify({
          title: "No other computer is connected",
          body: away.length ? `${away.join(", ")} ${away.length === 1 ? "is" : "are"} not reachable right now.` : "Add one with Add machine in the sidebar.",
          level: "info",
        });
      }
      setShared(KEY, plan.state);
      if (!plan.target) return notify({ title: `${machineTitle(plan.dest)} has no Spaces`, body: "Click New space there in the sidebar.", level: "info" });
      this.select(plan.target, plan.state, machineTitle(plan.dest));
    } else if (command === "send" && this.picks().length) {
      this.moveGroup(this.picks(), other(state.active), state, here, current);
    } else if (command === "send") {
      if (!current) return notify({ title: "No current Space to send", level: "warning" });
      const plan = planSend(state, here, current);
      setShared(KEY, plan.state);
      this.tell(current, plan.dest);
      if (!plan.remaining) {
        return notify({ title: `Sent ${name(current)} to ${title(plan.dest)}`, body: `${title(plan.src)} is empty.`, level: "info" });
      }
      notify({ title: `Sent ${name(current)} to ${title(plan.dest)}`, level: "info", timeout: 2500 });
      this.select(plan.remaining, plan.state);
    } else if (command === "move") {
      const at = value.indexOf("=");
      const env = value.slice(0, at);
      if (at < 0 || !ENVS.includes(env)) throw new Error(`move needs <env>=<space id>,<space id>, got ${value}`);
      this.moveGroup(this.live(value.slice(at + 1)), env, state, here, current);
    } else if (command === "close") {
      const ids = value ? this.live(value) : this.picks();
      // Nothing picked: the app's own close of the Space you are in, as the key did.
      if (!value && !ids.length) return run("space.close", current ? { id: current } : {});
      if (!ids.length) return;
      const dots = shared("next-agent.dots") ?? {};
      const q = closeQuestion(ids.map(name), agents().filter((a) => ids.includes(a.space)).map((a) => dotOf(a, dots)));
      openOverlay({ ...CONFIRM, props: { title: q.title, detail: q.detail, command: { name: `${KEY}.close-now:${ids.join(",")}` } } });
    } else if (command === "close-now") {
      for (const id of closeOrder(this.live(value), current)) run("space.close", { id, confirmed: true });
      this.unpick();
    } else if (command === "select" || command === "next" || command === "prev") {
      const shown = visible(state, order, current);
      if (!shown.length) return;
      const at = shown.indexOf(current);
      const index = command === "select" ? parseInt(value, 10) - 1
        : (Math.max(at, 0) + (command === "next" ? 1 : shown.length - 1)) % shown.length;
      if (shown[index]) this.select(shown[index], state);
    } else if (command === "assign") {
      const [id, env] = value.split("=");
      if (!id || !ENVS.includes(env)) throw new Error(`assign needs <space id>=personal|work, got ${value}`);
      setShared(KEY, { ...assign(state, id, env), active: state.active });
    } else if (command === "status") {
      const count = (env) => here.filter((id) => (state.assign[id] ?? DEFAULT_ENV) === env).length;
      notify({ title: `Active: ${title(state.active)} · ${machineTitle(state.machine)}`, body: `Personal ${count("personal")} · Work ${count("work")}`, level: "info" });
    } else {
      notify({ title: `spaces-env: unknown command ${raw}`, level: "warning" });
    }
  }

  render(cx) {
    const t = theme();
    const { state } = this.sync();
    // Go there after this frame, not while drawing it.
    if (this.back && !this.back.sent) {
      const back = this.back;
      back.sent = true;
      cx.timer.after(0, (cx) => {
        if (this.back !== back) return;
        try { run("space.select", { id: back.to }); } finally { this.back = null; }
        cx.notify();
      });
    }
    const widths = this.widths ?? {}; // px at zoom 1, from on_size_change
    const measured = ENVS.every((env) => widths[env] > 0);
    const left = ENVS.slice(0, ENVS.indexOf(state.active)).reduce((x, env) => x + widths[env] + PILL_GAP, 0);
    const pill = (env) => div()
      .id(`env-${env}`)
      .px(7)
      .h(18)
      .flex()
      .items_center()
      .rounded(5)
      .when(env === state.active, (el) => el.text_color(t.foreground))
      .when(!measured && env === state.active, (el) => el.bg(t.selected))
      .on_size_change((size, cx) => {
        const width = size.width / (settings().zoom ?? 1);
        if (Math.abs((this.widths?.[env] ?? 0) - width) < 0.5) return;
        this.widths = { ...this.widths, [env]: width };
        cx.notify();
      })
      .child(title(env));
    return h_flex()
      .id("spaces-env")
      .size_full()
      .px(8)
      .gap(2)
      .items_center()
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .text_size(11.5)
      .text_color(t.dim)
      .cursor_pointer()
      .tooltip(`Toggle to ${title(other(state.active))} (C-a ;), send this Space there (C-a :)`)
      .on_click(() => this.command("toggle"))
      .child(h_flex()
        .relative()
        .gap(PILL_GAP)
        .items_center()
        .when(measured, (el) => el.child(div().id("env-highlight").absolute().top(0).h(18).rounded(5).bg(t.selected)
          .left(left).w(widths[state.active]).spring("left", PILL_SPRING).spring("width", PILL_SPRING)))
        .children(ENVS.map(pill)));
  }
}
