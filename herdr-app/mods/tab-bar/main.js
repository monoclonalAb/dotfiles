// The tab bar: the shipped `tabs` mod (Herdr 0.1.13) without its `+`, Files
// and Changes buttons (keys do those jobs: Cmd+T / C-a C-c, and C-a b / C-a f
// for the right-hand panel). Tabs keep their clicks, double-click rename, drag
// to reorder, right-click menu and wheel switching.
//
// Also unlike the shipped bar:
// - It leaves the macOS window buttons room whenever no sidebar sits left of
//   it (lightsPadding); in the eric layout the sidebar is in the right-hand panel.
// - It does not remember the panel per Space. The panel holds the sidebar too,
//   and clicking a Space there must not swap the sidebar for that Space's view.
// - While the sidebar is tucked away (not pinned in the right-hand panel), the
//   right end shows clickable labels for conversations needing attention
//   (◆ Needs you, ● To review) and a count of running ones (◐ N), read from
//   spaces-tree's shared `spaces-tree.activity`.
// Windows and Linux window buttons are left out: this layout is macOS-only.
import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { spaces, panes, run, openOverlay, theme, window, layout, settings, shared } from "herdr";

const GLYPH = { blocked: "\u25c6", review: "\u25cf" };
const SPIN = ["\u25d0", "\u25d3", "\u25d1", "\u25d2"];
const MARK_FONT = "Hiragino Sans";
const fade = (hex, alpha) => (/^#[0-9a-f]{6}$/i.test(hex ?? "") ? hex + alpha : hex);

function find(node, id) {
  if (!node) return null;
  if (node.id === id) return node;
  for (const child of node.children ?? []) {
    const hit = find(child, id);
    if (hit) return hit;
  }
  return null;
}

// Whether the sidebar is pinned open in the right-hand panel.
export function sidebarDocked(tree) {
  const panel = find(tree, "panel");
  return Boolean(panel && !panel.hidden && find(tree, "panel-body")?.active === "sidebar");
}

// How many attention labels fit on the right of a bar `barWidth` px wide (at
// zoom 1), leaving room for tabs on the left and the `+N` / running chips.
export function attentionCapacity(barWidth) {
  if (!(barWidth > 0)) return 4;
  return Math.max(0, Math.min(5, Math.floor((barWidth * 0.55 - 80) / 170)));
}

// What the right side of the bar shows while the sidebar is hidden: blocked
// conversations first, then finished-unread, capped to `maxItems`, with any
// overflow rolled into `more`, plus the `running` count.
export function attentionStrip(activity, maxItems = 4) {
  const blocked = activity?.blocked ?? [];
  const review = activity?.review ?? [];
  const all = [...blocked, ...review];
  const limit = Math.max(0, maxItems);
  const pills = all.slice(0, limit);
  const hidden = all.slice(limit);
  const running = activity?.running ?? 0;
  return {
    pills,
    more: hidden.length,
    moreBlocked: hidden.filter((x) => x.dot === "blocked").length,
    hidden,
    running,
    empty: !pills.length && !hidden.length && !running,
  };
}

// Left padding, px, that keeps the tabs clear of the macOS window buttons
// (`root.traffic_lights`, at the window's left edge). A shown sidebar left of
// the bar (`work`) already leaves them room; one elsewhere does not.
// `root`: layout(), `win`: window(), `zoom`: settings().zoom.
export function lightsPadding(root, win, zoom = 1) {
  if (win?.platform !== "macos" || win.titlebar !== "none" || win.fullscreen || !root?.traffic_lights) return 10;
  const kids = root.children ?? [];
  const at = (id) => kids.findIndex((c) => c.id === id);
  const sidebar = kids[at("sidebar")];
  const left = sidebar && !sidebar.hidden && at("sidebar") < at("work") ? (sidebar.size?.px ?? 0) : 0;
  return Math.max(10, (root.traffic_lights[0] + 64) / (zoom || 1) - left);
}

export default class TabBar extends View {
  init() {
    this.pressed = null;
    this.barWidth = 0;
  }

  attention(t, root) {
    if (sidebarDocked(root)) return null;
    const strip = attentionStrip(shared("spaces-tree.activity"), attentionCapacity(this.barWidth));
    if (strip.empty) return null;
    const stop = (_e, cx) => cx.stop_propagation();
    const pill = (item) => {
      const blocked = item.dot === "blocked";
      const tone = blocked ? t.blocked : t.done;
      const tip = [item.title, item.where, item.env ? `(${item.env})` : ""].filter(Boolean).join(" \u2014 ");
      const mark = blocked
        ? div().id(`tb-mark-${item.address}`).flex_none().text_size(10).font_family(MARK_FONT).text_color(tone)
          .loop("opacity", { from: 0.35, to: 1, period: 1200 }).child(GLYPH.blocked)
        : div().flex_none().text_size(10).font_family(MARK_FONT).text_color(tone).child(GLYPH.review);
      return h_flex().id(`tb-att-${item.address}`).h(26).px(8).gap(5).rounded(7).items_center().flex_none()
        .text_size(11.8).cursor_pointer()
        .bg(fade(tone, blocked ? "18" : "12")).border(1).border_color(fade(tone, blocked ? "55" : "38"))
        .hover((s) => s.bg(fade(tone, blocked ? "2a" : "22")))
        .tooltip(tip)
        .on_mouse_down("left", stop)
        .on_click((_e, cx) => { cx.stop_propagation(); run("pane.focus", { pane: item.pane }); })
        .child(mark)
        .child(div().max_w(135).truncate().text_color(t.foreground).child(item.title))
        .when(Boolean(item.age), (el) => el.child(div().flex_none().text_size(10.5).text_color(blocked ? t.blocked : t.dim).child(item.age)));
    };
    const moreTip = `${strip.hidden.map((x) => `${GLYPH[x.dot] ?? ""} ${x.title}`).join("\n")}\nClick to open sidebar (C-a b)`;
    const more = strip.more > 0
      ? h_flex().id("tb-att-more").h(26).px(8).rounded(7).items_center().flex_none()
        .text_size(11.5).cursor_pointer()
        .bg(strip.moreBlocked ? fade(t.blocked, "18") : t.chrome)
        .border(1).border_color(strip.moreBlocked ? fade(t.blocked, "55") : t.border)
        .text_color(strip.moreBlocked ? t.blocked : t.muted)
        .hover((s) => s.bg(strip.moreBlocked ? fade(t.blocked, "2a") : t.hover))
        .tooltip(moreTip)
        .on_mouse_down("left", stop)
        .on_click((_e, cx) => { cx.stop_propagation(); run("pane-keys.panel:sidebar"); })
        .child(`+${strip.more}`)
      : null;
    const running = strip.running > 0
      ? h_flex().id("tb-att-running").h(26).px(7).gap(4).rounded(7).items_center().flex_none()
        .text_size(11.5).text_color(t.working).cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .tooltip(`${strip.running} running \u2014 open sidebar (C-a b)`)
        .on_mouse_down("left", stop)
        .on_click((_e, cx) => { cx.stop_propagation(); run("pane-keys.panel:sidebar"); })
        .child(div().id("tb-att-spin").flex_none().text_size(11).font_family(MARK_FONT).frames(SPIN, 180))
        .child(String(strip.running))
      : null;
    return h_flex().id("tab-attention").flex_none().gap(6).ml(8).items_center()
      .children(strip.pills.map(pill))
      .when(Boolean(more), (el) => el.child(more))
      .when(Boolean(running), (el) => el.child(running));
  }

  render() {
    const t = theme();
    const root = layout();
    const space = spaces().find(p => p.active);
    const shown = space?.tabs ?? [];
    const stop = (_e, cx) => cx.stop_propagation();
    const item = (c, i) => {
      const program = panes().find(p => p.tab === c.id && p.program?.agent)?.program ?? panes().find(p => p.tab === c.id)?.program;
      const name = /^tb\d+$/.test(c.name) ? program?.name ?? "Terminal" : c.name;
      return h_flex().id(`tab-${c.id}`).h(29).px(10).gap(7).rounded(7).items_center().flex_none().text_size(12.8)
        .border(1).border_color(c.active ? t.border : t.chrome).bg(c.active ? t.raised : t.chrome).text_color(c.active ? t.foreground : t.muted)
        .hover(s => s.bg(t.hover))
        .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); this.pressed = i; if (e.click_count === 2) run("tab.rename", { id: c.id }); })
        .on_mouse_up("left", () => {
          const from = this.pressed; this.pressed = null;
          if (from !== null && from !== i) run("tab.move", { id: shown[from].id, index: space.tabs.findIndex(x => x.id === c.id) + 1 });
          else run("tab.select", { id: c.id });
        })
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: c.id, space: space.id } } }); })
        .when(Boolean(program?.icon), el => el.child(program.tint ? svg(program.icon).size(14).text_color(t.muted) : image(program.icon).size(14)))
        .child(div().max_w(170).truncate().child(c.zoomed ? `${name} Z` : name))
        .when(c.status === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
        .when(c.status === "blocked" || c.status === "done", el => el.child(div().size(6).rounded(3).bg(t[c.status])))
        .when(c.active, el => el.child(div().id(`close-${c.id}`).text_color(t.dim).on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); run("tab.close", { id: c.id }); }).child(svg("mods/pane/close.svg").size(12))));
    };
    const strip = this.attention(t, root);
    return h_flex().id("tab-bar").size_full().min_w(0).px(10).pl(lightsPadding(root, window(), settings().zoom)).gap(3).items_center().bg(t.chrome).border_b(1).border_color(t.border)
      .on_size_change((size, cx) => {
        const width = size.width / (settings().zoom || 1);
        if (Math.abs(width - this.barWidth) > 1) {
          this.barWidth = width;
          cx.notify();
        }
      })
      .on_mouse_up("left", () => { this.pressed = null; })
      .on_scroll_wheel(e => { if (Math.abs(e.delta.y) >= 1) run(e.delta.y > 0 ? "tab.prev" : "tab.next"); })
      .child(h_flex().id("tab-scroll").flex_1().min_w(0).h_full().items_center().gap(3).overflow_x_scrollbar().children(shown.map(item)))
      .when(Boolean(strip), (el) => el.child(strip));
  }
}
