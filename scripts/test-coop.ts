/**
 * What is a co-op and what only mentions one. Zero network, zero database.
 *
 *   npm run test:coop
 *
 * The owner has a co-op and wants none on the board (2026-12-27). Both mistakes
 * matter: one that gets through is what they asked to be rid of, and an
 * ordinary job taken for one disappears from every tab.
 */
import { coopPage, coopSentence, coopTitle, describesCoop } from "../src/lib/coop";
import { detectExperience } from "../src/lib/experience";
import { looksLikeSecondaryBoard } from "../src/lib/sources/secondary";
import { COMPANIES } from "../src/lib/sources/companies";
import { AGGREGATOR_SOURCES, DISCOVERED_SOURCES } from "../src/lib/sources/registry";

let failures = 0;
let cases = 0;
function check(name: string, got: unknown, want: unknown): void {
  cases++;
  if (got === want) return;
  failures++;
  console.log(`  FAIL  ${name}\n        got ${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`);
}

/* ---- titles --------------------------------------------------------------- */
const TITLES: Array<[string, boolean]> = [
  ["IT Trainee (CO-OP)", true], // Smart Technology Solutions on Workable, 2026-12-27
  ["Co-op Trainee — Information Security", true],
  ["COOP Training Program 2027", true],
  ["Coop2027 - Cybersecurity", true],
  ["Co‑op Student, SOC", true], // non-breaking hyphen
  ["CO_OP Cloud", true],
  ["Cooperative Training - Cybersecurity", true],
  ["Co-operative Education - IT", true],
  ["Internship / Co-op, Cloud Security", true],
  ["تدريب تعاوني - الأمن السيبراني", true],
  ["شركة علم تعلن بدء التسجيل في برنامج التدريب التعاوني", true],
  ["يعلن برنامج استكشف للتدريب التعاوني", true],
  ["التدريب الصيفي والتعاوني 2027", true],
  ["متدرب تعاوني - تقنية المعلومات", true],

  ["Summer Internship - Cloud Security", false],
  ["HC Operation - Tamheer Trainee", false],
  ["IT Trainee", false],
  ["Graduate Development Program - Cybersecurity", false],
  ["COOP / Disaster Recovery Planner", false], // continuity of operations
  ["Head of International Cooperation", false],
  ["SOC Analyst - Cooper Fitch", false],
  ["GRC Officer - Cooperative Insurance", false],
  ["أخصائي أمن سيبراني - التأمين التعاوني", false],
  ["التعاونية للتأمين: أخصائي أمن سيبراني", false], // Tawuniya, an insurer
  ["سيف تعلن 19 فرصة تمهير لحديثي التخرج بالرياض", false],
];
for (const [title, want] of TITLES) check(`title: ${title}`, coopTitle(title), want);

/* ---- the text: title, text, the band it must get --------------------------- */
const TEXTS: Array<[string, string, string, string]> = [
  // Real jobs that only mention a co-op, read on 2026-12-27.
  ["experience asked for", "Junior IT Project Management Specialist - Saudi National (Fresh Graduate)", "Knowledge of project management tools such as Jira. Relevant internship or cooperative training experience.", "0"],
  ["open to anybody", "Associate Product Designer - Builders Program", "Whether you are a recent graduate, or looking for an internship or co-op opportunity, this program lets you dive into real work.", "0"],
  ["title says internship", "Entry-Level Software Engineer (Internship, Fresh Graduate)", "We are looking for interns or coop students to work on short term projects.", "internship"],
  ["co-op experience is a plus", "SOC Analyst", "Bachelor's degree in cybersecurity. Co-op experience in a SOC is a plus.", "unknown"],
  ["completed one", "Cloud Security Analyst", "Fresh graduates who completed a co-op program in cloud security are welcome.", "0"],
  ["supervises them", "Security Engineer", "3+ years of experience. You will supervise co-op students.", "3-5"],
  ["mentors them, no years", "Cloud Security Engineer", "You will mentor co-op students and review their work.", "unknown"],
  ["Arabic, experience in one", "أخصائي أمن سيبراني", "يفضل وجود خبرة في برنامج التدريب التعاوني.", "unknown"],

  // Co-ops whose title does not say so.
  ["trainee, and the text says co-op", "Cybersecurity Trainee", "The cooperative training program runs for six months.", "coop"],
  ["students asked for", "Cybersecurity Student", "We are looking for co-op students from Saudi universities.", "coop"],
  ["employment type", "Information Security - Students", "Employment type: Co-op", "coop"],
  ["this is a co-op", "Information Security", "This is a co-op for final-year students. A letter from the university is needed.", "coop"],
  ["Arabic announcement", "شركة تقنية بالرياض", "تعلن الشركة عن فتح باب التسجيل في برنامج التدريب التعاوني لطلاب الجامعات.", "coop"],
  ["Arabic trainee", "متدرب أمن سيبراني", "مدة التدريب التعاوني ستة أشهر.", "coop"],

  // Internships stay what they were.
  ["trainee without co-op", "IT Trainee", "A one-year development programme.", "internship"],
  ["Tamheer", "Tamheer - Cybersecurity", "On-the-job training for graduates.", "internship"],
];
for (const [name, title, text, want] of TEXTS) check(`text: ${name}`, detectExperience(title, text).band, want);
check("the sentence is quoted as written", coopSentence("Apply now. We are looking for Co-op students from Saudi universities. Riyadh."), "We are looking for Co-op students from Saudi universities.");
check("a model's quote of the title counts", describesCoop("Cooperative Training - SOC"), true);
check("a model's quote about experience does not", describesCoop("Relevant internship or cooperative training experience"), false);

/* ---- pages ----------------------------------------------------------------- */
const PAGES: Array<[string, boolean]> = [
  ["https://careers.stc.com.sa/go/Cooperative-Training/7736023/", true],
  ["https://careers.stc.com.sa/content/COOP/?locale=en_US", true],
  ["https://careers.petrorabigh.com/pages/university-college-co-op-program", true],
  ["https://sa.zain.com/about/co-op-program/", true],
  ["https://careers.tahakom.com/lp/Cooperative%20Training%20ar/9064f865bd729606/?locale=ar_SA", true],
  ["https://www.almarai.com/en/careers/cooperative-training", true],
  ["https://careers.zatca.gov.sa/content/Coop-and-Training-Programs-Arabic/?locale=ar_SA", true],
  ["https://www.fortinet.com/customers/coop", true],
  ["https://sdaia.gov.sa/ar/Sectors/BuildingCapacity/Pages/CooperativeTraining.aspx", true],
  // The Ministry of Communications' page, whose address is Arabic: التدريب-التعاوني
  ["https://careers.mcit.gov.sa/ar/saudi-arabia/jobs/%D8%A7%D9%84%D8%AA%D8%AF%D8%B1%D9%8A%D8%A8-%D8%A7%D9%84%D8%AA%D8%B9%D8%A7%D9%88%D9%86%D9%8A-1100084333/", true],

  // Internships are on these too, so they are still read.
  ["https://kpmg.com/sa/en/careers/coop-and-internship-programs.html", false],
  ["https://www.sbm.com.sa/career/co-op-internship-application", false],
  ["https://ehif.fa.em2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/requisitions?selectedFlexFieldsFacets=%22AttributeChar4%7CGraduates%3BInterns%3BCo-op+%28placement+students%29%22", false],
  ["https://careers.stc.com.sa/go/Early-Career/7735923/", false],
  ["https://careers.tahakom.com/go/Fresh-Graduates/7763523/", false],
  ["https://www.sfda.gov.sa/ar/international-cooperation", false],
  ["https://coop.example.com/careers", false], // the employer's name, not the page
  ["https://careers.example.com/100%/jobs", false], // broken encoding must not throw
];
for (const [url, want] of PAGES) {
  check(`page: ${url.slice(0, 90)}`, coopPage(url), want);
  if (want) check(`never proposed: ${url.slice(0, 80)}`, looksLikeSecondaryBoard(url), false);
}
check("a link that says so in its text", coopPage("https://careers.example.sa/programs/7", "Co-op program"), true);
check("a link for both", coopPage("https://careers.example.sa/programs/7", "Internship and co-op"), false);

/* ---- what is read today ---------------------------------------------------- */
for (const c of COMPANIES) for (const url of [c.careersUrl, ...(c.altUrls ?? [])]) if (coopPage(url)) check(`${c.name} still lists a co-op page`, url, null);
for (const s of [...DISCOVERED_SOURCES, ...AGGREGATOR_SOURCES]) if (coopPage(s.handle)) check(`${s.id} still reads a co-op page`, s.handle, null);

console.log(`\nCo-op: ${cases} cases`);
console.log(failures === 0 ? "all correct" : `${failures} wrong`);
if (failures > 0) process.exit(1);
