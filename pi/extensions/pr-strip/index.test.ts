import { describe, expect, mock, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { stripVTControlCharacters } from "node:util";

const codingAgentRoot = join(
  execFileSync("npm", ["root", "--global"], { encoding: "utf8" }).trim(),
  "@earendil-works/pi-coding-agent",
);
const tuiPackage = await import(
  pathToFileURL(join(codingAgentRoot, "node_modules/@earendil-works/pi-tui/dist/index.js")).href
);
mock.module("@earendil-works/pi-tui", () => tuiPackage);
const { visibleWidth } = tuiPackage;

import type {
  ExecRunner,
  PrRecord,
  SessionEntryLike,
  StripTheme,
} from "./index.ts";
const {
  ACTIVE_TTL_MS,
  ENTRY_TYPE,
  FINAL_TTL_MS,
  LABEL_KEY,
  LABEL_MAX_PRS,
  LABEL_MAX_TITLE,
  PR_NUMBER_COLORS,
  WIDGET_KEY,
  extractPrRefs,
  formatPrStrip,
  isDue,
  isGhPrCreateCommand,
  labelValue,
  makePrRef,
  parseGhPrStatus,
  parsePrRef,
  reconstructTracked,
  registerPrStrip,
  shouldRecheckBranch,
} = await import("./index.ts");

const tagTheme: StripTheme = {
  fg: (color, text) => `<${color}>${text}</${color}>`,
  bold: (text) => `<b>${text}</b>`,
};

const plainTheme: StripTheme = {
  fg: (_color, text) => text,
  bold: (text) => text,
};

describe("parsePrRef", () => {
  test("parses full GitHub PR URLs with subpaths and fragments", () => {
    const ref = parsePrRef("https://github.com/Acme/Web-App/pull/412/files#diff-123");
    expect(ref).toEqual({
      key: "acme/web-app#412",
      owner: "Acme",
      repo: "Web-App",
      number: 412,
      url: "https://github.com/Acme/Web-App/pull/412",
    });
  });

  test("parses owner/repo#number shorthand", () => {
    expect(parsePrRef("acme/web#99")).toEqual(makePrRef("acme", "web", 99));
  });

  test("parses bare number with fallback repo", () => {
    expect(parsePrRef("#42", { owner: "acme", repo: "web" })).toEqual(makePrRef("acme", "web", 42));
    expect(parsePrRef("42", { owner: "acme", repo: "web" })).toEqual(makePrRef("acme", "web", 42));
    expect(parsePrRef("#42")).toBeUndefined();
  });

  test("rejects non-PR URLs and invalid numbers", () => {
    expect(parsePrRef("https://github.com/acme/web/issues/12")).toBeUndefined();
    expect(parsePrRef("not-a-pr")).toBeUndefined();
    expect(parsePrRef("")).toBeUndefined();
  });
});

describe("command matchers", () => {
  test("detects gh pr create and branch/PR triggers", () => {
    expect(isGhPrCreateCommand("gh pr create --draft --title foo")).toBe(true);
    expect(isGhPrCreateCommand("gh pr view 123")).toBe(false);
    expect(shouldRecheckBranch("git switch -c feat-2")).toBe(true);
    expect(shouldRecheckBranch("git push -u origin HEAD")).toBe(true);
    expect(shouldRecheckBranch("gh pr ready")).toBe(true);
    expect(shouldRecheckBranch("cat README.md")).toBe(false);
  });
});

describe("extractPrRefs", () => {
  test("extracts and deduplicates PR URLs from strings and text blocks only", () => {
    const refs = extractPrRefs([
      { type: "thinking", text: "https://github.com/acme/web/pull/999" },
      {
        type: "text",
        text: "Created https://github.com/Acme/Web/pull/412\n",
      },
      {
        type: "text",
        text: "Duplicate: https://github.com/acme/web/pull/412#issuecomment-1",
      },
    ]);
    expect(refs.map((r) => r.key)).toEqual(["acme/web#412"]);
  });
});

describe("reconstructTracked", () => {
  test("ignores arbitrary chat messages and only replays pr-strip custom entries", () => {
    const entries: SessionEntryLike[] = [
      // Chat messages mentioning unrelated PRs must be ignored
      { type: "message", data: { content: "https://github.com/other/repo/pull/999" } },
      { type: "custom", customType: ENTRY_TYPE, data: { action: "add", url: "https://github.com/acme/web/pull/10" } },
      { type: "custom", customType: ENTRY_TYPE, data: { action: "add", url: "https://github.com/acme/web/pull/11" } },
      { type: "custom", customType: ENTRY_TYPE, data: { action: "remove", key: "acme/web#10" } },
    ];
    const { refs, dismissed } = reconstructTracked(entries);
    expect(refs.map((r) => r.number)).toEqual([11]);
    expect([...dismissed]).toEqual(["acme/web#10"]);
  });

  test("clear dismisses all tracked PRs and later add un-dismisses", () => {
    const entries: SessionEntryLike[] = [
      { type: "custom", customType: ENTRY_TYPE, data: { action: "add", url: "https://github.com/acme/web/pull/1" } },
      { type: "custom", customType: ENTRY_TYPE, data: { action: "add", url: "https://github.com/acme/web/pull/2" } },
      { type: "custom", customType: ENTRY_TYPE, data: { action: "clear", keys: ["acme/web#1", "acme/web#2"] } },
      { type: "custom", customType: ENTRY_TYPE, data: { action: "add", url: "https://github.com/acme/web/pull/1" } },
    ];
    const { refs, dismissed } = reconstructTracked(entries);
    expect(refs.map((r) => r.number)).toEqual([1]);
    expect([...dismissed]).toEqual(["acme/web#2"]);
  });

  test("replays the branches the conversation worked on", () => {
    const entries: SessionEntryLike[] = [
      { type: "custom", customType: ENTRY_TYPE, data: { action: "branch", branch: "feat-part-1" } },
      { type: "custom", customType: ENTRY_TYPE, data: { action: "branch", branch: "" } },
      { type: "custom", customType: "other", data: { action: "branch", branch: "not-ours" } },
      { type: "custom", customType: ENTRY_TYPE, data: { action: "branch", branch: "feat-part-2" } },
    ];
    const { refs, branches } = reconstructTracked(entries);
    expect(refs).toEqual([]);
    expect([...branches]).toEqual(["feat-part-1", "feat-part-2"]);
  });
});

describe("parseGhPrStatus", () => {
  test("normalizes open, draft, merged, closed, checks, and reviewDecision", () => {
    expect(
      parseGhPrStatus(
        JSON.stringify({
          state: "OPEN",
          isDraft: false,
          reviewDecision: "APPROVED",
          title: "Fix redirect",
          url: "https://github.com/acme/web/pull/12",
          statusCheckRollup: [
            { __typename: "CheckRun", status: "COMPLETED", conclusion: "SUCCESS" },
          ],
        }),
      ),
    ).toEqual({
      state: "open",
      checks: "pass",
      review: "approved",
      title: "Fix redirect",
      url: "https://github.com/acme/web/pull/12",
    });

    expect(
      parseGhPrStatus(
        JSON.stringify({
          state: "OPEN",
          isDraft: true,
          reviewDecision: "CHANGES_REQUESTED",
          statusCheckRollup: [
            { __typename: "CheckRun", status: "IN_PROGRESS", conclusion: "" },
          ],
        }),
      ),
    ).toMatchObject({ state: "draft", checks: "pending", review: "changes_requested" });

    expect(
      parseGhPrStatus(
        JSON.stringify({
          state: "OPEN",
          isDraft: false,
          statusCheckRollup: [
            { __typename: "StatusContext", state: "FAILURE" },
            { __typename: "CheckRun", status: "IN_PROGRESS", conclusion: "" },
          ],
        }),
      ),
    ).toMatchObject({ state: "open", checks: "fail" });

    expect(parseGhPrStatus(JSON.stringify({ state: "MERGED", isDraft: false }))).toMatchObject({
      state: "merged",
      checks: "none",
      review: "none",
    });
    expect(parseGhPrStatus(JSON.stringify({ state: "CLOSED", isDraft: false }))).toMatchObject({
      state: "closed",
    });
    expect(parseGhPrStatus("not json")).toBeUndefined();
  });
});

describe("isDue", () => {
  test("uses shorter TTL for active PRs and longer TTL for merged/closed PRs", () => {
    const ref = makePrRef("acme", "web", 1);
    const active: PrRecord = {
      ref,
      status: { state: "open", checks: "none", review: "none" },
      fetchedAt: 1000,
      fetching: false,
    };
    expect(isDue(active, 1000 + ACTIVE_TTL_MS - 1)).toBe(false);
    expect(isDue(active, 1000 + ACTIVE_TTL_MS)).toBe(true);

    const merged: PrRecord = {
      ref,
      status: { state: "merged", checks: "none", review: "none" },
      fetchedAt: 1000,
      fetching: false,
    };
    expect(isDue(merged, 1000 + ACTIVE_TTL_MS)).toBe(false);
    expect(isDue(merged, 1000 + FINAL_TTL_MS)).toBe(true);
    expect(isDue({ ...active, fetching: true }, 1000 + FINAL_TTL_MS)).toBe(false);
  });
});

describe("formatPrStrip", () => {
  test("renders clickable OSC 8 links and distinct colours per PR and per state", () => {
    const records: PrRecord[] = [
      {
        ref: makePrRef("acme", "web", 412),
        status: { state: "open", checks: "pass", review: "approved" },
        fetchedAt: 1,
        fetching: false,
      },
      {
        ref: makePrRef("acme", "web", 415),
        status: { state: "draft", checks: "pending", review: "none" },
        fetchedAt: 1,
        fetching: false,
      },
      {
        ref: makePrRef("acme", "web", 408),
        status: { state: "merged", checks: "none", review: "none" },
        fetchedAt: 1,
        fetching: false,
      },
      {
        ref: makePrRef("acme", "web", 401),
        status: { state: "closed", checks: "none", review: "none" },
        fetchedAt: 1,
        fetching: false,
      },
    ];

    const line = formatPrStrip(records, 500, tagTheme, { hyperlinks: true });
    expect(line).toContain(`<${PR_NUMBER_COLORS[0]}>#412</${PR_NUMBER_COLORS[0]}>`);
    expect(line).toContain(`<${PR_NUMBER_COLORS[1]}>#415</${PR_NUMBER_COLORS[1]}>`);
    expect(line).toContain(`<${PR_NUMBER_COLORS[2]}>#408</${PR_NUMBER_COLORS[2]}>`);
    expect(line).toContain(`<${PR_NUMBER_COLORS[3]}>#401</${PR_NUMBER_COLORS[3]}>`);

    expect(line).toContain("\x1b]8;;https://github.com/acme/web/pull/412\x1b\\");
    expect(line).toContain("\x1b]8;;https://github.com/acme/web/pull/415\x1b\\");
    expect(line).toContain("\x1b]8;;https://github.com/acme/web/pull/408\x1b\\");

    expect(line).toContain("<success>open</success>");
    expect(line).toContain("<muted>draft</muted>");
    expect(line).toContain("<accent>merged</accent>");
    expect(line).toContain("<error>closed</error>");

    const noLinks = formatPrStrip(records, 140, plainTheme, { hyperlinks: false });
    expect(noLinks).not.toContain("\x1b]8;;");
    expect(noLinks).toBe(" PRs  #412 open ✓ approved · #415 draft ◔ · #408 merged · #401 closed");
  });

  test("prefixes repo name when PRs span multiple repositories", () => {
    const records: PrRecord[] = [
      { ref: makePrRef("acme", "web", 12), status: { state: "open", checks: "none", review: "none" }, fetchedAt: 1, fetching: false },
      { ref: makePrRef("acme", "api", 12), status: { state: "draft", checks: "none", review: "none" }, fetchedAt: 1, fetching: false },
    ];
    const line = formatPrStrip(records, 120, plainTheme, { hyperlinks: false });
    expect(line).toBe(" PRs  web#12 open · api#12 draft");
  });

  test("compacts review labels then truncates cleanly to terminal width", () => {
    const records: PrRecord[] = [
      {
        ref: makePrRef("acme", "web", 412),
        status: { state: "open", checks: "pass", review: "approved" },
        fetchedAt: 1,
        fetching: false,
      },
      {
        ref: makePrRef("acme", "web", 415),
        status: { state: "open", checks: "fail", review: "changes_requested" },
        fetchedAt: 1,
        fetching: false,
      },
    ];
    const compact = formatPrStrip(records, 45, plainTheme, { hyperlinks: false });
    expect(compact).toBe(" PRs  #412 open ✓ ★ · #415 open ✗ !");
    expect(visibleWidth(compact)).toBeLessThanOrEqual(45);

    const tight = formatPrStrip(records, 24, plainTheme, { hyperlinks: false });
    expect(visibleWidth(tight)).toBeLessThanOrEqual(24);
    expect(stripVTControlCharacters(tight).endsWith("…")).toBe(true);
  });
});

describe("labelValue", () => {
  const record = (number: number, state?: "open" | "draft" | "merged", title?: string): PrRecord => ({
    ref: makePrRef("Acme", "Web", number),
    status: state ? { state, checks: "none", review: "none", title } : undefined,
    fetchedAt: 0,
    fetching: false,
  });

  test("lists tracked PRs oldest first with repo, state, title and the checked-out one", () => {
    const value = labelValue([record(412, "merged", "Fix login"), record(415, "draft", "  Add stack  "), record(416)], "acme/web#415");
    expect(JSON.parse(value)).toEqual([
      { repo: "Acme/Web", number: 412, state: "merged", title: "Fix login" },
      { repo: "Acme/Web", number: 415, state: "draft", title: "Add stack", current: true },
      { repo: "Acme/Web", number: 416, state: null },
    ]);
  });

  test("is empty with nothing tracked, so the label is removed", () => {
    expect(labelValue([])).toBe("");
  });

  test("keeps the newest PRs and clips long titles", () => {
    const many = Array.from({ length: LABEL_MAX_PRS + 5 }, (_, i) => record(i + 1, "open", "x".repeat(LABEL_MAX_TITLE + 40)));
    const list = JSON.parse(labelValue(many));
    expect(list).toHaveLength(LABEL_MAX_PRS);
    expect(list[0].number).toBe(6);
    expect(list.at(-1).number).toBe(LABEL_MAX_PRS + 5);
    expect(list[0].title).toHaveLength(LABEL_MAX_TITLE);
  });
});

describe("registerPrStrip lifecycle", () => {
  // A session entry saying the conversation worked on `name` (switched to it, pushed it).
  const workedOn = (name: string): SessionEntryLike => ({ type: "custom", customType: ENTRY_TYPE, data: { action: "branch", branch: name } });
  const settle = (ms = 10) => new Promise((r) => setTimeout(r, ms));

  function createHarness(
    exec: ExecRunner,
    branch: SessionEntryLike[] = [],
    env: Record<string, string> = {},
    { now = () => 10_000, tickMs = 60_000 }: { now?: () => number; tickMs?: number } = {},
  ) {
    const handlers = new Map<string, (...args: unknown[]) => unknown>();
    const commands = new Map<string, { handler: (args: string, ctx: unknown) => Promise<void> }>();
    const appended: Array<{ type: string; data: unknown }> = [];
    const notifications: Array<{ text: string; level?: string }> = [];
    let widgetFactory: ((tui: unknown, theme: StripTheme) => { render: (w: number) => string[] }) | undefined;
    let widgetPlacement: string | undefined;

    const pi = {
      on(event: string, fn: (...args: unknown[]) => unknown) {
        handlers.set(event, fn);
      },
      registerCommand(name: string, def: { handler: (args: string, ctx: unknown) => Promise<void> }) {
        commands.set(name, def);
      },
      appendEntry(type: string, data: unknown) {
        appended.push({ type, data });
      },
      exec,
    };

    const tui = { requestRender: () => {} };
    const ctx = {
      mode: "tui",
      cwd: "/tmp/worktree",
      sessionManager: { getBranch: () => branch },
      ui: {
        setWidget(
          key: string,
          factory: typeof widgetFactory,
          opts?: { placement?: string },
        ) {
          expect(key).toBe(WIDGET_KEY);
          widgetFactory = factory;
          widgetPlacement = opts?.placement;
        },
        notify(text: string, level?: string) {
          notifications.push({ text, level });
        },
      },
    };

    registerPrStrip(pi as never, {
      exec,
      now,
      hyperlinks: () => false,
      tickMs,
      env,
    });

    const renderLine = (width = 120) => widgetFactory?.(tui, plainTheme).render(width)[0];
    return { handlers, commands, appended, notifications, ctx, renderLine, getPlacement: () => widgetPlacement };
  }

  test("ignores non-tui sessions and stays empty on main branch", async () => {
    const calls: string[][] = [];
    const h = createHarness(async (cmd, args) => {
      calls.push([cmd, ...args]);
      if (cmd === "git") return { code: 0, stdout: "main\n", stderr: "" };
      return { code: 0, stdout: "{}", stderr: "" };
    });

    h.handlers.get("session_start")?.({}, { ...h.ctx, mode: "print" });
    expect(calls).toHaveLength(0);

    h.handlers.get("session_start")?.({}, h.ctx);
    await Promise.resolve();
    await Promise.resolve();
    expect(h.renderLine()).toBeUndefined();
    expect(calls).toEqual([["git", "branch", "--show-current"]]);
    h.handlers.get("session_shutdown")?.();
  });

  test("tracks the PR of a branch it worked on and gh pr create, ignores unrelated bash/read output", async () => {
    let currentBranch = "feat-part-1";
    const h = createHarness(async (cmd, args) => {
      if (cmd === "git") return { code: 0, stdout: `${currentBranch}\n`, stderr: "" };
      const is412 = args.includes("https://github.com/acme/web/pull/412");
      const is415 = args.includes("https://github.com/acme/web/pull/415");
      if (is415 || (!is412 && currentBranch === "feat-part-2")) {
        return {
          code: 0,
          stdout: JSON.stringify({
            state: "OPEN",
            isDraft: true,
            url: "https://github.com/acme/web/pull/415",
          }),
          stderr: "",
        };
      }
      return {
        code: 0,
        stdout: JSON.stringify({
          state: "OPEN",
          isDraft: false,
          reviewDecision: "APPROVED",
          url: "https://github.com/acme/web/pull/412",
          statusCheckRollup: [{ __typename: "CheckRun", status: "COMPLETED", conclusion: "SUCCESS" }],
        }),
        stderr: "",
      };
    }, [workedOn("feat-part-1")]);

    h.handlers.get("session_start")?.({}, h.ctx);
    await new Promise((r) => setTimeout(r, 10));
    expect(h.getPlacement()).toBe("aboveEditor");
    expect(h.renderLine()).toBe(" PRs  #412 open ✓ approved");

    // Unrelated bash output mentioning another PR must be ignored
    h.handlers.get("tool_execution_start")?.({ toolCallId: "t1", toolName: "bash", args: { command: "cat notes.md" } }, h.ctx);
    h.handlers.get("tool_execution_end")?.({
      toolCallId: "t1",
      toolName: "bash",
      isError: false,
      result: { content: [{ type: "text", text: "https://github.com/other/de/pull/999" }] },
    }, h.ctx);
    await new Promise((r) => setTimeout(r, 10));
    expect(h.renderLine()).toBe(" PRs  #412 open ✓ approved");

    // gh pr create on a second stacked branch adds #415 alongside #412
    currentBranch = "feat-part-2";
    h.handlers.get("tool_execution_start")?.({ toolCallId: "t2", toolName: "bash", args: { command: "gh pr create --draft" } }, h.ctx);
    h.handlers.get("tool_execution_end")?.({
      toolCallId: "t2",
      toolName: "bash",
      isError: false,
      result: { content: [{ type: "text", text: "https://github.com/acme/web/pull/415\n" }] },
    }, h.ctx);
    await new Promise((r) => setTimeout(r, 10));
    expect(h.renderLine()).toBe(" PRs  #412 open ✓ approved · #415 draft");

    // /pr remove and /pr clear
    await h.commands.get("pr")!.handler("remove 412", h.ctx);
    expect(h.renderLine()).toBe(" PRs  #415 draft");
    await h.commands.get("pr")!.handler("clear", h.ctx);
    expect(h.renderLine()).toBeUndefined();

    h.handlers.get("session_shutdown")?.();
  });

  test("labels its Herdr app terminal with the PRs and which one is checked out", async () => {
    let currentBranch = "feat-part-1";
    const labels: string[] = [];
    const pr = (number: number, isDraft: boolean, title: string) => JSON.stringify({
      state: "OPEN", isDraft, title, url: `https://github.com/acme/web/pull/${number}`,
    });
    const h = createHarness(async (cmd, args) => {
      if (cmd === "/opt/hc") {
        expect(args.slice(0, 2)).toEqual(["label", "t7"]);
        labels.push(args[2]!);
        return { code: 0, stdout: "", stderr: "" };
      }
      if (cmd === "git") return { code: 0, stdout: `${currentBranch}\n`, stderr: "" };
      if (args.includes("https://github.com/acme/web/pull/412")) return { code: 0, stdout: pr(412, false, "Part one"), stderr: "" };
      if (args.includes("https://github.com/acme/web/pull/415")) return { code: 0, stdout: pr(415, true, "Part two"), stderr: "" };
      if (currentBranch === "feat-part-1") return { code: 0, stdout: pr(412, false, "Part one"), stderr: "" };
      if (currentBranch === "feat-part-2") return { code: 0, stdout: pr(415, true, "Part two"), stderr: "" };
      return { code: 1, stdout: "", stderr: `no pull requests found for branch "${currentBranch}"` };
    }, [workedOn("feat-part-1")], { HC_TERMINAL_ID: "t7", HC_BIN_PATH: "/opt/hc" });
    const last = () => {
      const value = labels.at(-1)!;
      expect(value.startsWith(`${LABEL_KEY}=`)).toBe(true);
      const json = value.slice(LABEL_KEY.length + 1);
      return json ? JSON.parse(json) : [];
    };
    const bash = async (id: string, command: string, text = "") => {
      h.handlers.get("tool_execution_start")?.({ toolCallId: id, toolName: "bash", args: { command } }, h.ctx);
      h.handlers.get("tool_execution_end")?.({ toolCallId: id, toolName: "bash", isError: false, result: { content: [{ type: "text", text }] } }, h.ctx);
      await settle();
    };

    h.handlers.get("session_start")?.({}, h.ctx);
    await settle();
    expect(last()).toEqual([{ repo: "acme/web", number: 412, state: "open", title: "Part one", current: true }]);

    // A stacked PR on a new branch: both listed, the new one checked out.
    currentBranch = "feat-part-2";
    await bash("t1", "gh pr create --draft --base feat-part-1", "https://github.com/acme/web/pull/415\n");
    await settle();
    expect(last().map((p: { number: number; current?: true }) => [p.number, Boolean(p.current)])).toEqual([[412, false], [415, true]]);

    // A branch with no PR yet: nothing is checked out.
    currentBranch = "feat-part-3";
    await bash("t2", "git switch -c feat-part-3");
    expect(last().some((p: { current?: true }) => p.current)).toBe(false);

    // Unchanged lists are not written again; quitting leaves the label for a parked Pi.
    const written = labels.length;
    await bash("t3", "git push -u origin HEAD");
    h.handlers.get("session_shutdown")?.();
    await settle();
    expect(labels).toHaveLength(written);

    // A new conversation in the same terminal clears it.
    currentBranch = "main";
    h.handlers.get("session_start")?.({}, h.ctx);
    await settle();
    expect(labels.at(-1)).toBe(`${LABEL_KEY}=`);
    h.handlers.get("session_shutdown")?.();
  });

  test("writes no label outside the Herdr app", async () => {
    const calls: string[] = [];
    const h = createHarness(async (cmd) => {
      calls.push(cmd);
      if (cmd === "git") return { code: 0, stdout: "feat\n", stderr: "" };
      return { code: 0, stdout: JSON.stringify({ state: "OPEN", url: "https://github.com/acme/web/pull/9" }), stderr: "" };
    }, [workedOn("feat")]);
    h.handlers.get("session_start")?.({}, h.ctx);
    await new Promise((r) => setTimeout(r, 10));
    expect(h.renderLine()).toBe(" PRs  #9 open");
    expect(calls.filter((c) => c !== "git" && c !== "gh")).toEqual([]);
    h.handlers.get("session_shutdown")?.();
  });

  // Several conversations share one checkout; one of them switches it to a
  // branch and opens #373. The others must not take #373 as their own.
  describe("a checkout shared with other conversations", () => {
    const pr373 = JSON.stringify({ state: "OPEN", isDraft: true, title: "Retry reminders", url: "https://github.com/acme/web/pull/373" });
    function sharedHarness(branch: SessionEntryLike[] = [], { prOpen = () => true } = {}) {
      let clock = 10_000;
      const labels: string[] = [];
      const h = createHarness(async (cmd, args) => {
        if (cmd === "/opt/hc") {
          labels.push(args[2]!);
          return { code: 0, stdout: "", stderr: "" };
        }
        if (cmd === "git") return { code: 0, stdout: "fix/retry-reminders\n", stderr: "" };
        if (args[2] === "--json" && !prOpen()) return { code: 1, stdout: "", stderr: 'no pull requests found for branch "fix/retry-reminders"' };
        return { code: 0, stdout: pr373, stderr: "" };
      }, branch, { HC_TERMINAL_ID: "t7", HC_BIN_PATH: "/opt/hc" }, { now: () => clock, tickMs: 5 });
      const bash = async (id: string, command: string) => {
        h.handlers.get("tool_execution_start")?.({ toolCallId: id, toolName: "bash", args: { command } }, h.ctx);
        h.handlers.get("tool_execution_end")?.({ toolCallId: id, toolName: "bash", isError: false, result: { content: [] } }, h.ctx);
        await settle();
      };
      // Let a minute pass, so the timer looks at the branch again.
      const later = async () => {
        clock += ACTIVE_TTL_MS;
        await settle(30);
      };
      return { ...h, labels, bash, later };
    }

    test("another conversation's branch PR stays out, on start, on the timer and on /pr refresh", async () => {
      const h = sharedHarness();
      h.handlers.get("session_start")?.({}, h.ctx);
      await settle();
      await h.later();
      await h.commands.get("pr")!.handler("refresh", h.ctx);
      await h.bash("t1", "cat src/retry.ts");
      await settle();
      expect(h.renderLine()).toBeUndefined();
      expect(h.appended).toEqual([]);
      expect(h.labels.every((l) => l === `${LABEL_KEY}=`)).toBe(true);
      h.handlers.get("session_shutdown")?.();
    });

    test("pushing the branch makes its PR this conversation's", async () => {
      const h = sharedHarness();
      h.handlers.get("session_start")?.({}, h.ctx);
      await settle();
      await h.bash("t1", "git push -u origin HEAD");
      expect(h.renderLine()).toBe(" PRs  #373 draft");
      expect(h.appended.map((e) => e.data)).toEqual([
        { action: "branch", branch: "fix/retry-reminders" },
        { action: "add", url: "https://github.com/acme/web/pull/373" },
      ]);
      h.handlers.get("session_shutdown")?.();
    });

    test("a branch it pushed before the PR existed picks the PR up when it opens", async () => {
      let open = false;
      const h = sharedHarness([], { prOpen: () => open });
      h.handlers.get("session_start")?.({}, h.ctx);
      await settle();
      await h.bash("t1", "git push -u origin HEAD");
      expect(h.renderLine()).toBeUndefined();
      open = true;
      await h.later();
      expect(h.renderLine()).toBe(" PRs  #373 draft");
      h.handlers.get("session_shutdown")?.();
    });

    test("a PR it already tracks is marked checked out without claiming the branch", async () => {
      const added: SessionEntryLike = { type: "custom", customType: ENTRY_TYPE, data: { action: "add", url: "https://github.com/acme/web/pull/373" } };
      const h = sharedHarness([added]);
      h.handlers.get("session_start")?.({}, h.ctx);
      await settle();
      const label = h.labels.at(-1)!.slice(LABEL_KEY.length + 1);
      expect(JSON.parse(label)).toEqual([{ repo: "acme/web", number: 373, state: "draft", title: "Retry reminders", current: true }]);
      expect(h.appended).toEqual([]);
      h.handlers.get("session_shutdown")?.();
    });

    test("a branch switch that ends during another check still claims the new branch", async () => {
      let branch = "main";
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      let gitCalls = 0;
      const h = createHarness(async (cmd) => {
        if (cmd === "git") {
          const seen = branch;
          if (++gitCalls === 1) await gate;
          return { code: 0, stdout: `${seen}\n`, stderr: "" };
        }
        return { code: 0, stdout: pr373, stderr: "" };
      });
      h.handlers.get("session_start")?.({}, h.ctx);
      branch = "fix/retry-reminders";
      h.handlers.get("tool_execution_start")?.({ toolCallId: "t1", toolName: "bash", args: { command: "git switch -c fix/retry-reminders" } }, h.ctx);
      h.handlers.get("tool_execution_end")?.({ toolCallId: "t1", toolName: "bash", isError: false, result: { content: [] } }, h.ctx);
      release();
      await settle();
      expect(gitCalls).toBe(2);
      expect(h.renderLine()).toBe(" PRs  #373 draft");
      expect(h.appended[0]?.data).toEqual({ action: "branch", branch: "fix/retry-reminders" });
      h.handlers.get("session_shutdown")?.();
    });
  });
});
