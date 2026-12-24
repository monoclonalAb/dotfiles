// Pi reports failed MCP connections at session start as one warning listing
// every server's first error line. On a network where Google and other hosts
// time out, that is a large yellow block of expected failures in every new
// session. This display-only extension softens that warning: when every listed
// problem is a failed connection, it becomes one info status line naming the
// servers (details stay in /mcp). Config errors, sign-ins and demoted tools are
// left as they were, and so are all other notifications.
//
// Pi builds one shared UI context per session and every extension's `ctx.ui`
// reads it, so replacing its `notify` catches the built-in MCP extension's call
// whichever order the extensions load in. The replacement is installed once
// per UI context, on session_start.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const HEADER = "MCP servers need attention:\n";
const FOOTER = "\nRun /mcp to fix.";
const FAILED = /^([A-Za-z0-9_-]+): failed(?::[\s\S]*)?$/;

export interface CompactNotice {
  message: string;
  type: "info" | "warning";
}

/** Condense a failed-connection MCP warning; return undefined to leave any other notification alone. */
export function compactMcpWarning(message: string): CompactNotice | undefined {
  if (!message.startsWith(HEADER)) return undefined;
  let body = message.slice(HEADER.length);
  if (body.endsWith(FOOTER)) body = body.slice(0, -FOOTER.length);
  const lines = body.split("\n").map((line) => line.trim()).filter(Boolean);
  if (lines.length === 0) return undefined;

  const failed: string[] = [];
  const other: string[] = [];
  for (const line of lines) {
    const match = FAILED.exec(line);
    if (match) failed.push(match[1]);
    else other.push(line);
  }
  if (failed.length === 0) return undefined;

  const unavailable = `MCP servers unavailable: ${failed.join(", ")}`;
  if (other.length === 0) {
    return { message: `${unavailable}; run /mcp for details.`, type: "info" };
  }
  return {
    message: `${HEADER}${other.map((line) => `  ${line}`).join("\n")}\n  ${unavailable}\nRun /mcp to fix.`,
    type: "warning",
  };
}

type Notify = (message: string, type?: "info" | "warning" | "error") => void;
type NotifiableUI = { notify: Notify };
const WRAPPED = Symbol.for("dotfiles.quiet-mcp-notices.wrapped");

/** Replace one shared UI context's notify method with the condensing wrapper, once. */
export function wrapNotify(ui: NotifiableUI): void {
  const holder = ui as NotifiableUI & { [WRAPPED]?: boolean };
  if (holder[WRAPPED]) return;
  holder[WRAPPED] = true;
  const notify = ui.notify.bind(ui);
  ui.notify = (message, type) => {
    const compact = compactMcpWarning(message);
    if (compact) return notify(compact.message, compact.type);
    return notify(message, type);
  };
}

export default function (pi: ExtensionAPI) {
  pi.on("session_start", (_event, ctx) => {
    if (ctx.hasUI) wrapNotify(ctx.ui);
  });
}
