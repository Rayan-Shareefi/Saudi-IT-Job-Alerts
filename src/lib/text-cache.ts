import { shortHash } from "./company-key";
import { supabaseRead } from "./db";
import { readCopy, saveCopies, saveOnExit } from "./disk-copy";
import { normalize } from "./text";

/**
 * The postings' texts, kept on the machine that works with them.
 *
 * The duplicates, the rules, the jury and the readers all need the full text
 * of every posting, and each of them downloaded all of it again: up to eight
 * times in one laptop search and four in one GitHub pass. By 2026-12-26 that
 * had used up the 5 GB a month the free plan allows, and Supabase closed the
 * database ("exceed_egress_quota"): every run failed and the website was empty.
 *
 * A row's text_hash names the text it holds, so a text is downloaded once and
 * again only when that changes. Two hashes name the same text when a posting
 * is longer than the 16,000 characters kept: the ingest writes the hash of the
 * whole posting, the recompute that of the stored part. An entry knows both.
 */

/** The row's text_hash, the text's own hash, the text, and the day it was downloaded. */
type Entry = [string, string, string | null, number];

interface CopyFile {
  v: number;
  texts: Record<string, Entry>;
}

const FILE = "texts";
const VERSION = 1;
/*
 * Downloaded again after two to three weeks, a few each day. The hash ignores
 * capitals and line breaks (text.ts normalize), so a better-read version of
 * the same words would otherwise never arrive.
 */
const KEEP_DAYS = 14;
/** Ids per request: 200 of them come close to the longest address the API accepts. */
const PER_REQUEST = 100;

let copy: Map<string, Entry> | null = null;

const today = () => Math.floor(Date.now() / 86_400_000);

function open(): Map<string, Entry> {
  if (!copy) {
    const file = readCopy<CopyFile>(FILE);
    copy = new Map(file?.v === VERSION && file.texts ? Object.entries(file.texts) : []);
  }
  return copy;
}

function expired(id: string, e: Entry): boolean {
  return today() - e[3] >= KEEP_DAYS + (Number.parseInt(id.slice(0, 2), 16) % 7 || 0);
}

function known(id: string, hash: string | null): Entry | null {
  const e = open().get(id);
  if (!hash || !Array.isArray(e) || expired(id, e)) return null;
  return e[0] === hash || e[1] === hash ? e : null;
}

export interface TextRef {
  id: string;
  text_hash: string | null;
}

/**
 * These rows with their texts filled in: from this machine's copy when the
 * hash says it is still the same text, from the database otherwise.
 *
 * A row that is gone by the time its text is asked for is left out - never
 * passed on as a posting with an empty text, which the rules would hide.
 */
export async function withTexts<R extends TextRef>(rows: R[]): Promise<Array<R & { description_text: string | null }>> {
  const kept = new Map(rows.map((r) => [r.id, known(r.id, r.text_hash)]));
  const missing = rows.filter((r) => !kept.get(r.id)).map((r) => r.id);
  const fetched = new Map<string, Entry>();
  for (let i = 0; i < missing.length; i += PER_REQUEST) {
    const { data, error } = await supabaseRead()
      .from("jobs")
      .select("id,text_hash,description_text")
      .in("id", missing.slice(i, i + PER_REQUEST));
    if (error) throw new Error(`posting texts failed: ${error.message}`);
    for (const d of data ?? []) {
      const text = (d.description_text as string | null) ?? null;
      const entry: Entry = [String(d.text_hash ?? ""), shortHash(normalize(text)), text, today()];
      fetched.set(String(d.id), entry);
      open().set(String(d.id), entry);
    }
  }
  if (fetched.size > 0) {
    saveOnExit(FILE, (): CopyFile => ({ v: VERSION, texts: Object.fromEntries([...open()].filter(([id, e]) => !expired(id, e))) }));
    if (fetched.size > PER_REQUEST) saveCopies();
  }

  const out: Array<R & { description_text: string | null }> = [];
  for (const r of rows) {
    const had = kept.get(r.id);
    const fresh = fetched.get(r.id);
    if (had) out.push({ ...r, description_text: had[2] });
    // The hash that came with the text, not the one read a moment before it.
    else if (fresh) out.push({ ...r, text_hash: fresh[0] || null, description_text: fresh[2] });
  }
  return out;
}

/** The stored description of each of these postings, by external id. */
export async function storedTexts(sourceId: string, externalIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (let i = 0; i < externalIds.length; i += 150) {
    const { data, error } = await supabaseRead()
      .from("jobs")
      .select("id,external_id,text_hash")
      .eq("source_id", sourceId)
      .in("external_id", externalIds.slice(i, i + 150));
    if (error) throw new Error(`stored texts: ${error.message}`);
    for (const r of await withTexts((data ?? []) as Array<TextRef & { external_id: string }>)) {
      if (r.description_text) out.set(String(r.external_id), r.description_text);
    }
  }
  return out;
}
