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
  PR_NUMBER_COLORS,
  WIDGET_KEY,
  extractPrRefs,
  formatPrStrip,
  isDue,
  makePrRef,
  parseGhPrStatus,
  parsePrRef,
  reconstructTracked,
  registerPrStrip,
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

describe("extractPrRefs", () => {
  test("extracts and deduplicates PR URLs from strings and text blocks only", () => {
    const refs = extractPrRefs([
      { type: "thinking", text: "https://github.com/acme/web/pull/999" },
      {
        type: "text",
        text: "Review (https://github.com/Acme/Web/pull/412) and https://github.com/acme/web/pull/415/files.",
      },
      {
        type: "text",
        text: "Duplicate: https://github.com/acme/web/pull/412#issuecomment-1",
      },
    ]);
    expect(refs.map((r) => r.key)).toEqual(["acme/web#412", "acme/web#415"]);
  });
});

describe("reconstructTracked", () => {
  test("replays messages and custom add/remove/clear entries chronologically", () => {
    const entries: SessionEntryLike[] = [
      { type: "message", message: { role: "user", content: "Check https://github.com/acme/web/pull/10" } },
      { type: "message", message: { role: "assistant", content: "Also https://github.com/acme/web/pull/11" } },
      { type: "custom", customType: ENTRY_TYPE, data: { action: "remove", key: "acme/web#10" } },
      // Later re-mention stays dismissed
      { type: "message", message: { role: "toolResult", content: "https://github.com/acme/web/pull/10" } },
      // Explicit add un-dismisses
      { type: "custom", customType: ENTRY_TYPE, data: { action: "add", url: "https://github.com/acme/web/pull/10" } },
    ];
    const { refs, dismissed } = reconstructTracked(entries);
    expect(refs.map((r) => r.number)).toEqual([11, 10]);
    expect(dismissed.size).toBe(0);
  });

  test("clear dismisses all tracked PRs", () => {
    const entries: SessionEntryLike[] = [
      { type: "message", message: { role: "user", content: "https://github.com/acme/web/pull/1 https://github.com/acme/web/pull/2" } },
      { type: "custom", customType: ENTRY_TYPE, data: { action: "clear", keys: ["acme/web#1", "acme/web#2"] } },
      { type: "message", message: { role: "user", content: "https://github.com/acme/web/pull/3" } },
    ];
    const { refs, dismissed } = reconstructTracked(entries);
    expect(refs.map((r) => r.number)).toEqual([3]);
    expect([...dismissed].sort()).toEqual(["acme/web#1", "acme/web#2"]);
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
    // Distinct number colours from PR_NUMBER_COLORS
    expect(line).toContain(`<${PR_NUMBER_COLORS[0]}>#412</${PR_NUMBER_COLORS[0]}>`);
    expect(line).toContain(`<${PR_NUMBER_COLORS[1]}>#415</${PR_NUMBER_COLORS[1]}>`);
    expect(line).toContain(`<${PR_NUMBER_COLORS[2]}>#408</${PR_NUMBER_COLORS[2]}>`);
    expect(line).toContain(`<${PR_NUMBER_COLORS[3]}>#401</${PR_NUMBER_COLORS[3]}>`);

    // OSC 8 hyperlinks on each PR number
    expect(line).toContain("\x1b]8;;https://github.com/acme/web/pull/412\x1b\\");
    expect(line).toContain("\x1b]8;;https://github.com/acme/web/pull/415\x1b\\");
    expect(line).toContain("\x1b]8;;https://github.com/acme/web/pull/408\x1b\\");

    // Distinct state colours
    expect(line).toContain("<success>open</success>");
    expect(line).toContain("<muted>draft</muted>");
    expect(line).toContain("<accent>merged</accent>");
    expect(line).toContain("<error>closed</error>");

    // Hyperlinks can be disabled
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
    // Full is 57 chars; at width 45 it should compact to ★ / !
    const compact = formatPrStrip(records, 45, plainTheme, { hyperlinks: false });
    expect(compact).toBe(" PRs  #412 open ✓ ★ · #415 open ✗ !");
    expect(visibleWidth(compact)).toBeLessThanOrEqual(45);

    // At width 24 it truncates without overflowing
    const tight = formatPrStrip(records, 24, plainTheme, { hyperlinks: false });
    expect(visibleWidth(tight)).toBeLessThanOrEqual(24);
    expect(stripVTControlCharacters(tight).endsWith("…")).toBe(true);
  });
});

describe("registerPrStrip lifecycle", () => {
  function createHarness(exec: ExecRunner, branch: SessionEntryLike[] = []) {
    const handlers = new Map<string, (...args: unknown[]) => unknown>();
    const commands = new Map<string, { handler: (args: string, ctx: unknown) => Promise<void> }>();
    const appended: Array<{ type: string; data: unknown }> = [];
    const notifications: Array<{ text: string; level?: string }> = [];
    let widgetFactory: ((tui: unknown, theme: StripTheme) => { render: (w: number) => string[] }) | undefined;
    let widgetPlacement: string | undefined;
    let renderCount = 0;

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

    const tui = { requestRender: () => { renderCount++; } };
    const ctx = {
      mode: "tui",
      cwd: "/tmp/repo",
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
      now: () => 10_000,
      hyperlinks: () => false,
      tickMs: 60_000,
    });

    const renderLine = (width = 120) => widgetFactory?.(tui, plainTheme).render(width)[0];
    return { handlers, commands, appended, notifications, ctx, renderLine, getPlacement: () => widgetPlacement, getRenderCount: () => renderCount };
  }

  test("ignores non-tui sessions", () => {
    const calls: string[][] = [];
    const h = createHarness(async (_cmd, args) => {
      calls.push(args);
      return { code: 0, stdout: "{}", stderr: "" };
    });
    h.handlers.get("session_start")?.({}, { ...h.ctx, mode: "print" });
    expect(h.renderLine()).toBeUndefined();
    expect(calls).toHaveLength(0);
  });

  test("auto-detects PRs from messages, fetches status, and supports /pr commands", async () => {
    const h = createHarness(async (_cmd, args) => {
      if (args.includes("https://github.com/acme/web/pull/412")) {
        return {
          code: 0,
          stdout: JSON.stringify({ state: "OPEN", isDraft: false, reviewDecision: "APPROVED", statusCheckRollup: [{ __typename: "CheckRun", status: "COMPLETED", conclusion: "SUCCESS" }] }),
          stderr: "",
        };
      }
      return {
        code: 0,
        stdout: JSON.stringify({ state: "MERGED", isDraft: false }),
        stderr: "",
      };
    });

    h.handlers.get("session_start")?.({}, h.ctx);
    expect(h.renderLine()).toBeUndefined();

    // Message mentioning a PR URL returns undefined (context-neutral) and mounts widget aboveEditor
    const ret = h.handlers.get("message_end")?.(
      { message: { role: "user", content: "Please review https://github.com/acme/web/pull/412" } },
      h.ctx,
    );
    expect(ret).toBeUndefined();
    expect(h.getPlacement()).toBe("aboveEditor");
    await Promise.resolve();
    await Promise.resolve();
    expect(h.renderLine()).toBe(" PRs  #412 open ✓ approved");

    // /pr add shorthand
    await h.commands.get("pr")!.handler("add #408", h.ctx);
    await Promise.resolve();
    await Promise.resolve();
    expect(h.renderLine()).toBe(" PRs  #412 open ✓ approved · #408 merged");
    expect(h.appended.at(-1)).toEqual({
      type: ENTRY_TYPE,
      data: { action: "add", url: "https://github.com/acme/web/pull/408" },
    });

    // /pr remove
    await h.commands.get("pr")!.handler("remove 412", h.ctx);
    expect(h.renderLine()).toBe(" PRs  #408 merged");

    // /pr clear removes the widget completely
    await h.commands.get("pr")!.handler("clear", h.ctx);
    expect(h.renderLine()).toBeUndefined();

    h.handlers.get("session_shutdown")?.();
  });
});
