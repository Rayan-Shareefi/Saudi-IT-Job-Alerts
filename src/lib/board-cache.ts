import { gunzipSync, gzipSync } from "node:zlib";
import { revalidateTag, unstable_cache } from "next/cache";
import { cache } from "react";
import { NO_COUNTS, onPlatformTab, readCounts, readSection, savedMap, sectionOf, type BoardJob, type BoardTab } from "./board";
import { downloadCopy, unlockCopy, type BoardCopy } from "./board-copy";
import { sourceHealth, sourceReports, supabaseRead } from "./db";
import { envStr } from "./env";
import { databaseClosed } from "./meter";
import { readFixes, type FixRow } from "./source-fix";

/**
 * The website's copy of the board: read once per change, not once per visit.
 *
 * Every visit, every click on a tab and every finished search used to download
 * its postings again. Supabase's free plan allows 5 GB of downloads a month,
 * and the machines need their part of it (text-cache.ts). Next.js keeps the
 * copy, and a new one is read when a search finishes or a posting is placed
 * (version), when a button on the site changes something (boardChanged), and
 * otherwise after an hour.
 *
 * Only the website can use this file: the scripts run without Next.js and read
 * through board.ts.
 */
const TAG = "board";
const MAX_AGE_S = 3600;

/** Moves when any machine finishes a search or places a posting. Two tiny reads per page view. */
const version = cache(async (): Promise<string> => {
  const db = supabaseRead();
  const [run, placed] = await Promise.all([
    db.from("ingest_runs").select("finished_at").not("finished_at", "is", null).order("finished_at", { ascending: false }).limit(1),
    db.from("jobs").select("decided_at").not("decided_at", "is", null).order("decided_at", { ascending: false }).limit(1),
  ]);
  const error = run.error ?? placed.error;
  if (error) throw new Error(`board version: ${error.message}`);
  return `${run.data?.[0]?.finished_at ?? "-"} ${placed.data?.[0]?.decided_at ?? "-"}`;
});

/** Moves when a repair of a source is asked for, checked or decided. Three tiny reads. */
const repairVersion = cache(async (): Promise<string> => {
  const newest = await Promise.all(
    ["created_at", "checked_at", "decided_at"].map((date) =>
      supabaseRead().from("source_fixes").select(date).not(date, "is", null).order(date, { ascending: false }).limit(1),
    ),
  );
  for (const r of newest) if (r.error) throw new Error(`repairs version: ${r.error.message}`);
  return newest.map((r) => JSON.stringify(r.data)).join(" ");
});

/** Compressed, because Next.js keeps nothing over 2 MB and the Hidden tab comes close. */
function kept<A extends unknown[], T>(name: string, read: (...args: A) => Promise<T>, current = version): (...args: A) => Promise<T> {
  const stored = unstable_cache(
    async (_version: string, ...args: A) => gzipSync(JSON.stringify(await read(...args))).toString("base64"),
    // The code version too: a copy made by older code must not outlive it.
    [TAG, name, envStr("VERCEL_GIT_COMMIT_SHA") ?? ""],
    { tags: [TAG], revalidate: MAX_AGE_S },
  );
  return async (...args) => JSON.parse(gunzipSync(Buffer.from(await stored(await current(), ...args), "base64")).toString("utf8")) as T;
}

const section = kept("section", readSection);
const counts = kept("counts", readCounts);
const saved = cache(savedMap);

/** The long tables behind the Sources page and the four repair pages. */
export const keptHealth = kept("health", sourceHealth);
export const keptReports = kept("reports", sourceReports);
const fixes = kept("fixes", () => readFixes(), repairVersion);
/** None when they cannot be read. That is shown, but never kept: it would hide the repairs that wait for the user. */
export const keptFixes = (): Promise<Record<string, FixRow>> => fixes().catch(() => ({}));

/** Which cards a tab holds. Saved state is always read fresh. */
export async function loadBoard(tab: BoardTab): Promise<BoardJob[]> {
  const mine = await saved();
  const jobs = await section(sectionOf(tab), tab === "saved" ? [...mine.keys()].sort() : []);
  return jobs.filter((j) => onPlatformTab(tab, j)).map((j) => ({ ...j, saved: mine.get(j.id) ?? null }));
}

export async function tabCounts(): Promise<Record<BoardTab, number>> {
  try {
    const [found, mine] = await Promise.all([counts(), saved()]);
    return { ...found, saved: mine.size };
  } catch (err) {
    // Counts are decoration and the board still renders without them - but
    // when the database is closed, the page must say so, not show ten zeros.
    if (databaseClosed(err instanceof Error ? err.message : String(err))) throw err;
    return NO_COUNTS;
  }
}

/** GitHub's copy of the board, looked for every ten minutes at most. "" when there is none. */
const published = unstable_cache(async () => (await downloadCopy())?.toString("base64") ?? "", ["board-copy"], { revalidate: 600 });

/** The board as last copied outside the database, for while that is closed (board-copy.ts). */
export const keptCopy = cache(async (): Promise<BoardCopy> => {
  const file = await published().catch(() => "");
  const theirs = file ? unlockCopy(Buffer.from(file, "base64")) : null;
  // Until GitHub has made one there is the first copy, in the code.
  return theirs ?? ((await import("../../data/board-copy.json")).default as unknown as BoardCopy);
});

/** When GitHub last renewed that copy; null when there is none that this server can read. */
export const copiedAt = unstable_cache(async () => {
  const file = await downloadCopy();
  return (file && unlockCopy(file)?.at) ?? null;
}, ["board-copy-at"], { revalidate: 600 });

/** Something on the board changed through the website: read it again. */
export function boardChanged(): void {
  revalidateTag(TAG);
}
