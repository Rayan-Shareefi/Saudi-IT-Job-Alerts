/**
 * The meter on Supabase's free downloads (src/lib/meter.ts): what it counts,
 * when searches slow down and stop, the one email that says so, and what it
 * makes of a closed database. Against a local stand-in for Supabase; no email
 * leaves this machine.
 *
 *   npm run test:meter
 */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { supabaseAdmin } from "../src/lib/db";
import { billingMonth, databaseClosed, downloads, downloadsPause, flushMeter, FREQUENT_PASS, roomFor, whyClosed } from "../src/lib/meter";

let total = 0;
let failures = 0;
function check(name: string, got: unknown, want: unknown): void {
  total++;
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    failures++;
    console.log(`FAIL  ${name}\n      got  ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`);
  }
}

/* ---- the stand-in ---- */
type Row = Record<string, unknown>;
const rows = (n: number) => Array.from({ length: n }, (_, id) => ({ id, text: "x".repeat(1000) }));
/** What an answer with this many rows should count for: the rows and 1 KB of headers. */
const cost = (n: number) => JSON.stringify(rows(n)).length + 1000;
let written: Row[] = [];
let refuse = false;
let refused = 0;
/** What a closed database answers to everything. */
const EGRESS = "Service for this project is restricted due to the following violations: exceed_egress_quota. The project owner must upgrade their plan or remove spend caps to restore service.";
let shut: string | null = null;
let used = 0;
let auditLog: Array<{ action: string; at: string }> = [];
let mailAllowance = 0;
/** What the test pretends the time is, for the rows the stand-in stamps itself. */
let clock = new Date();
const server = createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  const table = url.pathname.split("/").pop();
  let body = "";
  req.on("data", (d) => (body += d));
  req.on("end", () => {
    const answer = (status: number, value?: unknown) => {
      res.writeHead(status, { "content-type": "application/json", "x-kept": "yes" });
      res.end(value === undefined ? undefined : JSON.stringify(value));
    };
    if (shut) return answer(402, { message: shut });
    const sent = body ? (JSON.parse(body) as Row) : {};
    if (table === "bump_usage") {
      if (sent.p_provider !== "supabase") {
        mailAllowance++;
        return answer(200, true);
      }
      if (refuse) {
        refused++;
        return answer(402, { message: "exceed_egress_quota" });
      }
      written.push(sent);
      return answer(200, true);
    }
    if (table === "api_usage") return answer(200, used ? [{ tokens: used }] : []);
    if (table === "audit_log") {
      if (req.method === "POST") {
        auditLog.push({ action: String(sent.action), at: clock.toISOString() });
        return answer(201);
      }
      const action = url.searchParams.get("action")?.slice(3);
      const since = url.searchParams.get("at")?.slice(4) ?? "";
      return answer(200, auditLog.filter((a) => a.action === action && a.at >= since));
    }
    if (table === "nothing") return answer(204);
    if (table === "broken") return answer(400, { message: "something is wrong" });
    return answer(200, rows(Number(url.searchParams.get("limit") ?? 1)));
  });
});

/* ---- the mailbox ---- */
let mail: Array<{ subject: string; text: string }> = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  if (!String(input).startsWith("https://api.resend.com")) return realFetch(input, init);
  mail.push(JSON.parse(String(init?.body)));
  return Response.json({ id: "00000000-0000-0000-0000-000000000000" });
};

function months(): void {
  const month = (iso: string, day?: number) => {
    const { from, until } = billingMonth(new Date(iso), day);
    return `${from} ${until}`;
  };
  check("the 31st: December's last day begins a month", month("2026-12-31T00:00:00Z", 31), "2026-12-31 2027-01-31");
  check("the day before still belongs to the last one", month("2026-12-30T23:59:59Z", 31), "2026-11-30 2026-12-31");
  check("a short month begins it on its own last day", month("2027-02-28T10:00:00Z", 31), "2027-02-28 2027-03-31");
  check("in between", month("2027-02-10T10:00:00Z", 31), "2027-01-31 2027-02-28");
  check("a leap year", month("2028-03-15T10:00:00Z", 31), "2028-02-29 2028-03-31");
  check("the 1st", month("2027-01-01T00:00:00Z", 1), "2027-01-01 2027-02-01");
  check("the 15th, over the new year", month("2027-01-03T00:00:00Z", 15), "2026-12-15 2027-01-15");
  check("the project's own day unless told otherwise", month("2027-01-03T00:00:00Z"), "2026-12-31 2027-01-31");
}

function rooms(): void {
  check("nothing used", roomFor(0, 5000, 0), "free");
  check("an even pace", roomFor(2500, 5000, 0.5), "free");
  check("the usual use of the app, at the end", roomFor(1000, 5000, 1), "free");
  check("a heavy first day is let through", roomFor(700, 5000, 0.01), "free");
  check("well ahead of the month", roomFor(3300, 5000, 0.5), "tight");
  check("ahead on the first day", roomFor(900, 5000, 0.01), "tight");
  check("nine tenths used, early", roomFor(4500, 5000, 0.4), "stop");
  check("nine tenths used on the last day", roomFor(4500, 5000, 0.99), "stop");
  check("no limit set (a paid plan)", roomFor(90_000, 0, 0.1), "free");
}

async function counting(): Promise<void> {
  const db = supabaseAdmin();
  const { data } = await db.from("jobs").select("*").limit(3);
  check("the answer arrives whole", (data ?? []).map((r) => String(r.text).length), [1000, 1000, 1000]);
  check("nothing is sent for a small answer", written.length, 0);
  await flushMeter();
  check("its size and its headers are counted", written.map((w) => [w.p_provider, w.p_requests, w.p_tokens]), [["supabase", 1, cost(3)]]);
  check("under the billing month", written[0]?.p_period, billingMonth().from);
  check("without a limit of its own: it counts, it does not refuse", [written[0]?.p_cap_requests, written[0]?.p_cap_tokens], [0, 0]);
  await flushMeter();
  check("nothing new, nothing sent", written.length, 1);

  written = [];
  const nothing = await db.from("nothing").select("*");
  const broken = await db.from("broken").select("*");
  const head = await db.from("jobs").select("*", { head: true });
  check("an empty answer", [nothing.status, nothing.error], [204, null]);
  check("an error keeps its status and words", [broken.status, broken.error?.message], [400, "something is wrong"]);
  check("a look at the headers only", [head.status, head.data], [200, null]);
  await flushMeter();
  check("all three counted", written[0]?.p_requests, 3);

  written = [];
  await db.from("jobs").select("*").limit(300);
  await new Promise((r) => setTimeout(r, 100));
  check("a large answer is written down at once", written.map((w) => w.p_tokens), [cost(300)]);

  // The database is closed while a script ends: the count must not be lost.
  written = [];
  refuse = true;
  await db.from("jobs").select("*").limit(1);
  await flushMeter();
  await db.from("jobs").select("*").limit(300);
  await new Promise((r) => setTimeout(r, 100));
  refuse = false;
  check("refused: nothing written, and not asked again at once", [written.length, refused], [0, 1]);
  await flushMeter();
  check("kept for later, all of it", written.map((w) => [w.p_requests, w.p_tokens]), [[2, cost(1) + cost(300)]]);
}

async function pausing(): Promise<void> {
  const at = (iso: string, mb: number) => {
    clock = new Date(iso);
    used = mb * 1_000_000;
    return downloadsPause(clock);
  };
  const on = (workflow: string | null) => {
    process.env.GITHUB_EVENT_NAME = workflow ? "schedule" : "";
    process.env.GITHUB_WORKFLOW = workflow ?? "";
  };

  on(FREQUENT_PASS);
  check("on pace: go ahead", await at("2027-01-05T00:20:00Z", 800), null);
  check("and no email", mail.length, 0);
  check("the website's figure", await downloads(clock), { usedMb: 800, capMb: 5000, from: "2026-12-31", until: "2027-01-31", room: "free" });

  check("ahead: GitHub's four-hourly pass waits", /^Left out: 2,500 of the 5,000 MB a month .* once a day/.test((await at("2027-01-06T00:20:00Z", 2500)) ?? ""), true);
  check("except for one pass a day", await at("2027-01-07T04:20:00Z", 2500), null);
  check("also when GitHub starts it late", await at("2027-01-08T07:50:00Z", 2500), null);
  check("the next one waits again", (await at("2027-01-09T08:20:00Z", 2500)) !== null, true);
  on("Company sites (nightly)");
  check("the nightly pass runs", await at("2027-01-10T22:40:00Z", 2900), null);
  on(null);
  check("so does the laptop, at its own slower pace", await at("2027-01-11T12:00:00Z", 2900), null);
  check("nothing to do about it, so no email", mail.length, 0);

  process.env.RESEND_API_KEY = "";
  await at("2027-01-20T10:00:00Z", 4600);
  check("a machine without the email key uses none of the day's emails", [mail.length, mailAllowance], [0, 0]);
  process.env.RESEND_API_KEY = "test";
  check("nearly used up: everything waits", await at("2027-01-20T12:00:00Z", 4600), "Paused until 31 January: 4,600 of the 5,000 MB a month that Supabase's free plan lets the app download are used, and the rest keeps the website open.");
  on(FREQUENT_PASS);
  check("the daily pass too", (await at("2027-01-21T04:20:00Z", 4600)) !== null, true);
  check("one email about it", mail.map((m) => m.subject), ["Saudi Job Alert: searches are paused until 31 January"]);
  check("which says what happens now", /4,600 of the 5,000 MB.*searches wait until 31 January.*website stays open.*starts again by itself/.test(mail[0]?.text ?? ""), true);

  mail = [];
  check("a new month, a new start", await at("2027-01-31T04:20:00Z", 0), null);
  await at("2027-02-20T00:20:00Z", 4600);
  check("and a new email if it happens again", mail.length, 1);
}

async function closing(): Promise<void> {
  check("its words, inside another message", databaseClosed(`could not load rows: ${EGRESS}`), databaseClosed(EGRESS));
  check("another limit is named", databaseClosed(EGRESS.replace("exceed_egress_quota", "exceed_db_size_quota"))?.includes("exceed_db_size_quota"), true);
  check("any other error is not this", ["fetch failed", "", null, undefined].map((e) => databaseClosed(e)), [null, null, null, null]);
  const when = (iso: string) => databaseClosed(EGRESS, new Date(iso))?.match(/on \d+ \w+|any hour now/)?.[0];
  check("it says when: the day, or soon once that has come", ["2026-12-28T12:00:00Z", "2026-12-31T06:00:00Z", "2027-01-05T06:00:00Z"].map(when), ["on 31 December", "any hour now", "on 31 January"]);

  mail = [];
  used = 0;
  const day = new Date("2027-02-21T00:20:00Z");
  check("an open database: go on", [await downloadsPause(day), whyClosed()], [null, null]);
  shut = EGRESS;
  // The same moment: a search goes by a fresh look, not by the figure the website remembers.
  const reason = await downloadsPause(day);
  check("a closed one: everything waits, and says why", /5 GB.*Nothing is lost.*opens again by itself.*searches wait until then/.test(reason ?? ""), true);
  check("the website can tell", (await downloads(day)).room, "closed");
  await supabaseAdmin().from("jobs").select("*", { head: true });
  check("a refusal without words does not change the reason", whyClosed(), reason);
  check("no email: it would come with every look", mail.length, 0);
  shut = null;
  check("open again: it goes on at the next look", [await downloadsPause(day), whyClosed()], [null, null]);
}

async function main(): Promise<void> {
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  process.env.NEXT_PUBLIC_SUPABASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test";
  process.env.RESEND_API_KEY = "test";
  process.env.DIGEST_TO = "nobody@example.com";
  process.env.BUDGET_SUPABASE_MB = "";
  process.env.SUPABASE_BILLING_DAY = "";
  months();
  rooms();
  await counting();
  await pausing();
  await closing();
  server.close();
  console.log(`\nmeter: ${total - failures}/${total} passed`);
  if (failures > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
