// Next agent: which conversations need you, per terminal, and keys to visit them.
// The terminal Herdr next-agent plugin, as an app mod in the status bar (a
// mod's key commands only reach a copy that is on screen, and no key hides
// the status bar).
//
//   next-agent.jump           the next blocked, then finished-unreviewed, agent
//                             (Saved ones are skipped)
//   next-agent.back           back to where the jumps started (again: return)
//   next-agent.toggle-unread  save this conversation for later until you reply
//                             (again: unsave it, marking it read); with
//                             conversations picked in the sidebar, all of them
//   next-agent.save:<t>,<t>   save those conversations (the sidebar's group menu)
//   next-agent.read:<t>,<t>   unsave them and mark them read
//   next-agent.latest         the agent that most recently came to need you
//
// Publishes shared("next-agent.dots") = { address: "blocked" | "review" |
// "saved" | "working" | "idle" } for the Spaces tree and pane headers.
//
// A /rho fan-out's workers (shared "spaces-tree.fanout", with the state each
// one's status file names) report to their coordinator conversation, which
// tells you what matters: a worker's finished turn is not To review, and one
// whose status file says it needs you counts as blocked (fanBucket).
//
// To review and Saved are the same in every Herdr app that shows a conversation
// (this Mac's, and another Mac's own app): what you read or save is written as
// labels on the conversation's terminal, which every app reads (see Shared marks).
//
// A count that changed fades in (natively): drawn hidden by the render that
// first shows it, shown by a render FRAME ms later.

import { View, div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { agents, terminals, focused, panes, run, notify, theme, shared, setShared, nextCommand, hc, window, checking } from "herdr";

// --- Rules (pure; tested by lib/herdr-app-mods) ------------------------------
// Per-terminal review state for agent conversations: the rules of the terminal
// Herdr next-agent plugin (herdr/plugins/next-agent/next_agent.py), ported for
// the app. Pure functions; the mod below feeds them agents() and keeps the result.
//
// The app's own `done` turns `idle` as soon as anyone looks at the agent's tab,
// which clears every split sibling at once. This ledger is per terminal:
// only focusing that terminal reviews it.

// `blocked` needs an answer now; `done` is a finished conversation not yet reviewed.
export const PRIORITY = ["blocked", "done"];

export function blank(created = null) {
  return { created, status: null, unread: false, raised: null, worked: false, seen: null, kept: false };
}

// A stored entry, upgraded; reset when the address now belongs to a new terminal.
export function normalise(entry, created = null) {
  if (!entry || typeof entry !== "object") return blank(created);
  if (created != null && entry.created != null && entry.created !== created) return blank(created);
  const status = typeof entry.status === "string" ? entry.status : null;
  const unread = entry.unread === true;
  return {
    created: created ?? entry.created ?? null,
    status,
    unread,
    raised: PRIORITY.includes(entry.raised) ? entry.raised : unread ? "done" : null,
    worked: entry.worked === true || status === "working",
    seen: Number.isInteger(entry.seen) ? entry.seen : null,
    kept: entry.kept === true,
  };
}

function fold(entry, status, focused, seq) {
  if (focused) {
    Object.assign(entry, {
      status, unread: false, raised: null, worked: status === "working",
      seen: Number.isInteger(seq) ? seq : entry.seen,
    });
    return;
  }
  if (status === "working") {
    Object.assign(entry, { status, unread: false, raised: null, worked: true });
    return;
  }
  if (status === "blocked") {
    Object.assign(entry, { status, unread: true, raised: "blocked" });
    return;
  }
  if (status === "error") {
    // An errored turn (e.g. an offline/API failure) raises Needs you once, like
    // `done`, and clears once focused — unlike a live `blocked` dialog.
    if (entry.status !== "error" || entry.worked) Object.assign(entry, { unread: true, raised: "blocked" });
    entry.status = status;
    return;
  }
  if (status === "done") {
    // Only a new finish: the app keeps reporting a done you already looked at
    // as done while its window is in the background.
    if (entry.status !== "done" || entry.worked) Object.assign(entry, { unread: true, raised: "done" });
    entry.status = status;
    return;
  }
  // idle: the app downgrades an unseen finish to idle once its tab is shown, so
  // fall back to work observed since this terminal was last focused.
  if (!entry.unread && entry.worked) {
    const moved = entry.seen === null || (Number.isInteger(seq) && seq > entry.seen);
    if (moved) Object.assign(entry, { unread: true, raised: "done" });
  }
  entry.status = status;
}

// One observation of an agent folded into its entry (a new object is returned).
// The focused terminal counts as reviewed, even while the window is in the
// background. One kept unread stays unread through focus until a new turn
// starts, i.e. the person replied.
export function observe(entry, status, focused, seq, created = null) {
  const next = normalise(entry, created);
  if (status === "working" && next.status !== "working") next.kept = false;
  fold(next, status, focused, seq);
  if (next.kept) Object.assign(next, { unread: true, raised: next.raised ?? "done" });
  return next;
}

// Keep the conversation in front of you unread until you reply, or mark it read now.
export function setKept(entry, keep, status, seq, created = null) {
  let next = { ...normalise(entry, created), kept: false };
  next = observe(next, status, true, seq, created);
  if (keep) Object.assign(next, { kept: true, unread: true, raised: "done" });
  return next;
}

// The priority bucket of a live agent, or null when it needs no attention.
// A saved conversation (C-a m) is "saved" whatever it is doing, until you
// reply; jumps and the status bar counts leave it out (not in PRIORITY).
export function bucket(status, entry) {
  if (entry?.kept === true) return "saved";
  if (status === "blocked") return "blocked";
  if ((status === "done" || status === "idle" || status === "error") && entry?.unread === true) return entry.raised ?? "done";
  return null;
}

// A fan-out worker's bucket. `state`: what its status file names, null if
// nothing; undefined: not a worker. Saved and blocked stay; needs-you or
// blocked in its file counts as blocked while unread (`done`) or still working
// on other parts, and clears once you have read an idle/finished turn; a
// finished turn is its coordinator's to read, not To review.
export const FANOUT = "spaces-tree.fanout";
export function fanBucket(b, state, status) {
  if (state === undefined || b === "saved" || b === "blocked") return b;
  if ((state === "needs-you" || state === "blocked") && (b === "done" || status === "working")) return "blocked";
  return b === "done" ? null : b;
}

// herdr-app maps a terminal's `error` status (a failed turn) onto `blocked` on
// agents(). Recover `"error"` from the terminal so reading it clears Needs you,
// while a real `blocked` dialog stays until answered.
export const effectiveStatus = (agent, terminal) => (
  terminal?.status === "error" || terminal?.status?.state === "error" ? "error" : agent.status
);

// What the tree and pane headers show: blocked, review, saved, working or idle.
export function dot(status, attention) {
  if (attention === "blocked") return "blocked";
  if (attention === "saved") return "saved";
  if (attention) return "review";
  return status === "working" ? "working" : "idle";
}

// --- Shared marks (pure) -------------------------------------------------------
// The ledger above lives in one Herdr app. Another Mac's own app shows the same
// conversations when this one reaches that Mac over ssh, and kept its own To
// review and Saved. So the mod also writes two labels on the conversation's
// terminal. Labels live in the core of the computer the terminal runs on, and
// every app connected to that core sees them at once:
//
//   next-agent.read=<turn>   reviewed at that turn: focused while the window was
//                            on screen. The core's `turn` goes up each time the
//                            agent stops working, so a later finish is new again.
//   next-agent.saved=<turn>  saved (C-a m) until the work of that turn starts,
//                            i.e. until you reply.
//
// A terminal no app has labelled yet (or whose core reports no turn) falls back
// to the ledger.

export const READ = "next-agent.read";
export const SAVED = "next-agent.saved";

const count = (v) => {
  const n = typeof v === "string" && /^\d+$/.test(v) ? Number(v) : v;
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
};

// A terminal's turn and labels: { turn, read, saved }, each a number or null.
export function marksOf(terminal) {
  const labels = terminal?.labels ?? {};
  return { turn: count(terminal?.turn), read: count(labels[READ]), saved: count(labels[SAVED]) };
}

// Labels written but not back from the core yet, laid over its marks ("" removes).
export function withPending(m, labels = {}) {
  const next = { ...m };
  if (READ in labels) next.read = count(labels[READ]);
  if (SAVED in labels) next.saved = labels[SAVED] === "" ? null : count(labels[SAVED]);
  return next;
}

// The terminal's labels already say what `labels` sets.
export function landed(terminal, labels) {
  const have = terminal?.labels ?? {};
  return Object.entries(labels).every(([k, v]) => (v === "" ? !(k in have) : have[k] === v));
}

// The turn whose work ends a save made now: this one, or the next when it is working already.
export const saveUntil = (status, turn) => (status === "working" ? turn + 1 : turn);

export function isSaved(status, m) {
  return m.turn !== null && m.saved !== null && (m.turn < m.saved || (m.turn === m.saved && status !== "working"));
}

// The bucket the labels give, or undefined when they can't tell and the ledger decides.
export function sharedBucket(status, m) {
  if (m.turn === null) return undefined;
  if (isSaved(status, m)) return "saved";
  if (m.read === null) return undefined;
  if (status === "blocked") return "blocked";
  if (status === "error") return m.turn > m.read ? "blocked" : null;
  return (status === "done" || status === "idle") && m.turn > m.read ? "done" : null;
}

// The read label for the conversation in front of you, when it is behind.
export function readLabels(m, inFront) {
  return inFront && m.turn !== null && (m.read === null || m.read < m.turn) ? { [READ]: String(m.turn) } : null;
}

// C-a m: save until you reply, or unsave and mark read.
export function savedLabels(status, m, save) {
  if (m.turn === null) return null;
  return { [READ]: String(m.turn), [SAVED]: save ? String(saveUntil(status, m.turn)) : "" };
}

// Once, when the labels start: what this app's ledger knew about a conversation
// no app has labelled yet. Read and saved ones are labelled; an unread one is
// left alone, so another app that read it wins.
export function seedLabels(status, m, entry) {
  if (m.turn === null || m.read !== null || m.saved !== null) return null;
  if (entry?.kept) return savedLabels(status, m, true);
  return entry && !entry.unread ? { [READ]: String(m.turn) } : null;
}

// The next agent to visit. `candidates`: [{ address, bucket }] in display order;
// returns { target } or { message } when there is nowhere to go.
export function pickJump(candidates, focusedAddress) {
  const ranked = candidates
    .map((c, i) => ({ ...c, i }))
    .filter((c) => PRIORITY.includes(c.bucket))
    .sort((a, b) => PRIORITY.indexOf(a.bucket) - PRIORITY.indexOf(b.bucket) || a.i - b.i);
  if (!ranked.length) return { message: "No agent needs attention" };
  if (ranked.length === 1 && ranked[0].address === focusedAddress) return { message: "No other agent needs attention" };
  const at = ranked.findIndex((c) => c.address === focusedAddress);
  return { target: ranked[at < 0 ? 0 : (at + 1) % ranked.length] };
}

// The agent that most recently came to need you (terminal Herdr's C-a o, which
// opened the latest notification's pane): `candidates` [{ address, bucket, seq }].
export function pickLatest(candidates, focusedAddress) {
  const waiting = candidates.filter((c) => PRIORITY.includes(c.bucket) && c.address !== focusedAddress);
  if (!waiting.length) return { message: "No other agent needs attention" };
  return { target: waiting.reduce((best, c) => ((c.seq ?? 0) > (best.seq ?? 0) ? c : best)) };
}

// The return chain after a jump from `from` to `to` (pane ids): continue an
// active chain, otherwise start one from where the person was.
export function afterJump(chain, from, to) {
  if (!from || from === to) return chain ?? {};
  const origin = chain?.last === from ? chain.origin : from;
  return { origin, last: to };
}

// Where `back` goes: { target, chain } or { message }. Going back is a toggle:
// the pane left becomes the next return target, ending the chain.
export function planBack(chain, focusedPane, livePanes) {
  const origin = chain?.origin;
  if (!origin) return { message: "No pane to return to" };
  if (!livePanes.has(origin)) return { message: "Previous pane is gone", chain: {} };
  if (origin === focusedPane) return { message: "Already on the previous pane" };
  return { target: origin, chain: { origin: focusedPane, last: null } };
}

// --- The mod ------------------------------------------------------------------

export const DOTS = "next-agent.dots";
// The Spaces tree publishes the agents it shows, in its order.
const ORDER = "spaces-tree.agents";
// Conversations Shift- or Cmd-clicked in the sidebar (spaces-tree's picks).
export const PICKED = "spaces-tree.picked-conversations";

// C-a m on several picked conversations: save them all (true), or unsave them
// all when every one is saved already. `buckets`: theirs.
export const groupKeep = (buckets) => !buckets.length || !buckets.every((b) => b === "saved");
export const GLYPH = { blocked: "◆", review: "●", saved: "■", working: "◐", idle: "○" };
export const TONE = { blocked: "blocked", review: "done", saved: "accent", working: "working", idle: "idle" };

// Every mark in one font, so each has the \u25d0 size and centre (see spaces-tree).
const MARK_FONT = "Hiragino Sans";
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const FADE = 200; // a changed count fading in, ms
const FRAME = 32; // long enough for one frame to be drawn in between
const PENDING_MS = 15000; // a label write not back by then is given up
const QUIET_MS = 30000; // after a failed write, automatic ones to that terminal wait
const VISIBLE_MS = 2000; // how often to notice the window coming back on screen

export default class NextAgent extends View {
  init(_props, cx) {
    this.ledger = JSON.parse(localStorage.getItem("ledger") ?? "{}");
    this.chain = JSON.parse(localStorage.getItem("chain") ?? "{}");
    this.pending = new Map(); // address -> { labels, at }: written, not back yet
    this.quiet = new Map(); // address -> ms until automatic writes try again
    // Conversations the ledger knew before the labels started, still to label once.
    let seed = null;
    try { seed = JSON.parse(localStorage.getItem("seed") ?? "null"); } catch { /* start again */ }
    this.seed = new Set(Array.isArray(seed) ? seed : Object.keys(this.ledger));
    if (!Array.isArray(seed)) localStorage.setItem("seed", JSON.stringify([...this.seed]));
    // A focused conversation counts as read only with the window on screen, so
    // redraw when it comes back.
    this.visible = window()?.visible;
    cx.timer.every(VISIBLE_MS, (cx) => {
      const visible = window()?.visible;
      if (visible !== this.visible) { this.visible = visible; cx.notify(); }
    });
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        try { this.command(command); } catch (e) { notify({ title: "next-agent", body: String(e?.message ?? e), level: "error" }); }
        cx.notify();
      }
    });
  }

  // A terminal's marks, with what this app wrote and the core has not sent back yet.
  marks(address, terminal) {
    const m = marksOf(terminal);
    const p = this.pending.get(address);
    if (!p) return m;
    if (landed(terminal, p.labels) || Date.now() - p.at > PENDING_MS) {
      this.pending.delete(address);
      return m;
    }
    return withPending(m, p.labels);
  }

  // Set labels on a terminal, here or on another computer (its address names it).
  label(address, labels) {
    if (checking()) return;
    const p = this.pending.get(address);
    this.pending.set(address, { labels: { ...(p?.labels ?? {}), ...labels }, at: Date.now() });
    const failed = () => {
      this.pending.delete(address);
      this.quiet.set(address, Date.now() + QUIET_MS);
    };
    hc(["label", address, ...Object.entries(labels).map(([k, v]) => `${k}=${v}`)])
      .then((r) => { if (r?.code !== 0) failed(); }, failed);
  }

  // Fold every live agent into the ledger and its labels; publish the dots when they change.
  sync() {
    const list = agents();
    const all = terminals();
    const byAddress = new Map(all.map((t) => [t.address, t]));
    const onScreen = window()?.visible !== false;
    const now = Date.now();
    const ledger = {};
    const dots = {};
    const buckets = {};
    const fan = shared(FANOUT) ?? {};
    let seeded = false;
    for (const a of list) {
      const t = byAddress.get(a.address);
      const status = effectiveStatus(a, t);
      const created = t?.created_ms ?? null;
      const before = this.ledger[a.address];
      const entry = observe(before, status, a.focused, a.seq, created);
      ledger[a.address] = entry;
      let m = this.marks(a.address, t);
      let want = (this.quiet.get(a.address) ?? 0) > now ? null : readLabels(m, a.focused && onScreen);
      if (this.seed.has(a.address) && m.turn !== null) {
        // Only the conversation the ledger knew, not a new one at a reused address.
        const same = before && (before.created == null || created == null || before.created === created);
        if (!want && same && (this.quiet.get(a.address) ?? 0) <= now) want = seedLabels(status, m, entry);
        this.seed.delete(a.address);
        seeded = true;
      }
      if (want) {
        this.label(a.address, want);
        m = this.marks(a.address, t);
      }
      const fromLabels = sharedBucket(status, m);
      buckets[a.address] = fanBucket(fromLabels === undefined ? bucket(status, entry) : fromLabels, fan[a.address], status);
      dots[a.address] = dot(status, buckets[a.address]);
    }
    // Keep entries of terminals that are only briefly missing (a restart lists
    // nothing at first); drop those whose terminal has ended.
    const live = new Set(all.filter((t) => t.state === "live").map((t) => t.address));
    for (const [address, entry] of Object.entries(this.ledger)) {
      if (!(address in ledger) && (live.has(address) || !all.length)) ledger[address] = entry;
    }
    if (!same(ledger, this.ledger)) {
      this.ledger = ledger;
      localStorage.setItem("ledger", JSON.stringify(ledger));
    }
    for (const address of this.seed) {
      if (!(address in ledger)) { this.seed.delete(address); seeded = true; }
    }
    if (seeded) localStorage.setItem("seed", JSON.stringify([...this.seed]));
    if (!same(dots, shared(DOTS) ?? {})) setShared(DOTS, dots);
    return { list, buckets };
  }

  saveChain(chain) {
    this.chain = chain ?? {};
    localStorage.setItem("chain", JSON.stringify(this.chain));
  }

  // Save (`keep`) or unsave and mark read each of these conversations, as C-a m does one.
  keep(list, addresses, keep) {
    const byTerminal = new Map(terminals().map((x) => [x.address, x]));
    for (const a of list.filter((x) => addresses.includes(x.address))) {
      const t = byTerminal.get(a.address);
      const status = effectiveStatus(a, t);
      this.ledger = { ...this.ledger, [a.address]: setKept(this.ledger[a.address], keep, status, a.seq, t?.created_ms ?? null) };
      const labels = savedLabels(status, this.marks(a.address, t), keep);
      if (labels) this.label(a.address, labels);
    }
    localStorage.setItem("ledger", JSON.stringify(this.ledger));
    this.sync();
  }

  command(raw) {
    const [command, value] = raw.includes(":") ? [raw.slice(0, raw.indexOf(":")), raw.slice(raw.indexOf(":") + 1)] : [raw, ""];
    const { list, buckets } = this.sync();
    const f = focused();
    // The conversations picked in the sidebar (spaces-tree), still there.
    const picked = (Array.isArray(shared(PICKED)) ? shared(PICKED) : []).filter((x) => list.some((a) => a.address === x));
    if (command === "jump") {
      const order = shared(ORDER);
      const byAddress = new Map(list.map((a) => [a.address, a]));
      const ordered = Array.isArray(order)
        ? [...order.map((address) => byAddress.get(address)).filter(Boolean), ...list.filter((a) => !order.includes(a.address))]
        : list;
      const pick = pickJump(ordered.map((a) => ({ address: a.address, bucket: buckets[a.address] })), f?.terminal);
      if (pick.message) return notify({ title: pick.message, level: "info", timeout: 2500 });
      const target = byAddress.get(pick.target.address);
      run("pane.focus", { pane: target.pane });
      this.saveChain(afterJump(this.chain, f?.pane, target.pane));
    } else if (command === "latest") {
      const pick = pickLatest(list.map((a) => ({ address: a.address, bucket: buckets[a.address], seq: a.seq })), f?.terminal);
      if (pick.message) return notify({ title: pick.message, level: "info", timeout: 2500 });
      const target = list.find((a) => a.address === pick.target.address);
      run("pane.focus", { pane: target.pane });
      this.saveChain(afterJump(this.chain, f?.pane, target.pane));
    } else if (command === "back") {
      const plan = planBack(this.chain, f?.pane, new Set(panes().map((p) => p.pane)));
      if (plan.chain) this.saveChain(plan.chain);
      if (plan.message) return notify({ title: plan.message, level: "info", timeout: 2500 });
      run("pane.focus", { pane: plan.target });
    } else if ((command === "save" || command === "read") && value) {
      // The sidebar's group menu and bar: these conversations.
      this.keep(list, value.split(","), command === "save");
      setShared(PICKED, []);
    } else if (command === "toggle-unread" && picked.length) {
      // Several picked: save them all, or unsave them all when all are saved.
      this.keep(list, picked, groupKeep(picked.map((x) => buckets[x])));
      setShared(PICKED, []);
    } else if (command === "toggle-unread") {
      const a = list.find((x) => x.address === f?.terminal);
      if (!a) return notify({ title: "Not an agent conversation", level: "info", timeout: 2500 });
      const t = terminals().find((x) => x.address === a.address);
      const status = effectiveStatus(a, t);
      const created = t?.created_ms ?? null;
      const keep = buckets[a.address] !== "saved";
      this.ledger = { ...this.ledger, [a.address]: setKept(this.ledger[a.address], keep, status, a.seq, created) };
      localStorage.setItem("ledger", JSON.stringify(this.ledger));
      const labels = savedLabels(status, this.marks(a.address, t), keep);
      if (labels) this.label(a.address, labels);
      this.sync();
      notify({ title: keep ? "Saved until you reply" : "Removed from Saved", level: "info", timeout: 2000 });
    } else {
      notify({ title: `next-agent: unknown command ${raw}`, level: "warning" });
    }
  }

  render(cx) {
    const t = theme();
    const { buckets } = this.sync();
    const values = Object.values(buckets);
    const blocked = values.filter((b) => b === "blocked").length;
    const review = values.filter((b) => b === "done").length;
    // Each count is keyed by what it says; one the last render did not draw is new.
    const before = this.drawn ?? null;
    this.drawn = new Set();
    let fresh = false;
    const enter = (el, key) => {
      this.drawn.add(key);
      const isNew = before !== null && !before.has(key);
      fresh ||= isNew;
      return el.id(key).opacity(isNew ? 0 : 1).transition("opacity", FADE);
    };
    const count = (kind, n) => enter(h_flex(), `na-${kind}-${n}`).gap(4).items_center().text_color(t[TONE[kind]]).child(div().font_family(MARK_FONT).child(GLYPH[kind])).child(String(n));
    const shown = [
      blocked > 0 && count("blocked", blocked),
      review > 0 && count("review", review),
      !blocked && !review && enter(h_flex(), "na-read").gap(4).items_center().child(div().font_family(MARK_FONT).child(GLYPH.idle)).child("all read"),
    ].filter(Boolean);
    if (fresh) cx.timer.after(FRAME, (cx) => cx.notify());
    return h_flex()
      .id("next-agent")
      .size_full()
      .px(10)
      .gap(10)
      .items_center()
      .justify_end()
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .text_size(11.8)
      .text_color(t.dim)
      .cursor_pointer()
      .tooltip("Next agent needing you (C-a u), back (C-a U), save for later (C-a m)")
      .on_click(() => this.command("jump"))
      .children(shown);
  }
}
