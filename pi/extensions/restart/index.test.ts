// bun test ./pi/extensions/restart/*.test.ts
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock, test } from "bun:test";
import type { RestartOptions } from "./index.ts";

mock.module("@earendil-works/pi-coding-agent", () => ({
  VERSION: "0.0.0-test", getPackageDir: () => "/nowhere", getAgentDir: () => "/nowhere", CONFIG_DIR_NAME: ".pi",
}));
const { choosesModel, installChange, listed, notice, quote, registerRestart, reloadNotice, saveSetup, WIDGET_KEY } = await import("./index.ts");
// @ts-expect-error plain JavaScript helper
import { relaunch, shellInFront } from "./relaunch.mjs";

const pkg = (version: string, name = "@earendil-works/pi-coding-agent") => JSON.stringify({ name, version });
const missing = () => { throw Object.assign(new Error("gone"), { code: "ENOENT" }); };

test("the installed Pi is compared with the running one", () => {
  assert.equal(installChange("/p/package.json", "1.5.2", () => pkg("1.5.2")), undefined);
  assert.deepEqual(installChange("/p/package.json", "1.5.2", () => pkg("1.6.0")), { kind: "updated", version: "1.6.0" });
  assert.deepEqual(installChange("/p/package.json", "1.5.2", missing), { kind: "removed" });
  assert.equal(installChange("/p/package.json", "1.5.2", () => pkg("9.9.9", "something-else")), undefined, "not Pi's package.json");
  assert.equal(installChange("/p/package.json", "1.5.2", () => "{ half written"), undefined, "mid-install: next check decides");
  assert.equal(installChange(undefined, "1.5.2", () => pkg("1.6.0")), undefined);
  assert.equal(notice({ kind: "updated", version: "1.6.0" }, "1.5.2"),
    "Pi 1.6.0 is installed; this session runs 1.5.2. Type /restart to reopen it on 1.6.0.");
});

// What Pi holds in memory for a conversation with no messages yet.
const SETUP = [
  { type: "session", version: 3, id: "0b5e", timestamp: "2026-12-01T09:00:00.000Z", cwd: "/work" },
  { type: "model_change", id: "a1", parentId: null, timestamp: "2026-12-01T09:00:01.000Z", provider: "openai", modelId: "gpt-6" },
  { type: "custom", customType: "selective-skills-state", data: { enabledPaths: ["/s/x/SKILL.md"] }, id: "a2", parentId: "a1", timestamp: "2026-12-01T09:00:02.000Z" },
] as any[];
const SETUP_FILE = SETUP.map((entry) => `${JSON.stringify(entry)}\n`).join("");

function harness(options: RestartOptions = {}, { mode = "tui", idle = true, file = "/s/fix it's.jsonl" as string | null,
  hcGet = { code: 0, stdout: JSON.stringify({ state: "live" }), stderr: "" } as any, branch = [] as any[],
  model = { provider: "anthropic", id: "opus" }, thinking = "xhigh", models = ["anthropic/opus", "openai/gpt-6"], auth = true } = {}) {
  const handlers = new Map<string, (...args: any[]) => any>();
  const commands = new Map<string, any>();
  const widgets: (string[] | undefined)[] = [];
  const notes: [string, string][] = [];
  const execs: string[][] = [];
  const launched: string[][] = [];
  const choices: string[] = [];
  let shutdowns = 0;
  let installed = pkg("1.5.2");
  const where = { agentDir: "/nowhere/agent", cwd: "/nowhere", configDir: ".pi", trusted: false, contextFiles: [] as string[] };
  const pi = {
    on(name: string, handler: (...args: any[]) => any) { handlers.set(name, handler); },
    registerCommand(name: string, command: any) { commands.set(name, command); },
    async setModel(chosen: { provider: string; id: string }) {
      if (!auth) return false;
      choices.push(`model ${chosen.provider}/${chosen.id}`);
      model = chosen;
      return true;
    },
    getThinkingLevel: () => thinking,
    setThinkingLevel(level: string) { choices.push(`thinking ${level}`); thinking = level; },
    async exec(command: string, args: string[]) {
      execs.push([command, ...args]);
      if (hcGet instanceof Error) throw hcGet;
      return hcGet;
    },
  };
  registerRestart(pi as never, {
    env: { HC_TERMINAL_ID: "t7" }, running: "1.5.2", packageJson: "/p/package.json", pid: 4242,
    read: () => installed, exists: () => true, launch: (args) => launched.push(args), every: 5,
    where: () => where, startedAt: Date.parse("2026-12-01T09:05:00.000Z"), argv: [], ...options,
  });
  const ctx = {
    mode,
    get model() { return model; },
    modelRegistry: { find: (provider: string, id: string) => models.includes(`${provider}/${id}`) ? { provider, id } : undefined },
    isIdle: () => idle,
    shutdown: () => { shutdowns += 1; },
    sessionManager: { getSessionFile: () => file ?? undefined, getHeader: () => SETUP[0], getEntries: () => SETUP.slice(1),
      getBranch: () => branch },
    ui: {
      theme: { fg: (_color: string, text: string) => text },
      setWidget: (key: string, lines: string[] | undefined, options: { placement?: string }) => {
        assert.equal(key, WIDGET_KEY);
        assert.equal(options.placement, "aboveEditor");
        widgets.push(lines);
      },
      notify: (message: string, level: string) => notes.push([message, level]),
    },
  };
  return {
    widgets, notes, execs, launched, ctx, choices,
    get shutdowns() { return shutdowns; },
    install(version: string) { installed = pkg(version); },
    where,
    emit: (name: string, event: object = {}) => handlers.get(name)?.(event, ctx),
    restart: () => commands.get("restart").handler("", ctx),
  };
}

test("a line above the input box appears once a newer Pi is installed, and checks stop on shutdown", async () => {
  const h = harness();
  await h.emit("session_start", { reason: "startup" });
  assert.deepEqual(h.widgets, [], "up to date: nothing shown");
  h.install("1.6.0");
  await new Promise((done) => setTimeout(done, 30));
  assert.deepEqual(h.widgets, [["Pi 1.6.0 is installed; this session runs 1.5.2. Type /restart to reopen it on 1.6.0."]],
    "set once, not again on every check");
  h.install("1.5.2");
  await new Promise((done) => setTimeout(done, 30));
  assert.equal(h.widgets.at(-1), undefined, "back in step (a downgrade): removed");
  await h.emit("session_shutdown", { reason: "quit" });
  h.install("1.6.0");
  const seen = h.widgets.length;
  await new Promise((done) => setTimeout(done, 30));
  assert.equal(h.widgets.length, seen);
});

test("changed extensions or settings ask for /reload; a Pi update asks for /restart instead", async () => {
  const root = mkdtempSync(join(tmpdir(), "restart-notice-"));
  try {
    writeFileSync(join(root, "AGENTS.md"), "Be brief");
    const h = harness();
    h.where.contextFiles = [join(root, "AGENTS.md")];
    await h.emit("session_start", { reason: "startup" });
    writeFileSync(join(root, "AGENTS.md"), "Be thorough");
    await new Promise((done) => setTimeout(done, 30));
    assert.deepEqual(h.widgets.at(-1), [`Changed since this session started: ${join(root, "AGENTS.md")}. Type /reload to load them.`]);
    h.install("1.6.0");
    await new Promise((done) => setTimeout(done, 30));
    assert.match(h.widgets.at(-1)![0]!, /^Pi 1\.6\.0 is installed/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("names are listed in plain words", () => {
  assert.equal(listed(["a"]), "a");
  assert.equal(listed(["a", "b"]), "a and b");
  assert.equal(listed(["a", "b", "c"]), "a, b and c");
  assert.equal(listed(["a", "b", "c", "d"]), "a, b and 2 more");
  assert.equal(reloadNotice(["restart extension"]), "Changed since this session started: restart extension. Type /reload to load them.");
});

test("print and RPC sessions get no checks", async () => {
  for (const mode of ["print", "json", "rpc"]) {
    const h = harness({}, { mode });
    await h.emit("session_start", { reason: "startup" });
    assert.deepEqual(h.widgets, [], mode);
  }
});

test("/restart starts the helper with the quoted command, then quits", async () => {
  const h = harness();
  await h.restart();
  assert.deepEqual(h.execs, [["hc", "get", "t7", "--json"]]);
  assert.deepEqual(h.launched, [["4242", "hc", "t7", `pi --session '/s/fix it'\\''s.jsonl'`]]);
  assert.equal(h.shutdowns, 1);
  assert.deepEqual(h.notes, []);
});

test("/restart keeps Pi open when it could not reopen the conversation", async () => {
  const cases = [
    { name: "not saved to a file (--no-session)", h: harness({}, { file: null }), level: "error" },
    { name: "outside the Herdr app", h: harness({ env: {} }), level: "info" },
    { name: "busy", h: harness({}, { idle: false }), level: "warning" },
    { name: "hc fails", h: harness({}, { hcGet: { code: 1, stdout: "", stderr: "no core" } }), level: "error" },
    { name: "hc missing", h: harness({}, { hcGet: new Error("ENOENT") }), level: "error" },
    { name: "terminal finished", h: harness({}, { hcGet: { code: 0, stdout: JSON.stringify({ state: "finished" }) } }), level: "error" },
  ];
  for (const { name, h, level } of cases) {
    await h.restart();
    assert.equal(h.shutdowns, 0, name);
    assert.deepEqual(h.launched, [], name);
    assert.equal(h.notes.length, 1, name);
    assert.equal(h.notes[0][1], level, name);
  }
  const outside = cases[1].h;
  assert.match(outside.notes[0][0], /pi --session '\/s\/fix it'\\''s\.jsonl'/, "says what to run instead");
});

test("/restart of a conversation with no messages yet writes its setup to the session file first", async () => {
  const dir = mkdtempSync(join(tmpdir(), "restart-empty-"));
  try {
    // Herdr app: the helper types `pi --session <file>`, and that file now holds the setup.
    const file = join(dir, "sessions", "--work--", "2026-12-01_0b5e.jsonl");
    const h = harness({ exists: existsSync }, { file });
    await h.restart();
    assert.equal(readFileSync(file, "utf8"), SETUP_FILE);
    assert.deepEqual([h.launched.length, h.shutdowns, h.notes], [1, 1, []]);
    // Under the pi wrapper.
    const park = join(dir, "park");
    const wrapped = join(dir, "wrapped.jsonl");
    const w = harness({ exists: existsSync, env: { PI_PARK_FILE: park, PI_PARK_PID: "900", PI_PARK_NOW: "900" }, parentPid: 900 }, { file: wrapped });
    await w.restart();
    assert.deepEqual([readFileSync(wrapped, "utf8"), readFileSync(park, "utf8"), w.shutdowns], [SETUP_FILE, wrapped, 1]);
    // Pi's own file is never written over.
    writeFileSync(file, "pi's own\n");
    assert.equal(saveSetup(file, h.ctx.sessionManager as never), false);
    assert.equal(readFileSync(file, "utf8"), "pi's own\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("/restart of a conversation with no messages yet leaves no file when Pi stays open", async () => {
  // Pi creates the file at the first message and fails if one is there already.
  const dir = mkdtempSync(join(tmpdir(), "restart-empty-"));
  try {
    const file = join(dir, "s.jsonl");
    const cases = [
      { name: "outside the Herdr app", h: harness({ exists: existsSync, env: {} }, { file }) },
      { name: "busy", h: harness({ exists: existsSync }, { file, idle: false }) },
      { name: "hc fails", h: harness({ exists: existsSync }, { file, hcGet: { code: 1, stdout: "", stderr: "no core" } }) },
      { name: "helper fails to start", h: harness({ exists: existsSync, launch: () => { throw new Error("EAGAIN"); } }, { file }) },
      { name: "park file not written", h: harness({ exists: existsSync, env: { PI_PARK_FILE: join(dir, "park"), PI_PARK_PID: "900", PI_PARK_NOW: "900" }, parentPid: 900,
        write: () => { throw new Error("EACCES"); } }, { file }) },
    ];
    for (const { name, h } of cases) {
      await h.restart();
      assert.deepEqual([h.shutdowns, existsSync(file)], [0, false], name);
      assert.equal(h.notes.length, 1, name);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// A conversation /restart reopened with no messages: what it recorded before this
// process started at 09:05, then the defaults Pi recorded at startup.
const entry = (type: string, at: string, fields: object) => ({ type, id: at, parentId: null, timestamp: `2026-12-01T${at}.000Z`, ...fields });
const REOPENED = [
  entry("model_change", "09:00:00", { provider: "anthropic", modelId: "opus" }),
  entry("thinking_level_change", "09:00:00", { thinkingLevel: "xhigh" }),
  entry("model_change", "09:01:00", { provider: "openai", modelId: "gpt-6" }),
  entry("thinking_level_change", "09:01:30", { thinkingLevel: "low" }),
  entry("custom", "09:02:00", { customType: "selective-skills-state", data: { enabledPaths: [] } }),
  entry("model_change", "09:05:01", { provider: "anthropic", modelId: "opus" }),
  entry("thinking_level_change", "09:05:01", { thinkingLevel: "xhigh" }),
];

test("a conversation reopened with no messages gets back the model and thinking level it had", async () => {
  const h = harness({}, { branch: REOPENED });
  await h.emit("session_start", { reason: "startup" });
  assert.deepEqual(h.choices, ["model openai/gpt-6", "thinking low"]);
  for (const mode of ["print", "rpc"]) {
    const other = harness({}, { mode, branch: REOPENED });
    await other.emit("session_start", { reason: "startup" });
    assert.deepEqual(other.choices, ["model openai/gpt-6", "thinking low"], mode);
  }
  const keyless = harness({}, { branch: REOPENED, auth: false });
  await keyless.emit("session_start", { reason: "startup" });
  assert.deepEqual(keyless.choices, ["thinking low"], "no key for the model: Pi's default model stays");
  const gone = harness({}, { branch: REOPENED, models: ["anthropic/opus"] });
  await gone.emit("session_start", { reason: "startup" });
  assert.deepEqual(gone.choices, ["thinking low"], "model no longer there");
});

test("the model and thinking level are left alone unless Pi chose them over a messageless session's", async () => {
  const user = entry("message", "09:03:00", { message: { role: "user", content: "hi", timestamp: 0 } });
  const cases = [
    { name: "with messages, Pi restored them", h: harness({}, { branch: [...REOPENED.slice(0, 5), user] }) },
    { name: "new conversation: nothing earlier", h: harness({}, { branch: REOPENED.slice(5) }) },
    { name: "already on them", h: harness({}, { branch: REOPENED, model: { provider: "openai", id: "gpt-6" }, thinking: "low" }) },
    { name: "--model on the command line", h: harness({ argv: ["--session", "/s/a.jsonl", "--model", "opus"] }, { branch: REOPENED }) },
    { name: "--thinking=high on the command line", h: harness({ argv: ["--thinking=high"] }, { branch: REOPENED }) },
  ];
  for (const { name, h } of cases) {
    await h.emit("session_start", { reason: "startup" });
    assert.deepEqual(h.choices, [], name);
  }
  for (const reason of ["reload", "new", "resume", "fork"]) {
    const h = harness({}, { branch: REOPENED });
    await h.emit("session_start", { reason });
    assert.deepEqual(h.choices, [], reason);
  }
  assert.equal(choosesModel(["--models", "a,b", "--", "--model"]), false, "--models, and text after --");
  assert.equal(choosesModel(["--provider", "openai"]), true);
});

test("/restart under the pi wrapper hands the session to it and quits: no helper, no hc, any terminal", async () => {
  for (const env of [{ HC_TERMINAL_ID: "t7" }, {}]) {
    const park = join(mkdtempSync(join(tmpdir(), "restart-")), "park");
    const h = harness({ env: { ...env, PI_PARK_FILE: park, PI_PARK_PID: "900", PI_PARK_NOW: "900" }, parentPid: 900 });
    await h.restart();
    assert.equal(readFileSync(park, "utf8"), "/s/fix it's.jsonl");
    assert.ok(existsSync(`${park}.now`), "reopen at once, not when focused");
    assert.deepEqual([h.execs, h.launched, h.notes, h.shutdowns], [[], [], [], 1]);
  }
  const busy = harness({ env: { PI_PARK_FILE: "/nowhere/park", PI_PARK_PID: "900", PI_PARK_NOW: "900" }, parentPid: 900 }, { idle: false });
  await busy.restart();
  assert.deepEqual([busy.shutdowns, busy.notes[0]?.[1]], [0, "warning"]);
  const other = harness({ env: { HC_TERMINAL_ID: "t7", PI_PARK_FILE: "/nowhere/park", PI_PARK_PID: "901", PI_PARK_NOW: "901" }, parentPid: 900 });
  await other.restart();
  assert.equal(other.launched.length, 1, "another Pi's wrapper: the helper, as before");
  const older = harness({ env: { HC_TERMINAL_ID: "t7", PI_PARK_FILE: "/nowhere/park", PI_PARK_PID: "900" }, parentPid: 900 });
  await older.restart();
  assert.equal(older.launched.length, 1, "a wrapper started before it could reopen at once: the helper");
  const inherited = harness({ env: { HC_TERMINAL_ID: "t7", PI_PARK_FILE: "/nowhere/park", PI_PARK_PID: "900", PI_PARK_NOW: "800" }, parentPid: 900 });
  await inherited.restart();
  assert.equal(inherited.launched.length, 1, "an older wrapper that inherited a newer one's PI_PARK_NOW: the helper");
});

test("/restart that cannot hand over the session keeps Pi open and leaves no reopen-at-once mark", async () => {
  const dir = mkdtempSync(join(tmpdir(), "restart-"));
  const park = join(dir, "park");
  mkdirSync(park); // the session file cannot be written over a folder
  const h = harness({ env: { PI_PARK_FILE: park, PI_PARK_PID: "900", PI_PARK_NOW: "900" }, parentPid: 900 });
  await h.restart();
  assert.deepEqual([h.shutdowns, h.notes[0]?.[1], existsSync(`${park}.now`)], [0, "error", false]);
  rmSync(park, { recursive: true });
  // A session path cut short by a failed write must not turn a later quit into a park.
  const partial = harness({ env: { PI_PARK_FILE: park, PI_PARK_PID: "900", PI_PARK_NOW: "900" }, parentPid: 900,
    write: (path: string, text: string) => { if (path === park) { writeFileSync(path, text.slice(0, 5)); throw new Error("EFBIG"); } writeFileSync(path, text); } });
  await partial.restart();
  assert.deepEqual([partial.shutdowns, existsSync(park), existsSync(`${park}.now`)], [0, false, false]);
});

test("quoting survives single quotes", () => {
  assert.equal(quote("/s/it's here.jsonl"), `'/s/it'\\''s here.jsonl'`);
});

// --- relaunch.mjs ------------------------------------------------------------

const live = (name: string) => ({ state: "live", foreground: { name } });

function fakeRun(screens: object[], { piLives = 2, sendCode = 0 } = {}) {
  let clock = 0;
  let checks = 0;
  const calls: string[][] = [];
  return {
    calls,
    options: {
      pid: 4242, hc: "/x/hc", terminal: "t7", command: "pi --session '/s/a.jsonl'",
      isAlive: () => checks++ < piLives,
      exec: async (command: string, args: string[]) => {
        calls.push([command, ...args]);
        if (args[0] === "send") return { code: sendCode, stdout: "" };
        const screen = screens.length > 1 ? screens.shift() : screens[0];
        return { code: 0, stdout: JSON.stringify(screen) };
      },
      sleep: async (ms: number) => { clock += ms; },
      now: () => clock,
    },
  };
}

test("relaunch waits for Pi to exit and a shell to be in front, then types the command", async () => {
  const f = fakeRun([live("node"), live("node"), live("-zsh")]);
  assert.equal(await relaunch(f.options), "sent");
  assert.deepEqual(f.calls.at(-1), ["/x/hc", "send", "t7", "pi --session '/s/a.jsonl'"]);
  assert.equal(f.calls.filter((c) => c[1] === "get").length, 3, "asked until the shell came back");
});

test("relaunch never types into anything but a shell", async () => {
  const other = fakeRun([live("nvim")]);
  assert.equal(await relaunch(other.options), "no-shell");
  assert.equal(other.calls.some((c) => c[1] === "send"), false);
  const gone = fakeRun([{ state: "finished", foreground: {} }]);
  assert.equal(await relaunch(gone.options), "terminal-gone");
  const stuck = fakeRun([live("zsh")], { piLives: Infinity });
  assert.equal(await relaunch(stuck.options), "pi-still-running");
  assert.equal(stuck.calls.length, 0);
  const refused = fakeRun([live("zsh")], { sendCode: 1 });
  assert.equal(await relaunch(refused.options), "send-failed");
});

test("a shell in front means a live terminal with a shell as its foreground program", () => {
  assert.equal(shellInFront(live("zsh")), true);
  assert.equal(shellInFront(live("/bin/bash")), true);
  assert.equal(shellInFront(live("node")), false);
  assert.equal(shellInFront({ state: "finished", foreground: { name: "zsh" } }), false);
  assert.equal(shellInFront(undefined), false);
});
