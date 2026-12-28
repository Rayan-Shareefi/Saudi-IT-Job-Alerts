import { Suspense } from "react";
import { Board } from "@/components/Board";
import { BoardTabs } from "@/components/BoardTabs";
import { SiteReport } from "@/components/SiteReport";
import { RefreshButton } from "@/components/RefreshButton";
import { ResumeMatch } from "@/components/ResumeMatch";
import { ApplyByEmail } from "@/components/ApplyByEmail";
import { FailingSources } from "@/components/FailingSources";
import { HumanIntervene } from "@/components/HumanIntervene";
import { UrlCheck } from "@/components/UrlCheck";
import { CopyNotice, SetupNotice } from "@/components/SetupNotice";
import { isConfigured, openUrlFindings, urlDecisions, urlCheckProgress } from "@/lib/db";
import { BOARD_TABS, type BoardJob, type BoardTab } from "@/lib/board";
import { keptCopy, keptFixes, keptHealth, keptReports, loadBoard, tabCounts } from "@/lib/board-cache";
import { copiedCounts, copiedTab } from "@/lib/board-copy";
import { COMPANIES } from "@/lib/sources/companies";
import { disabledSources, readNothing, withOverrides, type FixPage, type FixRow } from "@/lib/source-fix";
import { dynamicSources, enabledSources, sourceById } from "@/lib/sources/registry";
import { WaitingFixes } from "@/components/SourceFixer";
import coverage from "../../data/coverage.json";

/** Fixes waiting for the user that no card on the page shows. */
function orphans(fixes: Record<string, FixRow>, page: FixPage, shown: Iterable<string | null | undefined>): FixRow[] {
  const on = new Set(shown);
  const unique = [...new Map(Object.values(fixes).map((f) => [f.id, f])).values()];
  return unique.filter((f) => f.page === page && f.status === "needs_you" && f.company !== "*" && !on.has(f.company));
}

export const dynamic = "force-dynamic";
export const revalidate = 0;

type SearchParams = Record<string, string | string[] | undefined>;

function one(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

function Stat({ value, label, accent }: { value: number | string; label: string; accent?: boolean }) {
  return (
    <div className="surface px-3 py-2.5 text-center sm:px-4 sm:py-3" style={{ borderRadius: "var(--radius)", boxShadow: "var(--shadow-sm)" }}>
      <div className="nums text-lg font-bold leading-none sm:text-2xl" style={{ color: accent ? "var(--accent)" : "var(--ink)", letterSpacing: "-0.02em" }}>
        {value}
      </div>
      <div className="mt-1 text-[10px] font-medium uppercase leading-tight tracking-wide sm:text-[11px]" style={{ color: "var(--ink-3)" }}>
        {label}
      </div>
    </div>
  );
}

async function Results({ searchParams }: { searchParams: SearchParams }) {
  // ?tab= is the board; the old ?view= links (email, human, urls, failing) still work.
  const tab = one(searchParams.tab) ?? one(searchParams.view) ?? "all";
  let counts: Record<BoardTab, number>;
  try {
    counts = await tabCounts();
  } catch (err) {
    // Supabase has closed the database (tabCounts lets no other error through).
    return PausedBoard({ tab, reason: err instanceof Error ? err.message : String(err) });
  }
  const isBoard = (BOARD_TABS as readonly string[]).includes(tab);

  return (
    <>
      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
        <Stat value={counts.all} label="Verified jobs" accent />
        <Stat value={counts.saved} label="Saved" />
        <Stat value={counts.unclassified} label="Waiting for the jury" />
        <Stat value={counts.review} label="Your call" />
      </div>

      <RefreshButton />

      <ResumeMatch />

      <BoardTabs active={tab} counts={counts} />

      {tab === "email" ? (
        <ApplyByEmail />
      ) : tab === "failing" ? (
        <FailingSourcesBoundary />
      ) : tab === "human" ? (
        <HumanInterveneBoundary />
      ) : tab === "sites" ? (
        <SiteReportBoundary />
      ) : tab === "urls" ? (
        <UrlCheckBoundary />
      ) : (
        <BoardBoundary tab={isBoard ? (tab as BoardTab) : "all"} />
      )}
    </>
  );
}

/** The database is closed: the board as last copied, to look at only. */
async function PausedBoard({ tab, reason }: { tab: string; reason: string }) {
  const copy = await keptCopy();
  const counts = copiedCounts(copy);
  // These two need no database.
  const page = tab === "email" ? <ApplyByEmail /> : tab === "human" ? <HumanInterveneBoundary /> : null;
  const pages = ["human", "email"];
  // Nothing left in a copy that is too old.
  if (!counts.all) {
    return (
      <>
        <SetupNotice error={reason} />
        <BoardTabs active={tab} counts={{}} only={pages} />
        {page}
      </>
    );
  }
  return (
    <>
      <CopyNotice reason={reason} at={copy.at} note={copy.note} />
      <BoardTabs active={tab} counts={counts} only={[...Object.keys(counts), ...pages]} />
      {page ??
        (tab in counts ? (
          <Board jobs={copiedTab(copy, tab as BoardTab)} tab={tab} readOnly />
        ) : (
          <p className="surface px-6 py-12 text-center text-[13px]" style={{ borderRadius: "var(--radius-lg)", color: "var(--ink-2)" }}>
            This tab is not in the copy. It is back when the database opens.
          </p>
        ))}
    </>
  );
}

async function BoardBoundary({ tab }: { tab: BoardTab }) {
  let jobs: BoardJob[];
  try {
    jobs = await loadBoard(tab);
  } catch (err) {
    // ResultsBoundary cannot catch this: it has already returned by now, and
    // the visitor got an empty page.
    return <SetupNotice error={err instanceof Error ? err.message : String(err)} />;
  }
  return (
    <>
      <TabNote tab={tab} />
      <Board jobs={jobs} tab={tab} />
    </>
  );
}

async function SiteReportBoundary() {
  const [rows, fixes] = await Promise.all([keptReports().catch(() => []), keptFixes()]);
  return (
    <>
      <WaitingFixes page="sites" fixes={orphans(fixes, "sites", rows.filter((r) => r.verdict !== "email-only").map((r) => r.company))} />
      <SiteReport rows={rows} fixes={fixes} />
    </>
  );
}

async function HumanInterveneBoundary() {
  const fixes = await keptFixes();
  const shown = (coverage as { rows: Array<{ company: string; needsHuman: boolean; verdict: string }> }).rows.filter((r) => r.needsHuman && r.verdict !== "email-only").map((r) => r.company);
  return (
    <>
      <WaitingFixes page="human" fixes={orphans(fixes, "human", shown)} />
      <HumanIntervene fixes={fixes} />
    </>
  );
}

/** One line under the tabs saying what this tab is, in plain words. */
function TabNote({ tab }: { tab: BoardTab }) {
  const notes: Partial<Record<BoardTab, string>> = {
    unclassified:
      "Full postings the AI jury has not read yet. The laptop reads them every two hours; each one then moves to All jobs or Hidden. Nothing uncertain stays here.",
    review:
      "Technology internships outside cyber / cloud. You asked to judge these yourself: Keep moves one to All jobs, Hide removes it. Security-guard work is never here.",
    saudi: "Verified cyber / cloud roles in Saudi Arabia whose posting does not say the city. Not in All jobs, which is Riyadh only.",
    senior: "Roles that state 5 or more years, or have a senior title (Senior, Lead, Principal, Manager, Head, Director...) with no years stated. Kept out of All jobs.",
    hidden: "Out of scope, too old, not in Saudi Arabia, not a job, or not proven (the models disagreed or could not tell), each with its reason. Keep brings one back. Co-op jobs are left out of every tab, this one too.",
    saved: "Everything you saved or applied to. Nothing here is removed automatically, even after the posting closes.",
    linkedin: "LinkedIn job listings and company hiring posts.",
    boards: "Seen on JSearch (Indeed, Bayt, Glassdoor and others), Sabbar, Workable, Telegram channels, Careerjet or Jooble. A job that is also on the employer's own site or LinkedIn shows in those tabs too.",
  };
  const note = notes[tab];
  if (!note) return null;
  return (
    <p className="mb-3 px-4 py-2.5 text-[12.5px] leading-relaxed" style={{ background: "var(--info-soft)", color: "var(--info-ink)", borderRadius: "var(--radius)" }}>
      {note}
    </p>
  );
}

async function UrlCheckBoundary() {
  const [findings, decisions, progress, fixes] = await Promise.all([
    openUrlFindings().catch(() => []),
    urlDecisions().catch(() => []),
    urlCheckProgress().catch(() => ({ checked: 0, open: 0 })),
    keptFixes(),
  ]);
  return (
    <>
      <WaitingFixes page="urls" fixes={orphans(fixes, "urls", findings.map((f) => f.company))} />
      <UrlCheck findings={findings} decisions={decisions} progress={progress} total={COMPANIES.length} fixes={fixes} />
    </>
  );
}

async function FailingSourcesBoundary() {
  const [fixes, disabled, dynamic] = await Promise.all([keptFixes(), disabledSources(), dynamicSources()]);
  // A source a fix replaced or switched off is no longer run, so its last
  // status stays "failing" for good: shown for three days with the fix, then gone.
  const gone = new Set([...disabled, ...dynamic.flatMap((d) => d.replaces ?? [])]);
  const recentFix = new Set(
    Object.values(fixes)
      .filter((f) => f.page === "failing" && f.sourceId && Date.now() - new Date(f.checkedAt ?? f.createdAt).getTime() < 3 * 86_400_000)
      .map((f) => f.sourceId as string),
  );
  try {
    const health = await keptHealth();
    const live = new Set(withOverrides(enabledSources({ includeBrowser: true }), dynamic, disabled).map((s) => s.id));
    const rows = health.filter((h) => !h.ok && (!gone.has(h.sourceId) || recentFix.has(h.sourceId)));
    const empty = health.filter((h) => readNothing(h, live) || (recentFix.has(h.sourceId) && h.ok && h.fetched === 0));
    const shown = [...rows, ...empty].map((h) => sourceById(h.sourceId)?.company ?? h.label);
    return (
      <>
        <WaitingFixes page="failing" fixes={orphans(fixes, "failing", shown)} />
        <FailingSources rows={rows} empty={empty} fixes={fixes} />
      </>
    );
  } catch {
    return <FailingSources rows={[]} fixes={fixes} />;
  }
}

function LoadingSkeleton() {
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true" aria-label="Loading roles">
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} className="surface h-40 animate-pulse" style={{ borderRadius: "var(--radius-lg)" }} />
      ))}
    </div>
  );
}

export default async function HomePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  if (!isConfigured()) return <SetupNotice />;
  return (
    <Suspense fallback={<LoadingSkeleton />}>
      <ResultsBoundary searchParams={params} />
    </Suspense>
  );
}

async function ResultsBoundary({ searchParams }: { searchParams: SearchParams }) {
  try {
    return await Results({ searchParams });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return <SetupNotice error={message} />;
  }
}
