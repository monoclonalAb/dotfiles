// Review mode's right column: "Your review", a checklist of the review's
// steps with one button for the next thing to do, and the open pull
// request's checks, reviewers and labels at its foot. Submitting (plan step
// 10) fills in step 4 later; the chat (step 7) becomes a tab of the middle
// column.
// Review mode is the `review` layout (C-a p from `eric`, C-a p again goes
// back); docs/plans/active/2026-11-25-review-mode.md builds it step by step,
// and the Paper file "Review" (frames "E · Herdr look") is its design.
// It looks like the eric layout's sidebar (spaces-tree): a frosted chrome
// card (review.json draws it) with the sidebar's headings, marks and rows.
// review-nav shares the open pull request ("review-mode.open"), its snapshot,
// the file shown, the Viewed files, the tab ("review-mode.tab"), the tour
// ("review-mode.tour") and the part of it shown ("review-mode.part").

import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { openOverlay, setShared, shared, theme } from "herdr";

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
// The sidebar's marks, all in one font so they share a size and centre.
const MARK_FONT = "Hiragino Sans";
const sym = (ch) => div().w(12).flex_none().text_size(11).font_family(MARK_FONT).child(ch);

const OPEN = "review-mode.open", SNAPSHOT = "review-mode.snapshot", FILE = "review-mode.file", VIEWED = "review-mode.viewed";
const TAB = "review-mode.tab", TOUR = "review-mode.tour", PART = "review-mode.part", DRAFTS = "review-mode.drafts";
// Posting, which review-nav runs: what to post, and how it went.
const POST_ASK = "review-mode.post-ask", POSTED = "review-mode.posted";
const VERDICT = { COMMENT: "commented", APPROVE: "approved", REQUEST_CHANGES: "changes requested" };

// The ask that finishes the earlier post an "unsettled" one named.
export const finishing = (posted) => ({ pr: posted.pr, snapshot: posted.earlier.snapshot, op: posted.earlier.op, kind: posted.earlier.kind, finish: true });
// The pull request whose description you left for another tab ({ pr,
// snapshot }, snapshot null if it wasn't in yet), so step 1 stays done when
// you come back to it.
const READ = "review-mode.read";
const REVIEWERS_SHOWN = 4;

const base = (path) => path.slice(path.lastIndexOf("/") + 1);

// The next file not yet viewed after `current`, going round to the start;
// null when all are viewed.
export function nextUnviewed(files, viewed, current) {
  const seen = new Set(viewed ?? []);
  const paths = files.map((f) => f.path);
  const at = paths.indexOf(current);
  for (let i = 1; i <= paths.length; i++) {
    const path = paths[(at + i + paths.length) % paths.length];
    if (!seen.has(path)) return path;
  }
  return null;
}

// The four steps of a review ({ title, sub, state: "done" | "now" | "todo" }),
// how many are done, and the button's action. The description counts as read
// once you have moved on from it (`read`) or ticked a file; `files` is null
// until the snapshot is in, `failed` its error, `total` the changed files
// past the listed ones. `tour` is the snapshot's tour (null until asked
// for), `part` the part shown with the parts seen ({ index, seen }),
// `drafts` how many draft comments the snapshot has, and `posted` its
// review's post (review-nav's), if one was asked for.
export function reviewSteps({ tab, files, viewed, read = false, total = null, failed = null, tour = null, part = null, drafts = 0, posted = null }) {
  const seen = new Set(viewed ?? []);
  const n = Math.max(total ?? 0, files?.length ?? 0);
  const k = (files ?? []).filter((f) => seen.has(f.path)).length;
  const described = read || (tab ?? "description") !== "description" || k > 0;
  const allRead = !!files && k === n;
  const next = files ? nextUnviewed(files, [...seen], null) : null;
  const parts = tour?.status === "ready" ? tour.parts.length : 0;
  const at = part?.index ?? 0;
  const toured = (part?.seen ?? []).filter((i) => i < parts).length;
  const walked = parts > 0 && toured === parts;
  const guide = tab === "guide";
  const steps = [
    { title: "Read the description", sub: described ? "Done" : "What the pull request says it does", state: described ? "done" : "now" },
    {
      title: "Read the files",
      sub: failed ? `Snapshot failed: ${failed} · ↵ on the pull request tries again` : !files ? "Taking a snapshot…" : allRead || !next ? `${k} of ${n} viewed` : `${k} of ${n} viewed · next: ${base(next)}`,
      state: allRead ? "done" : described && !guide ? "now" : "todo",
    },
    {
      title: "Walk the tour",
      sub: !tour ? "After the snapshot" : tour.status === "loading" ? "Writing the tour…" : tour.status === "off" ? "Written on a click, in Guide"
        : tour.status === "ready" ? `${toured} of ${parts} parts seen${guide && at + 1 < parts ? ` · next: part ${at + 2}` : ""}`
          : tour.status === "fallback" ? `No tour: ${tour.reason}` : `Tour failed: ${tour.error}`,
      state: walked ? "done" : guide || (allRead && parts > 0) ? "now" : "todo",
    },
    {
      title: "Submit your review",
      sub: posted?.status === "posting" ? "Posting your review…" : posted?.status === "done" ? `Submitted: ${VERDICT[posted.event] ?? "done"}`
        : posted ? posted.message : drafts ? `${drafts} draft${drafts === 1 ? "" : "s"} to post` : "Comment, approve or request changes",
      state: posted?.status === "done" ? "done" : posted || (allRead && (!parts || walked)) ? "now" : "todo",
    },
  ];
  // What the post needs from the person comes first: confirming a new head,
  // or asking again after a lost answer.
  const needed = posted?.status === "changed" ? { label: "Post on the commit reviewed", key: null, go: "accept" }
    : ["unknown", "error", "blocked"].includes(posted?.status) ? { label: "Submit again", key: null, go: "again" }
      : posted?.status === "unsettled" && posted.earlier ? { label: "Finish the earlier post", key: null, go: "earlier" } : null;
  const action = needed ?? (guide && parts && at + 1 < parts ? { label: "Next part", key: null, go: "next-part" }
    : !guide && files && !allRead && next ? (tab === "files" ? { label: "Next file", key: null, go: "next" } : { label: "Start with the files", key: "↵", go: "files" })
      : !guide && allRead && parts && !walked ? { label: "Walk the tour", key: null, go: "guide" }
        : files && posted?.status !== "done" && posted?.status !== "posting" ? { label: "Submit review", key: null, go: "form" } : null);
  return { steps, done: steps.filter((s) => s.state === "done").length, action };
}

// The checklist as the shared state has it now. Leaving the description
// marks it read, for this snapshot or, before one is in, this pull request.
export function shownSteps() {
  const pr = shared(OPEN);
  const snap = shared(SNAPSHOT);
  const ready = !!pr && snap?.status === "ready" && snap.pr === pr.url;
  const v = shared(VIEWED);
  const viewed = ready && v?.snapshot === snap.snapshot && v.pr === pr.url ? v.paths : [];
  const tab = shared(TAB) ?? "description";
  const r = shared(READ);
  const read = !!pr && r?.pr === pr.url && (r.snapshot === null || (ready && r.snapshot === snap.snapshot));
  if (pr && !read && tab !== "description") setShared(READ, { pr: pr.url, snapshot: ready ? snap.snapshot : null });
  const failed = pr && snap?.pr === pr.url && snap.status === "error" ? snap.error : null;
  const kept = shared(TOUR);
  const tour = ready && kept?.pr === pr.url && kept.snapshot === snap.snapshot ? kept : null;
  const p = shared(PART);
  const part = tour && p?.pr === tour.pr && p.snapshot === tour.snapshot ? p : null;
  const d = shared(DRAFTS);
  const drafts = ready && d?.pr === pr.url && d.snapshot === snap.snapshot ? d.drafts.length : 0;
  const o = shared(POSTED);
  const posted = ready && o?.kind === "review" && o.pr === pr.url && o.snapshot === snap.snapshot ? o : null;
  return { pr, snap, ready, viewed, tab, tour, part, posted, ...reviewSteps({ tab, files: ready ? snap.files : null, viewed, read, total: ready ? snap.changed_files : null, failed, tour, part, drafts, posted }) };
}

const REVIEW = { REQUESTED: "requested", APPROVED: "approved", CHANGES_REQUESTED: "changes requested", COMMENTED: "commented", DISMISSED: "dismissed", PENDING: "pending" };

// A reviewer in the sidebar's marks: ● approved (green), ◆ changes requested
// (red), ○ asked and not yet answered (blue), ● commented (grey).
const MARK = { APPROVED: ["●", "green"], CHANGES_REQUESTED: ["◆", "blocked"], REQUESTED: ["○", "working"], COMMENTED: ["●", "muted"] };

export default class ReviewSide extends View {
  render() {
    const t = ink(theme());
    const green = t.ansi2 ?? t.done;
    // The sidebar's base: 13 px, medium weight; the card round it is the
    // layout's (review.json), chrome on chrome as the eric sidebar paints it.
    const side = v_flex().id("review-side").size_full().min_h(0).bg(t.chrome).text_size(13).font_medium();
    const pr = shared(OPEN);
    if (!pr) {
      return side.child(top(t, "Your review", null))
        .child(div().px(16).text_size(12).text_color(t.muted).child("Open a pull request to start."));
    }
    const { snap, viewed, tour, part, posted, steps, done, action } = shownSteps();
    const onAccent = t.accent_foreground ?? t.background;

    // A step as the sidebar draws a conversation: its mark (✓ done, ● now,
    // ○ to do) and title, then what it says; the step to do now has the
    // sidebar's selected tint.
    const step = (s, i) => v_flex().id(`step-${i}`).min_h(40).flex_none().px(10).py(5).gap(2).justify_center().rounded(8)
      .when(s.state === "now", (el) => el.bg(t.selected))
      .child(h_flex().min_w(0).gap(7).items_center()
        .child(s.state === "done"
          ? h_flex().w(12).flex_none().justify_center().child(svg("mods/workspace-chrome/check.svg").size(11).text_color(green))
          : sym(s.state === "now" ? "●" : "○").text_color(s.state === "now" ? t.accent : t.dim))
        .child(div().flex_1().min_w(0).truncate().text_size(12.2).text_color(s.state === "todo" ? t.muted : t.foreground)
          .when(s.state === "now", (el) => el.font_semibold()).child(s.title)))
      .child(div().pl(19).text_size(10.5).text_color(t.dim).child(s.sub));

    const go = (cx) => {
      const again = `${Date.now()}-${Math.random()}`;
      if (action.go === "files" || action.go === "guide") setShared(TAB, action.go);
      else if (action.go === "form") openOverlay({ mod: "review-page", kind: "dialog", width: 640, height: 560, props: { part: "submit", event: "COMMENT" } });
      else if (action.go === "accept") setShared(POST_ASK, { ...posted, accept_head: posted.head, nonce: again });
      else if (action.go === "again") setShared(POST_ASK, { ...posted, nonce: again });
      else if (action.go === "earlier") setShared(POST_ASK, { ...finishing(posted), nonce: again });
      else if (action.go === "next-part") {
        const index = (part?.index ?? 0) + 1;
        const seen = part?.seen ?? [];
        setShared(PART, { pr: tour.pr, snapshot: tour.snapshot, index, seen: seen.includes(index) ? seen : [...seen, index] });
      } else {
        const path = nextUnviewed(snap.files, viewed, shared(FILE)?.path);
        if (path) setShared(FILE, { pr: pr.url, snapshot: snap.snapshot, path });
      }
      cx.notify();
    };

    const c = pr.checks ?? {};
    const running = !!c.total && (c.state === "PENDING" || c.state === "EXPECTED");
    const checkTone = !c.total ? t.dim : c.state === "SUCCESS" ? green : c.state === "FAILURE" || c.state === "ERROR" ? t.blocked : running ? t.working : t.muted;
    const reviewers = pr.reviewers ?? [];
    const labels = pr.labels ?? [];
    const row = (id) => h_flex().id(id).h(24).flex_none().px(10).gap(7).items_center().rounded(8);

    return side
      .child(top(t, "Your review", `${done} of ${steps.length}`))
      .child(v_flex().flex_none().px(8).gap(3)
        .child(div().flex_none().mx(10).mb(5).h(3).rounded(2).bg(t.border)
          .child(div().h(3).rounded(2).bg(t.accent).w(`${(100 * done) / steps.length}%`)))
        .children(steps.map(step))
        .when(!!action, (el) => el.child(h_flex().id("review-action").mx(2).mt(6).h(30).flex_none().gap(8).rounded(8).bg(t.accent)
          .items_center().justify_center().cursor_pointer()
          .hover((s) => s.opacity(0.9))
          .on_click((_e, cx) => go(cx))
          .child(div().text_size(12.5).font_semibold().text_color(onAccent).child(action.label))
          .when(!!action.key, (el) => el.child(div().px(5).rounded(4).bg(fade(onAccent, "33")).text_size(10.5).text_color(onAccent).child(action.key))))))
      .child(div().flex_1())
      // Pinned at the foot, as the sidebar's Reviews are.
      .child(v_flex().flex_none().px(8).pt(8).pb(10).gap(3).border_t(1).border_color(t.border)
        .child(heading(t, "h-checks", "Checks", c.total || null, checkTone))
        .child(row("review-side-checks")
          .child(running
            ? h_flex().w(12).flex_none().justify_center().child(svg("mods/workspace-chrome/spinner.svg").size(11).text_color(t.working).spin(900))
            : sym("●").text_color(checkTone))
          .child(div().flex_1().min_w(0).truncate().text_size(12.2).text_color(t.foreground)
            .child(c.total ? `${c.passed} of ${c.total} passed` : "No checks")))
        .child(heading(t, "h-reviewers", "Reviewers", reviewers.length || null, t.dim).mt(5))
        .when(!reviewers.length, (el) => el.child(div().px(10).text_size(11).text_color(t.dim).child("No reviewers")))
        .children(reviewers.slice(0, REVIEWERS_SHOWN).map((r, i) => {
          const [ch, tone] = MARK[r.state] ?? ["○", "dim"];
          const color = tone === "green" ? green : t[tone];
          return row(`reviewer-${i}`)
            .child(sym(ch).text_color(color))
            .child(div().flex_1().min_w(0).truncate().text_size(12.2).text_color(t.foreground).child(r.name))
            .child(div().flex_none().text_size(10.5).text_color(r.state === "REQUESTED" ? t.dim : color).child(REVIEW[r.state] ?? r.state.toLowerCase()));
        }))
        .when(reviewers.length > REVIEWERS_SHOWN, (el) => el.child(div().px(10).text_size(11).text_color(t.dim).child(`and ${reviewers.length - REVIEWERS_SHOWN} more`)))
        .child(heading(t, "h-labels", "Labels", labels.length || null, t.dim).mt(5))
        .child(labels.length
          ? h_flex().flex_wrap().gap(4).px(10).py(2).children(labels.map((name) => div().px(6).rounded(5).border(1).border_color(t.border)
            .text_size(10.5).text_color(t.muted).child(name)))
          : div().px(10).text_size(11).text_color(t.dim).child("No labels")));
  }
}

// The sidebar's pieces: its top line ("Work"), small and dim; a section
// heading with its count pill and a rule.
function top(t, left, right) {
  return h_flex().h(31).flex_none().pl(16).pr(12).gap(8).items_center().text_size(11.5).text_color(t.dim)
    .child(div().child(left)).child(div().flex_1()).when(!!right, (el) => el.child(div().text_size(10.5).child(right)));
}

function pill(n, color) {
  return h_flex().h(15).px(5).flex_none().items_center().rounded(7).bg(fade(color, "24")).text_size(10.5).font_semibold().text_color(color).child(String(n));
}

function heading(t, id, label, count, color) {
  return h_flex().id(id).h(24).flex_none().px(6).gap(5).items_center().text_size(11)
    .child(div().font_semibold().text_color(t.muted).child(label))
    .when(count !== null && count !== undefined, (el) => el.child(pill(count, color)))
    .child(div().flex_1().h(1).bg(t.border));
}
