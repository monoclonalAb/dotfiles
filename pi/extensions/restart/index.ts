// /restart, and a line above the input box when this session is out of date:
// a newer Pi is installed than the one running (/restart), or extensions,
// prompts, settings or context files changed since it started (/reload; see
// resources.ts).
//
// A running Pi keeps the code it started with. Installing a new Pi replaces the
// files on disk but not the running process, so a session left open for days
// keeps running the old version (and code it loads later can come from the new
// one). /reload reloads extensions, skills and settings, not Pi itself. The
// conversation lives in its session file, so a new process started with
// `pi --session <file>` continues it with nothing lost. Example:
//
//   1. Nov 20: t7 starts Pi 1.5.2.
//   2. Nov 23 14:23: Pi 1.6.0 is installed. Within a minute t7 shows, just above
//      its input box: "Pi 1.6.0 is installed; this session runs 1.5.2. Type
//      /restart to reopen it on 1.6.0."
//   3. Nov 24: you type /restart in t7. Pi quits, and relaunch.mjs (started just
//      before, detached) waits for it to exit, then types `pi --session '<file>'`
//      into the shell that comes back, with the Herdr app's `hc send`. The same
//      conversation reopens on 1.6.0.
//
// Under the `pi` wrapper (bin/pi) step 3 needs no helper: the wrapper starts Pi
// again at once, in any terminal, Pi Tasks included.
//
// A conversation with no messages yet has no session file (see saveSetup), so
// /restart writes one first, and the new Pi sets back its model and thinking
// level (see restoreSetup).
//
// It never restarts or reloads by itself. Outside the Herdr app (no HC_TERMINAL_ID)
// and without the wrapper, /restart only shows the command to run. Nothing reaches the model.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CONFIG_DIR_NAME, getAgentDir, getPackageDir, VERSION, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { resourceWatch, type Where } from "./resources.ts";

export const WIDGET_KEY = "restart";
export const CHECK_MS = 60_000;
const PACKAGE_NAME = "@earendil-works/pi-coding-agent";
const HELPER = fileURLToPath(new URL("./relaunch.mjs", import.meta.url));

export type InstallChange = { kind: "updated"; version: string } | { kind: "removed" };

// Single-quoted for the shell.
export const quote = (text: string) => `'${text.replace(/'/g, "'\\''")}'`;

// The installed Pi differs from the running one (`running` is this process's
// in-memory version: extensions import Pi's own loaded module, not the files on disk).
export function installChange(packageJson: string | undefined, running: string,
  read: (path: string) => string = (path) => readFileSync(path, "utf8")): InstallChange | undefined {
  if (!packageJson) return undefined;
  let installed: { name?: unknown; version?: unknown };
  try {
    installed = JSON.parse(read(packageJson));
  } catch (error) {
    // Half-written during an install: decide on the next check.
    return (error as NodeJS.ErrnoException)?.code === "ENOENT" ? { kind: "removed" } : undefined;
  }
  if (installed?.name !== PACKAGE_NAME || typeof installed.version !== "string") return undefined;
  return installed.version === running ? undefined : { kind: "updated", version: installed.version };
}

export const notice = (change: InstallChange, running: string) =>
  change.kind === "updated"
    ? `Pi ${change.version} is installed; this session runs ${running}. Type /restart to reopen it on ${change.version}.`
    : `Pi was reinstalled; this session runs ${running}. Type /restart to reopen it on the new one.`;

// The package.json this process started from, found once per process: once the
// install is replaced or removed, looking again could find an unrelated one.
const STARTUP = Symbol.for("dotfiles.restart.package-json");
function startupPackageJson(): string | undefined {
  const holder = globalThis as { [STARTUP]?: string | null };
  if (holder[STARTUP] === undefined) {
    try { holder[STARTUP] = join(getPackageDir(), "package.json"); } catch { holder[STARTUP] = null; }
  }
  return holder[STARTUP] ?? undefined;
}

export interface RestartOptions {
  env?: { HC_TERMINAL_ID?: string; HC_BIN_PATH?: string; PI_PARK_FILE?: string; PI_PARK_PID?: string; PI_PARK_NOW?: string };
  parentPid?: number;
  write?: (path: string, text: string) => void;
  running?: string;
  packageJson?: string;
  read?: (path: string) => string;
  exists?: (path: string) => boolean;
  launch?: (args: string[]) => void;
  pid?: number;
  every?: number;
  where?: (ctx: ExtensionContext) => Where;
  startedAt?: number;
  argv?: string[];
}

// `a, b, c and 2 more`
export function listed(labels: string[], most = 3): string {
  const shown = labels.slice(0, labels.length > most ? most - 1 : most);
  const rest = labels.length - shown.length;
  return rest > 0 ? `${shown.join(", ")} and ${rest} more` : shown.length > 1
    ? `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}` : shown.join("");
}

export const reloadNotice = (labels: string[]) =>
  `Changed since this session started: ${listed(labels)}. Type /reload to load them.`;

// The files this session loaded: context files as Pi lists them for the system prompt.
function whereOf(ctx: ExtensionContext): Where {
  const options = (ctx as { getSystemPromptOptions?: () => { contextFiles?: { path: string }[] } }).getSystemPromptOptions?.();
  const contextFiles = options?.contextFiles?.map((file) => file.path)
    ?? [...(ctx.getSystemPrompt?.() ?? "").matchAll(/<project_instructions path="([^"]+)">/g)].map((match) => match[1]!);
  return { agentDir: getAgentDir(), cwd: ctx.cwd, configDir: CONFIG_DIR_NAME, trusted: ctx.isProjectTrusted?.() ?? false, contextFiles };
}

// Pi creates the session file at the conversation's first message, so a Pi
// opened and not used yet has none: what was set up in it (/name, /skill
// choices) is only in memory. This writes it out as Pi would (the header, then
// one entry per line), so the new Pi opens with it. Example:
//
//   1. 09:00: Pi opens; you turn on two skills with /skill. No file yet.
//   2. 09:01: you type /restart. This writes the file, with those choices in it.
//   3. The new Pi opens that file: still no messages, the same two skills on.
//
// The model and thinking level are written too, but Pi does not read them back
// (restoreSetup does).
//
// Only just before Pi quits: a Pi that stays open would fail to create the file
// at its first message (it never writes over one), so a hand-over that fails
// removes it again. Returns whether it wrote the file.
export function saveSetup(file: string, session: Pick<ExtensionContext["sessionManager"], "getHeader" | "getEntries">,
  exists: (path: string) => boolean = existsSync): boolean {
  if (exists(file)) return false;
  const header = session.getHeader();
  if (!header) throw new Error("no session header");
  const text = [header, ...session.getEntries()].map((entry) => `${JSON.stringify(entry)}\n`).join("");
  mkdirSync(dirname(file), { recursive: true });
  try {
    writeFileSync(file, text, { flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "EEXIST") return false; // Pi's own, written meanwhile
    try { rmSync(file, { force: true }); } catch { /* best effort */ }
    throw error;
  }
  return true;
}

// Entries that make a session one with messages: Pi then restores the model and
// thinking level itself.
const CONVERSATION = new Set(["message", "custom_message", "branch_summary", "compaction"]);

// Command-line options that choose the model or thinking level, before a literal
// "--". They win over what the session recorded, as in Pi (`--models` does not).
export function choosesModel(argv: string[]) {
  for (const argument of argv) {
    if (argument === "--") return false;
    if (/^--(model|provider|thinking)(=|$)/.test(argument)) return true;
  }
  return false;
}

// Pi takes the model and thinking level from a session only once it has
// messages. A session with none opens on the defaults, which Pi records over
// the session's own. At startup this sets back the last ones recorded before
// this process started, as Pi does for a session with messages. Example:
//
//   1. 09:00: Pi opens on the default model, Opus at xhigh. You pick GPT-6 with
//      `/model gpt-6` and Shift+Tab to low, for this conversation only.
//   2. 09:01: you type /restart before typing anything else. saveSetup writes
//      the file: Opus xhigh, then GPT-6 low.
//   3. The new Pi opens it on Opus xhigh and records that at 09:01:05. This
//      finds GPT-6 low as the last entries before 09:01:05 and sets them back.
//
// Nothing changes when the command line names a model or thinking level, or
// when a model is no longer there or has no key (Pi's default stays).
export async function restoreSetup(pi: Pick<ExtensionAPI, "setModel" | "getThinkingLevel" | "setThinkingLevel">,
  ctx: Pick<ExtensionContext, "sessionManager" | "model" | "modelRegistry">, startedAt: number, argv: string[]) {
  if (choosesModel(argv)) return;
  const branch = ctx.sessionManager.getBranch();
  if (branch.some((entry) => CONVERSATION.has(entry.type))) return;
  const earlier = branch.filter((entry) => Date.parse(entry.timestamp) < startedAt);
  const model = earlier.findLast((entry) => entry.type === "model_change");
  const thinking = earlier.findLast((entry) => entry.type === "thinking_level_change");
  if (model?.type === "model_change" && (ctx.model?.provider !== model.provider || ctx.model?.id !== model.modelId)) {
    const found = ctx.modelRegistry.find(model.provider, model.modelId);
    if (found) await pi.setModel(found);
  }
  if (thinking?.type === "thinking_level_change" && pi.getThinkingLevel() !== thinking.thinkingLevel) {
    pi.setThinkingLevel(thinking.thinkingLevel as Parameters<typeof pi.setThinkingLevel>[0]);
  }
}

// Detached, so it outlives this Pi; its own process group, so Pi's exit does not take it along.
function launchHelper(args: string[]) {
  spawn(process.execPath, [HELPER, ...args], { detached: true, stdio: "ignore" }).unref();
}

export function registerRestart(pi: ExtensionAPI, options: RestartOptions = {}) {
  const env = options.env ?? (process.env as RestartOptions["env"] & object);
  const terminal = env.HC_TERMINAL_ID?.trim();
  const hc = env.HC_BIN_PATH?.trim() || "hc";
  const running = options.running ?? VERSION;
  const exists = options.exists ?? existsSync;
  const launch = options.launch ?? launchHelper;
  const pid = options.pid ?? process.pid;
  // The `pi` wrapper (bin/pi) that started this Pi reopens a session left in
  // PI_PARK_FILE; with PI_PARK_FILE.now it does so at once. PI_PARK_NOW holds the
  // pid of a wrapper that knows .now: an older one would wait for a key, and it may
  // have inherited a newer one's PI_PARK_NOW. Any terminal, Pi Tasks too.
  const parent = String(options.parentPid ?? process.ppid);
  const wrapper = env.PI_PARK_FILE && env.PI_PARK_PID === parent && env.PI_PARK_NOW === parent ? env.PI_PARK_FILE : undefined;
  const write = options.write ?? writeFileSync;
  let timer: ReturnType<typeof setInterval> | undefined;
  let shown: string | undefined;
  let resources: ReturnType<typeof resourceWatch> | undefined;

  // One line between the transcript and the input box, where /restart or /reload
  // is typed. A Pi update comes first: restarting also loads everything else.
  const check = (ctx: ExtensionContext) => {
    try {
      const change = installChange(options.packageJson ?? startupPackageJson(), running, options.read);
      const changed = change ? [] : resources?.changes() ?? [];
      const text = change ? notice(change, running) : changed.length ? reloadNotice(changed) : undefined;
      if (text === shown) return;
      shown = text;
      ctx.ui.setWidget(WIDGET_KEY, text ? [ctx.ui.theme.fg("warning", text)] : undefined, { placement: "aboveEditor" });
    } catch { /* a notice is never worth an error */ }
  };

  pi.on("session_start", async (event, ctx) => {
    if (event.reason === "startup") {
      try {
        await restoreSetup(pi, ctx, options.startedAt ?? performance.timeOrigin, options.argv ?? process.argv.slice(2));
      } catch { /* Pi's defaults stay */ }
    }
    if (ctx.mode !== "tui") return;
    shown = undefined; // a reload or new session starts with no widgets
    try { resources = resourceWatch((options.where ?? whereOf)(ctx)); } catch { resources = undefined; }
    check(ctx);
    clearInterval(timer);
    timer = setInterval(() => check(ctx), options.every ?? CHECK_MS);
    timer.unref?.();
  });

  pi.on("session_shutdown", async () => {
    clearInterval(timer);
    timer = undefined;
  });

  pi.registerCommand("restart", {
    description: "Reopen this conversation in a new Pi process, e.g. after a Pi update",
    handler: async (_args, ctx) => {
      const file = ctx.sessionManager.getSessionFile();
      if (!file) {
        ctx.ui.notify("Nothing to reopen: this conversation is not saved to a file (pi --no-session)", "error");
        return;
      }
      const command = `pi --session ${quote(file)}`;
      let saved = false;
      // Pi stays open after all: it must be able to create its file at the first message.
      const unsave = () => {
        if (!saved) return;
        try { rmSync(file, { force: true }); } catch { /* best effort */ }
      };
      if (ctx.mode === "tui" && wrapper) {
        if (!ctx.isIdle()) {
          ctx.ui.notify("Pi is still working. Run /restart when it has finished.", "warning");
          return;
        }
        try {
          saved = saveSetup(file, ctx.sessionManager, exists);
          write(`${wrapper}.now`, "");
          write(wrapper, file);
        } catch {
          // A partly written session file would turn the next quit into a park.
          for (const path of [wrapper, `${wrapper}.now`]) {
            try { rmSync(path, { force: true }); } catch { /* best effort */ }
          }
          unsave();
          ctx.ui.notify(`Could not hand this conversation to the pi wrapper, so Pi stays open. To restart, quit, then run: ${command}`, "error");
          return;
        }
        ctx.shutdown();
        return;
      }
      if (ctx.mode !== "tui" || !terminal) {
        ctx.ui.notify(`Pi reopens itself only in the Herdr app. Quit, then run: ${command}`, "info");
        return;
      }
      if (!ctx.isIdle()) {
        ctx.ui.notify("Pi is still working. Run /restart when it has finished.", "warning");
        return;
      }
      // Nothing else could type the command once Pi has quit, so check hc answers first.
      try {
        const result = await pi.exec(hc, ["get", terminal, "--json"], { timeout: 3000 });
        if (result.code !== 0 || JSON.parse(result.stdout ?? "").state !== "live") throw new Error(result.stderr);
      } catch {
        ctx.ui.notify(`Could not reach the Herdr app (hc), so Pi stays open. To restart, quit, then run: ${command}`, "error");
        return;
      }
      try {
        saved = saveSetup(file, ctx.sessionManager, exists);
        launch([String(pid), hc, terminal, command]);
      } catch {
        unsave();
        ctx.ui.notify(`Could not start the restart, so Pi stays open. To restart, quit, then run: ${command}`, "error");
        return;
      }
      ctx.shutdown();
    },
  });
}

export default function restartExtension(pi: ExtensionAPI) {
  registerRestart(pi);
}
