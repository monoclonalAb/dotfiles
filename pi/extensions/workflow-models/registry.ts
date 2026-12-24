import { existsSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export interface WorkflowModelSlot {
  group: string;
  label: string;
  description: string;
  model: string;
}

export interface WorkflowModelRegistry {
  slots: Record<string, WorkflowModelSlot>;
}

export interface ParsedModelSpec {
  provider: string;
  id: string;
}

export interface ModelChoice {
  spec: string;
  description: string;
}

export function buildModelChoices(
  available: ReadonlyArray<{ provider: string; id: string; name?: string }>,
  all: ReadonlyArray<{ provider: string; id: string; name?: string }>,
  currentSpec: string,
): ModelChoice[] {
  const source = available.length > 0 ? available : all;
  const seen = new Set<string>();
  const choices: ModelChoice[] = [];
  for (const model of source) {
    const spec = `${model.provider}/${model.id}`;
    if (seen.has(spec)) continue;
    seen.add(spec);
    const active = spec === currentSpec ? " (current)" : "";
    choices.push({
      spec,
      description: `${model.name && model.name !== model.id ? model.name : model.provider}${active}`,
    });
  }
  if (currentSpec && !seen.has(currentSpec)) {
    choices.unshift({ spec: currentSpec, description: "current (no active login)" });
  }
  return choices;
}

export function formatSlotList(registry: WorkflowModelRegistry): string {
  const groups = new Map<string, Array<[string, { label: string; model: string }]>>();
  for (const [id, slot] of Object.entries(registry.slots)) {
    const group = slot.group || "Other";
    const list = groups.get(group) ?? [];
    list.push([id, slot]);
    groups.set(group, list);
  }
  const lines: string[] = [];
  for (const [group, entries] of groups) {
    if (lines.length > 0) lines.push("");
    lines.push(`${group}:`);
    for (const [id, slot] of entries) {
      lines.push(`  ${id}  ->  ${slot.model}  (${slot.label})`);
    }
  }
  return lines.join("\n");
}

const MODEL_SPEC_RE = /^[\w.-]+\/[\w.-]+(?:\/[\w.-]+)*$/;

export function isValidModelSpec(spec: string): boolean {
  return MODEL_SPEC_RE.test(spec);
}

export function parseModelSpec(spec: string): ParsedModelSpec | undefined {
  if (!isValidModelSpec(spec)) return undefined;
  const slash = spec.indexOf("/");
  if (slash <= 0 || slash === spec.length - 1) return undefined;
  return { provider: spec.slice(0, slash), id: spec.slice(slash + 1) };
}

export function workflowModelsPath(env: NodeJS.ProcessEnv = process.env): string {
  if (env.WORKFLOW_MODELS_FILE) return env.WORKFLOW_MODELS_FILE;
  const home = env.HOME || homedir();
  const linked = join(home, ".pi", "agent", "workflow-models.json");
  if (existsSync(linked)) return linked;
  return resolve(dirname(fileURLToPath(import.meta.url)), "../../workflow-models.json");
}

export function readWorkflowRegistry(filePath: string = workflowModelsPath()): WorkflowModelRegistry {
  const raw = readFileSync(filePath, "utf8");
  const parsed = JSON.parse(raw) as Partial<WorkflowModelRegistry>;
  if (!parsed || typeof parsed !== "object" || !parsed.slots || typeof parsed.slots !== "object") {
    throw new Error(`Invalid workflow-models registry at ${filePath}: missing 'slots' object`);
  }
  return { slots: parsed.slots };
}

export function getWorkflowModelSpec(slotId: string, filePath?: string): string | undefined {
  try {
    const registry = readWorkflowRegistry(filePath);
    const model = registry.slots[slotId]?.model;
    return typeof model === "string" && isValidModelSpec(model) ? model : undefined;
  } catch {
    return undefined;
  }
}

export function getWorkflowModel(slotId: string, filePath?: string): ParsedModelSpec | undefined {
  const spec = getWorkflowModelSpec(slotId, filePath);
  return spec ? parseModelSpec(spec) : undefined;
}

export function setWorkflowModel(
  slotId: string,
  model: string,
  filePath: string = workflowModelsPath(),
): { previous: string; current: string } {
  if (!isValidModelSpec(model)) {
    throw new Error(`Invalid model '${model}' (expected provider/id)`);
  }
  const registry = readWorkflowRegistry(filePath);
  const slot = registry.slots[slotId];
  if (!slot) {
    throw new Error(`Unknown workflow model slot '${slotId}'`);
  }
  const previous = slot.model;
  slot.model = model;
  const target = existsSync(filePath) ? realpathSync(filePath) : filePath;
  const tmp = join(dirname(target), `.workflow-models.${process.pid}.${Date.now()}.tmp`);
  try {
    writeFileSync(tmp, `${JSON.stringify(registry, null, 2)}\n`, "utf8");
    renameSync(tmp, target);
  } catch (error) {
    try { unlinkSync(tmp); } catch { /* ignore cleanup error */ }
    throw error;
  }
  return { previous, current: model };
}
