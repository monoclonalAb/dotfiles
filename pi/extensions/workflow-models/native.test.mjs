// Native Pi check for workflow-models: loads through Pi's real extension
// loader, registers only the /workflow-models command (context-neutral), and
// dynamically lists and updates any slot in workflow-models.json.
// Run: node --test pi/extensions/workflow-models/native.test.mjs
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const pkg = join(execFileSync("npm", ["root", "-g"], { encoding: "utf8" }).trim(), "@earendil-works/pi-coding-agent");
const root = mkdtempSync(join(tmpdir(), "workflow-models-native-"));
const regFile = join(root, "workflow-models.json");
writeFileSync(regFile, JSON.stringify({
  slots: {
    "naming.session_title": {
      group: "Naming",
      label: "Session title",
      description: "Names sidebar chats.",
      model: "openai-codex/gpt-6-luna",
    },
    "custom.new_workflow": {
      group: "Custom",
      label: "New workflow",
      description: "Added without touching extension code.",
      model: "deepseek/deepseek-flash",
    },
  },
}, null, 2) + "\n");

const savedPath = process.env.PATH;
for (const key of Object.keys(process.env)) delete process.env[key];
Object.assign(process.env, {
  HOME: root,
  PATH: savedPath,
  PI_CODING_AGENT_DIR: join(root, "agent"),
  PI_OFFLINE: "1",
  PI_TELEMETRY: "0",
  PI_SKIP_VERSION_CHECK: "1",
  WORKFLOW_MODELS_FILE: regFile,
});
after(() => rmSync(root, { recursive: true, force: true }));

const sdk = await import(pathToFileURL(join(pkg, "dist/index.js")));
const extensionPath = fileURLToPath(new URL("index.ts", import.meta.url));

test("loads cleanly in Pi, registers only /workflow-models, and lists/sets dynamic slots", async () => {
  const settings = sdk.SettingsManager.inMemory({});
  const loader = new sdk.DefaultResourceLoader({
    cwd: root,
    agentDir: process.env.PI_CODING_AGENT_DIR,
    settingsManager: settings,
    noExtensions: true,
    additionalExtensionPaths: [extensionPath],
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
  });
  await loader.reload();
  const loaded = loader.getExtensions();
  assert.deepEqual(loaded.errors, []);
  assert.equal(loaded.extensions.length, 1);

  const ext = loaded.extensions[0];
  assert.equal(ext.tools.size, 0, "must remain context-neutral (no tools)");
  assert.equal(ext.handlers.size, 0, "must remain context-neutral (no lifecycle hooks)");
  const cmd = ext.commands.get("workflow-models");
  assert.ok(cmd, "registers /workflow-models command");

  const notifications = [];
  const ctx = {
    mode: "print",
    ui: { notify: (message, level) => notifications.push({ message, level }) },
    modelRegistry: { getAvailable: () => [], getAll: () => [] },
  };

  await cmd.handler("list", ctx);
  assert.match(notifications.at(-1).message, /custom\.new_workflow\s+->\s+deepseek\/deepseek-flash/);

  await cmd.handler("set custom.new_workflow anthropic/claude-opus-5-5", ctx);
  assert.equal(notifications.at(-1).message, "custom.new_workflow: deepseek/deepseek-flash -> anthropic/claude-opus-5-5");

  const saved = JSON.parse(readFileSync(regFile, "utf8"));
  assert.equal(saved.slots["custom.new_workflow"].model, "anthropic/claude-opus-5-5");

  const completions = cmd.getArgumentCompletions("set custom.");
  assert.deepEqual(completions.map((c) => c.label), ["custom.new_workflow"]);
});
