import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { envInt, envStr } from "./env";

/**
 * What the app has downloaded from Supabase this month, counted by the app.
 *
 * The free plan allows 5 GB of downloads a month and closes the database when
 * that is passed. On 2026-12-26 it did, after one email. Supabase gives that
 * grace once: the next time it closes at once. Only its dashboard shows the
 * number, so every answer from the database is counted here, on every machine
 * (db.ts sends its requests through meteredFetch), and added up in the table
 * the other free quotas use (budget.ts).
 *
 * When downloads run ahead of the month the scheduled searches come less
 * often, and at 90% they stop: the rest keeps the website open until the next
 * month begins. One email says so.
 *
 * Should Supabase close the database all the same, everything waits quietly:
 * each scheduled start takes one look, and goes on when it is open again.
 */

/** What an answer costs besides its body: its headers. */
const PER_ANSWER = 1_000;
/** Counted in memory first, and written down after this much, and when a script ends. */
const WRITE_AT = 256_000;
/** After a failed write (the database is closed, no internet). */
const RETRY_MS = 10 * 60_000;
/** GitHub's four-hourly pass: the workflow's name, and the one start a day it keeps when downloads are tight. */
export const FREQUENT_PASS = "Ingest jobs";
const DAILY_START_UTC = 4;
/** The laptop's wait between searches when downloads are tight. */
export const TIGHT_GAP_MS = 12 * 3_600_000;

/** Where the owner sees when the billing period ends. */
export const SUPABASE_BILLING = "https://supabase.com/dashboard/org/_/billing";

/**
 * Supabase closes a free project that is over a monthly limit: every request
 * answers 402 "Service for this project is restricted due to the following
 * violations: exceed_egress_quota". That in plain words, or null when an error
 * is any other error.
 */
export function databaseClosed(error: string | null | undefined, now = new Date()): string | null {
  const m = /service for this project is restricted(?:.*?violations?:\s*([\w ,]+))?/i.exec(error ?? "");
  if (!m) return null;
  if (/egress/i.test(m[1] ?? "")) {
    const { from, until } = billingMonth(now);
    // The first hours of a new month: Supabase may take a while to open it.
    const when = now.getTime() - Date.parse(from) < 2 * 86_400_000 ? "which should be any hour now" : `on ${dayName(until)}`;
    return `Supabase has closed the database: this month's free downloads (5 GB) are used up. Nothing is lost. It opens again by itself when the next billing period starts, ${when}, and the searches wait until then.`;
  }
  return `Supabase has closed the database because of a limit on the project (${m[1]?.trim() || "no reason given"}).`;
}

let closed: string | null = null;
/** Why the database refused its last request, or null: it is open. */
export const whyClosed = (): string | null => closed;

/** fetch for the database. Every answer passes here, so a closed one is noticed even where nobody looks at the error. */
async function ask(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const res = await fetch(input, init);
  // By its status: a request for the headers alone is refused without a word.
  if (res.status !== 402) closed = null;
  else closed = databaseClosed(await res.clone().text()) ?? closed ?? "Supabase has closed the database because of a limit on the project.";
  return res;
}

let bytes = 0;
let answers = 0;
let waitUntil = 0;
let watchingExit = false;

/** The same, with the size of the answer counted. */
export async function meteredFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const res = await ask(input, init);
  const body = await res.arrayBuffer();
  bytes += body.byteLength + PER_ANSWER;
  answers++;
  if (!watchingExit && typeof process.once === "function") {
    watchingExit = true;
    process.once("beforeExit", () => void flushMeter());
  }
  if (bytes >= WRITE_AT && Date.now() >= waitUntil) void flushMeter();
  // Some answers may not carry a body at all, not even an empty one.
  const empty = res.status === 204 || res.status === 205 || res.status === 304;
  return new Response(empty ? null : body, { status: res.status, statusText: res.statusText, headers: res.headers });
}

/** Its own client: the meter's requests are not metered. */
let own: SupabaseClient | null = null;
function client(): SupabaseClient | null {
  const url = envStr("NEXT_PUBLIC_SUPABASE_URL");
  const key = envStr("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return null;
  return (own ??= createClient(url, key, { auth: { persistSession: false }, global: { fetch: ask } }));
}

/** Add what this process has counted to the month's total. Never stops the work it counts. */
export async function flushMeter(atLeast = 1): Promise<void> {
  const db = client();
  if (!db || bytes < atLeast) return;
  const taken = { bytes, answers };
  bytes = 0;
  answers = 0;
  const { error } = await db
    .rpc("bump_usage", { p_provider: "supabase", p_period: billingMonth().from, p_requests: taken.answers, p_tokens: taken.bytes, p_cap_requests: 0, p_cap_tokens: 0 })
    .then((r) => r, (err: unknown) => ({ error: err }));
  if (!error) return;
  bytes += taken.bytes;
  answers += taken.answers;
  waitUntil = Date.now() + RETRY_MS;
}

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * The month Supabase counts by, as its first day and the day the next one
 * begins. It starts on the same day each month - the 31st for this project
 * ("your quota refills during December 31, 2026") - or on a shorter month's
 * last day.
 */
export function billingMonth(now = new Date(), startsOn = envInt("SUPABASE_BILLING_DAY", 31)): { from: string; until: string } {
  const start = (offset: number) => {
    const last = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset + 1, 0));
    return Date.UTC(last.getUTCFullYear(), last.getUTCMonth(), Math.min(Math.max(startsOn, 1), last.getUTCDate()));
  };
  const begun = now.getTime() >= start(0) ? 0 : -1;
  return { from: day(start(begun)), until: day(start(begun + 1)) };
}

export type Room = "free" | "tight" | "stop" | "closed";

export interface Downloads {
  usedMb: number;
  capMb: number;
  /** First day of this billing month, and of the next. */
  from: string;
  until: string;
  room: Room;
}

/** "tight" well ahead of an even pace through the month; "stop" when only the website's share is left. */
export function roomFor(usedMb: number, capMb: number, monthPassed: number): Room {
  if (capMb <= 0) return "free";
  if (usedMb >= capMb * 0.9) return "stop";
  return usedMb > capMb * (monthPassed + 0.15) ? "tight" : "free";
}

let seen: { at: number; value: Downloads } | null = null;

/** This month so far. Remembered for a minute, unless `fresh`: the website asks on every look at the search panel. */
export async function downloads(now = new Date(), fresh = false): Promise<Downloads> {
  if (!fresh && !closed && seen && now.getTime() - seen.at < 60_000 && now.getTime() >= seen.at) return seen.value;
  const { from, until } = billingMonth(now);
  // 0 switches the limit off, for a paid plan.
  const capMb = envInt("BUDGET_SUPABASE_MB", 5_000);
  const { data } = (await client()?.from("api_usage").select("tokens").eq("provider", "supabase").eq("period", from).maybeSingle()) ?? {};
  const usedMb = Math.round(Number(data?.tokens ?? 0) / 1_000_000);
  const begun = Date.parse(from);
  const room = closed ? "closed" : roomFor(usedMb, capMb, (now.getTime() - begun) / (Date.parse(until) - begun));
  const value: Downloads = { usedMb, capMb, from, until, room };
  // A closed database is asked again every time.
  if (!closed) seen = { at: now.getTime(), value };
  return value;
}

/** "31 December" */
export const dayName = (iso: string): string => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });

/**
 * Why a search or a review should not start now, or null to go ahead. Asked
 * at the start of each (ingest.ts, judge.ts, local-worker.ts), and by the
 * buttons on the website. Whoever first finds the month's share used up sends
 * the email. A closed database gets none: it could not be noted that it was
 * sent, so it would come with every look.
 */
export async function downloadsPause(now = new Date()): Promise<string | null> {
  const d = await downloads(now, true);
  if (closed) return closed;
  if (d.room === "free") return null;
  const used = `${d.usedMb.toLocaleString("en-US")} of the ${d.capMb.toLocaleString("en-US")} MB a month that Supabase's free plan lets the app download`;
  if (d.room === "stop") {
    await tellOwner(d, used).catch(() => {});
    return `Paused until ${dayName(d.until)}: ${used} are used, and the rest keeps the website open.`;
  }
  const frequent = process.env.GITHUB_EVENT_NAME === "schedule" && process.env.GITHUB_WORKFLOW === FREQUENT_PASS;
  const hour = now.getUTCHours();
  if (!frequent || (hour >= DAILY_START_UTC && hour < DAILY_START_UTC + 4)) return null;
  return `Left out: ${used} are used already, so this search runs once a day until the month catches up.`;
}

async function tellOwner(d: Downloads, used: string): Promise<void> {
  const { sendSystemAlert } = await import("./alerts");
  await sendSystemAlert(
    "downloads-stop",
    `searches are paused until ${dayName(d.until)}`,
    `The job board has used ${used}. Going over it closes the database, so searches wait until ${dayName(d.until)}. The website stays open with the jobs found so far, and everything starts again by itself.`,
    d.from,
  );
}
