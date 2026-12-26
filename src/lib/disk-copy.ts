import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { envStr } from "./env";

/**
 * Small files a machine keeps for itself (data/cache-*.json, never in git), so
 * it does not download the same things from the database on every pass.
 *
 * Always a copy, never the only place something is stored: a missing or
 * damaged file means "download it again", and a file that cannot be written
 * (Vercel's disk is read-only) never stops a run. CACHE_DIR is for the tests.
 */
function pathOf(name: string, part = ""): string {
  return join(envStr("CACHE_DIR") ?? "data", `cache-${name}${part}.json`);
}

export function readCopy<T>(name: string): T | null {
  try {
    return JSON.parse(readFileSync(pathOf(name), "utf8")) as T;
  } catch {
    return null;
  }
}

/** Written beside the old file and then swapped in, so a crash half-way cannot damage it. */
function writeCopy(name: string, value: unknown): void {
  const part = pathOf(name, `.${process.pid}`);
  try {
    mkdirSync(dirname(part), { recursive: true });
    writeFileSync(part, JSON.stringify(value));
    renameSync(part, pathOf(name));
  } catch {
    try {
      rmSync(part, { force: true });
    } catch {
      /* nothing was written */
    }
  }
}

const waiting = new Map<string, () => unknown>();
let onExit = false;

/** Write this copy when the process ends: once, however often it changed. */
export function saveOnExit(name: string, value: () => unknown): void {
  waiting.set(name, value);
  if (onExit) return;
  onExit = true;
  process.once("exit", saveCopies);
}

/** Write what is waiting now - after a large download, which a killed process would lose. */
export function saveCopies(): void {
  for (const [name, value] of waiting) writeCopy(name, value());
  waiting.clear();
}
