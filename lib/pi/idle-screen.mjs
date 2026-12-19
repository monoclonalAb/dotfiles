#!/usr/bin/env node
// The screen the pi wrapper (bin/pi) shows while a conversation is parked, that
// is closed while idle by pi/extensions/park-idle: where you left off (the
// conversation's title, folder and branch, your last messages and Pi's last
// reply), still, above the note saying how to bring it back. Without messages to
// show, or without room, an animated graph of a wave that fades to a flat line,
// from the conversation's last message (left) to when Pi closed (right).
//
//   node idle-screen.mjs <rows> <columns> [session file] [closed at, epoch seconds]
//
// PI_IDLE_STYLE picks another screen: "wave" (always the graph) or "card-wave"
// (the card with a thin moving wave above the note). The default is "card".
//
// The graph's animation repeats, so this works out one loop for a terminal of that size
// and exits: it prints, separated by NUL bytes, the frame rate, the whole first
// frame, then for each frame what to write to turn it into the next (the last
// back into the first), only the cells that change. idle-screen.zsh plays them;
// zsh holds a few MB where a running Node would hold about 60.
//
// Each conversation keeps its own curve, picked from its session file's path.
// Colours follow the Catppuccin flavour `theme` saved, or the terminal's own
// colours without one.
import { execFileSync } from "node:child_process";
import { closeSync, openSync, readFileSync, readSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const NOTE = ["Pi closed while idle to free memory.", "Click or press a key to reopen this conversation."];
export const FPS = 12;
export const STYLES = ["wave", "card", "card-wave"];

// Catppuccin colours for each flavour: text, subtext0, overlay0 and surface2,
// and the curve's mauve, blue and teal (left to right).
const FLAVOURS = {
  latte: { text: "#4c4f69", muted: "#6c6f85", dim: "#9ca0b0", faint: "#acb0be", curve: ["#8839ef", "#1e66f5", "#179299"] },
  frappe: { text: "#c6d0f5", muted: "#a5adce", dim: "#737994", faint: "#626880", curve: ["#ca9ee6", "#8caaee", "#81c8be"] },
  macchiato: { text: "#cad3f5", muted: "#a5adcb", dim: "#6e738d", faint: "#5b6078", curve: ["#c6a0f6", "#8aadf4", "#8bd5ca"] },
  mocha: { text: "#cdd6f4", muted: "#a6adc8", dim: "#6c7086", faint: "#585b70", curve: ["#cba6f7", "#89b4fa", "#94e2d5"] },
};
// The terminal's palette: magenta, blue and cyan, grey for the rest.
const ANSI = { text: "39", muted: "39", dim: "90", faint: "90", curve: ["35", "34", "36"] };

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DOMAIN = 12; // x runs from 0 to 12
const GRADIENT_STEPS = 24; // colours across the curve; fewer means fewer colour codes per frame
const BRAILLE_DOTS = [[0x01, 0x08], [0x02, 0x10], [0x04, 0x20], [0x40, 0x80]]; // [row][column] in a 2×4 cell

// FNV-1a, so a session path always gives the same curve.
function hash(text) {
  let h = 0x811c9dc5;
  for (const ch of text) h = Math.imul(h ^ ch.codePointAt(0), 0x01000193) >>> 0;
  return h;
}

// One of 16 curves, each between −1 and 1 and close to rest at the right: mostly
// a wave travelling out from the y axis and fading, sometimes sin(wx)/wx
// breathing in and out. t goes from 0 to 2π once every `period` seconds, where the
// curve is back where it started; `envelope` bounds the curve and is drawn
// faintly around it.
export function pickCurve(seed) {
  const w = [2, 3, 4, 5][seed % 4];
  const kind = Math.floor(seed / 4) % 4;
  if (kind === 3) {
    return { label: `cos t · sin ${w}x / ${w}x`, period: 8,
      f: (x, t) => Math.cos(t) * (x === 0 ? 1 : Math.sin(w * x) / (w * x)), envelope: (x) => Math.min(1, 1 / (w * x)) };
  }
  const tau = [2, 2.5, 3][kind];
  return { label: `e^(−x/${tau}) · cos(${w}x − t)`, period: 4,
    f: (x, t) => Math.exp(-x / tau) * Math.cos(w * x - t), envelope: (x) => Math.exp(-x / tau) };
}

// "10:20" today, "yesterday 10:20", "Tue 10:20" this week, else "12 Nov 10:20".
export function when(ms, now) {
  const d = new Date(ms);
  const time = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  const midnight = (t) => new Date(t).setHours(0, 0, 0, 0);
  const days = Math.round((midnight(now) - midnight(ms)) / 86_400_000);
  if (days === 0) return time;
  if (days === 1) return `yesterday ${time}`;
  if (days > 1 && days < 7) return `${WEEKDAYS[d.getDay()]} ${time}`;
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${time}`;
}

function wrap(text, width) {
  const lines = [];
  let line = "";
  for (const word of text.split(" ")) {
    if (line && line.length + 1 + word.length > width) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  return [...lines, line];
}

const sgr = (colour) => `\x1b[${colour.startsWith("#") ? `38;2;${[1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16)).join(";")}` : colour}m`;
const at = (row, col) => `\x1b[${row};${col}H`;
const RESET = "\x1b[0m";
const paintRuns = (runs) => runs.map(([colour, text]) => sgr(colour) + text).join("") + RESET;

// The curve's colour at `t` (0 at the left, 1 at the right).
function gradient(stops, t) {
  const scaled = Math.min(Math.max(t, 0), 1) * (stops.length - 1);
  const i = Math.min(Math.floor(scaled), stops.length - 2);
  if (!stops[i].startsWith("#")) return stops[Math.min(Math.round(scaled), stops.length - 1)];
  const mix = scaled - i;
  const rgb = (c) => [1, 3, 5].map((k) => parseInt(c.slice(k, k + 2), 16));
  const [a, b] = [rgb(stops[i]), rgb(stops[i + 1])];
  return `#${a.map((v, k) => Math.round(v + (b[k] - v) * mix).toString(16).padStart(2, "0")).join("")}`;
}

// The plot's geometry in dots: x starts two dots right of the y axis, y runs from 1 (top) to −1.
const geometry = (width, height) => {
  const pw = width * 2, ph = height * 4;
  return { pw, ph, xAt: (px) => ((px - 2) / (pw - 3)) * DOMAIN, pyOf: (y) => Math.round(((1 - y) / 2) * (ph - 1)) };
};

// Where everything goes on a terminal of rows×cols: `text`, what never moves
// (the formula, the times and the note), and `plot`, the area the curve is drawn
// in, or none when the terminal is too small for a graph.
export function layout({ rows, cols, session = "", closedAt, lastMessageAt, flavour, now = Date.now() }) {
  const palette = FLAVOURS[flavour] ?? ANSI;
  const width = Math.min(72, cols - 4);
  const height = Math.min(12, Math.round(width / 6), rows - 8);
  if (width < 24 || height < 3) {
    const lines = NOTE.flatMap((line) => wrap(line, Math.max(cols - 2, 1))).slice(0, Math.max(rows, 0)).map((line) => line.slice(0, Math.max(cols, 0)));
    const top = Math.max(1, Math.floor((rows - lines.length) / 2) + 1);
    return { plot: null, text: lines.map((line, i) => at(top + i, Math.max(1, Math.floor((cols - line.length) / 2) + 1))
      + sgr(i ? palette.muted : palette.text) + line + RESET).join("") };
  }

  const curve = pickCurve(hash(session));
  const { pw, xAt, pyOf } = geometry(width, height);
  const note = NOTE.flatMap((line, i) => wrap(line, width).map((text) => [i, text]));
  const legend = [[palette.dim, "f(x, t) = "], [palette.muted, curve.label]];
  const legendLength = 10 + curve.label.length;
  // The formula sits in the plot's top-right corner when the curve never reaches
  // its top row there, else above the plot, else (too narrow) nowhere.
  const legendFrom = width - legendLength;
  const reachesTop = (px) => pyOf(Math.min(1, curve.envelope(xAt(px)))) < 4;
  let legendAt = "none";
  if (legendFrom >= 2) {
    const dots = Array.from({ length: pw - 2 * (legendFrom - 2) }, (_, k) => 2 * (legendFrom - 2) + k);
    legendAt = dots.some(reachesTop) ? "above" : "inside";
  } else if (legendLength <= width) legendAt = "above";
  const blockHeight = (legendAt === "above" ? 2 : 0) + height + 2 + note.length;
  const left = Math.floor((cols - width) / 2) + 1;
  let row = Math.max(1, Math.floor((rows - blockHeight) / 2) + 1);
  let text = "";

  if (legendAt === "above") {
    text += at(row, left) + paintRuns(legend);
    row += 2;
  }
  const plot = {
    left, top: row, width, height, curve, palette,
    colours: Array.from({ length: width }, (_, cx) => gradient(palette.curve, Math.round((cx / (width - 1)) * GRADIENT_STEPS) / GRADIENT_STEPS)),
    hidden: new Set(legendAt === "inside" ? Array.from({ length: legendLength + 2 }, (_, k) => legendFrom - 2 + k) : []),
  };
  if (legendAt === "inside") text += at(row, left + legendFrom) + paintRuns(legend);
  row += height;

  // Times under the two ends of the x axis.
  const start = lastMessageAt ? ["last message ", when(lastMessageAt, now)] : null;
  const end = closedAt ? ["closed ", when(closedAt, now)] : null;
  const length = (label) => (label ? label[0].length + label[1].length : 0);
  const short = length(start) + length(end) + 2 > width;
  const label = (pair) => (short ? "" : sgr(palette.dim) + pair[0]) + sgr(palette.muted) + pair[1] + RESET;
  if (start) text += at(row, left) + label(start);
  if (end) text += at(row, left + width - (short ? end[1].length : length(end))) + label(end);
  row += 2;

  note.forEach(([i, line], k) => { text += at(row + k, left) + sgr(i ? palette.muted : palette.text) + line + RESET; });
  return { plot, text };
}

// The plot at time `t` (0 to 2π over the curve's period): a character and colour per
// cell, row by row. The faint axes and envelope sit under the curve, which hides
// them where they meet; the cells under the formula stay blank.
export function plotCells({ width, height, curve, palette, colours, hidden, bare = false }, t) {
  const { pw, ph, xAt, pyOf } = geometry(width, height);
  const layers = { curve: new Uint8Array(width * height), faint: new Uint8Array(width * height) };
  const dot = (layer, px, py) => {
    if (px < 0 || py < 0 || px >= pw || py >= ph) return;
    layers[layer][(py >> 2) * width + (px >> 1)] |= BRAILLE_DOTS[py & 3][px & 1];
  };
  const zero = pyOf(0);
  // A card's strip (`bare`) is the curve alone, without axes or envelope.
  if (!bare) {
    for (let px = 0; px < pw; px += 2) dot("faint", px, zero);
    for (let py = 0; py < ph; py++) dot("faint", 0, py);
    // The envelope stops where it would crowd the axis.
    for (let px = 4; px < pw; px += 3) {
      const e = Math.min(1, curve.envelope(xAt(px)));
      for (const y of [e, -e]) if (Math.abs(pyOf(y) - zero) >= 3) dot("faint", px, pyOf(y));
    }
  }
  // Join each sample to the next, so steep parts stay unbroken.
  let last = pyOf(curve.f(xAt(2), t));
  for (let px = 3; px < pw; px++) {
    const py = pyOf(curve.f(xAt(px), t));
    const steps = Math.max(Math.abs(py - last), 1);
    for (let s = 0; s <= steps; s++) dot("curve", px - 1 + Math.round(s / steps), Math.round(last + ((py - last) * s) / steps));
    last = py;
  }

  const chars = [], fills = [];
  for (let i = 0; i < width * height; i++) {
    const [bits, faint] = [layers.curve[i], layers.faint[i]];
    if (i < width && hidden.has(i)) [chars[i], fills[i]] = [" ", null];
    else if (bits) [chars[i], fills[i]] = [String.fromCodePoint(0x2800 + bits), colours[i % width]];
    else if (faint) [chars[i], fills[i]] = [String.fromCodePoint(0x2800 + faint), palette.faint];
    else [chars[i], fills[i]] = [" ", null];
  }
  return { chars, colours: fills };
}

// What to write to go from `previous` cells to `cells` (everything without a previous).
export function paint({ left, top, width, height }, cells, previous) {
  let out = "", colour = null;
  for (let cy = 0; cy < height; cy++) {
    let cursor = -1;
    for (let cx = 0; cx < width; cx++) {
      const i = cy * width + cx;
      const [ch, fill] = [cells.chars[i], cells.colours[i]];
      if (previous && previous.chars[i] === ch && previous.colours[i] === fill) continue;
      if (cursor !== cx) out += at(top + cy, left + cx);
      if (ch !== " " && fill !== colour) {
        out += sgr(fill);
        colour = fill;
      }
      out += ch;
      cursor = cx + 1;
    }
  }
  return out && out + RESET;
}

// --- Where you left off (the card styles) -----------------------------------

// Terminal cells per character: 2 for wide CJK and emoji, 0 for combining marks.
const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]/u;
const ZERO = /[\u0300-\u036f\u200b-\u200f\ufe00-\ufe0f]/u;
const cellsOf = (ch) => (ZERO.test(ch) ? 0 : WIDE.test(ch) ? 2 : 1);
export const widthOf = (text) => [...text].reduce((n, ch) => n + cellsOf(ch), 0);

// Word-wrapped to `width` cells, a word longer than that broken; a bullet's
// lines after the first hang under its text.
export function wrapCells(line, width) {
  const lead = /^\s*(?:• |\d+[.)] )?/.exec(line)[0];
  const hang = widthOf(lead) <= width / 3 ? " ".repeat(widthOf(lead)) : "";
  const out = [];
  let current = "", used = 0;
  const next = () => { out.push(current.trimEnd()); current = hang; used = hang.length; };
  for (const token of line.match(/\S+|\s+/g) ?? []) {
    const cells = widthOf(token);
    if (/^\s/.test(token)) {
      if (used + cells <= width) { current += token; used += cells; }
      continue;
    }
    if (used + cells > width && current.trim()) next();
    for (const ch of token) {
      if (used + cellsOf(ch) > width) next();
      current += ch;
      used += cellsOf(ch);
    }
  }
  out.push(current.trimEnd());
  return out;
}

// One line cut to `width` cells, with … when something was cut.
function clip(text, width) {
  if (widthOf(text) <= width) return text;
  let out = "", used = 0;
  for (const ch of text) {
    if (used + cellsOf(ch) > width - 1) break;
    out += ch;
    used += cellsOf(ch);
  }
  return `${out.trimEnd()}…`;
}

// A message's text as plain lines: markdown marks taken out, bullets as •, code
// fences dropped (their lines kept), escape sequences and other control
// characters (pasted terminal output) removed, and no leading, doubled or
// trailing blank lines.
export function plainLines(text) {
  const out = [];
  let fenced = false;
  for (let line of String(text ?? "").replace(/\r\n?/g, "\n").split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) { fenced = !fenced; continue; }
    if (!fenced) {
      line = line.replace(/^\s{0,3}#{1,6}\s+/, "").replace(/^(\s*)[-*+]\s+/, "$1• ")
        .replace(/\*\*(.+?)\*\*/g, "$1").replace(/__(.+?)__/g, "$1").replace(/`([^`]+)`/g, "$1")
        .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
    }
    line = line.replace(/\t/g, "    ").replace(/\x1b\[[0-?]*[ -\/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?/g, "")
      .replace(/[\x00-\x1f\x7f-\x9f]/g, "").trimEnd();
    if (!line && (!out.length || !out.at(-1))) continue;
    out.push(line);
  }
  while (out.length && !out.at(-1)) out.pop();
  return out;
}

const textOf = (content) => (typeof content === "string" ? content
  : Array.isArray(content) ? content.filter((part) => part?.type === "text").map((part) => part.text ?? "").join("\n") : "").trim();

// What the card shows from a session file's lines: its name and folder, and on
// the branch in use (the last entry and its parents, newest first) your last
// three messages (oldest first: a last "yes please" says little alone) and Pi's
// last reply with text (a reply of tool calls only is skipped).
export function readConversation(lines) {
  const entries = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    try { entries.push(JSON.parse(line)); } catch { /* a cut first line */ }
  }
  const header = entries.find((entry) => entry?.type === "session");
  const byId = new Map(entries.filter((entry) => entry?.id).map((entry) => [entry.id, entry]));
  const seen = new Set();
  let name, pi;
  const you = [];
  for (let entry = entries.findLast((e) => e?.id && e.type !== "session"); entry && !seen.has(entry.id); entry = byId.get(entry.parentId)) {
    seen.add(entry.id);
    if (name === undefined && entry.type === "session_info") name = entry.name || "";
    if (entry.type !== "message") continue;
    const message = entry.message ?? {};
    if (you.length < 3 && message.role === "user" && textOf(message.content)) you.unshift(textOf(message.content));
    if (!pi && message.role === "assistant") pi = textOf(message.content) || undefined;
    if (you.length === 3 && pi && name !== undefined) break;
  }
  return { name: name || undefined, cwd: header?.cwd, you, pi };
}

// A session file's first line (the header) and up to its last 4 MB: enough for
// the last messages without reading a long conversation whole.
export function readSessionFile(file) {
  const fd = openSync(file, "r");
  try {
    const size = statSync(file).size;
    const read = (from, length) => {
      const buffer = Buffer.alloc(length);
      return buffer.subarray(0, readSync(fd, buffer, 0, length, from)).toString("utf8");
    };
    const tailFrom = Math.max(0, size - 4 * 1024 * 1024);
    const lines = read(tailFrom, size - tailFrom).split("\n");
    if (tailFrom === 0) return lines;
    return [read(0, Math.min(size, 64 * 1024)).split("\n")[0], ...lines.slice(1)];
  } finally {
    closeSync(fd);
  }
}

// The first lines and the last of `lines` in `budget` rows, a ⋯ row between.
export function headAndTail(lines, budget) {
  if (lines.length <= budget) return lines;
  const keep = budget - 1;
  const headCount = Math.max(1, Math.round(keep * 0.4));
  const head = lines.slice(0, headCount);
  const tail = lines.slice(lines.length - (keep - headCount));
  while (head.length > 1 && !head.at(-1)) head.pop();
  while (tail.length > 1 && !tail[0]) tail.shift();
  return [...head, null, ...tail];
}

// The card on a terminal of rows×cols, or null when it does not fit or there is
// nothing to show (the graph is drawn instead). `wave` adds a 3-row strip of the
// conversation's curve above the note.
export function cardLayout({ rows, cols, session = "", conversation, place = "", title, closedAt, lastMessageAt, flavour, now = Date.now(), wave = false }) {
  const palette = FLAVOURS[flavour] ?? ANSI;
  const { pi } = conversation ?? {};
  const you = conversation?.you ?? [];
  const name = conversation?.name || title;
  const width = Math.min(100, cols - 4);
  if (!you.length && !pi) return null;
  if (width < 30 || rows < 12) return null;
  const left = Math.floor((cols - width) / 2) + 1;
  const bold = (colour, text) => [colour, text, true];

  // Rows above the reply, and below it.
  const top = [];
  if (name) top.push([bold(palette.text, clip(name, width))]);
  const times = [lastMessageAt && `last message ${when(lastMessageAt, now)}`, closedAt && `closed ${when(closedAt, now)}`].filter(Boolean).join(" · ");
  if (place && times && widthOf(place) + 3 + widthOf(times) <= width) {
    top.push([[palette.muted, place], [null, " ".repeat(width - widthOf(place) - widthOf(times))], [palette.dim, times]]);
  } else {
    if (place) top.push([[palette.muted, clip(place, width)]]);
    if (times) top.push([[palette.dim, clip(times, width)]]);
  }
  top.push([[palette.faint, "─".repeat(width)]], []);
  // One message wraps to three rows; several take a row each, newest last.
  const flat = (message) => plainLines(message).join(" ").replace(/\s+/g, " ");
  let asked = [];
  if (you.length === 1) {
    const wrapped = wrapCells(flat(you[0]), width);
    asked = (wrapped.length > 3 ? [...wrapped.slice(0, 2), clip(wrapped.slice(2).join(" "), width)] : wrapped).map((line) => [[palette.text, line]]);
  } else {
    asked = you.map((message) => [[palette.dim, "› "], [palette.text, clip(flat(message), width - 2)]]);
  }
  const note = wrapCells(`${NOTE[0]} ${NOTE[1]}`, width);
  const bottom = [...(wave ? ["strip", "strip", "strip", []] : []), [[palette.faint, "─".repeat(width)]],
    ...note.map((line) => [[palette.muted, line]])];

  const replied = pi ? plainLines(pi).flatMap((line) => wrapCells(line, width)) : [];
  const youRows = asked.length ? 2 + asked.length : 0; // label, lines, blank
  const piRows = pi ? 2 : 0; // label and the blank after
  let budget = rows - 2 - top.length - bottom.length - youRows - piRows;
  let showYou = asked.length > 0;
  if (pi && budget < 3 && showYou) { showYou = false; budget += youRows; }
  if (pi && budget < 2) return null;
  if (!pi && budget < 0) return null;

  const lines = [...top];
  if (showYou) lines.push([bold(palette.curve[0], "You")], ...asked, []);
  if (pi) {
    lines.push([bold(palette.curve[1], "Pi")]);
    for (const line of headAndTail(replied, budget)) lines.push(line === null ? [[palette.dim, "⋯"]] : [[palette.text, line]]);
    lines.push([]);
  }
  lines.push(...bottom);

  let row = Math.max(1, Math.floor((rows - lines.length) / 2) + 1);
  let text = "", plot = null;
  for (const runs of lines) {
    if (runs === "strip") {
      if (!plot) {
        plot = { left, top: row, width, height: 3, curve: pickCurve(hash(session)), palette, bare: true, hidden: new Set(),
          colours: Array.from({ length: width }, (_, cx) => gradient(palette.curve, Math.round((cx / (width - 1)) * GRADIENT_STEPS) / GRADIENT_STEPS)) };
      }
      row++;
      continue;
    }
    if (runs.length) {
      text += at(row, left) + runs.map(([colour, part, strong]) => (strong ? "\x1b[1m" : "") + (colour ? sgr(colour) : "") + part + (strong ? RESET : "")).join("") + RESET;
    }
    row++;
  }
  return { plot, text };
}

// The screen for these options: the card when asked for and it fits, else the graph.
export function screenLayout(options) {
  if (options.style === "card" || options.style === "card-wave") {
    const card = cardLayout({ ...options, wave: options.style === "card-wave" });
    if (card) return card;
  }
  return layout(options);
}

// The whole screen at time `t`.
export function render(options, t = 0) {
  const { plot, text } = screenLayout(options);
  return (plot ? paint(plot, plotCells(plot, t), null) : "") + text;
}

// One loop of the animation: the whole first frame (clearing the screen), then
// what turns each frame into the next, the last back into the first. A frame
// with nothing to change still writes a reset, so every frame has some text.
export function frames(options) {
  const { plot, text } = screenLayout(options);
  if (!plot) return [`\x1b[H\x1b[2J${text}`];
  const n = Math.round(plot.curve.period * FPS);
  const cells = Array.from({ length: n }, (_, k) => plotCells(plot, (2 * Math.PI * k) / n));
  return [`\x1b[H\x1b[2J${paint(plot, cells[0], null)}${text}`, ...cells.map((c, k) => paint(plot, cells[(k + 1) % n], c) || RESET)];
}

// "~/dotfiles · main": the conversation's folder and its git branch, if any.
function placeOf(cwd) {
  if (!cwd) return "";
  const home = homedir();
  const folder = cwd === home ? "~" : cwd.startsWith(`${home}/`) ? `~${cwd.slice(home.length)}` : cwd;
  let branch = "";
  try {
    branch = execFileSync("git", ["-C", cwd, "symbolic-ref", "--short", "-q", "HEAD"],
      { encoding: "utf8", timeout: 1000, stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch { /* not a repository, or a detached head */ }
  return (branch ? `${folder} · ${branch}` : folder).replace(/[\x00-\x1f\x7f-\x9f]/g, "");
}

// The short title the Herdr app's sidebar shows for this terminal (the
// herdr-task-summary extension's task_summary label), when there is one.
function sidebarTitle() {
  const terminal = process.env.HC_TERMINAL_ID;
  if (!terminal) return undefined;
  try {
    const got = execFileSync(process.env.HC_BIN_PATH || "hc", ["get", terminal, "--json"],
      { encoding: "utf8", timeout: 2000, stdio: ["ignore", "pipe", "ignore"] });
    const title = JSON.parse(got).labels?.task_summary;
    return typeof title === "string" && title.trim() ? title.replace(/[\x00-\x1f\x7f-\x9f]/g, "").trim() : undefined;
  } catch { return undefined; }
}

function main(args) {
  const [rows, cols] = args.slice(0, 2).map(Number);
  if (!Number.isInteger(rows) || !Number.isInteger(cols) || rows < 1 || cols < 1) return 1;
  const session = args[2] ?? "";
  const style = STYLES.includes(process.env.PI_IDLE_STYLE) ? process.env.PI_IDLE_STYLE : "card";
  let lastMessageAt, flavour, conversation;
  try { lastMessageAt = statSync(session).mtimeMs; } catch {}
  try { flavour = readFileSync(join(homedir(), ".local/state/theme/flavour"), "utf8").trim(); } catch {}
  if (style !== "wave") try { conversation = readConversation(readSessionFile(session)); } catch {}
  const options = { rows, cols, session, style, conversation, place: placeOf(conversation?.cwd), title: style === "wave" ? undefined : sidebarTitle(),
    closedAt: Number(args[3]) * 1000 || undefined, lastMessageAt, flavour };
  const loop = frames(options);
  // A still screen needs no frame rate: one check a second for a resize.
  process.stdout.write([String(loop.length > 1 ? FPS : 1), ...loop].join("\0"));
  return 0;
}

// Run as a command, also through the ~/.local/lib link, but not when a test imports it.
const self = fileURLToPath(import.meta.url);
let invoked = "";
try { invoked = realpathSync(process.argv[1] ?? ""); } catch {}
if (invoked === self) process.exitCode = main(process.argv.slice(2));
