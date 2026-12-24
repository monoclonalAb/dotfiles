import {
  getSettingsListTheme,
  type ExtensionAPI,
  type ExtensionCommandContext,
} from "@earendil-works/pi-coding-agent";
import {
  Container,
  fuzzyFilter,
  getKeybindings,
  Input,
  SelectList,
  SettingsList,
  Text,
  type AutocompleteItem,
  type Component,
  type SelectItem,
  type SelectListTheme,
  type SettingItem,
} from "@earendil-works/pi-tui";
import {
  buildModelChoices,
  formatSlotList,
  isValidModelSpec,
  readWorkflowRegistry,
  setWorkflowModel,
  workflowModelsPath,
  type ModelChoice,
  type WorkflowModelRegistry,
} from "./registry.ts";

function createModelPickerSubmenu(
  slotLabel: string,
  currentValue: string,
  choices: ModelChoice[],
  theme: { fg: (color: string, text: string) => string; bold: (text: string) => string },
  done: (selectedValue?: string) => void,
): Component {
  const allItems: SelectItem[] = choices.map((choice) => ({
    value: choice.spec,
    label: choice.spec,
    description: choice.description,
  }));

  const selectTheme: SelectListTheme = {
    selectedPrefix: (text) => theme.fg("accent", text),
    selectedText: (text) => theme.fg("accent", theme.bold(text)),
    description: (text) => theme.fg("muted", text),
    scrollInfo: (text) => theme.fg("muted", text),
    noMatch: (text) => theme.fg("warning", text),
  };

  const searchInput = new Input();
  let filteredItems = allItems;
  let selectList = buildSelectList(filteredItems, currentValue);

  function buildSelectList(items: SelectItem[], preselect?: string): SelectList {
    const list = new SelectList(items, Math.min(Math.max(items.length, 1), 12), selectTheme);
    if (preselect) {
      const idx = items.findIndex((item) => item.value === preselect);
      if (idx >= 0) list.setSelectedIndex(idx);
    }
    list.onSelect = (item) => done(item.value);
    list.onCancel = () => done(undefined);
    return list;
  }

  return {
    invalidate() {
      searchInput.invalidate();
      selectList.invalidate();
    },
    render(width: number): string[] {
      const header = new Text(
        `${theme.fg("accent", theme.bold(`Model for ${slotLabel}`))} ${theme.fg("muted", `(current: ${currentValue})`)}`,
        1,
        0,
      );
      const hint = new Text(theme.fg("muted", "Type to search · Enter to pick · Esc to go back"), 1, 0);
      return [
        ...header.render(width),
        "",
        ...searchInput.render(width),
        "",
        ...selectList.render(width),
        "",
        ...hint.render(width),
      ];
    },
    handleInput(data: string) {
      const kb = getKeybindings();
      if (
        kb.matches(data, "tui.select.up")
        || kb.matches(data, "tui.select.down")
        || kb.matches(data, "tui.select.confirm")
        || kb.matches(data, "tui.select.cancel")
      ) {
        selectList.handleInput(data);
        return;
      }
      const prev = searchInput.getValue();
      searchInput.handleInput(data);
      const query = searchInput.getValue();
      if (query !== prev) {
        filteredItems = query.trim()
          ? fuzzyFilter(allItems, query, (item) => `${item.label} ${item.description ?? ""}`)
          : allItems;
        selectList = buildSelectList(filteredItems);
      }
    },
  };
}

export default function workflowModelsExtension(pi: ExtensionAPI): void {
  pi.registerCommand("workflow-models", {
    description: "View and switch models used by /rho, namers, and Review mode",
    getArgumentCompletions: (argumentPrefix: string): AutocompleteItem[] | null => {
      const parts = argumentPrefix.split(/\s+/);
      if (parts.length <= 1) {
        const prefix = parts[0] ?? "";
        const subs = [
          { value: "list", label: "list", description: "Show all workflow model slots" },
          { value: "set ", label: "set <slot> <provider/id>", description: "Change one workflow model slot" },
          { value: "check", label: "check", description: "Check for hardcoded workflow models" },
        ];
        const matches = subs.filter((item) => item.value.startsWith(prefix));
        return matches.length ? matches : null;
      }
      if (parts[0] === "set" && parts.length === 2) {
        try {
          const registry = readWorkflowRegistry();
          const prefix = parts[1] ?? "";
          const matches = Object.entries(registry.slots)
            .filter(([id]) => id.startsWith(prefix))
            .map(([id, slot]) => ({
              value: `set ${id} `,
              label: id,
              description: `${slot.group} · ${slot.label} (${slot.model})`,
            }));
          return matches.length ? matches : null;
        } catch {
          return null;
        }
      }
      return null;
    },
    handler: async (args: string, ctx: ExtensionCommandContext) => {
      const tokens = args.trim() ? args.trim().split(/\s+/) : [];
      const sub = tokens[0];

      if (sub === "check") {
        const result = await pi.exec("workflow-models", ["check"], { timeout: 15_000 });
        const output = [result.stdout, result.stderr].filter(Boolean).join("\n").trim();
        ctx.ui.notify(output || (result.code === 0 ? "workflow-models check: OK" : "workflow-models check failed"), result.code === 0 ? "info" : "error");
        return;
      }

      const filePath = workflowModelsPath();
      let registry: WorkflowModelRegistry;
      try {
        registry = readWorkflowRegistry(filePath);
      } catch (error) {
        ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
        return;
      }

      if (sub === "list") {
        ctx.ui.notify(formatSlotList(registry), "info");
        return;
      }

      if (sub === "set") {
        const [, slotId, model] = tokens;
        if (!slotId || !model) {
          ctx.ui.notify("Usage: /workflow-models set <slot> <provider/id>", "error");
          return;
        }
        if (!isValidModelSpec(model)) {
          ctx.ui.notify(`Invalid model '${model}' (expected provider/id)`, "error");
          return;
        }
        try {
          const { previous, current } = setWorkflowModel(slotId, model, filePath);
          ctx.ui.notify(`${slotId}: ${previous} -> ${current}`, "info");
        } catch (error) {
          ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
        }
        return;
      }

      if (sub) {
        ctx.ui.notify("Usage: /workflow-models [list | set <slot> <provider/id> | check]", "error");
        return;
      }

      if (ctx.mode !== "tui") {
        ctx.ui.notify(formatSlotList(registry), "info");
        return;
      }

      const entries = Object.entries(registry.slots);
      if (entries.length === 0) {
        ctx.ui.notify(`No workflow model slots found in ${filePath}`, "warning");
        return;
      }

      const available = ctx.modelRegistry.getAvailable();
      const all = ctx.modelRegistry.getAll();
      const changes: string[] = [];

      await ctx.ui.custom((tui, theme, _keybindings, done) => {
        const container = new Container();
        container.addChild(new Text(theme.fg("accent", theme.bold("Workflow Models")), 1, 1));

        const items: SettingItem[] = entries.map(([slotId, slot]) => ({
          id: slotId,
          label: `${slot.group} · ${slot.label}`,
          description: `${slot.description}\nSlot: ${slotId}`,
          currentValue: slot.model,
          submenu: (currentValue, finishSubmenu) => createModelPickerSubmenu(
            `${slot.group} · ${slot.label}`,
            currentValue,
            buildModelChoices(available, all, currentValue),
            theme,
            finishSubmenu,
          ),
        }));

        const settingsList = new SettingsList(
          items,
          Math.min(items.length + 2, 16),
          getSettingsListTheme(),
          (slotId, newModel) => {
            try {
              const { previous, current } = setWorkflowModel(slotId, newModel, filePath);
              if (previous !== current) {
                changes.push(`${slotId}: ${previous} -> ${current}`);
              }
            } catch (error) {
              ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
            }
          },
          () => done(undefined),
          { enableSearch: true },
        );
        container.addChild(settingsList);

        return {
          render: (width: number) => container.render(width),
          invalidate: () => container.invalidate(),
          handleInput: (data: string) => {
            settingsList.handleInput(data);
            tui.requestRender();
          },
        };
      });

      if (changes.length > 0) {
        ctx.ui.notify(`Updated workflow models:\n${changes.join("\n")}`, "info");
      }
    },
  });
}
