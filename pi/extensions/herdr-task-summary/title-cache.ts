import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { validateSummary } from "./summary.ts";

export const TITLE_CACHE_VERSION = 1;
export const MAX_TITLE_CACHE_ENTRIES = 32;

/** Runtime state outside the repository, shared across Pi processes. */
export function defaultTitleCacheFile(): string {
  return join(homedir(), ".local/state/pi/herdr-task-summary/titles.json");
}

function hashKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

function trim(entries: Map<string, string>): Map<string, string> {
  while (entries.size > MAX_TITLE_CACHE_ENTRIES) entries.delete(entries.keys().next().value!);
  return entries;
}

function readEntries(file: string): Map<string, string> {
  const entries = new Map<string, string>();
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    const titles = parsed?.version === TITLE_CACHE_VERSION && parsed.titles
      && typeof parsed.titles === "object" && !Array.isArray(parsed.titles) ? parsed.titles : {};
    for (const [hash, value] of Object.entries(titles)) {
      const title = typeof value === "string" ? validateSummary(value) : undefined;
      if (title) entries.set(hash, title);
    }
  } catch {
    // Missing, unreadable or malformed cache: start empty.
  }
  return trim(entries);
}

function writeEntries(file: string, entries: Map<string, string>): void {
  const temporary = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(temporary, JSON.stringify({ version: TITLE_CACHE_VERSION, titles: Object.fromEntries(entries) }) + "\n");
    renameSync(temporary, file);
  } catch {
    try { unlinkSync(temporary); } catch { /* The temporary file may not exist. */ }
  }
}

export interface TitleCache {
  get(key: string): string | undefined;
  set(key: string, title: string): void;
}

/**
 * Titles keyed by the naming input. With a `file`, hits survive Pi restarts and
 * park/unpark, and writes merge with entries other Pi processes saved meanwhile.
 * `null` keeps the cache only for this process.
 */
export function openTitleCache(file: string | null): TitleCache {
  const memory = file ? readEntries(file) : new Map<string, string>();
  return {
    get(key) {
      const hash = hashKey(key);
      const local = memory.get(hash);
      if (local || !file) return local;
      const saved = readEntries(file).get(hash);
      if (saved) {
        memory.set(hash, saved);
        trim(memory);
      }
      return saved;
    },
    set(key, title) {
      const hash = hashKey(key);
      memory.delete(hash);
      memory.set(hash, title);
      trim(memory);
      if (!file) return;
      const merged = readEntries(file);
      merged.delete(hash);
      merged.set(hash, title);
      writeEntries(file, trim(merged));
    },
  };
}
