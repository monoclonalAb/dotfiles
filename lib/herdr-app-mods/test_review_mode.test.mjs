// node --test lib/herdr-app-mods/*.test.mjs
// Review mode (docs/plans/active/2026-11-25-review-mode.md, step 1): C-a p
// switches between the eric and review layouts, and the review layout is the
// three Review mode mods.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { loadMod } from "./load.mjs";

const app = new URL("../../herdr-app/", import.meta.url);
const json = (path) => JSON.parse(readFileSync(new URL(path, app), "utf8"));
const keys = json("keys.json");
const MODS = ["review-nav", "review-page", "review-side"];

const nodes = (layout) => {
  const all = [];
  const visit = (node) => { all.push(node); node.children?.forEach(visit); };
  visit(layout);
  return all;
};

test("C-a p switches eric to review, and review back to eric", () => {
  assert.equal(keys["layout:eric"]["ctrl-a p"], "layout.switch:review");
  assert.equal(keys["layout:review"]["ctrl-a p"], "layout.switch:eric");
});

test("no other key section takes C-a p", () => {
  // A global binding would cycle other layouts into Review mode; terminal and
  // mod sections win over a layout's while they have the keyboard.
  const others = Object.entries(keys)
    .filter(([section, bindings]) => !["layout:eric", "layout:review"].includes(section) && "ctrl-a p" in bindings)
    .map(([section]) => section);
  assert.deepEqual(others, []);
});

test("the review layout is the three Review mode mods", () => {
  assert.ok(existsSync(new URL("layouts/review.json", app)), "layout:review needs layouts/review.json");
  const all = nodes(json("layouts/review.json"));
  const ids = all.map((node) => node.id);
  assert.equal(new Set(ids).size, ids.length, "node ids are unique");
  for (const node of all) assert.ok(["block", "row", "column", "stack"].includes(node.type), `${node.id}: no layout node type "${node.type}"`);
  const blocks = all.filter((node) => node.type === "block");
  assert.deepEqual([...new Set(blocks.map((node) => node.content?.mod))].sort(), MODS);
  assert.equal(blocks.find((node) => node.window_drag)?.content.props?.part, "bar", "the top bar drags the window");
});

for (const name of MODS) {
  test(`${name} leaves C-a p alone, imports no helper files and draws`, async () => {
    const source = readFileSync(new URL(`mods/${name}/main.js`, app), "utf8");
    // C-a p must reach the layout's binding: only review-nav reads keys, only
    // through navKey (which ignores chords, test_review_list), and it never
    // stops a key from going on.
    assert.equal((source.match(/on_key_down/g) ?? []).length, name === "review-nav" ? 1 : 0);
    if (name === "review-nav") {
      assert.match(source, /\.on_key_down\(\(e, cx\) => this\.key\(e, cx\)\)/);
      assert.match(source, /\n  key\(e, cx\) \{\n    const step = navKey\(e\);\n    if \(step === null\) return;\n/);
    }
    assert.doesNotMatch(source, /nextCommand|prevent_default/);
    // The top bar drags the window, so its controls stop their mouse presses
    // (review-page's `hold`); nothing else stops anything, keys least of all.
    const stops = source.match(/[^\n]*stop_propagation[^\n]*/g) ?? [];
    assert.deepEqual(stops, name === "review-page" ? ["    const hold = (_e, cx) => cx.stop_propagation();"] : []);
    const uses = source.match(/[^\n]*[(,] ?hold\)[^\n]*/g) ?? [];
    assert.ok(uses.every((line) => /\.on_mouse_down\("left", hold\)/.test(line)), "hold only stops left presses");
    // A linked main.js cannot import files beside it (docs/HERDR-APP.md).
    assert.doesNotMatch(source, /from\s+["']\.{1,2}\//);
    assert.equal(json(`mods/${name}/mod.json`).place, "none");
    const { default: Mod } = await loadMod(name);
    const cx = { notify() {}, spawn() {}, timer: { every() {}, after() {} }, focus_handle: () => ({ focus() {} }) };
    for (const props of [{}, { part: "bar" }]) {
      globalThis.herdrStub = { props: () => props };
      const view = new Mod();
      view.init?.(undefined, cx);
      assert.ok(view.render(cx));
      // review-nav's Files view, before anything is loaded or shared.
      if (name === "review-nav") { view.files = true; assert.ok(view.render(cx)); }
      delete globalThis.herdrStub;
    }
  });
}

test("review-page is the top bar where the layout gives it { part: \"bar\" }", async () => {
  // The app hands a block's props to its mod through herdr's props(), as the
  // shipped workspace-chrome reads { footer: true }; init's argument carries
  // none of them.
  const { default: Page } = await loadMod("review-page");
  const cx = { notify() {}, spawn() {}, timer: { every() {}, after() {} } };
  const bar = nodes(json("layouts/review.json")).find((node) => node.window_drag);
  for (const [props, isBar] of [[bar.content.props, true], [{}, false], [null, false]]) {
    globalThis.herdrStub = { props: () => props };
    const view = new Page();
    view.init(undefined, cx);
    delete globalThis.herdrStub;
    assert.equal(view.bar, isBar, JSON.stringify(props));
  }
});

test("line heights in pixels are lengths: a bare number is a multiplier in the app", () => {
  // line_height(46) drew each title line 46 lines tall. A multiplier (1.25)
  // is fine; a bare number of 3 or more was meant as pixels.
  for (const name of MODS) {
    const source = readFileSync(new URL(`mods/${name}/main.js`, app), "utf8");
    assert.doesNotMatch(source, /line_height\(\s*([3-9]|\d{2,})/, name);
  }
});

test("the review layout's UI font has a file per weight, so bold draws bold", () => {
  // The app draws only Nunito's regular weight (one variable-font file); the
  // sidebar uses SF Pro Rounded for the same reason (spaces-tree).
  assert.equal(json("layouts/review.json").ui_font, "SF Pro Rounded");
});

test("Review mode looks like the eric layout: a frosted window, the sidebar's cards and a pane card", () => {
  // The same numbers as eric.json, read from it, so the two stay alike: the
  // see-through canvas, 8 px round and between the cards, the sidebar's chrome
  // card for the columns either side, the panes' card in the middle, and the
  // tab bar's height for the top bar.
  const eric = json("layouts/eric.json");
  const review = json("layouts/review.json");
  const find = (layout, id) => nodes(layout).find((node) => node.id === id);
  for (const key of ["background", "window_blur", "traffic_lights", "titlebar"]) assert.deepEqual(review[key], eric[key], key);
  const body = find(review, "review-body");
  assert.deepEqual([body.padding, body.gap], [find(eric, "work-body").padding, find(eric, "work-body").gap]);
  assert.equal(find(review, "review-bar").size.px, find(eric, "tabs").size.px);
  const sidebar = find(eric, "sidebar");
  const pane = find(eric, "main").content.pane;
  const card = (id) => { const c = find(review, id); return { background: c.background, border: c.border, radius: c.radius }; };
  assert.deepEqual(card("review-nav-card"), { background: sidebar.background, border: sidebar.border, radius: sidebar.radius });
  assert.deepEqual(card("review-side-card"), { background: sidebar.background, border: sidebar.border, radius: sidebar.radius });
  assert.deepEqual(card("review-page-card"), { background: pane.background, border: pane.border, radius: pane.radius });
  assert.deepEqual(body.children.map((c) => c.children?.[0]?.content?.mod), MODS);
});

test("the mods lighten the theme's greys as the sidebar does, and paint no solid surfaces of their own", async () => {
  const { ink } = await loadMod("spaces-tree");
  const themes = {
    latte: { background: "#eff1f55e", canvas: "#dce0e83d", chrome: "#e6e9ef4e", foreground: "#4c4f69", muted: "#6c6f85", dim: "#8c8fa1" },
    mocha: { background: "#1e1e2e80", canvas: "#11111b66", chrome: "#18182580", foreground: "#cdd6f4", muted: "#a6adc8", dim: "#7f849c" },
  };
  for (const name of MODS) {
    const mod = await loadMod(name);
    for (const t of Object.values(themes)) assert.deepEqual(mod.ink(t), ink(t), name);
    assert.equal(mod.lookOf, undefined, `${name}: no solid Paper surfaces`);
  }
});

test("the top bar's Agents button goes where C-a p does", () => {
  const source = readFileSync(new URL("mods/review-page/main.js", app), "utf8");
  const [, target] = /^layout\.switch:(.+)$/.exec(keys["layout:review"]["ctrl-a p"]);
  assert.match(source, new RegExp(`run\\("layout\\.switch", \\{ name: "${target}" \\}\\)`));
});
