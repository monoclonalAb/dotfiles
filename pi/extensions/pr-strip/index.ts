// Per-conversation pull request status strip above Pi's input box.
//
// Tracks ONLY pull requests developed in this conversation:
//   1. Pull requests created via `gh pr create` in Pi's bash tool.
//   2. The pull request for the checked-out feature branch, once this
//      conversation has worked on that branch (switched to it, pushed it, or
//      run `gh pr create/edit/…` on it), so stacked PRs accumulate. Several
//      conversations can share one checkout, and a branch another one checked
//      out is not this one's.
//   3. Any PR manually pinned with `/pr add`.
//
// It never scrapes arbitrary GitHub URLs from chat messages, docs, or file
// reads. Polls `gh pr view` in the background and renders a single pinned line
// in Pi's `aboveEditor` widget slot:
//
//   PRs  #412 open ✓ approved · #415 draft ◔ · #408 merged
//
// Each PR number is a clickable OSC 8 terminal hyperlink (when the terminal
// supports hyperlinks) in its own distinct colour, and each state has its own
// semantic colour. Display-only: nothing is added to or rewritten in model
// context. Tracked PRs and removals are stored as non-model-visible custom
// session entries so they survive /resume and /reload.
//
// In the Herdr desktop app (HC_TERMINAL_ID set) it also labels its terminal
// with the list (`pr-strip.prs`, see labelValue), so the sidebar
// (herdr-app/mods/spaces-tree) can show the conversation's pull request. The
// label stays when Pi quits, as a parked Pi keeps its row.

import type { ExtensionAPI, ExtensionCommandContext, ExtensionContext, ThemeColor } from "@earendil-works/pi-coding-agent";
import { getCapabilities, hyperlink, truncateToWidth, visibleWidth, type Component, type TUI } from "@earendil-works/pi-tui";

export const WIDGET_KEY = "pr-strip";
export const ENTRY_TYPE = "pr-strip";
export const ACTIVE_TTL_MS = 60_000;
export const FINAL_TTL_MS = 900_000;
export const TICK_MS = 15_000;
export const GH_TIMEOUT_MS = 15_000;
export const MAX_PER_TICK = 3;
export const LABEL_KEY = "pr-strip.prs";
/** The newest PRs the label carries, and how long a title in it may be. */
export const LABEL_MAX_PRS = 20;
export const LABEL_MAX_TITLE = 100;

const PR_URL_RE = /https?:\/\/(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)(?:[/?#][^\s<>"')\]`}]*)?/gi;
const SHORTHAND_RE = /^([\w.-]+)\/([\w.-]+)#(\d+)$/;
const BARE_NUMBER_RE = /^#?(\d+)$/;
const GH_PR_CREATE_RE = /\bgh\s+pr\s+create\b/;
const BRANCH_CHECK_TRIGGER_RE = /\b(?:git\s+(?:checkout|switch|push)\b|gh\s+pr\s+(?:create|ready|edit|merge|close|reopen)\b)/;
const DEFAULT_BRANCHES = new Set(["main", "master"]);
const GH_FIELDS = "number,title,state,isDraft,reviewDecision,statusCheckRollup,url";

// Distinct, theme-adaptive foreground tokens for individual PR numbers so
// adjacent PRs in the strip stand apart visually in both light and dark themes.
export const PR_NUMBER_COLORS: readonly ThemeColor[] = [
  "mdLink",
  "syntaxVariable",
  "syntaxString",
  "accent",
  "mdHeading",
];

export type PrState = "open" | "draft" | "merged" | "closed";
export type ChecksState = "pass" | "fail" | "pending" | "none";
export type ReviewState = "approved" | "changes_requested" | "review_required" | "none";

export interface PrRef {
  key: string;
  owner: string;
  repo: string;
  number: number;
  url: string;
}

export interface PrStatus {
  state: PrState;
  checks: ChecksState;
  review: ReviewState;
  title?: string;
  url?: string;
}

export interface PrRecord {
  ref: PrRef;
  status?: PrStatus;
  error?: string;
  fetchedAt: number;
  fetching: boolean;
}

export type PrStripEntryData =
  | { action: "add"; url: string }
  | { action: "remove"; key: string }
  | { action: "clear"; keys: string[] }
  /** A branch this conversation worked on, so its PR joins the strip when one appears. */
  | { action: "branch"; branch: string };

export interface StripTheme {
  fg: (color: ThemeColor, text: string) => string;
  bold: (text: string) => string;
}

export interface SessionEntryLike {
  type: string;
  customType?: string;
  data?: unknown;
}

export type ExecRunner = (
  command: string,
  args: string[],
  options?: { cwd?: string; timeout?: number },
) => Promise<{ code: number; stdout: string; stderr: string }>;

export interface PrStripOptions {
  exec?: ExecRunner;
  now?: () => number;
  hyperlinks?: () => boolean;
  tickMs?: number;
  /** Where HC_TERMINAL_ID and HC_BIN_PATH come from (default: process.env). */
  env?: Record<string, string | undefined>;
}

/** One PR in the `pr-strip.prs` label. `state` is null until gh has answered. */
export interface LabelPr {
  repo: string;
  number: number;
  state: PrState | null;
  title?: string;
  /** The PR for the worktree's checked-out branch. */
  current?: true;
}

/**
 * The `pr-strip.prs` label: the tracked PRs, oldest first, as JSON
 * (`[{"repo":"acme/web","number":412,"state":"open","title":"…","current":true}]`),
 * or "" (which removes the label) when none are tracked.
 */
export function labelValue(records: readonly PrRecord[], currentKey?: string): string {
  const list: LabelPr[] = records.slice(-LABEL_MAX_PRS).map(({ ref, status }) => {
    const pr: LabelPr = { repo: `${ref.owner}/${ref.repo}`, number: ref.number, state: status?.state ?? null };
    const title = status?.title?.trim();
    if (title) pr.title = Array.from(title).slice(0, LABEL_MAX_TITLE).join("");
    if (ref.key === currentKey) pr.current = true;
    return pr;
  });
  return list.length ? JSON.stringify(list) : "";
}

export function makePrRef(owner: string, repo: string, number: number): PrRef {
  return {
    key: `${owner.toLowerCase()}/${repo.toLowerCase()}#${number}`,
    owner,
    repo,
    number,
    url: `https://github.com/${owner}/${repo}/pull/${number}`,
  };
}

export function parsePrRef(
  input: string,
  fallbackRepo?: { owner: string; repo: string },
): PrRef | undefined {
  const trimmed = input.trim().replace(/^<|>$/g, "");
  if (!trimmed) return undefined;

  PR_URL_RE.lastIndex = 0;
  const urlMatch = PR_URL_RE.exec(trimmed);
  if (urlMatch && urlMatch.index === 0 && urlMatch[0].length === trimmed.length) {
    const number = Number(urlMatch[3]);
    if (Number.isInteger(number) && number > 0) return makePrRef(urlMatch[1]!, urlMatch[2]!, number);
  }

  const shortMatch = SHORTHAND_RE.exec(trimmed);
  if (shortMatch) {
    const number = Number(shortMatch[3]);
    if (Number.isInteger(number) && number > 0) return makePrRef(shortMatch[1]!, shortMatch[2]!, number);
  }

  const numMatch = BARE_NUMBER_RE.exec(trimmed);
  if (numMatch && fallbackRepo) {
    const number = Number(numMatch[1]);
    if (Number.isInteger(number) && number > 0) {
      return makePrRef(fallbackRepo.owner, fallbackRepo.repo, number);
    }
  }
  return undefined;
}

export function isGhPrCreateCommand(command: unknown): boolean {
  return typeof command === "string" && GH_PR_CREATE_RE.test(command);
}

export function shouldRecheckBranch(command: unknown): boolean {
  return typeof command === "string" && BRANCH_CHECK_TRIGGER_RE.test(command);
}

function collectText(content: unknown): string[] {
  if (typeof content === "string") return [content];
  if (!Array.isArray(content)) return [];
  const out: string[] = [];
  for (const block of content) {
    if (block && typeof block === "object" && (block as { type?: unknown }).type === "text") {
      const text = (block as { text?: unknown }).text;
      if (typeof text === "string") out.push(text);
    }
  }
  return out;
}

/** Extract deduplicated GitHub PR URLs from tool output (e.g. `gh pr create`). */
export function extractPrRefs(content: unknown): PrRef[] {
  const refs: PrRef[] = [];
  const seen = new Set<string>();
  for (const text of collectText(content)) {
    PR_URL_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = PR_URL_RE.exec(text)) !== null) {
      const number = Number(match[3]);
      if (!Number.isInteger(number) || number <= 0) continue;
      const ref = makePrRef(match[1]!, match[2]!, number);
      if (!seen.has(ref.key)) {
        seen.add(ref.key);
        refs.push(ref);
      }
    }
  }
  return refs;
}

/** Reconstruct tracked PRs, dismissed keys and worked-on branches from `pr-strip` session entries only. */
export function reconstructTracked(entries: readonly SessionEntryLike[]): {
  refs: PrRef[];
  dismissed: Set<string>;
  branches: Set<string>;
} {
  const refs: PrRef[] = [];
  const byKey = new Map<string, PrRef>();
  const dismissed = new Set<string>();
  const branches = new Set<string>();

  const addRef = (ref: PrRef) => {
    dismissed.delete(ref.key);
    if (byKey.has(ref.key)) return;
    byKey.set(ref.key, ref);
    refs.push(ref);
  };

  const removeKey = (key: string) => {
    dismissed.add(key);
    if (!byKey.delete(key)) return;
    const index = refs.findIndex((r) => r.key === key);
    if (index >= 0) refs.splice(index, 1);
  };

  for (const entry of entries) {
    if (entry.type !== "custom" || entry.customType !== ENTRY_TYPE || !entry.data || typeof entry.data !== "object") {
      continue;
    }
    const data = entry.data as Partial<PrStripEntryData>;
    if (data.action === "add" && typeof data.url === "string") {
      const ref = parsePrRef(data.url);
      if (ref) addRef(ref);
    } else if (data.action === "branch" && typeof data.branch === "string" && data.branch) {
      branches.add(data.branch);
    } else if (data.action === "remove" && typeof data.key === "string") {
      removeKey(data.key.toLowerCase());
    } else if (data.action === "clear") {
      for (const r of refs) dismissed.add(r.key);
      if (Array.isArray(data.keys)) {
        for (const k of data.keys) if (typeof k === "string") dismissed.add(k.toLowerCase());
      }
      refs.length = 0;
      byKey.clear();
    }
  }

  return { refs, dismissed, branches };
}

const FAIL_CONCLUSIONS = new Set([
  "FAILURE",
  "TIMED_OUT",
  "CANCELLED",
  "ACTION_REQUIRED",
  "STARTUP_FAILURE",
]);

function summarizeChecks(rollup: unknown): ChecksState {
  if (!Array.isArray(rollup) || rollup.length === 0) return "none";
  let hasPending = false;
  let hasKnown = false;

  for (const item of rollup) {
    if (!item || typeof item !== "object") continue;
    const check = item as Record<string, unknown>;
    const typename = typeof check.__typename === "string" ? check.__typename : "";
    if (typename === "StatusContext" || (!typename && typeof check.state === "string" && !("conclusion" in check))) {
      const state = typeof check.state === "string" ? check.state.toUpperCase() : "";
      if (!state) continue;
      hasKnown = true;
      if (state === "FAILURE" || state === "ERROR") return "fail";
      if (state === "PENDING" || state === "EXPECTED") hasPending = true;
      continue;
    }

    const status = typeof check.status === "string" ? check.status.toUpperCase() : "";
    const conclusion = typeof check.conclusion === "string" ? check.conclusion.toUpperCase() : "";
    if (!status && !conclusion) continue;
    hasKnown = true;
    if (FAIL_CONCLUSIONS.has(conclusion)) return "fail";
    if (status && status !== "COMPLETED") hasPending = true;
  }

  if (!hasKnown) return "none";
  return hasPending ? "pending" : "pass";
}

function summarizeReview(decision: unknown): ReviewState {
  if (typeof decision !== "string") return "none";
  switch (decision.toUpperCase()) {
    case "APPROVED": return "approved";
    case "CHANGES_REQUESTED": return "changes_requested";
    case "REVIEW_REQUIRED": return "review_required";
    default: return "none";
  }
}

export function parseGhPrStatus(stdout: string): PrStatus | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(stdout);
  } catch {
    return undefined;
  }
  if (!raw || typeof raw !== "object") return undefined;
  const data = raw as Record<string, unknown>;
  const rawState = typeof data.state === "string" ? data.state.toUpperCase() : "";
  let state: PrState;
  if (rawState === "MERGED") state = "merged";
  else if (rawState === "CLOSED") state = "closed";
  else if (rawState === "OPEN") state = data.isDraft === true ? "draft" : "open";
  else return undefined;

  return {
    state,
    checks: summarizeChecks(data.statusCheckRollup),
    review: summarizeReview(data.reviewDecision),
    title: typeof data.title === "string" ? data.title.trim() : undefined,
    url: typeof data.url === "string" ? data.url : undefined,
  };
}

export function isDue(record: PrRecord, now: number): boolean {
  if (record.fetching) return false;
  if (!record.fetchedAt) return true;
  const isFinal = record.status?.state === "merged" || record.status?.state === "closed";
  return now - record.fetchedAt >= (isFinal ? FINAL_TTL_MS : ACTIVE_TTL_MS);
}

function styleState(record: PrRecord, theme: StripTheme): string {
  if (!record.status) {
    return record.error ? theme.fg("warning", "?") : theme.fg("dim", "…");
  }
  switch (record.status.state) {
    case "open": return theme.fg("success", "open");
    case "draft": return theme.fg("muted", "draft");
    case "merged": return theme.fg("accent", "merged");
    case "closed": return theme.fg("error", "closed");
  }
}

function styleChecks(checks: ChecksState, theme: StripTheme): string {
  switch (checks) {
    case "pass": return theme.fg("success", "✓");
    case "fail": return theme.fg("error", "✗");
    case "pending": return theme.fg("warning", "◔");
    default: return "";
  }
}

function styleReview(review: ReviewState, compact: boolean, theme: StripTheme): string {
  switch (review) {
    case "approved": return theme.fg("success", compact ? "★" : "approved");
    case "changes_requested": return theme.fg("error", compact ? "!" : "changes");
    default: return "";
  }
}

function formatItem(
  record: PrRecord,
  index: number,
  showRepo: boolean,
  compact: boolean,
  links: boolean,
  theme: StripTheme,
): string {
  const { ref, status } = record;
  const color = PR_NUMBER_COLORS[index % PR_NUMBER_COLORS.length]!;
  const isFinal = status?.state === "merged" || status?.state === "closed";
  const numText = `#${ref.number}`;
  const styledNum = isFinal ? theme.fg(color, numText) : theme.bold(theme.fg(color, numText));
  const linkedNum = links ? hyperlink(styledNum, status?.url || ref.url) : styledNum;
  const label = showRepo ? `${theme.fg("dim", ref.repo)}${linkedNum}` : linkedNum;

  const parts = [label, styleState(record, theme)];
  if (status && (status.state === "open" || status.state === "draft")) {
    const checkGlyph = styleChecks(status.checks, theme);
    if (checkGlyph) parts.push(checkGlyph);
    const reviewGlyph = styleReview(status.review, compact, theme);
    if (reviewGlyph) parts.push(reviewGlyph);
  }
  return parts.join(" ");
}

/** Render the 1-line PR strip fitted to `width`. Returns "" when empty. */
export function formatPrStrip(
  records: readonly PrRecord[],
  width: number,
  theme: StripTheme,
  options: { hyperlinks?: boolean } = {},
): string {
  if (records.length === 0 || width <= 0) return "";
  const links = options.hyperlinks ?? true;
  const repos = new Set(records.map((r) => `${r.ref.owner.toLowerCase()}/${r.ref.repo.toLowerCase()}`));
  const showRepo = repos.size > 1;
  const prefix = ` ${theme.fg("dim", "PRs")}  `;
  const sep = theme.fg("dim", " · ");

  const build = (compact: boolean) =>
    prefix + records.map((r, i) => formatItem(r, i, showRepo, compact, links, theme)).join(sep);

  const full = build(false);
  if (visibleWidth(full) <= width) return full;

  const compact = build(true);
  if (visibleWidth(compact) <= width) return compact;

  return truncateToWidth(compact, width, theme.fg("dim", "…"));
}

function defaultHyperlinks(): boolean {
  try {
    return getCapabilities().hyperlinks;
  } catch {
    return true;
  }
}

export function registerPrStrip(pi: ExtensionAPI, options: PrStripOptions = {}) {
  const exec: ExecRunner = options.exec ?? ((cmd, args, opts) => pi.exec(cmd, args, opts));
  const now = options.now ?? (() => Date.now());
  const hyperlinks = options.hyperlinks ?? defaultHyperlinks;
  const tickMs = options.tickMs ?? TICK_MS;
  const env = options.env ?? process.env;

  let active = false;
  let generation = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  let cwd = "";
  let tui: TUI | undefined;
  let mounted = false;
  let currentCtx: ExtensionContext | undefined;

  let records: PrRecord[] = [];
  let dismissed = new Set<string>();
  const statusCache = new Map<string, { status?: PrStatus; error?: string; fetchedAt: number }>();
  const pendingPrCreates = new Set<string>();
  const pendingBranchTriggers = new Set<string>();
  let branchCheckBusy = false;
  // A check asked for while one ran, and whether the next check claims the branch.
  let checkAgain = false;
  let claimNext = false;
  // Branches this conversation worked on; only their PRs are added by a branch check.
  let claimed = new Set<string>();
  let lastCheckedBranch = "";
  let lastBranchCheckAt = 0;
  // The PR for the checked-out branch, and the label last written (undefined: none yet).
  let currentKey: string | undefined;
  let published: string | undefined;
  let publishing = false;
  let publishAgain = false;

  // Label this Herdr app terminal with the tracked PRs, when they changed.
  async function publishLabel() {
    const terminal = env.HC_TERMINAL_ID?.trim();
    if (!active || !terminal) return;
    // Wait for gh's first answers: a reopened Pi would otherwise replace the
    // states its last run wrote with unknown ones for a moment.
    if (records.some((r) => !r.status && !r.error)) return;
    const value = labelValue(records, currentKey);
    if (value === published) return;
    if (publishing) {
      publishAgain = true;
      return;
    }
    publishing = true;
    try {
      const result = await exec(env.HC_BIN_PATH?.trim() || "hc", ["label", terminal, `${LABEL_KEY}=${value}`], { timeout: 5000 });
      if (result.code === 0) published = value;
    } catch {
      // Best effort: the next change tries again.
    } finally {
      publishing = false;
      if (publishAgain) {
        publishAgain = false;
        void publishLabel();
      }
    }
  }

  // Every change to the tracked PRs or their states draws the strip, so it labels the terminal too.
  function renderWidget(ctx: ExtensionContext | undefined = currentCtx) {
    if (!active || !ctx) return;
    void publishLabel();
    if (records.length === 0) {
      if (mounted) {
        ctx.ui.setWidget(WIDGET_KEY, undefined);
        mounted = false;
        tui = undefined;
      }
      return;
    }
    if (!mounted) {
      mounted = true;
      ctx.ui.setWidget(
        WIDGET_KEY,
        (widgetTui, theme): Component => {
          tui = widgetTui;
          return {
            render(width: number): string[] {
              const line = formatPrStrip(records, width, theme, { hyperlinks: hyperlinks() });
              return line ? [line] : [];
            },
            invalidate() {},
          };
        },
        { placement: "aboveEditor" },
      );
    } else {
      tui?.requestRender();
    }
  }

  function addRefs(
    refs: readonly PrRef[],
    { force = false, persist = false, initialStatus }: { force?: boolean; persist?: boolean; initialStatus?: PrStatus } = {},
  ): boolean {
    let changed = false;
    for (const ref of refs) {
      if (force) dismissed.delete(ref.key);
      if (dismissed.has(ref.key)) continue;
      const existing = records.find((r) => r.ref.key === ref.key);
      if (existing) {
        if (initialStatus) {
          const fetchedAt = now();
          existing.status = initialStatus;
          existing.error = undefined;
          existing.fetchedAt = fetchedAt;
          statusCache.set(ref.key, { status: initialStatus, error: undefined, fetchedAt });
          changed = true;
        }
        continue;
      }
      const cached = statusCache.get(ref.key);
      const status = initialStatus ?? cached?.status;
      const fetchedAt = initialStatus ? now() : (cached?.fetchedAt ?? 0);
      if (initialStatus) statusCache.set(ref.key, { status: initialStatus, error: undefined, fetchedAt });
      records.push({
        ref,
        status,
        error: initialStatus ? undefined : cached?.error,
        fetchedAt,
        fetching: false,
      });
      if (persist) {
        pi.appendEntry(ENTRY_TYPE, { action: "add", url: ref.url } satisfies PrStripEntryData);
      }
      changed = true;
    }
    return changed;
  }

  async function refreshRecord(record: PrRecord, version: number) {
    record.fetching = true;
    try {
      const result = await exec("gh", ["pr", "view", record.ref.url, "--json", GH_FIELDS], {
        cwd: cwd || undefined,
        timeout: GH_TIMEOUT_MS,
      });
      if (!active || version !== generation) return;
      const parsed = result.code === 0 ? parseGhPrStatus(result.stdout) : undefined;
      const fetchedAt = now();
      if (parsed) {
        record.status = parsed;
        record.error = undefined;
      } else {
        record.error = result.stderr.trim() || `gh exited ${result.code}`;
      }
      record.fetchedAt = fetchedAt;
      statusCache.set(record.ref.key, {
        status: record.status,
        error: record.error,
        fetchedAt,
      });
    } catch (err) {
      if (!active || version !== generation) return;
      record.error = err instanceof Error ? err.message : String(err);
      record.fetchedAt = now();
      statusCache.set(record.ref.key, {
        status: record.status,
        error: record.error,
        fetchedAt: record.fetchedAt,
      });
    } finally {
      record.fetching = false;
      if (active && version === generation) renderWidget();
    }
  }

  function refreshDue(force = false) {
    if (!active || records.length === 0) return;
    const version = generation;
    const t = now();
    const due = records.filter((r) => !r.fetching && (force || isDue(r, t))).slice(0, MAX_PER_TICK);
    for (const record of due) void refreshRecord(record, version);
  }

  // Look up the checked-out branch's PR. It is added only for a branch this
  // conversation claimed (claimNext: a bash command just worked on it);
  // otherwise it only marks a PR the conversation already tracks as current.
  async function checkWorktreeBranchPr(force = false) {
    if (!active || !cwd) return;
    if (branchCheckBusy) {
      // The running check may have read the branch before the command changed it.
      if (force) checkAgain = true;
      return;
    }
    const version = generation;
    const claim = claimNext;
    claimNext = false;
    branchCheckBusy = true;
    try {
      const branchRes = await exec("git", ["branch", "--show-current"], { cwd, timeout: 3000 });
      if (!active || version !== generation || branchRes.code !== 0) return;
      const branch = branchRes.stdout.trim();
      if (!branch || DEFAULT_BRANCHES.has(branch)) {
        lastCheckedBranch = branch;
        if (currentKey) {
          currentKey = undefined;
          renderWidget();
        }
        return;
      }
      if (claim && !claimed.has(branch)) {
        claimed.add(branch);
        pi.appendEntry(ENTRY_TYPE, { action: "branch", branch } satisfies PrStripEntryData);
      }
      const t = now();
      if (!force && branch === lastCheckedBranch && t - lastBranchCheckAt < ACTIVE_TTL_MS) return;
      lastCheckedBranch = branch;
      lastBranchCheckAt = t;

      const prRes = await exec("gh", ["pr", "view", "--json", GH_FIELDS], { cwd, timeout: GH_TIMEOUT_MS });
      if (!active || version !== generation) return;
      const parsed = prRes.code === 0 ? parseGhPrStatus(prRes.stdout) : undefined;
      const ref = parsed?.url ? parsePrRef(parsed.url) : undefined;
      // gh's own "no pull requests found" means none is checked out; another
      // failure (offline, signed out) keeps what it knew.
      const none = prRes.code !== 0 && /^no pull requests found/i.test((prRes.stderr || prRes.stdout).trim());
      if (!ref && !none) return;
      const ours = Boolean(ref && (claimed.has(branch) || records.some((r) => r.ref.key === ref.key)));
      const nextKey = ours ? ref?.key : undefined;
      const added = Boolean(ours && parsed && ref && addRefs([ref], { persist: true, initialStatus: parsed }));
      if (added || nextKey !== currentKey) {
        currentKey = nextKey;
        renderWidget();
      }
    } catch {
      // Ignore git/gh errors when cwd is not a git repo or gh is offline.
    } finally {
      branchCheckBusy = false;
      if (checkAgain && active) {
        checkAgain = false;
        void checkWorktreeBranchPr(true);
      }
    }
  }

  function restoreFromBranch(ctx: ExtensionContext) {
    cwd = ctx.cwd;
    currentCtx = ctx;
    lastCheckedBranch = "";
    lastBranchCheckAt = 0;
    currentKey = undefined;
    claimNext = false;
    const branch = ctx.sessionManager.getBranch() as unknown as SessionEntryLike[];
    const state = reconstructTracked(branch);
    dismissed = state.dismissed;
    claimed = state.branches;
    records = state.refs.map((ref) => {
      const cached = statusCache.get(ref.key);
      return {
        ref,
        status: cached?.status,
        error: cached?.error,
        fetchedAt: cached?.fetchedAt ?? 0,
        fetching: false,
      };
    });
    renderWidget(ctx);
    refreshDue();
    void checkWorktreeBranchPr(true);
  }

  async function resolveCurrentRepo(): Promise<{ owner: string; repo: string } | undefined> {
    if (records.length > 0) {
      const last = records[records.length - 1]!.ref;
      return { owner: last.owner, repo: last.repo };
    }
    try {
      const res = await exec("gh", ["repo", "view", "--json", "nameWithOwner"], {
        cwd: cwd || undefined,
        timeout: GH_TIMEOUT_MS,
      });
      if (res.code !== 0) return undefined;
      const parsed = JSON.parse(res.stdout) as { nameWithOwner?: unknown };
      if (typeof parsed.nameWithOwner !== "string") return undefined;
      const [owner, repo] = parsed.nameWithOwner.split("/");
      if (owner && repo) return { owner, repo };
    } catch {
      return undefined;
    }
    return undefined;
  }

  pi.on("session_start", (_event, ctx) => {
    if (ctx.mode !== "tui") return;
    active = true;
    generation++;
    mounted = false;
    tui = undefined;
    pendingPrCreates.clear();
    pendingBranchTriggers.clear();
    restoreFromBranch(ctx);
    clearInterval(timer);
    timer = setInterval(() => {
      refreshDue();
      void checkWorktreeBranchPr(false);
    }, tickMs);
    timer.unref?.();
  });

  pi.on("session_tree", (_event, ctx) => {
    if (!active) return;
    generation++;
    restoreFromBranch(ctx);
  });

  pi.on("tool_execution_start", (event) => {
    if (!active || event.toolName !== "bash") return;
    const command = (event.args as { command?: unknown } | undefined)?.command;
    if (isGhPrCreateCommand(command)) pendingPrCreates.add(event.toolCallId);
    if (shouldRecheckBranch(command)) pendingBranchTriggers.add(event.toolCallId);
  });

  pi.on("tool_execution_end", (event, ctx) => {
    if (!active) return;
    const wasCreate = pendingPrCreates.delete(event.toolCallId);
    const wasTrigger = pendingBranchTriggers.delete(event.toolCallId);
    if (!wasCreate && !wasTrigger) return;
    currentCtx = ctx;

    if (wasCreate && !event.isError) {
      const content = (event.result as { content?: unknown } | undefined)?.content;
      const found = extractPrRefs(content);
      if (found.length > 0 && addRefs(found, { persist: true })) {
        renderWidget(ctx);
        refreshDue();
      }
    }
    if (wasTrigger && !event.isError) {
      claimNext = true;
      void checkWorktreeBranchPr(true);
    }
  });

  pi.on("session_shutdown", () => {
    active = false;
    generation++;
    clearInterval(timer);
    timer = undefined;
    mounted = false;
    tui = undefined;
    currentCtx = undefined;
    records = [];
    dismissed = new Set();
    claimed = new Set();
    claimNext = false;
    checkAgain = false;
    pendingPrCreates.clear();
    pendingBranchTriggers.clear();
    branchCheckBusy = false;
  });

  pi.registerCommand("pr", {
    description: "Manage PRs shown in the conversation strip (add, remove, refresh, clear, list)",
    getArgumentCompletions: (prefix: string) => {
      const subcommands = ["add ", "remove ", "refresh", "clear", "list"];
      const matches = subcommands
        .filter((s) => s.startsWith(prefix))
        .map((s) => ({ value: s, label: s.trim() }));
      return matches.length > 0 ? matches : null;
    },
    handler: async (args: string, ctx: ExtensionCommandContext) => {
      currentCtx = ctx;
      const parts = args.trim().split(/\s+/).filter(Boolean);
      const sub = (parts[0] ?? "list").toLowerCase();
      const rest = parts.slice(1).join(" ").trim();

      if (sub === "list") {
        if (records.length === 0) {
          ctx.ui.notify("No PRs tracked in this conversation.", "info");
          return;
        }
        const lines = records.map((r) => {
          const state = r.status?.state ?? (r.error ? "error" : "loading");
          const title = r.status?.title ? ` — ${r.status.title}` : "";
          return `${r.ref.owner}/${r.ref.repo}#${r.ref.number} [${state}]${title} (${r.ref.url})`;
        });
        ctx.ui.notify(lines.join("\n"), "info");
        return;
      }

      if (sub === "refresh") {
        void checkWorktreeBranchPr(true);
        if (records.length === 0) {
          ctx.ui.notify("Checking current branch for a PR…", "info");
          return;
        }
        refreshDue(true);
        ctx.ui.notify(`Refreshing ${records.length} PR${records.length === 1 ? "" : "s"}…`, "info");
        return;
      }

      if (sub === "clear") {
        if (records.length === 0) {
          ctx.ui.notify("PR strip is already empty.", "info");
          return;
        }
        const keys = records.map((r) => r.ref.key);
        for (const k of keys) dismissed.add(k);
        records = [];
        pi.appendEntry(ENTRY_TYPE, { action: "clear", keys } satisfies PrStripEntryData);
        renderWidget(ctx);
        ctx.ui.notify("Cleared tracked PRs.", "info");
        return;
      }

      if (sub === "add") {
        if (!rest) {
          ctx.ui.notify("Usage: /pr add <url | owner/repo#123 | #123>", "warning");
          return;
        }
        let ref = parsePrRef(rest);
        if (!ref) {
          const fallback = await resolveCurrentRepo();
          ref = parsePrRef(rest, fallback);
        }
        if (!ref) {
          ctx.ui.notify(`Could not parse PR reference: ${rest}`, "error");
          return;
        }
        const existed = records.some((r) => r.ref.key === ref.key);
        addRefs([ref], { force: true, persist: !existed });
        if (existed) pi.appendEntry(ENTRY_TYPE, { action: "add", url: ref.url } satisfies PrStripEntryData);
        renderWidget(ctx);
        refreshDue(true);
        ctx.ui.notify(existed ? `Refreshed #${ref.number}.` : `Tracking #${ref.number} (${ref.owner}/${ref.repo}).`, "info");
        return;
      }

      if (sub === "remove" || sub === "rm" || sub === "drop") {
        if (!rest) {
          ctx.ui.notify("Usage: /pr remove <number | owner/repo#123 | url>", "warning");
          return;
        }
        const directRef = parsePrRef(rest);
        const numMatch = BARE_NUMBER_RE.exec(rest);
        const matches = records.filter((r) =>
          directRef ? r.ref.key === directRef.key : numMatch ? r.ref.number === Number(numMatch[1]) : false,
        );
        if (matches.length === 0) {
          ctx.ui.notify(`No tracked PR matched: ${rest}`, "warning");
          return;
        }
        if (matches.length > 1) {
          const list = matches.map((m) => `${m.ref.owner}/${m.ref.repo}#${m.ref.number}`).join(", ");
          ctx.ui.notify(`Multiple repos match #${numMatch?.[1]}: ${list}. Specify owner/repo#number.`, "warning");
          return;
        }
        const target = matches[0]!;
        dismissed.add(target.ref.key);
        records = records.filter((r) => r.ref.key !== target.ref.key);
        pi.appendEntry(ENTRY_TYPE, { action: "remove", key: target.ref.key } satisfies PrStripEntryData);
        renderWidget(ctx);
        ctx.ui.notify(`Removed #${target.ref.number}.`, "info");
        return;
      }

      ctx.ui.notify("Usage: /pr [list | add <ref> | remove <ref> | refresh | clear]", "warning");
    },
  });
}

export default registerPrStrip;
