// Popups: the terminal Herdr's popup keys, as terminals in app dialogs. Lives in
// the status bar (0 px), where its key commands always arrive.
//
//   popups.task           Pi Tasks (herdr/plugins/task-launcher), from the focused pane's folder;
//                         in another computer's Space the form runs there (see remoteTask)
//   popups.review         tuicr on the focused agent's changes (bin/herdr-review); for
//                         an agent on another computer it runs there (see remoteReview)
//   popups.review-branch  the same for its whole branch (herdr-review --branch)
//   popups.scrollback     the focused terminal's history in $EDITOR
//   popups.pr-review      asks for a pull request's link, then starts its /rho audit
//                         in a Space of its own (bin/review)
//   popups.cleanup        finished worktrees to tick and remove, closing their
//                         Spaces (bin/worktree-cleanup); this copy also keeps
//                         that list fresh in the background (warmCleanup)
//
// Each popup is an hc terminal without Herdr's space/tab labels (so it shows in
// no tab), drawn in a dialog under a small bar of this mod (props { bar }).
// The dialog closes when its program exits; the bar ends the program when the
// dialog is closed first (Esc goes to the program, so click outside or x).

import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { focused, agents, terminals, spaces, exec, readTextFile, run, hc, home, notify, openOverlay, closeOverlay, nextCommand, props, theme, checking, window } from "herdr";

const BAR = 28;
// Herdr's dialog frame: radius 8 with a 1 px border, so the bar's fill rounds to 7
// (square corners poke past the frame's). The terminal below needs the layout's
// "terminal_opacity": 0, so the frame's own rounded fill shows at its corners.
const FRAME_INNER_RADIUS = 7;
// Hotkey and GUI programs inherit no login shell: the same PATH the TUI's popups had.
const PATH = (from = home()) => `${from}/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin`;

// The worktree clean-up opens on the list its last check kept. Every minute
// while the window shows, `--refresh --if-older` checks again once that list is
// 10 minutes old (at low priority) and returns at once otherwise.
export const CLEANUP_LOOK = 60 * 1000, CLEANUP_MAX_AGE = 600, CLEANUP_TIMEOUT = 180 * 1000;

// Pi Tasks on another computer: the launcher there must hand the Space back (0.3+).
const HANDOFF_VERSION = [0, 3];

// The computer a Space lives on (`hc machine ls` name), null for this one.
export const machineOf = (spaceId, list) => list.find((space) => space.id === spaceId)?.machine ?? null;

// A terminal's address as its own computer knows it: "eric/t9" here is "t9" on eric.
export function addressOn(machine, address) {
  if (!machine) return address;
  if (!address.startsWith(`${machine}/`)) throw new Error(`${address} is not on ${machine}.`);
  return address.slice(machine.length + 1);
}

// The launcher's version from its herdr-plugin.toml, as [major, minor], or null.
export function launcherVersion(toml) {
  const m = /^version\s*=\s*"(\d+)\.(\d+)/m.exec(toml ?? "");
  return m ? [Number(m[1]), Number(m[2])] : null;
}
export const handsOff = (version) => !!version
  && (version[0] > HANDOFF_VERSION[0] || (version[0] === HANDOFF_VERSION[0] && version[1] >= HANDOFF_VERSION[1]));

// The Space a form on another computer wrote (app-rpc.mjs), as space.new arguments.
// Throws on anything else: the file is the only thing that says what to start.
export function handedOffSpace(text) {
  const value = JSON.parse(text);
  const { name, folder, argv } = value ?? {};
  if (typeof folder !== "string" || !folder.startsWith("/")) throw new Error("the handed-off Space has no folder");
  if (!Array.isArray(argv) || !argv.length || argv.some((a) => typeof a !== "string")) throw new Error("the handed-off Space has no program");
  return { ...(typeof name === "string" && name ? { name } : {}), folder, argv };
}

// One `hc wait --json` reply: has the form ended (exited, or already gone)?
export function formEnded(result) {
  let reply;
  try { reply = JSON.parse(result.stdout || result.stderr); } catch { /* below */ }
  if (reply?.ended || reply?.error?.kind === "not_found") return true;
  if (result.code === 0 && reply?.reason) return false;
  throw new Error(reply?.error?.message || (result.stderr || result.stdout).trim() || `hc wait exited ${result.code}`);
}

export default class Popups extends View {
  init(_props, cx) {
    if (props()?.bar) return;
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        try { await this.command(command); }
        catch (e) { notify({ title: "Popup failed", body: String(e?.message ?? e), level: "error" }); }
        cx.notify();
      }
    });
    if (checking()) return;
    cx.timer.every(CLEANUP_LOOK, (cx) => this.warmCleanup(cx));
  }

  warmCleanup(cx) {
    if (this.warming || window()?.visible === false) return;
    this.warming = true;
    cx.spawn(async () => {
      try {
        await exec(`${home()}/.local/bin/worktree-cleanup`, ["--refresh", "--if-older", String(CLEANUP_MAX_AGE)], { timeout: CLEANUP_TIMEOUT });
      } catch { /* no script yet, or a failed check: C-a C-x checks again itself */ }
      finally { this.warming = false; }
    });
  }

  // The agent a review is for: the focused terminal when it is an agent, else the
  // only agent in the focused tab.
  reviewTarget() {
    const f = focused();
    const list = agents();
    const mine = list.find((a) => a.address === f?.terminal);
    if (mine) return mine;
    const inTab = list.filter((a) => a.tab === f?.tab);
    if (inTab.length === 1) return inTab[0];
    throw new Error(inTab.length ? `${inTab.length} agents in this tab; focus the one that should get the review` : "No agent in this tab; focus the agent pane and try again");
  }

  async command(command) {
    const f = focused();
    if (command === "task") {
      if (!f?.cwd) throw new Error("The focused pane needs a folder for Pi Tasks.");
      const source = JSON.stringify({ cwd: f.cwd, workspaceId: f.space });
      const machine = machineOf(f.space, spaces());
      if (machine) return this.remoteTask(machine, f.cwd, source);
      return this.open({
        title: "Pi task", cwd: f.cwd, width: 0.8, height: 560,
        env: { HERDR_TASK_BACKEND: "app", HERDR_TASK_SOURCE: source },
        argv: ["/bin/sh", `${home()}/.config/herdr/plugins/task-launcher/launch.sh`, "form"],
      });
    }
    if (command === "review" || command === "review-branch") {
      const agent = this.reviewTarget();
      const t = terminals().find((x) => x.address === agent.address);
      const cwd = t?.foreground?.cwd || t?.cwd;
      if (!cwd) throw new Error(`${agent.address} has no working directory.`);
      const title = command === "review" ? "Review changes" : "Review branch";
      const flags = command === "review-branch" ? ["--branch"] : [];
      const machine = machineOf(agent.space, spaces());
      if (machine) return this.remoteReview(machine, addressOn(machine, agent.address), cwd, title, flags);
      return this.open({
        title, cwd, width: 0.95, height: 0.9,
        env: { HERDR_REVIEW_TERMINAL: agent.address },
        argv: [`${home()}/.local/bin/herdr-review`, ...flags],
      });
    }
    if (command === "scrollback") {
      const address = f?.terminal;
      if (!address) throw new Error("Focus a terminal first.");
      const script = 'f=$(mktemp -t herdr-scrollback) && hc read --lines 100000 "$1" > "$f" && "${EDITOR:-nvim}" "$f"; rm -f "$f"';
      return this.open({
        title: `Scrollback of ${address}`, cwd: f.cwd || home(), width: 0.95, height: 0.9,
        env: {}, argv: ["/bin/sh", "-c", script, "sh", address],
      });
    }
    if (command === "pr-review") {
      return this.open({ title: "Review a pull request", cwd: home(), width: 0.6, height: 120, env: {}, argv: [`${home()}/.local/bin/review`] });
    }
    if (command === "cleanup") {
      return this.open({ title: "Clean up worktrees", cwd: home(), width: 0.8, height: 0.8, env: {}, argv: [`${home()}/.local/bin/worktree-cleanup`] });
    }
    throw new Error(`unknown command ${command}`);
  }

  // Pi Tasks for a Space on another computer. The form runs there (its repository,
  // Pi and logins) but cannot reach this window, so it writes the Space it made to
  // a handoff file there; this opens that Space here, on that computer.
  async remoteTask(machine, cwd, source) {
    const found = await exec("/bin/sh", ["-c",
      'printf "%s\\n" "$HOME" && cat "$HOME/.config/herdr/plugins/task-launcher/herdr-plugin.toml"'], { on: machine });
    const [there, ...toml] = found.stdout.split("\n");
    if (found.code !== 0 || !there.startsWith("/")) throw new Error(`Pi Tasks is not set up on ${machine}.`);
    if (!handsOff(launcherVersion(toml.join("\n")))) {
      throw new Error(`Pi Tasks on ${machine} is too old to start a task from here: pull dotfiles there.`);
    }
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const handoff = `${there}/.local/state/herdr/plugins/martinro.task-launcher/handoffs/${id}.json`;
    const address = await this.open({
      title: `Pi task on ${machine}`, cwd, machine, path: PATH(there), width: 0.8, height: 560,
      env: { HERDR_TASK_BACKEND: "handoff", HERDR_TASK_HANDOFF: handoff, HERDR_TASK_SOURCE: source },
      argv: ["/bin/sh", `${there}/.config/herdr/plugins/task-launcher/launch.sh`, "form"],
    });
    // Not awaited: other popup keys keep working while the form is open.
    this.openHandedOff(machine, address, handoff)
      .catch((e) => notify({ title: `Pi task on ${machine}`, body: String(e?.message ?? e), level: "error" }));
  }

  // Review an agent on another computer: its changes, tuicr and the agent are all
  // there, so herdr-review runs there too and sends with that computer's hc,
  // which knows the agent by its own address (t9, not eric/t9).
  async remoteReview(machine, address, cwd, title, flags) {
    const found = await exec("/bin/sh", ["-c", 'printf "%s\\n" "$HOME" && test -x "$HOME/.local/bin/herdr-review"'], { on: machine });
    const there = found.stdout.split("\n")[0];
    if (found.code !== 0 || !there.startsWith("/")) {
      throw new Error(`herdr-review is not set up on ${machine}: pull dotfiles there and link them (dotfiles-link apply).`);
    }
    return this.open({
      title: `${title} on ${machine}`, cwd, machine, path: PATH(there), width: 0.95, height: 0.9,
      env: { HERDR_REVIEW_TERMINAL: address },
      argv: [`${there}/.local/bin/herdr-review`, ...flags],
    });
  }

  // Checks once a second (and when the form exits) for the Space the form wrote.
  async openHandedOff(machine, address, file) {
    for (;;) {
      const waited = await hc(["wait", address, "--timeout", "1", "--json"]);
      const text = await readTextFile(file, { on: machine });
      if (text) {
        const space = handedOffSpace(text);
        await exec("/bin/rm", ["-f", file], { on: machine });
        try { run("space.new", { ...space, machine, focus: true }); }
        catch (e) {
          const task = space.argv.find((a) => a.startsWith("HERDR_TASK_ID="))?.slice(14) ?? "";
          throw new Error(`The checkout ${space.folder} is ready, but its Space did not open (${e?.message ?? e}). `
            + `To start Pi, run on ${machine}: sh ~/.config/herdr/plugins/task-launcher/launch.sh run ${task}`);
        }
        return;
      }
      try { if (formEnded(waited)) return; }
      catch (e) { throw new Error(`Lost track of the form (${e.message}); a task it starts will not open here.`); }
    }
  }

  async open({ title, cwd, machine = null, path = PATH(), width, height, env, argv }) {
    const pairs = Object.entries({ PATH: path, ...env }).map(([k, v]) => `${k}=${v}`);
    const r = await hc(["run", "--bg", "--json", "--no-parent", "--no-notify", "--rm", ...(machine ? ["--on", machine] : []),
      "--cwd", cwd, "--label", "herdr-app.popup=1", "--", "/usr/bin/env", ...pairs, ...argv]);
    if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim() || `hc run exited ${r.code}`);
    const address = JSON.parse(r.stdout).address;
    openOverlay({
      kind: "dialog", width, height: typeof height === "number" && height > 1 ? height + BAR : height,
      layout: { type: "column", children: [
        { type: "block", size: { px: BAR }, content: { mod: "popups", props: { bar: true, title, address } } },
        { type: "block", content: { terminal: address } },
      ] },
    });
    return address;
  }

  // The bar's copy: when its dialog goes, end the program if it still runs.
  async close() {
    const p = props();
    if (p?.bar && p.address) await hc(["kill", p.address]);
  }

  render() {
    const p = props();
    if (!p?.bar) return div();
    const t = theme();
    return h_flex()
      .size_full()
      .px(12)
      .gap(8)
      .items_center()
      .rounded_tl(FRAME_INNER_RADIUS)
      .rounded_tr(FRAME_INNER_RADIUS)
      .bg(t.chrome)
      .border_b(1)
      .border_color(t.border)
      .text_size(12)
      .text_color(t.muted)
      .child(div().flex_1().truncate().font_medium().child(p.title ?? ""))
      .child(div().text_size(11).text_color(t.dim).child("Esc goes to the program"))
      .child(div()
        .id("popup-close")
        .p(3)
        .rounded(4)
        .text_color(t.dim)
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click(() => closeOverlay(p.overlay))
        .child(svg("mods/workspace-chrome/x.svg").size(13)));
  }
}
