import { NextResponse } from "next/server";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { isAuthorised, writeSecret } from "@/lib/auth";
import { dispatchWorkflow, latestRun, latestRunBy, markStalled, queueRun, type RunScope } from "@/lib/runs";
import { copiedAt } from "@/lib/board-cache";
import { usage } from "@/lib/budget";
import { supabaseRead } from "@/lib/db";
import { dayName, downloads, downloadsPause } from "@/lib/meter";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * "Search for new jobs" and "Search by API".
 *
 * A run takes minutes to hours and opens hundreds of sites with a real browser,
 * which no web request can host - least of all on Vercel. So the button only
 * queues a run (a row in ingest_runs) and hands it to a machine that can do it:
 *
 *   1. GitHub Actions, dispatched here when GH_DISPATCH_TOKEN is set (Vercel);
 *   2. the laptop worker, which picks up queued runs every few minutes;
 *   3. in local dev, a detached child process started right here.
 *
 * Whichever machine runs it writes progress to the row, and GET reads the row,
 * so the progress survives reloads and works from any device.
 */

/** The platforms, by when each was last read - by whichever machine read it. */
const PLATFORMS: Array<[string, string]> = [
  ["linkedin-riyadh", "LinkedIn jobs"],
  ["linkedin-companies", "LinkedIn company pages"],
  ["telegram-channels", "Telegram"],
  ["sabbar-riyadh", "Sabbar"],
  ["workable-riyadh", "Workable"],
  ["jsearch-riyadh", "JSearch (Indeed, Bayt, Glassdoor…)"],
  ["serpapi-companies", "Google Jobs (SerpApi)"],
  ["jooble-riyadh", "Jooble"],
  ["careerjet-riyadh", "Careerjet"],
];

async function platforms(): Promise<Array<{ label: string; lastRunAt: string | null; kept: number; problem: string | null }>> {
  const { data } = await supabaseRead()
    .from("source_health")
    .select("source_id,last_run_at,kept,ok,error")
    .in("source_id", PLATFORMS.map(([id]) => id));
  const byId = new Map((data ?? []).map((r) => [String(r.source_id), r]));
  return PLATFORMS.map(([id, label]) => {
    const r = byId.get(id);
    // A skip or a partial run is the rules working, not a problem to show -
    // except a missing key: that platform reads nothing until it is set.
    const missingKey = r && /\bmissing\b/i.test(String(r.error ?? ""));
    const problem = r && (!r.ok || missingKey) ? String(r.error ?? "failed").slice(0, 120) : null;
    return { label, lastRunAt: (r?.last_run_at as string) ?? null, kept: Number(r?.kept ?? 0), problem };
  });
}

export async function GET() {
  try {
    // Housekeeping needs the service key; reading progress does not.
    await markStalled().catch(() => {});
    const [company, api, jsearch, platformList, laptopRun, used, copied] = await Promise.all([
      latestRun("company"),
      latestRun("api"),
      usage("jsearch"),
      platforms().catch(() => []),
      latestRunBy("laptop").catch(() => null),
      downloads(),
      // Not looked at is not the same as not there.
      copiedAt().catch(() => undefined),
    ]);
    // Which code the laptop ran last, against what this site was built from
    // (Vercel deploys every push to main): a copied folder ran old code for
    // days without anyone being able to tell (2026-10-21).
    // The heartbeat (worker_status) says whether it is on at all, and what it is doing.
    const { data: hb } = await supabaseRead().from("worker_status").select("seen_at,version,state,busy_until").eq("id", "laptop").maybeSingle();
    const laptop =
      laptopRun || hb
        ? {
            version: hb?.version ?? laptopRun?.code_version ?? null,
            at: laptopRun ? (laptopRun.started_at ?? laptopRun.requested_at) : null,
            seenAt: (hb?.seen_at as string) ?? null,
            busyUntil: (hb?.busy_until as string) ?? null,
            state: (hb?.state as string) ?? null,
          }
        : null;
    const latest = process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? null;
    return NextResponse.json({ ok: true, runs: { company, api }, jsearch: { used: jsearch.requests, cap: jsearch.cap.requests }, downloads: { ...used, until: dayName(used.until) }, copiedAt: copied, platforms: platformList, laptop, latest });
  } catch (err) {
    return NextResponse.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}

export async function POST(req: Request) {
  if (!writeSecret()) {
    return NextResponse.json({ ok: false, error: "Not configured on the server: set REMOVAL_SECRET or CRON_SECRET." }, { status: 503 });
  }
  if (!isAuthorised(req)) return NextResponse.json({ ok: false, error: "That key was not accepted." }, { status: 401 });

  let scope: RunScope = "company";
  let withJsearch = false;
  try {
    const body = (await req.json()) as { scope?: string; jsearch?: boolean };
    if (body.scope === "api") scope = "api";
    withJsearch = body.jsearch === true;
  } catch {
    /* no body: company boards, the safe default */
  }

  const pause = await downloadsPause();
  if (pause) return NextResponse.json({ ok: false, error: pause }, { status: 503 });

  const { run, existing } = await queueRun(scope, withJsearch ? "button+jsearch" : "button");
  if (existing) return NextResponse.json({ ok: true, run, existing: true, message: "Already running - following it." });

  // 1. GitHub Actions.
  const dispatched = await dispatchWorkflow(run);
  if (dispatched.ok) return NextResponse.json({ ok: true, run, where: "github" });

  // 3. Local dev: start it here, detached, so it outlives this request.
  if (!process.env.VERCEL) {
    const cli = join(process.cwd(), "node_modules", "tsx", "dist", "cli.mjs");
    if (existsSync(cli)) {
      const args = [cli, "scripts/ingest.ts", "--run-id", run.id, "--scope", scope];
      if (withJsearch) args.push("--with-jsearch");
      const child = spawn(process.execPath, args, { cwd: process.cwd(), detached: true, stdio: "ignore", windowsHide: true });
      child.unref();
      return NextResponse.json({ ok: true, run, where: "this computer" });
    }
  }

  // 2. Otherwise the laptop worker will pick it up.
  return NextResponse.json({
    ok: true,
    run,
    where: "queue",
    message: `Queued. The laptop will start it within a few minutes (${dispatched.why}).`,
  });
}
