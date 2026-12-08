// Theme keys: switch the Catppuccin flavour from the Herdr app, as Alacritty's
// Ctrl+Shift+T does. Lives in the status bar (0 px), where its key commands
// always arrive.
//
//   theme-keys.cycle   the next flavour: latte, frappe, macchiato, mocha, then
//                      latte again (Ctrl+Shift+T)
//
// It runs bin/theme, the only writer of the flavour (docs/THEME.md). That
// recolours this app (its settings.json), Neovim and the other terminals; Pi
// follows the app's light or dark background by itself.

import { View, div } from "gpui-kit";
import { exec, home, notify, nextCommand } from "herdr";

// The `theme` arguments for each command this mod takes.
export const THEME_ARGS = { cycle: ["cycle"] };

// Runs `theme` for `command`; throws with its error when it fails.
export async function switchTheme(command) {
  const args = THEME_ARGS[command];
  if (!args) throw new Error(`theme-keys has no command "${command}"`);
  const r = await exec(`${home()}/.local/bin/theme`, args, { timeout: 30000 });
  if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim() || `theme exited ${r.code}`);
  return r.stdout.trim();
}

export default class ThemeKeys extends View {
  init(_props, cx) {
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        try { await switchTheme(command); }
        catch (e) { notify({ title: "Theme change failed", body: String(e?.message ?? e), level: "error" }); }
        cx.notify();
      }
    });
  }

  render() {
    return div();
  }
}
