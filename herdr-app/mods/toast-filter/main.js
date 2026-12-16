// The eric layout's notification mod (its root "toast" field). Herdr hands
// it every notification: its own and every mod's notify(). Only two kinds
// show, in the bottom-right corner:
// - conversation alerts: Herdr's "Pi needs you" and "Pi finished" when an
//   agent needs you or finished while you looked away;
// - errors (level "error"): something broke and nothing else says so.
// Anything else ("Personal · dotfiles", "Marked read", "Resumed Pi") closes
// at once, unseen, as does a /rho fan-out worker's "finished" alert: its
// coordinator conversation reads it and tells you what matters (shared
// "spaces-tree.fanout").
//
// Herdr plays its alert sound itself, before this mod sees the alert, and
// can't mute one agent. So a worker's finished turn stays silent this way:
// settings.json's sounds.done names QUIET (a silent file), and this mod plays
// DONE (Herdr's own finished sound, assets/sounds/done.mp3 from
// herdrdev/herdr-app, Apache-2.0) for each finished alert it shows. Herdr
// raises that alert only when it would have played the sound, so other
// agents sound as before. With any other sounds.done, this mod plays nothing.
// The "needs you" sound stays Herdr's.
//
// A kept notification looks like the shipped `toast` mod (copied from
// Herdr 0.1.17's mods/toast/main.js): click it to run its action (go to the
// agent) and dismiss it.

import { View, div, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, closeOverlay, run, theme, shared, settings, playSound, checking } from "herdr";

const DOT = { error: "blocked", warning: "working", success: "done", info: "accent" };

// Herdr's alert (seen in 0.1.17): title "<program> needs you" (level error)
// or "<program> finished" (level info), body "<space> / <tab>", action
// agent.focus on its terminal. Either sign is enough, in case one changes.
const ALERT = / (needs you|finished)$/;
export const isAlert = (n) => n?.action?.name === "agent.focus" || ALERT.test(n?.title ?? "");

// A fan-out worker's "finished" alert, unless its status file says it needs
// you. `fan`: shared "spaces-tree.fanout" (worker address -> state or null).
export const FANOUT = "spaces-tree.fanout";
export function workerFinished(n, fan = {}) {
  if (!isAlert(n) || !/ finished$/.test(n?.title ?? "")) return false;
  return Object.values(n?.action?.args ?? {}).some((id) => typeof id === "string" && Object.hasOwn(fan, id)
    && fan[id] !== "needs-you" && fan[id] !== "blocked");
}

export const shows = (n, fan = {}) => (isAlert(n) || n?.level === "error") && !workerFinished(n, fan);

// Paths relative to ~/.config/herdr-app, as settings.json and playSound take them.
export const QUIET = "mods/toast-filter/quiet.mp3";
export const DONE = "mods/toast-filter/done.mp3";
// Herdr's finished alert is level "info"; "needs you" is "error".
export const rings = (n, fan = {}, sounds = {}) => sounds?.enabled !== false && sounds?.done === QUIET
  && isAlert(n) && n.level !== "error" && shows(n, fan);

export default class Toast extends View {
  init() {
    const p = props() ?? {};
    const fan = shared(FANOUT) ?? {};
    this.hidden = !shows(p, fan);
    if (this.hidden && p.overlay) closeOverlay(p.overlay);
    if (!checking() && rings(p, fan, settings()?.sounds)) playSound(DONE);
  }

  render(cx) {
    if (this.hidden) return div();
    const t = theme();
    const p = props() ?? {};
    const login = /^([a-z0-9][a-z0-9_.-]{0,31}) needs login; run hc machine login \1$/.exec(p.body ?? "");
    const command = login ? `hc machine login ${login[1]}` : null;
    const text = (value) => p.fitHeight
      ? div().child(value)
      : div().truncate().child(typeof value === "string" ? value.split("\n", 1)[0] : value);
    return h_flex()
      .id("toast")
      .when(p.fitHeight, (el) => el.w_full().min_h(70).flex_none().py(12))
      .when(!p.fitHeight, (el) => el.size_full())
      .px(18)
      .gap(12)
      .items_center()
      .bg(t.popover)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click(() => {
        if (p.action?.name) run(p.action.name, p.action.args ?? {});
        closeOverlay(p.overlay);
      })
      .child(p.icon ? image(p.icon).w(18).h(18).flex_none() : div().size(8).rounded(4).flex_none().bg(t[DOT[p.level] ?? "accent"]))
      .child(
        v_flex()
          .flex_1()
          .overflow_hidden()
          .child(text(login ? `${login[1]} needs a login: run` : p.title ?? "").font_semibold().text_size(13).text_color(t.foreground))
          .when(!login && Boolean(p.body), (el) => el.child(text(p.body).text_size(12).text_color(t.muted)))
          .when(Boolean(login), (el) => el.child(h_flex().gap(8).items_center()
            .child(div().flex_1().min_w(0).truncate().tooltip(command).text_size(12).text_color(t.muted).child(command))
            .child(div().id("toast-login-copy").flex_none().px(6).py(3).rounded(4).bg(t.raised)
              .text_size(12).text_color(t.foreground).cursor_pointer().hover(s => s.bg(t.hover))
              .on_click((_e, cx) => { cx.stop_propagation(); cx.write_to_clipboard(command); this.copied = true; cx.notify(); })
              .child(this.copied ? "Copied" : "Copy")))),
      );
  }
}
