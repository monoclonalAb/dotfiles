// node --test lib/herdr-app-mods/*.test.mjs
// theme-keys: Ctrl+Shift+T in the Herdr app runs `theme cycle`, as in Alacritty.
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { loadMod } from "./load.mjs";

const { switchTheme } = await loadMod("theme-keys");

function fakeExec(reply) {
  const calls = [];
  globalThis.herdrStub = { exec: async (...args) => { calls.push(args); return reply; } };
  return calls;
}

test("cycle runs the theme script from ~/.local/bin with a timeout", async () => {
  const calls = fakeExec({ code: 0, stdout: "frappe 0.6\n", stderr: "" });
  assert.equal(await switchTheme("cycle"), "frappe 0.6");
  assert.deepEqual(calls, [["/home/.local/bin/theme", ["cycle"], { timeout: 30000 }]]);
});

test("a failing theme script is reported with its own message", async () => {
  fakeExec({ code: 1, stdout: "", stderr: "theme: unknown flavour\n" });
  await assert.rejects(switchTheme("cycle"), /unknown flavour/);
});

test("an unknown command runs nothing", async () => {
  const calls = fakeExec({ code: 0, stdout: "", stderr: "" });
  await assert.rejects(switchTheme("rm"), /no command "rm"/);
  assert.equal(calls.length, 0);
});

test("Ctrl+Shift+T is bound in the eric layout, whose status bar holds the mod", () => {
  const keys = JSON.parse(readFileSync(new URL("../../herdr-app/keys.json", import.meta.url)));
  assert.equal(keys["layout:eric"]["ctrl-shift-t"], "theme-keys.cycle");
  for (const section of ["global", "terminal"]) assert.equal(keys[section]["ctrl-shift-t"], undefined);
  const layout = readFileSync(new URL("../../herdr-app/layouts/eric.json", import.meta.url), "utf8");
  assert.match(layout, /"mod": "theme-keys"/);
});
