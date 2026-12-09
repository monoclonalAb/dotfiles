import { expect, mock, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { stripVTControlCharacters } from "node:util";

const codingAgentRoot = join(
  execFileSync("npm", ["root", "--global"], { encoding: "utf8" }).trim(),
  "@earendil-works/pi-coding-agent",
);
mock.module("@earendil-works/pi-server", () => ({
  ServerError: class ServerError extends Error {},
  SessionAmbiguousError: class SessionAmbiguousError extends Error {},
  SessionNotFoundError: class SessionNotFoundError extends Error {},
}));
mock.module("@earendil-works/pi-server/unix", () => ({
  createUnixServer: () => { throw new Error("@earendil-works/pi-server stub"); },
  getUnixSocketPath: () => "",
}));
const codingAgent = await import(pathToFileURL(join(codingAgentRoot, "dist/index.js")).href);
const tuiPackage = await import(pathToFileURL(join(
  codingAgentRoot,
  "node_modules/@earendil-works/pi-tui/dist/index.js",
)).href);
mock.module("@earendil-works/pi-coding-agent", () => codingAgent);
mock.module("@earendil-works/pi-tui", () => tuiPackage);
const { visibleWidth } = tuiPackage;
const {
  colourModel,
  colourPath,
  colourStats,
  compactStats,
  compactStatuses,
  contextPaths,
  discoverExtensionEntries,
  extensionDescriptors,
  footerPairRow,
  footerRow,
  installFooterLayout,
  registerCompactUi,
  removeFooterLayout,
  splitStatsLine,
  StartupSummary,
  statusRow,
  takeModelStatus,
} = await import("./index.ts");

const plainTheme = {
  fg: (_color: string, text: string) => text,
  bold: (text: string) => text,
};

// Gives each theme colour its own 256-colour code, so a test can see which colour painted a word.
const colourCodes = new Map<string, number>();
const colourStart = (color: string) => {
  if (!colourCodes.has(color)) colourCodes.set(color, 16 + colourCodes.size);
  return `\x1b[38;5;${colourCodes.get(color)}m`;
};
const ansiTheme = {
  fg: (color: string, text: string) => `${colourStart(color)}${text}\x1b[39m`,
  bold: (text: string) => `\x1b[1m${text}\x1b[22m`,
};
const painted = ansiTheme.fg;
const paintedBold = (color: string, text: string) => painted(color, ansiTheme.bold(text));

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "pi-compact-ui-"));
  const extensions = join(root, "extensions");
  await mkdir(join(extensions, "directory-extension"), { recursive: true });
  await writeFile(join(extensions, "direct.ts"), "export default () => {}\n");
  await writeFile(join(extensions, "ignore.md"), "not an extension\n");
  await writeFile(join(extensions, "directory-extension", "index.ts"), "export default () => {}\n");
  await mkdir(join(extensions, "manifest-extension", "src"), { recursive: true });
  await writeFile(join(extensions, "manifest-extension", "package.json"), JSON.stringify({
    name: "manifest-extension",
    pi: { extensions: ["./src/one.ts", "./src/missing.ts"] },
  }));
  await writeFile(join(extensions, "manifest-extension", "src", "one.ts"), "export default () => {}\n");
  return { root, extensions };
}

test("context paths are taken from Pi's active prompt without exposing file contents", () => {
  const prompt = `before\n<project_instructions path="/repo/AGENTS.md">SECRET</project_instructions>\n`
    + `<project_instructions path="/repo/sub/AGENTS.md">MORE</project_instructions>\n`
    + `<project_instructions path="/repo/AGENTS.md">DUP</project_instructions>`;
  expect(contextPaths(prompt)).toEqual(["/repo/AGENTS.md", "/repo/sub/AGENTS.md"]);
  expect(contextPaths("no context")).toEqual([]);
});

test("standard extension discovery matches direct, index and manifest entry points", async () => {
  const { root, extensions } = await fixture();
  try {
    expect(discoverExtensionEntries(extensions).map((path) => path.slice(extensions.length + 1)).sort()).toEqual([
      "direct.ts",
      "directory-extension/index.ts",
      "manifest-extension/src/one.ts",
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("extension summary deduplicates symlinks and includes package-owned tools", async () => {
  const { root, extensions } = await fixture();
  const packageRoot = join(root, "npm", "node_modules", "example-package");
  await mkdir(packageRoot, { recursive: true });
  await writeFile(join(packageRoot, "package.json"), JSON.stringify({
    name: "example-package", version: "1.2.3", pi: { extensions: ["./index.ts"] },
  }));
  await writeFile(join(packageRoot, "index.ts"), "export default () => {}\n");
  await symlink(join(extensions, "direct.ts"), join(root, "direct-link.ts"));
  try {
    const pi = {
      getCommands: () => [{
        source: "extension",
        sourceInfo: { path: join(root, "direct-link.ts"), source: "local" },
      }, {
        source: "extension",
        sourceInfo: { path: "builtin:mcp", source: "builtin" },
      }],
      getAllTools: () => [{
        sourceInfo: { path: join(packageRoot, "index.ts"), source: "npm:example-package@1.2.3" },
      }],
    };
    const descriptors = extensionDescriptors(
      pi as never,
      { cwd: root, isProjectTrusted: () => false },
      root,
    );
    expect(descriptors.map(({ label }) => label)).toEqual([
      "direct.ts",
      "directory-extension",
      "example-package@1.2.3",
      "manifest-extension",
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("startup header is one compact line and expands to bounded resource lists", () => {
  const header = new StartupSummary(plainTheme as never, ["/repo/AGENTS.md"], [
    { path: "/extensions/a.ts", label: "a.ts" },
    { path: "/extensions/example/index.ts", label: "example" },
  ], "test");
  const compact = header.render(120);
  // Padded: one column on the left and a blank line below, before the first message.
  expect(compact).toHaveLength(2);
  expect(compact[0]).toStartWith(" ▸ pi vtest · Context: AGENTS.md · Extensions: 2 · ctrl+o");
  expect(compact[1]).toBe("");
  header.setExpanded(true);
  const expanded = header.render(30);
  expect(expanded.join("\n")).toContain("[Context]");
  expect(expanded.join("\n")).toContain("[Extensions]");
  expect(expanded.join("\n")).toContain("a.ts");
  expect(expanded[3]).toBe("");
  expect(expanded.at(-1)).toBe("");
  expect(expanded.every((line) => visibleWidth(line) <= 30)).toBe(true);
  expect(header.render(1).every((line) => visibleWidth(line) <= 1)).toBe(true);
});

test("usage figures and model are coloured but keep Pi's text", () => {
  const native = "↑1.2M ↓34k R5.6M W120k CH97.3% $4.210 (sub) 75.5%/272k (auto)   "
    + "(anthropic) claude-opus-4-5 • high";
  const { stats, model } = splitStatsLine(native);
  expect(stats).toBe("↑1.2M ↓34k R5.6M W120k CH97.3% $4.210 (sub) 75.5%/272k (auto)");
  expect(model).toBe("(anthropic) claude-opus-4-5 • high");
  const figures = colourStats(stats, ansiTheme);
  expect(stripVTControlCharacters(figures)).toBe(stats);
  expect(figures).toContain(painted("dim", "↑") + paintedBold("mdLink", "1.2M"));
  expect(figures).toContain(painted("dim", "W") + paintedBold("mdLink", "120k"));
  expect(figures).toContain(painted("dim", "CH") + paintedBold("mdLink", "97.3%"));
  expect(figures).toContain(paintedBold("syntaxString", "$4.210"));
  expect(figures).toContain(painted("dim", "(sub)"));
  expect(figures).toContain(paintedBold("warning", "75.5%") + painted("dim", "/272k"));
  const name = colourModel(model, ansiTheme);
  expect(stripVTControlCharacters(name)).toBe(model);
  expect(name).toContain(painted("dim", "(anthropic) ") + painted("accent", "claude-opus-4-5"));
  expect(name).toContain(painted("mdHeading", "high"));

  expect(colourStats("12.0%/272k (auto)", ansiTheme)).toContain(paintedBold("success", "12.0%"));
  expect(colourStats("95.0%/272k", ansiTheme)).toContain(paintedBold("error", "95.0%"));
  expect(colourModel("gpt-6 • thinking off", ansiTheme)).toContain(painted("dim", "thinking off"));
  // A model status sits right after the model name, before the thinking level.
  const fast = colourModel("(openai-codex) gpt-6.2-sol • xhigh", ansiTheme, "fast");
  expect(stripVTControlCharacters(fast)).toBe("(openai-codex) gpt-6.2-sol • fast • xhigh");
  expect(fast).toContain(painted("accent", "gpt-6.2-sol") + painted("dim", " • ") + paintedBold("syntaxString", "fast"));
  expect(stripVTControlCharacters(colourModel("router • high → gpt-6-luna • low", ansiTheme, "fast")))
    .toBe("router • fast • high → gpt-6-luna • low");
  // Unknown words keep Pi's text and its dim colour.
  const odd = colourStats("↑12k new:thing ?/272k • xp", ansiTheme);
  expect(stripVTControlCharacters(odd)).toBe("↑12k new:thing ?/272k • xp");
  expect(odd).toContain(painted("dim", "new:thing"));
  expect(odd).toContain(painted("dim", "?/272k"));
  expect(odd).toContain(paintedBold("warning", "xp"));
});

test("folder line colours the folder and branch, and keeps Pi's line if it differs", () => {
  const parts = { cwd: join(process.env.HOME!, "dotfiles"), branch: "main", sessionName: "Footer" };
  const line = colourPath("~/dotfiles (main) • Footer", parts, ansiTheme);
  expect(stripVTControlCharacters(line)).toBe("~/dotfiles (main) • Footer");
  expect(line).toContain(painted("syntaxVariable", "~/dotfiles"));
  expect(line).toContain(painted("success", "main"));
  expect(colourPath("/elsewhere (main)", parts, ansiTheme)).toBe("/elsewhere (main)");
  expect(colourPath("/tmp", { cwd: "/tmp", branch: null }, ansiTheme)).toContain(painted("syntaxVariable", "/tmp"));
});

test("a footer row puts both parts on one line, or splits it when they do not fit", () => {
  const row = (left: string, rights: string[], width: number) =>
    footerRow(left, rights, width, "...").map((line: string) => stripVTControlCharacters(line));
  expect(row("left", ["right"], 12)).toEqual(["left   right"]);
  // The first right part that fits wins, as Pi drops the provider before the model.
  expect(row("left", ["(p) model", "model"], 12)).toEqual(["left   model"]);
  expect(row("a long left part", ["right"], 12)).toEqual(["a long le...", "       right"]);
  expect(row("", ["right"], 8)).toEqual(["   right"]);
  expect(row("", ["far too wide"], 8)).toEqual(["far t..."]);
  expect(row("left", [""], 8)).toEqual(["left"]);
  expect(row("", [], 8)).toEqual([]);
});

/** Pi's own footer class, subclassed so wrapping its `render` stays inside one test. */
function footerClass() {
  return class TestFooter extends codingAgent.FooterComponent {};
}

const claude = { id: "claude-opus-4-5", provider: "anthropic", reasoning: true, contextWindow: 200000 };

function footerFixture(
  Footer: ReturnType<typeof footerClass>,
  statuses = new Map<string, string>(),
  cwd = join(process.env.HOME!, "dotfiles"),
  model = claude,
  branch = "main",
) {
  const sessionView = {
    state: { model, thinkingLevel: "high" },
    sessionManager: {
      getEntries: () => [{
        type: "message",
        message: { role: "assistant", usage: { input: 1200, output: 340, cacheRead: 56000, cacheWrite: 800, cost: { total: 0.42 } } },
      }],
      getEntryCount: () => 1,
      getSessionId: () => "test",
      getLeafId: () => "leaf",
      getCwd: () => cwd,
      getSessionName: () => undefined,
    },
    getContextUsage: () => ({ percent: 81.4, contextWindow: 200000 }),
    modelRuntime: { isUsingSubscription: () => true },
  };
  const footerData = {
    getGitBranch: () => branch,
    getExtensionStatuses: () => statuses,
    getAvailableProviderCount: () => 2,
    onBranchChange: () => () => {},
  };
  return new Footer(sessionView as never, footerData as never);
}

const plainLines = (lines: string[]) => lines.map((line) => stripVTControlCharacters(line));

test("footer is two rows: folder and model, then statuses and usage figures", () => {
  codingAgent.initTheme("dark", false);
  const Footer = footerClass();
  installFooterLayout(Footer, () => ansiTheme);
  const footer = footerFixture(Footer, new Map([
    ["00-quota-footer", "1% | 57% · 68%"],
    ["selective-skills", "| 2 skills"],
  ]));
  const lines = footer.render(146);
  const plain = plainLines(lines);
  expect(plain).toHaveLength(2);
  expect(plain[0]).toMatch(/^~\/dotfiles \(main\) +\(anthropic\) claude-opus-4-5 • high$/);
  expect(plain[1]).toMatch(/^1% \| 57% · 68% \| 2 skills +↑1\.2k ↓340 R56k W800 CH96\.6% \$0\.420 \(sub\) 81\.4%\/200k \(auto\)$/);
  expect(lines.every((line: string) => visibleWidth(line) === 146)).toBe(true);
  expect(lines[0]).toContain(painted("success", "main"));
  expect(lines[0]).toContain(painted("accent", "claude-opus-4-5"));
  expect(lines[1]).toContain(paintedBold("warning", "81.4%"));
});

test("codex-fast's status moves from the status row to beside the model", () => {
  codingAgent.initTheme("dark", false);
  const Footer = footerClass();
  installFooterLayout(Footer, () => ansiTheme);
  const codex = { id: "gpt-6.2-sol", provider: "openai-codex", reasoning: true, contextWindow: 272000 };
  const statuses = new Map([
    ["00-quota-footer", "1% | 57% · 68%"],
    ["codex-fast", "fast"],
    ["selective-skills", "| 2 skills"],
  ]);
  const footer = footerFixture(Footer, statuses, undefined, codex);
  const lines = footer.render(146);
  expect(plainLines(lines)).toEqual([
    expect.stringMatching(/^~\/dotfiles \(main\) +\(openai-codex\) gpt-6\.2-sol • fast • high$/),
    expect.stringMatching(/^1% \| 57% · 68% \| 2 skills +↑1\.2k .*\(auto\)$/),
  ]);
  expect(lines[0]).toContain(paintedBold("syntaxString", "fast"));
  // When the provider is dropped to fit, the status stays with the model.
  expect(plainLines(footer.render(45))[0]).toMatch(/^~\/dotfiles \(main\) +gpt-6\.2-sol • fast • high$/);
  // As the only status, the usage figures keep the second row to themselves.
  const alone = plainLines(footerFixture(Footer, new Map([["codex-fast", "fast"]]), undefined, codex).render(146));
  expect(alone[0]).toMatch(/gpt-6\.2-sol • fast • high$/);
  expect(alone[1]).toMatch(/^ +↑1\.2k .*\(auto\)$/);
  // Without it, nothing changes.
  statuses.delete("codex-fast");
  expect(plainLines(footer.render(146))[0]).toMatch(/\(openai-codex\) gpt-6\.2-sol • high$/);
});

test("the model status stays in Pi's status row if Pi drew that row differently", () => {
  const statuses = new Map([["a", "one"], ["codex-fast", "fast\n"], ["z", "two  three"]]);
  expect(statusRow(statuses)).toBe("one fast two three");
  expect(takeModelStatus("one fast two three", statuses)).toEqual({ statusLine: "one two three", modelStatus: "fast" });
  expect(takeModelStatus("one | fast | two three", statuses)).toEqual({ statusLine: "one | fast | two three", modelStatus: "" });
  expect(takeModelStatus("one two", new Map([["a", "one"], ["z", "two"]])))
    .toEqual({ statusLine: "one two", modelStatus: "" });
  expect(takeModelStatus("", undefined)).toEqual({ statusLine: "", modelStatus: "" });
});

test("on a narrow terminal row 2 compacts progressively before splitting, and never overflows", () => {
  codingAgent.initTheme("dark", false);
  const Footer = footerClass();
  installFooterLayout(Footer, () => ansiTheme);
  const fullStatuses = new Map([
    ["00-quota-footer", "3% | 4% · 0%"],
    ["quota-router", `${painted("dim", "· ")}@main`],
    ["selective-skills", `${painted("dim", "| ")}${paintedBold("mdLink", "2")}${painted("dim", " skills")}`],
    ["token-speed", `${painted("dim", "| ")}${painted("dim", "~")}${paintedBold("mdCode", "71")}${painted("dim", " tok/s")}`],
  ]);
  const footer = footerFixture(Footer, fullStatuses);

  // 110 columns: everything fits in full on two rows.
  expect(plainLines(footer.render(110))).toEqual([
    expect.stringMatching(/^~\/dotfiles \(main\) +\(anthropic\) claude-opus-4-5 • high$/),
    expect.stringMatching(/^3% \| 4% · 0% · @main \| 2 skills \| ~71 tok\/s +↑1\.2k ↓340 R56k W800 CH96\.6% \$0\.420 \(sub\) 81\.4%\/200k \(auto\)$/),
  ]);
  // 90 columns: drops static (sub)/(auto) and extra decimals, stays on two rows.
  expect(plainLines(footer.render(90))[1]).toMatch(
    /^3% \| 4% · 0% · @main \| 2 skills \| ~71 tok\/s +↑1\.2k ↓340 R56k W800 CH97% \$0\.42 81\.4%\/200k$/,
  );
  // 80 columns: drops raw R/W cache counts (CH97% remains), stays on two rows.
  expect(plainLines(footer.render(80))[1]).toMatch(
    /^3% \| 4% · 0% · @main \| 2 skills \| ~71 tok\/s +↑1\.2k ↓340 CH97% \$0\.42 81\.4%\/200k$/,
  );
  // 62 columns: compacts left (@main hidden, 2s, ~71t/s) while keeping ANSI colours and ↑/↓.
  const at62 = footer.render(62);
  expect(at62).toHaveLength(2);
  expect(plainLines(at62)[1]).toMatch(/^3% \| 4% · 0% \| 2s \| ~71t\/s +↑1\.2k ↓340 CH97% \$0\.42 81\.4%\/200k$/);
  expect(at62[1]).toContain(paintedBold("mdLink", "2") + painted("dim", "s"));
  expect(at62[1]).toContain(paintedBold("mdCode", "71") + painted("dim", "t/s"));
  // 52 columns: drops ↑/↓ token counts, keeps CH97%, cost and context on one line.
  expect(plainLines(footer.render(52))).toHaveLength(2);
  expect(plainLines(footer.render(52))[1]).toMatch(/^3% \| 4% · 0% \| 2s \| ~71t\/s +CH97% \$0\.42 81\.4%\/200k$/);
  // 42 columns: provider drops on row 1; row 2 keeps quotas, speed, cost and context on one line.
  const at42 = plainLines(footer.render(42));
  expect(at42).toHaveLength(2);
  expect(at42[0]).toMatch(/^~\/dotfiles \(main\) +claude-opus-4-5 • high$/);
  expect(at42[1]).toMatch(/^3% \| 4% · 0% \| ~71t\/s +\$0\.42 81\.4%\/200k$/);
  // 30 columns: narrower than the most compact single line, so row 2 splits cleanly.
  const at30 = plainLines(footer.render(30));
  expect(at30.slice(-2)).toEqual([
    "3% | 4% · 0% | 2s | ~71t/s",
    expect.stringMatching(/^ +CH97% \$0\.42 81\.4%\/200k$/),
  ]);
  for (const width of [8, 20, 30, 40, 52, 62, 80, 90, 110, 146]) {
    expect(footer.render(width).every((line: string) => visibleWidth(line) <= width)).toBe(true);
  }
  // Switched accounts (@work) stay visible when compacting statuses; only default @main hides.
  const awayStatuses = new Map([
    ["00-quota-footer", "3% | 4% · 0%"],
    ["quota-router", "· @work"],
    ["selective-skills", "| 1 skill"],
    ["token-speed", "| 71 tok/s"],
  ]);
  expect(compactStatuses(awayStatuses)).toBe("3% | 4% · 0% · @work | 1s | 71t/s");
  expect(compactStats("↑16 ↓2.8k R111k W32k CH97.4% $0.236 (sub) 3.5%/1.0M (auto)")).toEqual({
    full: "↑16 ↓2.8k R111k W32k CH97.4% $0.236 (sub) 3.5%/1.0M (auto)",
    trimmed: "↑16 ↓2.8k R111k W32k CH97% $0.24 3.5%/1M",
    noCacheRw: "↑16 ↓2.8k CH97% $0.24 3.5%/1M",
    noIo: "CH97% $0.24 3.5%/1M",
    essential: "$0.24 3.5%/1M",
  });
  expect(footerPairRow([], [], [], 40, "...")).toEqual([]);
  // Without extension statuses the usage figures stay on the right of the second row.
  const quiet = plainLines(footerFixture(Footer).render(146));
  expect(quiet).toHaveLength(2);
  expect(quiet[1]).toMatch(/^ +↑1\.2k .*\(auto\)$/);
});

test("a long folder shortens only as far as it must to keep the model beside it", () => {
  codingAgent.initTheme("dark", false);
  const Footer = footerClass();
  installFooterLayout(Footer, () => ansiTheme);
  // A Herdr worktree: its folder is the branch name, slashes as dashes.
  const worktree = ".herdr/worktrees/raywhite-crm-migration/task-audit-contact-merging-across-property-addresses";
  const branch = "task/audit-contact-merging-across-property-addresses";
  const footer = footerFixture(Footer, undefined, join(process.env.HOME!, worktree), claude, branch);
  const full = `~/${worktree} (${branch})`;
  const model = "claude-opus-4-5 • high";

  // One column short of the full line: only the leftmost parent folder shortens.
  const tight = full.length + 2 + model.length - 1;
  expect(plainLines(footer.render(tight))[0]).toBe(
    `~/.h/worktrees/raywhite-crm-migration/task-audit-contact-merging-across-property-addresses (${branch})`
      + " ".repeat(5) + model,
  );
  // 80 columns: every parent shortens, then the last folder and the branch lose their middles.
  const at80 = plainLines(footer.render(80));
  expect(at80).toHaveLength(2);
  expect(at80[0]).toMatch(/^~\/\.h\/w\/r\/task-audit\S*…\S*addresses \(task\/audit\S*…\S*addresses\) +claude-opus-4-5 • high$/);
  // Too narrow for the model beside it: it moves down (with its provider, which fits there), and
  // the folder is shortened, not cut off.
  const at40 = plainLines(footer.render(40));
  expect(at40.slice(0, 2)).toEqual([
    expect.stringMatching(/^~\/\.h\/w\/r\/task-\S*…\S*sses \(task\S*…\S*sses\)$/),
    expect.stringMatching(/^ +\(anthropic\) claude-opus-4-5 • high$/),
  ]);
  for (const width of [8, 20, 40, 80, tight, 200]) {
    expect(footer.render(width).every((line: string) => visibleWidth(line) <= width)).toBe(true);
  }
  // Colours stay on the shortened folder and branch.
  expect(footer.render(80)[0]).toContain(colourStart("syntaxVariable") + "~/.h/w/r/task-audit");
  expect(footer.render(80)[0]).toContain(colourStart("success") + "task/audit");
});

test("the layout wraps Pi's footer once, takes a reloaded version, and can be removed", () => {
  codingAgent.initTheme("dark", false);
  const Footer = footerClass();
  const footer = footerFixture(Footer);
  const native = footer.render(146);
  expect(native).toHaveLength(2);
  expect(plainLines(native)[0]).toBe("~/dotfiles (main)");

  // No theme yet: Pi's footer is drawn as it is.
  let theme: typeof ansiTheme | undefined;
  installFooterLayout(Footer, () => theme);
  expect(footer.render(146)).toEqual(native);
  theme = plainTheme;
  const once = footer.render(146);
  expect(plainLines(once)[0]).toMatch(/^~\/dotfiles \(main\) +\(anthropic\) claude-opus-4-5 • high$/);
  // A reloaded extension installs again: the theme changes, the layout is not applied twice.
  installFooterLayout(Footer, () => ansiTheme);
  expect(plainLines(footer.render(146))).toEqual(plainLines(once));
  expect(footer.render(146)[0]).toContain(painted("accent", "claude-opus-4-5"));

  removeFooterLayout(Footer);
  expect(footer.render(146)).toEqual(native);
});

test("TUI registration sets the header and keeps the two-row footer through a session change", async () => {
  const { root } = await fixture();
  const lifecycle = new Map<string, (event: unknown, ctx: any) => void>();
  let headerFactory: ((tui: unknown, theme: typeof plainTheme) => StartupSummary) | undefined;
  const pi = {
    on(name: string, handler: (event: unknown, ctx: any) => void) { lifecycle.set(name, handler); },
    getCommands: () => [],
    getAllTools: () => [],
  };
  // No setFooter: Pi drops extension footers while it changes session, so none is used.
  const ctx = {
    mode: "tui",
    cwd: root,
    isProjectTrusted: () => false,
    getSystemPrompt: () => `<project_instructions path="${root}/AGENTS.md">private</project_instructions>`,
    ui: {
      theme: ansiTheme,
      setHeader(factory: typeof headerFactory) { headerFactory = factory; },
    },
  };
  const Footer = footerClass();
  const footer = footerFixture(Footer);
  const rows = () => plainLines(footer.render(146));
  try {
    codingAgent.initTheme("dark", false);
    registerCompactUi(pi as never, { agentDir: root, version: "test", footer: Footer });
    // Before the first session starts, Pi's own theme is used.
    expect(rows()).toEqual([
      expect.stringMatching(/^~\/dotfiles \(main\) +\(anthropic\) claude-opus-4-5 • high$/),
      expect.stringMatching(/^ +↑1\.2k .*\(auto\)$/),
    ]);
    const twoRows = rows();
    lifecycle.get("session_start")?.({}, ctx);
    expect(headerFactory?.({}, plainTheme).render(120)[0]).toContain("Context: AGENTS.md");
    expect(footer.render(146)[0]).toContain(painted("accent", "claude-opus-4-5"));
    // `/new`: the old extension shuts down and a new one loads; the footer never changes shape.
    lifecycle.get("session_shutdown")?.({}, ctx);
    expect(rows()).toEqual(twoRows);
    registerCompactUi(pi as never, { agentDir: root, version: "test", footer: Footer });
    expect(rows()).toEqual(twoRows);
    lifecycle.get("session_start")?.({}, ctx);
    expect(rows()).toEqual(twoRows);
    expect(rows().join("\n")).not.toContain("MCP");
  } finally {
    removeFooterLayout(Footer);
    await rm(root, { recursive: true, force: true });
  }
});
