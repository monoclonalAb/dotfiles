// Spaces tree: repositories, their worktree Spaces, and the conversations in
// each, in one sidebar. A copy of Herdr's shipped `spaces` mod (0.1.12) with what
// the patched terminal Herdr's Spaces tree and its plugins added:
//
// - Only the active Personal/Work environment's Spaces show, plus the focused
//   one (shared "spaces-env", kept by the spaces-env mod in the status bar).
// - Only the active computer's Spaces show too (spaces-env's C-a '), with no
//   computer headers: a label at the bottom right names the computer shown
//   (click: the next one). A header comes back only for a shown computer that
//   is not connected, with its state or its Connect button.
// - Above the Spaces list, a pinned activity band surfaces every
//   conversation, Personal and Work, on every computer in foldable sections: Needs you (◆),
//   To review (● finished unread), Saved (■ saved for later with C-a m) and
//   Running (◐), each row with where it lives and how long; the active
//   environment's rows come first, the other's carry its name. Idle
//   conversations stay out, and the band disappears when nothing is active.
// - Each Space lists its conversations with the next-agent dot: ◆ blocked,
//   ● finished and not reviewed, ■ saved, ◐ working, ○ idle (shared
//   "next-agent.dots").
//   Click a Space's counts to fold its conversations, a repository's chevron to
//   fold its worktrees. A Pi conversation not written in yet ("New
//   conversation") stays out until it starts.
// - A Space's Neovim panes (isEditor) list among its conversations, tab by tab
//   (byTab: tab 2's conversations and editors together): the Neovim logo in
//   green instead of a dot and the name in the terminal font, so an editor
//   never reads as a conversation. Click one to go there. They have no state, so
//   they stay out of the activity band and the agent order; a folded Space
//   shows how many (the logo and a number).
// - A linked worktree whose branch has a GitHub pull request shows as
//   "#123 title" with its state (gh pr view in the checkout; open green, draft
//   grey, merged purple, closed red).
// - A Pi conversation's row ends with the one pull request it is on, from the
//   pr-strip extension's label (conversationPr): its state icon, "#57", and
//   "+2" for its other open ones; hover lists them all. Left out when it is the
//   only one and the Space's row already names it. Its top band row names it
//   too, in the main checkout as well.
// - spaces-tree.move-up / .move-down reorder a linked worktree among its
//   repository's (no key since C-a K / C-a J became pane resizing; bind one in
//   keys.json); dragging a row still works.
// - Motion, all native (no timers): the highlight of the shown Space and the
//   focused conversation fades from the old row to the new one; folding slides
//   rows shut and open; new rows (a new Space or conversation, the other
//   environment's Spaces) open in; a changed dot fades in.
// - No coloured letter avatars: a repository or plain Space shows its name alone.
// - Every Space row names its branch at its right edge, main and master
//   included, so a checkout left on another branch is plain to see.
//   Ahead/behind (↑ ↓) sit just left of it; the fold chevron and counts
//   follow the name.
// - Review Spaces (bin/review, C-a R: a terminal labelled review.pr) leave the
//   tree for a Reviews section pinned at the bottom: one row per pull request
//   with its state icon, repository and dot; merged and closed ones dim.
// - A /rho fan-out's worker Spaces hang under the coordinator conversation that
//   started them, one step further in, with a line back to it, as do workers
//   in tabs of the coordinator's own Space (fanOut, tuck; the rho.coordinator
//   and rho.status labels, the state read from the worker's status file). The
//   coordinator's row counts its workers; its chevron opens the fan-out. Shut,
//   as it starts, it shows only the workers that need me.
// - A drawer: the eric layout also floats this mod over the right edge, hidden
//   until the pointer rests at the window's right edge. C-a b pins it in the
//   right-hand panel instead (see Drawer below).
// - The list follows focus: a jump to a conversation (a top band row, C-a u,
//   the picker) scrolls the tree just enough to show its row, and keeps it
//   in view until you scroll the list yourself (follow).
// - Group actions: Shift-click a Space's row (or a review's), or a
//   conversation's, to pick every row from the anchor to it, Cmd-click to add
//   or drop one (pickClick). A bar at the bottom, the menu on a picked row
//   (the spaces-menu mod) and the keys then act on them all: Spaces move to
//   the other environment, have their worktrees removed or close;
//   conversations are saved, marked read or closed. A plain click anywhere
//   drops the picks; so does the drawer shutting, so a key never acts on
//   picks out of sight. Right-clicking a conversation that is not picked opens
//   its pane menu, as in its terminal.
//
// Publishes shared "spaces-tree.fanout" (fan-out workers and their states; see
// fanWorkers), "spaces-tree.order" (every Space in tree order, reviews last) and
// "spaces-tree.agents" (shown conversations in tree order), and sets the
// agent.next / agent.prev order to the conversations it shows.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import { spaces, machines, panes, agents, terminals, focused, run, openOverlay, exec, hc, keys, theme, settings, shared, setShared, setAgentOrder, watchFolder, window, layout, placement, nextCommand, notify, appHome, home, readTextFile, writeTextFile } from "herdr";

// --- Rules (pure; tested by lib/herdr-app-mods) ------------------------------
// Pure helpers for the tree below: pull-request lookups (the rules of
// herdr/plugins/pr-status/pr_status.py), conversation titles, worktree moves.

// How long a pull-request lookup stays fresh: the shown Space, other Spaces,
// and Spaces whose pull request is merged or closed.
export const PR_TTL = { current: 30_000, other: 300_000, final: 1_800_000 };
export const PR_STATES = ["open", "draft", "merged", "closed"];

// `gh pr view --json number,title,state,isDraft` output, as { number, title, state } or null.
export function prFromGh(data) {
  if (!data || typeof data !== "object") return null;
  let state = { MERGED: "merged", CLOSED: "closed", OPEN: "open" }[data.state];
  if (state === "open" && data.isDraft === true) state = "draft";
  const number = data.number;
  if (!Number.isInteger(number) || number <= 0 || !PR_STATES.includes(state)) return null;
  return { number, title: typeof data.title === "string" ? data.title : "", state };
}

// One `gh pr view` run: found (with pr), none (no pull request for the branch),
// or error (offline, signed out, not GitHub: keep the last result).
export function ghOutcome({ code, stdout = "", stderr = "" }) {
  if (code === 0) {
    let pr = null;
    try { pr = prFromGh(JSON.parse(stdout)); } catch { /* fall through */ }
    return pr ? { outcome: "found", pr } : { outcome: "error", detail: "unexpected gh output" };
  }
  const message = (stderr || stdout).trim();
  if (message.startsWith("no pull requests found")) return { outcome: "none", pr: null };
  return { outcome: "error", detail: message.split("\n")[0] || `gh exited ${code}` };
}

// The cache entry for a Space, dropped when its checkout or branch changed
// (the old pull request belonged to another branch).
export function currentEntry(entry, checkout, branch) {
  if (!entry || entry.checkout !== checkout || entry.branch !== branch) return { checkout, branch, pr: null, at: 0 };
  return entry;
}

export function prDue(entry, isCurrent, now) {
  const ttl = isCurrent ? PR_TTL.current : ["merged", "closed"].includes(entry.pr?.state) ? PR_TTL.final : PR_TTL.other;
  return now - (entry.at ?? 0) >= ttl;
}

export function applyOutcome(entry, result, now) {
  if (result.outcome === "error") return { ...entry, at: now, error: result.detail };
  return { checkout: entry.checkout, branch: entry.branch, pr: result.pr ?? null, at: now };
}

// A terminal title without the program's leading mark ("π - repo", "π > task").
export function stripTitle(title) {
  return (title ?? "").trim()
    // The mark: π, ω or a spinner/symbol run, but not a path's . ~ or /.
    .replace(/^(?:[πω]|[^\p{L}\p{N}\s.~/])+\s*/u, "")
    // Then the separator after it.
    .replace(/^[-–—>:|·]+\s*/u, "")
    .trim();
}

// What a conversation row says: Pi's task summary (the herdr-task-summary
// extension's label), else the agent's own title when it tells more than its
// folder, else a named tab, else the program.
export function conversationTitle({ summary, pending, title, address, cwd, spaceName, tabName, tabNamed, program }) {
  if (summary) return { text: summary, strong: true };
  const stripped = stripTitle(title);
  const folder = base(cwd ?? "");
  const telling = stripped && stripped !== folder && stripped !== spaceName && stripped !== address && !/^[~/]/.test(stripped)
    && stripped.toLowerCase() !== (program ?? "").toLowerCase();
  if (telling) return { text: stripped, strong: true };
  if (pending) return { text: "Naming…", strong: false };
  if (tabNamed && tabName) return { text: tabName, strong: false };
  return { text: program || "agent", strong: false };
}

// Editors: panes whose program is Neovim now (the app's program table follows
// what runs in the terminal, so a shell becomes one when it starts nvim and
// stops being one when nvim quits). The conversation picker keeps a copy.
export const EDITORS = ["nvim"];

export function isEditor(p) {
  return Boolean(p?.terminal) && EDITORS.includes(p.program?.key) && !p.program?.agent;
}

// What an editor row says: the file Neovim's title names (with its `title`
// option on: "main.js + (~/src) - Nvim"), else the pane's name, a named tab,
// then its folder. `address`: the app titles an untitled terminal by it.
export function editorTitle({ title, address, name, tabName, tabNamed, cwd }) {
  let file = (title ?? "").trim()
    .replace(/\s+-\s+n?vim$/i, "") // " - Nvim"
    .replace(/\s+\([^()]*\)$/, "") // " (~/src)"
    .replace(/\s+[-+=]+$/, "") // modified marks
    .trim();
  if (/^[~/]/.test(file)) file = base(file);
  if (file && file !== address && !/^n?vim$/i.test(file)) return file;
  if (name) return name;
  if (tabNamed && tabName) return tabName;
  return base(cwd ?? "") || "Neovim";
}

// A Space's sidebar rows ({ tab, pane }) in tab order, then pane order within a
// tab, so each tab's conversations and editors sit together: tab 1's, then tab
// 2's. `tabIds`: the Space's tabs in order; `paneIds`: every pane in order
// (panes()). Anything not found keeps its place after the rest.
export function byTab(rows, tabIds, paneIds) {
  const tabAt = new Map(tabIds.map((id, i) => [id, i]));
  const paneAt = new Map(paneIds.map((id, i) => [id, i]));
  const at = (map, key) => map.get(key) ?? Number.MAX_SAFE_INTEGER;
  return rows
    .map((row, i) => ({ row, i }))
    .sort((x, y) => at(tabAt, x.row.tab) - at(tabAt, y.row.tab) || at(paneAt, x.row.pane) - at(paneAt, y.row.pane) || x.i - y.i)
    .map(({ row }) => row);
}

// herdr-task-summary's title for a Pi conversation with no request yet (its
// EMPTY_SESSION_SUMMARY). Naming the first request marks the title pending; a
// failed naming keeps this title but sets task_summary_error.
export const EMPTY_SUMMARY = "New conversation";

// Whether the sidebar leaves a conversation out: a Pi conversation nobody has
// written in yet, sitting idle. `labels`: its terminal's; `dot`: its dot.
export function unstarted(labels, dot) {
  return dot === "idle" && labels?.task_summary === EMPTY_SUMMARY
    && labels?.task_summary_pending !== "1" && !labels?.task_summary_error;
}

// The pull requests a Pi conversation worked on, oldest first, as the pr-strip
// extension labels its terminal: [{ repo: "owner/name", number, state, title,
// current }]. `current`: the one for the checked-out branch; `state` is null
// until gh has answered.
export const PRS_LABEL = "pr-strip.prs";

// A conversation's pull requests from its terminal's labels; [] for none or an odd label.
export function conversationPrs(labels) {
  let list;
  try { list = JSON.parse(labels?.[PRS_LABEL] || "[]"); } catch { return []; }
  if (!Array.isArray(list)) return [];
  return list
    .filter((p) => p && typeof p.repo === "string" && p.repo && Number.isInteger(p.number) && p.number > 0)
    .map((p) => ({
      repo: p.repo,
      number: p.number,
      state: PR_STATES.includes(p.state) ? p.state : null,
      title: typeof p.title === "string" ? p.title : "",
      current: p.current === true,
    }));
}

// The one pull request a conversation's row shows, and how many other open
// ones it has: the checked-out branch's while it is open, else the newest open
// one, else the checked-out or newest one (merged or closed). `ref` names the
// repository too when its pull requests span several ("web#12"); `tip` lists
// them all, newest first. null without pull requests.
export function conversationPr(prs) {
  if (!prs?.length) return null;
  const live = (p) => !p.state || p.state === "open" || p.state === "draft";
  const open = prs.filter(live);
  const current = prs.find((p) => p.current) ?? null;
  const pr = (current && live(current) ? current : null) ?? open[open.length - 1] ?? current ?? prs[prs.length - 1];
  const several = new Set(prs.map((p) => p.repo.toLowerCase())).size > 1;
  const ref = (p) => `${several ? p.repo.split("/").pop() : ""}#${p.number}`;
  const tip = prs.slice().reverse()
    .map((p) => `${ref(p)} ${p.state ?? "loading"}${p.current ? ", checked out" : ""}${p.title ? ` \u00b7 ${p.title}` : ""}`)
    .join("\n");
  return { pr, more: open.filter((p) => p !== pr).length, ref: ref(pr), tip };
}

// What a Space row says after its name: its repository, unless the name says
// it or the row sits under it; then its branch, unless the name or the pull
// request says it (a worktree is named after its branch). main and master show
// too: a main checkout left on another branch should be plain to see.
export function gitWhere(g, { tree = false, name = "", pr = null } = {}) {
  const same = (a) => a.toLowerCase() === name.toLowerCase();
  const branch = g.branch ?? "detached";
  return { repo: tree || same(g.name) ? "" : g.name, branch: pr || same(branch) ? "" : branch };
}

// Moving a linked worktree up or down among its repository's worktrees in the
// tree. `rows`: the shown rows in order, { id, repo, nested }. Returns the id of
// the neighbour to take the place of, or a message.
export function worktreeMove(rows, id, direction) {
  const me = rows.find((r) => r.id === id);
  if (!me?.nested) return { message: "Only a linked worktree moves, within its repository" };
  const siblings = rows.filter((r) => r.nested && r.repo === me.repo);
  const at = siblings.indexOf(me);
  const next = siblings[at + (direction === "up" ? -1 : 1)];
  if (!next) return { message: direction === "up" ? "Already the first worktree" : "Already the last worktree" };
  return { neighbour: next.id };
}

// Picking Spaces for a group action, as Finder picks files. `order`: the Space
// rows drawn, top to bottom; `picked`: the ids picked so far; `anchor`: where
// the last range started; `current`: the Space you are in, the anchor until a
// row is Cmd-clicked. `range` (Shift) picks every row from the anchor to `id`,
// in place of the picks, or added to them with `toggle` too; `toggle` (Cmd)
// alone adds or drops `id` and makes it the anchor. Neither: no picks.
export function pickClick({ picked = [], anchor = null } = {}, order, id, { range = false, toggle = false } = {}, current = null) {
  const kept = picked.filter((x) => order.includes(x));
  if (!order.includes(id)) return { picked: kept, anchor };
  if (range) {
    const from = [anchor, current].find((x) => x && order.includes(x)) ?? id;
    const [a, b] = [order.indexOf(from), order.indexOf(id)].sort((x, y) => x - y);
    const span = order.slice(a, b + 1);
    return { picked: toggle ? order.filter((x) => kept.includes(x) || span.includes(x)) : span, anchor: from };
  }
  if (toggle) return { picked: kept.includes(id) ? kept.filter((x) => x !== id) : order.filter((x) => kept.includes(x) || x === id), anchor: id };
  return { picked: [], anchor: null };
}

// What is picked for a group action (pickClick), in the sidebar's order: Space
// ids, or conversations' terminal addresses, never both. Shared, so the keys
// (spaces-env's C-a D and C-a :, next-agent's C-a m, pane-keys' C-a c and
// C-a C-g) and the spaces-menu popup and dialogs act on them.
export const PICKED = { spaces: "spaces-tree.picked", conversations: "spaces-tree.picked-conversations" };
// The spaces-menu dialog that removes picked worktrees or closes picked
// conversations (props { action: "remove" | "close", ids }).
const GROUP_DIALOG = { mod: "spaces-menu", kind: "dialog", width: 540, height: 400 };

// A keys.json binding as the docs write it: "ctrl-a shift-d" is "C-a D",
// "ctrl-a shift-;" is "C-a :", "cmd-b" is "Cmd+B". "": not bound.
const SHIFTED = { ";": ":", "'": "\"", "/": "?", ",": "<", ".": ">", "[": "{", "]": "}", "\\": "|", "`": "~", "-": "_", "=": "+",
  1: "!", 2: "@", 3: "#", 4: "$", 5: "%", 6: "^", 7: "&", 8: "*", 9: "(", 0: ")" };
const MOD_NAMES = { ctrl: "Ctrl", alt: "Alt", shift: "Shift", cmd: "Cmd" };
export function keyHint(binding) {
  return (binding ?? "").split(/\s+/).filter(Boolean).map((stroke) => {
    const parts = stroke.split("-");
    let key = parts.pop() || "-";
    const mods = new Set(parts.filter(Boolean));
    if (mods.size === 1 && mods.has("shift") && key.length === 1) {
      mods.delete("shift");
      key = SHIFTED[key] ?? key.toUpperCase();
    }
    if (mods.size === 1 && mods.has("ctrl") && key.length === 1) return `C-${key}`;
    const name = key.length === 1 ? key.toUpperCase() : key[0].toUpperCase() + key.slice(1);
    return [...[...mods].map((m) => MOD_NAMES[m] ?? m), name].join("+");
  }).join(" ");
}

// The keys bound to `action` ("spaces-env.close"), from keys.json; "" when none.
const bindingOf = (action) => {
  try {
    return keys().find((k) => k.action === action)?.keys ?? "";
  } catch {
    return "";
  }
};

// Elapsed ms as a short age ("<1m", "8m", "1h 20m", "14h", "2d").
export function formatAge(ms) {
  if (!Number.isFinite(ms) || ms < 60_000) return "<1m";
  const m = Math.floor(ms / 60_000);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return h < 10 && m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
  return `${Math.floor(h / 24)}d`;
}

// Subtitle for an active conversation row: repo + PR/worktree, main checkout +
// the conversation's PR or a non-default branch, plus remote machine and a
// named tab when there are several. `pr.ref` (conversationPr's) replaces "#12".
export function activityWhere({ spaceName = "", git = null, pr = null, tabName = "", tabNamed = false, tabCount = 1, machine = null } = {}) {
  let loc = spaceName;
  const prText = pr ? `${pr.ref ?? `#${pr.number}`}${pr.title ? ` ${pr.title}` : ""}` : "";
  if (git?.linked) {
    const repo = git.name ?? "";
    const detail = pr
      ? prText
      : spaceName && spaceName.toLowerCase() !== repo.toLowerCase() ? spaceName : (git.branch ?? "");
    loc = repo && detail ? `${repo} \u00b7 ${detail}` : repo || detail || spaceName;
  } else if (git) {
    const baseName = spaceName || git.name || "";
    const branch = git.branch && !["main", "master"].includes(git.branch) && git.branch.toLowerCase() !== baseName.toLowerCase() ? git.branch : "";
    const detail = prText || branch;
    loc = detail ? `${baseName} \u00b7 ${detail}` : baseName;
  }
  const parts = [machine, loc, tabCount > 1 && tabNamed && tabName ? tabName : null].filter(Boolean);
  return parts.join(" \u00b7 ");
}

// Stamp when each conversation entered its current dot. Unseen entries stay
// while `live` is empty (right after a start) and are pruned once `live` lists
// the running terminals. `seedAt` seeds a first-seen entry only.
export function trackSince(prev, observations, now, live = null) {
  const store = prev && typeof prev === "object" && !Array.isArray(prev) ? prev : {};
  const next = {};
  const seen = new Set();
  for (const { address, dot, created = null, seedAt = null } of observations) {
    if (!address) continue;
    seen.add(address);
    const old = store[address];
    const sameTerm = old && typeof old === "object" && Number.isFinite(old.at)
      && !(created != null && old.created != null && old.created !== created);
    if (sameTerm && old.dot === dot) {
      next[address] = { dot, at: old.at, created: created ?? old.created ?? null };
    } else {
      const seeded = !sameTerm && Number.isFinite(seedAt) && seedAt > 0 && seedAt <= now && (created == null || seedAt >= created);
      next[address] = { dot, at: seeded ? seedAt : now, created: created ?? null };
    }
  }
  for (const [address, old] of Object.entries(store)) {
    if (seen.has(address) || !old || typeof old !== "object" || !Number.isFinite(old.at)) continue;
    if (!live || !live.size || live.has(address)) next[address] = old;
  }
  return next;
}

// Review Spaces: bin/review labels a Space's Pi terminal with its pull request's
// link. `reviewsOf` maps each such Space to that link (space id -> link).
export const REVIEW_LABEL = "review.pr";

export function reviewsOf(spaceList, paneList, terminalList) {
  const links = new Map(terminalList.filter((x) => x.labels?.[REVIEW_LABEL]).map((x) => [x.address, x.labels[REVIEW_LABEL]]));
  const spaceOf = new Map();
  for (const s of spaceList) for (const tab of s.tabs ?? []) spaceOf.set(tab.id, s.id);
  const out = {};
  for (const p of paneList) {
    const link = p.terminal && links.get(p.terminal);
    const space = spaceOf.get(p.tab);
    if (link && space && !(space in out)) out[space] = link;
  }
  return out;
}

// { owner, repo, number } of a pull request link, else null.
export function reviewRef(link) {
  const m = /^https?:\/\/github\.com\/([^/\s]+)\/([^/\s]+)\/pull\/(\d+)/i.exec(link ?? "");
  return m ? { owner: m[1], repo: m[2], number: Number(m[3]) } : null;
}

// Whether the sidebar shows Space `w` under spaces-env's shared state `env`: the
// active environment's (Personal when unassigned) on the active computer, and
// the focused Space wherever it is. No state, or one from before computers,
// shows everything.
export function inView(env, w) {
  if (w.active || !env?.assign) return true;
  if ((env.assign[w.id] ?? "personal") !== (env.active ?? "personal")) return false;
  return !("machine" in env) || (w.machine ?? null) === (env.machine ?? null);
}

// The activity band's Spaces: every one, on every computer and in both
// environments. The active environment's (and the focused Space) keep their
// order and come first; the other environment's follow, each with `env`, its
// name ("Personal"), for its rows' tag. No state: every Space, untagged.
export function bandRows(env, rows) {
  if (!env?.assign) return rows;
  const envOf = (r) => env.assign[r.w.id] ?? "personal";
  const mine = (r) => r.w.active || envOf(r) === (env.active ?? "personal");
  const name = (e) => e[0].toUpperCase() + e.slice(1);
  return [...rows.filter(mine), ...rows.filter((r) => !mine(r)).map((r) => ({ ...r, env: name(envOf(r)) }))];
}

// Review Spaces leave the tree for the Reviews section, so a review in a
// repository's main checkout never becomes the parent of its worktrees.
export function splitReviews(list, reviews) {
  const tree = [];
  const review = [];
  for (const r of list) {
    if (r.w.id in reviews) review.push({ ...r, review: reviews[r.w.id], tree: null, kids: 0 });
    else tree.push(r);
  }
  return { tree, review };
}

// Split active items into the band's sections, `blocked`, `review`, `saved`
// and `running` (each keeping tree order), leaving idle conversations out.
export function activityGroups(items) {
  const blocked = items.filter((x) => x.dot === "blocked");
  const review = items.filter((x) => x.dot === "review");
  const saved = items.filter((x) => x.dot === "saved");
  const running = items.filter((x) => x.dot === "working");
  return {
    blocked,
    review,
    saved,
    running,
    counts: { blocked: blocked.length, review: review.length, saved: saved.length, running: running.length },
  };
}

// Compact snapshot of the activity band for other mods (tab-bar): every
// blocked and to-review conversation, plus the running count.
export function activitySummary(act) {
  const brief = ({ address, pane, dot, title, where, env, age, focused }) => ({
    address, pane, dot, title, where, env, age, focused,
  });
  return {
    blocked: (act?.blocked ?? []).map(brief),
    review: (act?.review ?? []).map(brief),
    running: act?.counts?.running ?? (act?.running ?? []).length,
  };
}

// Fan-outs (pi/prompts/rho/fanout.md): a /rho coordinator conversation starts
// worker conversations, each in its own Space. The coordinator labels each
// worker's terminal with its own address (FANOUT_LABEL) and the worker's status
// file (FANOUT_STATUS), whose `state:` line the sidebar reads (statusState); a
// worker may also label its state itself (FANOUT_STATE). The workers' Spaces
// hang under the coordinator's conversation, one step further in; a worker
// started as a tab in the coordinator's own Space hangs under it there.
// Shut, as a fan-out starts, it shows only the workers that need me.
export const FANOUT_LABEL = "rho.coordinator";
export const FANOUT_STATUS = "rho.status";
export const FANOUT_STATE = "rho.state";
export const FANOUT_ATTENTION = ["needs-you", "blocked"];

// A label's terminal or Space id (`t7`, `sp3`), as the app knows it: on another
// computer the app puts the machine in front (`mini/t7`), and the labels, set
// there, leave it out. `address`: the labelled terminal's, as the app knows it.
export function sameMachine(address, id) {
  const at = address.lastIndexOf("/");
  return id && !id.includes("/") && at > 0 ? `${address.slice(0, at)}/${id}` : id;
}

// Every fan-out worker whose coordinator conversation is still there, in both
// environments, with the state its status file names (else its label's, else
// null): published as "spaces-tree.fanout", so next-agent leaves a worker's
// finished turns out of To review and counts one that needs me as Needs you,
// and toast-filter drops its "finished" notes.
export function fanWorkers(agents, labels = {}, states = {}) {
  const live = new Set(agents.map((a) => a.address));
  const out = {};
  for (const a of agents) {
    const c = sameMachine(a.address, labels[a.address]?.[FANOUT_LABEL]);
    if (c && c !== a.address && live.has(c)) out[a.address] = states[a.address] ?? labels[a.address]?.[FANOUT_STATE] ?? null;
  }
  return out;
}

// The state a status file names on its `state:` line, else null.
export function statusState(text) {
  const m = /^\s*state:\s*`?([a-z-]+)/im.exec(text ?? "");
  return m ? m[1].toLowerCase() : null;
}

// Where a row's conversations start, in px from the list's edge: under its
// branch icon for a worktree or a worker, else just in from the Space's name.
export const convIndent = (r) => (r.fanout ? r.fanout.icon + 22 : r.tree ? 44 : 22);

// `rows` (nest's) with each worker's Space moved to just after its
// coordinator's, with `fanout`: { coordinator, depth, icon (its icon's x, under
// the coordinator conversation's title), sameRepo, last (the last one shown) }.
// A worker shows while its fan-out is open (`open`: coordinator addresses),
// when it or a worker under it needs me (FANOUT_ATTENTION, or a blocked dot) or
// is the shown Space; else it stays listed, hidden, so folding slides it shut.
// A worker whose coordinator is not listed, whose Space heads its repository's
// worktrees, or for which `together(coordinator's row, its row)` is false
// stays where it was. `agents`: [{ address, space, focused }]; `labels`:
// address -> its terminal's labels; `dots`: address -> dot; `states`: address ->
// its status file's state. `fans`: coordinator address -> { workers, shown,
// spaced (Space workers shown) }; `tucked`: a worker in its coordinator's own
// Space -> { coordinator, hidden }.
export function fanOut(rows, { agents = [], labels = {}, dots = {}, states = {}, open = new Set(), together = () => true } = {}) {
  const spaceOf = new Map(agents.map((a) => [a.address, a.space]));
  const listed = new Map(rows.map((r) => [r.w.id, r]));
  const coordinatorOf = new Map(); // worker Space -> coordinator address
  const tucked = {};
  const fans = {};
  const fanOf = (c) => (fans[c] ??= { workers: 0, shown: 0, spaced: 0 });
  const asks = (a) => (a.address in dots
    ? dots[a.address] === "blocked"
    : FANOUT_ATTENTION.includes(states[a.address] ?? labels[a.address]?.[FANOUT_STATE]));
  for (const a of agents) {
    const c = sameMachine(a.address, labels[a.address]?.[FANOUT_LABEL]);
    const home = c && c !== a.address ? spaceOf.get(c) : null;
    if (home && home === a.space && listed.has(home)) {
      const hidden = !a.focused && !asks(a) && !open.has(c);
      tucked[a.address] = { coordinator: c, hidden };
      fanOf(c).workers += 1;
      if (!hidden) fanOf(c).shown += 1;
    } else if (home && listed.has(home) && listed.has(a.space) && !coordinatorOf.has(a.space)
      && together(listed.get(home), listed.get(a.space))) coordinatorOf.set(a.space, c);
  }
  const moves = (r) => coordinatorOf.has(r.w.id) && !(r.kids > 0);
  const workersOf = new Map(); // coordinator's Space -> its workers' rows, in order
  const movedOut = new Map(); // repository -> worktrees moved away from under it
  for (const r of rows) {
    if (!moves(r)) continue;
    const home = spaceOf.get(coordinatorOf.get(r.w.id));
    workersOf.set(home, [...(workersOf.get(home) ?? []), r]);
    if (r.tree && r.g?.repo) movedOut.set(r.g.repo, (movedOut.get(r.g.repo) ?? 0) + 1);
  }
  const needs = (w) => agents.some((a) => a.space === w.id && asks(a));
  // Whether `test` holds for a worker or any worker under it.
  const any = (r, test, seen = new Set()) => {
    if (seen.has(r.w.id)) return false;
    seen.add(r.w.id);
    return test(r) || (workersOf.get(r.w.id) ?? []).some((k) => any(k, test, seen));
  };
  const shown = (r) => Boolean(r.w.active);
  const wanted = (r) => shown(r) || needs(r.w);
  const out = [];
  const done = new Set();
  // `buried`: under a Space a folded repository hides (nest).
  const emit = (r, depth, buried) => {
    if (done.has(r.w.id)) return;
    done.add(r.w.id);
    // A repository's chevron counts only the worktrees still under it.
    const at = out.push(!r.tree && r.kids > 0 && movedOut.has(r.g?.repo) ? { ...r, kids: r.kids - movedOut.get(r.g.repo) } : r) - 1;
    const placed = [];
    for (const k of workersOf.get(r.w.id) ?? []) {
      if (done.has(k.w.id)) continue;
      const c = coordinatorOf.get(k.w.id);
      // A folded repository hides its fan-outs as it hides its worktrees, but
      // for the shown Space. Else a worker shows while its fan-out is open, or
      // when it or a worker under it needs me or is the shown Space.
      const hidden = buried ? !any(k, shown) : !any(k, wanted) && (Boolean(r.hidden) || !open.has(c));
      const row = { ...k, hidden, fanout: { coordinator: c, depth, icon: convIndent(r) + 19, sameRepo: Boolean(k.g?.repo && k.g.repo === r.g?.repo), last: false } };
      const fan = fanOf(c);
      fan.workers += 1;
      if (!hidden) {
        fan.shown += 1;
        fan.spaced += 1;
      }
      placed.push(row);
      emit(row, depth + 1, buried);
    }
    const last = placed.filter((x) => !x.hidden).pop();
    if (last) last.fanout.last = true;
    // The shown Space under a folded repository's coordinator: the coordinator shows too.
    if (last && out[at].hidden) out[at] = { ...out[at], hidden: false };
  };
  for (const r of rows) if (!moves(r)) emit(r, 1, Boolean(r.hidden));
  // Coordinators of each other's workers: listed last, unmoved.
  for (const r of rows) emit(r, 1, Boolean(r.hidden));
  return { rows: out, fans, tucked };
}

// A Space's rows (byTab's) with each worker that is a tab of its coordinator's
// Space moved to just after the coordinator's row, and its own workers after
// it, as `worker`: { hidden, last, depth }. A worker shows when one of its own
// does. The last one shown under a coordinator closes its line, unless worker
// Spaces follow (`fans`' `spaced`). `tucked`: fanOut's.
export function tuck(rows, tucked = {}, fans = {}) {
  const of = (x) => (x.agent ? tucked[x.agent.address] : undefined);
  const out = [];
  const placed = new Set();
  // `x`'s workers after it, each followed by its own; whether any of them shows.
  const under = (x, depth) => {
    const mine = rows.filter((y) => of(y)?.coordinator === x.agent.address && !placed.has(y.agent.address))
      .map((y) => ({ ...y, worker: { hidden: of(y).hidden, last: false, depth } }));
    for (const y of mine) placed.add(y.agent.address);
    for (const y of mine) {
      out.push(y);
      if (under(y, depth + 1)) y.worker.hidden = false;
    }
    const shown = mine.filter((y) => !y.worker.hidden);
    if (shown.length && !fans[x.agent.address]?.spaced) shown[shown.length - 1].worker.last = true;
    return shown.length > 0;
  };
  for (const x of rows) {
    if (of(x)) continue;
    out.push(x);
    if (x.agent) under(x, 1);
  }
  return [...out, ...rows.filter((x) => of(x) && !placed.has(x.agent.address))];
}

// --- The mod ------------------------------------------------------------------

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

// To the rail (on macOS wide enough for the traffic lights), or back to the width it had.
function toggleSidebar() {
  const width = find(layout(), "sidebar")?.size?.px;
  if (!narrow()) setShared("sidebar.width", width);
  setShared("sidebar.collapsed", !narrow());
  run("layout.resize", { id: "sidebar", px: narrow() ? (shared("sidebar.width") ?? 268) : window()?.platform === "macos" ? 76 : 44 });
}

// --- Drawer -------------------------------------------------------------------
// The eric layout runs two copies of this mod: one in the right-hand panel and
// one floating over the work area's right edge as a drawer. Nothing of the
// drawer shows until the pointer rests at the window's right edge; then the
// sidebar slides out over the panes, and back once the pointer has left it
// (pointerZone, revealStep). C-a b pins the sidebar in the panel (pane-keys'
// `panel`), and the drawer gives way.
//
// One copy at a time is live: it asks git and gh, publishes the order and draws.
// The other draws nothing (which hides the float) and rests until the pin
// changes. The app gives a float's copy its own storage, so what both copies
// must agree on, folds and how long each conversation has been in its state,
// is shared state ("spaces-tree.folds", "spaces-tree.since").

// Whether the panel shows the sidebar: pinned.
export function sidebarDocked(tree) {
  const panel = find(tree, "panel");
  return Boolean(panel && !panel.hidden && find(tree, "panel-body")?.active === "sidebar");
}

// Whether the layout floats a copy of this mod.
export function hasDrawer(node) {
  return Boolean((node?.floating ?? []).some((f) => f?.content?.mod === "spaces-tree") || (node?.children ?? []).some(hasDrawer));
}

// Whether this copy is the live one: the drawer unless the sidebar is pinned;
// the panel's while it is pinned, or always without a drawer (another layout,
// `herdr-app check`).
export function liveCopy(tree, floating) {
  return floating ? !sidebarDocked(tree) : sidebarDocked(tree) || !hasDrawer(tree);
}

// Herdr sets a float 12 px in from its node's edges and frames it with 13 px
// more height (5 above and below, and its border), measured on 0.1.18.
const FLOAT_INSET = 12;
const FLOAT_FRAME = 13;
// Those 5 px show the frame's own background, a lighter band against the
// sidebar's, so the drawer reaches over them (a negative margin, which keeps
// the frame's size), its corners rounded as the frame's inside: 12 px less
// its 1 px border, measured on 0.1.21.
const FLOAT_PAD = 5;
const FLOAT_RADIUS = 11;

// The edge that opens the drawer: the window's last 14 px (the work area's
// padding and the pane's border, short of terminal text), where the pointer
// rests 120 ms first, so passing through does not open it. It shuts once the
// pointer has been off it for 300 ms.
export const DRAWER_EDGE = 14;
export const DRAWER_DWELL = 120;
export const DRAWER_LINGER = 300;

// Where the pointer is, in window px: "edge", "over" the open drawer (`width`:
// its width in layout px, plus its inset and frame), or "away".
export function pointerZone(x, windowWidth, zoom, width, open) {
  const z = zoom > 0 ? zoom : 1;
  if (x >= windowWidth - DRAWER_EDGE * z) return "edge";
  if (open && x >= windowWidth - (FLOAT_INSET + width + 8) * z) return "over";
  return "away";
}

// One look at the pointer: "open" once it has rested at the edge DWELL ms,
// "close" once it has been away LINGER ms. `memo`: when it came to the edge
// and when it went away, kept between looks.
export function revealStep(memo, zone, now, open) {
  const next = { edge: zone === "edge" ? memo?.edge ?? now : null, away: zone === "away" ? memo?.away ?? now : null };
  if (!open && next.edge !== null && now - next.edge >= DRAWER_DWELL) return { memo: next, act: "open" };
  if (open && next.away !== null && now - next.away >= DRAWER_LINGER) return { memo: next, act: "close" };
  return { memo: next, act: null };
}

// The drawer's size in layout px: the panel's width, and the height of the
// work area it floats over (the window's, less the tab and status bars) less
// the float's insets and frame. `viewport`: the window's size in window px.
export function drawerSize(tree, viewport, zoom) {
  const panel = find(tree, "panel");
  const px = panel?.size?.px;
  const width = Math.min(panel?.max ?? 900, Math.max(panel?.min ?? 280, Number.isFinite(px) ? px : 368));
  const bars = ["tabs", "status"].reduce((sum, id) => sum + (find(tree, id)?.size?.px ?? 0), 0);
  const height = viewport?.height > 0
    ? Math.max(120, Math.floor(viewport.height / (zoom > 0 ? zoom : 1) - bars - 2 * FLOAT_INSET - FLOAT_FRAME))
    : 480;
  return { width, height };
}

// `#rrggbbaa` without its alpha: the drawer lies over terminal text, which a
// see-through sidebar would show.
export const opaque = (hex) => (/^#[0-9a-f]{8}$/i.test(hex ?? "") ? hex.slice(0, 7) : hex);

// The window's size in window px; null outside the app.
function viewport() {
  try {
    return globalThis.window?.viewport_size?.() ?? null;
  } catch {
    return null;
  }
}

// Where a space is now: its first terminal's live folder, else where it was made.
// `ps`: panes(), read once by the caller (each read copies every pane).
function place(s, ps) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return ps.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}
const rowHeight = ({ tree }) => (tree ? 28 : 30);
const where = (s, ps) => JSON.stringify([s.machine ?? null, place(s, ps)]);
const base = (path) => path.replace(/\/+$/, "").split("/").pop();
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// Changes made outside Herdr (an editor's save, a commit in another app): looked
// for this often, in repos the list shows, while the window is in front.
const FALLBACK = 60000;

// Motion. The app animates only a change of target, so a row drawn for the
// first time is drawn shut and opened by a render FRAME ms later.
const SLIDE = { duration: 170, easing: "ease-out" }; // rows opening and shutting
const FADE = 150; // highlights and dots
const FRAME = 32; // long enough for one frame to be drawn in between

// The next-agent dots, as the terminal Herdr sidebar drew them.
const GLYPH = { blocked: "\u25c6", review: "\u25cf", saved: "\u25a0", working: "\u25d0", idle: "\u25cb" };
const SPIN = ["\u25d0", "\u25d3", "\u25d1", "\u25d2"];
const TONE = { blocked: "blocked", review: "done", saved: "accent", working: "working", idle: "idle" };
const RANK = { blocked: 5, review: 4, saved: 3, working: 2, idle: 1 };
// Without the next-agent mod: the app's own status.
const fallbackDot = (status) => (status === "blocked" ? "blocked" : status === "done" ? "review" : status === "working" ? "working" : "idle");
const PR_TONE = { open: "ansi2", draft: "dim", merged: "accent", closed: "ansi1" };
// Every mark in one font, so each has Running's \u25d0 size and centre: the UI
// font lacks them, and the app's other fallbacks draw the rest at half the size.
const MARK_FONT = "Hiragino Sans";
const sym = (ch) => div().flex_none().font_family(MARK_FONT).child(ch);
// A mark and its count, as in a Space's row (\u25c6 2).
const tally = (ch, n, color) => h_flex().flex_none().gap(1).items_center().text_color(color).child(sym(ch)).child(String(n));
const fade = (hex, alpha) => (/^#[0-9a-f]{6}$/i.test(hex ?? "") ? hex + alpha : hex);
// `#rrggbb` a moved share k of the way to b; anything else stays a.
export function mixHex(a, b, k) {
  const ok = (c) => /^#[0-9a-f]{6}$/i.test(c ?? "");
  if (!ok(a) || !ok(b)) return a;
  const at = (c, i) => parseInt(c.slice(1 + 2 * i, 3 + 2 * i), 16);
  return "#" + [0, 1, 2].map((i) => Math.round(at(a, i) + (at(b, i) - at(a, i)) * k).toString(16).padStart(2, "0")).join("");
}
// The sidebar's grey text, one step toward the foreground: on Latte, muted
// becomes Subtext 1 and dim the old muted (lighter on the dark flavours), so
// small text reads on the frosted chrome. Only this mod; the theme is unchanged.
export const ink = (t) => ({ ...t, muted: mixHex(t.muted, t.foreground, 0.5), dim: mixHex(t.dim, t.foreground, 0.5) });
// An editor's mark: its program's logo (Neovim's, from the app's icons) in the
// theme's green, where a conversation has its dot.
const editorLogo = (p, size, t) => svg(p?.program?.icon ?? "icons/nvim.svg").size(size).flex_none().text_color(t.ansi2);
// The sidebar's font, in place of the layout's ui_font (Nunito): Nunito is one
// variable-font file, and the app draws only its regular weight, so the
// sidebar's medium and semibold text would show regular. SF Pro Rounded has
// a file per weight.
const SIDEBAR_FONT = "SF Pro Rounded";
// Editor names are in the terminal's font, as file names are.
const monoFont = () => settings()?.font_family ?? "JetBrains Mono";

// GitHub's pull-request state icons (Lucide). svg() only loads files inside the
// app's folder and this mod's files are links into the dotfiles repository, so
// init writes them there as hidden files (hidden files do not reload the mod).
const PR_ICONS = {
  open: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M13 6h3a2 2 0 0 1 2 2v7"/><path d="M6 9v12"/></svg>',
  draft: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M18 6V5"/><path d="M18 11v-1"/><path d="M6 9v12"/></svg>',
  merged: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M6 21V9a9 9 0 0 0 9 9"/></svg>',
  closed: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="3"/><path d="M6 9v12"/><path d="m21 3-6 6"/><path d="m21 9-6-6"/><path d="M18 11.5V15"/><circle cx="18" cy="18" r="3"/></svg>',
};
const prIcon = (state) => `mods/spaces-tree/.pr-${state}.svg`;
// The eric layout's preview in Settings (its "preview" names this file), for the same reason.
const LAYOUT_PREVIEW = { path: "mods/spaces-tree/.layout-preview.svg", text: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200">
  <rect width="320" height="200" rx="8" fill="#dce0e8"/>
  <rect x="30" y="8" width="32" height="10" rx="4" fill="#ccd0da"/><rect x="66" y="8" width="32" height="10" rx="4" fill="#e6e9ef"/>
  <rect x="8" y="26" width="118" height="166" rx="6" fill="#eff1f5" stroke="#8839ef" stroke-width="2"/>
  <rect x="132" y="26" width="94" height="166" rx="6" fill="#eff1f5" stroke="#ccd0da"/>
  <rect x="133" y="27" width="92" height="12" rx="5" fill="#d20f39" opacity=".18"/>
  <rect x="232" y="26" width="80" height="166" rx="6" fill="#e6e9ef" stroke="#ccd0da"/>
  <g fill="#4c4f69" transform="translate(230 16)">
    <rect x="10" y="22" width="9" height="9" rx="2" fill="#8839ef"/><rect x="24" y="24" width="40" height="5" rx="2"/>
    <rect x="22" y="38" width="5" height="5" rx="2.5" fill="#d20f39"/><rect x="32" y="38" width="42" height="5" rx="2" opacity=".7"/>
    <rect x="22" y="50" width="5" height="5" rx="2.5" fill="#fe640b"/><rect x="32" y="50" width="36" height="5" rx="2" opacity=".7"/>
    <rect x="20" y="64" width="44" height="5" rx="2"/>
    <rect x="30" y="76" width="5" height="5" rx="2.5" fill="#1e66f5"/><rect x="40" y="76" width="34" height="5" rx="2" opacity=".7"/>
    <rect x="10" y="92" width="9" height="9" rx="2" fill="#40a02b"/><rect x="24" y="94" width="36" height="5" rx="2"/>
  </g>
</svg>` };

// A count in a section heading.
const pill = (n, color) => h_flex().h(15).px(5).flex_none().items_center().rounded(7)
  .bg(fade(color, "24")).text_size(10.5).font_semibold().text_color(color).child(String(n));

// The list's scrollbar thumb, in the list's px: `view` the visible height,
// `full` the whole list's, `at` how far it is scrolled. Null when it all fits.
export function thumbGeometry(view, full, at, min = 24) {
  if (!(view > 0) || !(full > view + 1)) return null;
  const height = Math.min(view, Math.max(min, Math.round((view * view) / full)));
  const travel = Math.max(0, Math.min(1, (at || 0) / (full - view)));
  return { top: Math.round((view - height) * travel), height };
}

// What the list scrolls to show for the focused pane: the first of `targets`
// (row keys) drawn open, with `pad` px either side. `rows`: every row of the
// list in order as { key, height }, 0 while folded; the list has no gaps, so
// a row starts where the heights before it end. Null when none is drawn.
export function revealSpan(rows, targets, pad = 8) {
  for (const key of targets.filter(Boolean)) {
    let y = 0;
    for (const r of rows ?? []) {
      if (r.key === key && r.height > 0) {
        const top = Math.max(0, y - pad);
        return { top, height: y + r.height + pad - top };
      }
      y += r.height;
    }
  }
  return null;
}

// Whether `span` (revealSpan) is in view, with the list scrolled `at` px and
// `view` px of it showing, as its handle last laid it out.
export function spanShows(span, at, view) {
  return view > 0 && span.top >= at - 1 && span.top + span.height <= at + view + 1;
}

// How many frames in a row follow draws again while its row does not show.
const FOLLOW_TRIES = 10;

export function glyph(status) {
  return status === "blocked" || status === "done" ? "\u25cf" : "\u00b7";
}

// A kept git answer shaped as check() writes it.
function keptGit(g) {
  try {
    return typeof g?.name === "string" && (g.branch === null || typeof g.branch === "string")
      && Number.isInteger(g.ahead) && Number.isInteger(g.behind) && typeof g.linked === "boolean"
      && typeof g.repo === "string" && Array.isArray(JSON.parse(g.repo));
  } catch {
    return false;
  }
}

export function tone(t, status) {
  return t[status] ?? t.unknown;
}

export default class SpacesTree extends View {
  init(_props, cx) {
    this.git = {}; // where() -> { name, branch, ahead, behind, repo, linked }, null: not a repo
    // What git last said, kept: a restart (C-a p to Review mode and back, an app
    // restart) draws the tree at once instead of a flat list for the seconds git
    // takes. Each kept place is asked again on the first tick.
    try {
      const kept = JSON.parse(localStorage.getItem("git") ?? "{}");
      for (const [k, g] of Object.entries(kept ?? {})) if (keptGit(g)) this.git[k] = g;
    } catch { /* nothing kept, or not readable: git answers soon */ }
    this.restored = new Set(Object.keys(this.git));
    this.savedGit = null;
    this.checked = {}; // where() -> when it was last looked at
    this.unsure = new Set(); // where()s git couldn't answer for (a machine away)
    this.pending = new Set(); // where()s to look at next
    this.busy = {}; // pane -> an agent working or a program in front of its shell
    this.ready = {}; // machine -> its layout was readable at the last look
    this.at = {}; // space -> its where() at the last look
    this.watching = new Set(); // local repos' git folders
    // Spaces made while this runs wait (at most a moment) for their git, so a
    // worktree appears under its repo instead of jumping there.
    this.shown = new Set(spaces().map((s) => s.id));
    this.born = {};
    this.pressed = null;
    this.over = null;
    this.clearPicks(); // rows picked for a group action (pick)
    this.scroll = ScrollHandle.new(); // the list's, for its thumb
    this.overList = false;
    this.machines = [];
    this.reconnecting = JSON.parse(localStorage.getItem("machines.reconnecting") ?? "{}");
    for (const state of Object.values(this.reconnecting)) state.busy = false;
    // Ages from before they were shared state (see Drawer): this copy's storage.
    try { this.since = JSON.parse(localStorage.getItem("activity.since") ?? "{}"); } catch { this.since = {}; }
    if (!this.since || typeof this.since !== "object" || Array.isArray(this.since)) this.since = {};
    if (shared("spaces-tree.since") === undefined && Object.keys(this.since).length) setShared("spaces-tree.since", this.since);
    this.adoptShared();
    this.hasActivity = false;
    this.prs = JSON.parse(localStorage.getItem("prs") ?? "{}"); // space id -> { checkout, branch, pr, at }
    // Live or resting (see Drawer): the first tick wakes the live copy.
    this.awake = false;
    cx.timer.every(15000, cx => { if (this.awake) this.refreshMachines(cx); });
    // `git status` walks the whole tree, on another machine a process there:
    // only when its answer could have changed (see `due`).
    cx.timer.every(250, (cx) => this.tick(cx));
    // Where the pointer is, for the drawer: a cheap read, redrawing only to open or shut it.
    cx.timer.every(50, (cx) => this.pointer(cx));
    cx.timer.every(10000, (cx) => { if (this.awake) this.refreshPrs(cx); });
    // Fan-out workers' states, from their status files (readStatuses).
    cx.timer.every(5000, (cx) => { if (this.awake) this.readStatuses(cx); });
    cx.timer.every(30000, (cx) => { if (this.awake && this.hasActivity) cx.notify(); });
    this.icons = false;
    cx.spawn(async (cx) => {
      try {
        const assets = [...Object.entries(PR_ICONS).map(([state, text]) => ({ path: prIcon(state), text })), LAYOUT_PREVIEW];
        for (const { path, text } of assets) {
          const current = await readTextFile(`${appHome()}/${path}`);
          if (current !== text) await writeTextFile(`${appHome()}/${path}`, text, current);
        }
        this.icons = true;
      } catch { /* the branch icon stands in */ }
      cx.notify();
    });
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (!this.isLive()) continue;
        if (command === "move-up" || command === "move-down") this.move(command.slice(5));
        else notify({ title: `spaces-tree: unknown command ${command}`, level: "warning" });
        cx.notify();
      }
    });
  }

  // Whether this copy is the live one (see Drawer).
  isLive() {
    return liveCopy(layout(), placement() !== null);
  }

  // Wakes or rests as the pin changes; while live, looks for git to ask and
  // keeps the drawer as tall as the window.
  tick(cx) {
    const live = this.isLive();
    if (live !== this.awake) {
      this.awake = live;
      if (live) this.wake(cx);
      this.drawerOn = this.drawerOut = false;
      this.reveal = null;
      this.clearPicks();
      cx.notify();
    }
    if (!live) return;
    this.checkNew(cx);
    if (placement() !== null) {
      const fit = JSON.stringify([viewport(), settings()?.zoom]);
      if (fit !== this.fit) {
        this.fit = fit;
        cx.notify();
      }
    }
  }

  // The drawer opens and shuts with the pointer (pointerZone, revealStep).
  pointer(cx) {
    if (!this.awake || placement() === null) return;
    // Only while the window is in front: the app draws nothing while it is
    // hidden (a slide would stop halfway), and a pointer that left it at the
    // edge would otherwise keep the drawer out. It shuts at once.
    const win = window();
    if (!win?.visible || !win.active) {
      this.reveal = null;
      if (this.drawerOn) {
        this.turn = (this.turn ?? 0) + 1;
        this.drawerOn = this.drawerOut = false;
        this.clearPicks();
        cx.notify();
      }
      return;
    }
    const size = viewport();
    let at = null;
    try {
      at = globalThis.window?.mouse_position?.() ?? null;
    } catch { /* outside the app */ }
    if (!(size?.width > 0) || !at) return;
    const open = Boolean(this.drawerOut);
    const zone = pointerZone(at.x, size.width, settings()?.zoom, this.drawerWidth ?? 368, open);
    const { memo, act } = revealStep(this.reveal, zone, Date.now(), open);
    this.reveal = memo;
    if (act) this.slide(act === "open", cx);
  }

  // Slides the drawer out or back. It is drawn shut first, as the app animates
  // only a change, and drawn as nothing once shut, which hides the float and
  // its frame.
  slide(open, cx) {
    const turn = (this.turn = (this.turn ?? 0) + 1);
    if (open && !this.drawerOn) {
      this.drawerOn = true;
      cx.timer.after(FRAME, (cx) => {
        if (this.turn !== turn) return;
        this.drawerOut = true;
        cx.notify();
      });
    } else if (open) {
      this.drawerOut = true;
    } else {
      this.drawerOut = false;
      this.clearPicks();
      cx.timer.after(SLIDE.duration + FRAME, (cx) => {
        if (this.turn !== turn) return;
        this.drawerOn = false;
        cx.notify();
      });
    }
    cx.notify();
  }

  // Live again after resting, when what this copy knew may be old: git is asked
  // about every place again (what it knew shows meanwhile), the rows appear
  // without opening in, and the machines are looked at.
  wake(cx) {
    this.restored = new Set(Object.keys(this.git));
    this.drawn = null;
    this.followed = null;
    this.refreshMachines(cx);
  }

  // Each fan-out worker's state, from the `state:` line of the status file its
  // coordinator named (FANOUT_STATUS): what the workers keep up to date anyway.
  // A file on another computer is read there; `~/` is this computer's home.
  readStatuses(cx) {
    if (this.readingStatuses) return;
    const where = new Map(spaces().map((s) => [s.id, s.machine ?? null]));
    const files = (this.terminalList ?? terminals()).filter((x) => x.labels?.[FANOUT_STATUS])
      .map((x) => ({ address: x.address, path: x.labels[FANOUT_STATUS], on: where.get(sameMachine(x.address, x.labels?.["herdr.space"])) ?? null }))
      .map((f) => (f.on === null ? { ...f, path: f.path.replace(/^~(?=\/)/, home()) } : f));
    if (!files.length && !Object.keys(this.fanStates ?? {}).length) return;
    this.readingStatuses = true;
    cx.spawn(async (cx) => {
      const states = {};
      for (const f of files) {
        try {
          const state = statusState(await readTextFile(f.path, { on: f.on }));
          if (state) states[f.address] = state;
        } catch { /* unreadable now: no state until it is */ }
      }
      this.readingStatuses = false;
      if (!same(states, this.fanStates ?? {})) {
        this.fanStates = states;
        cx.notify();
      }
    });
  }

  // Folds and conversations' ages as either copy left them in shared state.
  // Before the first fold there, the folds this copy's storage kept.
  adoptShared() {
    let folds = shared("spaces-tree.folds");
    if (!folds || typeof folds !== "object") folds = this.keptFolds();
    const set = (list) => new Set(Array.isArray(list) ? list : []);
    this.folded = set(folds.machines);
    this.foldedSpaces = set(folds.spaces);
    this.foldedRepos = set(folds.repos);
    this.foldedActivity = set(folds.activity);
    // Fan-outs are shut until opened, so this keeps the open ones.
    this.openFanouts = set(folds.fanouts);
    const since = shared("spaces-tree.since");
    if (since && typeof since === "object" && !Array.isArray(since)) this.since = since;
  }

  // The folds kept in this copy's storage before they were shared, shared once
  // found (only the panel's copy has them).
  keptFolds() {
    if (this.kept) return this.kept;
    const read = (key) => {
      try {
        const list = JSON.parse(localStorage.getItem(key) ?? "null");
        return Array.isArray(list) ? list : null;
      } catch {
        return null;
      }
    };
    const found = { machines: read("machines.folded"), spaces: read("folded.spaces"), repos: read("folded.repos"), activity: read("folded.activity") };
    this.kept = Object.fromEntries(Object.entries(found).map(([k, list]) => [k, list ?? []]));
    if (Object.values(found).some(Boolean)) setShared("spaces-tree.folds", this.kept);
    return this.kept;
  }

  saveFolds() {
    const list = (set) => [...(set ?? [])];
    setShared("spaces-tree.folds", {
      machines: list(this.folded), spaces: list(this.foldedSpaces), repos: list(this.foldedRepos), activity: list(this.foldedActivity),
      fanouts: list(this.openFanouts),
    });
  }

  checkNew(cx) {
    const now = Date.now();
    const sp = spaces();
    for (const s of sp) if (!this.shown.has(s.id)) this.born[s.id] ??= now;
    const due = this.due(now, sp, panes());
    if (due.size) this.refreshGit(due, cx);
    if (sp.some((s) => !this.shown.has(s.id))) cx.notify();
  }

  // Places whose git could have changed: new ones (a new space, a cd), where a
  // command or an agent's turn just ended (a checkout, a commit, edits), those on
  // a machine that is back, and repos in view whose fallback is due.
  due(now, sp, ps) {
    // Moved there: what it knew of that place may be old.
    const at = {};
    for (const s of sp) at[s.id] = where(s, ps);
    const keys = new Set(Object.values(at).filter((k) => JSON.parse(k)[1]));
    const due = new Set([...keys].filter((k) => !(k in this.git) || this.restored.has(k)));
    for (const [id, k] of Object.entries(at)) if (this.at[id] && this.at[id] !== k && keys.has(k)) due.add(k);
    this.at = at;
    const spaceOf = {};
    for (const s of sp) for (const t of s.tabs ?? []) spaceOf[t.id] = s;
    const busy = {};
    for (const p of ps) {
      if (!p.terminal || !spaceOf[p.tab]) continue;
      busy[p.pane] = p.status === "working" || !(p.program?.shell || p.program?.agent);
      if (this.busy[p.pane] && !busy[p.pane]) this.sameRepo(at[spaceOf[p.tab].id], keys).forEach((k) => due.add(k));
    }
    this.busy = busy;
    for (const m of machines()) {
      const ready = m.layout === "ready";
      if (ready && this.ready[m.name] === false) for (const k of keys) if (JSON.parse(k)[0] === m.name) due.add(k);
      this.ready[m.name] = ready;
    }
    if (window().active) {
      for (const k of keys) {
        const asks = this.git[k] || this.unsure.has(k);
        if (asks && !this.folded.has(JSON.parse(k)[0]) && !this.away(JSON.parse(k)[0]) && now - (this.checked[k] ?? 0) > FALLBACK) due.add(k);
      }
    }
    return due;
  }

  // `key` and the other places in its repo (a commit there moves their ahead/behind).
  sameRepo(key, keys) {
    const repo = this.git[key]?.repo;
    return [key, ...(repo ? [...keys].filter((k) => this.git[k]?.repo === repo) : [])];
  }

  refreshMachines(cx) {
    cx.spawn(async cx => {
      try { const r = await hc(["machine", "ls", "--json"]); if (r.code === 0) this.machines = (JSON.parse(r.stdout).machines ?? []).filter((m) => !m.temporary); } catch {}
      cx.notify();
    });
  }

  rebuilt(machine) {
    return machine?.state === "unreachable" && /^a different core answers there \("[^"]+"\)$/.test(machine.why ?? "");
  }

  reconnect(machine, cx) {
    const name = machine.name;
    if (this.reconnecting[name]?.busy) return;
    const state = this.reconnecting[name] ??= { machine, removed: false };
    state.busy = true;
    state.error = null;
    localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
    cx.notify();
    cx.spawn(async cx => {
      try {
        const ask = async args => {
          const r = await hc([...args, "--json"]);
          if (r.code !== 0) {
            let error;
            try { error = JSON.parse(r.stdout || r.stderr).error?.message; } catch {}
            throw new Error(error || r.stderr || r.stdout || "Couldn't connect.");
          }
        };
        if (!state.removed) {
          await ask(["machine", "rm", name]);
          state.removed = true;
          localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
        }
        const args = ["machine", "add"];
        if (machine.via) args.push("--via", machine.target);
        else args.push(machine.target);
        args.push("--name", name);
        if (machine.session) args.push("--session", machine.session);
        if (machine.temporary) args.push("--temp");
        await ask(args);
        this.folded.delete(name);
        this.saveFolds();
        delete this.reconnecting[name];
      } catch (e) {
        state.error = String(e.message ?? e);
        state.busy = false;
      }
      localStorage.setItem("machines.reconnecting", JSON.stringify(this.reconnecting));
      this.refreshMachines(cx);
      cx.notify();
    });
  }

  // One look at a time, each place once however often it was asked for meanwhile.
  refreshGit(keys, cx) {
    for (const k of keys) this.pending.add(k);
    if (this.refreshing) return;
    this.refreshing = true;
    cx.spawn(async (cx) => {
      while (this.pending.size) {
        const keys = [...this.pending];
        this.pending.clear();
        for (const key of keys) await this.check(key, cx);
      }
      const used = new Set(Object.values(this.git).filter(Boolean).map((g) => JSON.parse(g.repo)).filter(([on]) => !on).map(([, repo]) => repo));
      for (const repo of this.watching) if (!used.has(repo)) this.watching.delete(repo);
      this.keepGit();
      this.refreshing = false;
      cx.notify();
    });
  }

  // Keeps the repos of the places Spaces are in now.
  keepGit() {
    const ps = panes();
    const now = new Set(spaces().map((s) => where(s, ps)));
    const text = JSON.stringify(Object.fromEntries(Object.entries(this.git).filter(([k, g]) => g && now.has(k))));
    if (text === this.savedGit) return;
    this.savedGit = text;
    try { localStorage.setItem("git", text); } catch { /* outside the app */ }
  }

  // One place's git: branch, ahead/behind, its repo.
  async check(key, cx) {
    const [on, cwd] = JSON.parse(key);
    this.restored.delete(key);
    this.checked[key] = Date.now();
    this.unsure.delete(key);
    try {
      // No optional locks: a status that touched the index would wake the watch again.
      // Writes nothing under .git (index lock, fsmonitor cookie): watch() would wake on it.
      const r = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v2", "--branch"], { cwd, on });
      if (r.code !== 0) {
        // Only git's own "no" is remembered as no repo; anything else is asked again.
        if (!/not a git repository/i.test(r.stderr)) this.unsure.add(key);
        this.git[key] = null;
        return;
      }
      // The repo's own .git folder names it; a worktree's top differs from it.
      const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on });
      const common = await exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on });
      const repo = common.stdout.trim();
      const name = repo.endsWith("/.git") ? base(repo.slice(0, -5)) : base(repo).replace(/\.git$/, "");
      const info = { name, branch: null, ahead: 0, behind: 0, repo: JSON.stringify([on, repo]), linked: repo !== `${top.stdout.trim()}/.git` };
      for (const line of r.stdout.split("\n")) {
        if (line.startsWith("# branch.head ")) info.branch = line.slice(14);
        else if (line.startsWith("# branch.ab ")) {
          const [a, b] = line.slice(12).split(" ");
          info.ahead = Math.abs(parseInt(a, 10)) || 0;
          info.behind = Math.abs(parseInt(b, 10)) || 0;
        }
      }
      if (info.branch === "(detached)") info.branch = null;
      this.git[key] = info;
      if (!on) this.watch(repo, cx);
    } catch {
      // Couldn't ask (the machine is away): keep what it showed, look again later.
      this.git[key] ??= null;
      this.unsure.add(key);
    }
  }

  watch(repo, cx) {
    if (this.watching.has(repo)) return;
    this.watching.add(repo);
    cx.spawn(async (cx) => {
      try {
        while (this.watching.has(repo)) {
          await watchFolder(repo);
          const mine = JSON.stringify([null, repo]);
          // A resting copy asks again when it wakes.
          if (this.watching.has(repo) && this.awake) this.refreshGit(Object.keys(this.git).filter((k) => this.git[k]?.repo === mine), cx);
        }
      } catch { this.watching.delete(repo); }
    });
  }

  // Linked worktrees' pull requests, at most four lookups per tick. Spaces off
  // screen wait until the window is in front again, except a first look.
  refreshPrs(cx) {
    if (this.prBusy) return;
    const now = Date.now();
    const sp = spaces();
    const ps = panes();
    const due = [];
    const kept = {};
    const reviews = reviewsOf(sp, ps, terminals());
    for (const s of sp) {
      const g = this.git[where(s, ps)];
      const link = reviews[s.id];
      if (!link && (!g?.linked || !g.branch)) continue;
      // A review's entry is keyed by its link: its checkout's branch is not the pull request's.
      const entry = link ? currentEntry(this.prs[s.id], link, "review") : currentEntry(this.prs[s.id], place(s, ps), g.branch);
      kept[s.id] = entry;
      if ((window().active || !entry.at) && prDue(entry, s.active, now)) due.push({ s, key: entry.checkout, cwd: place(s, ps), link });
    }
    // A Space whose machine is still loading keeps its entry; a closed one goes.
    const ready = new Set(machines().filter((m) => m.layout === "ready").map((m) => m.name ?? null));
    for (const [id, entry] of Object.entries(this.prs)) {
      if (!(id in kept) && !sp.some((s) => s.id === id) && !ready.has(id.includes("/") ? id.split("/")[0] : null)) kept[id] = entry;
    }
    if (!same(Object.keys(kept), Object.keys(this.prs))) localStorage.setItem("prs", JSON.stringify(kept));
    this.prs = kept;
    if (!due.length) return;
    this.prBusy = true;
    cx.spawn(async (cx) => {
      for (const { s, key, cwd, link } of due.slice(0, 4)) {
        let result;
        try {
          result = ghOutcome(await exec("gh", ["pr", "view", ...(link ? [link] : []), "--json", "number,title,state,isDraft"], { cwd, on: s.machine }));
        } catch (e) {
          result = { outcome: "error", detail: String(e?.message ?? e) };
        }
        if (this.prs[s.id]?.checkout === key) this.prs[s.id] = applyOutcome(this.prs[s.id], result, Date.now());
      }
      localStorage.setItem("prs", JSON.stringify(this.prs));
      this.prBusy = false;
      cx.notify();
    });
  }

  menu(w) {
    // A popup is as tall as its items; height is only the most.
    openOverlay({ mod: "menu", kind: "popup", width: 200, height: 260, props: { tab: "space", target: { id: w.id } } });
  }

  // --- Group actions ----------------------------------------------------------
  // Shift-click a row to pick every row from the anchor to it, Cmd-click to add
  // or drop one (pickClick): Space rows (reviews too), or conversation rows,
  // one kind at a time. The picks are shared state (PICKED), so the keys act on
  // them too (C-a D, C-a :, C-a C-g; C-a m, C-a c). The bar at the bottom
  // (pickBar) and the menu on a picked row (the spaces-menu popup) run the same
  // commands. A plain click anywhere drops them (clickAway). `pickOrder` and
  // `talkOrder`: the Space and conversation rows the last render drew.

  picksOf(kind) {
    const ids = shared(PICKED[kind]);
    return new Set(Array.isArray(ids) ? ids : []);
  }

  // Picks `ids` of one kind, dropping the other kind's.
  setPicks(kind, ids, anchor = null) {
    this.anchor = anchor;
    for (const k of Object.keys(PICKED)) {
      const want = k === kind ? ids : [];
      const now = shared(PICKED[k]);
      if (!same(want, Array.isArray(now) ? now : [])) setShared(PICKED[k], want);
    }
  }

  clearPicks() {
    this.setPicks("spaces", []);
  }

  orderOf(kind) {
    return (kind === "spaces" ? this.pickOrder : this.talkOrder) ?? [];
  }

  // The picks of `kind` in the sidebar's order.
  pickList(kind) {
    const picked = this.picksOf(kind);
    return this.orderOf(kind).filter((id) => picked.has(id));
  }

  // The environment a group moves to: the other one than the sidebar shows.
  otherEnv() {
    const env = shared("spaces-env")?.active;
    return env === "work" ? "personal" : env === "personal" ? "work" : null;
  }

  // The picked Spaces that are linked worktrees (git as the tree knows it).
  worktreesOf(ids) {
    const ps = this.paneList ?? panes();
    return ids.filter((id) => {
      const s = spaces().find((x) => x.id === id);
      return Boolean(s && this.git[where(s, ps)]?.linked);
    });
  }

  // A Shift- or Cmd-click on a row of `kind` picks (true); a plain one drops
  // the picks (false), and the row then does what a click does.
  pick(kind, id, e) {
    const range = Boolean(e?.modifiers?.shift);
    const toggle = Boolean(e?.modifiers?.platform);
    if (!range && !toggle) {
      this.clearPicks();
      return false;
    }
    const current = kind === "spaces" ? spaces().find((s) => s.active)?.id ?? null : focused()?.terminal ?? null;
    const kept = this.picksOf(kind).size ? this.pickList(kind) : [];
    const next = pickClick({ picked: kept, anchor: kept.length ? this.anchor : null }, this.orderOf(kind), id, { range, toggle }, current);
    this.setPicks(kind, next.picked, next.anchor);
    return true;
  }

  clickSpace(w, e) {
    if (!this.pick("spaces", w.id, e)) run("space.select", { id: w.id });
  }

  clickConversation(a, e) {
    if (!this.pick("conversations", a.address, e)) run("pane.focus", { pane: a.pane });
  }

  // A press: one with Shift or Cmd (picking) keeps the picks, a plain one in
  // the sidebar drops them, as does any press outside it. Rows act on their
  // own click; the bar's buttons stop their press first.
  clickAway(e, outside) {
    if (outside ? e?.button !== "left" : e?.modifiers?.shift || e?.modifiers?.platform) return false;
    if (!this.picksOf("spaces").size && !this.picksOf("conversations").size) return false;
    this.clearPicks();
    return true;
  }

  // The group menu's props for picked `ids` of `kind` (spaces-menu).
  menuProps(kind, ids) {
    const hint = (action) => keyHint(bindingOf(action));
    if (kind === "spaces") {
      return { kind, ids, dest: this.otherEnv(), worktrees: this.worktreesOf(ids),
        keys: { move: hint("spaces-env.send"), close: hint("spaces-env.close"), remove: hint("pane-keys.worktree:remove") } };
    }
    const all = this.agentList ?? this.listed();
    return { kind, ids, dots: ids.map((id) => this.dotOf(all.find((a) => a.address === id) ?? { address: id })),
      keys: { save: hint("next-agent.toggle-unread"), close: hint("pane-keys.close") } };
  }

  // A right-click on one of several picked rows opens the group's menu
  // (spaces-menu). On another row it drops the picks and opens that row's own
  // menu: a Space's, or a conversation's pane menu (as in its terminal).
  rightClick(kind, id, own) {
    const ids = this.pickList(kind);
    if (ids.length > 1 && ids.includes(id)) {
      openOverlay({ mod: "spaces-menu", kind: "popup", width: 260, height: 240, props: this.menuProps(kind, ids) });
      return;
    }
    this.clearPicks();
    own();
  }

  // A picked row's mark: an accent wash behind it and an outline. In a card
  // whose rows draw their own highlight (the focused conversation's, a hover),
  // the wash goes first and the outline (`ring`) last, so no row covers it.
  pickTint(key, t, on, part = "both") {
    return div().id(key).absolute().top(0).left(0).size_full().rounded(8)
      .when(part !== "ring", (el) => el.bg(fade(t.accent, "1a")))
      .when(part !== "wash", (el) => el.border_1().border_color(fade(t.accent, "a6")))
      .opacity(on ? 1 : 0).transition("opacity", FADE);
  }

  // Whether Space `id` is drawn picked (`shown`: its row shows).
  isPicked(id, shown) {
    return Boolean(this.pickSets?.spaces.has(id)) && shown;
  }

  // The group bar, while rows are picked: how many, the main actions (the
  // menu has them all) and × to drop the picks.
  pickBar(t) {
    const kind = this.picksOf("conversations").size ? "conversations" : "spaces";
    const ids = this.pickList(kind);
    if (!ids.length) return null;
    const p = this.menuProps(kind, ids);
    const button = (id, label, tip, act, tone = null) => h_flex().id(id).h(24).px(9).flex_none().items_center().rounded(6)
      .text_size(11.5).cursor_pointer().text_color(tone ?? t.foreground).bg(tone ? fade(tone, "24") : t.input)
      .hover((s) => s.bg(tone ? fade(tone, "40") : t.hover))
      .when(Boolean(tip), (el) => el.tooltip(tip))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        act();
        cx.notify();
      })
      .child(label);
    const dialog = (action, list) => openOverlay({ ...GROUP_DIALOG, props: { action, ids: list } });
    const n = ids.length;
    const buttons = kind === "spaces"
      ? [
        p.dest && button("pick-move", `Move to ${p.dest === "work" ? "Work" : "Personal"}`, p.keys.move, () => run(`spaces-env.move:${p.dest}=${ids.join(",")}`)),
        p.worktrees.length > 0 && button("pick-remove", "Remove\u2026", `Remove ${p.worktrees.length === 1 ? "its worktree" : "their worktrees"}${p.keys.remove ? ` (${p.keys.remove})` : ""}`,
          () => dialog("remove", p.worktrees), t.blocked),
        button("pick-close", "Close\u2026", p.keys.close, () => run(`spaces-env.close:${ids.join(",")}`), t.blocked),
      ]
      : [
        p.dots.every((d) => d === "saved")
          ? button("pick-unsave", "Unsave", p.keys.save, () => run(`next-agent.read:${ids.join(",")}`))
          : button("pick-save", "Save", p.keys.save, () => run(`next-agent.save:${ids.join(",")}`)),
        button("pick-close", "Close\u2026", p.keys.close, () => dialog("close", ids), t.blocked),
      ];
    const what = kind === "spaces" ? (n === 1 ? "1 Space" : `${n} Spaces`) : n === 1 ? "1 conversation" : `${n} conversations`;
    return v_flex().id("pick-bar").flex_none().mx(10).mt(4).mb(8).p(8).gap(6).rounded(9)
      .border_1().border_color(fade(t.accent, "8c")).bg(fade(t.accent, "14"))
      .opacity(this.isNew("pick-bar") ? 0 : 1).transition("opacity", FADE)
      .child(h_flex().gap(6).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).font_semibold().text_color(t.foreground).child(`${what} selected`))
        .child(div().id("pick-clear").flex_none().px(4).rounded(4).text_size(12).text_color(t.dim)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .tooltip("Clear selection")
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click((_e, cx) => {
            cx.stop_propagation();
            this.clearPicks();
            cx.notify();
          })
          .child("\u00d7")))
      .child(h_flex().gap(6).justify_end().children(buttons.filter(Boolean)));
  }

  // Another computer than the one spaces-env shows (C-a '); none before it keeps one.
  away(machine) {
    const env = shared("spaces-env");
    return Boolean(env && "machine" in env) && (env.machine ?? null) !== (machine ?? null);
  }

  // Spaces in order, each worktree space moved under its main checkout's.
  // `full`: every Space; `shown`: the active environment's on the active
  // computer and the focused one, without the worktrees of folded repositories;
  // `band`: every Space, for the activity band (bandRows).
  ordered() {
    const sp = spaces(), ps = panes();
    const ready = (w) => this.shown.has(w.id) || where(w, ps) in this.git || Date.now() - (this.born[w.id] ??= Date.now()) > 1500;
    for (const w of sp) if (!this.shown.has(w.id) && ready(w)) this.shown.add(w.id);
    const list = sp.map((w, i) => ({ w, i, g: this.git[where(w, ps)] ?? null })).filter((r) => this.shown.has(r.w.id));
    const env = shared("spaces-env");
    const here = (r) => inView(env, r.w);
    const all = this.terminalList ?? terminals();
    const { tree, review } = splitReviews(list, reviewsOf(sp, ps, all));
    // Fan-out workers under their coordinator's conversation (fanOut).
    const fan = {
      agents: this.agentList ?? this.listed(),
      labels: Object.fromEntries(all.map((x) => [x.address, x.labels ?? {}])),
      dots: shared("next-agent.dots") ?? {},
      states: this.fanStates ?? {},
      open: this.openFanouts ?? new Set(),
    };
    // Every dot as this tree draws it, the app's own status until next-agent's arrive.
    fan.dots = Object.fromEntries(fan.agents.map((a) => [a.address, this.dotOf(a)]));
    const shown = fanOut(this.nest(tree.filter(here), true), fan);
    this.fans = shown.fans;
    this.tucked = shown.tucked;
    // Every Space, the shown ones in exactly the tree's order, so what other
    // mods read (spaces-env's next Space, Mission control) follows the tree.
    // A worker in another environment than its coordinator stays put.
    let n = 0;
    const full = fanOut(this.nest(tree, false), { ...fan, together: (c, w) => here(c) === here(w) }).rows
      .map((r) => (here(r) ? shown.rows[n++] ?? r : r));
    return {
      full: [...full, ...review],
      shown: shown.rows,
      reviews: review.filter(here),
      band: bandRows(env, [...tree, ...review]),
    };
  }

  nest(list, folding) {
    const mains = new Set(list.filter((r) => r.g && !r.g.linked).map((r) => r.g.repo));
    const nested = (r) => r.g?.linked && mains.has(r.g.repo);
    const out = [];
    const placed = new Set(); // repos whose worktrees are listed (under the first of its spaces)
    for (const r of list) {
      if (nested(r)) continue;
      const head = { ...r, tree: null, kids: 0 };
      out.push(head);
      if (!r.g || r.g.linked || placed.has(r.g.repo)) continue;
      placed.add(r.g.repo);
      const kids = list.filter((k) => nested(k) && k.g.repo === r.g.repo);
      head.kids = kids.length;
      // A folded repository's worktrees stay in the list, hidden, so folding
      // can slide them shut; what counts what is shown leaves them out.
      const hidden = folding && this.foldedRepos.has(r.g.repo) && !kids.some((k) => k.w.active);
      kids.forEach((k, n) => out.push({ ...k, tree: n === kids.length - 1 ? "\u2514\u2500" : "\u251c\u2500", kids: 0, hidden }));
    }
    return out;
  }

  move(direction) {
    // Fan-out workers follow their coordinator, so they don't move among worktrees.
    const shown = this.ordered().shown.filter((r) => !r.hidden && !r.fanout);
    const current = spaces().find((s) => s.active);
    const plan = worktreeMove(shown.map((r) => ({ id: r.w.id, repo: r.g?.repo, nested: Boolean(r.tree) })), current?.id, direction);
    if (plan.message) return notify({ title: plan.message, level: "info", timeout: 2000 });
    const to = spaces().findIndex((s) => s.id === plan.neighbour);
    run("space.move", { id: current.id, index: to + 1 });
  }

  // The rows, under a header per machine once one isn't this computer.
  grouped(t, collapsed, rows) {
    // The active Space and its conversations share one highlighted card, so two
    // separate rounded highlights never touch (they left notches where they met).
    // Every Space has its card, so the highlight can fade from one to the next.
    const draw = (r) => {
      if (collapsed) return [this.compact(r, t)];
      return [v_flex().id(`space-card-${r.w.id}`).flex_none().relative()
        .child(this.tint(`space-tint-${r.w.id}`, t.selected, r.w.active && !r.hidden))
        .child(this.pickTint(`space-pick-${r.w.id}`, t, this.isPicked(r.w.id, !r.hidden), "wash"))
        .when(Boolean(r.fanout) && !r.hidden, (el) => el.children(this.fanLines(r, t)))
        .child(this.row(r, t)).children(this.conversations(r, t))
        .child(this.pickTint(`space-ring-${r.w.id}`, t, this.isPicked(r.w.id, !r.hidden), "ring"))];
    };
    const remote = [...new Set([...rows.map(r => r.w.machine).filter(Boolean), ...this.machines.map(m => m.name), ...Object.keys(this.reconnecting)])].sort();
    const loading = m => {
      const layout = machines().find(k => k.name === m)?.layout;
      return layout === "loading" || (!layout && this.machines.some(k => k.name === m && k.state === "connected"))
        || spaces().some(s => (s.machine ?? null) === m && !this.shown.has(s.id));
    };
    const loadingRow = m => this.fixed(div(), `machine-loading-${m ?? "local"}`, 28).flex_none().px(8).text_size(12).text_color(t.dim).child(collapsed ? "\u2026" : "Loading\u2026");
    if (!remote.length) return loading(null) && !rows.length ? [loadingRow(null)] : rows.flatMap(draw);
    const machineNames = [null, ...remote];
    // One computer at a time (spaces-env's C-a '): no headers, the label at the
    // bottom names it. Without that state, a header per computer as before.
    const single = this.viewing() !== undefined;
    return machineNames.flatMap((m) => {
      const mine = rows.filter((r) => (r.w.machine ?? null) === m);
      const repair = this.reconnecting[m];
      const machine = this.machines.find(k => k.name === m) ?? repair?.machine;
      const connected = !m || machine?.state === "connected";
      const rebuilt = this.rebuilt(machine) || !!repair;
      // Another computer than the shown one: only the focused Space, if it is there.
      const away = this.away(m);
      if (away) return mine.flatMap(draw);
      const folded = !single && this.folded.has(m);
      // Built where they show, so their rows are noted in order (follow).
      const head = () => this.fixed(h_flex(), `machine-${m ?? "local"}`, 26).flex_none().px(collapsed ? 2 : 8).gap(7).items_center().text_size(11).text_color(t.dim)
        .cursor_pointer().hover(s => s.bg(t.hover))
        .on_click((_e, cx) => {
          if (single) return;
          folded ? this.folded.delete(m) : this.folded.add(m);
          this.saveFolds();
          cx.notify();
        })
        .child(svg(`mods/workspace-chrome/${m ? "server" : "monitor"}.svg`).size(13).flex_none())
        .when(!collapsed, el => el.child(div().flex_1().truncate().child(m ?? "This computer"))
          .when(!connected && !rebuilt, el => el.child(div().flex_none().child((machine?.state ?? "asleep").replace(/_/g, " "))))
          .when(rebuilt, el => el.child(h_flex().flex_none().gap(3).items_center()
            .child(div().max_w(140).truncate().child(repair?.error || "rebuilt \u00b7"))
            .child(div().id(`machine-connect-${m}`).text_color(repair?.error ? t.blocked : t.muted)
              .hover(s => s.text_color(t.foreground))
              .tooltip(repair?.error || "This machine was rebuilt or replaced. Click to connect to the new one.")
              .on_click((_e, cx) => { cx.stop_propagation(); this.reconnect(machine, cx); })
              .child(repair?.busy ? "Connecting\u2026" : "Connect"))))
          .when(connected, el => el.child(div().id(`machine-add-${m ?? "local"}`).flex_none().px(4).rounded(4).hover(s => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => { cx.stop_propagation(); run("space.new", { machine: m ?? "" }); }).child("+")))
          .child(div().size(6).rounded(3).flex_none().bg(connected ? t.ansi2 : t.dim))
          .when(!single, el => el.child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11).flex_none())));
      const empty = () => this.fixed(h_flex(), `machine-new-${m ?? "local"}`, 28).flex_none().px(8).gap(7).items_center().rounded(7)
        .text_size(12).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
        .on_click(() => run("space.new", { machine: m ?? "" }))
        .child(svg("mods/workspace-chrome/plus.svg").size(12)).when(!collapsed, el => el.child(single ? "New space" : "New space there"));
      if (!collapsed && rebuilt) return [head()];
      // The shown computer needs no header unless it is away (asleep, needs a login).
      const top = single && connected ? [] : [head()];
      return [...top, ...(folded ? [] : mine.length ? mine.flatMap(draw) : [loading(m) ? loadingRow(m) : empty()])];
    });
  }

  // The computer spaces-env shows: a name, null for this one; undefined before
  // spaces-env keeps one.
  viewing() {
    const env = shared("spaces-env");
    return env && "machine" in env ? env.machine ?? null : undefined;
  }

  // Bottom right: which computer the sidebar shows, once there is another one.
  // Click: the next connected one (C-a ').
  computerLabel(t, collapsed) {
    const m = this.viewing();
    if (m === undefined || (!this.machines.length && !spaces().some((s) => s.machine))) return null;
    const connected = !m || this.machines.find((k) => k.name === m)?.state === "connected";
    return h_flex().id("computer").h(20).flex_none().px(10).mb(4).gap(4).items_center()
      .when(!collapsed, (el) => el.justify_end()).when(collapsed, (el) => el.justify_center())
      .text_size(9.5).text_color(t.dim).cursor_pointer().hover((s) => s.text_color(t.foreground))
      .tooltip(`Showing ${m ?? "this computer"}. Switch computer (C-a ')`)
      .on_click(() => run("spaces-env.machine"))
      .child(svg(`mods/workspace-chrome/${m ? "server" : "monitor"}.svg`).size(10).flex_none())
      .when(!collapsed, (el) => el.child(div().truncate().child(m ?? "This computer")))
      .when(!connected, (el) => el.child(div().size(6).rounded(3).flex_none().bg(t.dim)));
  }

  // The row's right end: "\u21912 \u21931 dotfiles \u00b7 main" (gitWhere), so every branch
  // lines up at the right edge with ahead/behind just left of it. Short of room,
  // the repository truncates first, so the branch stays readable.
  gitTail(g, tree, name, t, pr) {
    const { repo, branch } = gitWhere(g, { tree, name, pr });
    return h_flex()
      .flex_1()
      .min_w(0)
      .gap(5)
      .justify_end()
      .items_center()
      .text_size(11.5)
      .text_color(t.dim)
      .when(g.ahead > 0, (el) => el.child(div().flex_none().text_color(t.ansi2).child(`\u2191${g.ahead}`)))
      .when(g.behind > 0, (el) => el.child(div().flex_none().text_color(t.ansi1).child(`\u2193${g.behind}`)))
      .when(Boolean(repo), (el) => el.child(div().min_w(0).flex_shrink(100).truncate().child(repo)))
      .when(Boolean(repo && branch), (el) => el.child(div().flex_none().child("\u00b7")))
      .when(Boolean(branch), (el) => el.child(div().min_w(0).truncate().child(branch)));
  }

  // A conversation's dot: the next-agent ledger's, else the app's own status.
  dotOf(a) {
    return (shared("next-agent.dots") ?? {})[a.address] ?? fallbackDot(a.status);
  }

  // A dot; one that changed (`key`: its row) fades in.
  mark(t, d, key) {
    const id = `mark-${key}-${d}`;
    const el = div().id(id).w(12).flex_none().text_size(11).font_family(MARK_FONT).text_color(t[TONE[d]] ?? t.dim)
      .opacity(this.isNew(id) ? 0 : 1).transition("opacity", FADE);
    return d === "working" ? el.frames(SPIN, 180) : el.child(GLYPH[d]);
  }

  // Whether `key` is new: drawn by this render but not the last. Nothing is new
  // on the first render: the sidebar just appears.
  isNew(key) {
    this.drawn.add(key);
    const fresh = this.before !== null && !this.before.has(key);
    if (fresh) this.fresh = true;
    return fresh;
  }

  // `el` as a row `height` px tall that slides open and shut: shut (no height,
  // transparent) while `open` is false and on the render that first draws it.
  // While the tree's rows are built, notes the height it opens to (follow).
  grow(el, key, height, open) {
    const shown = !this.isNew(key) && open;
    this.heights?.push({ key, height: open ? height : 0 });
    return el.id(key).h(shown ? height : 0).opacity(shown ? 1 : 0).overflow_hidden()
      .transition("height", SLIDE).transition("opacity", SLIDE);
  }

  // `row`, `height` px tall with `gap` px above it, in a slot that slides open
  // and shut (grow). A list's own gap would stay around a shut row, so a
  // folded section would still take `gap` px for each row it hides.
  spaced(row, key, height, open, gap = 3) {
    return this.grow(v_flex(), key, height + gap, open).flex_none().child(row.flex_none().mt(gap).h(height));
  }

  // `el` as a row `height` px tall that never slides, noted as grow's are.
  fixed(el, key, height) {
    this.heights?.push({ key, height });
    return el.id(key).h(height);
  }

  // Scrolls the list to the focused pane's row when focus moves: a click in
  // the top band, C-a u, the picker, a click in a pane. Only as far as shows
  // the row; none when it already shows. A shell, or a conversation in a
  // folded Space, shows its Space's row. The list can scroll only to one of
  // its own children, and a row sits inside its Space's card, so the child it
  // scrolls to is an invisible marker over the row (revealSpan), drawn after
  // the `index` rows before it.
  // The rows can move after the jump: going to the other environment's Space,
  // spaces-env switches environments a moment later and its Spaces replace
  // these. So it asks on every render until you scroll the list yourself
  // (unfollow) or focus moves again. A scroll asked for in a frame that drew
  // no list (the drawer sliding out) is lost, so while the row does not show
  // (spanShows) it draws again a frame later, FOLLOW_TRIES times at most.
  follow(index, cx) {
    const f = focused();
    if (!f?.space) return null;
    const at = `${f.space}|${f.pane ?? f.terminal ?? ""}`;
    const agent = (this.agentList ?? []).find((a) => (f.pane && a.pane === f.pane) || (f.terminal && a.address === f.terminal));
    const span = revealSpan(this.heights, [agent && `conv-${agent.address}`, f.pane && `edit-${f.pane}`, `space-${f.space}`]);
    if (!span) return null;
    if (at !== this.followed) {
      this.followed = at;
      this.following = true;
      this.misses = 0;
    }
    if (this.following) {
      this.scroll.scroll_to_item(index);
      let shows = false;
      try {
        shows = spanShows(span, this.scroll.offset().y, this.scroll.viewport_size().height);
      } catch { /* not laid out yet */ }
      if (shows) {
        this.misses = 0;
      } else if (this.misses < FOLLOW_TRIES) {
        this.misses += 1;
        cx?.timer.after(FRAME, (cx) => cx.notify());
      }
    }
    return div().absolute().left(0).top(span.top).w(1).h(span.height);
  }

  // You scrolled the list: it stays where you put it until focus moves (follow).
  unfollow() {
    this.following = false;
  }

  // A highlight that fades in and out rather than switching: the first child of
  // a row, filling it behind the rest.
  tint(key, color, on, radius = 8) {
    return div().id(key).absolute().top(0).left(0).size_full().rounded(radius).bg(color)
      .opacity(on ? 1 : 0).transition("opacity", FADE);
  }

  // The conversations the sidebar lists: every agent but unstarted ones.
  listed() {
    const labels = new Map((this.terminalList ?? terminals()).map((x) => [x.address, x.labels]));
    return agents().filter((a) => !unstarted(labels.get(a.address), this.dotOf(a)));
  }

  agentsOf(w) {
    return (this.agentList ?? this.listed()).filter((a) => a.space === w.id);
  }

  // A Space's conversations in the order its rows are drawn (byTab, tuck),
  // without a folded fan-out's workers in tabs of their coordinator's Space.
  drawnAgents(w) {
    const ps = this.paneList ?? panes();
    const rows = byTab(this.agentsOf(w).map((a) => ({ tab: a.tab, pane: a.pane, agent: a })), (w.tabs ?? []).map((x) => x.id), ps.map((p) => p.pane));
    return tuck(rows, this.tucked, this.fans).filter((x) => !x.worker?.hidden).map((x) => x.agent);
  }

  // A Space's Neovim panes, in tab and pane order.
  editorsOf(w) {
    const tabs = new Set((w.tabs ?? []).map((x) => x.id));
    return (this.paneList ?? panes()).filter((p) => tabs.has(p.tab) && isEditor(p));
  }

  // Due and running conversations across `shown` (including folded repositories
  // and folded Spaces), while stamping state-change times across every listed agent
  // so toggling Personal/Work keeps ages intact.
  activity(shown, opts = {}) {
    this.since ??= {};
    this.prs ??= {};
    const list = opts.agents ?? this.agentList ?? this.listed();
    const ps = opts.panes ?? this.paneList ?? panes();
    const all = opts.terminals ?? this.terminalList ?? terminals();
    const dots = opts.dots ?? shared("next-agent.dots") ?? {};
    const now = opts.now ?? Date.now();
    const dotFor = (a) => dots[a.address] ?? fallbackDot(a.status);
    const paneOf = new Map(ps.map((p) => [p.pane, p]));
    const termOf = new Map(all.map((x) => [x.address, x]));
    const tabs = new Map();
    for (const s of opts.spaces ?? spaces()) for (const tab of s.tabs ?? []) tabs.set(tab.id, tab);
    for (const r of shown) for (const tab of r.w.tabs ?? []) if (!tabs.has(tab.id)) tabs.set(tab.id, tab);
    const tabAgents = new Map();
    const tabWorking = new Map();
    for (const a of list) {
      tabAgents.set(a.tab, (tabAgents.get(a.tab) ?? 0) + 1);
      if (dotFor(a) === "working") tabWorking.set(a.tab, (tabWorking.get(a.tab) ?? 0) + 1);
    }
    const observations = list.map((a) => {
      const d = dotFor(a);
      const tab = tabs.get(a.tab);
      const seedAt = d === "working"
        ? (tabWorking.get(a.tab) === 1 ? tab?.working_since ?? null : null)
        : (d === "blocked" || d === "review") && tabAgents.get(a.tab) === 1 ? tab?.changed_at ?? null : null;
      return { address: a.address, dot: d, created: termOf.get(a.address)?.created_ms ?? null, seedAt };
    });
    const live = new Set(all.filter((x) => x.state === "live").map((x) => x.address));
    const nextSince = trackSince(this.since, observations, now, live);
    if (!same(nextSince, this.since)) {
      this.since = nextSince;
      setShared("spaces-tree.since", nextSince);
    }
    const items = shown.flatMap(({ w, g, review, env }) => {
      const pr = g?.linked || review ? this.prs[w.id]?.pr ?? null : null;
      // A review reads as its repository and pull request, like a worktree's.
      if (review) g = { linked: true, name: g?.name ?? reviewRef(review)?.repo ?? "", branch: null };
      const tabCount = (w.tabs ?? []).length;
      return list
        .filter((a) => a.space === w.id && paneOf.has(a.pane))
        .map((a) => {
          const d = dotFor(a);
          const pane = paneOf.get(a.pane);
          const term = termOf.get(a.address);
          const tab = (w.tabs ?? []).find((x) => x.id === a.tab);
          const { text, strong } = conversationTitle({
            summary: term?.labels?.task_summary, pending: term?.labels?.task_summary_pending === "1",
            title: a.title, address: a.address, cwd: pane?.cwd, spaceName: w.name, tabName: tab?.name, tabNamed: tab?.named, program: a.program?.name,
          });
          const since = this.since[a.address]?.at ?? now;
          // The conversation's own pull request (pr-strip) before its worktree's; a review keeps the one it reviews.
          const own = review ? null : conversationPr(conversationPrs(term?.labels));
          return {
            address: a.address,
            pane: a.pane,
            dot: d,
            title: text,
            strong,
            where: activityWhere({ spaceName: w.name, git: g, pr: own ? { ...own.pr, ref: own.ref } : pr, tabName: tab?.name ?? "", tabNamed: Boolean(tab?.named), tabCount, machine: w.machine ?? null }),
            env: env ?? null,
            since,
            age: formatAge(now - since),
            focused: Boolean(a.focused),
          };
        });
    });
    return activityGroups(items);
  }

  toggleActivity(section, cx) {
    this.foldedActivity ??= new Set();
    this.foldedActivity.has(section) ? this.foldedActivity.delete(section) : this.foldedActivity.add(section);
    this.saveFolds();
    cx.notify();
  }

  activityRow(item, section, open, t) {
    const blocked = item.dot === "blocked";
    const key = `${section}-${item.address}`;
    const dot = blocked
      ? div().id(`act-mark-${key}-blocked`).w(12).flex_none().text_size(11).font_family(MARK_FONT).text_color(t.blocked)
        .loop("opacity", { from: 0.35, to: 1, period: 1200 }).child(GLYPH.blocked)
      : this.mark(t, item.dot, `act-${key}`);
    const row = v_flex()
      .id(`act-item-${key}`)
      .relative()
      .px(10)
      .gap(2)
      .justify_center()
      .rounded(8)
      .cursor_pointer()
      .when(blocked && !item.focused, (el) => el.bg(fade(t.blocked, "14")).border(1).border_color(fade(t.blocked, "45")))
      .child(this.tint(`act-tint-${key}`, t.selected, item.focused, 8))
      .when(!item.focused, (el) => el.hover((s) => s.bg(blocked ? fade(t.blocked, "24") : t.hover)))
      .on_click(() => run("pane.focus", { pane: item.pane }))
      .child(
        h_flex()
          .min_w(0)
          .gap(7)
          .items_center()
          .child(dot)
          .child(div().flex_1().min_w(0).truncate().text_size(12.2).font_medium()
            .text_color(item.strong || blocked || item.dot === "review" || item.dot === "saved" ? t.foreground : t.muted).child(item.title))
          // The other environment's, tagged as in the conversation picker.
          .when(Boolean(item.env), (el) => el.child(div().flex_none().px(5).rounded(5).border(1).border_color(t.border)
            .text_size(9.5).text_color(t.dim).child(item.env)))
          .child(div().flex_none().text_size(10.5).text_color(blocked ? t.blocked : t.dim)
            .when(blocked, (el) => el.font_semibold()).child(item.age)),
      )
      .when(Boolean(item.where), (el) => el.child(div().pl(19).min_w(0).truncate().text_size(10.5).text_color(t.dim).child(item.where)));
    return this.spaced(row, `act-row-${key}`, item.where ? 40 : 28, open);
  }

  // Four sections, each shown only when it has rows and folded by its
  // heading: Needs you (◆), To review (●), Saved (■), Running (◐).
  activityBand(model, t) {
    const { blocked, review, saved, running, counts } = model;
    this.foldedActivity ??= new Set();
    const sections = [
      { key: "blocked", items: blocked, icon: sym(GLYPH.blocked).w(11).text_color(t.blocked), label: "Needs you", count: counts.blocked, color: t.blocked },
      { key: "review", items: review, icon: sym(GLYPH.review).w(11).text_color(t.done), label: "To review", count: counts.review, color: t.done },
      { key: "saved", items: saved, icon: sym(GLYPH.saved).w(11).text_color(t.accent), label: "Saved", count: counts.saved, color: t.accent },
      { key: "running", items: running, icon: div().id("act-head-spin").w(11).flex_none().font_family(MARK_FONT).text_color(t.working).frames(SPIN, 180), label: "Running", count: counts.running, color: t.working },
    ].filter((s) => s.items.length);
    if (!sections.length) return null;
    const rowH = (item) => (item.where ? 40 : 28);
    let contentH = 18;
    const out = sections.flatMap((s, i) => {
      const folded = this.foldedActivity.has(s.key);
      // A 24-high heading (8 above it after the first), then each row and
      // the 3 above it (spaced).
      contentH += (i ? 8 : 0) + 24 + (folded ? 0 : s.items.reduce((sum, x) => sum + 3 + rowH(x), 0));
      return [
        h_flex()
          .id(`act-head-${s.key}`)
          .h(24)
          .flex_none()
          .when(i > 0, (el) => el.mt(8))
          .px(6)
          .gap(5)
          .items_center()
          .rounded(6)
          .text_size(11)
          .cursor_pointer()
          .hover((st) => st.bg(t.hover))
          .on_click((_e, cx) => this.toggleActivity(s.key, cx))
          .child(s.icon)
          .child(div().font_semibold().text_color(t.muted).child(s.label))
          .child(pill(s.count, s.color))
          .child(div().flex_1().h(1).bg(t.border))
          .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11).flex_none().text_color(t.dim)),
        ...s.items.map((item) => this.activityRow(item, s.key, !folded, t)),
      ];
    });
    const capped = contentH > 350;
    return v_flex()
      .id("activity-band")
      .flex_none()
      .px(10)
      .pt(8)
      .pb(10)
      .border_b(1)
      .border_color(t.border)
      .when(capped, (el) => el.h(350).overflow_y_scrollbar())
      .children(out);
  }

  // One review Space: its pull request (state icon, number and title, dimmed
  // once merged or closed), its repository and its most urgent conversation's dot.
  reviewRow(r, t, open) {
    const { w, g } = r;
    const pr = this.prs[w.id]?.pr ?? null;
    const finished = pr?.state === "merged" || pr?.state === "closed";
    const repo = g?.name ?? reviewRef(r.review)?.repo ?? "";
    const top = this.agentsOf(w).map((a) => this.dotOf(a)).reduce((m, d) => (m && RANK[m] >= RANK[d] ? m : d), null);
    if (open) this.pickOrder?.push(w.id);
    const card = v_flex().id(`review-card-${w.id}`).relative()
      .child(this.tint(`review-tint-${w.id}`, t.selected, w.active && open))
      .child(this.pickTint(`review-pick-${w.id}`, t, this.isPicked(w.id, open), "wash"))
      .child(h_flex().id(`review-row-${w.id}`).h(28)
        .relative()
        .px(8)
        .gap(9)
        .items_center()
        .rounded(8)
        .cursor_pointer()
        .when(!w.active, (el) => el.hover((s) => s.bg(t.hover)))
        .on_click((e, cx) => {
          this.clickSpace(w, e);
          cx.notify();
        })
        .on_mouse_down("right", (_e, cx) => {
          this.rightClick("spaces", w.id, () => this.menu(w));
          cx.notify();
        })
        .child(svg(pr && this.icons ? prIcon(pr.state) : "mods/workspace-chrome/branch.svg").size(13).flex_none()
          .text_color(pr ? t[PR_TONE[pr.state]] ?? t.dim : t.dim))
        .child(div().flex_1().min_w(0).truncate().text_color(finished ? t.dim : t.foreground)
          .child(pr ? `#${pr.number} ${pr.title}` : w.name))
        .when(Boolean(repo), (el) => el.child(div().flex_none().max_w(90).truncate().text_size(11.5).text_color(t.dim).child(repo)))
        .when(Boolean(top), (el) => el.child(this.mark(t, top, `review-${w.id}`))))
      .child(this.pickTint(`review-ring-${w.id}`, t, this.isPicked(w.id, open), "ring"));
    return this.spaced(card, `review-${w.id}`, 28, open);
  }

  // Review Spaces, pinned below the tree; the heading folds them.
  reviewsSection(reviews, t, collapsed) {
    if (!reviews.length) return null;
    if (collapsed) return v_flex().id("reviews").flex_none().py(4).border_t(1).border_color(t.border).children(reviews.map((r) => this.compact(r, t)));
    this.foldedActivity ??= new Set();
    const folded = this.foldedActivity.has("reviews");
    const head = h_flex()
      .id("reviews-head")
      .h(24)
      .flex_none()
      .px(6)
      .gap(5)
      .items_center()
      .rounded(6)
      .text_size(11)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .tooltip("Pull request reviews (C-a R starts one)")
      .on_click((_e, cx) => this.toggleActivity("reviews", cx))
      .child(div().font_semibold().text_color(t.muted).child("Reviews"))
      .child(pill(reviews.length, t.dim))
      .child(div().flex_1().h(1).bg(t.border))
      .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11).flex_none().text_color(t.dim));
    const contentH = 18 + 24 + (folded ? 0 : reviews.length * 31);
    return v_flex()
      .id("reviews")
      .flex_none()
      .px(10)
      .pt(8)
      .pb(10)
      .border_t(1)
      .border_color(t.border)
      .when(contentH > 220, (el) => el.h(220).overflow_y_scrollbar())
      .child(head)
      .children(reviews.map((r) => this.reviewRow(r, t, !folded)));
  }

  // A Space's conversations (and their helpers) and editors, tab by tab (byTab);
  // shut while folded, so folding slides them away.
  conversations(r, t) {
    const { w, hidden } = r;
    const open = !hidden && !this.foldedSpaces.has(w.id);
    const list = this.agentsOf(w);
    const editors = this.editorsOf(w);
    if (!list.length && !editors.length) return [];
    const ps = this.paneList ?? panes();
    const all = this.terminalList ?? terminals();
    const byAddress = new Map(all.map((x) => [x.address, x]));
    const indent = convIndent(r);
    const several = (w.tabs ?? []).length > 1;
    const here = focused()?.pane;
    // The pull request the Space's row already names (a worktree's branch).
    const spacePr = r.g?.linked ? this.prs?.[w.id]?.pr ?? null : null;
    const rows = tuck(byTab([
      ...list.map((a) => ({ tab: a.tab, pane: a.pane, agent: a })),
      ...editors.map((p) => ({ tab: p.tab, pane: p.pane, editor: p })),
    ], (w.tabs ?? []).map((x) => x.id), ps.map((p) => p.pane)), this.tucked, this.fans);
    return rows.flatMap(({ agent: a, editor, worker }) => {
      if (editor) return [this.editorRow(editor, w, { indent, several, open, here }, t)];
      const term = byAddress.get(a.address);
      const tab = (w.tabs ?? []).find((x) => x.id === a.tab);
      const pane = ps.find((p) => p.pane === a.pane);
      const { text, strong } = conversationTitle({
        summary: term?.labels?.task_summary, pending: term?.labels?.task_summary_pending === "1",
        title: a.title, address: a.address, cwd: pane?.cwd, spaceName: w.name, tabName: tab?.name, tabNamed: tab?.named, program: a.program?.name,
      });
      const d = this.dotOf(a);
      const fan = this.fans?.[a.address];
      // Its pull request, unless that is the only one and the Space's row names it.
      const own = conversationPr(conversationPrs(term?.labels));
      const badge = own && !(own.more === 0 && spacePr?.number === own.pr.number) ? own : null;
      // A worker in its coordinator's Space: one step in, with its line back.
      const inset = worker ? indent + 19 * worker.depth : indent;
      const shows = open && !worker?.hidden;
      if (shows) this.talkOrder?.push(a.address);
      const row = this.grow(h_flex(), `conv-${a.address}`, 24, shows)
        .flex_none()
        .relative()
        .pl(inset)
        .when(Boolean(worker) && shows, (el) => el.children(this.workerLines(inset - 13, 12, worker.last, t)))
        .pr(8)
        .gap(7)
        .items_center()
        .rounded(8)
        .text_size(12.5)
        .cursor_pointer()
        // Inside the active Space's card (already `selected`): one step stronger.
        .child(this.tint(`conv-tint-${a.address}`, t.input, a.focused))
        .child(this.pickTint(`conv-pick-${a.address}`, t, Boolean(this.pickSets?.conversations.has(a.address)) && shows))
        .when(!a.focused, (el) => el.hover((s) => s.bg(t.hover)))
        .on_click((e, cx) => {
          this.clickConversation(a, e);
          cx.notify();
        })
        .on_mouse_down("right", (_e, cx) => {
          this.rightClick("conversations", a.address, () => openOverlay({ mod: "menu", kind: "popup", width: 220, height: 260,
            props: { tab: "pane", target: { pane: a.pane, terminal: a.address } } }));
          cx.notify();
        })
        .child(this.mark(t, d, a.address))
        .child(div().flex_1().min_w(0).truncate().text_color(strong || d === "blocked" || d === "review" ? t.foreground : t.muted).child(text))
        .when(Boolean(badge), (el) => el.child(this.prBadge(a.address, badge, t)))
        .when(Boolean(fan), (el) => el.child(this.fanFold(a, fan, t)))
        .when(several && Boolean(tab), (el) => el.child(div().flex_none().max_w(70).truncate().text_size(11).text_color(t.dim).child(tab.name)));
      const kids = all.filter((k) => k.parent === a.address && k.state === "live");
      return [row, ...kids.map((k) => this.grow(h_flex(), `sub-${k.address}`, 22, shows)
        .flex_none()
        .pl(inset + 19)
        .pr(8)
        .gap(6)
        .items_center()
        .rounded(7)
        .text_size(12)
        .text_color(t.muted)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_click(() => run("terminal.peek", { terminal: k.address }))
        .child(this.mark(t, fallbackDot(k.status === "error" ? "blocked" : k.status === "done" ? "idle" : k.status), k.address))
        .child(div().flex_1().min_w(0).truncate().child(k.name || k.template || k.program?.name || k.address)))];
    });
  }

  // At a conversation row's end: its pull request's state icon and number, and
  // how many other open ones it has (conversationPr). Hover lists them all.
  prBadge(key, { pr, more, ref, tip }, t) {
    const state = pr.state ?? "open";
    return h_flex()
      .id(`conv-pr-${key}`)
      .flex_none()
      .gap(3)
      .items_center()
      .text_size(11)
      .text_color(t.dim)
      .tooltip(tip)
      .child(svg(this.icons ? prIcon(state) : "mods/workspace-chrome/branch.svg").size(11).flex_none()
        .text_color(pr.state ? t[PR_TONE[state]] ?? t.dim : t.dim))
      .child(div().max_w(96).truncate().child(ref))
      .when(more > 0, (el) => el.child(div().flex_none().child(`+${more}`)));
  }

  // On a coordinator's row: how many workers it has, and a chevron that opens
  // its fan-out (every worker) or shuts it (only those that need me).
  fanFold(a, fan, t) {
    const open = Boolean(this.openFanouts?.has(a.address));
    return h_flex()
      .id(`fan-fold-${a.address}`)
      .flex_none()
      .h(18)
      .px(4)
      .gap(3)
      .items_center()
      .rounded(4)
      .text_size(11)
      .text_color(t.dim)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(open ? "Show only the workers that need you" : `Show all ${fan.workers} worker${fan.workers === 1 ? "" : "s"}`)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.openFanouts ??= new Set();
        open ? this.openFanouts.delete(a.address) : this.openFanouts.add(a.address);
        this.saveFolds();
        cx.notify();
      })
      .child(String(fan.workers))
      .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11));
  }

  // A worker's guide back to its coordinator: a line down from under the
  // coordinator's dot (to the middle of the last worker's row) and a tick
  // across to the worker's icon. Workers follow the coordinator's whole Space,
  // so another conversation listed below the coordinator sits above the line.
  fanLines(r, t) {
    return this.workerLines(r.fanout.icon - 13, rowHeight({ tree: true }) / 2, r.fanout.last, t);
  }

  // The line at `x` and the tick at `mid` px down; the last worker's line stops at the tick.
  workerLines(x, mid, last, t) {
    const color = fade(t.dim, "66");
    return [
      div().absolute().left(x).top(0).w(1).bg(color)
        .when(last, (el) => el.h(mid)).when(!last, (el) => el.bottom(0)),
      div().absolute().left(x).top(mid).h(1).w(8).bg(color),
    ];
  }

  // A Neovim pane among its Space's conversations: the logo instead of a dot,
  // the name in the terminal font. Click: go there.
  editorRow(p, w, { indent, several, open, here }, t) {
    const tab = (w.tabs ?? []).find((x) => x.id === p.tab);
    const text = editorTitle({ title: p.title, address: p.terminal, name: p.name, tabName: tab?.name, tabNamed: tab?.named, cwd: p.cwd });
    const on = p.pane === here;
    return this.grow(h_flex(), `edit-${p.pane}`, 24, open)
      .flex_none()
      .relative()
      .pl(indent)
      .pr(8)
      .gap(7)
      .items_center()
      .rounded(8)
      .cursor_pointer()
      .child(this.tint(`edit-tint-${p.pane}`, t.input, on))
      .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
      .on_click(() => run("pane.focus", { pane: p.pane }))
      .child(h_flex().w(12).flex_none().justify_center().child(editorLogo(p, 11, t)))
      .child(div().flex_1().min_w(0).truncate().font_family(monoFont()).text_size(11.5).text_color(on ? t.foreground : t.muted).child(text))
      .when(several && Boolean(tab), (el) => el.child(div().flex_none().max_w(70).truncate().text_size(11).text_color(t.dim).child(tab.name)));
  }

  // After a Space's name: its conversations' counts (click: fold them).
  counts(w, t) {
    // Not a folded fan-out's workers in its coordinator's Space (tuck).
    const list = this.drawnAgents(w);
    const editors = this.editorsOf(w).length;
    if (!list.length && !editors) return null;
    const dots = list.map((a) => this.dotOf(a));
    const folded = this.foldedSpaces.has(w.id);
    const blocked = dots.filter((d) => d === "blocked").length;
    const review = dots.filter((d) => d === "review").length;
    const saved = dots.filter((d) => d === "saved").length;
    const top = dots.reduce((m, d) => (RANK[d] > RANK[m] ? d : m), "idle");
    return h_flex()
      .id(`fold-${w.id}`)
      .flex_none()
      .h(18)
      .px(4)
      .gap(4)
      .items_center()
      .rounded(4)
      .text_size(11)
      .text_color(t.dim)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(folded ? "Show conversations" : "Hide conversations")
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        folded ? this.foldedSpaces.delete(w.id) : this.foldedSpaces.add(w.id);
        this.saveFolds();
        cx.notify();
      })
      .when(blocked > 0, (el) => el.child(tally(GLYPH.blocked, blocked, t.blocked)))
      .when(review > 0, (el) => el.child(tally(GLYPH.review, review, t.done)))
      .when(saved > 0, (el) => el.child(tally(GLYPH.saved, saved, t.accent)))
      .when(folded && !blocked && !review && !saved && list.length > 0, (el) => el.child(tally(GLYPH[top], list.length, t[TONE[top]])))
      // Folded editors: the logo and how many.
      .when(folded && editors > 0, (el) => el.child(h_flex().flex_none().gap(2).items_center().text_color(t.ansi2)
        .child(editorLogo(null, 10, t)).child(String(editors))));
  }

  // A repository's fold chevron, on its main checkout's row.
  repoFold(r, t) {
    const repo = r.g?.repo;
    const folded = this.foldedRepos.has(repo);
    return div()
      .id(`repo-fold-${r.w.id}`)
      .flex_none()
      .p(2)
      .rounded(4)
      .text_color(t.dim)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(folded ? `Show ${r.kids} worktree${r.kids === 1 ? "" : "s"}` : "Hide worktrees")
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        folded ? this.foldedRepos.delete(repo) : this.foldedRepos.add(repo);
        this.saveFolds();
        cx.notify();
      })
      .child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(11));
  }

  // A Space's row. Its highlight is its card's (grouped).
  row(r, t) {
    const { w, i, g, tree } = r;
    const on = w.active;
    const pr = g?.linked ? this.prs[w.id]?.pr : null;
    const name = pr ? `#${pr.number} ${pr.title}` : w.name;
    const fan = r.fanout;
    if (!r.hidden) this.pickOrder?.push(w.id);
    return this.grow(v_flex(), `space-${w.id}`, rowHeight({ tree: tree || fan }), !r.hidden)
      .relative()
      .px(8)
      .flex_none()
      .justify_center()
      .rounded(8)
      .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
      .when(this.pressed === i && this.over !== i, (el) => el.opacity(0.5))
      .when(this.pressed !== null && this.over === i && this.pressed !== i, (el) => el.child(
        div().absolute().left(0).right(0).h(2).bg(t.accent)
          .when(this.pressed < i, line => line.bottom(0))
          .when(this.pressed > i, line => line.top(0)),
      ))
      .on_mouse_down("left", () => {
        this.pressed = i;
        this.over = i;
      })
      .on_mouse_move((_e, cx) => {
        const source = spaces()[this.pressed];
        const over = source && (source.machine ?? null) === (w.machine ?? null) ? i : null;
        if (this.pressed !== null && this.over !== over) {
          this.over = over;
          cx.notify();
        }
      })
      .on_mouse_up("left", (e, cx) => {
        const from = this.pressed;
        const over = this.over;
        this.pressed = null;
        this.over = null;
        if (from !== null && over === i && from !== i) run("space.move", { id: spaces()[from].id, index: i + 1 });
        else if (from === i) this.clickSpace(w, e);
        cx.notify();
      })
      .on_mouse_down("right", (_e, cx) => {
        this.rightClick("spaces", w.id, () => this.menu(w));
        cx.notify();
      })
      .child(
        h_flex()
          .gap(9)
          .items_center()
          .when(Boolean(tree || fan), el => el.pl(fan ? fan.icon - 8 : 14).child(pr
            ? svg(this.icons ? prIcon(pr.state) : "mods/workspace-chrome/branch.svg").size(13).flex_none().text_color(t[PR_TONE[pr.state]] ?? t.dim)
            : svg("mods/workspace-chrome/branch.svg").size(13).text_color(t.dim)))
          .child(div().flex_shrink(0).max_w(pr ? 170 : 150).truncate().font_semibold().text_color(t.foreground).child(name))
          .when(r.kids > 0, (el) => el.child(this.repoFold(r, t)))
          .when(Boolean(this.counts(w, t)), (el) => el.child(this.counts(w, t)))
          .child(g ? this.gitTail(g, fan ? fan.sameRepo : tree, w.name, t, pr) : div().flex_1()),
      );
  }

  // The list's scrollbar: a 3 px thumb over its right edge, faint, fading in
  // while the pointer is on the list. The app's own bar is wider and takes its
  // look from the theme alone. The thumb only shows where you are: scroll with
  // the trackpad or wheel.
  thumb(t) {
    let at = null;
    try {
      at = thumbGeometry(this.scroll.viewport_size().height, this.scroll.content_size().height, this.scroll.offset().y);
    } catch { /* not laid out yet, or outside the app */ }
    return div().id("tree-thumb").absolute().right(2).top(at?.top ?? 0).w(3).h(at?.height ?? 0).rounded(2)
      .bg(fade(t.dim, "80")).opacity(this.overList && at ? 1 : 0).transition("opacity", FADE);
  }

  compact({ w, i, hidden }, t) {
    const dots = this.agentsOf(w).map((a) => this.dotOf(a));
    const top = dots.reduce((m, d) => (RANK[d] > RANK[m] ? d : m), null);
    return this.grow(h_flex(), `space-${w.id}`, 26, !hidden)
      .flex_none()
      .justify_center()
      .gap(4)
      .when(w.active, (el) => el.bg(t.raised))
      .hover((s) => s.bg(t.hover))
      .on_click(() => run("space.select", { id: w.id }))
      .child(div().text_color(w.active ? t.foreground : t.muted).child(String(i + 1)))
      .child(top === "blocked" || top === "review" || top === "saved"
        ? sym(GLYPH[top]).text_color(t[TONE[top]])
        : div().text_color(t.dim).child("\u00b7"));
  }

  render(cx) {
    // Resting (see Drawer): nothing, which hides the drawer's float.
    if (!this.isLive()) {
      this.drawn = null;
      return div();
    }
    const floating = placement() !== null;
    this.adoptShared();
    const t = ink(theme());
    // The drawer is always the full sidebar, whatever the panel's width.
    const collapsed = !floating && narrow();
    // What this render draws, against the last (isNew).
    this.before = this.drawn ?? null;
    this.drawn = new Set();
    this.fresh = false;
    const palette = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];
    const sp = spaces();
    const ids = new Set(sp.map(p => p.id));
    const kept = Object.fromEntries(Object.entries(shared("space.colors") ?? {}).filter(([id]) => ids.has(id)));
    let changed = Object.keys(kept).length !== Object.keys(shared("space.colors") ?? {}).length;
    for (const p of sp) {
      if (kept[p.id] || p.name === "~") continue;
      const uses = c => Object.values(kept).filter(v => v === c).length;
      kept[p.id] = palette.reduce((best, c) => uses(c) < uses(best) ? c : best);
      changed = true;
    }
    if (changed) setShared("space.colors", kept);

    // One read of each live list per render.
    this.terminalList = terminals();
    this.agentList = this.listed();
    this.paneList = panes();
    const { full, shown, reviews, band: everywhere } = this.ordered();
    const order = full.map((r) => r.w.id);
    if (!same(order, shared("spaces-tree.order"))) setShared("spaces-tree.order", order);
    const fanout = fanWorkers(this.agentList, Object.fromEntries(this.terminalList.map((x) => [x.address, x.labels ?? {}])), this.fanStates ?? {});
    if (!same(fanout, shared("spaces-tree.fanout") ?? {})) setShared("spaces-tree.fanout", fanout);
    // Every conversation of the shown Spaces, folded or not, in tree order
    // (not those of a folded repository's worktrees), then the reviews'.
    const conversations = [...shown.filter((r) => !r.hidden), ...reviews]
      .flatMap((r) => this.drawnAgents(r.w).map((a) => a.address));
    setAgentOrder(conversations);
    if (!same(conversations, shared("spaces-tree.agents"))) setShared("spaces-tree.agents", conversations);

    const env = shared("spaces-env")?.active;
    const heading = env ? env[0].toUpperCase() + env.slice(1) : "Spaces";
    // The band covers every computer and both environments, so the hidden
    // ones' alerts still show.
    const act = this.activity(everywhere);
    this.hasActivity = act.blocked.length > 0 || act.review.length > 0 || act.saved.length > 0 || act.running.length > 0;
    const summary = activitySummary(act);
    if (!same(summary, shared("spaces-tree.activity"))) setShared("spaces-tree.activity", summary);
    // The drawer, shut: nothing, which hides the float. The order and ages
    // above are kept up all the same.
    const drawer = floating ? drawerSize(layout(), viewport(), settings()?.zoom) : null;
    if (drawer) this.drawerWidth = drawer.width;
    if (drawer && !this.drawerOn) {
      this.drawn = null;
      return div();
    }
    const band = collapsed ? null : this.activityBand(act, t);
    // Every row of the list with its height, in order, as it is built (follow).
    this.heights = [];
    // The Space (and review) and conversation rows drawn, in order, as they
    // are built (pickClick), and the picks they are drawn with.
    this.pickOrder = [];
    this.talkOrder = [];
    this.pickSets = { spaces: this.picksOf("spaces"), conversations: this.picksOf("conversations") };
    const rows = this.grouped(t, collapsed, shown);
    const marker = this.follow(rows.length, cx);
    this.heights = null;
    const reviewSection = this.reviewsSection(reviews, t, collapsed);
    // A picked row that is no longer drawn (folded, closed, the other
    // environment) is no longer picked.
    for (const kind of Object.keys(PICKED)) {
      const drawnRows = new Set(this.orderOf(kind));
      if ([...this.pickSets[kind]].some((id) => !drawnRows.has(id))) {
        const kept = this.pickList(kind);
        if (kept.length) this.setPicks(kind, kept, this.anchor);
        else if (this.pickSets[kind].size) setShared(PICKED[kind], []);
      }
    }
    const pickBar = collapsed ? null : this.pickBar(t);
    const computer = this.computerLabel(t, collapsed);
    // Rows drawn shut this time open on the next render.
    if (this.fresh && !this.opening) {
      this.opening = true;
      cx.timer.after(FRAME, (cx) => {
        this.opening = false;
        cx.notify();
      });
    }
    // No buttons in the heading: new Spaces are C-a s or Cmd+N.
    // Medium weight throughout; Space names and headings semibold.
    // The drawer sizes to its content, so it is given the panel's width and the
    // work area's height, and is opaque over the panes.
    const sidebar = v_flex().id("sidebar")
      .when(!drawer, (el) => el.size_full().bg(t.chrome))
      .when(Boolean(drawer), (el) => el.flex_none().w(drawer.width).h(drawer.height + 2 * FLOAT_PAD).py(FLOAT_PAD)
        .rounded(FLOAT_RADIUS).bg(opaque(t.chrome)))
      .min_h(0).text_size(13).font_family(SIDEBAR_FONT).font_medium()
      // A plain press here, or any left press outside, drops the picks (clickAway).
      .on_mouse_down("left", (e, cx) => { if (this.clickAway(e, false)) cx.notify(); })
      .on_mouse_down_out((e, cx) => { if (this.clickAway(e, true)) cx.notify(); })
      .when(Boolean(band), (el) => el.child(band))
      .child(h_flex().h(31).flex_none().pl(16).pr(10).items_center().text_size(11.5).text_color(t.dim)
        .when(!collapsed, el => el.child(heading)))
      // The list, and its thumb while the pointer is on it.
      .child(v_flex().id("tree").flex_1().min_h(0).relative()
        .on_hover((hovered, cx) => { this.overList = hovered; cx.notify(); })
        .child(v_flex().id("tree-scroll").flex_1().min_h(0).px(8).pb(14).overflow_y_scroll().track_scroll(this.scroll)
          .on_scroll_wheel((_e, cx) => { this.unfollow(); cx.notify(); })
          .on_mouse_up("left", (_e, cx) => { this.pressed = null; cx.notify(); })
          .children(rows)
          .when(Boolean(marker), (el) => el.child(marker)))
        .child(this.thumb(t)))
      .when(Boolean(reviewSection), (el) => el.child(reviewSection))
      .when(Boolean(pickBar), (el) => el.child(pickBar))
      .when(Boolean(computer), (el) => el.child(computer))
      .when(collapsed, (el) => el.child(h_flex().h(28).flex_none().items_center().justify_center()
        .child(div().id("unfold").text_size(13).text_color(t.dim).hover((s) => s.text_color(t.foreground)).on_click(toggleSidebar).child("\u00bb"))));
    if (!drawer) return sidebar;
    // The drawer slides by its width, its content held to the right edge so it
    // comes in from there. It stops its presses, so that pressing a row is not
    // taken as dragging the float away.
    return h_flex().id("drawer").flex_none().h(drawer.height + 2 * FLOAT_PAD).my(-FLOAT_PAD).w(this.drawerOut ? drawer.width : 0)
      .justify_end().overflow_hidden().transition("width", SLIDE)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .child(sidebar);
  }
}
