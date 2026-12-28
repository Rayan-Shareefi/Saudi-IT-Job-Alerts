/**
 * Reading SuccessFactors career sites (ACWA Power, Alfanar, Alstom, SAP, PwC,
 * EY). Their pages were never read before 2026-12-27: the app only knew the
 * login portals. The pages here copy the layout of the real ones; the jobs in
 * them are written for the test, except the titles, which are real.
 *
 *   npx tsx scripts/test-career-sites.ts
 */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { careerSitePlace, careerSiteSearch, readCareerSiteJob, readCareerSitePage, successfactors } from "../src/lib/adapters/enterprise";
import { coopTitle } from "../src/lib/coop";
import { COMPANIES } from "../src/lib/sources/companies";
import type { SourceDefinition } from "../src/lib/types";

let checks = 0;
let failures = 0;
function check(label: string, got: unknown, want: unknown): void {
  checks++;
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failures++;
  console.log((ok ? "  ok    " : "  FAIL  ") + label + (ok ? "" : "\n          got  " + JSON.stringify(got) + "\n          want " + JSON.stringify(want)));
}

const HEAD = '<html><head><script src="//rmkcdn.successfactors.com/x.js"></script><script>j2w.init({});</script></head>';
const row = (id: string, title: string, place: string, date: string, dept = "") =>
  '<tr class="data-row"> <td class="colTitle"> <span class="jobTitle hidden-phone"> <a href="/job/Riyadh-' + id + '/' + id + '/" class="jobTitle-link">' + title +
  '</a> </span> <div class="jobdetail-phone visible-phone"> <a class="jobTitle-link" href="/job/Riyadh-' + id + '/' + id + '/">' + title +
  '</a> <span class="jobLocation visible-phone"> <span class="jobLocation"> ' + place + ' </span></span> <span class="jobDate visible-phone">' + date +
  '</span> </div> </td> <td> <span class="jobDepartment">' + dept + '</span> </td> <td> <span class="jobLocation"> ' + place + ' </span> </td> <td> <span class="jobDate">' + date + ' </span> </td> </tr>';
const list = (rows: string[], from: number, total: number) =>
  HEAD + '<span class="paginationLabel" aria-label="Results"> Results <b>' + from + ' – ' + (from + rows.length - 1) + '</b> of <b>' + total + '</b></span><table>' + rows.join("") + "</table></html>";
/** What a site shows when nothing matches: a notice, then its newest jobs from anywhere. */
const NOTHING = HEAD + '<img id="attention-img" src="/a.png" /><label>There are currently no open positions matching " Riyadh "</label><table>' + row("999001", "Senior Software QA Engineer", "Bengaluru, KA, IN, 560103", "Dec 26, 2026") + "</table></html>";
const job = (text: string, place: string, posted: string, closes = "") =>
  HEAD + '<div itemscope itemtype="http://schema.org/JobPosting"><meta itemprop="streetAddress" content="' + place + '"><meta itemprop="datePosted" content="' + posted + '">' +
  (closes ? '<meta itemprop="validThrough" content="' + closes + '">' : "") +
  '<span xml:lang="en-US" itemprop="description"><span class="jobdescription"><p><span>' + text + '</span></p></span></span><p>Nearest Major Market: Riyadh</p><span>Job Segment: Security</span></div></html>';

async function main(): Promise<void> {
  console.log("\nWhich pages are career sites\n");
  check("a public career site gives its search page", careerSiteSearch(HEAD + '<form action="/search/" method="get">', "https://careers.acwapower.com/?locale=en_US"), "https://careers.acwapower.com/search/");
  check("with the site's own prefix (EY, Alfanar)", careerSiteSearch(HEAD + '<a href="/alfanar/search/?q=">', "https://jobs.alfanar.com/alfanar/go/All-Openings/4442101/"), "https://jobs.alfanar.com/alfanar/search/");
  check("an ordinary careers page is not one", careerSiteSearch('<a href="/search/">Search</a>', "https://www.pwc.com/m1/en/careers.html"), null);
  check("the newer design (Wipro) is left to the browser", careerSiteSearch(HEAD + '"module":"rmk-jobs-search"<a href="/search/">', "https://careers.wipro.com/"), null);

  console.log("\nThe list\n");
  const page = readCareerSitePage(list([row("1451044933", "Project Cybersecurity Manager", "Riyadh, 01, SA", "23 Dec 2026", "Engineering")], 1, 12), "https://jobsearch.alstom.com/search/?q=");
  check("a row: title, address, place, day, department", page.rows, [{ title: "Project Cybersecurity Manager", url: "https://jobsearch.alstom.com/job/Riyadh-1451044933/1451044933/", place: "Riyadh, 01, SA", date: "2026-12-23T00:00:00.000Z", department: "Engineering" }]);
  check("and how many there are in all", page.total, 12);
  check(".NET keeps its dot (Alfanar)", readCareerSitePage(list([row("1455459634", ".NET Full-Stack Software Engineer", "Riyadh, Saudi Arabia", "9 Dec 2026")], 1, 1), "https://jobs.alfanar.com/search/").rows[0].title, ".NET Full-Stack Software Engineer");
  check("nothing found: the site's newest jobs from elsewhere are not taken (Halliburton)", readCareerSitePage(NOTHING, "https://jobs.halliburton.com/search/"), { total: 0, rows: [] });
  const tile = '<ul><li class="job-tile job-id-857489923" data-url="/job/Riyadh-Lead-Auditor/857489923/"><span class="sr-only">المسمى الوظيفي</span> <a class="jobTitle-link" href="/job/Riyadh-Lead-Auditor/857489923/"> Lead Auditor </a></li></ul>';
  check("tiles (ZATCA)", readCareerSitePage(HEAD + tile, "https://careers.zatca.gov.sa/search/").rows.map((r) => [r.title, r.url]), [["Lead Auditor", "https://careers.zatca.gov.sa/job/Riyadh-Lead-Auditor/857489923/"]]);
  check("an & in an address", readCareerSitePage(list([row("1455459633", "Hospitality &amp; Housekeeping Supervisor", "Riyadh, Saudi Arabia", "8 Dec 2026")], 1, 1).replace(/Riyadh-1455459633\//g, "Riyadh-Hospitality-&amp;-Housekeeping/"), "https://jobs.alfanar.com/search/").rows.map((r) => [r.title, r.url]), [["Hospitality & Housekeeping Supervisor", "https://jobs.alfanar.com/job/Riyadh-Hospitality-&-Housekeeping/1455459633/"]]);

  console.log("\nPlaces\n");
  for (const [raw, want] of [
    ["Riyadh, SA", "Riyadh, Saudi Arabia"], ["Riyadh, 01, SA", "Riyadh, Saudi Arabia"], ["Riyadh, SA, 11461", "Riyadh, Saudi Arabia"], ["SA", "Saudi Arabia"],
    ["Riyadh, Saudi Arabia", "Riyadh, Saudi Arabia"], ["Bangalore, IN", null], ["Dulles, VA, US", null], ["Macae, RJ, BR, 27930-070", null], ["Adelaide, SA, AU", null], ["", ""],
  ] as Array<[string, string | null]>) check(JSON.stringify(raw), careerSitePlace(raw), want);

  console.log("\nThe job's page\n");
  const read = readCareerSiteJob(job("Define the cloud security architecture.</span><span> Three years of experience.", "Riyadh, SA", "Wed Dec 23 02:00:00 UTC 2026", "Thu Dec 31 18:30:00 UTC 2026"));
  check("the whole text, and nothing after it", read.text, "Define the cloud security architecture. Three years of experience");
  check("day, closing time and place", [read.postedAt, read.closesAt, read.place], ["2026-12-23T00:00:00.000Z", "2026-12-31T18:30:00.000Z", "Riyadh, SA"]);
  check("a filled job has no text", readCareerSiteJob(HEAD + "<p><strong>Sorry, this position has been filled.</strong></p>").text, "");

  console.log("\nA whole site, read through a local copy\n");
  const asked: string[] = [];
  const first = [row("1000001", "Cloud Security Engineer", "SA", "Dec 20, 2026"), row("1000002", "Storekeeper", "SA", "Dec 18, 2026")];
  const second = [row("1000003", "Graduate Program 2027", "Riyadh, SA", "Dec 17, 2026"), row("1000004", "Network Engineer", "Bangalore, IN", "Dec 16, 2026")];
  const server = createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://localhost");
    asked.push(u.pathname + u.search);
    res.setHeader("content-type", "text/html; charset=utf-8");
    if (u.pathname === "/career") return void res.writeHead(302, { location: "/search/?from=portal" }).end();
    if (u.pathname === "/search/") {
      if (u.searchParams.get("from") === "portal") return void res.end(HEAD + '<form action="/search/">');
      if (u.searchParams.get("locationsearch") !== "Saudi") return void res.end(NOTHING);
      return void res.end(u.searchParams.get("startrow") === "2" ? list(second, 3, 4) : list(first, 1, 4));
    }
    res.end(job("Protect our cloud. Two years of experience.", "Riyadh, SA", "Sun Dec 20 02:00:00 UTC 2026"));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  process.env.ALLOW_LOCAL_FETCH = "1";
  const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  const source = (handle: string): SourceDefinition => ({ id: "t", label: "Test Co", company: "Test Co", kind: "ats", adapter: "successfactors", handle, region: "global", enabled: true });
  const jobs = await successfactors(source(base + "/career?site=&company=testco&lang=en_US"));
  check("a portal address leads to the public site", asked[0], "/career?company=testco&career_ns=job_listing_summary&navBarLevel=JOB_SEARCH");
  check("both pages are read; the job in India is not taken", jobs.map((j) => [j.externalId, j.title]), [["1000001", "Cloud Security Engineer"], ["1000002", "Storekeeper"], ["1000003", "Graduate Program 2027"]]);
  check("pages opened: the technology job and the programme, not the storekeeper", asked.filter((a) => a.startsWith("/job/")).sort(), ["/job/Riyadh-1000001/1000001/", "/job/Riyadh-1000003/1000003/"]);
  check("the page gives the text, and the city the list left out", [jobs[0].descriptionText, jobs[0].locationText, jobs[1].locationText], ["Protect our cloud. Two years of experience", "Riyadh, Saudi Arabia", "Saudi Arabia"]);
  asked.length = 0;
  await successfactors(source(base + "/search/?q=&locationsearch=Riyadh"));
  check("a search page is asked directly, country first", asked.slice(0, 2), ["/search/?q=&locationsearch=Saudi", "/search/?q=&locationsearch=Saudi&startrow=2"]);
  server.close();

  console.log("\nThe boards themselves\n");
  const alt = (name: string) => COMPANIES.find((c) => c.name === name)?.altUrls ?? [];
  check("PwC's and EY's real job boards are on the list", [alt("PwC Middle East"), alt("EY")].map((l) => l.some((u) => /\/search\/\?q=&locationsearch=Riyadh$/.test(u))), [true, true]);
  check("PwC's co-op title is still known as one", coopTitle("Tax COOP Programme 2027 - KSA"), true);

  console.log("\n" + (checks - failures) + "/" + checks + " cases correct");
  if (failures > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
