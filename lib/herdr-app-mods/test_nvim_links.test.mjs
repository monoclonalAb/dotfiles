// node --test lib/herdr-app-mods/test_nvim_links.test.mjs
// The nvim-links mod's rules: target validation, location parsing, editor
// selection within a Space, spawn argv and handleLink orchestration.
import assert from "node:assert/strict";
import test from "node:test";
import { loadMod } from "./load.mjs";

const { LINK_SOURCE } = await loadMod("nvim-links");
const mod = await import(`data:text/javascript;base64,${Buffer.from(LINK_SOURCE).toString("base64")}`);
const { parseLocation, targetFor, pickEditors, choosePlacement, spawnArgv, handleLink } = mod;

const space = (id, tabs) => ({ id, tabs });
const pane = (id, tab, terminal, key = "nvim", agent = false) => ({
  pane: id,
  tab,
  terminal,
  program: key ? { key, agent } : null,
});

test("parseLocation reads Herdr coordinates and file:// #L fragments", () => {
  assert.deepEqual(parseLocation({ line: 42, column: 7, raw: "foo.ts:42:7" }), { line: 42, column: 7 });
  assert.deepEqual(parseLocation({ line: 10, raw: "foo.ts:10" }), { line: 10, column: undefined });
  assert.deepEqual(parseLocation({ raw: "file:///a/b.ts#L42" }), { line: 42 });
  assert.deepEqual(parseLocation({ raw: "file:///a/b.ts#L42:7" }), { line: 42, column: 7 });
  assert.deepEqual(parseLocation({ raw: "file:///a/b.ts#L42-L50" }), { line: 42 });
  assert.deepEqual(parseLocation({ raw: "file:///a/b.md#heading" }), {});
  assert.deepEqual(parseLocation({ raw: "file:///a/b.md#L0" }), {});
});

test("targetFor accepts local text/code files and passes URLs, remotes and media", () => {
  const source = { terminal: "t1", machine: null, cwd: "/repo", pane: "p1", tab: "tb1", space: "sp1" };
  assert.deepEqual(
    targetFor({ link: { kind: "file", raw: "file:///repo/a.ts#L12:3", path: "/repo/a.ts" }, source }),
    { path: "/repo/a.ts", line: 12, column: 3 },
  );
  assert.equal(targetFor({ link: { kind: "url", raw: "https://example.com", url: "https://example.com" }, source }), null);
  assert.equal(targetFor({ link: { kind: "file", raw: "/repo/a.ts", path: "/repo/a.ts" }, source: { ...source, machine: "vps" } }), null);
  assert.equal(targetFor({ link: { kind: "file", raw: "a.ts", path: null }, source }), null);
  assert.equal(targetFor({ link: { kind: "file", raw: "a.ts", path: "relative/a.ts" }, source }), null);
  assert.equal(targetFor({ link: { kind: "file", raw: "/repo/shot.png", path: "/repo/shot.png" }, source }), null);
  assert.equal(targetFor({ link: { kind: "file", raw: "/repo/doc.PDF", path: "/repo/doc.PDF" }, source }), null);
});

test("pickEditors stays in the clicked Space and prefers same tab, then recency", () => {
  const spaceList = [
    space("sp1", [{ id: "tb1", active: false }, { id: "tb2", active: true }]),
    space("sp2", [{ id: "tb3", active: true }]),
  ];
  const paneList = [
    pane("p-pi", "tb1", "t-pi", "pi", true),
    pane("p-other-space", "tb3", "t-other", "nvim"),
    pane("p-tab2-old", "tb2", "t-tab2-old", "nvim"),
    pane("p-tab2-new", "tb2", "t-tab2-new", "nvim"),
    pane("p-tab1", "tb1", "t-tab1", "nvim"),
    pane("p-shell", "tb1", "t-shell", "zsh"),
  ];
  const picked = pickEditors(
    { space: "sp1", tab: "tb1", pane: "p-pi" },
    spaceList,
    paneList,
    ["t-tab2-new", "t-tab1"],
  );
  assert.deepEqual(picked.map((p) => p.pane), ["p-tab1", "p-tab2-new", "p-tab2-old"]);
});

test("choosePlacement picks right, down, or tab from pane geometry", () => {
  const look = { terminal_line_height: 0.9, terminal_cell_width: 1.0 };
  assert.equal(choosePlacement({ cols: 170, rows: 52 }, look), "right"); // full-width pane
  assert.equal(choosePlacement({ cols: 82, rows: 52 }, look), "down");   // side-by-side half pane
  assert.equal(choosePlacement({ cols: 170, rows: 25 }, look), "right"); // stacked wide pane
  assert.equal(choosePlacement({ cols: 55, rows: 52 }, look), "down");   // narrow tall column
  assert.equal(choosePlacement({ cols: 115, rows: 70 }, look), "down");  // tall vertical screen
  assert.equal(choosePlacement({ cols: 82, rows: 25 }, look), "tab");    // crowded 2x2 grid
  assert.equal(choosePlacement(null, look), "right");                    // unknown fallback
});

test("spawnArgv disables modelines/exrc and jumps to line/column safely", () => {
  assert.deepEqual(
    spawnArgv("/opt/homebrew/bin/nvim", { path: "/repo/-weird.ts", line: 9, column: 4 }),
    ["/opt/homebrew/bin/nvim", "--cmd", "set nomodeline noexrc", "+call cursor(9,4)", "+normal! zz", "--", "/repo/-weird.ts"],
  );
  assert.deepEqual(
    spawnArgv("/opt/homebrew/bin/nvim", { path: "/repo/a.md" }),
    ["/opt/homebrew/bin/nvim", "--cmd", "set nomodeline noexrc", "--", "/repo/a.md"],
  );
});

test("handleLink reuses an existing Neovim pane and focuses it", async () => {
  const calls = [];
  globalThis.herdrStub = {
    spaces: () => [space("sp1", [{ id: "tb1", active: true }])],
    panes: () => [pane("p-pi", "tb1", "t-pi", "pi", true), pane("p-nv", "tb1", "t-nv", "nvim")],
    shared: () => ["t-nv"],
    exec: async (_cmd, args) => {
      assert.equal(args[3], "/repo/a.ts");
      assert.equal(args[4], "15");
      assert.equal(args[5], "2");
      assert.equal(args[6], "t-nv");
      return { code: 0, stdout: "reused t-nv\n", stderr: "" };
    },
    run: (name, args) => calls.push([name, args]),
  };
  try {
    const res = await handleLink({
      link: { kind: "file", raw: "file:///repo/a.ts#L15:2", path: "/repo/a.ts" },
      source: { terminal: "t-pi", machine: null, cwd: "/repo", pane: "p-pi", tab: "tb1", space: "sp1" },
    });
    assert.equal(res, "handled");
    assert.deepEqual(calls, [["pane.focus", { pane: "p-nv" }]]);
  } finally {
    delete globalThis.herdrStub;
  }
});

test("handleLink splits down when the clicked pane is narrow and tall", async () => {
  const calls = [];
  globalThis.herdrStub = {
    spaces: () => [space("sp1", [{ id: "tb1", active: true }])],
    panes: () => [pane("p-pi", "tb1", "t-pi", "pi", true)],
    terminals: () => [{ address: "t-pi", cols: 82, rows: 52 }],
    shared: () => [],
    exec: async () => ({ code: 0, stdout: "spawn /opt/homebrew/bin/nvim\n", stderr: "" }),
    run: (name, args) => calls.push([name, args]),
  };
  try {
    const res = await handleLink({
      link: { kind: "file", raw: "/repo/a.ts:8", path: "/repo/a.ts", line: 8 },
      source: { terminal: "t-pi", machine: null, cwd: "/repo", pane: "p-pi", tab: "tb1", space: "sp1" },
    });
    assert.equal(res, "handled");
    assert.deepEqual(calls, [[
      "pane.split",
      {
        direction: "down",
        pane: "p-pi",
        argv: ["/opt/homebrew/bin/nvim", "--cmd", "set nomodeline noexrc", "+call cursor(8,1)", "+normal! zz", "--", "/repo/a.ts"],
      },
    ]]);
  } finally {
    delete globalThis.herdrStub;
  }
});

test("handleLink opens a new tab when the clicked pane is too cramped to split", async () => {
  const calls = [];
  globalThis.herdrStub = {
    spaces: () => [space("sp1", [{ id: "tb1", active: true }])],
    panes: () => [pane("p-pi", "tb1", "t-pi", "pi", true)],
    terminals: () => [{ address: "t-pi", cols: 82, rows: 25 }],
    shared: () => [],
    exec: async () => ({ code: 0, stdout: "spawn /opt/homebrew/bin/nvim\n", stderr: "" }),
    run: (name, args) => calls.push([name, args]),
  };
  try {
    const res = await handleLink({
      link: { kind: "file", raw: "/repo/a.ts", path: "/repo/a.ts" },
      source: { terminal: "t-pi", machine: null, cwd: "/repo", pane: "p-pi", tab: "tb1", space: "sp1" },
    });
    assert.equal(res, "handled");
    assert.deepEqual(calls, [[
      "terminal.open",
      {
        place: "tab",
        folder: "/repo",
        argv: ["/opt/homebrew/bin/nvim", "--cmd", "set nomodeline noexrc", "--", "/repo/a.ts"],
      },
    ]]);
  } finally {
    delete globalThis.herdrStub;
  }
});

test("handleLink passes when the path is not a regular file", async () => {
  const calls = [];
  globalThis.herdrStub = {
    spaces: () => [],
    panes: () => [],
    shared: () => [],
    exec: async () => ({ code: 3, stdout: "", stderr: "" }),
    run: (name, args) => calls.push([name, args]),
  };
  try {
    const res = await handleLink({
      link: { kind: "file", raw: "/repo/dir", path: "/repo/dir" },
      source: { terminal: "t-pi", machine: null, cwd: "/repo", pane: "p-pi", tab: "tb1", space: "sp1" },
    });
    assert.equal(res, "pass");
    assert.deepEqual(calls, []);
  } finally {
    delete globalThis.herdrStub;
  }
});
