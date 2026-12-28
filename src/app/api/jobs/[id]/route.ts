import { NextResponse } from "next/server";
import { keptCopy } from "@/lib/board-cache";
import { supabaseRead } from "@/lib/db";
import { databaseClosed } from "@/lib/meter";

export const dynamic = "force-dynamic";

/**
 * One posting's full text and evidence, loaded when a card is opened.
 *
 * The list never carries descriptions - a few hundred full postings would
 * make the page megabytes - so the detail view asks for one at a time.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ ok: false, error: "bad id" }, { status: 400 });
  const { data, error } = await supabaseRead()
    .from("jobs")
    .select("id,title,company,description_text,location_text,employment_type,department,experience_evidence,scope_evidence,decision_note,decided_by,text_quality,text_fetched_at,url,apply_url")
    .eq("id", id)
    .maybeSingle();
  if (error) {
    // A closed database: the text is in the board's copy, like the card it was opened from.
    const text = databaseClosed(error.message) ? (await keptCopy()).texts[id] : undefined;
    if (text) return NextResponse.json({ ok: true, job: { id, description_text: text } });
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  }
  if (!data) return NextResponse.json({ ok: false, error: "not found" }, { status: 404 });
  return NextResponse.json({ ok: true, job: data });
}
