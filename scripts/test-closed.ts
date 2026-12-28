/**
 * When Supabase has closed the database (HTTP 402), everything waits quietly
 * until it opens. GitHub emails the owner about every run that fails, and from
 * 2026-12-26 every run did: five emails a day.
 *
 * Every command the workflows run is started here against a closed stand-in,
 * and so is the laptop worker. Each must end well, say why, and ask nobody
 * else for anything. Nothing leaves this machine.
 *
 *   npm run test:closed
 */
import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ADAPTERS } from "../src/lib/adapters";
import { sendSystemAlert } from "../src/lib/alerts";
import { reserve } from "../src/lib/budget";
import { mapLimit } from "../src/lib/http";
import { runIngest } from "../src/lib/ingest";
import type { SourceDefinition } from "../src/lib/types";

let total = 0;
let failures = 0;
function check(name: string, got: unknown, want: unknown): void {
  total++;
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    failures++;
    console.log(`FAIL  ${name}\n      got  ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`);
  }
}

/* ---- the stand-in: open for so many answers, then closed ---- */
const EGRESS = "Service for this project is restricted due to the following violations: exceed_egress_quota. The project owner must upgrade their plan or remove spend caps to restore service.";
const CLOSED = /Supabase has closed the database/;
let openFor = 0;
let otherFault = false;
const server = createServer((req, res) => {
  req.resume().on("end", () => {
    const status = otherFault ? 400 : openFor-- > 0 ? 200 : 402;
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(status === 200 ? [] : { message: status === 402 ? EGRESS : "something else is wrong" }));
  });
});

/* ---- the commands, as GitHub and the laptop start them ---- */
const ROOT = fileURLToPath(new URL("..", import.meta.url));
/** Without the project's own .env.local, so no real key and no real database is in reach. */
const folder = mkdtempSync(join(tmpdir(), "closed-"));
const LOADER = pathToFileURL(join(ROOT, "node_modules", "tsx", "dist", "loader.mjs")).href;
/** Any name looked up is written down and refused: the stand-in is an address, so it needs none. */
const OFFLINE = `data:text/javascript,${encodeURIComponent(`import dns from "node:dns";
dns.lookup = (host, options, done) => {
  console.log("ASKED " + host);
  (done ?? options)(Object.assign(new Error("no internet in this test"), { code: "ENOTFOUND" }));
};`)}`;

function start(script: string, args: string[], env: Record<string, string>): Promise<{ code: number | null; said: string }> {
  return new Promise((done) => {
    const child = spawn(process.execPath, ["--import", LOADER, "--import", OFFLINE, join(ROOT, "scripts", `${script}.ts`), ...args], {
      cwd: folder,
      env: { ...process.env, ...env },
      windowsHide: true,
    });
    let said = "";
    child.stdout.on("data", (d) => (said += d));
    child.stderr.on("data", (d) => (said += d));
    child.on("close", (code) => done({ code, said }));
  });
}
const asked = (said: string) => [...new Set([...said.matchAll(/^ASKED (\S+)/gm)].map((m) => m[1]))];

/** What the workflows' shell and expressions stand for. */
const VALUES: Record<string, string> = { RUN_ID: "11111111-1111-4111-8111-111111111111", SCOPE: "company", METERED: "--no-metered", COUNT: "1", DEADLINE: "30" };
/** Looks for employers' job boards once a month, and does without the database. */
const NEEDS_NO_DATABASE = ["discover-ats"];

function workflowCommands(): Array<{ workflow: string; script: string; args: string[] }> {
  const dir = join(ROOT, ".github", "workflows");
  return readdirSync(dir).flatMap((file) => {
    const text = readFileSync(join(dir, file), "utf8").replace(/\\\r?\n\s*/g, " ").replace(/\$\{\{.*?\}\}/g, "1");
    const workflow = text.match(/^name: (.*)/m)?.[1].trim() ?? file;
    return [...text.matchAll(/npx tsx scripts\/([\w-]+)\.ts(.*)/g)]
      .filter(([, script]) => !NEEDS_NO_DATABASE.includes(script))
      .map(([, script, rest]) => ({
        workflow,
        script,
        args: rest.replace(/\$(\w+)/g, (_, name) => VALUES[name] ?? name).replace(/"/g, "").trim().split(/\s+/).filter(Boolean),
      }));
  });
}

async function commands(): Promise<void> {
  const list = workflowCommands();
  check("the workflows' commands are found", list.length >= 12, true);
  await mapLimit(list, 6, async ({ workflow, script, args }) => {
    const { code, said } = await start(script, args, { GITHUB_ACTIONS: "true", GITHUB_EVENT_NAME: "schedule", GITHUB_WORKFLOW: workflow });
    const got = { code, saysWhy: /^::notice::Supabase has closed the database/m.test(said), error: /::error/.test(said), asked: asked(said) };
    check(`${workflow}: ${script} ${args.join(" ")}`, got, { code: 0, saysWhy: true, error: false, asked: [] });
  });

  check("the board's last copy is not replaced by an empty one", existsSync(join(folder, "board.bin")), false);

  const { code, said } = await start("local-worker", ["--once"], { GITHUB_ACTIONS: "" });
  const steps = said.match(/^\[[^\]]+\] > .*/gm) ?? [];
  check(
    "the laptop: no step is started, and it looks again",
    { code, saysWhy: CLOSED.test(said), steps, again: /searches are paused - looking again at/.test(said), asked: asked(said) },
    { code: 0, saysWhy: true, steps: [], again: true, asked: [] },
  );
  check("nor is a weekly check noted as done", Object.keys(JSON.parse(readFileSync(join(folder, "logs", "worker-state.json"), "utf8"))), ["lastCycleAt"]);
}

async function anotherFault(): Promise<void> {
  otherFault = true;
  const { code, said } = await start("reclassify", [], { GITHUB_ACTIONS: "true" });
  otherFault = false;
  check("any other fault still fails the run, and says what it was", [code, /::error::.*something else is wrong/.test(said)], [1, true]);
}

/* ---- closed in the middle of a search ---- */
async function halfway(): Promise<void> {
  let read = 0;
  ADAPTERS["test-board"] = async () => {
    read++;
    return [];
  };
  const boards = Array.from({ length: 60 }, (_, i): SourceDefinition => ({ id: `b${i}`, label: `Board ${i}`, kind: "ats", adapter: "test-board", handle: "x" }));
  const search = async (dryRun = false): Promise<[number, string]> => {
    read = 0;
    const ending = await runIngest(boards, { recordHealth: true, concurrency: 2, dryRun }).then(() => "ended well", (err: Error) => err.message);
    return [read, ending];
  };

  openFor = Infinity;
  check("an open database: every board is read", await search(), [60, "ended well"]);
  otherFault = true;
  check("a fault of another kind: too", await search(), [60, "ended well"]);
  otherFault = false;
  openFor = 20;
  const [boardsRead, ending] = await search();
  check("closed part-way: the other boards are not read", [boardsRead > 5 && boardsRead < 20, CLOSED.test(ending)], [true, true]);
  check("a dry run saves nothing, so it goes on", await search(true), [60, "ended well"]);
  delete ADAPTERS["test-board"];
}

/* ---- the internet as this process sees it ---- */
let mails = 0;
let github = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = String(input);
  if (url.startsWith("https://api.resend.com")) {
    mails++;
    return Response.json({ id: "00000000-0000-0000-0000-000000000000" });
  }
  if (url.startsWith("https://api.github.com")) {
    github++;
    return new Response(null, { status: 204 });
  }
  return realFetch(input, init);
};

async function quotasMailAndButton(): Promise<void> {
  const alert = async () => [await sendSystemAlert("linkedin", "LinkedIn needs you", "..."), mails];
  openFor = 0;
  check("no free quota is spent on what could not be saved", await reserve("jsearch"), false);
  check("no email when nobody can tell whether it was sent before", await alert(), [false, 0]);

  const { POST } = await import("../src/app/api/refresh/route");
  const answer = await POST(new Request("http://localhost/api/refresh", { method: "POST", headers: { "x-removal-secret": process.env.REMOVAL_SECRET ?? "" }, body: "{}" }));
  const { error } = (await answer.json()) as { error: string };
  check("the search button says why, and starts nothing", [answer.status, CLOSED.test(error), github], [503, true, 0]);

  otherFault = true;
  check("a fault of another kind: quotas are used as before", await reserve("jsearch"), true);
  check("but nobody can tell about the email either", await alert(), [false, 0]);
  otherFault = false;
}

server.listen(0, "127.0.0.1", async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "test";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test";
  process.env.RESEND_API_KEY = "test";
  process.env.DIGEST_TO = "nobody@example.com";
  process.env.LINKEDIN_ENABLED = "1";
  process.env.LINKEDIN_POSTS_ENABLED = "1";
  process.env.LINKEDIN_SEARCH_POSTS = "1";
  process.env.REMOVAL_SECRET = "a-secret-for-this-test";
  process.env.GH_DISPATCH_TOKEN = "test";
  process.env.GH_REPO = "test/test";
  mkdirSync(join(folder, "data"));
  for (const file of ["coverage.json", "discovered.json"]) copyFileSync(join(ROOT, "data", file), join(folder, "data", file));
  try {
    await commands();
    await anotherFault();
    await halfway();
    await quotasMailAndButton();
  } catch (err) {
    failures++;
    console.log(err);
  }
  server.close();
  rmSync(folder, { recursive: true, force: true });
  console.log(`closed: ${total - failures}/${total} correct`);
  if (failures > 0) process.exit(1);
});
