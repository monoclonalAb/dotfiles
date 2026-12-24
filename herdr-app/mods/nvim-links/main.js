// Terminal file links -> Neovim.
//
// Herdr's link handler loader resolves `./link.js` inside the mod folder and
// refuses symlinks pointing into the dotfiles repository (unlike `main.js`,
// which is allowed to be a link). So this status-bar mod (0 px in eric.json)
// keeps the link handler's source here and writes `~/.config/herdr-app/mods/
// nvim-links/link.js` as a real file whenever it changes, matching how
// spaces-tree writes its `.svg` assets.

import { View, div } from "gpui-kit";
import { appHome, checking, readTextFile, writeTextFile } from "herdr";

export const LINK_SOURCE = `// Terminal file links -> Neovim.
// Generated from herdr-app/mods/nvim-links/main.js; edit that file instead.
//
// Cmd-clicking a local file link (Pi's file:// links or plain paths like
// src/foo.ts:42) opens the file in an existing Neovim pane in the same Space
// (preferring the same tab, then the most recently visited) and focuses it.
// If the Space has no Neovim pane yet, Neovim opens in the best fit for the
// clicked pane's size: split right when wide enough, split down when tall
// enough, or a new tab in the same Space when splitting either way would be
// too cramped.
//
// Web links, directories, remote files and binary media (images, PDFs, etc.)
// pass through to Herdr's usual opener.

import { spaces, panes, terminals, settings, shared, exec, hc, run, notify } from "herdr";

const PATH = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin";
const MIN_SPLIT_COLS = 55;
const MIN_SPLIT_ROWS = 16;

// Media and archive files that belong in Preview / macOS rather than Neovim.
const PASS_EXT = /\\.(?:png|jpe?g|gif|webp|bmp|ico|icns|tiff?|avif|heic|pdf|mp4|mov|webm|mp3|wav|m4a|ogg|zip|tar|gz|bz2|xz|7z|dmg|pkg)$/i;

// Same rule as spaces-tree and pane-keys: a terminal pane currently running nvim.
export function isEditor(pane) {
  return Boolean(pane?.terminal) && pane.program?.key === "nvim" && !pane.program?.agent;
}

// Parse 1-based { line, column } from Herdr's parsed coordinates or a file://
// #L42[:7][-L50] fragment (Herdr leaves link.line unset on file: URIs).
export function parseLocation(link) {
  if (Number.isInteger(link?.line) && link.line >= 1) {
    const column = Number.isInteger(link.column) && link.column >= 1 ? link.column : undefined;
    return { line: link.line, column };
  }
  const raw = typeof link?.raw === "string" ? link.raw : "";
  const hash = raw.indexOf("#");
  if (hash < 0) return {};
  const m = /^L([1-9]\\d{0,8})(?::([1-9]\\d{0,8}))?(?:-L?[1-9]\\d{0,8})?$/.exec(raw.slice(hash + 1));
  if (!m) return {};
  return { line: Number(m[1]), ...(m[2] ? { column: Number(m[2]) } : {}) };
}

// Validate a local file target; returns null when the click should pass through.
export function targetFor(click) {
  const link = click?.link;
  const source = click?.source;
  if (link?.kind !== "file" || source?.machine) return null;
  const path = typeof link.path === "string" ? link.path : "";
  if (!path.startsWith("/") || path.startsWith("//") || /[\\x00-\\x1f\\x7f-\\x9f]/.test(path)) return null;
  if (PASS_EXT.test(path)) return null;
  const { line, column } = parseLocation(link);
  return { path, line, column };
}

// Existing Neovim panes in the clicked Space, best match first:
// 1. Same tab as the clicked pane
// 2. Most recently visited (pane-keys.recent)
// 3. Active tab of the Space
// 4. Pane order
export function pickEditors(source, spaceList, paneList, recent = []) {
  if (!source?.space) return [];
  const space = (spaceList ?? []).find((s) => s.id === source.space);
  if (!space) return [];
  const tabs = space.tabs ?? [];
  const spaceTabs = new Set(tabs.map((t) => t.id));
  const activeTab = tabs.find((t) => t.active)?.id ?? null;
  const recency = new Map((Array.isArray(recent) ? recent : []).map((addr, i) => [addr, i]));
  const rankOf = (addr) => recency.get(addr) ?? Number.MAX_SAFE_INTEGER;

  return (paneList ?? [])
    .filter((p) => isEditor(p) && spaceTabs.has(p.tab))
    .map((p, i) => ({
      pane: p,
      sameTab: p.tab === source.tab ? 0 : 1,
      recent: rankOf(p.terminal),
      active: p.tab === activeTab ? 0 : 1,
      i,
    }))
    .sort((a, b) => a.sameTab - b.sameTab || a.recent - b.recent || a.active - b.active || a.i - b.i)
    .map((entry) => entry.pane);
}

// Choose where a new Neovim pane fits best based on the clicked terminal's
// current grid size (cols x rows) and cell aspect ratio:
// - Split right if wide enough (and visually at least as wide as tall)
// - Split down if tall enough
// - New tab in the same Space if splitting either way would be too cramped
export function choosePlacement(dims, look = {}) {
  const cols = Number(dims?.cols);
  const rows = Number(dims?.rows);
  if (!Number.isFinite(cols) || cols <= 0 || !Number.isFinite(rows) || rows <= 0) {
    return "right";
  }
  const lineHeight = Number(look?.terminal_line_height) || 1;
  const cellWidth = Number(look?.terminal_cell_width) || 1;
  const cellAspect = (2 * lineHeight) / cellWidth;
  const canRight = cols >= MIN_SPLIT_COLS * 2;
  const canDown = rows >= MIN_SPLIT_ROWS * 2;
  if (canRight && canDown) return cols >= rows * cellAspect ? "right" : "down";
  if (canRight) return "right";
  if (canDown) return "down";
  return "tab";
}

async function readTerminalDims(address) {
  if (!address) return null;
  const live = (terminals() ?? []).find((t) => t.address === address);
  if (Number.isFinite(live?.cols) && Number.isFinite(live?.rows)) {
    return { cols: live.cols, rows: live.rows };
  }
  try {
    const r = await hc(["get", address, "--json"]);
    if (r.code !== 0) return null;
    const info = JSON.parse(r.stdout || "{}");
    if (Number.isFinite(info?.cols) && Number.isFinite(info?.rows)) {
      return { cols: info.cols, rows: info.rows };
    }
  } catch { /* fall back to default split */ }
  return null;
}

// Arguments to start a new Neovim split pane on \`target\`.
export function spawnArgv(nvimPath, target) {
  const args = [nvimPath, "--cmd", "set nomodeline noexrc"];
  if (target.line) {
    args.push(\`+call cursor(\${target.line},\${target.column ?? 1})\`, "+normal! zz");
  }
  args.push("--", target.path);
  return args;
}

// Shell helper: verifies regular file, tries each candidate Neovim pane's RPC
// socket in priority order, or prints the nvim binary path for a fresh split.
// Positional args: $1 = path, $2 = line (or ""), $3 = column (or ""), $4.. = terminal IDs.
const OPEN_SCRIPT = \`
PATH="\${PATH}"
file=$1
line=$2
col=$3
shift 3

[ -f "$file" ] || exit 3
nvim=$(command -v nvim) || exit 4

if [ "$#" -gt 0 ]; then
  user=\\\${USER:-$(id -un)}
  darwin_tmp=$(getconf DARWIN_USER_TEMP_DIR 2>/dev/null || true)
  sockets=""
  for base in "\\\${TMPDIR:-}" "$darwin_tmp" /tmp; do
    [ -n "$base" ] || continue
    base=\\\${base%/}
    for sock in "$base"/nvim."$user"/*/nvim.*.0; do
      [ -S "$sock" ] || continue
      case "$sockets" in
        *"$sock"*) continue ;;
      esac
      pid=\\\${sock##*/nvim.}
      pid=\\\${pid%.0}
      case "$pid" in
        ''|*[!0-9]*) continue ;;
      esac
      kill -0 "$pid" 2>/dev/null || continue
      sockets="$sockets
$sock"
    done
  done

  for tid in "$@"; do
    matched=$(printf '%s\\\\n' "$sockets" | while IFS= read -r sock; do
      [ -n "$sock" ] || continue
      got=$("$nvim" --server "$sock" --remote-expr 'getenv("HC_TERMINAL_ID")' 2>/dev/null || true)
      if [ "$got" = "$tid" ]; then
        printf '%s\\\\n' "$sock"
        break
      fi
    done)
    if [ -n "$matched" ]; then
      if "$nvim" --server "$matched" --remote "$file" >/dev/null 2>&1; then
        if [ -n "$line" ]; then
          "$nvim" --server "$matched" --remote-expr "execute('call cursor($line,$col) | normal! zz')" >/dev/null 2>&1 || true
        fi
        printf 'reused %s\\\\n' "$tid"
        exit 0
      fi
    fi
  done
fi

printf 'spawn %s\\\\n' "$nvim"
\`;

export async function handleLink(click) {
  const target = targetFor(click);
  if (!target) return "pass";

  const source = click.source ?? {};
  const editors = pickEditors(source, spaces(), panes(), shared("pane-keys.recent"));
  const line = target.line ? String(target.line) : "";
  const col = target.line ? String(target.column ?? 1) : "";

  const result = await exec("/bin/sh", ["-c", OPEN_SCRIPT, "_", target.path, line, col, ...editors.map((p) => p.terminal)]);
  if (result.code === 3) return "pass";
  if (result.code === 4) {
    notify({ title: "Neovim not found", body: "Could not find nvim on the standard Homebrew PATH.", level: "error" });
    return "handled";
  }
  if (result.code !== 0) {
    notify({ title: "Could not open in Neovim", body: (result.stderr || result.stdout || \`exit \${result.code}\`).trim(), level: "error" });
    return "handled";
  }

  const out = (result.stdout || "").trim();
  if (out.startsWith("reused ")) {
    const tid = out.slice("reused ".length).trim();
    const match = editors.find((p) => p.terminal === tid);
    if (match) run("pane.focus", { pane: match.pane });
    return "handled";
  }

  if (out.startsWith("spawn ")) {
    const nvimPath = out.slice("spawn ".length).trim() || "nvim";
    const argv = spawnArgv(nvimPath, target);
    const dims = await readTerminalDims(source.terminal);
    const place = choosePlacement(dims, settings());
    if (place !== "tab" && source.pane) {
      run("pane.split", { direction: place, pane: source.pane, argv });
    } else {
      run("terminal.open", { place, argv, ...(source.cwd ? { folder: source.cwd } : {}) });
    }
    return "handled";
  }

  return "pass";
}
`;

export default class NvimLinks extends View {
  init(_props, cx) {
    if (checking()) return;
    cx.spawn(async () => {
      try {
        const dest = `${appHome()}/mods/nvim-links/link.js`;
        const current = await readTextFile(dest);
        if (current !== LINK_SOURCE) await writeTextFile(dest, LINK_SOURCE, current);
      } catch { /* check catches a missing link.js */ }
    });
  }

  render() {
    return div();
  }
}
