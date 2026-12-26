/**
 * What each machine keeps so it does not download everything again (the
 * postings' texts and the jury's answers), and a database that Supabase has
 * closed. Against a local stand-in for Supabase; nothing real is touched.
 *
 *   npm run test:copies
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { shortHash } from "../src/lib/company-key";
import { assertDatabaseOpen, databaseClosed } from "../src/lib/db";
import { saveCopies } from "../src/lib/disk-copy";
import { PROMPT_VERSION } from "../src/lib/judge/prompt";
import { loadActiveRows } from "../src/lib/review";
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
const outcome = async (run: () => Promise<unknown>): Promise<string> => {
  try {
    await run();
    return "ok";
  } catch (err) {
    return (err as Error).message;
  }
};

/* ---- the stand-in: just enough of Supabase's API for these reads ---- */
type Row = Record<string, unknown>;
const tables: Record<string, Row[]> = { jobs: [], judgements: [], source_health: [] };
const EGRESS = "Service for this project is restricted due to the following violations: exceed_egress_quota. The project owner must upgrade their plan or remove spend caps to restore service.";
let mode: "ok" | "closed" | "broken" = "ok";
let asked: Array<{ table: string; select: string; rows: Row[] }> = [];
/** How many rows came with their text (or answers) since the last look. */
const downloaded = (column: string): number => {
  const n = asked.filter((a) => a.select.includes(column)).reduce((sum, a) => sum + a.rows.length, 0);
  asked = [];
  return n;
};

const server = createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  const table = url.pathname.split("/").pop() ?? "";
  res.setHeader("content-type", "application/json");
  if (mode !== "ok") {
    res.statusCode = mode === "closed" ? 402 : 400;
    return res.end(JSON.stringify({ message: mode === "closed" ? EGRESS : "something else is wrong" }));
  }
  let rows = tables[table] ?? [];
  for (const [column, condition] of url.searchParams) {
    if (["select", "order", "limit", "offset"].includes(column)) continue;
    const [, op, value] = /^(\w+)\.(.*)$/.exec(condition) ?? [];
    if (op === "eq") rows = rows.filter((r) => String(r[column]) === value);
    else if (op === "is") rows = rows.filter((r) => String(r[column] ?? null) === value);
    else if (op === "gte") rows = rows.filter((r) => Date.parse(String(r[column])) >= Date.parse(value));
    else if (op === "in") rows = rows.filter((r) => value.slice(1, -1).replace(/"/g, "").split(",").includes(String(r[column])));
    else throw new Error(`the stand-in does not know "${condition}"`);
  }
  const select = url.searchParams.get("select") ?? "*";
  const from = Number(url.searchParams.get("offset") ?? 0);
  const page = rows.slice(from, from + Number(url.searchParams.get("limit") ?? 1000));
  asked.push({ table, select, rows: page });
  res.end(JSON.stringify(page.map((r) => Object.fromEntries(select.split(",").map((c) => [c, r[c] ?? null])))));
});

/* ---- "the next run": the module loaded afresh, with only its file to go by ---- */
let run = 0;
const nextRun = async () => {
  saveCopies();
  run++;
  const texts = (await import(`../src/lib/text-cache.ts?run=${run}`)) as typeof import("../src/lib/text-cache");
  const jury = (await import(`../src/lib/judge/run.ts?run=${run}`)) as typeof import("../src/lib/judge/run");
  return { ...texts, ...jury };
};

const hashOf = (text: string) => shortHash(normalize(text));
const uuid = (n: number) => `${n.toString(16).padStart(8, "0")}-0000-4000-8000-000000000000`;
const posting = (n: number, text: string | null, hash: string | null = hashOf(text ?? "")): Row => ({ id: uuid(n), source_id: "s", external_id: `x${n}`, text_hash: hash, description_text: text, is_active: true });
const refs = () => tables.jobs.map((r) => ({ id: String(r.id), text_hash: r.text_hash as string | null }));
const textsOf = (rows: Array<{ description_text: string | null }>) => rows.map((r) => r.description_text);

const folder = mkdtempSync(join(tmpdir(), "copies-"));
const file = (name: string) => join(folder, `cache-${name}.json`);
const edit = (name: string, change: (copy: any) => void) => {
  saveCopies();
  const copy = JSON.parse(readFileSync(file(name), "utf8"));
  change(copy);
  writeFileSync(file(name), JSON.stringify(copy));
};

async function texts(): Promise<void> {
  tables.jobs = [posting(1, "Monitor SIEM alerts."), posting(2, "Run the cloud platform."), posting(3, null)];
  let app = await nextRun();
  check("first run: every text is downloaded", [textsOf(await app.withTexts(refs())), downloaded("description_text")], [["Monitor SIEM alerts.", "Run the cloud platform.", null], 3]);
  check("the same run again: nothing is", [textsOf(await app.withTexts(refs())), downloaded("description_text")], [["Monitor SIEM alerts.", "Run the cloud platform.", null], 0]);
  app = await nextRun();
  check("the next run: nothing is, the empty posting included", [textsOf(await app.withTexts(refs())), downloaded("description_text")], [["Monitor SIEM alerts.", "Run the cloud platform.", null], 0]);

  tables.jobs[1] = posting(2, "Run the cloud platform and its firewalls.");
  tables.jobs.push(posting(4, "Write security policy."));
  app = await nextRun();
  check("an edited posting and a new one: only those two", [textsOf(await app.withTexts(refs())), downloaded("description_text")], [["Monitor SIEM alerts.", "Run the cloud platform and its firewalls.", null, "Write security policy."], 2]);

  // Longer than the 16,000 characters kept: first the whole posting's hash, then the stored part's.
  tables.jobs = [posting(5, "The stored part.", "hash-of-the-whole")];
  app = await nextRun();
  await app.withTexts(refs());
  downloaded("");
  tables.jobs[0].text_hash = hashOf("The stored part.");
  app = await nextRun();
  check("a long posting's two hashes name one text", [textsOf(await app.withTexts(refs())), downloaded("description_text")], [["The stored part."], 0]);

  tables.jobs = [posting(6, "No hash yet.", null), posting(12, "An empty hash.", "")];
  await app.withTexts(refs());
  app = await nextRun();
  downloaded("");
  check("a posting without a hash is never taken from the copy", [textsOf(await app.withTexts(refs())), downloaded("description_text")], [["No hash yet.", "An empty hash."], 2]);

  tables.jobs = [posting(7, "Still here."), posting(8, "Gone in a moment.")];
  const before = refs();
  tables.jobs.pop();
  check("a posting deleted meanwhile is left out, not passed on empty", textsOf(await app.withTexts(before)), ["Still here."]);

  tables.jobs = [posting(9, "Never seen.")];
  mode = "broken";
  check("a download that fails stops the run, it is not an empty text", await outcome(() => app.withTexts(refs())), "posting texts failed: something else is wrong");
  mode = "ok";

  tables.jobs = [posting(10, "Kept for two weeks.")];
  await app.withTexts(refs());
  downloaded("");
  edit("texts", (copy) => (copy.texts[uuid(10)][3] -= 13));
  app = await nextRun();
  await app.withTexts(refs());
  check("a text is good for 13 days", downloaded("description_text"), 0);
  edit("texts", (copy) => (copy.texts[uuid(10)][3] -= 8));
  app = await nextRun();
  await app.withTexts(refs());
  check("and downloaded again after three weeks", downloaded("description_text"), 1);

  saveCopies();
  writeFileSync(file("texts"), '{"v":1,"texts":{"00000');
  app = await nextRun();
  check("a damaged file: downloaded again", [textsOf(await app.withTexts(refs())), downloaded("description_text")], [["Kept for two weeks."], 1]);

  tables.jobs = Array.from({ length: 250 }, (_, i) => posting(100 + i, `Posting number ${i}.`));
  const many = await app.withTexts(refs());
  check("many at once: all of them, in the order asked, 100 a request", [many.length, many[249].description_text, asked.map((a) => a.rows.length)], [250, "Posting number 249.", [100, 100, 50]]);

  app = await nextRun();
  downloaded("");
  const stored = await app.storedTexts("s", ["x100", "x349", "unknown"]);
  check("a reader's look at stored texts uses the copy too", [[...stored.entries()], downloaded("description_text")], [[["x100", "Posting number 0."], ["x349", "Posting number 249."]], 0]);

  process.env.CACHE_DIR = file("texts"); // a file, so nothing can be written "inside" it
  tables.jobs = [posting(11, "No place to keep it.")];
  app = await nextRun();
  check("a disk that cannot be written never stops a run", textsOf(await app.withTexts(refs())), ["No place to keep it."]);
  check("and saving is quiet about it", await outcome(async () => saveCopies()), "ok");
  process.env.CACHE_DIR = folder;
}

async function board(): Promise<void> {
  tables.jobs = Array.from({ length: 30 }, (_, i) => posting(1000 + i, `Board posting ${i}. ${"Text. ".repeat(50)}`));
  asked = [];
  const first = await loadActiveRows();
  check("the board is read with its texts", [first.length, first[29].description_text?.startsWith("Board posting 29."), downloaded("description_text")], [30, true, 30]);
  const again = await loadActiveRows();
  const heavy = asked.filter((a) => a.table === "jobs" && a.select.includes("description_text")).length;
  check("read again: the same rows, and not one text downloaded", [JSON.stringify(again) === JSON.stringify(first), heavy], [true, 0]);
}

async function answers(): Promise<void> {
  let id = 0;
  const at = (minute: number) => new Date(Date.UTC(2026, 11, 1, 0, minute)).toISOString().replace("Z", "+00:00");
  const answer = (hash: string, provider: string, minute: number, scope = "cloud"): Row => ({ id: ++id, text_hash: hash, provider, model: "m", role: "juror", prompt_version: PROMPT_VERSION, created_at: at(minute), answer: { scope } });
  const who = (map: Map<string, Array<{ provider: string }>>) => [...map].map(([h, list]) => `${h}: ${list.map((s) => s.provider).join(" ")}`);

  tables.judgements = [];
  let app = await nextRun();
  check("no answers anywhere yet", who(await app.loadJudgements(["a", "b"])), []);
  tables.judgements.push(answer("a", "gemini", 10));
  app = await nextRun();
  check("the very first answer is noticed", who(await app.loadJudgements(["a", "b"])), ["a: gemini"]);

  tables.judgements.push(answer("a", "groq", 60), answer("b", "gemma", 61));
  app = await nextRun();
  check("new answers are added, oldest first", who(await app.loadJudgements(["a", "b"])), ["a: gemini groq", "b: gemma"]);
  app = await nextRun();
  downloaded("");
  check("seen twice is counted once", who(await app.loadJudgements(["a", "b"])), ["a: gemini groq", "b: gemma"]);
  check("only the last minutes are looked at again, not the whole table", downloaded("answer"), 2);

  // c was answered long before anyone on this machine asked about it.
  tables.judgements.push(answer("c", "gemini", 5), answer("c", "groq", 120));
  app = await nextRun();
  await app.loadJudgements(["a", "b"]);
  app = await nextRun();
  check("a text asked about for the first time: its old answers too", who(await app.loadJudgements(["a", "c"])), ["a: gemini groq", "c: gemini groq"]);

  tables.judgements.push(answer("a", "gemma", 118), answer("c", "gemma", 119));
  app = await nextRun();
  check("answers stored while the last look was going on, in their place by age", who(await app.loadJudgements(["a", "c"])), ["a: gemini groq gemma", "c: gemini gemma groq"]);

  tables.judgements.push(answer("d", "gemini", 200));
  app = await nextRun();
  mode = "broken";
  check("a download that fails stops the run", await outcome(() => app.loadJudgements(["a", "d"])), "judgements failed: something else is wrong");
  mode = "ok";
  app = await nextRun();
  check("and is not remembered as 'no answers'", who(await app.loadJudgements(["a", "d"])), ["a: gemini groq gemma", "d: gemini"]);

  (tables.judgements[0].answer as Row).scope = "neither";
  const scopeOfA = async () => (await app.loadJudgements(["a"])).get("a")?.[0].answer.scope;
  app = await nextRun();
  check("a replaced answer is not seen at once", await scopeOfA(), "cloud");
  edit("answers", (copy) => (copy.day -= 7));
  app = await nextRun();
  check("but within a week, when all are read again", await scopeOfA(), "neither");

  edit("answers", (copy) => (copy.prompt = "an older prompt"));
  app = await nextRun();
  downloaded("");
  await app.loadJudgements(["a"]);
  check("a new prompt starts over", downloaded("answer"), 3);
}

async function closed(): Promise<void> {
  check("a closed database, in plain words", /5 GB.*Nothing is lost.*opens again by itself/.test(databaseClosed(EGRESS) ?? ""), true);
  check("also inside another message", databaseClosed(`could not load rows: ${EGRESS}`), databaseClosed(EGRESS));
  check("another limit is named", databaseClosed(EGRESS.replace("exceed_egress_quota", "exceed_db_size_quota"))?.includes("exceed_db_size_quota"), true);
  check("any other error is not this", ["fetch failed", "", null, undefined].map(databaseClosed), [null, null, null, null]);

  check("an open database: go on", await outcome(assertDatabaseOpen), "ok");
  mode = "broken";
  check("another fault is left to the code that meets it", await outcome(assertDatabaseOpen), "ok");
  mode = "closed";
  const said = await outcome(assertDatabaseOpen);
  check("a closed one stops the run before it starts, and says where the date is", [said.startsWith("Supabase has closed the database"), said.includes("https://supabase.com/dashboard/org/_/billing")], [true, true]);
  mode = "ok";
}

server.listen(0, "127.0.0.1", async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "test";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test";
  process.env.CACHE_DIR = folder;
  try {
    await texts();
    await board();
    await answers();
    await closed();
  } catch (err) {
    failures++;
    console.log(err);
  }
  server.close();
  saveCopies();
  rmSync(folder, { recursive: true, force: true });
  console.log(`copies: ${total - failures}/${total} correct`);
  if (failures > 0) process.exit(1);
});
