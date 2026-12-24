import { describe, expect, test } from "bun:test";
import { lstatSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildModelChoices,
  formatSlotList,
  getWorkflowModel,
  getWorkflowModelSpec,
  parseModelSpec,
  readWorkflowRegistry,
  setWorkflowModel,
} from "./registry.ts";

function makeTempRegistry(slots: Record<string, { group: string; label: string; description: string; model: string }>) {
  const dir = mkdtempSync(join(tmpdir(), "workflow-models-test-"));
  const file = join(dir, "workflow-models.json");
  writeFileSync(file, `${JSON.stringify({ slots }, null, 2)}\n`, "utf8");
  return { dir, file, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

describe("workflow-models registry", () => {
  test("parses two-part and three-part model specs", () => {
    expect(parseModelSpec("openai-codex/gpt-6-luna")).toEqual({
      provider: "openai-codex",
      id: "gpt-6-luna",
    });
    expect(parseModelSpec("chutes/dealignai/DeepSeek-V4.1-Flash")).toEqual({
      provider: "chutes",
      id: "dealignai/DeepSeek-V4.1-Flash",
    });
    expect(parseModelSpec("not-a-model")).toBeUndefined();
  });

  test("reads and updates slots while preserving symlinks", () => {
    const tmp = makeTempRegistry({
      "naming.session_title": {
        group: "Naming",
        label: "Session title",
        description: "Names sidebar chats.",
        model: "openai-codex/gpt-6-luna",
      },
    });
    try {
      const link = join(tmp.dir, "linked.json");
      symlinkSync(tmp.file, link);

      expect(getWorkflowModel("naming.session_title", link)).toEqual({
        provider: "openai-codex",
        id: "gpt-6-luna",
      });

      const changed = setWorkflowModel("naming.session_title", "google-vertex/gemini-4-neon", link);
      expect(changed).toEqual({
        previous: "openai-codex/gpt-6-luna",
        current: "google-vertex/gemini-4-neon",
      });
      expect(lstatSync(link).isSymbolicLink()).toBe(true);
      expect(getWorkflowModelSpec("naming.session_title", link)).toBe("google-vertex/gemini-4-neon");
    } finally {
      tmp.cleanup();
    }
  });

  test("buildModelChoices includes current model even without active login", () => {
    const choices = buildModelChoices(
      [{ provider: "anthropic", id: "claude-opus-5-5", name: "Claude Opus 5.5" }],
      [],
      "openai-codex/gpt-6-luna",
    );
    expect(choices[0]).toEqual({
      spec: "openai-codex/gpt-6-luna",
      description: "current (no active login)",
    });
    expect(choices[1]?.spec).toBe("anthropic/claude-opus-5-5");
  });

  test("formatSlotList groups dynamically added slots", () => {
    const tmp = makeTempRegistry({
      "naming.session_title": {
        group: "Naming",
        label: "Session title",
        description: "Names sidebar chats.",
        model: "openai-codex/gpt-6-luna",
      },
      "custom.my_new_workflow": {
        group: "Custom",
        label: "My new workflow",
        description: "A brand new workflow slot.",
        model: "deepseek/deepseek-flash",
      },
    });
    try {
      const formatted = formatSlotList(readWorkflowRegistry(tmp.file));
      expect(formatted).toContain("Custom:");
      expect(formatted).toContain("custom.my_new_workflow  ->  deepseek/deepseek-flash");
    } finally {
      tmp.cleanup();
    }
  });
});
