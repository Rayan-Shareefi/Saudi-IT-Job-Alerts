/**
 * The board's copy, which the website shows while the database is closed
 * (src/lib/board-copy.ts): what is in it, that only our own key opens it, and
 * what of it is still shown some days later. Against a local stand-in for
 * Supabase; nothing real is touched.
 *
 *   npm run test:board-copy
 */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { BOARD_TABS, onPlatformTab, readCounts, readSection, sectionOf, type BoardJob } from "../src/lib/board";
import { copiedCounts, copiedTab, copyBoard, downloadCopy, lockCopy, unlockCopy, type BoardCopy } from "../src/lib/board-copy";
import { shortHash } from "../src/lib/company-key";
import { normalize } from "../src/lib/text";

let total = 0;
let failures = 0;
function check(name: string, got: unknown, want: unknown): void {
  total++;
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    failures++;
    console.log(`FAIL  ${name}\n      got  ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`);
  }
}

/* ---- the stand-in: just enough of Supabase's API for these reads ---- */
type Row = Record<string, unknown>;
const tables: Record<string, Row[]> = {};
/** How many more requests are answered before the database closes. */
let openFor = Infinity;
/** The one request that fails, counted from here. */
let failsAt = -1;
let texts = 0;
const EGRESS = "Service for this project is restricted due to the following violations: exceed_egress_quota.";
const list = (value: string) => value.slice(1, -1).replace(/"/g, "").split(",");
const CONDITIONS: Record<string, (stored: string, value: string) => boolean> = {
  eq: (stored, value) => stored === value,
  neq: (stored, value) => stored !== value,
  is: (stored, value) => stored === value,
  gte: (stored, value) => Date.parse(stored) >= Date.parse(value),
  in: (stored, value) => list(value).includes(stored),
  "not.in": (stored, value) => !list(value).includes(stored),
};
const server = createServer((req, res) => {
  req.resume().on("end", () => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const answer = (status: number, value: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
    if (openFor-- <= 0) return answer(402, { message: EGRESS });
    if (failsAt-- === 0) return answer(400, { message: "something else is wrong" });
    let rows = tables[url.pathname.split("/").pop() ?? ""] ?? [];
    for (const [column, condition] of url.searchParams) {
      if (["select", "order", "limit", "offset"].includes(column)) continue;
      const [, how, value] = /^(not\.in|\w+)\.(.*)$/.exec(condition) ?? [];
      rows = rows.filter((r) => CONDITIONS[how](String(r[column] ?? null), value));
    }
    const select = (url.searchParams.get("select") ?? "*").split(",");
    const from = Number(url.searchParams.get("offset") ?? 0);
    const page = rows.slice(from, from + Number(url.searchParams.get("limit") ?? 1000));
    if (select.includes("description_text")) texts += page.length;
    answer(200, page.map((r) => Object.fromEntries(select.map((c) => [c, r[c] ?? null]))));
  });
});

/* ---- a small board ---- */
const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();
const uuid = (n: number) => `${n.toString(16).padStart(8, "0")}-0000-4000-8000-000000000000`;
let made = 0;
function posting(title: string, change: Row = {}): Row {
  const text = `${title}. Protect the cloud with Azure and Splunk.`;
  return {
    id: uuid(++made), title, company: "Elm", url: "https://example.com/job", source_kind: "career-page", source_label: "Elm", city: "riyadh",
    experience_band: "1-2", focus: [], scope_evidence: [], also_on: [], listed_on: [], tracks: [], primary_track: "cybersecurity",
    posted_at: ago(5), first_seen_at: ago(4), review_state: "show", hidden_reason: null, is_active: true, removed_at: null, duplicate_of: null,
    description_text: text, text_hash: shortHash(normalize(text)), ...change,
  };
}
const hidden = (reason: string) => ({ review_state: "hidden", hidden_reason: reason });
tables.jobs = [
  posting("Cloud Security Engineer"),
  posting("SOC Analyst", { source_kind: "linkedin", source_label: "LinkedIn", posted_at: null, first_seen_at: ago(20) }),
  posting("Cloud Engineer", { source_kind: "jsearch", source_label: "Google Jobs", closes_at: ago(-60) }),
  posting("GRC Analyst", { posted_at: ago(28), closes_at: ago(-2) }),
  posting("IAM Analyst", { posted_at: ago(29), human_override: "show" }),
  posting("Security Engineer", hidden("experience_5plus")),
  posting("Cloud Architect", hidden("ksa_no_city")),
  posting("Network Intern", { review_state: "needs_review" }),
  posting("Systems Engineer", { review_state: "unclassified" }),
  posting("Data Engineer", { review_state: "pending" }),
  posting("Accountant", hidden("out_of_scope")),
  // Stored before co-ops were dropped.
  posting("Cybersecurity Co-op", { experience_band: "coop" }),
  posting("Pentester", { ...hidden("too_old"), posted_at: ago(90), is_active: false }),
];
tables.saved_jobs = [
  { job_id: uuid(2), saved_at: ago(3), applied_at: ago(2) },
  { job_id: uuid(13), saved_at: ago(80), applied_at: null },
];
tables.user_profile = [{ id: "me", profile: { skills: ["azure", "splunk"], certifications: [], years: 0, band: "0", tracks: [] } }];
tables.accuracy_checks = [{ job_id: uuid(1), flagged: true, why: "looks like a network role", checked_at: ago(1) }];

const titles = (jobs: BoardJob[]) => jobs.map((j) => j.title);
let copy: BoardCopy;

async function whatIsCopied(): Promise<void> {
  copy = await copyBoard();
  const { hidden: outOfTheCopy, ...counts } = await readCounts();
  check("as many jobs on each tab as the live board has, and no Hidden tab", [copiedCounts(copy), outOfTheCopy], [{ ...counts, saved: 2 }, 1]);
  for (const tab of BOARD_TABS.filter((t) => t !== "hidden")) {
    const live = (await readSection(sectionOf(tab), [uuid(2), uuid(13)])).filter((j) => onPlatformTab(tab, j));
    check(`${tab}: the same cards, CV match and doubts included`, copiedTab(copy, tab).map((j) => ({ ...j, saved: null })), live);
  }
  const [doubted, applied] = copiedTab(copy, "all");
  check("the weekly check's doubt is on its card", doubted.doubleCheck, "looks like a network role");
  check("so is what the owner applied to", [Boolean(applied.saved?.appliedAt), titles(copiedTab(copy, "saved"))], [true, ["SOC Analyst", "Pentester"]]);
  check("a co-op is in no part of it", JSON.stringify(copy).includes("Co-op"), false);
  check("Details has the text of every card", Object.values(copy.jobs).flat().every((j) => copy.texts[j.id]?.startsWith(j.title)), true);

  texts = 0;
  await copyBoard();
  check("the next copy downloads no text again", texts, 0);

  let asked = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (...a) => (asked++, realFetch(...a));
  await copyBoard();
  globalThis.fetch = realFetch;
  /** Whole, but for the weekly check's doubts: those are read last, and are only a label. */
  const plain = (c: BoardCopy) => JSON.stringify(Object.values(c.jobs).flat().map((j) => ({ ...j, doubleCheck: null })));
  const ending = () => copyBoard().then((c) => (plain(c) === plain(copy) ? "whole" : "not whole"), () => "none");
  const closing = new Set<string>();
  const failing = new Set<string>();
  for (let n = 0; n < asked - 1; n++) {
    openFor = n;
    closing.add(await ending());
    openFor = Infinity;
    failsAt = n;
    failing.add(await ending());
    failsAt = -1;
  }
  check("closed in the middle, wherever: no copy, instead of half a one", [asked > 8, [...closing]], [true, ["none"]]);
  check("one failed request, whichever: a whole copy or none", [...failing].sort(), ["none", "whole"]);
}

function theFile(): void {
  const file = lockCopy(copy);
  check("opened with the same key, it is the same", unlockCopy(file), copy);
  check("no two files are alike", lockCopy(copy).equals(file), false);
  check("nothing in it can be read", file.includes("SOC Analyst"), false);
  // In the random start, in the seal, and in the board itself.
  const changed = [3, 20, file.length - 5].map((at) => {
    const other = Buffer.from(file);
    other[at] ^= 1;
    return unlockCopy(other);
  });
  check("one changed byte, wherever", changed, [null, null, null]);
  check("cut short", [unlockCopy(file.subarray(0, 200)), unlockCopy(file.subarray(0, 20)), unlockCopy(Buffer.alloc(0))], [null, null, null]);
  check("not a copy at all", unlockCopy(Buffer.from("<html>Not Found</html>".repeat(20))), null);
  check("one of a later version", unlockCopy(lockCopy({ ...copy, v: 2 as 1 })), null);
  process.env.SUPABASE_SERVICE_ROLE_KEY = "another";
  check("another key", unlockCopy(file), null);
  process.env.SUPABASE_SERVICE_ROLE_KEY = "";
  check("no key", unlockCopy(file), null);
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test";
}

function someDaysLater(): void {
  const all = (days: number) => titles(copiedTab(copy, "all", new Date(Date.now() + days * DAY)));
  check("today", all(0), ["Cloud Security Engineer", "SOC Analyst", "Cloud Engineer", "GRC Analyst", "IAM Analyst"]);
  check("3 days later: one has closed; what the owner kept stays, past 30 days too", all(3), ["Cloud Security Engineer", "SOC Analyst", "Cloud Engineer", "IAM Analyst"]);
  check("13 days: the undated one was found over 30 days ago", all(13), ["Cloud Security Engineer", "Cloud Engineer", "IAM Analyst"]);
  check("26 days: only the one with its deadline ahead, and the kept one", all(26), ["Cloud Engineer", "IAM Analyst"]);
  check("61 days: that closed too", all(61), ["IAM Analyst"]);
  const later = new Date(Date.now() + 61 * DAY);
  check("saved jobs stay", titles(copiedTab(copy, "saved", later)), ["SOC Analyst", "Pentester"]);
  check("the tabs count what they show", copiedCounts(copy, later), { all: 1, saved: 2, company: 1, linkedin: 0, boards: 0, unclassified: 0, review: 0, saudi: 0, senior: 0 });
  const { saved: _, ...jobs } = copy.jobs;
  check("what was not copied has no count", "saved" in copiedCounts({ ...copy, jobs }), false);
}

async function thePublishedOne(): Promise<void> {
  const realFetch = globalThis.fetch;
  let asked = "";
  const answers = (status: number, body = "") => {
    globalThis.fetch = async (input) => ((asked = String(input)), new Response(body, { status }));
  };
  answers(200, "the file");
  check("the published file", (await downloadCopy())?.toString(), "the file");
  check("of the repository in GH_REPO", asked, "https://github.com/test/test/releases/download/board-copy/board.bin");
  answers(404);
  check("none yet", await downloadCopy(), null);
  answers(503);
  check("GitHub is down: not the same as none", await downloadCopy().then(() => "none", (err: Error) => err.message), "the board's copy: HTTP 503");
  globalThis.fetch = realFetch;
}

/* ---- the script, as GitHub starts it ---- */
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const folder = mkdtempSync(join(tmpdir(), "board-copy-"));
function start(): Promise<[number | null, string]> {
  return new Promise((done) => {
    const loader = pathToFileURL(join(ROOT, "node_modules", "tsx", "dist", "loader.mjs")).href;
    const child = spawn(process.execPath, ["--import", loader, join(ROOT, "scripts", "save-board.ts"), "board.bin"], { cwd: folder, env: process.env, windowsHide: true });
    let said = "";
    child.stdout.on("data", (d) => (said += d));
    child.stderr.on("data", (d) => (said += d));
    child.on("close", (code) => done([code, said]));
  });
}

async function theScript(): Promise<void> {
  const file = join(folder, "board.bin");
  const jobs = tables.jobs;
  tables.jobs = [];
  const [nothing, why] = await start();
  check("an empty board does not replace the last copy", [nothing, /no jobs, so the last copy stays/.test(why), existsSync(file)], [0, true, false]);
  tables.jobs = jobs;
  const [code, said] = await start();
  check("the board is written to the file", [code, /5 jobs, 2 saved, 1 for 5\+ years/.test(said), unlockCopy(readFileSync(file))?.jobs], [0, true, copy.jobs]);
}

server.listen(0, "127.0.0.1", async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "test";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test";
  process.env.CACHE_DIR = folder;
  process.env.GH_REPO = "test/test";
  try {
    await whatIsCopied();
    theFile();
    someDaysLater();
    await thePublishedOne();
    await theScript();
  } catch (err) {
    failures++;
    console.log(err);
  }
  server.close();
  rmSync(folder, { recursive: true, force: true });
  console.log(`board copy: ${total - failures}/${total} correct`);
  if (failures > 0) process.exit(1);
});
