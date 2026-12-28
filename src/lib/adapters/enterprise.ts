/**
 * Large-enterprise recruiting platforms. Most Saudi banks, telcos, energy and
 * giga-project employers sit on one of these four, and they publish to their
 * own tenant well before anything reaches a public board.
 */
import { getJson, getText, htmlToText, mapLimit, request, toIso } from "../http";
import { judgeRelevance } from "../relevance";
import type { RawJob, SourceDefinition } from "../types";
import type { Adapter } from "./ats";

const SAUDI_HINT = /saudi|ksa|riyadh|jeddah|dammam|khobar|dhahran|neom|mecca|makkah|medina|tabuk|jubail|yanbu|السعود|الرياض/i;

/* ---------------------------------- Workday ------------------------------ */

interface WdPosting {
  title: string;
  externalPath: string;
  locationsText?: string;
  postedOn?: string;
  bulletFields?: string[];
}

/**
 * A Workday requisition id: "R00344036", "REQ-12345", "JR0091" or a bare
 * number. These share `bulletFields` with the location and must not be
 * mistaken for one.
 */
const WD_REQ_ID = /^[A-Za-z]{0,4}[-_ ]?[0-9][0-9-]*$/;

/** Values Workday tenants put in bulletFields that are not places. */
const WD_NOT_A_PLACE = /^(full|part)[ -]?time$|^regular$|^temporary$|^contract$|^permanent$|^[0-9]+ locations?$/i;

/**
 * Where a Workday posting says it is.
 *
 * `locationsText` is the documented field and most tenants fill it in. Some do
 * not: Accenture's returns `bulletFields: ["R00344036", "Sao Paulo, Torre
 * Paineira"]` and no `locationsText` at all, so every one of its postings
 * arrived with an empty location. That is worse than cosmetic - a posting with
 * no location cannot be shown to be outside Riyadh, so 18 Brazilian roles sat
 * on the board as "not stated" rather than being filtered out.
 *
 * bulletFields is an unlabelled display array, so the place is found by
 * elimination: skip requisition ids and the employment-type strings tenants
 * also put there, and take the first thing left.
 */
function workdayLocation(j: WdPosting): string {
  const stated = (j.locationsText ?? "").trim();
  if (stated && !WD_NOT_A_PLACE.test(stated)) return stated;

  const bullets = Array.isArray(j.bulletFields) ? j.bulletFields : [];
  for (const raw of bullets) {
    if (typeof raw !== "string") continue;
    const value = raw.trim();
    if (!value || WD_REQ_ID.test(value) || WD_NOT_A_PLACE.test(value)) continue;
    return value;
  }

  // "2 Locations" is not a place, but it is better than nothing for a reader.
  return stated;
}

/**
 * handle: "<host>/<site>", e.g. "company.wd3.myworkdayjobs.com/External".
 * The CXS endpoint is the same JSON API the Workday careers UI calls.
 */
export const workday: Adapter = async (source) => {
  const [host, ...siteParts] = source.handle.split("/");
  const site = siteParts.join("/");
  const tenant = host.split(".")[0];
  const cxs = `https://${host}/wday/cxs/${tenant}/${site}`;

  const out: RawJob[] = [];
  const seen = new Set<string>();

  const readPages = async (searchText: string): Promise<void> => {
    /*
     * Workday reports `total` on the FIRST page only; every page after it comes
     * back with `total: 0`. Testing `out.length >= data.total` per page
     * therefore ended the walk after two pages, so Accenture's tenant gave up 40
     * of its 2,000 postings and the Riyadh ones were never reached. Learn the
     * total once and hold it.
     */
    let total = Number.POSITIVE_INFINITY;
    for (let offset = 0; offset < 400; offset += 20) {
      const data = await getJson<{ jobPostings?: WdPosting[]; total?: number }>(`${cxs}/jobs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ appliedFacets: {}, limit: 20, offset, searchText }),
      });
      const batch = data.jobPostings ?? [];
      if (offset === 0 && typeof data.total === "number" && data.total > 0) total = data.total;

      for (const j of batch) {
        if (!j.externalPath || seen.has(j.externalPath)) continue;
        seen.add(j.externalPath);
        out.push({
          sourceId: source.id,
          externalId: j.externalPath,
          title: j.title,
          company: source.company ?? source.label,
          locationText: workdayLocation(j),
          descriptionText: "",
          url: `https://${host}/en-US/${site}${j.externalPath}`,
          postedAt: parseWorkdayPostedOn(j.postedOn),
        });
      }
      if (batch.length < 20 || offset + batch.length >= total) break;
    }
  };

  /*
   * Ask Workday where the job is, rather than reading the whole board.
   *
   * Workday's own search matches on location, so a tenant can be asked
   * directly - and the answer is both cheaper and more complete than walking
   * it blind. Accenture's tenant carries 2,000 postings; the unfiltered walk
   * reaches 400 of them and none are Saudi, while the search returns exactly
   * the 18 in Riyadh, among them an Identity Management Consultant.
   */
  for (const term of ["Riyadh", "Saudi Arabia"]) {
    try {
      await readPages(term);
    } catch {
      /* a tenant that rejects a search still gets the walk below */
    }
  }

  /*
   * The unfiltered walk, for tenants where reading everything is the point.
   *
   * On a Saudi tenant the whole board is in scope, so it runs unconditionally.
   * On a global one it is skipped, because the first 400 postings of a 2,000
   * posting international board are 400 roles in Kronberg, Bogota and
   * Newcastle - none of them Saudi, none of them recognised by name, and so
   * all of them stored as "location not stated" on a Riyadh board.
   *
   * It still runs when the scoped searches found nothing at all, which is the
   * signal that this tenant's search cannot be relied on.
   */
  if (source.region !== "global" || out.length === 0) await readPages("");
  // Descriptions live behind a per-posting call; only spend it on Saudi rows.
  // Unplaced rows too: the posting itself often says where it is. Raised from
  // 60 on 2026-10-13 - the full posting is what the scope and years checks read.
  const saudi = out.filter((j) => SAUDI_HINT.test(j.locationText ?? "") || !(j.locationText ?? "").trim());
  await mapLimit(saudi.slice(0, 200), 4, async (job) => {
    try {
      const detail = await getJson<{ jobPostingInfo?: { jobDescription?: string } }>(
        `${cxs}${job.externalId}`,
      );
      job.descriptionText = htmlToText(detail.jobPostingInfo?.jobDescription ?? "");
    } catch {
      /* best effort */
    }
  });

  return out;
};

/** Workday returns "Posted 3 Days Ago" / "Posted Today" rather than a date. */
function parseWorkdayPostedOn(text: string | undefined): string | null {
  if (!text) return null;
  const now = Date.now();
  const day = 86_400_000;
  if (/today/i.test(text)) return new Date(now).toISOString();
  if (/yesterday/i.test(text)) return new Date(now - day).toISOString();
  const m = text.match(/(\d+)\+?\s*(day|week|month)/i);
  if (!m) return null;
  const n = Number(m[1]);
  const unit = m[2].toLowerCase();
  const mult = unit === "day" ? day : unit === "week" ? day * 7 : day * 30;
  return new Date(now - n * mult).toISOString();
}

/* ------------------------------- Oracle Cloud ---------------------------- */

interface OracleReq {
  Id: string;
  Title: string;
  PostedDate?: string;
  PrimaryLocation?: string;
  ShortDescriptionStr?: string;
  ExternalDescriptionStr?: string;
  JobFamily?: string;
}

/**
 * handle: "<host>|<siteNumber>|<siteName>", e.g.
 * "ecab.fa.em2.oraclecloud.com|CX_1001|CareerSite".
 */
export const oraclecloud: Adapter = async (source) => {
  const [host, siteNumber, siteName] = source.handle.split("|");
  const out: RawJob[] = [];

  for (let offset = 0; offset < 400; offset += 100) {
    const url =
      `https://${host}/hcmRestApi/resources/latest/recruitingCEJobRequisitions` +
      `?onlyData=true&expand=requisitionList.secondaryLocations` +
      `&finder=findReqs;siteNumber=${siteNumber},limit=100,offset=${offset},sortBy=POSTING_DATES_DESC`;
    const data = await getJson<{
      items?: Array<{ requisitionList?: OracleReq[]; TotalJobsCount?: number }>;
    }>(url);

    const batch = data.items?.[0]?.requisitionList ?? [];
    for (const j of batch) {
      out.push({
        sourceId: source.id,
        externalId: j.Id,
        title: j.Title,
        company: source.company ?? source.label,
        locationText: j.PrimaryLocation ?? "",
        descriptionText: htmlToText(j.ExternalDescriptionStr ?? j.ShortDescriptionStr ?? ""),
        url: `https://${host}/hcmUI/CandidateExperience/en/sites/${siteName}/job/${j.Id}`,
        postedAt: toIso(j.PostedDate),
        department: j.JobFamily ?? null,
      });
    }
    if (batch.length < 100) break;
  }
  return out;
};

/* ------------------------------- SAP SuccessFactors ---------------------- */

/*
 * An employer on SuccessFactors has two addresses. The login portal, which
 * its careers page links to (career23.sapsf.com/career?company=acwapowerc),
 * draws its list with scripts and reads as empty. The public career site
 * (careers.acwapower.com) has a plain /search/ page. Discovery only ever
 * found the portals, so ACWA Power, Alfanar (108 jobs in Riyadh), Alstom,
 * SAP and the rest looked like employers with nothing open - Alstom had a
 * "Project Cybersecurity Manager" in Riyadh - until 2026-12-27. A portal's own
 * job-search address leads to the public site, so either address works here.
 */
const SEARCH_PAGE = /\/search\/?(?:\?|$)/i;
const PORTAL = /^(https?:\/\/[^/?#]+)\/+careers?\?(?:[^#]*&)?(?:career_)?company=([A-Za-z0-9_]+)/i;

/** The job search of the public career site this page belongs to; null for any other page. */
export function careerSiteSearch(html: string, pageUrl: string): string | null {
  if (!/rmkcdn/i.test(html) || !/\bj2w\./.test(html)) return null;
  // The newer design draws its list in the browser (Wipro): the browser reads those.
  if (/rmk-jobs-search/.test(html)) return null;
  const path = html.match(/(?:href|action)="((?:\/[\w-]+)?\/search\/)[?"]/i)?.[1] ?? "/search/";
  return new URL(path, pageUrl).href;
}

export interface CareerSiteRow {
  title: string;
  url: string;
  place: string;
  date: string | null;
  department: string | null;
}

/** Readable text without the full stops htmlToText puts around blocks (".NET" keeps its own). */
const words = (html: string | undefined): string => htmlToText(html ?? "").replace(/^(?:\.(?=\s|$)|\s)+|[.\s]+$/g, "");

/** A date without a time, as the same moment on the laptop and on GitHub. */
function dayOf(text: string): string | null {
  const iso = toIso(/\d:\d\d|UTC|Z$/.test(text) ? text : text.trim() + " UTC");
  return iso ? iso.slice(0, 10) + "T00:00:00.000Z" : null;
}

/** One page of results. Two layouts: a table of rows, and tiles. */
export function readCareerSitePage(html: string, pageUrl: string): { total: number; rows: CareerSiteRow[] } {
  // Nothing matched: the site then lists its newest jobs from anywhere in the
  // world. The notice is known by its picture; its wording is translated.
  if (/id="attention-img"/.test(html)) return { total: 0, rows: [] };
  const rows: CareerSiteRow[] = [];
  for (const [block] of html.matchAll(/<tr class="data-row[\s\S]*?<\/tr>|<li class="job-tile[\s\S]*?<\/li>/g)) {
    const link = block.match(/<a\b[^>]*\bhref="([^"]*\/job\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    const title = words(link?.[2]);
    if (!link || title.length < 3) continue;
    rows.push({
      title,
      url: new URL(link[1].replace(/&amp;/g, "&"), pageUrl).href,
      place: words(block.match(/<span class="jobLocation">([^<]*)|section-location-value"[^>]*>([^<]*)/)?.slice(1).find(Boolean)),
      date: dayOf(words(block.match(/<span class="jobDate[^"]*">([^<]*)/)?.[1])),
      department: words(block.match(/<span class="jobDepartment">([^<]*)/)?.[1]) || null,
    });
  }
  const total = Number(html.match(/class="paginationLabel"[^>]*>[^<]*<b>[^<]*<\/b>[^<]*<b>([\d,. ]+)<\/b>/)?.[1].replace(/\D/g, "") ?? 0);
  return { total: Math.max(total, rows.length), rows };
}

/**
 * "Dhahran, 04, SA, 31952" -> "Dhahran, Saudi Arabia"; null when the country
 * given is another one ("Bangalore, IN"), which reads as no known place.
 */
export function careerSitePlace(place: string): string | null {
  const parts = place.split(",").map((p) => p.trim()).filter((p) => p && !/^[\d\s-]+$/.test(p));
  const country = parts.filter((p) => /^[A-Z]{2}$/.test(p)).pop();
  if (!country) return parts.join(", ");
  if (country !== "SA") return null;
  return [...parts.filter((p) => !/^[A-Z]{2}$/.test(p)), "Saudi Arabia"].join(", ");
}

/** What the job's own page adds: the full text, the dates, and the place where the list gave none. */
export function readCareerSiteJob(html: string): { text: string; postedAt: string | null; closesAt: string | null; place: string } {
  const prop = (name: string) => html.match(new RegExp('itemprop="' + name + '"[^>]*content="([^"]*)"', "i"))?.[1] ?? "";
  const at = html.lastIndexOf("<", html.search(/itemprop="description"/i));
  const tag = at >= 0 ? html.slice(at + 1).match(/^\w+/)?.[0] : undefined;
  let end = at;
  if (tag) {
    // Up to the element's own closing tag: the description holds more of the same kind.
    const same = new RegExp("<(/?)" + tag + "\\b", "gi");
    same.lastIndex = at;
    let depth = 0;
    for (let m = same.exec(html); m; m = same.exec(html)) {
      depth += m[1] ? -1 : 1;
      end = m.index;
      if (depth === 0) break;
    }
  }
  return {
    text: tag ? words(html.slice(at, end)) : "",
    postedAt: prop("datePosted") ? dayOf(prop("datePosted")) : null,
    closesAt: toIso(prop("validThrough")),
    place: prop("streetAddress") || [prop("addressLocality"), prop("addressCountry")].filter(Boolean).join(", "),
  };
}

/** Programmes name no role; their page says which fields they take. */
const PROGRAMME = /\b(?:program(?:me)?s?|graduates?|trainees?|traineeship|intern(?:ship)?s?|fresh|tamheer|young professionals?)\b|برنامج|تدريب|خريج|تمهير/i;

async function readCareerSite(source: SourceDefinition, search: string): Promise<RawJob[]> {
  const rows = new Map<string, CareerSiteRow>();
  const ask = async (place: string): Promise<void> => {
    for (let page = 0, start = 0; page < 12; page++) {
      const url = new URL(search);
      url.search = "";
      url.searchParams.set("q", "");
      url.searchParams.set("locationsearch", place);
      if (start > 0) url.searchParams.set("startrow", String(start));
      const html = await getText(url.href).catch((err) => {
        if (rows.size === 0) throw err;
        return "";
      });
      const got = readCareerSitePage(html, url.href);
      const before = rows.size;
      for (const r of got.rows) if (!rows.has(r.url)) rows.set(r.url, r);
      start += got.rows.length;
      if (rows.size === before || start >= got.total) break;
    }
  };
  // The country first: some sites give no city (ACWA Power: "SA"). Then the
  // city, for sites that give no country; it stops at once if it adds nothing.
  await ask("Saudi");
  await ask("Riyadh");
  // A Saudi employer's site may name neither, so its whole list is read.
  if (rows.size === 0 && source.region === "ksa") await ask("");

  const out: RawJob[] = [];
  for (const r of rows.values()) {
    const place = careerSitePlace(r.place);
    if (place === null) continue;
    out.push({
      sourceId: source.id,
      externalId: r.url.match(/\/(\d{5,})\/?(?:[?#]|$)/)?.[1] ?? r.url.split("/job/")[1],
      title: r.title,
      company: source.company ?? source.label,
      locationText: place,
      descriptionText: "",
      url: r.url,
      postedAt: r.date,
      department: r.department,
    });
  }

  // The list has titles only. Open the pages of technology jobs and of
  // programmes; the rest would be dropped by their title anyway.
  const open = out.filter((j) => judgeRelevance(j.title, "", j.department).ok || PROGRAMME.test(j.title));
  await mapLimit(open.slice(0, 40), 3, async (job) => {
    try {
      const page = readCareerSiteJob(await getText(job.url));
      job.descriptionText = page.text;
      job.postedAt = job.postedAt ?? page.postedAt;
      job.closesAt = page.closesAt;
      if (!job.locationText || job.locationText === "Saudi Arabia") job.locationText = careerSitePlace(page.place) || job.locationText;
    } catch {
      /* the listing alone is kept */
    }
  });
  return out;
}

/** handle: the public site's search page, or the portal (its query is not used; the reader asks for Saudi jobs itself). */
export const successfactors: Adapter = async (source) => {
  if (SEARCH_PAGE.test(source.handle)) return readCareerSite(source, source.handle);
  const portal = source.handle.match(PORTAL);
  if (portal) {
    const res = await request(portal[1] + "/career?company=" + portal[2] + "&career_ns=job_listing_summary&navBarLevel=JOB_SEARCH");
    const search = careerSiteSearch(await res.text(), res.url);
    if (search) return readCareerSite(source, search);
  }

  // Any other page of this kind: every posting it links to.
  const html = await getText(source.handle);
  const out = new Map<string, RawJob>();
  for (const m of html.matchAll(/<a[^>]+href="([^"]*\/job\/[^"]*?)"[^>]*>([\s\S]{0,300}?)<\/a>/gi)) {
    const url = new URL(m[1].replace(/&amp;/g, "&"), source.handle).href;
    const title = words(m[2]);
    if (title.length < 3 || out.has(url)) continue;
    // The place is in a sibling cell, so take the text around the link.
    const context = htmlToText(html.slice(Math.max(0, m.index - 400), m.index + m[0].length + 400));
    out.set(url, {
      sourceId: source.id,
      externalId: url.split("/job/")[1]?.split(/[?#]/)[0] ?? url,
      title,
      company: source.company ?? source.label,
      locationText: SAUDI_HINT.test(context) ? extractSaudiCity(context) : "",
      descriptionText: context,
      url,
      postedAt: null,
    });
  }
  return [...out.values()];
};

/* ------------------------------------ Taleo ------------------------------ */

/**
 * handle: "<host>|<portalCode>". Taleo's jobboard REST endpoint is what the
 * career-section UI itself posts to.
 */
export const taleo: Adapter = async (source) => {
  const [host, portal] = source.handle.split("|");
  const out: RawJob[] = [];

  for (let page = 1; page <= 5; page++) {
    const data = await getJson<{
      requisitionList?: Array<{
        contestNo?: string;
        jobId?: string;
        column?: string[];
        descriptionTeaser?: string;
      }>;
      pagingData?: { totalCount?: number };
    }>(`https://${host}/careersection/rest/jobboard/searchjobs?lang=en&portal=${portal}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", tzname: "Asia/Riyadh" },
      body: JSON.stringify({
        multilineEnabled: false,
        sortingSelection: { sortBySelectionParam: "3", ascendingSortingOrder: "false" },
        fieldData: { fields: {}, valid: true },
        filterSelectionParam: { searchFilterSelections: [] },
        advancedSearchFiltersSelectionParam: { searchFilterSelections: [] },
        pageNo: page,
      }),
    });

    const batch = data.requisitionList ?? [];
    for (const j of batch) {
      const cols = j.column ?? [];
      out.push({
        sourceId: source.id,
        externalId: String(j.jobId ?? j.contestNo ?? cols[0]),
        title: cols[0] ?? "",
        company: source.company ?? source.label,
        locationText: cols.slice(1).find((c) => SAUDI_HINT.test(c ?? "")) ?? cols[1] ?? "",
        descriptionText: htmlToText(j.descriptionTeaser ?? ""),
        url: `https://${host}/careersection/${portal}/jobdetail.ftl?job=${j.jobId ?? j.contestNo}`,
        postedAt: null,
      });
    }
    if (batch.length === 0) break;
  }
  return out.filter((j) => j.title);
};

function extractSaudiCity(text: string): string {
  const m = text.match(
    /(riyadh|jeddah|dammam|al khobar|khobar|dhahran|neom|jubail|yanbu|makkah|mecca|medina|tabuk|saudi arabia)/i,
  );
  return m ? m[1] : "Saudi Arabia";
}

export const enterpriseAdapters: Record<string, Adapter> = {
  workday,
  oraclecloud,
  successfactors,
  taleo,
};
