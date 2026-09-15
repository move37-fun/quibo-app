/**
 * The counts behind the journey drop-off card.
 *
 * ALL I/O AND NO DECISIONS, exactly like lib/admin/overview.ts. Every read has
 * its own try/catch returning null, so one dead table cannot blank the card, and
 * null reaches the UI as "unreadable" rather than as zero.
 *
 * ⚠️ THE WINDOW IS FOR THE PRE-CAPTURE BAND ONLY. Station counts are per lead
 * over all time: a lead captured five weeks ago who uploads today is still
 * progress, and windowing them would erase the campaign's own cohort as it ages.
 */
import "server-only";
import { countRows, DEFAULT_ROW_CAP, getAdminSupabase } from "@/lib/admin/data";
import { stationFromPayload } from "@/lib/admin/lead-journey-source";
import { cisSubmittedLeadIds } from "@/lib/admin/overview";
import { STATION_VISIT_EVENT } from "@/lib/events/station-visit";
import type { PreCaptureCounts, StationCounts } from "@/lib/journey/funnel";
import { JOURNEY_STATIONS, type JourneyStation } from "@/lib/journey/stations";

/** A fresh all-null record, the honest starting point for an unreadable table. */
function nulled(): Record<JourneyStation, number | null> {
  return Object.fromEntries(JOURNEY_STATIONS.map((s) => [s, null])) as Record<
    JourneyStation,
    number | null
  >;
}

/** Rows of one event type inside the window. Null on any failure. */
async function eventCount(type: string, since: string): Promise<number | null> {
  try {
    const { count, error } = await getAdminSupabase()
      .from("events")
      .select("*", { count: "exact", head: true })
      .eq("type", type)
      .gte("created_at", since);
    return error ? null : (count ?? 0);
  } catch {
    return null;
  }
}

/** Distinct non-null lead ids in a table. Null on any failure. */
async function distinctLeadIds(table: string): Promise<Set<string> | null> {
  try {
    const { data, error } = await getAdminSupabase()
      .from(table)
      .select("lead_id")
      .not("lead_id", "is", null)
      .range(0, DEFAULT_ROW_CAP - 1);
    if (error || !data) return null;
    return new Set(
      data
        .map((r) => (r as { lead_id: unknown }).lead_id)
        .filter((id): id is string => typeof id === "string"),
    );
  } catch {
    return null;
  }
}

/**
 * Total leads. The estimate station's artefact IS the lead row.
 *
 * Wraps the shared `countRows`, which throws on failure, and converts that into
 * this module's null-on-failure contract.
 */
async function leadCount(): Promise<number | null> {
  try {
    return await countRows("leads");
  } catch {
    return null;
  }
}

/**
 * Distinct leads served each station's page.
 *
 * Grouped in memory rather than in SQL: the counts are tiny, and PostgREST has
 * no group-by, so the alternative is an RPC for a handful of rows.
 */
async function reachedByStation(): Promise<
  Record<JourneyStation, number | null>
> {
  try {
    const { data, error } = await getAdminSupabase()
      .from("events")
      .select("lead_id, payload")
      .eq("type", STATION_VISIT_EVENT)
      .not("lead_id", "is", null)
      .range(0, DEFAULT_ROW_CAP - 1);
    if (error || !data) return nulled();

    // A successful read with no rows is a real zero, not an unknown.
    const byStation = new Map<JourneyStation, Set<string>>();
    for (const row of data) {
      const r = row as { lead_id: unknown; payload: unknown };
      const station = stationFromPayload(r.payload);
      if (!station || typeof r.lead_id !== "string") continue;
      const leads = byStation.get(station) ?? new Set<string>();
      leads.add(r.lead_id);
      byStation.set(station, leads);
    }

    const out = Object.fromEntries(
      JOURNEY_STATIONS.map((s) => [s, byStation.get(s)?.size ?? 0]),
    ) as Record<JourneyStation, number | null>;
    return out;
  } catch {
    return nulled();
  }
}

/** Distinct leads whose artefact for each station exists. */
async function completedByStation(): Promise<
  Record<JourneyStation, number | null>
> {
  const [leads, cis, bank, parsed, answers, declarations] = await Promise.all([
    leadCount(),
    // The two-marker OR (submitted_at / statements_received_at) already lives in
    // overview.ts; a second copy is how the two views start disagreeing.
    cisSubmittedLeadIds(),
    distinctLeadIds("bank_statement_uploads"),
    distinctLeadIds("parsed_statements"),
    distinctLeadIds("live_question_answers"),
    distinctLeadIds("return_declarations"),
  ]);

  const size = (s: Set<string> | null) => (s === null ? null : s.size);

  return {
    estimate: leads,
    cis_documents: size(cis),
    bank_documents: size(bank),
    ai_review: size(parsed),
    questions: size(answers),
    form: size(declarations),
  };
}

/** Everything the drop-off card needs, in one call. */
export async function getJourneyCounts(windowDays: number): Promise<{
  pre: PreCaptureCounts;
  stations: StationCounts;
  windowDays: number;
}> {
  const since = new Date(Date.now() - windowDays * 86_400_000).toISOString();

  const [
    pageViews,
    calculations,
    captures,
    vatGate,
    regionGate,
    reached,
    completed,
  ] = await Promise.all([
    eventCount("page_view", since),
    eventCount("calc_done", since),
    eventCount("lead_captured", since),
    eventCount("calc_vat_gate", since),
    eventCount("calc_region_gate", since),
    reachedByStation(),
    completedByStation(),
  ]);

  return {
    pre: { pageViews, calculations, captures, vatGate, regionGate },
    stations: { reached, completed },
    windowDays,
  };
}
