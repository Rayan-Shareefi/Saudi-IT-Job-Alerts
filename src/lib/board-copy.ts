import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import { BOARD_TABS, cardsOf, LIST_COLUMNS, onPlatformTab, readProfile, readSaved, sectionOf, sectionRows, type BoardJob, type BoardTab, type Section } from "./board";
import { envStr } from "./env";
import { MAX_AGE_DAYS, refreshedAt } from "./state";
import { withTexts, type TextRef } from "./text-cache";

/**
 * The board while the database is closed.
 *
 * When the month's free downloads are used up, Supabase closes the database
 * (meter.ts). From 2026-12-26 the website then had nothing but a notice to
 * show, for five days: "even if the search paused let me at least see the
 * results" (the owner, 2026-12-28). So after every pass GitHub copies the
 * board to a file outside the database (scripts/save-board.ts, ingest.yml),
 * and while that is closed the website shows the file, to look at only.
 *
 * Anyone can download the file, and it says what the owner saved, applied to
 * and is a match for. So it is encrypted, with a key worked out from the
 * database's own: whoever can read the board can read its copy, nobody else.
 */

/** Every tab but Hidden, which is longer than all the others together. */
const COPIED = ["show", "saved", "unclassified", "review", "saudi", "senior"] as const satisfies readonly Section[];

export interface BoardCopy {
  v: 1;
  /** When it was read from the database. */
  at: string;
  /** What else to know about it, said above the jobs. */
  note?: string;
  /** A section that is missing was not copied: its tabs are left out. */
  jobs: Partial<Record<Section, BoardJob[]>>;
  /** The postings' texts by id, for Details. */
  texts: Record<string, string>;
}

/** Reads it all, or fails: half a copy must not replace a whole one. */
export async function copyBoard(): Promise<BoardCopy> {
  const saved = await readSaved();
  const profile = await readProfile();
  const copy: BoardCopy = { v: 1, at: new Date().toISOString(), jobs: {}, texts: {} };
  for (const section of COPIED) {
    const listed = await sectionRows(section, [...saved.keys()], `${LIST_COLUMNS},text_hash`);
    const rows = await withTexts(listed as unknown as TextRef[]);
    const cards = await cardsOf(rows as unknown as Array<Record<string, unknown>>, section === "unclassified" ? null : profile);
    copy.jobs[section] = cards.map((j) => ({ ...j, saved: saved.get(j.id) ?? null }));
    for (const r of rows) if (r.description_text) copy.texts[r.id] = r.description_text;
  }
  return copy;
}

/* ---- the file ---- */

const IV = 12;
const TAG = 16;

function key(): Buffer {
  const secret = envStr("SUPABASE_SERVICE_ROLE_KEY");
  if (!secret) throw new Error("SUPABASE_SERVICE_ROLE_KEY is not set");
  return Buffer.from(hkdfSync("sha256", secret, "", "board copy", 32));
}

export function lockCopy(copy: BoardCopy): Buffer {
  const iv = randomBytes(IV);
  const cipher = createCipheriv("aes-256-gcm", key(), iv, { authTagLength: TAG });
  const body = Buffer.concat([cipher.update(gzipSync(JSON.stringify(copy))), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]);
}

/** null for a file made with another key, a damaged one, or one of another version. */
export function unlockCopy(file: Buffer): BoardCopy | null {
  try {
    const decipher = createDecipheriv("aes-256-gcm", key(), file.subarray(0, IV), { authTagLength: TAG });
    decipher.setAuthTag(file.subarray(IV, IV + TAG));
    const copy = JSON.parse(gunzipSync(Buffer.concat([decipher.update(file.subarray(IV + TAG)), decipher.final()])).toString("utf8")) as BoardCopy;
    return copy.v === 1 ? copy : null;
  } catch {
    return null;
  }
}

/** The last copy GitHub published; null before the first. */
export async function downloadCopy(): Promise<Buffer | null> {
  const repo = envStr("GH_REPO") ?? "Rayan-Shareefi/Saudi-IT-Job-Alerts";
  const res = await fetch(`https://github.com/${repo}/releases/download/board-copy/board.bin`, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`the board's copy: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/* ---- what to show of it ---- */

/** Whether the rules would still show it: its deadline is ahead, or without one it is at most 30 days old (state.ts). */
function stillOpen(job: BoardJob, now: Date): boolean {
  if (job.humanOverride === "show") return true;
  if (job.closesAt) return new Date(job.closesAt) >= now;
  return now.getTime() - refreshedAt(job, now).at.getTime() <= MAX_AGE_DAYS * 86_400_000;
}

/** The cards of one tab as it would be today. Saved jobs stay, whatever their age. */
export function copiedTab(copy: BoardCopy, tab: BoardTab, now = new Date()): BoardJob[] {
  const jobs = copy.jobs[sectionOf(tab)] ?? [];
  return tab === "saved" ? jobs : jobs.filter((j) => onPlatformTab(tab, j) && stillOpen(j, now));
}

/** How many each tab holds, for the tabs that are in the copy. */
export function copiedCounts(copy: BoardCopy, now = new Date()): Partial<Record<BoardTab, number>> {
  return Object.fromEntries(BOARD_TABS.filter((tab) => copy.jobs[sectionOf(tab)]).map((tab) => [tab, copiedTab(copy, tab, now).length]));
}
