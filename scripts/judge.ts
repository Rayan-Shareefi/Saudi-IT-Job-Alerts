/**
 * Put every posting in its place (duplicates, then states), run the model jury
 * over the ones the rules could not settle, and place those again.
 *
 *   npm run judge                       # up to 60 postings, every configured model
 *   npm run judge -- --max 300          # more (the backlog)
 *   npm run judge -- --providers gemini,gemma
 *   npm run judge -- --deadline-min 40  # stop starting new postings after 40 min
 *   npm run judge -- --no-apply         # judge, but do not write duplicates or states
 *
 * Free models only, every call through the shared budget (src/lib/budget.ts).
 * Each posting text is read once per prompt version; re-runs cost nothing.
 */
import "./load-env";
import { isCloudSecurityTitle, judgeScope } from "../src/lib/scope";
import { rebuildDuplicates } from "../src/lib/dedupe";
import { recompute, recomputeStates, loadActiveRows, type Recomputed } from "../src/lib/review";
import { judgeOne, loadJudgements, recentExamples, votesFor, warmUp, AUDIT_SAMPLE, type JuryStats } from "../src/lib/judge/run";
import { jurors, seniors } from "../src/lib/judge/providers";
import { shortHash } from "../src/lib/company-key";
import { normalize } from "../src/lib/text";
import { mapLimit } from "../src/lib/http";
import { downloadsPause, whyClosed } from "../src/lib/meter";
import { detectExperience } from "../src/lib/experience";
import { endRun, notice } from "./end-run";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const has = (n: string) => process.argv.includes(`--${n}`);

async function main(): Promise<void> {
  const pause = await downloadsPause();
  if (pause) return notice(pause);

  const max = Number(arg("max") ?? 60);
  const deadlineMin = Number(arg("deadline-min") ?? 0);
  const deadline = deadlineMin > 0 ? Date.now() + deadlineMin * 60_000 : Infinity;
  const only = arg("providers")?.split(",").map((s) => s.trim());
  if (only) {
    // Restrict by blanking the others' availability for this process.
    for (const p of [...jurors(), ...seniors()]) if (!only.includes(p.id)) process.env[`DISABLE_${p.id.toUpperCase().replace(/-/g, "_")}`] = "1";
  }

  const ready = await warmUp();
  console.log(`jurors : ${ready.jurors.join(", ") || "none configured"}`);
  console.log(`senior : ${ready.seniors.join(", ") || "none configured"}\n`);

  /*
   * The postings are read once. The whole board is tidied from that read
   * before any model is asked - the laptop's searches leave it to this step -
   * and afterwards only what the models read is looked at again.
   */
  const rows = await loadActiveRows();
  const board = new Map<string, Recomputed>();
  if (!has("no-apply")) {
    await rebuildDuplicates({ rows, log: (s) => console.log(s) });
    for (const x of await recomputeStates({ rows, log: (s) => console.log(s) })) {
      board.set(x.row.id, x);
      // The queue below works from what the database now holds.
      if (x.changed) Object.assign(x.row, x.update);
    }
    console.log("");
  }
  for (const r of rows) r.text_hash = shortHash(normalize(r.description_text ?? ""));
  const judgements = await loadJudgements(rows.map((r) => r.text_hash ?? ""));

  /*
   * The queue: postings whose place on the board a reading could change.
   *
   * Decided in memory with the same arbiter the board uses, so quota is never
   * spent on a posting already hidden for its age, location or for not being
   * a job, nor on a duplicate copy (its primary is read instead). Rows the
   * rules settled decisively are read only as an audit sample, which is how
   * the rules' own error rate gets measured.
   *
   * Order: cloud security first (the job the owner is after), then
   * internships, then what the rules lean towards keeping, the unclear middle
   * and what they lean towards dropping - so a short run spends its quota
   * where it matters most.
   */
  const settledByOtherRules = new Set(["too_old", "stale", "closed", "not_riyadh", "not_a_job", "human", "coop"]);
  const queue = rows
    .filter((r) => r.human_override === null && !r.duplicate_of)
    .map((r) => {
      const stored = judgements.get(r.text_hash ?? "") ?? [];
      const decision = recompute(r, votesFor(r, stored)).decision;
      const scope = judgeScope(r.title, r.department, r.description_text, (r.text_quality ?? "none") as never, r.company);
      const exp = detectExperience(r.title, r.description_text ?? "");
      const audit = scope.confidence === "decisive" && Number.parseInt((r.text_hash ?? "0").slice(0, 4), 16) / 0xffff < AUDIT_SAMPLE;
      const open = decision.state === "unclassified" || decision.state === "needs_review";
      const worth = !settledByOtherRules.has(decision.hiddenReason ?? "") && (open || audit);
      const priority =
        (isCloudSecurityTitle(r.title) ? 0 : exp.source === "programme" ? 10 : 20) +
        (scope.verdict === "in" ? 0 : scope.verdict === "unclear" ? 1 : 2) +
        (scope.confidence === "decisive" ? 5 : 0);
      return { r, worth, audit, priority, stored };
    })
    .filter((x) => x.worth && x.stored.filter((s) => s.role === "juror").length < 2)
    .sort((a, b) => a.priority - b.priority);

  console.log(`${queue.length} posting(s) need a reading; judging up to ${max}\n`);

  const stats: JuryStats = { judged: 0, calls: 0, byProvider: {}, spent: [], unavailable: [], errors: [] };
  const spent = new Set<string>();
  for (const p of [...jurors(), ...seniors()]) if (process.env[`DISABLE_${p.id.toUpperCase().replace(/-/g, "_")}`]) spent.add(p.id);
  const examples = await recentExamples();

  // Two postings at a time: each model's own pacing (providers.ts) keeps the
  // per-minute limits, and the waiting on slow models overlaps.
  let stop = "";
  const read = new Set<string>();
  await mapLimit(queue.slice(0, max), Number(arg("concurrency") ?? 2), async ({ r, audit }) => {
    stop ||= whyClosed() ?? "";
    if (stop) return;
    if (Date.now() > deadline) {
      stop = "deadline reached";
      return;
    }
    if ([...jurors()].filter((p) => p.available() && !spent.has(p.id)).length === 0) {
      stop = "every juror is out of free quota for now";
      return;
    }
    const votes = await judgeOne(r, judgements.get(r.text_hash ?? "") ?? [], { stats, spent, examples, force: audit });
    read.add(r.text_hash ?? "");
    const summary = votes.map((v) => `${v.provider}:${v.scope ?? "-"}${v.hallucinated ? `(${v.hallucinated} bad quote)` : ""}`).join(" ");
    console.log(`  ${r.title.slice(0, 50).padEnd(50)} ${summary}`);
  });
  if (stop) console.log(stop);

  console.log(`\njudged ${stats.judged} posting(s) with ${stats.calls} model call(s)`);
  for (const [p, n] of Object.entries(stats.byProvider)) console.log(`  ${p.padEnd(14)} ${n}`);
  if (stats.spent.length) console.log(`out of free quota for now: ${stats.spent.join(", ")}`);
  if (stats.unavailable.length) console.log(`unavailable: ${stats.unavailable.join("; ")}`);
  if (stats.errors.length) {
    // Grouped: nine identical "HTTP 500" lines say less than "9x HTTP 500".
    const groups = new Map<string, { n: number; example: string }>();
    for (const e of stats.errors) {
      const key = e.replace(/ for ".*$/, "");
      const g = groups.get(key) ?? { n: 0, example: e };
      g.n++;
      groups.set(key, g);
    }
    console.log(`model errors (${stats.errors.length}) - one model failing on one posting; the other models still read it:`);
    for (const [key, g] of [...groups].sort((a, b) => b[1].n - a[1].n).slice(0, 8)) {
      console.log(`  ${String(g.n).padStart(3)}x ${g.n > 1 && key !== g.example ? `${key} - e.g. ${g.example.slice(key.length).trim()}` : g.example}`);
    }
  }

  if (!has("no-apply")) {
    // Read again, not taken from memory: a Keep or Hide clicked while the
    // models were working must win.
    const ids = rows.filter((r) => read.has(r.text_hash ?? "")).map((r) => r.id);
    if (ids.length) for (const x of await recomputeStates({ ids, log: (s) => console.log(s) })) board.set(x.row.id, x);
    const counts: Record<string, number> = {};
    for (const x of board.values()) {
      const k = x.decision.state === "hidden" ? `hidden:${x.decision.hiddenReason}` : x.decision.state;
      counts[k] = (counts[k] ?? 0) + 1;
    }
    console.log("\nboard now:");
    for (const [k, n] of Object.entries(counts).sort((a, b) => b[1] - a[1])) console.log(`  ${k.padEnd(28)} ${n}`);
  }
}

main().catch(endRun);
