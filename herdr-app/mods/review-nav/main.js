// Review mode's left column: your open pull requests and review requests
// (step 2), then the open pull request's files (step 3) and tour (step 4).
// Review mode is the `review` layout (C-a p from `eric`, C-a p again goes
// back); docs/plans/active/2026-11-25-review-mode.md builds it step by step,
// and the Paper file "Review" (frames "E · Herdr look") is its design.
//
// The list is GitHub's issue search, the one `gh search prs` uses (it alone
// says when results may be incomplete), every page up to GitHub's 1000-result
// cap; then each pull request's details (merge verdict, checks, reviews) by
// node id. Loaded when Review mode opens and every 2 minutes while the window
// shows. j/k or the arrows move, Enter or a click opens: the open pull request
// goes to the shared OPEN for the other two columns.

import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { appHome, checking, exec, home, layoutOptions, openOverlay, props, readTextFile, settings, setShared, shared, theme, window, writeTextFile } from "herdr";

// The eric layout's look, as its sidebar (spaces-tree) draws it: this column
// is a frosted chrome card like the sidebar, with its headings, counts and
// two-line rows. The sidebar's greys move one step toward the text colour so
// small text reads on the frosted glass (spaces-tree's `ink`, copied: a mod
// cannot import another's file).
export function mixHex(a, b, k) {
  const ok = (c) => /^#[0-9a-f]{6}$/i.test(c ?? "");
  if (!ok(a) || !ok(b)) return a;
  const at = (c, i) => parseInt(c.slice(1 + 2 * i, 3 + 2 * i), 16);
  return "#" + [0, 1, 2].map((i) => Math.round(at(a, i) + (at(b, i) - at(a, i)) * k).toString(16).padStart(2, "0")).join("");
}
export const ink = (t) => ({ ...t, muted: mixHex(t.muted, t.foreground, 0.5), dim: mixHex(t.dim, t.foreground, 0.5) });
const fade = (hex, alpha) => (/^#[0-9a-f]{6}$/i.test(hex ?? "") ? hex + alpha : hex);

// GitHub's pull request icons (Lucide), as the sidebar draws its pull
// requests. svg() loads only files inside the app's folder, and this file is a
// link into the dotfiles repository, so init writes them beside it as hidden
// files (hidden files do not reload the mod).
export const PR_ICONS = {
  open: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M13 6h3a2 2 0 0 1 2 2v7"/><path d="M6 9v12"/></svg>',
  draft: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M18 6V5"/><path d="M18 11v-1"/><path d="M6 9v12"/></svg>',
};
const prIcon = (draft) => `mods/review-nav/.pr-${draft ? "draft" : "open"}.svg`;
// A write refused because another copy wrote first is fine once the file holds the icon.
async function writeIcons() {
  for (const [state, text] of Object.entries(PR_ICONS)) {
    const path = `${appHome()}/mods/review-nav/.pr-${state}.svg`;
    const current = await readTextFile(path).catch(() => null);
    if (current === text) continue;
    try {
      await writeTextFile(path, text, current);
    } catch (e) {
      if (await readTextFile(path).catch(() => null) !== text) throw e;
    }
  }
}


export const OPEN = "review-mode.open";
// The open pull request's snapshot ({ pr, status: "loading" | "ready" |
// "error", ...review-analyse snapshot }), the file its diff shows ({ pr,
// snapshot, path }) and its Viewed files ({ snapshot, paths }).
export const SNAPSHOT = "review-mode.snapshot", FILE = "review-mode.file", VIEWED = "review-mode.viewed";
// The open pull request's tab ("description", "files", "guide" or "checks";
// Files and Guide turn this column into the files or the tour's parts), and
// a Viewed click in the middle column ({ pr, snapshot, path, nonce }), which
// only this mod saves.
export const TAB = "review-mode.tab", TOGGLE = "review-mode.toggle";
// The snapshot's tour ({ pr, snapshot, status: "off" | "loading" | "ready" |
// "fallback" | "error", ...review-analyse tour }; "off" until asked for when
// tours are written on a click), the part of it shown ({ pr, snapshot,
// index, seen }), and a click on Write the tour ({ pr, snapshot, nonce }).
export const TOUR = "review-mode.tour", PART = "review-mode.part", ASK = "review-mode.ask-tour";
// The pull request's review threads as GitHub has them, placed on the
// snapshot ({ pr, snapshot, status, threads }, review-analyse threads), and
// what the middle column's comment panel shows (review-page's).
export const THREADS = "review-mode.threads", SUBJECT = "review-mode.subject";
const THREADS_TIMEOUT = 120000;
// Posting (bin/review-analyse submit and post): what the form or Comment now
// asks for ({ pr, snapshot, op, kind: "review" | "comment", event, body,
// drafts | draft, accept_head, nonce }), and how the post went (the same,
// with status "posting" | "done" | "changed" | "retargeted" | "blocked" |
// "own" | "closed" | "unknown" | "error", message, url, head, and the ids of
// the drafts posted). Only this mod posts.
export const POST_ASK = "review-mode.post-ask", POSTED = "review-mode.posted";
// The snapshot's findings ({ pr, snapshot, status, findings }: the tour's,
// and the last snapshot's carried over by review-analyse carry, each "open"
// or "stale"), and the marks put on them ({ pr, marks: { id: "invalid" } },
// review-page's).
export const FINDINGS = "review-mode.findings", MARKS = "review-mode.marks";
const SEVERITY = { red: 0, orange: 1, grey: 2 };
const POST_TIMEOUT = 180000;
const SNAPSHOT_TIMEOUT = 600000; // the first one clones the repository
// The agent has 5 minutes; review-analyse also reads the diff, or waits for
// a tour of the same snapshot already being written.
const TOUR_TIMEOUT = 480000;
export const PAGE = 100; // GitHub's most search results per page
export const CAP = 1000; // GitHub's search returns no more than this
// Pull requests per details query, and queries at once. GitHub's time grows
// with the pull requests in one query (1: 0.9 s, 6: 1.4 s, 18: 3.5 s; 50 long
// ones can time out, HTTP 502), so small queries run side by side.
const BATCH = 6, AT_ONCE = 4;
const REFRESH = 120000, CHECK = 15000;
// GitHub answers UNKNOWN until it has worked out a merge verdict (11 of 27
// pull requests on a first load), so those are asked again after these waits.
const RECHECKS = [5000, 10000, 20000];

export const SEARCHES = [
  { key: "review", title: "Needs your review", query: "is:pr is:open archived:false review-requested:@me" },
  { key: "mine", title: "Yours", query: "is:pr is:open archived:false author:@me" },
];

export const CHIPS = {
  ready: "Ready to merge", failing: "CI failing", running: "Checks running", conflicts: "Conflicts",
  changes: "Changes requested", review: "Review required", draft: "Draft", blocked: "Blocked", unknown: "Unknown",
};

// GitHub's merge verdict comes first: Ready to merge only when it says the
// pull request merges cleanly, never from an approval alone.
export function chip(pr) {
  if (pr.draft) return "draft";
  if (pr.mergeable === "CONFLICTING" || pr.mergeState === "DIRTY") return "conflicts";
  if (pr.checks?.state === "FAILURE" || pr.checks?.state === "ERROR") return "failing";
  if (pr.checks?.state === "PENDING" || pr.checks?.state === "EXPECTED") return "running";
  if (pr.reviewDecision === "CHANGES_REQUESTED") return "changes";
  if (pr.mergeState === "CLEAN" && pr.mergeable === "MERGEABLE") return "ready";
  if (pr.reviewDecision === "REVIEW_REQUIRED") return "review";
  if (pr.mergeState === "BLOCKED" || pr.mergeState === "BEHIND") return "blocked";
  return "unknown";
}

const searchArgs = (query, page) => ["api", "-X", "GET", "search/issues", "-f", `q=${query}`, "-f", "sort=updated", "-f", "order=desc", "-f", `per_page=${PAGE}`, "-f", `page=${page}`];

const DETAILS = `query($ids: [ID!]!) { nodes(ids: $ids) { ... on PullRequest {
  id number title url isDraft body createdAt repository { nameWithOwner } author { login }
  headRefName baseRefName additions deletions changedFiles mergeable mergeStateStatus reviewDecision
  labels(first: 100) { nodes { name } }
  reviewRequests(first: 20) { nodes { requestedReviewer { ... on User { login } ... on Team { name } ... on Bot { login } } } }
  latestReviews(first: 20) { nodes { author { login } state } }
  commits(last: 1) { nodes { commit { statusCheckRollup { state contexts {
    checkRunCount checkRunCountsByState { state count } statusContextCount statusContextCountsByState { state count } } } } } }
} } }`;
const detailArgs = (ids) => ["api", "graphql", "-f", `query=${DETAILS}`, ...ids.flatMap((id) => ["-f", `ids[]=${id}`])];

// gh's reply as JSON; a failure rejects with gh's own message.
function reply(result) {
  let data = null;
  try { data = JSON.parse(result.stdout); } catch { /* no JSON */ }
  if (result.code !== 0 && !data?.data) throw new Error((result.stderr || result.stdout || `gh exited ${result.code}`).trim());
  if (!data) throw new Error("gh gave no JSON");
  return data;
}

const PASSED = new Set(["SUCCESS", "NEUTRAL", "SKIPPED"]);

export function toPullRequest(n) {
  const rollup = n.commits?.nodes?.[0]?.commit?.statusCheckRollup;
  const counts = [...(rollup?.contexts?.checkRunCountsByState ?? []), ...(rollup?.contexts?.statusContextCountsByState ?? [])];
  const reviews = (n.latestReviews?.nodes ?? []).filter((r) => r?.author?.login).map((r) => ({ name: r.author.login, state: r.state }));
  const requested = (n.reviewRequests?.nodes ?? []).map((r) => r?.requestedReviewer?.login ?? r?.requestedReviewer?.name).filter(Boolean)
    .map((name) => ({ name, state: "REQUESTED" }));
  const pr = {
    id: n.id, number: n.number, title: n.title, url: n.url, repo: n.repository?.nameWithOwner ?? "",
    author: n.author?.login ?? "", base: n.baseRefName, head: n.headRefName, draft: n.isDraft === true,
    body: n.body ?? "", created: n.createdAt ?? null, additions: n.additions ?? 0, deletions: n.deletions ?? 0, files: n.changedFiles ?? 0,
    mergeable: n.mergeable ?? null, mergeState: n.mergeStateStatus ?? null, reviewDecision: n.reviewDecision ?? null,
    checks: {
      state: rollup?.state ?? null,
      passed: counts.filter((c) => PASSED.has(c.state)).reduce((sum, c) => sum + c.count, 0),
      total: (rollup?.contexts?.checkRunCount ?? 0) + (rollup?.contexts?.statusContextCount ?? 0),
    },
    labels: (n.labels?.nodes ?? []).map((l) => l?.name).filter(Boolean),
    reviewers: [...requested, ...reviews],
  };
  return { ...pr, chip: chip(pr) };
}

async function details(gh, ids) {
  const byId = new Map();
  const batches = [];
  for (let i = 0; i < ids.length; i += BATCH) batches.push(ids.slice(i, i + BATCH));
  let failed = false; // then start no more: GitHub may be throttling
  const next = async () => {
    for (let batch; !failed && (batch = batches.shift());) {
      try {
        for (const n of reply(await gh(detailArgs(batch))).data?.nodes ?? []) if (n?.id) byId.set(n.id, toPullRequest(n));
      } catch (e) {
        failed = true;
        throw e;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, batches.length) }, next));
  return byId;
}

// Every page of one search: node ids in GitHub's order, its total and
// whether GitHub said any page may be incomplete.
async function search(gh, query) {
  const ids = [];
  let total = 0, incomplete = false;
  for (let page = 1; page <= CAP / PAGE; page++) {
    const found = reply(await gh(searchArgs(query, page)));
    total = found.total_count ?? 0;
    incomplete ||= found.incomplete_results === true;
    for (const item of found.items ?? []) if (item?.node_id && !ids.includes(item.node_id)) ids.push(item.node_id);
    if ((found.items ?? []).length < PAGE || page * PAGE >= Math.min(total, CAP)) break;
  }
  return { ids, total, incomplete };
}

// The list: { at, sections: [{ key, title, prs, more, missing, incomplete }] },
// where `more` counts what GitHub found beyond what it returned, and `missing`
// those it found but gave no details for.
// gh(args) runs gh and resolves with { code, stdout, stderr }.
export async function loadPullRequests(gh) {
  const found = await Promise.all(SEARCHES.map(async (s) => ({ ...s, ...(await search(gh, s.query)) })));
  const byId = await details(gh, [...new Set(found.flatMap((s) => s.ids))]);
  return {
    at: Date.now(),
    sections: found.map((s) => ({
      key: s.key, title: s.title, incomplete: s.incomplete, more: Math.max(0, s.total - s.ids.length),
      missing: s.ids.filter((id) => !byId.has(id)).length,
      prs: s.ids.map((id) => byId.get(id)).filter(Boolean),
    })),
  };
}

// The list with its UNKNOWN merge verdicts asked again: { list, unknown },
// `unknown` counting those GitHub still hasn't decided.
export async function recheckUnknown(gh, list) {
  const ids = list.sections.flatMap((s) => s.prs).filter((p) => p.mergeState === "UNKNOWN").map((p) => p.id);
  if (!ids.length) return { list, unknown: 0 };
  const fresh = await details(gh, [...new Set(ids)]);
  const next = { ...list, sections: list.sections.map((s) => ({ ...s, prs: s.prs.map((p) => fresh.get(p.id) ?? p) })) };
  return { list: next, unknown: next.sections.flatMap((s) => s.prs).filter((p) => p.mergeState === "UNKNOWN").length };
}

// The open pull request as the list has it now; marked `gone` once it is no
// longer listed (merged, closed, or no longer waiting for your review).
export function openNow(open, list) {
  if (!open) return null;
  const now = list.sections.flatMap((s) => s.prs).find((p) => p.id === open.id || p.url === open.url);
  return now ?? (open.gone ? open : { ...open, gone: true });
}

// The last list, kept in a file so Review mode opens on it while a fresh one
// loads: C-a p restarts this mod, and GitHub takes seconds. The eric layout's
// copy ({ part: "warm" }) refreshes it every 2 minutes, so it is at most that
// old; a copy's own storage would not reach the other. Only a list shaped as
// loadPullRequests makes it is drawn.
const KEPT_VERSION = 1, KEPT_MAX = 512 * 1024;
const keptPath = () => `${home()}/.cache/herdr-review/list.json`;
const text = (v) => typeof v === "string";
const keptPr = (p) => text(p?.id) && text(p.url) && text(p.title) && text(p.repo) && text(p.body) && Number.isInteger(p.number)
  && p.chip in CHIPS && Array.isArray(p.labels) && p.labels.every(text)
  && Array.isArray(p.reviewers) && p.reviewers.every((r) => text(r?.name) && text(r.state));

export function keptList(stored) {
  try {
    const kept = JSON.parse(stored ?? "null");
    const list = kept?.version === KEPT_VERSION ? kept.list : null;
    if (!Array.isArray(list?.sections)) return null;
    const fine = list.sections.every((s) => text(s?.key) && text(s.title) && Array.isArray(s.prs) && s.prs.every(keptPr));
    return fine ? list : null;
  } catch {
    return null;
  }
}

// The key's move through the list (1 or -1), "open", "back" (Esc, to the
// list from the Files view), "viewed" (v), "approve" (a) or "changes" (r),
// which only open the review form, or null for any key the list leaves alone: everything with Ctrl, Alt, Cmd or Shift, so chords like C-a p reach
// their bindings.
export function navKey(e) {
  const m = e?.modifiers ?? {};
  if (m.control || m.alt || m.platform || m.function || m.shift) return null;
  return { j: 1, down: 1, k: -1, up: -1, enter: "open", escape: "back", v: "viewed", a: "approve", r: "changes" }[e?.key] ?? null;
}

// Review mode's settings (review.json's options, in Settings > Look): whether
// a tour is written when a pull request opens or on a click, and its model.
export function tourSettings() {
  const o = layoutOptions() ?? {};
  return { auto: o.tours !== "click", model: typeof o.tour_model === "string" ? o.tour_model : null };
}

// The open pull request's tour, if it is of the snapshot shown.
export function tourOf(pr, snap) {
  const tour = shared(TOUR);
  return pr && snap?.status === "ready" && snap.pr === pr.url && tour?.pr === pr.url && tour.snapshot === snap.snapshot ? tour : null;
}

// The part of a ready tour shown ({ index, seen }), the first until one is
// picked; showPart moves to another, counting it as seen.
export function partOf(tour) {
  const p = shared(PART);
  return p?.pr === tour.pr && p.snapshot === tour.snapshot && p.index < tour.parts.length ? p : { index: 0, seen: [] };
}

export function showPart(tour, index) {
  const seen = partOf(tour).seen;
  setShared(PART, { pr: tour.pr, snapshot: tour.snapshot, index, seen: seen.includes(index) ? seen : [...seen, index] });
}

// The pull request's state file (docs/HERDR-APP.md, "State of a pull
// request's review"): one per pull request, kept per snapshot, under 1 MiB.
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

export function viewedIn(text, link, snapshot) {
  const state = text ? parseState(text) : null;
  if (!state || !samePr(state.pr, link)) return [];
  const viewed = state.snapshots?.[snapshot]?.viewed;
  return Array.isArray(viewed) ? viewed.filter((p) => typeof p === "string") : [];
}

// The file's text with `path` ticked (or unticked) in that snapshot,
// everything else as it was.
export function withViewed(text, link, snapshot, path, on) {
  const state = text ? parseState(text) : { pr: link, snapshots: {} };
  if (!state || typeof state !== "object") throw new Error("the review's state file is not readable JSON");
  if (!samePr(state.pr, link)) throw new Error("the review's state file belongs to another pull request");
  const snapshots = { ...(state.snapshots ?? {}) };
  const entry = { ...(snapshots[snapshot] ?? {}) };
  const viewed = new Set(viewedIn(text, link, snapshot));
  if (on) viewed.add(path);
  else viewed.delete(path);
  snapshots[snapshot] = { ...entry, viewed: [...viewed] };
  return JSON.stringify({ ...state, snapshots }, null, 1);
}

// The findings an earlier snapshot of this pull request kept, its latest
// one's, still open there: what a new snapshot carries over.
export function earlierFindings(text, link, snapshot) {
  const state = text ? parseState(text) : null;
  if (!state || !samePr(state.pr, link)) return [];
  const before = Object.entries(state.snapshots ?? {}).filter(([id, s]) => id !== snapshot && Array.isArray(s?.findings))
    .sort(([, a], [, b]) => (b.at ?? 0) - (a.at ?? 0))[0]?.[1];
  return (before?.findings ?? []).filter((f) => f?.status === "open" && typeof f.id === "string");
}

// The file's text with a snapshot's findings kept, and when.
export function withFindings(text, link, snapshot, findings, at) {
  const state = text ? parseState(text) : { pr: link, snapshots: {} };
  if (!state || typeof state !== "object") throw new Error("the review's state file is not readable JSON");
  if (!samePr(state.pr, link)) throw new Error("the review's state file belongs to another pull request");
  const snapshots = { ...(state.snapshots ?? {}) };
  snapshots[snapshot] = { ...(snapshots[snapshot] ?? {}), findings, at };
  return JSON.stringify({ ...state, snapshots }, null, 1);
}

// Open findings in a file, not marked invalid, and the worst one's severity.
export function findingsIn(findings, marks, path) {
  const open = (findings ?? []).filter((f) => f.path === path && f.status === "open" && marks?.[f.id] !== "invalid");
  return { count: open.length, worst: open.map((f) => f.severity).sort((a, b) => (SEVERITY[a] ?? 3) - (SEVERITY[b] ?? 3))[0] ?? null };
}

// Saves one tick: read, change, write only if nobody saved in between; if
// someone did, read their save and re-apply just this tick.
// disk: { read(path), write(path, text, expected) }, as readTextFile and
// writeTextFile.
export async function saveViewed(disk, home, link, snapshot, path, on) {
  const file = statePath(home, link);
  for (let attempt = 0; ; attempt++) {
    const before = await disk.read(file);
    const after = withViewed(before, link, snapshot, path, on);
    if (utf8Bytes(after) > MAX_STATE) throw new Error("the review's state file would pass 1 MiB; tick not saved");
    try {
      await disk.write(file, after, before);
      return viewedIn(after, link, snapshot);
    } catch (e) {
      if (attempt >= 2) throw e;
    }
  }
}

// Saves a snapshot's findings, as saveViewed saves a tick, while `current()`
// says they are still the ones to keep.
export async function saveFindings(disk, home, link, snapshot, findings, at, current = () => true) {
  const file = statePath(home, link);
  for (let attempt = 0; ; attempt++) {
    if (!current()) return;
    const before = await disk.read(file);
    const after = withFindings(before, link, snapshot, findings, at);
    if (utf8Bytes(after) > MAX_STATE) throw new Error("the review's state file would pass 1 MiB; findings not kept");
    if (!current()) return; // and again after the read, which can take a while
    try {
      await disk.write(file, after, before);
      return;
    } catch (e) {
      if (attempt >= 2) throw e;
    }
  }
}

const gh = (args) => exec("gh", args, { timeout: 60000 });
// review-analyse (bin/review-analyse) snapshots the pull request; the app runs
// it without a login shell, so by its linked path.
const analyse = (args, timeout) => exec(`${home()}/.local/bin/review-analyse`, args, { timeout });
const answer = (result) => {
  if (result.code !== 0) throw new Error((result.stderr || `review-analyse exited ${result.code}`).trim().replace(/^review-analyse: /, ""));
  return JSON.parse(result.stdout);
};

export default class ReviewNav extends View {
  init(_props, cx) {
    this.list = null;
    this.error = null;
    this.loading = false;
    this.warm = props()?.part === "warm";
    this.icons = false;
    if (!checking()) {
      cx.spawn(async (cx) => {
        try {
          await writeIcons();
          this.icons = true;
        } catch { /* the branch icon stands in */ }
        cx.notify();
      });
    }
    if (this.warm) {
      if (checking()) return;
      // Loads when the saved list is 2 minutes old and the window shows,
      // looked at every 15 s (no GitHub call): coming back from Review mode
      // restarts this copy, and a hidden window skips loads until it shows.
      this.savedAt = 0; // the newest list in the file
      this.triedAt = 0; // the last load started, so a failing one waits too
      const due = (cx) => {
        if (window()?.visible !== false && !this.loading && Date.now() - Math.max(this.savedAt, this.triedAt) >= REFRESH) {
          this.triedAt = Date.now();
          this.load(cx);
        }
      };
      cx.spawn(async (cx) => {
        this.savedAt = keptList(await readTextFile(keptPath()).catch(() => null))?.at ?? 0;
        due(cx);
      });
      cx.timer.every(CHECK, due);
      return;
    }
    this.selected = shared(OPEN)?.url ?? null;
    this.toggled = shared(TOGGLE)?.nonce ?? null; // a click from before a restart is not replayed
    this.asked = shared(ASK)?.nonce ?? null;
    this.postAsked = shared(POST_ASK)?.nonce ?? null;
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.scroll = ScrollHandle.new();
    this.fileScroll = ScrollHandle.new();
    this.partScroll = ScrollHandle.new();
    if (checking()) return;
    // A snapshot still loading when a layout switch restarted this mod has
    // nobody left to finish it: take it again.
    const open = shared(OPEN), snap = shared(SNAPSHOT);
    if (open && snap?.pr === open.url && snap.status === "loading") this.snapshot(open, cx);
    // Or stopped between the snapshot and reading its Viewed ticks.
    else if (open && snap?.pr === open.url && snap.status === "ready" && !(shared(VIEWED)?.snapshot === snap.snapshot && shared(VIEWED)?.pr === open.url)) this.readViewed(open.url, snap.snapshot, cx);
    // A tour still being written is asked for again (review-analyse waits for
    // the one already running), and one never asked for as the settings say.
    // A post a layout switch cut off carries on, never sending again what
    // lost its answer (review-analyse's --resume).
    const posted = shared(POSTED);
    if (posted?.status === "posting") this.post(posted, true, cx);
    // Threads still loading, or never asked for, are read again.
    const said = shared(THREADS);
    if (open && snap?.pr === open.url && snap.status === "ready" && !(said?.pr === open.url && said.snapshot === snap.snapshot && said.status !== "loading")) this.threads(open.url, snap.snapshot, cx);
    const toured = tourOf(open, snap)?.status;
    if (open && snap?.pr === open.url && snap.status === "ready" && (toured === "loading" || toured === undefined)) this.tourOrWait(open.url, snap.snapshot, toured === "loading", cx);
    // Findings not worked out yet for a tour that is in (or off).
    const found = shared(FINDINGS);
    if (open && snap?.pr === open.url && snap.status === "ready" && toured && toured !== "loading"
      && !(found?.pr === open.url && found.snapshot === snap.snapshot && found.status !== "loading")) this.findings(open.url, snap.snapshot, tourOf(open, snap), cx);
    cx.spawn(async (cx) => {
      const kept = keptList(await readTextFile(keptPath()).catch(() => null));
      if (!kept || this.list) return; // a fresh list came first
      this.list = kept;
      this.selected ??= this.prs()[0]?.url ?? null;
      cx.notify();
    });
    this.load(cx);
    cx.timer.every(REFRESH, (cx) => { if (window()?.visible !== false) this.load(cx); });
  }

  load(cx) {
    if (this.loading) return;
    this.loading = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        this.fresh(await loadPullRequests(gh), cx);
        this.error = null;
        this.recheck(cx, 0);
      } catch (e) {
        this.error = String(e?.message ?? e).split("\n")[0];
      }
      this.loading = false;
      cx.notify();
    });
  }

  recheck(cx, attempt) {
    if (attempt >= RECHECKS.length || !this.prs().some((p) => p.mergeState === "UNKNOWN")) return;
    const at = this.list.at;
    cx.timer.after(RECHECKS[attempt], (cx) => cx.spawn(async (cx) => {
      try {
        const { list } = await recheckUnknown(gh, this.list);
        if (this.list.at !== at) return; // a full refresh came in meanwhile
        this.fresh(list, cx);
        cx.notify();
        this.recheck(cx, attempt + 1);
      } catch { /* the next refresh asks again */ }
    }));
  }

  // Shows a freshly loaded list and keeps it for the next start.
  fresh(list, cx) {
    this.show(list);
    const stored = JSON.stringify({ version: KEPT_VERSION, list });
    // Too big: an empty file, as an older list would be wrong.
    const text = utf8Bytes(stored) <= KEPT_MAX ? stored : "";
    cx.spawn(async () => {
      const path = keptPath();
      // Newest wins: a recheck keeps its load's time, and a full refresh may
      // have saved since. A write refused because another came in between
      // reads again once.
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const before = await readTextFile(path);
          if (keptList(before)?.at > list.at) return;
          await writeTextFile(path, text, before);
          this.savedAt = Math.max(this.savedAt ?? 0, list.at);
          return;
        } catch { /* read again */ }
      }
    });
  }

  show(list) {
    this.list = list;
    const open = shared(OPEN);
    const now = openNow(open, list);
    // The eric layout's copy only keeps the file; Review mode's decides.
    if (!this.warm && open && JSON.stringify(now) !== JSON.stringify(open)) setShared(OPEN, now);
    if (!this.prs().some((p) => p.url === this.selected)) this.selected = this.prs()[0]?.url ?? null;
  }

  prs() {
    return this.list?.sections.flatMap((s) => s.prs) ?? [];
  }

  move(step) {
    const prs = this.prs();
    if (!prs.length) return;
    const at = prs.findIndex((p) => p.url === this.selected);
    const next = Math.min(prs.length - 1, Math.max(0, at + step));
    this.selected = prs[next].url;
    this.reveal(next);
  }

  // The list's children are each section's heading, notes and rows.
  reveal(index) {
    let child = 0, seen = 0;
    for (const s of this.list.sections) {
      child += 1 + (s.more ? 1 : 0) + (s.incomplete ? 1 : 0) + (s.missing ? 1 : 0);
      if (index < seen + s.prs.length) return this.scroll.scroll_to_item(child + index - seen);
      child += s.prs.length;
      seen += s.prs.length;
    }
  }

  // Opening shows the pull request's Description tab, with this list still
  // here, and takes its snapshot for the Files tab.
  open(pr, cx) {
    if (!pr) return;
    this.selected = pr.url;
    setShared(OPEN, pr);
    setShared(TAB, "description");
    setShared(FILE, null);
    setShared(VIEWED, null);
    setShared(TOUR, null);
    setShared(PART, null);
    setShared(THREADS, null);
    setShared(SUBJECT, null);
    setShared(FINDINGS, null);
    this.snapshot(pr, cx);
  }

  // Takes a snapshot (SNAPSHOT); once in, its first file waits in FILE for
  // the Files tab.
  snapshot(pr, cx) {
    // Each request is its own: a slower earlier one never wins.
    const request = `${Date.now()}-${Math.random()}`;
    setShared(SNAPSHOT, { pr: pr.url, status: "loading", request });
    cx.spawn(async (cx) => {
      let next;
      try {
        next = { ...answer(await analyse(["snapshot", pr.url], SNAPSHOT_TIMEOUT)), status: "ready" };
      } catch (e) {
        next = { pr: pr.url, status: "error", error: String(e?.message ?? e).split("\n")[0] };
      }
      if (shared(SNAPSHOT)?.request !== request) return; // opened again, or another pull request
      setShared(SNAPSHOT, next);
      if (next.status === "ready") {
        const file = shared(FILE);
        const kept = file?.pr === pr.url && next.files.some((f) => f.path === file.path);
        if (next.files.length) setShared(FILE, { pr: pr.url, snapshot: next.snapshot, path: kept ? file.path : next.files[0].path });
        this.readViewed(pr.url, next.snapshot, cx);
        this.threads(pr.url, next.snapshot, cx);
        this.tourOrWait(pr.url, next.snapshot, false, cx);
      }
      cx.notify();
    });
  }

  // Reads the review threads (THREADS), placed on the snapshot.
  threads(url, snapshot, cx) {
    const request = `${Date.now()}-${Math.random()}`;
    setShared(THREADS, { pr: url, snapshot, status: "loading", request });
    cx.spawn(async (cx) => {
      let next;
      try {
        next = { ...answer(await analyse(["threads", url, snapshot], THREADS_TIMEOUT)), status: "ready" };
      } catch (e) {
        next = { pr: url, snapshot, status: "error", error: String(e?.message ?? e).split("\n")[0] };
      }
      if (shared(THREADS)?.request !== request) return; // opened again, or another pull request
      setShared(THREADS, next);
      cx.notify();
    });
  }

  // Posts a review or one draft, as the person confirmed it; `resume` after
  // a restart.
  post(ask, resume, cx) {
    const request = `${Date.now()}-${Math.random()}`;
    const keep = { pr: ask.pr, snapshot: ask.snapshot, op: ask.op, kind: ask.kind, event: ask.event, body: ask.body, drafts: ask.drafts, draft: ask.draft, accept_head: ask.accept_head ?? null, finish: !!ask.finish };
    setShared(POSTED, { ...keep, status: "posting", request });
    // A post being finished needs only its id: review-analyse has the rest.
    // --x=value: a summary like "---" is not an option.
    const args = ask.finish ? [ask.kind === "review" ? "submit" : "post", ask.pr, ask.snapshot, "--op", ask.op]
      : ask.kind === "review"
        ? ["submit", ask.pr, ask.snapshot, "--op", ask.op, "--event", ask.event, `--body=${ask.body ?? ""}`, `--drafts=${JSON.stringify(ask.drafts ?? [])}`]
        : ["post", ask.pr, ask.snapshot, "--op", ask.op, `--draft=${JSON.stringify(ask.draft)}`];
    if (ask.accept_head) args.push("--accept-head", ask.accept_head);
    if (resume) args.push("--resume");
    cx.spawn(async (cx) => {
      let next;
      try {
        // What was sent stays in drafts/draft; what GitHub has, in posted.
        const { drafts: posted, ...told } = answer(await analyse(args, POST_TIMEOUT));
        next = { ...keep, ...told, posted: posted ?? [] };
      } catch (e) {
        next = { ...keep, status: "error", message: String(e?.message ?? e).split("\n")[0] };
      }
      if (shared(POSTED)?.request === request) setShared(POSTED, next);
      cx.notify();
    });
  }

  // Opens the review form (review-page's { part: "submit" }) on a pull
  // request whose snapshot is in.
  openForm(event) {
    const open = shared(OPEN), snap = shared(SNAPSHOT);
    if (!open || snap?.status !== "ready" || snap.pr !== open.url) return;
    openOverlay({ mod: "review-page", kind: "dialog", width: 640, height: 560, props: { part: "submit", event } });
  }

  // Asks for the tour now, or, when tours are written on a click, marks it
  // "off" until Write the tour asks (ASK).
  tourOrWait(url, snapshot, asked, cx) {
    if (asked || tourSettings().auto) this.tour(url, snapshot, cx);
    else {
      setShared(TOUR, { pr: url, snapshot, status: "off" });
      this.findings(url, snapshot, null, cx);
    }
  }

  // The snapshot's findings (FINDINGS): the tour's, then the last snapshot's
  // still open there, carried over (review-analyse carry); kept in the state
  // file for the next.
  findings(url, snapshot, tour, cx) {
    const request = `${Date.now()}-${Math.random()}`;
    setShared(FINDINGS, { pr: url, snapshot, status: "loading", request });
    cx.spawn(async (cx) => {
      let next;
      try {
        const fresh = tour?.status === "ready" ? (tour.findings ?? []).map((f) => ({ ...f, status: "open" })) : [];
        const before = earlierFindings(await readTextFile(statePath(home(), url)).catch(() => null), url, snapshot)
          .filter((f) => !fresh.some((x) => x.id === f.id));
        const carried = before.length ? answer(await analyse(["carry", url, snapshot, `--findings=${JSON.stringify(before)}`], 60000)).findings : [];
        const all = [...fresh, ...carried];
        // A newer run started meanwhile: its findings are the ones to keep.
        if (shared(FINDINGS)?.request !== request) return;
        let error = null;
        try {
          await saveFindings({ read: readTextFile, write: writeTextFile }, home(), url, snapshot, all, Date.now(), () => shared(FINDINGS)?.request === request);
        } catch (e) {
          error = String(e?.message ?? e).split("\n")[0]; // still shown, just not kept for the next push
        }
        next = { pr: url, snapshot, status: "ready", findings: all, error };
      } catch (e) {
        next = { pr: url, snapshot, status: "error", error: String(e?.message ?? e).split("\n")[0], findings: [] };
      }
      if (shared(FINDINGS)?.request !== request) return;
      setShared(FINDINGS, next);
      cx.notify();
    });
  }

  // Asks an agent for the snapshot's overview and tour (TOUR); review-analyse
  // keeps a written tour, so asking again for the same snapshot is free.
  tour(url, snapshot, cx) {
    const request = `${Date.now()}-${Math.random()}`;
    const { model } = tourSettings();
    setShared(TOUR, { pr: url, snapshot, status: "loading", request });
    cx.spawn(async (cx) => {
      let next;
      try {
        next = answer(await analyse(["tour", url, snapshot, ...(model ? ["--model", model] : [])], TOUR_TIMEOUT));
      } catch (e) {
        next = { pr: url, snapshot, status: "error", error: String(e?.message ?? e).split("\n")[0] };
      }
      if (shared(TOUR)?.request !== request) return; // opened again, or another pull request
      setShared(TOUR, next);
      this.findings(url, snapshot, next, cx);
      cx.notify();
    });
  }

  readViewed(url, snapshot, cx) {
    cx.spawn(async (cx) => {
      const text = await readTextFile(statePath(home(), url)).catch(() => null);
      // Unless a tick saved meanwhile (it set VIEWED from a newer read).
      const v = shared(VIEWED);
      if (shared(SNAPSHOT)?.snapshot === snapshot && shared(SNAPSHOT)?.pr === url && !(v?.snapshot === snapshot && v.pr === url)) {
        setShared(VIEWED, { pr: url, snapshot, paths: viewedIn(text, url, snapshot) });
      }
      cx.notify();
    });
  }

  inFiles() {
    return shared(TAB) === "files" && !!shared(OPEN);
  }

  inGuide() {
    return shared(TAB) === "guide" && !!shared(OPEN);
  }

  // Moves through the tour's parts.
  movePart(step) {
    const tour = tourOf(shared(OPEN), shared(SNAPSHOT));
    if (tour?.status !== "ready") return;
    const next = Math.min(tour.parts.length - 1, Math.max(0, partOf(tour).index + step));
    showPart(tour, next);
    this.partScroll.scroll_to_item(next);
  }

  snapshotFiles() {
    const snap = shared(SNAPSHOT);
    return snap?.status === "ready" && snap.pr === shared(OPEN)?.url ? snap.files : [];
  }

  pick(step) {
    const snap = shared(SNAPSHOT);
    const files = this.snapshotFiles();
    if (!files.length) return;
    const at = files.findIndex((f) => f.path === shared(FILE)?.path);
    const next = Math.min(files.length - 1, Math.max(0, at + step));
    setShared(FILE, { pr: snap.pr, snapshot: snap.snapshot, path: files[next].path });
    this.fileScroll.scroll_to_item(next);
  }

  // Ticks or unticks Viewed in the state file; the tick shows once saved.
  tick(path, cx) {
    const snap = shared(SNAPSHOT);
    if (snap?.status !== "ready" || !path) return;
    // A second press before the first is saved undoes it, so it counts from
    // the first's intent, not from the screen.
    this.pending ??= new Map();
    const key = `${snap.snapshot}\n${path}`;
    const on = this.pending.has(key) ? !this.pending.get(key).on : !(shared(VIEWED)?.paths ?? []).includes(path);
    const press = (this.presses = (this.presses ?? 0) + 1);
    this.pending.set(key, { on, press });
    // One save at a time, in order; each in its own task (its cx may wait).
    const before = this.saving ?? Promise.resolve();
    let done;
    this.saving = new Promise((resolve) => { done = resolve; });
    cx.spawn(async (cx) => {
      await before;
      try {
        const paths = await saveViewed({ read: readTextFile, write: writeTextFile }, home(), snap.pr, snap.snapshot, path, on);
        if (shared(SNAPSHOT)?.snapshot === snap.snapshot && shared(SNAPSHOT)?.pr === snap.pr) setShared(VIEWED, { pr: snap.pr, snapshot: snap.snapshot, paths });
        this.error = null;
      } catch (e) {
        this.error = String(e?.message ?? e).split("\n")[0];
      }
      if (this.pending.get(key)?.press === press) this.pending.delete(key); // no later press waiting
      done();
      cx.notify();
    });
  }

  key(e, cx) {
    const step = navKey(e);
    if (step === null) return;
    if (step === "approve" || step === "changes") {
      this.openForm(step === "approve" ? "APPROVE" : "REQUEST_CHANGES");
      return;
    }
    if (this.inFiles()) {
      if (step === "back") setShared(TAB, "description");
      else if (step === "viewed") this.tick(shared(FILE)?.path, cx);
      else if (typeof step === "number") this.pick(step);
    } else if (this.inGuide()) {
      if (step === "back") setShared(TAB, "description");
      else if (typeof step === "number") this.movePart(step);
    } else if (step === "open") {
      // Enter on the open pull request goes on to its files.
      const pr = this.prs().find((p) => p.url === this.selected);
      if (pr && pr.url === shared(OPEN)?.url) {
        setShared(TAB, "files");
        if (shared(SNAPSHOT)?.status === "error") this.snapshot(pr, cx); // try again
      } else this.open(pr, cx);
    } else if (typeof step === "number") this.move(step);
    cx.notify();
  }

  render(cx) {
    if (this.warm) return div();
    // A Viewed click from the middle column (review-page), saved here once.
    const toggle = shared(TOGGLE);
    if (toggle && toggle.nonce !== this.toggled) {
      this.toggled = toggle.nonce;
      const snap = shared(SNAPSHOT);
      if (snap?.pr === toggle.pr && snap.snapshot === toggle.snapshot) this.tick(toggle.path, cx);
    }
    // The comment panel closed: the keyboard comes back to the list, after
    // this render (the app refuses focus during one).
    const subject = shared(SUBJECT) ?? null;
    if (this.subject && !subject) cx.timer.after(0, () => this.handle.focus());
    this.subject = subject;
    // A review or a draft to post, from the form or the comment panel.
    const posting = shared(POST_ASK);
    if (posting && posting.nonce !== this.postAsked) {
      this.postAsked = posting.nonce;
      if (shared(POSTED)?.status !== "posting" || shared(POSTED)?.op === posting.op) this.post(posting, false, cx);
    }
    // Write the tour, clicked in the middle column.
    const ask = shared(ASK);
    if (ask && ask.nonce !== this.asked) {
      this.asked = ask.nonce;
      const tour = tourOf(shared(OPEN), shared(SNAPSHOT));
      if (tour?.pr === ask.pr && tour.snapshot === ask.snapshot && tour.status === "off") this.tour(ask.pr, ask.snapshot, cx);
    }
    const t = ink(theme());
    // The sidebar's base: 13 px, medium weight; the card round it is the
    // layout's (review.json), chrome on chrome as the eric sidebar paints it.
    return v_flex().id("review-nav").size_full().min_h(0).bg(t.chrome).text_size(13).font_medium().track_focus(this.handle)
      .on_key_down((e, cx) => this.key(e, cx))
      .children(this.inFiles() ? this.renderFiles(t) : this.inGuide() ? this.renderGuide(t) : this.renderList(t));
  }

  renderList(t) {
    const open = shared(OPEN)?.url;
    const note = (id, text, color) => div().id(id).flex_none().px(10).py(2).text_size(11).text_color(color).child(text);
    // reveal() counts these children: each section's heading, its notes, its rows.
    const rows = [];
    for (const s of this.list?.sections ?? []) {
      rows.push(heading(t, `h-${s.key}`, s.title, s.prs.length, s.key === "review" ? t.done : t.dim).when(rows.length > 0, (el) => el.mt(8)));
      if (s.more) rows.push(note(`more-${s.key}`, `${s.more} more on GitHub`, t.muted));
      if (s.incomplete) rows.push(note(`partial-${s.key}`, "GitHub's search may be missing pull requests", t.working));
      if (s.missing) rows.push(note(`missing-${s.key}`, `${s.missing} could not be loaded`, t.working));
      for (const p of s.prs) rows.push(this.prRow(p, s.key, open, t));
    }
    const count = this.prs().length;
    const status = this.error ? this.error : this.loading && !this.list ? "Loading your pull requests…" : this.list && !count && !this.list.sections.some((s) => s.missing) ? "No open pull requests." : null;
    return [
      top(t, div().child("Pull requests"), this.loading && !!this.list ? working(t, "Refreshing") : null),
      ...(status ? [div().flex_none().px(16).pb(8).text_size(12).text_color(this.error ? t.blocked : t.muted).child(status)] : []),
      v_flex().id("review-nav-list").flex_1().min_h(0).px(8).pb(14).gap(3).overflow_y_scrollbar().track_scroll(this.scroll).children(rows),
      foot(t, count ? `${count} pull request${count === 1 ? "" : "s"}` : "", "j k move · ↵ open"),
    ];
  }

  // A pull request as the sidebar draws a conversation: its icon in its
  // state's colour and its title, then its repository, number and state.
  // The keyboard's row has the sidebar's selected tint; the open one says so.
  prRow(p, key, open, t) {
    const tone = toneOf(t, p.chip);
    const here = p.url === this.selected;
    return v_flex().id(`pr-${key}-${p.id}`).h(40).flex_none().px(10).gap(2).justify_center().rounded(8).cursor_pointer()
      .when(here, (el) => el.bg(t.selected))
      .when(!here, (el) => el.hover((st) => st.bg(t.hover)))
      .on_click((_e, cx) => { this.handle.focus(); this.open(p, cx); cx.notify(); })
      .child(h_flex().min_w(0).gap(7).items_center()
        .child(svg(this.icons ? prIcon(p.draft) : "mods/workspace-chrome/git-branch.svg").size(12).flex_none().text_color(tone))
        .child(div().flex_1().min_w(0).truncate().text_size(12.2).text_color(p.draft ? t.muted : t.foreground)
          .when(p.url === open, (el) => el.font_semibold()).child(p.title))
        .when(p.url === open, (el) => el.child(div().flex_none().text_size(10.5).text_color(t.accent).child("open"))))
      .child(h_flex().pl(19).min_w(0).text_size(10.5)
        .child(div().min_w(0).truncate().text_color(t.dim).child(`${p.repo.split("/").pop()} #${p.number} · `))
        .child(div().flex_none().font_semibold().text_color(tone).child(CHIPS[p.chip])));
  }

  // What the Files list says above the files: an error, the snapshot coming,
  // or findings that couldn't be kept for the next push.
  filesStatus() {
    const snap = shared(SNAPSHOT);
    const found = shared(FINDINGS);
    const unkept = found?.pr === snap?.pr && found?.snapshot === snap?.snapshot ? found.error : null;
    return this.error ?? (snap?.status === "loading" ? "Taking a snapshot…" : snap?.status === "error" ? snap.error : unkept ?? null);
  }

  renderFiles(t) {
    const snap = shared(SNAPSHOT);
    const files = this.snapshotFiles();
    const v = shared(VIEWED);
    const viewed = new Set(v && snap?.status === "ready" && v.snapshot === snap.snapshot && v.pr === snap.pr ? v.paths : []);
    const at = shared(FILE)?.path;
    const status = this.filesStatus();
    const found = shared(FINDINGS);
    const findings = found?.pr === snap?.pr && found?.snapshot === snap?.snapshot ? found.findings ?? [] : [];
    const marks = shared(MARKS)?.pr === snap?.pr ? shared(MARKS).marks : {};
    const tone = { red: t.blocked, orange: t.done, grey: t.dim };
    const rows = files.map((f, i) => {
      const bugs = findingsIn(findings, marks, f.path);
      const slash = f.path.lastIndexOf("/");
      const seen = viewed.has(f.path);
      const on = f.path === at;
      return v_flex().id(`file-${i}`).h(40).flex_none().px(10).gap(2).justify_center().rounded(8).cursor_pointer()
        .when(on, (el) => el.bg(t.selected))
        .when(!on, (el) => el.hover((st) => st.bg(t.hover)))
        .on_click((_e, cx) => { this.handle.focus(); setShared(FILE, { pr: snap.pr, snapshot: snap.snapshot, path: f.path }); cx.notify(); })
        .child(h_flex().min_w(0).gap(7).items_center()
          .child(div().id(`tick-${i}`).w(12).flex_none().cursor_pointer()
            .on_click((_e, cx) => { this.handle.focus(); this.tick(f.path, cx); })
            .child(tickBox(t, seen)))
          .child(div().flex_1().min_w(0).truncate().text_size(12.2).text_color(seen ? t.dim : t.foreground)
            .when(on, (el) => el.font_semibold()).child(f.path.slice(slash + 1)))
          .when(bugs.count > 0, (el) => el.child(h_flex().id(`bugs-${i}`).flex_none().h(15).px(5).rounded(7).items_center()
            .bg(fade(tone[bugs.worst] ?? t.dim, "24")).text_size(10.5).font_semibold().text_color(tone[bugs.worst] ?? t.dim)
            .tooltip(`${bugs.count} possible ${bugs.count === 1 ? "bug" : "bugs"}`).child(String(bugs.count))))
          .child(h_flex().flex_none().gap(5).text_size(10.5).font_family(mono())
            .when(f.too_large, (el) => el.child(div().text_color(t.dim).child(f.binary ? "binary" : "large")))
            .when(!f.too_large, (el) => el
              .child(div().text_color(t.ansi2 ?? t.done).child(`+${f.additions}`))
              .child(div().text_color(t.blocked).child(`−${f.deletions}`)))))
        .child(div().pl(19).min_w(0).truncate().text_size(10.5).font_family(mono()).text_color(t.dim).child(slash > 0 ? f.path.slice(0, slash + 1) : "top folder"));
    });
    const seen = files.filter((f) => viewed.has(f.path)).length;
    const back = h_flex().id("review-nav-back").gap(4).items_center().cursor_pointer().hover((st) => st.text_color(t.foreground))
      .on_click((_e, cx) => { this.handle.focus(); setShared(TAB, "description"); cx.notify(); })
      .child(svg("mods/workspace-chrome/chevron-left.svg").size(11).flex_none())
      .child("All pull requests");
    return [
      top(t, back, snap?.status === "loading" ? working(t, "Snapshot") : null),
      ...(status ? [div().flex_none().px(16).pb(8).text_size(12).text_color(this.error || snap?.status === "error" ? t.blocked : t.muted).child(status)] : []),
      div().flex_none().px(8).child(heading(t, "h-files", "Files", files.length || null, seen && seen === files.length ? (t.ansi2 ?? t.done) : t.dim)),
      ...(files.length && snap.changed_files > files.length
        ? [div().flex_none().px(18).py(2).text_size(11).text_color(t.working).child(`${snap.changed_files - files.length} more files not listed`)] : []),
      v_flex().id("review-nav-files").flex_1().min_h(0).px(8).pt(3).pb(14).gap(3).overflow_y_scrollbar().track_scroll(this.fileScroll).children(rows),
      foot(t, files.length ? `${seen} of ${files.length} viewed` : "", "j k file · v viewed · esc back"),
    ];
  }

  // The tour's outline: its parts in order, each with what it covers; the
  // one shown has the sidebar's selected tint, the ones seen a tick.
  renderGuide(t) {
    const snap = shared(SNAPSHOT);
    const tour = tourOf(shared(OPEN), snap);
    const ready = tour?.status === "ready" ? tour : null;
    const { index, seen } = ready ? partOf(ready) : { index: -1, seen: [] };
    // The first part counts as seen once it shows.
    if (ready && !seen.includes(index)) showPart(ready, index);
    const status = snap?.status === "loading" ? "Taking a snapshot…" : snap?.status === "error" ? snap.error
      : !tour || tour.status === "loading" ? "Writing the tour…" : tour.status === "off" ? "Tours are written on a click."
        : !ready ? `No tour: ${tour.reason ?? tour.error}` : null;
    const rows = (ready?.parts ?? []).map((p, i) => {
      const files = [...new Set(p.hunks.map((h) => h.path.slice(h.path.lastIndexOf("/") + 1)))];
      const on = i === index;
      const done = seen.includes(i);
      return v_flex().id(`part-${i}`).h(40).flex_none().px(10).gap(2).justify_center().rounded(8).cursor_pointer()
        .when(on, (el) => el.bg(t.selected))
        .when(!on, (el) => el.hover((st) => st.bg(t.hover)))
        .on_click((_e, cx) => { this.handle.focus(); showPart(ready, i); cx.notify(); })
        .child(h_flex().min_w(0).gap(7).items_center()
          .child(div().w(12).flex_none().text_size(10.5).font_family(mono()).text_color(done ? (t.ansi2 ?? t.done) : t.dim).child(String(i + 1)))
          .child(div().flex_1().min_w(0).truncate().text_size(12.2).text_color(t.foreground)
            .when(on, (el) => el.font_semibold()).child(p.title)))
        .child(div().pl(19).min_w(0).truncate().text_size(10.5).text_color(t.dim)
          .child(`${p.hunks.length} ${p.hunks.length === 1 ? "change" : "changes"} · ${files.join(", ")}`));
    });
    const back = h_flex().id("review-nav-back").gap(4).items_center().cursor_pointer().hover((st) => st.text_color(t.foreground))
      .on_click((_e, cx) => { this.handle.focus(); setShared(TAB, "description"); cx.notify(); })
      .child(svg("mods/workspace-chrome/chevron-left.svg").size(11).flex_none())
      .child("All pull requests");
    const n = ready?.parts.length ?? 0;
    const read = ready ? ready.parts.filter((_p, i) => seen.includes(i)).length : 0;
    return [
      top(t, back, tour?.status === "loading" ? working(t, "Tour") : null),
      ...(status ? [div().flex_none().px(16).pb(8).text_size(12).text_color(snap?.status === "error" || tour?.status === "error" ? t.blocked : t.muted).child(status)] : []),
      div().flex_none().px(8).child(heading(t, "h-tour", "Tour", n || null, n && read === n ? (t.ansi2 ?? t.done) : t.dim)),
      v_flex().id("review-nav-parts").flex_1().min_h(0).px(8).pt(3).pb(14).gap(3).overflow_y_scrollbar().track_scroll(this.partScroll).children(rows),
      foot(t, n ? `${read} of ${n} seen` : "", "j k part · esc back"),
    ];
  }
}

// The UI font is the layout's; code and paths use the terminal font.
const mono = () => settings().font_family ?? "Maple Mono NF";

// A state's colour: green ready, red when something blocks, blue while
// waiting on someone, dim for drafts and the unknown.
function toneOf(t, chip) {
  return { ready: t.ansi2 ?? t.done, failing: t.blocked, conflicts: t.blocked, changes: t.blocked, running: t.working, review: t.working, blocked: t.working }[chip] ?? t.dim;
}

// The sidebar's pieces. Its top line ("Work"): small and dim, with room on
// the right; a section heading: label, count pill and a rule; the footer
// line of the conversation picker.
function top(t, left, right) {
  return h_flex().h(31).flex_none().pl(16).pr(12).gap(8).items_center().text_size(11.5).text_color(t.dim)
    .child(left).child(div().flex_1()).when(!!right, (el) => el.child(right));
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

function working(t, text) {
  return h_flex().flex_none().gap(5).items_center().text_size(10.5)
    .child(svg("mods/workspace-chrome/spinner.svg").size(11).flex_none().text_color(t.working).spin(900))
    .child(text);
}

function foot(t, left, keys) {
  return h_flex().h(30).flex_none().px(16).gap(12).items_center().border_t(1).border_color(t.border).text_size(11).text_color(t.dim)
    .child(div().flex_1().min_w(0).truncate().child(left))
    .child(div().flex_none().child(keys));
}

function tickBox(t, on) {
  return on
    ? div().size(12).rounded(3).bg(t.ansi2 ?? t.done).flex().items_center().justify_center()
      .child(svg("mods/workspace-chrome/check.svg").size(9).text_color(t.accent_foreground ?? t.background))
    : div().size(12).rounded(3).border(1).border_color(t.input ?? t.border);
}
