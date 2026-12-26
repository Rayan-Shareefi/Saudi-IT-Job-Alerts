import { gunzipSync, gzipSync } from "node:zlib";
import { revalidateTag, unstable_cache } from "next/cache";
import { cache } from "react";
import { NO_COUNTS, onPlatformTab, readCounts, readSection, savedMap, sectionOf, type BoardJob, type BoardTab } from "./board";
import { databaseClosed, supabaseRead } from "./db";
import { envStr } from "./env";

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

/** Compressed, because Next.js keeps nothing over 2 MB and the Hidden tab comes close. */
function kept<A extends unknown[], T>(name: string, read: (...args: A) => Promise<T>): (...args: A) => Promise<T> {
  const stored = unstable_cache(
    async (_version: string, ...args: A) => gzipSync(JSON.stringify(await read(...args))).toString("base64"),
    // The code version too: a copy made by older code must not outlive it.
    [TAG, name, envStr("VERCEL_GIT_COMMIT_SHA") ?? ""],
    { tags: [TAG], revalidate: MAX_AGE_S },
  );
  return async (...args) => JSON.parse(gunzipSync(Buffer.from(await stored(await version(), ...args), "base64")).toString("utf8")) as T;
}

const section = kept("section", readSection);
const counts = kept("counts", readCounts);
const saved = cache(savedMap);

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

/** Something on the board changed through the website: read it again. */
export function boardChanged(): void {
  revalidateTag(TAG);
}
