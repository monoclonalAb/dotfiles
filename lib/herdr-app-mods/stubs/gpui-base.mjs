// Stand-in for the app's gpui-base.
import { div } from "./gpui-kit.mjs";

export { div as h_flex, div as v_flex };

// Text input state and its frame: inert.
const state = { on: () => true, value: () => "", set_value: () => {}, focus: () => {}, release: () => true };
export const InputState = { new: () => state };
export const Input = { new: () => div() };

// Multi-line text state: keeps its text and handlers, so a test can type
// (state.type("text")) and see what the mod does with it.
export const TextareaState = {
  new: (options = {}) => {
    const handlers = {};
    const t = {
      text: options.value ?? "", focused: false,
      on: (event, handler) => { handlers[event] = handler; return true; },
      value: () => t.text,
      set_value: (next) => { t.text = String(next); handlers.change?.({}, t.cx); },
      set_auto_grow: () => {}, set_rows: () => {}, set_soft_wrap: () => {},
      focus: () => { t.focused = true; }, blur: () => { t.focused = false; handlers.blur?.({}, t.cx); }, release: () => true,
      type: (text, cx) => { t.text = text; handlers.change?.({}, cx); },
    };
    return t;
  },
};
export const Textarea = { new: () => div() };
export const Scrollbar = { vertical: () => div() };

// Markdown text and a scroll position: inert.
export const TextView = { markdown: () => div(), html: () => div() };
export const ScrollHandle = { new: () => ({ scroll_to_item: () => {}, offset: () => ({ x: 0, y: 0 }) }) };
