import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { FPS, frames, layout, NOTE, paint, pickCurve, plotCells, render, when } from "./idle-screen.mjs";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "idle-screen.mjs");
const NOW = new Date(2026, 11, 6, 12, 20).getTime(); // Sun 6 Dec 2026, 12:20 local time

// What a terminal of rows×cols would show: one string per row. Fails on text
// that would run past the right edge or the bottom, which would wrap or scroll.
// `grid` continues from an earlier screen, as the animation's frames do.
function screen(out, rows, cols, grid = Array.from({ length: rows }, () => Array(cols).fill(" "))) {
  grid = grid.map((line) => [...line]);
  let row = 0, col = 0;
  for (const m of out.matchAll(/\x1b\[(\d+);(\d+)H|\x1b\[(H|2J)|\x1b\[[\d;]*m|([\s\S])/gu)) {
    if (m[1]) [row, col] = [Number(m[1]) - 1, Number(m[2]) - 1];
    else if (m[3] === "H") [row, col] = [0, 0];
    else if (m[3] === "2J") grid = grid.map((line) => line.map(() => " "));
    else if (m[4]) {
      assert.ok(row >= 0 && row < rows && col >= 0 && col < cols, `"${m[4]}" at row ${row + 1}, column ${col + 1}`);
      grid[row][col++] = m[4];
    }
  }
  return grid.map((line) => line.join(""));
}
const braille = (text) => [...text].filter((ch) => ch.codePointAt(0) > 0x2800 && ch.codePointAt(0) <= 0x28ff).length;

describe("the idle screen", () => {
  const options = { session: "/s/a.jsonl", lastMessageAt: NOW - 2 * 3600e3, closedAt: NOW, now: NOW };

  it("draws a graph, its formula, the two times and the note, centred", () => {
    const lines = screen(render({ rows: 30, cols: 100, ...options }), 30, 100);
    const text = lines.join("\n");
    assert.ok(braille(text) > 100, "a braille graph");
    assert.match(text, /f\(x, t\) = (e\^\(−x\/[\d.]+\) · cos\(\dx − t\)|cos t · sin \dx \/ \dx)/);
    const labels = lines.find((line) => line.includes("last message"));
    assert.match(labels, /^ {14}last message 10:20 +closed 12:20 {14}$/, "under the ends of a 72-column plot");
    const note = lines.findIndex((line) => line.trim() === NOTE[0]);
    assert.equal(lines[note + 1].trim(), NOTE[1]);
    assert.equal(lines[note].indexOf("Pi"), 14);
    const used = lines.map((line, i) => (line.trim() ? i : -1)).filter((i) => i >= 0);
    assert.ok(Math.abs(used[0] - (29 - used.at(-1))) <= 1, `centred top to bottom: rows ${used[0]}-${used.at(-1)}`);
  });

  it("keeps a conversation's curve and gives others their own", () => {
    assert.equal(render({ rows: 30, cols: 100, ...options }), render({ rows: 30, cols: 100, ...options }));
    const screens = new Set(Array.from({ length: 40 }, (_, i) => render({ rows: 30, cols: 100, ...options, session: `/s/${i}` })));
    assert.ok(screens.size > 10, `${screens.size} different screens`);
  });

  it("fits every size, down to the note alone", () => {
    for (const [rows, cols] of [[50, 200], [24, 80], [20, 56], [12, 40], [10, 28], [9, 40], [6, 30], [3, 20], [1, 1]]) {
      const text = screen(render({ rows, cols, ...options }), rows, cols).join("\n");
      if (rows >= 11 && cols >= 28) assert.ok(braille(text) > 0, `a graph in ${rows}×${cols}`);
      if (rows <= 9 || cols < 28) assert.equal(braille(text), 0, `just the note in ${rows}×${cols}`);
      if (rows >= 6 && cols >= 30) assert.match(text.replace(/\s+/g, " "), /Pi closed while idle to free memory\. Click or press a key to reopen this conversation\./);
    }
  });

  it("leaves out a time it does not know", () => {
    const text = screen(render({ rows: 30, cols: 100, session: "/s/a.jsonl", now: NOW }), 30, 100).join("\n");
    assert.doesNotMatch(text, /last message|closed \d/);
    assert.match(screen(render({ rows: 30, cols: 100, ...options, lastMessageAt: undefined }), 30, 100).join("\n"), /closed 12:20/);
  });

  it("uses the theme's Catppuccin colours, or the terminal's own without one", () => {
    assert.match(render({ rows: 30, cols: 100, ...options, flavour: "mocha" }), /\x1b\[38;2;205;214;244mPi closed/, "mocha text");
    assert.match(render({ rows: 30, cols: 100, ...options, flavour: "latte" }), /\x1b\[38;2;76;79;105mPi closed/, "latte text");
    const plain = render({ rows: 30, cols: 100, ...options });
    assert.doesNotMatch(plain, /38;2;/);
    assert.match(plain, /\x1b\[35m/);
  });

  it("only ever draws curves that stay between −1 and 1, inside their envelope, and end close to rest", () => {
    for (let seed = 0; seed < 32; seed++) {
      const curve = pickCurve(seed);
      assert.ok(Number.isInteger(curve.period * FPS), `${curve.label}: a whole number of frames per loop`);
      for (let t = 0; t < 8; t += 0.37) {
        const ys = Array.from({ length: 401 }, (_, i) => [i * 0.03, curve.f(i * 0.03, t)]);
        for (const [x, y] of ys) assert.ok(Math.abs(y) <= Math.min(1, curve.envelope(x)) + 1e-9, `${curve.label} at x=${x}, t=${t}`);
        assert.ok(ys.filter(([x]) => x >= 10).every(([, y]) => Math.abs(y) < 0.1), `${curve.label} settles`);
      }
    }
  });

  it("moves in a loop, each frame's changes turning the last frame into the next exactly", () => {
    for (const session of ["/s/a.jsonl", "/s/2", "/s/7"]) { // a travelling wave and a breathing one among them
      const opts = { rows: 30, cols: 100, ...options, session };
      const { plot } = layout(opts);
      const [first, ...updates] = frames(opts);
      const n = plot.curve.period * FPS;
      assert.equal(updates.length, n, `${plot.curve.label}: one update per frame of a ${plot.curve.period} s loop`);
      assert.ok(first.startsWith("\x1b[H\x1b[2J"), "the first frame clears the screen");
      assert.deepEqual(screen(first, 30, 100), screen(render(opts, 0), 30, 100));
      let shown = screen(first, 30, 100);
      let moved = 0;
      for (const [k, update] of updates.entries()) {
        assert.ok(update.length > 0 && update.endsWith("\x1b[0m"), "every frame writes something and ends with a reset");
        assert.doesNotMatch(update, /\x1b\[2J/, "only the cells that change");
        moved += update !== "\x1b[0m";
        shown = screen(update, 30, 100, shown);
        assert.deepEqual(shown, screen(render(opts, (2 * Math.PI * ((k + 1) % n)) / n), 30, 100), `${plot.curve.label}, frame ${k + 1}`);
      }
      assert.ok(moved > n / 2, `${plot.curve.label}: ${moved} of ${n} frames move`);
    }
    const cells = plotCells(layout({ rows: 30, cols: 100, ...options }).plot, 1);
    assert.equal(paint(layout({ rows: 30, cols: 100, ...options }).plot, cells, cells), "", "nothing to write when nothing moved");
    assert.deepEqual(frames({ rows: 6, cols: 30, ...options }).length, 1, "the note alone does not move");
  });
});

describe("times", () => {
  it("names the day only when it is not today", () => {
    assert.equal(when(new Date(2026, 11, 6, 9, 5).getTime(), NOW), "09:05");
    assert.equal(when(new Date(2026, 11, 5, 23, 59).getTime(), NOW), "yesterday 23:59");
    assert.equal(when(new Date(2026, 11, 1, 8, 0).getTime(), NOW), "Tue 08:00");
    assert.equal(when(new Date(2026, 10, 12, 8, 0).getTime(), NOW), "12 Nov 08:00");
  });
});

describe("the command", () => {
  const dir = mkdtempSync(join(tmpdir(), "idle-screen-"));
  after(() => rmSync(dir, { recursive: true, force: true }));

  it("reads the session's time and the theme, also run through a link as from ~/.local/lib", () => {
    const home = join(dir, "home");
    mkdirSync(join(home, ".local/state/theme"), { recursive: true });
    writeFileSync(join(home, ".local/state/theme/flavour"), "mocha\n");
    const session = join(dir, "session.jsonl");
    writeFileSync(session, "{}\n");
    const last = new Date();
    last.setHours(7, 30, 0, 0);
    utimesSync(session, last, last);
    const link = join(dir, "idle-screen.mjs");
    symlinkSync(SCRIPT, link);
    const out = execFileSync(process.execPath, [link, "24", "80", session, String(Math.floor(Date.now() / 1000))],
      { env: { ...process.env, HOME: home }, encoding: "utf8" });
    const [fps, first, ...updates] = out.split("\0");
    assert.equal(fps, String(FPS), "the frame rate first");
    assert.ok(updates.length >= 4 * FPS, "then the first frame and a loop of updates, separated by NUL");
    const text = screen(first, 24, 80).join("\n");
    assert.match(text, /last message 07:30/);
    assert.match(out, /\x1b\[38;2;205;214;244mPi closed/, "mocha");
    assert.ok(braille(text) > 0);
  });

  it("fails on a size it cannot use, so the wrapper prints its note", () => {
    for (const args of [[], ["0", "80"], ["24"], ["24", "wide"]]) {
      const run = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });
      assert.equal(run.status, 1, args.join(" "));
      assert.equal(run.stdout, "");
    }
  });
});
