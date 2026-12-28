import { Resend } from "resend";
import { reserve } from "./budget";
import { fetchAllRows, supabaseAdmin } from "./db";
import { resolveSender } from "./digest";
import { envStr } from "./env";

/**
 * Instant emails, for what cannot wait for the 3-day digest.
 *
 *  - Time-sensitive vacancies: an application form (Google Forms and the
 *    like - one-off intakes that close without notice) or a deadline within
 *    7 days.
 *  - System alerts: LinkedIn needs a manual sign-in, a free model was replaced,
 *    searches are paused until the free downloads begin again.
 *
 * Free-quota maths (Resend free: 100/day, 3,000/month, pauses rather than
 * bills at the limit): alerts are batched into at most one email per worker
 * cycle and hard-capped at 20 a day; system alerts at 2 a day. Worst case
 * 22 + 1 digest = 23/day and ~700/month - well inside the free plan.
 */

function recipient(): { apiKey: string; to: string[] } | null {
  const apiKey = envStr("RESEND_API_KEY");
  const to = envStr("DIGEST_TO");
  if (!apiKey || !to) return null;
  return { apiKey, to: to.split(",").map((s) => s.trim()).filter(Boolean) };
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

async function send(subject: string, html: string, text: string): Promise<boolean> {
  const r = recipient();
  if (!r) return false;
  const { from } = resolveSender();
  const { error } = await new Resend(r.apiKey).emails.send({ from, to: r.to, subject, html, text });
  if (error) {
    console.warn(`[alerts] Resend refused: ${error.message}`);
    return false;
  }
  return true;
}

/** "LinkedIn needs you" and similar. At most 2 a day, and never the same message twice in a day - or since `since`, a date. */
export async function sendSystemAlert(key: string, subject: string, body: string, since = new Date().toISOString().slice(0, 10)): Promise<boolean> {
  // GitHub's nightly and JSearch runs have no email key: leave the day's allowance to a machine that can send.
  if (!recipient()) return false;
  const db = supabaseAdmin();
  const { data, error } = await db.from("audit_log").select("id").eq("action", `system-alert:${key}`).gte("at", `${since}T00:00:00Z`).limit(1);
  // Not known whether it was sent before: better none than the same one every two hours.
  if (error || data.length > 0) return false;
  if (!(await reserve("resend-system"))) return false;
  const ok = await send(`Saudi Job Alert: ${subject}`, `<p style="font-family:sans-serif;font-size:14px">${esc(body)}</p>`, body);
  if (ok) await db.from("audit_log").insert({ actor: "system", action: `system-alert:${key}`, detail: { subject } });
  return ok;
}

/**
 * The weekly accuracy check's findings (scripts/accuracy-check.ts): jobs on
 * the board that a fresh reading says may not belong there. One email a
 * week at most, from the system-alert allowance.
 */
export async function sendAccuracyReport(checked: number, flagged: Array<{ title: string; company: string; url: string; why: string }>): Promise<boolean> {
  if (flagged.length === 0) return false;
  if (!(await reserve("resend-system"))) return false;
  const board = envStr("APP_URL");
  const intro = `The weekly check re-read ${checked} jobs on the board with the strongest free AI model. ${flagged.length} may not belong there - each has a "Double-check" badge on the board. Keep or Hide decides it for good; nothing was hidden by itself.`;
  const html =
    `<div style="font-family:sans-serif;font-size:14px"><p>${esc(intro)}</p><ul>` +
    flagged.map((f) => `<li style="margin-bottom:8px"><a href="${esc(f.url)}">${esc(f.title)}</a> - ${esc(f.company)}<br><span style="color:#555">${esc(f.why)}</span></li>`).join("") +
    `</ul>${board ? `<p><a href="${esc(board)}">Open the board</a></p>` : ""}</div>`;
  const text = `${intro}\n\n${flagged.map((f) => `- ${f.title} (${f.company}): ${f.why}\n  ${f.url}`).join("\n")}`;
  const ok = await send(`Saudi Job Alert: ${flagged.length} job(s) to double-check`, html, text);
  if (ok) await supabaseAdmin().from("audit_log").insert({ actor: "system", action: "accuracy-report", detail: { checked, flagged: flagged.length } });
  return ok;
}

interface AlertRow {
  id: string;
  title: string;
  company: string;
  url: string;
  apply_url: string | null;
  apply_kind: string | null;
  closes_at: string | null;
}

/**
 * One email listing every verified, time-sensitive vacancy not yet alerted.
 * Returns how many jobs it covered.
 */
export async function sendTimeSensitiveAlerts(): Promise<number> {
  if (!recipient()) return 0;
  const db = supabaseAdmin();
  const soon = new Date(Date.now() + 7 * 86_400_000).toISOString();
  const rows = await fetchAllRows<AlertRow>(
    (from, to) =>
      db
        .from("jobs")
        .select("id,title,company,url,apply_url,apply_kind,closes_at")
        .eq("is_active", true)
        .is("removed_at", null)
        .is("duplicate_of", null)
        .eq("review_state", "show")
        .neq("experience_band", "coop")
        .is("alerted_at", null)
        .or(`apply_kind.eq.form,closes_at.lte.${soon}`)
        .range(from, to),
    "alert rows",
  );
  if (rows.length === 0) return 0;
  if (!(await reserve("resend-alert"))) return 0;

  const app = envStr("APP_URL");
  const jobLine = (r: AlertRow) => {
    const why = r.apply_kind === "form" ? "applies through a form - often a short intake" : `closes ${r.closes_at?.slice(0, 10)}`;
    return { html: `<li style="margin:0 0 10px"><a href="${esc(r.apply_url ?? r.url)}"><b>${esc(r.title)}</b></a> - ${esc(r.company)}<br><span style="color:#64748b">${esc(why)}</span></li>`, text: `- ${r.title} (${r.company}): ${why}\n  ${r.apply_url ?? r.url}` };
  };
  const jobs = rows.map(jobLine);
  const subject = `Time-sensitive: ${rows.length} job${rows.length === 1 ? "" : "s"} to apply for soon`;
  const html = `<div style="font-family:sans-serif;font-size:14px;color:#0f172a;max-width:600px">
<h2 style="font-size:16px">Apply soon</h2><ul style="padding-left:18px">${jobs.map((j) => j.html).join("")}</ul>
${app ? `<p><a href="${esc(app)}">Open the board</a></p>` : ""}</div>`;
  const text = `Apply soon:\n${jobs.map((j) => j.text).join("\n")}`;

  if (!(await send(subject, html, text))) return 0;
  await db.from("jobs").update({ alerted_at: new Date().toISOString() }).in("id", rows.map((r) => r.id));
  return rows.length;
}
