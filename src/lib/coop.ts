import { normalize } from "./text";

/**
 * What counts as co-op training (التدريب التعاوني), in one place.
 *
 * The owner has a co-op and wants no more of them: not on the board, not in the
 * emails, not searched for (2026-12-27). Everything that keeps them out asks
 * this file: the experience band (experience.ts), the rule that hides them
 * (state.ts), the readers that would open their pages, and the pages the site
 * finder may add (sources/secondary.ts).
 *
 * Internships, Tamheer and graduate programmes are not co-ops and stay. So do
 * ordinary jobs that mention one: "relevant internship or cooperative training
 * experience" is in fresh-graduate jobs, the ones wanted next.
 */

/** Titles come with every kind of dash: "Co‑op", "Co–op", "CO_OP". */
const plain = (s: string | null | undefined) => normalize(s).replace(/[\u2010-\u2015\u2212_]/g, "-");

/** The words themselves. Not "cooperation", "Cooper", or cooperative insurance (التأمين التعاوني, التعاونية). */
const EN = String.raw`\bco-?ops?\b|\bco op\b|\bcoop(?=\d)|\bco-?operative (training|education|program(me)?s?|students?|trainees?|internships?|placements?|semester|track)\b`;
const AR = String.raw`تدريب\S{0,3}(\s+\S+){0,2}\s+و?(ال)?تعاوني(?!ه)|(متدرب|طالب|طلاب|طلبه)\S{0,3}\s+(ال)?تعاوني`;
const WORDS = new RegExp(`${EN}|${AR}`);

/** COOP is also "continuity of operations", a disaster-recovery job. */
const CONTINUITY = /\b(continuity|disaster|bcp|bcm|bia)\b/;

/** The title names a co-op. Decisive, whatever else it says. */
export function coopTitle(title: string): boolean {
  const t = plain(title);
  return WORDS.test(t) && !CONTINUITY.test(t);
}

/**
 * A sentence that mentions co-ops without being one: experience that is asked
 * for or welcome, students the person will supervise, or "an internship or
 * co-op" in a sentence about something open to anybody.
 */
const MENTION_ONLY =
  /\bexperience|\b(supervis|mentor|coach|guid|onboard|manag|oversee|overseeing|coordinat|recruit)\w*|\b(previous|prior|past|completed|finished|including)\b|\b(internships?|interns?|graduates?|trainees?)( programs?)? (or|and|&|\/) (an? )?co-?op|\bco-?op\w*( training| programs?)? (or|and|&|\/) (an? )?intern|خبر(ه|ات)|الاشراف علي/;

/** Wording that offers the co-op itself. */
const OFFER =
  /\bthis (is an? |is our )?(co-?op|co-?operative)\b|\b(employment|job|contract|position|work|role|program(me)?|opportunity) type ?[:\-]? ?(co-?op|co-?operative training)\b|\b(looking for|seeking|hiring|accepting|welcom\w+|invit\w+|offer\w*|apply (for|to)|join|open (for|to)|available (for|to)|announc\w+|register\w*)\b.{0,60}\bco-?op(erative)?\b|\bco-?op(erative training)? (students?|trainees?|placements?|opportunit(y|ies)|positions?|period|semester|duration)\b|\b(requires?|required|requirement|complet\w+|enrol\w+)\b.{0,60}\bco-?op(erative)?\b.{0,40}\b(degree|graduation|university|college|program(me)?)\b|(طلاب|طلبه|فرص|فرصه|برنامج|برامج|التقديم|التسجيل|يعلن|تعلن)\S*\s+(\S+\s+){0,4}\S*تدريب\S{0,3}(\s+\S+){0,2}\s+و?(ال)?تعاوني(?!ه)/;

const sentences = (text: string) =>
  text
    .split(/(?<=[.!?؟;])\s+|\n+|\s*[•·|]\s*/)
    .map((s) => s.trim())
    .filter(Boolean);

/** Whether this wording, taken by itself, is about a co-op and not just a mention of one. */
export function describesCoop(quote: string): boolean {
  const q = plain(quote);
  return WORDS.test(q) && !CONTINUITY.test(q) && !MENTION_ONLY.test(q);
}

/**
 * A model's quote, read where it stands in the posting: "co-op students" can be
 * the end of "you will supervise co-op students", in a job that is no co-op.
 */
export function coopQuoteHolds(quote: string, posting: { title: string; text: string }): boolean {
  if (!describesCoop(quote)) return false;
  if (coopTitle(posting.title)) return true;
  const q = plain(quote);
  const around = sentences(posting.text).filter((s) => plain(s).includes(q));
  return around.length === 0 || around.some(describesCoop);
}

/**
 * The sentence of a posting's text that says the posting is a co-op, verbatim,
 * or null. `trainee`: the title already says trainee, so any sentence about a
 * co-op settles it; otherwise the sentence has to offer one.
 */
export function coopSentence(text: string, trainee = false): string | null {
  if (!WORDS.test(plain(text))) return null;
  for (const s of sentences(text)) {
    if (!describesCoop(s)) continue;
    if (trainee || OFFER.test(plain(s))) return s.length <= 220 ? s : `${s.slice(0, 217)}...`;
  }
  return null;
}

/** Programmes that are not co-ops, in a page's address or link text. */
const OTHER_PROGRAMME = /\bintern(ship)?s?\b|graduat|\btrainees?\b|tamheer|\bsummer\b|\bfresh\b|تمهير|صيفي|خريج/;

/**
 * A careers page that is only for co-op training: never read, proposed or added.
 * A page for co-ops *and* internships is still read, for its internships; the
 * rule hides its co-ops.
 */
export function coopPage(url: string, text = ""): boolean {
  let address = url;
  try {
    // Arabic addresses arrive as %D8%A7...: one co-op page was missed that way.
    address = decodeURIComponent(url.replace(/\+/g, " "));
  } catch {
    /* not valid encoding: judged as it is */
  }
  const path = plain(address.replace(/^https?:\/\/[^/]+/i, "")).replace(/[/=&?.,;|%"-]+/g, " ");
  const words = `${path} ${plain(text)}`.replace(/cooperativetraining/g, "cooperative training").replace(/\bco op\b/g, "co-op");
  return WORDS.test(words) && !OTHER_PROGRAMME.test(words);
}
