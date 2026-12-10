// The sidebar's group actions on the rows you Shift- or Cmd-clicked
// (spaces-tree's picks), as one mod opened two ways:
//
// - A popup menu, when you right-click one of several picked rows. Props
//   { kind: "spaces", ids, dest, worktrees, keys } or { kind: "conversations",
//   ids, dots, keys }: the picks in the sidebar's order, the other environment,
//   which picked Spaces are linked worktrees, the conversations' dots, and the
//   keys that do the same. Spaces: Move to <env>, Deselect, Remove worktrees…,
//   Close…; conversations: Save for later (or Remove from Saved), Mark read,
//   Deselect, Close…. It looks and works as the app's own menu: ↑/↓ move,
//   Enter runs, Esc closes. Its items carry their ids, since a press outside
//   the sidebar (on this menu) drops the picks there.
// - A dialog, props { action: "remove", ids: Space ids } or { action: "close",
//   ids: terminal addresses }: one question for the group, what it does to
//   each row, then each in turn with its outcome. Enter goes, Esc closes.
//   Opened from the menu, the sidebar's bar, and C-a C-g / C-a c (pane-keys).
//
// Remove does what the app's own Remove worktree (its `worktree` mod) does,
// for each Space: close the Space, wait for its terminals to end, then
// `git worktree remove`, with --force only for uncommitted changes, which the
// dialog names first. The branch stays. A main checkout, a locked worktree, a
// Space whose terminals work in another checkout, and one with new uncommitted
// changes since the dialog opened are left alone.
// Close ends each conversation's pane (pane.close). A Space whose panes are
// all picked closes whole (space.close), as the app closes a Space with its
// last pane.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { run, props, closeOverlay, openOverlay, setShared, shared, theme, spaces, panes, agents, terminals, exec, home } from "herdr";

// --- Rules (pure; tested by lib/herdr-app-mods) ------------------------------

// What spaces-tree picked (its PICKED).
export const PICKED = { spaces: "spaces-tree.picked", conversations: "spaces-tree.picked-conversations" };
// This mod as the group dialog (spaces-tree and pane-keys open it the same way).
export const DIALOG = { mod: "spaces-menu", kind: "dialog", width: 540, height: 400 };

const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// The menu's items for its props: { label, icon, hint (its key), and one of
// command (run it), dialog (open this mod's dialog with those props) or unpick
// (Deselect); rule: a line above it }.
export function menuItems(p = {}) {
  const ids = Array.isArray(p?.ids) ? p.ids : [];
  if (!ids.length) return [];
  const list = ids.join(",");
  const keys = p.keys ?? {};
  const deselect = { label: "Deselect", icon: "minus", unpick: true };
  if (p.kind === "conversations") {
    const n = count(ids.length, "conversation");
    const dots = Array.isArray(p.dots) ? p.dots : [];
    const allSaved = dots.length === ids.length && dots.every((d) => d === "saved");
    const unread = dots.some((d) => d === "review" || d === "saved");
    return [
      allSaved
        ? { label: `Remove ${n} from Saved`, icon: "check", command: `next-agent.read:${list}`, hint: keys.save }
        : { label: `Save ${n} for later`, icon: "clock", command: `next-agent.save:${list}`, hint: keys.save },
      ...(!allSaved && unread ? [{ label: `Mark ${n} read`, icon: "check", command: `next-agent.read:${list}` }] : []),
      deselect,
      { label: `Close ${n}\u2026`, icon: "x", dialog: { action: "close", ids }, hint: keys.close, rule: true },
    ];
  }
  const n = count(ids.length, "Space");
  const worktrees = (Array.isArray(p.worktrees) ? p.worktrees : []).filter((id) => ids.includes(id));
  return [
    ...(p.dest === "work" || p.dest === "personal"
      ? [{ label: `Move ${n} to ${p.dest === "work" ? "Work" : "Personal"}`, icon: "layers", command: `spaces-env.move:${p.dest}=${list}`, hint: keys.move }]
      : []),
    deselect,
    ...(worktrees.length
      ? [{ label: `Remove ${count(worktrees.length, "worktree")}\u2026`, icon: "git-branch", dialog: { action: "remove", ids: worktrees }, hint: keys.remove, rule: true }]
      : []),
    { label: `Close ${n}\u2026`, icon: "x", command: `spaces-env.close:${list}`, hint: keys.close, rule: !worktrees.length },
  ];
}

// What removing a Space's worktree does, from git's answers in the folder the
// Space was made in: `top` and `common` (rev-parse --show-toplevel and
// --git-common-dir), `here` (the toplevel of where its terminals are now, null
// when that is the same folder or not in git), `status` (status --porcelain),
// `list` (worktree list --porcelain) and `branch` (symbolic-ref --short).
// { top, main, branch, dirty } or { skip: why it stays }.
export function worktreeFacts({ top, common, here = null, status = "", list = "", branch = "" }) {
  if (!top?.ok || !common?.ok) return { skip: "not in a git repository" };
  const main = common.out.endsWith("/.git") ? common.out.slice(0, -5) : common.out;
  if (main === top.out) return { skip: "a main checkout, not a worktree" };
  if (here && here !== top.out) return { skip: "its terminals work in another checkout" };
  const mine = list.split(/\n\n+/).map((block) => block.split("\n")).find(([first]) => first === `worktree ${top.out}`);
  const lock = mine?.find((field) => field === "locked" || field.startsWith("locked "));
  if (lock) return { skip: lock === "locked" ? "locked" : `locked: ${lock.slice(7)}` };
  return { top: top.out, main, branch: branch || null, dirty: status.split("\n").filter(Boolean).length };
}

// What the remove dialog says about one worktree, and whether it can go.
export function removeNote(f) {
  if (!f) return { text: "checking\u2026", tone: "dim", go: false };
  if (f.skip) return { text: `Stays: ${f.skip}.`, tone: "dim", go: false };
  if (f.dirty) return { text: `${count(f.dirty, "uncommitted change")}: they will be lost.`, tone: "blocked", go: true };
  return { text: f.branch ? `Branch ${f.branch} stays.` : "Detached: its commits stay only if a branch has them.", tone: "muted", go: true };
}

// Closing conversations (terminal addresses `ids`): the panes to close, and the
// Spaces that close whole because every pane in them is picked.
export function closePlan(ids, agentList, paneList, spaceList) {
  const picked = agentList.filter((a) => ids.includes(a.address));
  const chosen = new Set(picked.map((a) => a.pane));
  const whole = spaceList.filter((s) => {
    const tabs = new Set((s.tabs ?? []).map((t) => t.id));
    const mine = paneList.filter((p) => tabs.has(p.tab));
    return mine.length > 0 && mine.every((p) => chosen.has(p.pane));
  }).map((s) => s.id);
  return { spaces: whole, panes: picked.filter((a) => !whole.includes(a.space)).map((a) => a.pane) };
}

// --- The mod ------------------------------------------------------------------

const GLYPH = { blocked: "\u25c6", review: "\u25cf", saved: "\u25a0", working: "\u25d0", idle: "\u25cb" };
const TONE = { blocked: "blocked", review: "done", saved: "accent", working: "working", idle: "idle" };
const MARK_FONT = "Hiragino Sans";
const SETTLE_MS = 10_000; // a closed Space's terminals ending

const dotOf = (a) => (shared("next-agent.dots") ?? {})[a.address]
  ?? (a.status === "blocked" ? "blocked" : a.status === "done" ? "review" : a.status === "working" ? "working" : "idle");
const tilde = (path) => (path && path.startsWith(home()) ? `~${path.slice(home().length)}` : path ?? "");

// Where a Space's first terminal is now, else where it was made.
function place(s) {
  const tabs = new Set((s.tabs ?? []).map((t) => t.id));
  return panes().find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}

async function git(cwd, args, on, timeout = 30_000) {
  const r = await exec("git", args, { cwd, on, timeout });
  return { ok: r.code === 0, out: (r.stdout ?? "").trim(), err: (r.stderr || r.stdout || "").trim() };
}

const STATUS = ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain"];

export default class SpacesMenu extends View {
  init(_props, cx) {
    this.at = 0;
    this.handle = cx.focus_handle();
    this.handle.focus();
    const p = props() ?? {};
    this.action = p.action === "remove" || p.action === "close" ? p.action : null;
    if (!this.action) return;
    const ids = Array.isArray(p.ids) ? p.ids : [];
    this.busy = false;
    this.done = false;
    if (this.action === "remove") {
      this.rows = ids.map((id) => ({ id, name: spaces().find((s) => s.id === id)?.name ?? id, facts: null, outcome: null }));
      cx.spawn(async (cx) => {
        for (const row of this.rows) {
          try { row.facts = await this.inspect(row.id); }
          catch (e) { row.facts = { skip: String(e?.message ?? e) }; }
          cx.notify();
        }
      });
    } else {
      const byAddress = new Map(terminals().map((x) => [x.address, x]));
      this.rows = ids.map((id) => {
        const a = agents().find((x) => x.address === id);
        const s = a && spaces().find((x) => x.id === a.space);
        return { id, name: byAddress.get(id)?.labels?.task_summary || a?.title || id, where: s?.name ?? "", dot: a ? dotOf(a) : "idle", outcome: null };
      });
    }
  }

  // git's answers for a picked Space (worktreeFacts).
  async inspect(id) {
    const s = spaces().find((x) => x.id === id);
    if (!s) return { skip: "closed already" };
    const on = s.machine ?? undefined;
    const folder = s.folder || place(s);
    if (!folder) return { skip: "no folder" };
    const [top, common] = await Promise.all([
      git(folder, ["rev-parse", "--show-toplevel"], on),
      git(folder, ["rev-parse", "--path-format=absolute", "--git-common-dir"], on),
    ]);
    if (!top.ok) return worktreeFacts({ top, common });
    const now = place(s);
    const here = now && now !== folder ? await git(now, ["rev-parse", "--show-toplevel"], on) : null;
    const [status, list, branch] = await Promise.all([
      git(top.out, STATUS, on),
      git(top.out, ["worktree", "list", "--porcelain"], on),
      git(top.out, ["symbolic-ref", "--short", "-q", "HEAD"], on),
    ]);
    if (!status.ok) return { skip: status.err || "git status failed" };
    return worktreeFacts({ top, common, here: here?.ok ? here.out : null, status: status.out, list: list.out, branch: branch.ok ? branch.out : "" });
  }

  // One worktree, as the app's own Remove worktree does it. An outcome line.
  async removeOne(row, cx) {
    const f = row.facts;
    const s = spaces().find((x) => x.id === row.id);
    const on = s?.machine ?? undefined;
    const status = await git(f.top, STATUS, on);
    if (!status.ok) return { ok: false, text: status.err || "git status failed" };
    const dirty = status.out.split("\n").filter(Boolean).length;
    if (dirty && !f.dirty) return { ok: false, text: `Left alone: ${count(dirty, "uncommitted change")} since this opened.` };
    if (s) {
      const tabs = new Set((s.tabs ?? []).map((t) => t.id));
      const mine = new Set(panes().filter((p) => p.terminal && tabs.has(p.tab)).map((p) => p.terminal));
      run("space.close", { id: s.id, confirmed: true });
      const deadline = Date.now() + SETTLE_MS;
      while (terminals().some((t) => t.state === "live" && mine.has(t.address))) {
        if (Date.now() > deadline) return { ok: false, text: "Its Space closed, but its terminals have not ended: the worktree stays." };
        await cx.sleep(50);
      }
    }
    const r = await git(f.main, ["worktree", "remove", ...(dirty ? ["--force"] : []), f.top], on, 600_000);
    return r.ok ? { ok: true, text: f.branch ? `Removed; branch ${f.branch} stays.` : "Removed." } : { ok: false, text: r.err || "git worktree remove failed." };
  }

  go(cx) {
    if (this.busy || this.done) return;
    if (this.action === "close") {
      const plan = closePlan(this.rows.map((r) => r.id), agents(), panes(), spaces());
      for (const id of plan.spaces) run("space.close", { id, confirmed: true });
      for (const pane of plan.panes) run("pane.close", { pane });
      setShared(PICKED.conversations, []);
      return closeOverlay(props().overlay);
    }
    const ready = this.rows.filter((r) => removeNote(r.facts).go);
    if (!ready.length || this.rows.some((r) => !r.facts)) return;
    this.busy = true;
    cx.notify();
    cx.spawn(async (cx) => {
      for (const row of ready) {
        row.outcome = { ok: null, text: "Removing\u2026" };
        cx.notify();
        try { row.outcome = await this.removeOne(row, cx); }
        catch (e) { row.outcome = { ok: false, text: String(e?.message ?? e) }; }
        cx.notify();
      }
      this.busy = false;
      this.done = true;
      setShared(PICKED.spaces, []);
      if (ready.every((r) => r.outcome?.ok)) closeOverlay(props().overlay);
      cx.notify();
    });
  }

  choose(i) {
    const p = props() ?? {};
    const it = menuItems(p)[i];
    if (!it) return;
    closeOverlay(p.overlay);
    if (it.unpick) setShared(PICKED[p.kind === "conversations" ? "conversations" : "spaces"], []);
    else if (it.dialog) openOverlay({ ...DIALOG, props: it.dialog });
    else run(it.command);
  }

  render(cx) {
    return this.action ? this.renderDialog(theme()) : this.renderMenu(theme());
  }

  renderMenu(t) {
    const list = menuItems(props() ?? {});
    return v_flex()
      .id("spaces-menu")
      .track_focus(this.handle)
      .w_full()
      .min_h(0)
      .p(5)
      .bg(t.popover)
      .text_size(12.8)
      .on_key_down((e, cx) => {
        if (!list.length) return;
        if (e.key === "down") this.at = (this.at + 1) % list.length;
        else if (e.key === "up") this.at = (this.at + list.length - 1) % list.length;
        else if (e.key === "enter") this.choose(this.at);
        else if (e.key === "escape") closeOverlay(props()?.overlay);
        else return;
        cx.notify();
      })
      .children(list.map((it, i) => v_flex()
        .when(i > 0 && Boolean(it.rule), (el) => el.child(div().mx(7).my(4).h(1).bg(t.border)))
        .child(h_flex()
          .id(`si-${i}`)
          .h(31)
          .px(8)
          .gap(9)
          .rounded(7)
          .items_center()
          .text_color(t.foreground)
          .when(i === this.at, (el) => el.bg(t.selected))
          .hover((s) => s.bg(t.hover))
          .on_click(() => this.choose(i))
          .child(svg(`mods/workspace-chrome/${it.icon}.svg`).size(14).flex_none().text_color(t.muted))
          .child(div().flex_1().truncate().child(it.label))
          .when(Boolean(it.hint), (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(it.hint))))));
  }

  renderDialog(t) {
    const remove = this.action === "remove";
    const rows = this.rows ?? [];
    const notes = rows.map((r) => (remove ? removeNote(r.facts) : { text: r.where, tone: "dim", go: true }));
    const ready = notes.filter((n) => n.go).length;
    const checking = remove && rows.some((r) => !r.facts);
    let title;
    let detail;
    if (remove) {
      title = `Remove ${count(rows.length, "worktree")}?`;
      detail = "Closes their Spaces, ending what runs there, and deletes their folders. The branches stay.";
    } else {
      const plan = closePlan(rows.map((r) => r.id), agents(), panes(), spaces());
      const whole = plan.spaces.map((id) => spaces().find((s) => s.id === id)?.name ?? id);
      title = `Close ${count(rows.length, "conversation")}?`;
      detail = "Ends them and closes their panes."
        + (whole.length ? ` ${whole.length === 1 ? `The Space ${whole[0]} closes` : `The Spaces ${whole.join(", ")} close`} too: these are all their panes.` : "");
    }
    const label = this.done ? "Close" : this.busy ? "Removing\u2026" : checking ? "Checking\u2026"
      : remove ? (ready ? `Remove ${ready}` : "Nothing to remove") : `Close ${rows.length}`;
    const live = !this.busy && (this.done || (!checking && ready > 0));
    const act = (cx) => (this.done ? closeOverlay(props().overlay) : this.go(cx));
    const button = (id, text, primary, onClick) => h_flex().id(id).h(32).px(14).items_center().rounded(8).border_1()
      .border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised).text_color(primary ? t.solid_foreground : t.foreground)
      .when(primary && !live, (el) => el.opacity(0.5))
      .cursor_pointer().hover((s) => s.opacity(0.88)).on_click(onClick).child(text);
    return v_flex()
      .id("spaces-dialog")
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "enter") { if (live) act(cx); }
        else if (e.key === "escape") closeOverlay(props().overlay);
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .size_full()
      .min_h(0)
      .p(18)
      .gap(10)
      .rounded(8)
      .bg(t.popover)
      .text_size(13)
      .child(h_flex().items_center()
        .child(div().flex_1().text_size(15).font_semibold().text_color(t.foreground).child(title))
        .child(div().text_size(11).text_color(t.dim).child("Esc")))
      .child(div().text_color(t.muted).child(detail))
      .child(v_flex().id("spaces-dialog-rows").flex_1().min_h(0).gap(2).overflow_y_scrollbar()
        .children(rows.map((r, i) => {
          const note = r.outcome ?? notes[i];
          const tone = r.outcome ? (r.outcome.ok === false ? t.blocked : r.outcome.ok ? t.ansi2 : t.muted) : t[notes[i].tone] ?? t.dim;
          return h_flex().id(`row-${i}`).flex_none().min_h(30).px(8).py(4).gap(9).items_center().rounded(7).bg(t.raised)
            .when(!remove, (el) => el.child(div().w(12).flex_none().text_size(11).font_family(MARK_FONT).text_color(t[TONE[r.dot]] ?? t.dim).child(GLYPH[r.dot] ?? "")))
            .when(remove, (el) => el.child(svg("mods/workspace-chrome/git-branch.svg").size(13).flex_none().text_color(t.dim)))
            .child(v_flex().flex_1().min_w(0)
              .child(div().truncate().text_color(t.foreground).child(r.name))
              .when(remove && Boolean(r.facts?.top), (el) => el.child(div().truncate().text_size(11).text_color(t.dim).child(tilde(r.facts.top)))))
            .child(div().flex_none().max_w(240).text_size(11.5).text_color(tone).child(note.text ?? ""));
        })))
      .child(h_flex().justify_end().gap(8).text_size(12)
        .when(!this.done, (el) => el.child(button("no", "Cancel", false, () => closeOverlay(props().overlay))))
        .child(button("yes", label, true, (_e, cx) => {
          if (live) act(cx);
          cx.notify();
        })));
  }
}
