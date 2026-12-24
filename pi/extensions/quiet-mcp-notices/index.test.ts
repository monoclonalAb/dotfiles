// bun test ./pi/extensions/quiet-mcp-notices/*.test.ts
import assert from "node:assert/strict";
import { test } from "bun:test";
import { compactMcpWarning, wrapNotify } from "./index.ts";

const warning = (lines: string[]) => `MCP servers need attention:\n${lines.map((l) => `  ${l}`).join("\n")}\nRun /mcp to fix.`;

test("connection failures become one info line naming the servers", () => {
  const result = compactMcpWarning(warning([
    "little-404-lads: failed: MCP request timed out after 60s",
    "gcloud: failed: fetch failed",
  ]));
  assert.deepEqual(result, {
    message: "MCP servers unavailable: little-404-lads, gcloud; run /mcp for details.",
    type: "info",
  });
});

test("config errors, sign-ins and demoted tools stay warnings with their details", () => {
  const result = compactMcpWarning(warning([
    "slack: needs sign-in, run /mcp login slack (codemode)",
    "local: hidden only reachable from codemode (parameter names providers reject)",
    "gcloud: failed: fetch failed",
  ]));
  assert.deepEqual(result, {
    message: [
      "MCP servers need attention:",
      "  slack: needs sign-in, run /mcp login slack (codemode)",
      "  local: hidden only reachable from codemode (parameter names providers reject)",
      "  MCP servers unavailable: gcloud",
      "Run /mcp to fix.",
    ].join("\n"),
    type: "warning",
  });
});

test("warnings without a failed connection and unrelated notifications are left alone", () => {
  assert.equal(compactMcpWarning(warning(["slack: needs sign-in, run /mcp login slack (codemode)"])), undefined);
  assert.equal(compactMcpWarning(warning(["config: bad mcp.json"])), undefined);
  assert.equal(compactMcpWarning("hello"), undefined);
  assert.equal(compactMcpWarning("MCP servers are still connecting; their tools become available once connected."), undefined);
});

test("wrapNotify changes the message once even when called again for the same UI", () => {
  const calls: Array<[string, string | undefined]> = [];
  const ui = { notify: (message: string, type?: "info" | "warning" | "error") => calls.push([message, type]) };
  wrapNotify(ui);
  wrapNotify(ui);
  ui.notify(warning(["gcloud: failed: fetch failed"]), "warning");
  ui.notify("other", "error");
  assert.deepEqual(calls, [
    ["MCP servers unavailable: gcloud; run /mcp for details.", "info"],
    ["other", "error"],
  ]);
});
