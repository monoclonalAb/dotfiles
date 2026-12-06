#!/usr/bin/env node
// The screen the pi wrapper (bin/pi) shows while a conversation is parked, that
// is closed while idle by pi/extensions/park-idle: an animated graph of a wave
// that fades to a flat line, from the conversation's last message (left) to when
// Pi closed (right), above the note saying how to bring it back.
//
//   node idle-screen.mjs <rows> <columns> [session file] [closed at, epoch seconds]
//
// The animation repeats, so this works out one loop for a terminal of that size
// and exits: it prints, separated by NUL bytes, the frame rate, the whole first
// frame, then for each frame what to write to turn it into the next (the last
// back into the first), only the cells that change. idle-screen.zsh plays them;
// zsh holds a few MB where a running Node would hold about 60.
//
// Each conversation keeps its own curve, picked from its session file's path.
// Colours follow the Catppuccin flavour `theme` saved, or the terminal's own
// colours without one.
import { readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const NOTE = ["Pi closed while idle to free memory.", "Click or press a key to reopen this conversation."];
export const FPS = 12;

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
export function plotCells({ width, height, curve, palette, colours, hidden }, t) {
  const { pw, ph, xAt, pyOf } = geometry(width, height);
  const layers = { curve: new Uint8Array(width * height), faint: new Uint8Array(width * height) };
  const dot = (layer, px, py) => {
    if (px < 0 || py < 0 || px >= pw || py >= ph) return;
    layers[layer][(py >> 2) * width + (px >> 1)] |= BRAILLE_DOTS[py & 3][px & 1];
  };
  const zero = pyOf(0);
  for (let px = 0; px < pw; px += 2) dot("faint", px, zero);
  for (let py = 0; py < ph; py++) dot("faint", 0, py);
  // The envelope stops where it would crowd the axis.
  for (let px = 4; px < pw; px += 3) {
    const e = Math.min(1, curve.envelope(xAt(px)));
    for (const y of [e, -e]) if (Math.abs(pyOf(y) - zero) >= 3) dot("faint", px, pyOf(y));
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

// The whole screen at time `t`.
export function render(options, t = 0) {
  const { plot, text } = layout(options);
  return (plot ? paint(plot, plotCells(plot, t), null) : "") + text;
}

// One loop of the animation: the whole first frame (clearing the screen), then
// what turns each frame into the next, the last back into the first. A frame
// with nothing to change still writes a reset, so every frame has some text.
export function frames(options) {
  const { plot, text } = layout(options);
  if (!plot) return [`\x1b[H\x1b[2J${text}`];
  const n = Math.round(plot.curve.period * FPS);
  const cells = Array.from({ length: n }, (_, k) => plotCells(plot, (2 * Math.PI * k) / n));
  return [`\x1b[H\x1b[2J${paint(plot, cells[0], null)}${text}`, ...cells.map((c, k) => paint(plot, cells[(k + 1) % n], c) || RESET)];
}

function main(args) {
  const [rows, cols] = args.slice(0, 2).map(Number);
  if (!Number.isInteger(rows) || !Number.isInteger(cols) || rows < 1 || cols < 1) return 1;
  const session = args[2] ?? "";
  let lastMessageAt, flavour;
  try { lastMessageAt = statSync(session).mtimeMs; } catch {}
  try { flavour = readFileSync(join(homedir(), ".local/state/theme/flavour"), "utf8").trim(); } catch {}
  const loop = frames({ rows, cols, session, closedAt: Number(args[3]) * 1000 || undefined, lastMessageAt, flavour });
  process.stdout.write([String(FPS), ...loop].join("\0"));
  return 0;
}

// Run as a command, also through the ~/.local/lib link, but not when a test imports it.
const self = fileURLToPath(import.meta.url);
let invoked = "";
try { invoked = realpathSync(process.argv[1] ?? ""); } catch {}
if (invoked === self) process.exitCode = main(process.argv.slice(2));
