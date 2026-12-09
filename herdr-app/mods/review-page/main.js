// Review mode's middle column: the open pull request. With props
// { part: "bar" } it is the layout's top bar instead: the strip that drags
// the window, with the pull request's tabs (Description, Files, Guide,
// Checks) as the eric layout's tab bar draws its tabs.
// Review mode is the `review` layout (C-a p from `eric`, C-a p again goes
// back); docs/plans/active/2026-11-25-review-mode.md builds it step by step,
// and the Paper file "Review" (frames "E · Herdr look") is its design.
// It looks like the eric layout: this column is a pane card (review.json
// draws it) with an attention-pane header, and the bar is tab-bar's.
// review-nav shares the open pull request ("review-mode.open"), its snapshot
// ("review-mode.snapshot"), the picked file ("review-mode.file"), the tab
// ("review-mode.tab"), the snapshot's tour ("review-mode.tour") and the part
// of it shown ("review-mode.part"). The diff comes from the snapshot, never
// from the branch as it is now, in pieces of at most 2000 lines
// (bin/review-analyse).

import { View, div, svg, uniform_list } from "gpui-kit";
import { h_flex, v_flex, TextView } from "gpui-base";
import { appHome, checking, exec, home, props, readTextFile, run, settings, setShared, shared, theme, writeTextFile } from "herdr";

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

export default class ReviewPage extends View {
  init(_props, cx) {
    this.bar = props()?.part === "bar";
    this.diff = null; // { key, lines, more, loading, error, tooLarge }
    this.height = 0; // of the diff's box, which a uniform_list needs
    this.part = null; // the shown part's hunks: { key, rows, loading, error }
    this.guideHeight = 0;
    this.icons = false;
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

  render(cx) {
    const t = ink(theme());
    const pr = shared(OPEN);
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
    const rows = numbered(diff.lines);
    const count = rows.length + (diff.more || diff.loading || diff.error ? 1 : 0);
    // Rows can't hold click handlers (the app throws); the list's own
    // on_item_click gets the clicked row's key.
    const list = this.height > 0 && uniform_list("review-diff-lines", count, (i) => (i < rows.length ? `${diff.key}\n${i}` : `${diff.key}\nmore`), (range) => {
      const out = [];
      for (let i = range.start; i < range.end; i++) {
        const row = rows[i];
        if (!row) {
          out.push(h_flex().id(`diff-more-${i}`).h(ROW).px(12).items_center().cursor_pointer()
            .child(div().text_size(12).text_color(diff.error ? t.blocked : t.accent).child(diff.error ?? (diff.loading ? "Loading…" : "Load 2000 more lines"))));
        } else out.push(diffRow(t, row, `diff-${i}`));
      }
      return out;
    }).on_item_click((key, cx) => { if (key.endsWith("\nmore")) { this.more(file, cx); cx.notify(); } }).h(Math.max(0, this.height));
    return v_flex().flex_1().min_h(0).child(header)
      .child(div().id("review-diff-box").flex_1().min_h(0).overflow_hidden().rounded_bl(8).rounded_br(8)
        .on_size_change((size, cx) => {
          const height = size.height / (settings().zoom ?? 1);
          if (Math.abs(height - this.height) > 0.5) { this.height = height; cx.notify(); }
        })
        .when(!!list, (el) => el.child(list)));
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
function diffRow(t, row, id) {
  const code = (size) => div().font_family(mono()).text_size(size);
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
  return h_flex().id(id).h(ROW).items_center().when(!!tint, (el) => el.bg(tint))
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
