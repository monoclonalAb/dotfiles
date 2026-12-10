// Review mode's middle column: the open pull request. With props
// { part: "bar" } it is the layout's top bar instead: the strip that drags
// the window, with the pull request's tabs (Description, Files, Guide,
// Checks) as the eric layout's tab bar draws its tabs. With { part:
// "submit", event } it is the review form, a dialog review-nav opens.
// Review mode is the `review` layout (C-a p from `eric`, C-a p again goes
// back); docs/plans/active/2026-11-25-review-mode.md builds it step by step,
// and the Paper file "Review" (frames "E · Herdr look") is its design.
// It looks like the eric layout: this column is a pane card (review.json
// draws it) with an attention-pane header, and the bar is tab-bar's.
// review-nav shares the open pull request ("review-mode.open"), its snapshot
// ("review-mode.snapshot"), the picked file ("review-mode.file"), the tab
// ("review-mode.tab"), the snapshot's tour ("review-mode.tour") and the part
// of it shown ("review-mode.part"), and the review threads
// ("review-mode.threads"). This mod keeps the draft comments: their part of
// the pull request's state file, the drafts read from it
// ("review-mode.drafts") and what the comment panel shows
// ("review-mode.subject"). The diff comes from the snapshot, never from the
// branch as it is now, in pieces of at most 2000 lines (bin/review-analyse).

import { View, div, svg, uniform_list } from "gpui-kit";
import { h_flex, v_flex, TextView, Textarea, TextareaState } from "gpui-base";
import { appHome, checking, closeOverlay, exec, home, props, readTextFile, run, settings, setShared, shared, theme, writeTextFile } from "herdr";

// The sidebar's greys one step toward the text colour, so small text reads
// on the frosted glass (spaces-tree's `ink`, copied: a mod cannot import
// another's file).
export function mixHex(a, b, k) {
  const ok = (c) => /^#[0-9a-f]{6}$/i.test(c ?? "");
  if (!ok(a) || !ok(b)) return a;
  const at = (c, i) => parseInt(c.slice(1 + 2 * i, 3 + 2 * i), 16);
  return "#" + [0, 1, 2].map((i) => Math.round(at(a, i) + (at(b, i) - at(a, i)) * k).toString(16).padStart(2, "0")).join("");
}
export const ink = (t) => ({ ...t, muted: mixHex(t.muted, t.foreground, 0.5), dim: mixHex(t.dim, t.foreground, 0.5) });
const fade = (hex, alpha) => (/^#[0-9a-f]{6}$/i.test(hex ?? "") ? hex + alpha : hex);

// GitHub's pull request icons (Lucide), as review-nav and the sidebar draw
// them; written beside this file as hidden files, which svg() can load.
export const PR_ICONS = {
  open: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M13 6h3a2 2 0 0 1 2 2v7"/><path d="M6 9v12"/></svg>',
  draft: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M18 6V5"/><path d="M18 11v-1"/><path d="M6 9v12"/></svg>',
};
const prIcon = (draft) => `mods/review-page/.pr-${draft ? "draft" : "open"}.svg`;
// A write refused because another copy wrote first is fine once the file holds the icon.
async function writeIcons() {
  for (const [state, text] of Object.entries(PR_ICONS)) {
    const path = `${appHome()}/mods/review-page/.pr-${state}.svg`;
    const current = await readTextFile(path).catch(() => null);
    if (current === text) continue;
    try {
      await writeTextFile(path, text, current);
    } catch (e) {
      if (await readTextFile(path).catch(() => null) !== text) throw e;
    }
  }
}

const OPEN = "review-mode.open", SNAPSHOT = "review-mode.snapshot", FILE = "review-mode.file", VIEWED = "review-mode.viewed";
const TAB = "review-mode.tab", TOGGLE = "review-mode.toggle";
const TOUR = "review-mode.tour", PART = "review-mode.part", ASK = "review-mode.ask-tour";
const THREADS = "review-mode.threads", DRAFTS = "review-mode.drafts", SUBJECT = "review-mode.subject";
// The snapshot's findings (review-nav's), and the marks on them, which this
// mod keeps in the state file: { pr, marks: { <finding id>: "invalid" } }.
const FINDINGS = "review-mode.findings", MARKS = "review-mode.marks";
const SAVE_AFTER = 500; // ms without typing before a draft is saved
// Posting, which review-nav runs: what to post, and how it went.
const POST_ASK = "review-mode.post-ask", POSTED = "review-mode.posted";
export const EVENTS = [
  { event: "COMMENT", label: "Comment", sub: "Feedback without a verdict" },
  { event: "APPROVE", label: "Approve", sub: "It can be merged" },
  { event: "REQUEST_CHANGES", label: "Request changes", sub: "It needs changes before merging" },
];
const opId = () => `op-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

// What a draft posted to GitHub needs of it.
const sendable = (d) => ({ id: d.id, path: d.path, side: d.side, line: d.line, start_line: d.start_line ?? null, thread: d.thread ?? null, body: d.body });
const same = (a, b) => JSON.stringify(sendable(a)) === JSON.stringify(sendable(b));

// Whether a stopped post may be asked again as it was (Post again): after a
// lost answer, an error or a pending review elsewhere, which can clear. Not
// when a draft must go first (another post of it unsettled, its thread gone,
// nothing left to say), on your own pull request, a new target or a closed
// one; a new head has its own confirmation.
export const RETRYABLE = ["unknown", "error", "blocked"];
export const retryable = (posted) => RETRYABLE.includes(posted?.status);
const ROW = 20; // a diff line
const PIECE = 2000; // the most diff lines review-analyse gives at once
const PAD = 20; // the page's side margin

const mono = () => settings().font_family ?? "Maple Mono NF";
const green = (t) => t.ansi2 ?? t.done;

const STATE = {
  ready: ["Ready to merge", "green"], failing: ["CI failing", "blocked"], running: ["Checks running", "working"],
  conflicts: ["Conflicts", "blocked"], changes: ["Changes requested", "blocked"], review: ["Review required", "working"],
  draft: ["Draft", "dim"], blocked: ["Blocked", "working"], unknown: ["Unknown", "dim"],
};
const stateOf = (t, pr) => {
  if (pr.gone) return ["No longer listed", t.dim];
  const [label, tone] = STATE[pr.chip] ?? STATE.unknown;
  return [label, tone === "green" ? green(t) : t[tone]];
};
// The checks in one word and colour, for the Checks tab and its pill.
export function checksState(c) {
  if (!c?.total) return "none";
  if (c.state === "SUCCESS") return "passed";
  if (c.state === "FAILURE" || c.state === "ERROR") return "failing";
  if (c.state === "PENDING" || c.state === "EXPECTED") return "running";
  return "other";
}
const TAB_ICONS = { description: "file-text", files: "files", guide: "layers", checks: "circle-check" };

// The tabs and their counts: files from the snapshot once it is in, the
// tour's parts once it is written.
export function tabsFor(pr, snap, tour = null) {
  const files = snap?.status === "ready" ? (snap.changed_files ?? snap.files?.length ?? null) : (pr.files ?? null);
  return [
    { key: "description", label: "Description", count: null },
    { key: "files", label: "Files", count: files },
    { key: "guide", label: "Guide", count: tour?.status === "ready" ? tour.parts.length : null },
    { key: "checks", label: "Checks", count: pr.checks?.total || null },
  ];
}

// The open pull request's tour, if it is of the snapshot shown: { status:
// "off" | "loading" | "ready" | "fallback" | "error", ...review-analyse tour }.
export function tourOf(pr, snap) {
  const tour = shared(TOUR);
  return pr && snap?.status === "ready" && snap.pr === pr.url && tour?.pr === pr.url && tour.snapshot === snap.snapshot ? tour : null;
}

// The part of a ready tour shown ({ index, seen }), the first until one is
// picked.
export function partOf(tour) {
  const p = shared(PART);
  return p?.pr === tour.pr && p.snapshot === tour.snapshot && p.index < tour.parts.length ? p : { index: 0, seen: [] };
}

// Shows part `index`, counting it as seen.
export function showPart(tour, index) {
  const seen = partOf(tour).seen;
  setShared(PART, { pr: tour.pr, snapshot: tour.snapshot, index, seen: seen.includes(index) ? seen : [...seen, index] });
}

// "3 hours ago", as GitHub says it.
export function ago(iso, now = Date.now()) {
  const at = Date.parse(iso ?? "");
  if (Number.isNaN(at)) return null;
  const s = Math.max(0, (now - at) / 1000);
  const say = (n, unit) => `${n} ${unit}${n === 1 ? "" : "s"} ago`;
  if (s < 60) return "just now";
  if (s < 3600) return say(Math.floor(s / 60), "minute");
  if (s < 86400) return say(Math.floor(s / 3600), "hour");
  return say(Math.floor(s / 86400), "day");
}

// Asks review-nav, which keeps the state file, to tick or untick the file.
export function toggleViewed(file) {
  setShared(TOGGLE, { pr: file.pr, snapshot: file.snapshot, path: file.path, nonce: `${Date.now()}-${Math.random()}` });
}

// Unified diff lines (from the first hunk header on) with their kind and old
// and new line numbers.
export function numbered(lines) {
  let old = 0, now = 0;
  return lines.map((text) => {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
    if (hunk) {
      old = Number(hunk[1]);
      now = Number(hunk[2]);
      return { kind: "hunk", old: null, new: null, text };
    }
    if (text.startsWith("+")) return { kind: "add", old: null, new: now++, text };
    if (text.startsWith("-")) return { kind: "del", old: old++, new: null, text };
    if (text.startsWith("\\")) return { kind: "note", old: null, new: null, text };
    return { kind: "same", old: old++, new: now++, text };
  });
}

// The pull request's state file (docs/HERDR-APP.md, "State of a pull
// request's review"), as review-nav reads it (copied: a mod cannot import
// another's file). Drafts are this mod's part of it, per snapshot: { id,
// path, side ("RIGHT" for the new lines, "LEFT" for the old), line,
// start_line (null unless a range), thread (the one a reply answers, else
// null), body, updated }.
export const MAX_STATE = 1 << 20;
const PR_LINK = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)$/i;
const samePr = (a, b) => typeof a === "string" && a.toLowerCase() === b.toLowerCase();

// UTF-8 bytes of a string: the app's engine has no TextEncoder.
export function utf8Bytes(text) {
  let bytes = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0);
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}

export function statePath(home, link) {
  const [, owner, repo, number] = PR_LINK.exec(link) ?? [];
  if (!number) throw new Error(`not a pull request link: ${link}`);
  return `${home}/.local/state/herdr-review/${owner.toLowerCase()}/${repo.toLowerCase()}/${number}.json`;
}

function parseState(text) {
  try { return JSON.parse(text); } catch { return null; }
}

export function draftsIn(text, link, snapshot) {
  const state = text ? parseState(text) : null;
  if (!state || !samePr(state.pr, link)) return [];
  const drafts = state.snapshots?.[snapshot]?.drafts;
  return Array.isArray(drafts) ? drafts.filter((d) => typeof d?.id === "string" && typeof d.body === "string") : [];
}

// The file's text with one edit to a snapshot's drafts, everything else as
// it was: { put: draft } replaces the draft with its id, or adds it; { remove:
// id } drops it.
export function withDraft(text, link, snapshot, edit) {
  const state = text ? parseState(text) : { pr: link, snapshots: {} };
  if (!state || typeof state !== "object") throw new Error("the review's state file is not readable JSON");
  if (!samePr(state.pr, link)) throw new Error("the review's state file belongs to another pull request");
  const snapshots = { ...(state.snapshots ?? {}) };
  const drafts = draftsIn(text, link, snapshot);
  const at = drafts.findIndex((d) => d.id === (edit.put?.id ?? edit.remove));
  if (edit.put && at >= 0) drafts[at] = edit.put;
  else if (edit.put) drafts.push(edit.put);
  else if (at >= 0) drafts.splice(at, 1);
  snapshots[snapshot] = { ...(snapshots[snapshot] ?? {}), drafts };
  return JSON.stringify({ ...state, snapshots }, null, 1);
}

// Saves one edit: read, change, write only if nobody saved in between; if
// someone did (review-nav's Viewed ticks, or another view's drafts), read
// their save and re-apply just this edit. Resolves with the snapshot's
// drafts as saved. disk: { read(path), write(path, text, expected) }.
export async function saveDraft(disk, home, link, snapshot, edit) {
  const file = statePath(home, link);
  for (let attempt = 0; ; attempt++) {
    const before = await disk.read(file);
    const after = withDraft(before, link, snapshot, edit);
    if (utf8Bytes(after) > MAX_STATE) throw new Error("the review's state file would pass 1 MiB; draft not saved");
    try {
      await disk.write(file, after, before);
      return draftsIn(after, link, snapshot);
    } catch (e) {
      if (attempt >= 2) throw e;
    }
  }
}

// Marks on findings are the pull request's, not a snapshot's: a finding's id
// comes from its file, line text and title, so it outlives a push.
export function marksIn(text, link) {
  const state = text ? parseState(text) : null;
  return state && samePr(state.pr, link) && state.marks && typeof state.marks === "object" ? state.marks : {};
}

export function withMark(text, link, id, mark) {
  const state = text ? parseState(text) : { pr: link, snapshots: {} };
  if (!state || typeof state !== "object") throw new Error("the review's state file is not readable JSON");
  if (!samePr(state.pr, link)) throw new Error("the review's state file belongs to another pull request");
  const marks = { ...marksIn(text, link) };
  if (mark) marks[id] = mark;
  else delete marks[id];
  return JSON.stringify({ ...state, marks }, null, 1);
}

// Saves one mark as saveDraft saves a draft; resolves with the marks as saved.
export async function saveMark(disk, home, link, id, mark) {
  const file = statePath(home, link);
  for (let attempt = 0; ; attempt++) {
    const before = await disk.read(file);
    const after = withMark(before, link, id, mark);
    if (utf8Bytes(after) > MAX_STATE) throw new Error("the review's state file would pass 1 MiB; mark not saved");
    try {
      await disk.write(file, after, before);
      return marksIn(after, link);
    } catch (e) {
      if (attempt >= 2) throw e;
    }
  }
}

const sideKeys = (row) => (row.kind === "add" ? [`RIGHT:${row.new}`] : row.kind === "del" ? [`LEFT:${row.old}`]
  : row.kind === "same" ? [`RIGHT:${row.new}`, `LEFT:${row.old}`] : []);

// The diff's rows with this file's review threads, drafts and findings after
// the line each is on (its side and line, as GitHub counts them), a reply
// draft after its thread, and the threads not on the snapshot's lines (or
// whose thread is gone) and findings stale or on lines the diff doesn't
// show first. Each row also gets the
// number of its hunk: a range of lines stays in one.
export function withMarkers(rows, path, threads, drafts, findings = []) {
  const mine = (threads ?? []).filter((t) => t.path === path);
  const placed = new Map();
  const put = (key, markers) => placed.set(key, [...(placed.get(key) ?? []), ...markers]);
  const first = [];
  for (const t of mine) {
    const markers = [{ kind: "thread", thread: t }, ...(drafts ?? []).filter((d) => d.thread === t.id).map((draft) => ({ kind: "draft", draft }))];
    if (t.anchor) put(`${t.anchor.side}:${t.anchor.line}`, markers);
    else first.push(...markers);
  }
  for (const d of drafts ?? []) {
    if (d.path !== path || (d.thread && mine.some((t) => t.id === d.thread))) continue;
    if (d.thread) first.push({ kind: "draft", draft: d });
    else put(`${d.side}:${d.line}`, [{ kind: "draft", draft: d }]);
  }
  for (const f of findings ?? []) {
    if (f.path !== path) continue;
    if (f.status === "open" && f.in_diff !== false) put(`RIGHT:${f.line}`, [{ kind: "finding", finding: f }]);
    else first.push({ kind: "finding", finding: f });
  }
  const out = [...first];
  let hunk = -1;
  for (const row of rows) {
    if (row.kind === "hunk") hunk += 1;
    out.push({ ...row, hunk });
    for (const key of sideKeys(row)) {
      if (placed.has(key)) { out.push(...placed.get(key)); placed.delete(key); }
    }
  }
  return out;
}

// What the comment panel shows: lines of a file ({ kind: "line", pr,
// snapshot, path, side, line, start_line }) or a review thread ({ kind:
// "thread", pr, snapshot, path, thread }). One draft per lines, one reply
// draft per thread.
export const subjectKey = (s) => (s ? JSON.stringify([s.pr, s.snapshot, s.kind, s.path, s.side, s.line, s.start_line ?? null, s.thread ?? null, s.finding ?? null]) : null);

export function draftOf(subject, drafts) {
  if (!subject) return null;
  return (drafts ?? []).find((d) => (subject.kind === "thread" ? d.thread === subject.thread
    : !d.thread && d.path === subject.path && d.side === subject.side && d.line === subject.line && (d.start_line ?? null) === (subject.start_line ?? null))) ?? null;
}

// Whether a diff row is one of the subject's lines.
const covers = (subject, row, path) => subject?.kind === "line" && subject.path === path
  && sideKeys(row).some((key) => {
    const [side, n] = key.split(":");
    return side === subject.side && Number(n) <= subject.line && Number(n) >= (subject.start_line ?? subject.line);
  });

export default class ReviewPage extends View {
  init(_props, cx) {
    this.bar = props()?.part === "bar";
    this.form = props()?.part === "submit";
    this.diff = null; // { key, lines, more, loading, error, tooLarge }
    this.height = 0; // of the diff's box, which a uniform_list needs
    this.part = null; // the shown part's hunks: { key, rows, loading, error }
    this.guideHeight = 0;
    this.icons = false;
    if (this.form) {
      this.event = EVENTS.some((e) => e.event === props()?.event) ? props().event : "COMMENT";
      this.summary = TextareaState.new({ placeholder: "Leave a summary (optional)" });
      this.summary.set_auto_grow(4, 8);
      this.summary.on("change", (_e, cx) => cx.notify());
      this.summary.on("submit", (e, cx) => { if (e?.secondary) this.sendForm(cx); });
      this.summary.focus();
      return;
    }
    if (!this.bar) {
      // The comment box, bound to one subject's draft at a time (this.bound).
      this.text = TextareaState.new({ placeholder: "Leave a comment" });
      this.text.set_auto_grow(3, 10);
      this.text.on("change", (_e, cx) => this.typed(cx));
      this.text.on("blur", (_e, cx) => this.flush(cx));
      this.bound = null; // { key, draft }
      this.edits = 0;
      this.savedEdits = 0;
      // Back after a layout switch: the panel shows the same draft again.
      const subject = shared(SUBJECT), kept = shared(DRAFTS);
      if (subject && kept?.pr === subject.pr && kept.snapshot === subject.snapshot) this.bind(subject, kept.drafts);
    }
    if (this.bar || checking() || !cx) return;
    cx.spawn(async (cx) => {
      try {
        await writeIcons();
        this.icons = true;
      } catch { /* the branch icon stands in */ }
      cx.notify();
    });
  }

  // Loads the next piece of the shown file's diff.
  more(file, cx) {
    const key = `${file.snapshot}\n${file.path}`;
    if (this.diff?.key !== key) this.diff = { key, lines: [], more: true };
    if (this.diff.loading || !this.diff.more) return;
    const diff = this.diff;
    diff.loading = true;
    cx.spawn(async (cx) => {
      try {
        const r = await exec(`${home()}/.local/bin/review-analyse`, ["diff", file.pr, file.snapshot, "--from", String(diff.lines.length), "--", file.path], { timeout: 60000 });
        if (r.code !== 0) throw new Error((r.stderr || `review-analyse exited ${r.code}`).trim().replace(/^review-analyse: /, ""));
        const piece = JSON.parse(r.stdout);
        diff.lines = diff.lines.concat(piece.lines);
        diff.more = piece.more;
        diff.tooLarge = piece.too_large;
        diff.error = null;
      } catch (e) {
        diff.error = String(e?.message ?? e).split("\n")[0];
        diff.more = false;
      }
      diff.loading = false;
      cx.notify();
    });
  }

  // Loads the hunks of one part of the tour, each from the snapshot's diff
  // where the tour says it starts: a file row, then its lines.
  loadPart(tour, index, cx) {
    const part = { key: `${tour.pr}\n${tour.snapshot}\n${index}`, rows: [], loading: true, error: null };
    this.part = part;
    cx.spawn(async (cx) => {
      try {
        for (const hunk of tour.parts[index].hunks) {
          const r = await exec(`${home()}/.local/bin/review-analyse`, ["diff", tour.pr, tour.snapshot, "--from", String(hunk.start), "--lines", String(Math.min(hunk.count, PIECE)), "--", hunk.path], { timeout: 60000 });
          if (r.code !== 0) throw new Error((r.stderr || `review-analyse exited ${r.code}`).trim().replace(/^review-analyse: /, ""));
          const lines = JSON.parse(r.stdout).lines;
          part.rows.push({ kind: "file", old: null, new: null, text: hunk.path }, ...numbered(lines));
          if (hunk.count > lines.length) part.rows.push({ kind: "note", old: null, new: null, text: `\\ ${hunk.count - lines.length} more lines of this hunk in Files` });
        }
      } catch (e) {
        part.error = String(e?.message ?? e).split("\n")[0];
      }
      part.loading = false;
      cx.notify();
    });
  }

  // The snapshot's drafts, read from the state file into DRAFTS.
  loadDrafts(link, snapshot, cx) {
    this.loadingDrafts = `${link}\n${snapshot}`;
    cx.spawn(async (cx) => {
      const text = await readTextFile(statePath(home(), link)).catch(() => null);
      this.loadingDrafts = null;
      const drafts = draftsIn(text, link, snapshot);
      setShared(DRAFTS, { pr: link, snapshot, drafts });
      setShared(MARKS, { pr: link, marks: marksIn(text, link) });
      const subject = shared(SUBJECT);
      if (this.text && subject?.pr === link && subject.snapshot === snapshot && this.bound?.key !== subjectKey(subject)) this.bind(subject, drafts);
      cx.notify();
    });
  }

  // The snapshot's drafts read if they aren't yet, and posted ones tidied,
  // whatever the tab: the form and the checklist count on them.
  keepDrafts(link, snapshot, cx) {
    if (!this.draftsNow(link, snapshot)) {
      if (this.loadingDrafts !== `${link}\n${snapshot}`) this.loadDrafts(link, snapshot, cx);
    } else if (this.text) this.tidy(link, snapshot, cx);
  }

  draftsNow(link, snapshot) {
    const kept = shared(DRAFTS);
    return kept?.pr === link && kept.snapshot === snapshot ? kept.drafts : null;
  }

  // Opens the panel on a subject, with its draft in the box; `carry` keeps
  // the box and moves its draft there (a line made a range).
  select(subject, cx, carry = false) {
    if (this.bound?.key === subjectKey(subject)) {
      if (subjectKey(shared(SUBJECT)) !== this.bound.key) setShared(SUBJECT, subject);
      this.text.focus();
      cx.notify();
      return;
    }
    if (carry && this.bound) {
      setShared(SUBJECT, subject);
      this.bound.key = subjectKey(subject);
      this.edits += 1;
      this.flush(cx);
      cx.notify();
      return;
    }
    this.flush(cx);
    setShared(SUBJECT, subject);
    this.bind(subject, this.draftsNow(subject.pr, subject.snapshot) ?? []);
    if (subject.kind !== "finding") this.text.focus();
    cx.notify();
  }

  // Marks a finding invalid, or takes the mark off.
  toggleMark(link, id, cx) {
    const kept = shared(MARKS)?.pr === link ? shared(MARKS).marks : {};
    const mark = kept[id] === "invalid" ? null : "invalid";
    const next = { ...kept };
    if (mark) next[id] = mark;
    else delete next[id];
    setShared(MARKS, { pr: link, marks: next });
    const before = this.saving ?? Promise.resolve();
    let done;
    const saving = new Promise((resolve) => { done = resolve; });
    this.saving = saving;
    cx.spawn(async (cx) => {
      await before;
      try {
        const marks = await saveMark({ read: readTextFile, write: writeTextFile }, home(), link, id, mark);
        // Unless another pull request's marks are showing by now.
        if (this.saving === saving && shared(MARKS)?.pr === link) setShared(MARKS, { pr: link, marks });
        this.saveError = null;
      } catch (e) {
        this.saveError = String(e?.message ?? e).split("\n")[0];
        if (shared(MARKS)?.pr === link) setShared(MARKS, { pr: link, marks: kept });
      }
      done();
      if (this.saving === saving) this.saving = null;
      cx.notify();
    });
  }

  bind(subject, drafts) {
    const draft = draftOf(subject, drafts);
    this.bound = { key: subjectKey(subject), draft: draft?.id ?? null };
    this.binding = true;
    this.text.set_value(draft?.body ?? "");
    this.binding = false;
    this.edits = this.savedEdits = 0;
  }

  // Typing saves the draft once it pauses.
  typed(cx) {
    if (this.binding || !this.bound || this.bound.key !== subjectKey(shared(SUBJECT))) return;
    const edit = ++this.edits;
    cx.timer.after(SAVE_AFTER, (cx) => { if (this.edits === edit) this.flush(cx); });
  }

  // Saves the box's text as the subject's draft; an empty box removes it.
  flush(cx) {
    const subject = shared(SUBJECT);
    if (!this.bound || this.bound.key !== subjectKey(subject) || this.edits === this.savedEdits) return;
    this.savedEdits = this.edits;
    const body = this.text.value();
    let edit;
    if (!body.trim()) {
      if (!this.bound.draft) return;
      edit = { remove: this.bound.draft };
      this.bound.draft = null;
    } else {
      const id = this.bound.draft ?? `draft-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      this.bound.draft = id;
      edit = { put: {
        id, path: subject.path, side: subject.side ?? null, line: subject.line ?? null, start_line: subject.start_line ?? null,
        thread: subject.kind === "thread" ? subject.thread : null, body, updated: new Date().toISOString(),
      } };
    }
    // Shown at once, so the box finds it again before the save is back.
    const now = this.draftsNow(subject.pr, subject.snapshot) ?? [];
    setShared(DRAFTS, { pr: subject.pr, snapshot: subject.snapshot, drafts: draftsIn(withDraft(JSON.stringify({ pr: subject.pr, snapshots: { [subject.snapshot]: { drafts: now } } }), subject.pr, subject.snapshot, edit), subject.pr, subject.snapshot) });
    this.save(subject.pr, subject.snapshot, edit, cx);
  }

  // One save at a time, in order.
  save(link, snapshot, edit, cx) {
    const before = this.saving ?? Promise.resolve();
    let done;
    const saving = new Promise((resolve) => { done = resolve; });
    this.saving = saving;
    cx.spawn(async (cx) => {
      await before;
      try {
        const drafts = await saveDraft({ read: readTextFile, write: writeTextFile }, home(), link, snapshot, edit);
        // A later edit, already on screen, is still being saved.
        if (this.saving === saving) setShared(DRAFTS, { pr: link, snapshot, drafts });
        this.saveError = null;
      } catch (e) {
        this.saveError = String(e?.message ?? e).split("\n")[0];
        this.loadDrafts(link, snapshot, cx); // the file as it is, not as shown
      }
      done();
      if (this.saving === saving) this.saving = null;
      cx.notify();
    });
  }

  // Removes the shown draft.
  discard(cx) {
    const subject = shared(SUBJECT);
    if (!this.bound?.draft || !subject) return;
    this.save(subject.pr, subject.snapshot, { remove: this.bound.draft }, cx);
    this.bound.draft = null;
    this.binding = true;
    this.text.set_value("");
    this.binding = false;
    this.edits = this.savedEdits = 0;
    cx.notify();
  }

  closePanel(cx) {
    this.flush(cx);
    setShared(SUBJECT, null);
    cx.notify();
  }

  // A layout switch closes this view: the last words typed are saved first.
  async close(cx) {
    if (this.text) this.flush(cx);
    await this.saving;
  }

  // Posts the box's draft now, outside a review.
  commentNow(cx) {
    const subject = shared(SUBJECT);
    this.flush(cx);
    const draft = (this.draftsNow(subject?.pr, subject?.snapshot) ?? []).find((d) => d.id === this.bound?.draft);
    if (!subject || !draft || this.unsettled(draft)) return;
    setShared(POST_ASK, { pr: subject.pr, snapshot: subject.snapshot, op: opId(), kind: "comment", draft: sendable(draft), nonce: opId() });
    cx.notify();
  }

  // The draft's last Comment now, while it is going out or didn't finish:
  // then only Post again (the same post) may send it.
  unsettled(draft) {
    const posted = shared(POSTED);
    return posted?.kind === "comment" && posted.draft?.id === draft.id && posted.status !== "done" ? posted : null;
  }

  // Drafts a finished post took to GitHub leave the state file, once,
  // after this render (the box can't change during one).
  tidy(link, snapshot, cx) {
    const posted = shared(POSTED);
    if (posted?.status !== "done" || posted.pr !== link || posted.snapshot !== snapshot || posted.tidied || this.tidying === posted.op) return;
    this.tidying = posted.op;
    cx.timer.after(0, (cx) => this.tidyNow(posted, link, snapshot, cx));
  }

  // Only as they were sent: one edited meanwhile stays, with the edit.
  tidyNow(posted, link, snapshot, cx) {
    if (this.text) this.flush(cx); // words typed a moment ago count as an edit
    const sent = new Map([...(posted.drafts ?? []), ...(posted.draft ? [posted.draft] : [])].map((d) => [d.id, d]));
    const now = this.draftsNow(link, snapshot) ?? [];
    const gone = new Set((posted.posted ?? []).filter((id) => now.some((d) => d.id === id && (!sent.has(id) || same(d, sent.get(id))))));
    for (const id of gone) this.save(link, snapshot, { remove: id }, cx);
    if (this.text && gone.has(this.bound?.draft)) {
      this.bound.draft = null;
      this.binding = true;
      this.text.set_value("");
      this.binding = false;
      this.edits = this.savedEdits = 0;
    }
    setShared(POSTED, { ...posted, tidied: true });
    cx.notify();
  }

  render(cx) {
    const t = ink(theme());
    const pr = shared(OPEN);
    if (this.form) return this.renderForm(t, pr, cx);
    if (this.bar) return this.renderBar(t, pr);
    // The card itself (its fill, border and corners) is the layout's.
    const page = v_flex().id("review-page").size_full().min_h(0).text_size(13);
    if (!pr) {
      return page.items_center().justify_center().gap(4)
        .child(div().text_size(13).font_semibold().text_color(t.muted).child("No pull request open"))
        .child(div().text_size(12).text_color(t.dim).child("Pick one on the left with j, k and ↵."));
    }
    const snap = shared(SNAPSHOT);
    const pinned = snap?.status === "ready" && snap.pr === pr.url ? snap : null;
    const tab = shared(TAB) ?? "description";
    if (pinned) this.keepDrafts(pr.url, pinned.snapshot, cx);
    const tour = tourOf(pr, snap);
    return page
      .child(this.renderHead(t, pr))
      .child(tab === "files" ? this.renderFiles(t, pr, snap, cx) : tab === "guide" ? this.renderGuide(t, snap, tour, cx)
        : tab === "checks" ? this.renderChecks(t, pr) : this.renderDescription(t, pr, pinned, tour));
  }

  // The tab bar's look (tab-bar): chrome, a line under it, and pills for the
  // pull request's tabs; on the right, the way back to the agents. Its
  // controls stop their presses, or the press would drag the window.
  renderBar(t, pr) {
    const hold = (_e, cx) => cx.stop_propagation();
    const tab = shared(TAB) ?? "description";
    const snap = shared(SNAPSHOT);
    const pinned = pr && snap?.status === "ready" && snap.pr === pr.url ? snap : null;
    const checks = pr ? checksState(pr.checks) : "none";
    const tour = tourOf(pr, snap);
    const tabs = pr ? tabsFor(pr, pinned, tour).map((x) => {
      const on = x.key === tab;
      return h_flex().id(`tab-${x.key}`).h(29).px(10).gap(7).rounded(7).items_center().flex_none()
        .border(1).border_color(on ? t.border : t.chrome).bg(on ? t.raised : t.chrome).text_color(on ? t.foreground : t.muted)
        .hover((s) => s.bg(t.hover))
        .on_mouse_down("left", hold)
        .on_click((_e, cx) => { setShared(TAB, x.key); cx.notify(); })
        .child(svg(`mods/workspace-chrome/${TAB_ICONS[x.key]}.svg`).size(14).flex_none().text_color(t.muted))
        .child(div().child(x.label))
        .when(x.count !== null, (el) => el.child(pill(x.count, on ? t.accent : t.dim)))
        .when((x.key === "checks" && checks === "running") || (x.key === "guide" && tour?.status === "loading"), (el) => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
        .when(x.key === "checks" && checks === "failing", (el) => el.child(div().size(6).flex_none().rounded(3).bg(t.blocked)));
    }) : [];
    return h_flex().id("review-bar").size_full().min_w(0).px(10).gap(3).items_center().bg(t.chrome).border_b(1).border_color(t.border).text_size(12.8)
      .child(h_flex().flex_none().pl(4).pr(8).gap(7).items_center()
        .child(svg("mods/workspace-chrome/git-compare.svg").size(14).flex_none().text_color(t.accent))
        .child(div().font_semibold().text_color(t.foreground).child("Review")))
      .child(div().w(1).h(16).flex_none().mr(5).bg(t.border))
      .when(!pr, (el) => el.child(div().text_color(t.dim).child("No pull request open")))
      .children(tabs)
      .child(div().flex_1())
      .child(h_flex().id("review-back").h(29).px(10).gap(7).rounded(7).items_center().flex_none().text_color(t.muted)
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_mouse_down("left", hold)
        .on_click(() => run("layout.switch", { name: "eric" }))
        .child(div().px(5).rounded(4).border(1).border_color(t.border).text_size(10.5).font_family(mono()).text_color(t.dim).child("C-a p"))
        .child(div().child("Agents")));
  }

  // A pane header (attention-pane): the pull request's icon in its state's
  // colour, its title, its repository and number dim, its state on the right.
  renderHead(t, pr) {
    const [label, tone] = stateOf(t, pr);
    return h_flex().id("review-head").h(30).flex_none().px(10).gap(8).items_center().rounded_tl(8).rounded_tr(8)
      .bg(t.background).border_b(1).border_color(t.border).text_size(12)
      .child(svg(this.icons ? prIcon(pr.draft) : "mods/workspace-chrome/git-branch.svg").size(14).flex_none().text_color(tone))
      .child(div().flex_none().max_w(620).truncate().font_medium().text_color(t.foreground).child(pr.title))
      .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(`${pr.repo} #${pr.number}`))
      .child(div().flex_none().font_medium().text_color(tone).child(label));
  }

  // Who wants to merge what, its size and age, the tour's overview, then its
  // text.
  renderDescription(t, pr, snap, tour) {
    const when = ago(pr.created);
    const files = snap ? (snap.changed_files ?? snap.files.length) : pr.files;
    const add = snap ? snap.additions : pr.additions, del = snap ? snap.deletions : pr.deletions;
    const author = pr.author || "someone";
    return v_flex().id(`review-description-${pr.id}`).flex_1().min_h(0).overflow_y_scrollbar().px(PAD).pt(16).pb(24).gap(12)
      .child(v_flex().flex_none().gap(7)
        .child(h_flex().gap(6).items_center().flex_wrap().text_size(12.5)
          .child(div().size(18).flex_none().rounded_full().bg(t.accent).flex().items_center().justify_center()
            .child(div().text_size(10).font_semibold().text_color(t.accent_foreground ?? t.background).child(author[0].toUpperCase())))
          .child(div().flex_none().font_semibold().text_color(t.foreground).child(author))
          .child(div().flex_none().text_color(t.muted).child("wants to merge"))
          .child(branch(t, pr.head))
          .child(div().flex_none().text_color(t.muted).child("into"))
          .child(branch(t, snap?.base ?? pr.base)))
        .child(h_flex().gap(6).items_center().text_size(11.5).text_color(t.dim)
          .child(div().child(`${files} ${files === 1 ? "file" : "files"}`))
          .child(div().font_family(mono()).text_color(green(t)).child(`+${add}`))
          .child(div().font_family(mono()).text_color(t.blocked).child(`−${del}`))
          .when(!!when, (el) => el.child(div().child(`· opened ${when}`)))))
      .child(div().h(1).flex_none().bg(t.border))
      .when(tour?.status === "loading" || (tour?.status === "ready" && !!tour.overview), (el) => el.child(overview(t, tour)))
      .child(pr.body.trim()
        ? v_flex().max_w(820).child(TextView.markdown(`review-description-text-${pr.id}`, pr.body).raw_html(false).selectable(true).text_size(13.5).text_color(t.foreground))
        : div().text_size(13).text_color(t.dim).child("No description."));
  }

  renderChecks(t, pr) {
    const c = pr.checks ?? {};
    const state = checksState(c);
    const [headline, tone] = {
      none: ["No checks", t.dim], passed: [`All ${c.total} passed`, green(t)], failing: [`${c.total - c.passed} of ${c.total} not passing`, t.blocked],
      running: ["Still running", t.working], other: [`${c.passed} of ${c.total} passed`, t.muted],
    }[state];
    return v_flex().flex_1().px(PAD).py(16).gap(6)
      .child(h_flex().gap(8).items_center()
        .child(state === "running"
          ? svg("mods/workspace-chrome/spinner.svg").size(13).flex_none().text_color(tone).spin(900)
          : div().size(8).flex_none().rounded(4).bg(tone))
        .child(div().text_size(15).font_semibold().text_color(tone).child(headline)))
      .when(!!c.total, (el) => el.child(div().pl(16).text_size(12.5).text_color(t.muted).child(`${c.passed} of ${c.total} passed or skipped`)))
      .child(div().id("review-checks-github").pl(16).pt(4).text_size(12.5).text_color(t.accent).cursor_pointer()
        .hover((s) => s.text_color(t.foreground))
        .on_click(() => exec("open", [`${pr.url}/checks`]))
        .child("Open the checks on GitHub ↗"));
  }

  renderFiles(t, pr, snap, cx) {
    const file = shared(FILE);
    const entry = file && snap?.status === "ready" && snap.pr === pr.url && snap.snapshot === file.snapshot
      ? snap.files.find((f) => f.path === file.path) : null;
    if (!entry) {
      const text = snap?.status === "error" ? snap.error : snap?.status === "loading" ? "Taking a snapshot…" : "No file picked.";
      return div().px(PAD).py(16).text_size(13).text_color(snap?.status === "error" ? t.blocked : t.muted).child(text);
    }
    const v = shared(VIEWED);
    const viewed = !!v && v.snapshot === file.snapshot && v.pr === file.pr && v.paths.includes(file.path);
    const slash = entry.path.lastIndexOf("/");
    // The file's line: its path in the terminal font, its size, and Viewed.
    const header = h_flex().h(34).flex_none().px(12).gap(10).items_center().border_b(1).border_color(t.border)
      .child(h_flex().min_w(0).text_size(12).font_family(mono())
        .when(slash > 0, (el) => el.child(div().min_w(0).truncate().text_color(t.dim).child(entry.path.slice(0, slash + 1))))
        .child(div().flex_none().font_medium().text_color(t.foreground).child(entry.path.slice(slash + 1))))
      .when(!!entry.old_path, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(`from ${entry.old_path}`)))
      .when(!entry.binary, (el) => el.child(h_flex().flex_none().gap(5).text_size(11).font_family(mono())
        .child(div().text_color(green(t)).child(`+${entry.additions}`))
        .child(div().text_color(t.blocked).child(`−${entry.deletions}`))))
      .child(div().flex_1())
      .child(h_flex().id("review-viewed").h(24).px(8).gap(6).rounded(7).items_center().flex_none().cursor_pointer().text_size(12)
        .border(1).border_color(viewed ? fade(green(t), "55") : t.border).bg(viewed ? fade(green(t), "1f") : t.raised)
        .text_color(viewed ? green(t) : t.muted)
        .hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { toggleViewed(file); cx.notify(); })
        .tooltip("v")
        .child(tickBox(t, viewed))
        .child(div().font_medium().child("Viewed")));
    if (entry.too_large || this.diff?.tooLarge) {
      return v_flex().flex_1().min_h(0).child(header)
        .child(v_flex().px(PAD).py(16).gap(6)
          .child(div().text_size(15).font_semibold().text_color(t.foreground).child("Too large to show here"))
          .child(div().text_size(12.5).text_color(t.muted).child(entry.binary ? "A binary file." : `+${entry.additions} −${entry.deletions} lines`))
          .child(div().id("review-diff-github").pt(4).text_size(12.5).text_color(t.accent).cursor_pointer()
            .hover((s) => s.text_color(t.foreground))
            .on_click(() => exec("open", [`${pr.url}/files`]))
            .child("Open on GitHub ↗")));
    }
    if (this.diff?.key !== `${file.snapshot}\n${file.path}`) this.more(file, cx);
    const diff = this.diff;
    const said = shared(THREADS);
    const threads = said?.status === "ready" && said.pr === file.pr && said.snapshot === file.snapshot ? said.threads : [];
    const drafts = this.draftsNow(file.pr, file.snapshot);
    const found = shared(FINDINGS);
    const findings = found?.pr === file.pr && found.snapshot === file.snapshot ? found.findings ?? [] : [];
    const marks = shared(MARKS)?.pr === file.pr ? shared(MARKS).marks : {};
    const rows = withMarkers(numbered(diff.lines), file.path, threads, drafts, findings);
    const subject = shared(SUBJECT);
    const open = subject?.pr === file.pr && subject.snapshot === file.snapshot && subject.path === file.path ? subject : null;
    const count = rows.length + (diff.more || diff.loading || diff.error ? 1 : 0);
    const keyOf = (i) => this.rowKey(file.snapshot, file.path, rows, i);
    // Rows can't hold click handlers (the app throws); the list's own
    // on_item_click gets the clicked row's key.
    const list = this.height > 0 && uniform_list("review-diff-lines", count, keyOf, (range) => {
      const out = [];
      for (let i = range.start; i < range.end; i++) {
        const row = rows[i];
        if (!row) {
          out.push(h_flex().id(`diff-more-${i}`).h(ROW).px(12).items_center().cursor_pointer()
            .child(div().text_size(12).text_color(diff.error ? t.blocked : t.accent).child(diff.error ?? (diff.loading ? "Loading…" : "Load 2000 more lines"))));
        } else out.push(diffRow(t, row, `diff-${i}`, covers(open, row, file.path) || (open?.kind === "thread" && row.thread?.id === open.thread)
          || (open?.kind === "finding" && row.finding?.id === open.finding), marks));
      }
      return out;
    }).on_item_click((key, cx) => this.clicked(key, rows, file, cx)).h(Math.max(0, this.height));
    const panel = open?.kind === "finding" ? this.renderFinding(t, open, findings.find((f) => f.id === open.finding), marks)
      : open ? this.renderPanel(t, open, threads) : null;
    return v_flex().flex_1().min_h(0).child(header)
      .child(div().id("review-diff-box").flex_1().min_h(0).overflow_hidden().when(!panel, (el) => el.rounded_bl(8).rounded_br(8))
        // A Shift held as a line is pressed makes a range of the click.
        .on_mouse_down("left", (e) => { this.shift = !!e?.modifiers?.shift; })
        .on_size_change((size, cx) => {
          const height = size.height / (settings().zoom ?? 1);
          if (Math.abs(height - this.height) > 0.5) { this.height = height; cx.notify(); }
        })
        .when(!!list, (el) => el.child(list)))
      .when(!!panel, (el) => el.child(panel));
  }

  // A diff row's key: what it is, then which, after the file's own key, so
  // a file called "thread" is still just a file.
  rowKey(snapshot, path, rows, i) {
    const row = rows[i];
    const key = `${snapshot}\n${path}`;
    if (!row) return `${key}\nmore`;
    return row.kind === "thread" ? `${key}\nthread\n${row.thread.id}` : row.kind === "draft" ? `${key}\ndraft\n${row.draft.id}`
      : row.kind === "finding" ? `${key}\nfinding\n${row.finding.id}` : `${key}\nline\n${i}`;
  }

  // A click in the diff: a line opens the panel on it (with Shift, from the
  // line already open, in the same hunk and side, to it); a thread or a
  // draft opens the panel on it.
  clicked(key, rows, file, cx) {
    if (key.endsWith("\nmore")) { this.more(file, cx); cx.notify(); return; }
    const parts = key.split("\n");
    const base = { pr: file.pr, snapshot: file.snapshot, path: file.path };
    if (parts[parts.length - 2] === "thread") {
      const row = rows.find((r) => r.thread?.id === parts[parts.length - 1]);
      if (row) this.select({ ...base, kind: "thread", thread: row.thread.id }, cx);
      return;
    }
    if (parts[parts.length - 2] === "finding") {
      this.select({ ...base, kind: "finding", finding: parts[parts.length - 1] }, cx);
      return;
    }
    if (parts[parts.length - 2] === "draft") {
      const d = rows.find((r) => r.draft?.id === parts[parts.length - 1])?.draft;
      if (d?.thread) this.select({ ...base, kind: "thread", thread: d.thread }, cx);
      else if (d) this.select({ ...base, kind: "line", side: d.side, line: d.line, start_line: d.start_line ?? null }, cx);
      return;
    }
    const row = rows[Number(parts[parts.length - 1])];
    if (!row || !["add", "del", "same"].includes(row.kind)) return;
    const side = row.kind === "del" ? "LEFT" : "RIGHT";
    const line = side === "LEFT" ? row.old : row.new;
    const open = shared(SUBJECT);
    const from = this.shift && open?.kind === "line" && open.pr === file.pr && open.snapshot === file.snapshot && open.path === file.path && open.side === side
      ? rows.find((r) => r.hunk === row.hunk && sideKeys(r).includes(`${side}:${open.start_line ?? open.line}`)) : null;
    const start = from ? Math.min(open.start_line ?? open.line, line) : null;
    const end = from ? Math.max(open.line, line) : line;
    const next = { ...base, kind: "line", side, line: end, start_line: start !== null && start < end ? start : null };
    // The box's draft moves to the range, unless the range has one already.
    const there = draftOf(next, this.draftsNow(file.pr, file.snapshot));
    this.select(next, cx, !!from && (!there || there.id === this.bound?.draft));
  }

  // The comment panel under the diff: what it is on, a thread's comments,
  // and the box for the draft.
  renderPanel(t, subject, threads) {
    const thread = subject.kind === "thread" ? threads.find((x) => x.id === subject.thread) : null;
    const lines = subject.start_line ? `lines ${subject.start_line}–${subject.line}` : `line ${subject.line}`;
    const title = subject.kind === "thread" ? `Reply to ${thread?.comments[0]?.author ?? "a thread"}`
      : `Comment on ${lines}${subject.side === "LEFT" ? " (removed)" : ""}`;
    const button = (id, label, act) => h_flex().id(id).h(22).px(8).rounded(6).items_center().flex_none().cursor_pointer().text_size(11.5)
      .border(1).border_color(t.border).bg(t.raised).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => act(cx)).child(label);
    const tag = (text, tone) => div().flex_none().px(5).rounded(4).border(1).border_color(t.border).text_size(10.5).text_color(tone).child(text);
    const posted = shared(POSTED);
    const mine = posted?.kind === "comment" && posted.pr === subject.pr && posted.snapshot === subject.snapshot && (posted.draft?.id === this.bound?.draft || posted.tidied) ? posted : null;
    const busy = posted?.status === "posting";
    const status = this.saveError ?? (mine?.status === "posting" ? "Posting to GitHub…" : mine && mine.status !== "done" ? mine.message
      : mine?.status === "done" && !this.bound?.draft ? "Posted to GitHub." : this.saving ? "Saving…"
        : this.bound?.draft ? "Saved as a draft on this Mac. It goes to GitHub with your review, or now with Comment now." : "Drafts are saved as you type.");
    const tone = this.saveError || (mine && !["posting", "done"].includes(mine.status)) ? t.blocked : t.dim;
    return v_flex().id("review-comment-panel").flex_none().px(12).pt(8).pb(10).gap(8).border_t(1).border_color(t.border).bg(t.chrome)
      .rounded_bl(8).rounded_br(8)
      .child(h_flex().gap(8).items_center()
        .child(div().flex_none().text_size(12.5).font_semibold().text_color(t.foreground).child(title))
        .when(!!thread?.resolved, (el) => el.child(tag("Resolved", t.dim)))
        .when(!!thread?.outdated, (el) => el.child(tag("Outdated", t.dim)))
        .when(subject.kind === "thread" && !thread, (el) => el.child(tag("No longer on GitHub", t.blocked)))
        .child(div().flex_1())
        .when(!!this.bound?.draft && !busy && !(mine && mine.status !== "done"), (el) => el.child(button("review-comment-now", "Comment now", (cx) => this.commentNow(cx))))
        .when(mine?.status === "changed", (el) => el.child(button("review-comment-anyway", "Post on the commit reviewed",
          () => setShared(POST_ASK, { ...mine, accept_head: mine.head, nonce: opId() }))))
        .when(mine?.status === "unsettled" && !!mine.earlier, (el) => el.child(button("review-comment-earlier", "Finish the earlier post",
          () => setShared(POST_ASK, { pr: mine.pr, snapshot: mine.earlier.snapshot, op: mine.earlier.op, kind: mine.earlier.kind, finish: true, nonce: opId() }))))
        .when(retryable(mine), (el) => el.child(button("review-comment-again", "Post again",
          () => setShared(POST_ASK, { ...mine, nonce: opId() }))))
        .when(!!this.bound?.draft, (el) => el.child(button("review-comment-discard", "Delete draft", (cx) => this.discard(cx))))
        .child(button("review-comment-close", "Close", (cx) => this.closePanel(cx))))
      .when(!!thread, (el) => el.child(v_flex().id("review-thread").max_h(240).overflow_y_scrollbar().gap(10)
        .children(thread.comments.map((c) => v_flex().gap(3)
          .child(h_flex().gap(6).items_center().text_size(11.5)
            .child(div().font_semibold().text_color(t.foreground).child(c.author))
            .child(div().text_color(t.dim).child(ago(c.created) ?? ""))
            .when(!!c.pending, (el) => el.child(tag("Pending on GitHub", t.done))))
          .child(TextView.markdown(`review-comment-${c.id}`, c.body).raw_html(false).selectable(true).text_size(12.5).text_color(t.foreground))))
        .when(thread.more_comments > 0, (el) => el.child(div().text_size(11).text_color(t.dim).child(`${thread.more_comments} more on GitHub`)))))
      .child(Textarea.new(this.text).w_full().px(8).py(6).rounded(7).border(1).border_color(t.input ?? t.border).bg(t.background)
        .text_size(12.5).text_color(t.foreground))
      .child(div().text_size(11).text_color(tone).child(status));
  }

  // Whether a finding's line takes a comment: GitHub takes them only on lines
  // the diff shows.
  commentable(f) {
    return f?.status === "open" && f.in_diff !== false;
  }

  // A finding's panel: how bad, what and why, a fix, whether it still holds;
  // Mark invalid, or a comment on its line.
  renderFinding(t, subject, f, marks) {
    const button = (id, label, act) => h_flex().id(id).h(22).px(8).rounded(6).items_center().flex_none().cursor_pointer().text_size(11.5)
      .border(1).border_color(t.border).bg(t.raised).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => act(cx)).child(label);
    const tag = (text, tone) => div().flex_none().px(5).rounded(4).border(1).border_color(t.border).text_size(10.5).text_color(tone).child(text);
    const invalid = !!f && marks?.[f.id] === "invalid";
    const panel = v_flex().id("review-finding-panel").flex_none().px(12).pt(8).pb(10).gap(8).border_t(1).border_color(t.border).bg(t.chrome)
      .rounded_bl(8).rounded_br(8);
    if (!f) {
      return panel.child(h_flex().gap(8).items_center()
        .child(div().flex_1().text_size(12.5).text_color(t.dim).child("This finding isn't in this snapshot."))
        .child(button("review-finding-close", "Close", (cx) => this.closePanel(cx))));
    }
    const tone = { red: t.blocked, orange: t.done, grey: t.dim }[f.severity] ?? t.dim;
    return panel
      .child(h_flex().gap(8).items_center()
        .child(div().size(8).flex_none().rounded(4).bg(tone))
        .child(div().flex_none().text_size(11.5).font_semibold().text_color(tone).child(FINDING_LABEL[f.severity] ?? "Minor"))
        .child(div().flex_1().min_w(0).truncate().text_size(12.5).font_semibold().text_color(t.foreground).child(f.title))
        .when(f.status === "stale", (el) => el.child(tag("Its line changed", t.dim)))
        .when(invalid, (el) => el.child(tag("Invalid", t.dim)))
        .when(this.commentable(f), (el) => el.child(button("review-finding-comment", "Comment on this line",
          (cx) => this.select({ pr: subject.pr, snapshot: subject.snapshot, path: f.path, kind: "line", side: "RIGHT", line: f.line, start_line: null }, cx))))
        .child(button("review-finding-mark", invalid ? "Not invalid" : "Mark invalid", (cx) => this.toggleMark(subject.pr, f.id, cx)))
        .child(button("review-finding-close", "Close", (cx) => this.closePanel(cx))))
      .when(!!f.explanation, (el) => el.child(div().text_size(12.5).text_color(t.foreground).child(f.explanation)))
      .when(!!f.suggested_fix, (el) => el.child(v_flex().gap(3)
        .child(div().text_size(11).font_semibold().text_color(t.muted).child("Suggested fix"))
        .child(div().px(8).py(6).rounded(6).border(1).border_color(t.border).bg(t.background).font_family(mono()).text_size(12)
          .text_color(t.foreground).child(f.suggested_fix))))
      .child(div().text_size(11).text_color(this.saveError ? t.blocked : t.dim)
        .child(this.saveError ?? (f.status === "stale" ? "Found on an earlier snapshot; its line changed since, so it may or may not still hold."
          : "Found by the tour's agent. Marks are kept on this Mac.")));
  }

  // The review form: its verdict, a summary, what it will post, and on which
  // commit. Submitting hands it to review-nav, which posts it.
  // What the form would post now, and why it can't, if it can't.
  formNow() {
    const pr = shared(OPEN), snap = shared(SNAPSHOT);
    const pinned = pr && snap?.status === "ready" && snap.pr === pr.url ? snap : null;
    const loaded = pinned ? this.draftsNow(pr.url, pinned.snapshot) : null;
    const drafts = loaded ?? [];
    const summary = this.summary.value();
    const busy = shared(POSTED)?.status === "posting";
    // GitHub wants something to say for a comment or a request for changes.
    const empty = this.event !== "APPROVE" && !drafts.length && !summary.trim();
    return { pr, pinned, drafts, summary, busy, empty, loaded: !!loaded, ready: !!loaded && !busy && !empty };
  }

  sendForm(cx) {
    const { pr, pinned, drafts, summary, ready } = this.formNow();
    if (!ready) return;
    setShared(POST_ASK, { pr: pr.url, snapshot: pinned.snapshot, op: opId(), kind: "review", event: this.event, body: summary,
      drafts: drafts.map(sendable), nonce: opId() });
    closeOverlay(props()?.overlay);
    cx.notify();
  }

  renderForm(t, pr, cx) {
    const { pinned, drafts, busy, empty, loaded, ready } = this.formNow();
    if (pinned && !loaded && this.loadingDrafts !== `${pr.url}\n${pinned.snapshot}`) this.loadDrafts(pr.url, pinned.snapshot, cx);
    const close = () => closeOverlay(props()?.overlay);
    const send = (cx) => this.sendForm(cx);
    const option = (o) => {
      const on = o.event === this.event;
      return h_flex().id(`event-${o.event}`).h(40).px(10).gap(10).items_center().rounded(8).cursor_pointer()
        .border(1).border_color(on ? t.accent : t.border).bg(on ? fade(t.accent, "14") : t.background)
        .on_click((_e, cx) => { this.event = o.event; cx.notify(); })
        .child(div().size(12).flex_none().rounded_full().border(on ? 4 : 1).border_color(on ? t.accent : t.input ?? t.border))
        .child(v_flex().gap(1)
          .child(div().text_size(12.5).font_semibold().text_color(t.foreground).child(o.label))
          .child(div().text_size(11).text_color(t.dim).child(o.sub)));
    };
    const button = (id, label, act, primary = false, off = false) => h_flex().id(id).h(30).px(14).rounded(8).items_center().flex_none().text_size(12.5)
      .when(primary, (el) => el.bg(off ? t.border : t.accent).text_color(t.accent_foreground ?? t.background).font_semibold())
      .when(!primary, (el) => el.border(1).border_color(t.border).bg(t.raised).text_color(t.foreground))
      .when(!off, (el) => el.cursor_pointer().on_click((_e, cx) => act(cx)))
      .child(label);
    const words = (d) => `${d.thread ? "reply" : d.start_line ? `${d.path}:${d.start_line}-${d.line}` : `${d.path}:${d.line}`} · ${d.body.trim().split("\n")[0]}`;
    return v_flex().id("review-form").size_full().p(18).gap(12).bg(t.background).text_size(13)
      .child(v_flex().gap(2)
        .child(div().text_size(15).font_semibold().text_color(t.foreground).child("Submit your review"))
        .child(div().truncate().text_size(12).text_color(t.dim).child(pr ? `${pr.repo} #${pr.number} · ${pr.title}` : "No pull request open")))
      .child(v_flex().gap(6).children(EVENTS.map(option)))
      .child(Textarea.new(this.summary).w_full().px(8).py(6).rounded(7).border(1).border_color(t.input ?? t.border).bg(t.background)
        .text_size(12.5).text_color(t.foreground))
      .child(v_flex().flex_1().min_h(0).gap(3).overflow_y_scrollbar()
        .child(div().text_size(11.5).font_semibold().text_color(t.muted)
          .child(drafts.length ? `${drafts.length} ${drafts.length === 1 ? "comment" : "comments"} go with it` : "No comments go with it"))
        .children(drafts.map((d) => div().truncate().text_size(11.5).text_color(t.dim).child(words(d)))))
      .child(div().text_size(11).text_color(empty || busy ? t.blocked : t.dim)
        .child(busy ? "Another post is still going out." : pinned && !loaded ? "Reading your drafts…" : empty ? "Write a summary or a comment first."
          : pinned ? `On ${pinned.head.slice(0, 7)}, the commit you reviewed. If new commits arrive first, it asks again.` : ""))
      .child(h_flex().gap(8).justify_end()
        .child(button("review-form-cancel", "Cancel", close))
        .child(button("review-form-send", "Submit review", send, true, !ready)));
  }

  // The tour, one part at a time: which part and its title, why its hunks
  // go together and what to check, then the hunks. Without a tour, why not,
  // and the way to the files.
  renderGuide(t, snap, tour, cx) {
    if (tour?.status === "off") {
      // Tours are written on a click (Settings > Look); review-nav writes it.
      return v_flex().px(PAD).py(16).gap(6)
        .child(div().text_size(13).text_color(t.muted).child("Tours are written on a click. Writing one sends this pull request to the tour model."))
        .child(div().id("review-guide-write").pt(4).text_size(12.5).text_color(t.accent).cursor_pointer()
          .hover((s) => s.text_color(t.foreground))
          .on_click((_e, cx) => { setShared(ASK, { pr: tour.pr, snapshot: tour.snapshot, nonce: `${Date.now()}-${Math.random()}` }); cx.notify(); })
          .child("Write the tour"));
    }
    if (tour?.status !== "ready") {
      const [text, tone] = !snap || snap.status === "loading" ? ["Taking a snapshot…", t.muted]
        : snap.status === "error" ? [snap.error, t.blocked]
          : !tour || tour.status === "loading" ? ["Writing the tour… It takes about a minute.", t.muted]
            : [`No tour: ${tour.reason ?? tour.error}.`, tour.status === "error" ? t.blocked : t.muted];
      return v_flex().px(PAD).py(16).gap(6)
        .child(h_flex().gap(8).items_center()
          .when(tour?.status === "loading" || !tour, (el) => el.child(svg("mods/workspace-chrome/spinner.svg").size(13).flex_none().text_color(t.working).spin(900)))
          .child(div().text_size(13).text_color(tone).child(text)))
        .when(tour?.status === "fallback" || tour?.status === "error", (el) => el.child(div().id("review-guide-files").pt(4).text_size(12.5).text_color(t.accent).cursor_pointer()
          .hover((s) => s.text_color(t.foreground))
          .on_click((_e, cx) => { setShared(TAB, "files"); cx.notify(); })
          .child("Read it file by file in Files")));
    }
    const { index } = partOf(tour);
    const part = tour.parts[index];
    const key = `${tour.pr}\n${tour.snapshot}\n${index}`;
    if (this.part?.key !== key) this.loadPart(tour, index, cx);
    const shown = this.part;
    const go = (to) => (_e, cx) => { showPart(tour, to); cx.notify(); };
    const button = (id, label, to) => h_flex().id(id).h(24).px(8).rounded(7).items_center().flex_none().text_size(12)
      .border(1).border_color(t.border).bg(t.raised)
      .when(to !== null, (el) => el.cursor_pointer().text_color(t.foreground).hover((s) => s.bg(t.hover)).on_click(go(to)))
      .when(to === null, (el) => el.text_color(t.dim))
      .child(label);
    const header = h_flex().h(34).flex_none().px(12).gap(10).items_center().border_b(1).border_color(t.border)
      .child(div().flex_none().text_size(12).text_color(t.dim).child(`Part ${index + 1} of ${tour.parts.length}`))
      .child(div().flex_1().min_w(0).truncate().text_size(12.5).font_semibold().text_color(t.foreground).child(part.title))
      .child(button("review-guide-back", "Previous", index > 0 ? index - 1 : null))
      .child(button("review-guide-next", "Next part", index + 1 < tour.parts.length ? index + 1 : null));
    const words = v_flex().flex_none().px(PAD).pt(12).pb(12).gap(10).border_b(1).border_color(t.border)
      .child(div().max_w(820).text_size(13).text_color(t.foreground).child(part.explanation || "No explanation."))
      .when(!!part.concern, (el) => el.child(v_flex().max_w(820).pl(10).gap(2).border_l(2).border_color(t.working)
        .child(div().text_size(11).font_semibold().text_color(t.working).child("Check"))
        .child(div().text_size(12.5).text_color(t.foreground).child(part.concern))));
    const rows = shown.rows;
    const count = rows.length + (shown.loading || shown.error ? 1 : 0);
    const list = this.guideHeight > 0 && uniform_list("review-guide-lines", count, (i) => `${key}\n${i}`, (range) => {
      const out = [];
      for (let i = range.start; i < range.end; i++) {
        const row = rows[i];
        out.push(row ? diffRow(t, row, `guide-${i}`)
          : h_flex().id(`guide-status-${i}`).h(ROW).px(12).items_center()
            .child(div().text_size(12).text_color(shown.error ? t.blocked : t.muted).child(shown.error ?? "Loading…")));
      }
      return out;
    }).h(Math.max(0, this.guideHeight));
    return v_flex().flex_1().min_h(0).child(header).child(words)
      .child(div().id("review-guide-box").flex_1().min_h(0).overflow_hidden().rounded_bl(8).rounded_br(8)
        .on_size_change((size, cx) => {
          const height = size.height / (settings().zoom ?? 1);
          if (Math.abs(height - this.guideHeight) > 0.5) { this.guideHeight = height; cx.notify(); }
        })
        .when(!!list, (el) => el.child(list)));
  }
}

// One diff row of `numbered`'s (or a hunk's file, kind "file"), in the
// terminal font: line numbers, the sign and the line, tinted when added or
// removed.
const FINDING_LABEL = { red: "Bug", orange: "Likely bug", grey: "Minor" };

function diffRow(t, row, id, selected = false, marks = {}) {
  const code = (size) => div().font_family(mono()).text_size(size);
  if (row.kind === "finding") {
    // A finding, one line under the line it is on, in its severity's colour.
    const f = row.finding;
    const off = f.status === "stale" || marks?.[f.id] === "invalid";
    const tone = off ? t.dim : { red: t.blocked, orange: t.done, grey: t.dim }[f.severity] ?? t.dim;
    return h_flex().id(id).h(ROW).pl(98).pr(12).gap(6).items_center().cursor_pointer().bg(selected ? fade(t.accent, "1c") : fade(tone, "12"))
      .child(div().w(3).h(12).flex_none().rounded(2).bg(tone))
      .child(div().flex_none().text_size(11.5).font_semibold().text_color(tone).child(FINDING_LABEL[f.severity] ?? "Minor"))
      .when(off, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(marks?.[f.id] === "invalid" ? "invalid" : "its line changed")))
      .when(!off && f.in_diff === false, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(`line ${f.line}, outside the diff`)))
      .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.muted).child(f.title));
  }
  if (row.kind === "thread" || row.kind === "draft") {
    // A review thread or a draft, one line under the line it is on.
    const draft = row.kind === "draft";
    const words = (draft ? row.draft.body : row.thread.comments[0]?.body ?? "").trim().split("\n")[0];
    const who = draft ? (row.draft.thread ? "Your reply, a draft" : "Your comment, a draft")
      : `${row.thread.comments[0]?.author ?? "ghost"}${row.thread.comments.length > 1 ? ` and ${row.thread.comments.length - 1} more` : ""}`;
    const tone = draft ? t.accent : row.thread.resolved || row.thread.outdated ? t.dim : t.working;
    return h_flex().id(id).h(ROW).pl(98).pr(12).gap(6).items_center().cursor_pointer().bg(selected ? fade(t.accent, "1c") : fade(tone, "10"))
      .child(div().w(3).h(12).flex_none().rounded(2).bg(tone))
      .child(div().flex_none().text_size(11.5).font_semibold().text_color(tone).child(who))
      .when(!draft && (row.thread.resolved || row.thread.outdated || !row.thread.anchor), (el) => el.child(div().flex_none().text_size(11).text_color(t.dim)
        .child(row.thread.resolved ? "resolved" : row.thread.outdated ? "outdated" : "on the file")))
      .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.muted).child(words || " "));
  }
  if (row.kind === "file") {
    return h_flex().id(id).h(ROW).px(12).items_center().border_t(1).border_color(t.border)
      .child(code(11.5).whitespace_nowrap().font_semibold().text_color(t.foreground).child(row.text));
  }
  if (row.kind === "hunk") {
    const [, at, rest] = /^(@@[^@]*@@)(.*)$/.exec(row.text) ?? [null, row.text, ""];
    return h_flex().id(id).h(ROW).px(12).items_center().bg(t.chrome)
      .child(code(11.5).flex_none().text_color(t.accent).child(at))
      .child(code(11.5).whitespace_nowrap().text_color(t.dim).child(rest || " "));
  }
  if (row.kind === "note") {
    return h_flex().id(id).h(ROW).px(12).items_center()
      .child(code(11.5).whitespace_nowrap().text_color(t.dim).child(row.text.slice(2)));
  }
  const tint = { add: fade(green(t), "17"), del: fade(t.blocked, "17") }[row.kind];
  const gutter = { add: fade(green(t), "29"), del: fade(t.blocked, "29") }[row.kind];
  const [sign, tone] = { add: ["+", green(t)], del: ["−", t.blocked] }[row.kind] ?? ["", t.dim];
  const number = (n) => h_flex().w(44).h(ROW).flex_none().justify_end().items_center().pr(8)
    .when(!!gutter, (el) => el.bg(gutter))
    .child(div().text_size(11).font_family(mono()).text_color(t.dim).child(n === null ? "" : String(n)));
  return h_flex().id(id).h(ROW).items_center().when(!!tint || selected, (el) => el.bg(selected ? fade(t.accent, "26") : tint))
    .child(number(row.old))
    .child(number(row.new))
    .child(code(12.5).w(18).flex_none().text_center().text_color(tone).child(sign))
    .child(code(12.5).whitespace_nowrap().text_color(t.foreground).child(row.text.slice(1) || " "));
}

// The tour's overview, above the pull request's own text: written by the
// agent, so it says so.
function overview(t, tour) {
  const loading = tour.status === "loading";
  return v_flex().flex_none().max_w(820).px(12).py(10).gap(5).rounded(8).border(1).border_color(t.border).bg(t.chrome)
    .child(h_flex().gap(6).items_center().text_size(11)
      .child(svg(loading ? "mods/workspace-chrome/spinner.svg" : "mods/workspace-chrome/layers.svg").size(12).flex_none().text_color(t.accent)
        .when(loading, (el) => el.spin(900)))
      .child(div().font_semibold().text_color(t.muted).child("Overview"))
      .child(div().text_color(t.dim).child(loading ? "being written…" : "by an agent; the Guide tab has its tour")))
    .when(!loading, (el) => el.child(div().text_size(13).text_color(t.foreground).child(tour.overview)));
}

// The sidebar's count pill.
function pill(n, color) {
  return h_flex().h(15).px(5).flex_none().items_center().rounded(7).bg(fade(color, "24")).text_size(10.5).font_semibold().text_color(color).child(String(n));
}

// A branch name, in the terminal font, as a small tag.
function branch(t, name) {
  return div().flex_none().max_w(360).truncate().px(6).py(1).rounded(5).border(1).border_color(t.border).bg(t.chrome)
    .text_size(11.5).font_family(mono()).text_color(t.foreground).child(name);
}

function tickBox(t, on) {
  return on
    ? div().size(12).flex_none().rounded(3).bg(green(t)).flex().items_center().justify_center()
      .child(svg("mods/workspace-chrome/check.svg").size(9).text_color(t.accent_foreground ?? t.background))
    : div().size(12).flex_none().rounded(3).border(1).border_color(t.input ?? t.border);
}
