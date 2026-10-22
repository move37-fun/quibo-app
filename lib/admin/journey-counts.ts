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
import { DEFAULT_ROW_CAP, getAdminSupabase } from "@/lib/admin/data";
import { stationFromPayload } from "@/lib/admin/lead-journey-source";
import { STATION_VISIT_EVENT } from "@/lib/events/station-visit";
import type { PreCaptureCounts, StationCounts } from "@/lib/journey/funnel";
import { JOURNEY_STATIONS, type JourneyStation } from "@/lib/journey/stations";

/** A fresh all-null record, the honest starting point for an unreadable table. */
function nulledSets(): Record<JourneyStation, Set<string> | null> {
  return Object.fromEntries(JOURNEY_STATIONS.map((s) => [s, null])) as Record<
    JourneyStation,
    Set<string> | null
  >;
}

/** A set's size, or null when the underlying read failed. */
function size(s: Set<string> | null): number | null {
  return s === null ? null : s.size;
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
async function distinctLeadIds(
  table: string,
  source?: string,
): Promise<Set<string> | null> {
  try {
    if (table === "document_batches") {
      const { data, error } = await getAdminSupabase()
        .from("document_batches")
        .select("lead_id,leads!inner(is_test)")
        .not("lead_id", "is", null)
        .eq("leads.is_test", false)
        .eq("intake_kind", "statement")
        .is("superseded_at", null)
        .range(0, DEFAULT_ROW_CAP - 1);
      if (error || !data) return null;
      return new Set(
        data
          .map((row) => row.lead_id)
          .filter((id): id is string => typeof id === "string"),
      );
    }
    let query = getAdminSupabase()
      .from(table)
      .select("lead_id")
      .not("lead_id", "is", null);
    if (source) query = query.eq("source", source);
    if (table === "categorize_proposals") query = query.is("test_run_id", null);
    const { data, error } = await query.range(0, DEFAULT_ROW_CAP - 1);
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
 * The database excludes test cases before the exact count.
 */
async function leadCount(): Promise<number | null> {
  try {
    const { count, error } = await getAdminSupabase()
      .from("leads")
      .select("id", { count: "exact", head: true })
      .eq("is_test", false);
    return error ? null : (count ?? 0);
  } catch {
    return null;
  }
}

/**
 * Distinct leads served each station's page, as raw id sets.
 *
 * Returns sets rather than counts (unlike the shape it used to return) so
 * `getJourneyCounts` can union each station with its completed-leads set — see
 * the comment there for why. Grouped in memory rather than in SQL: the counts
 * are tiny, and PostgREST has no group-by, so the alternative is an RPC for a
 * handful of rows.
 */
async function visitedByStation(): Promise<
  Record<JourneyStation, Set<string> | null>
> {
  try {
    const { data, error } = await getAdminSupabase()
      .from("events")
      .select("lead_id, payload")
      .eq("type", STATION_VISIT_EVENT)
      .not("lead_id", "is", null)
      // `station_viewed` grows on every page RENDER, not per submission, so it
      // can pass DEFAULT_ROW_CAP quickly. With no order PostgREST returns an
      // arbitrary slice past the cap, so counts can silently shrink or change
      // between loads. Ordering newest-first at least makes the slice (when
      // one is taken) a stable, recent window rather than an undefined one.
      .order("created_at", { ascending: false })
      .range(0, DEFAULT_ROW_CAP - 1);
    if (error || !data) return nulledSets();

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
      JOURNEY_STATIONS.map((s) => [s, byStation.get(s) ?? new Set<string>()]),
    ) as Record<JourneyStation, Set<string> | null>;
    return out;
  } catch {
    return nulledSets();
  }
}

/** The `estimate` station's total, plus the other four stations' id sets. */
interface CompletedByStation {
  /** The estimate station's artefact IS the lead row, so this is every lead. */
  estimateCount: number | null;
  sets: Record<Exclude<JourneyStation, "estimate">, Set<string> | null>;
}

/** Distinct leads whose artefact for each station exists. */
async function completedByStation(): Promise<CompletedByStation> {
  const [leads, bank, parsed, answers, declarations] = await Promise.all([
    leadCount(),
    distinctLeadIds("document_batches"),
    distinctLeadIds("categorize_proposals"),
    distinctLeadIds("question_submissions", "questions"),
    distinctLeadIds("return_declarations"),
  ]);

  return {
    estimateCount: leads,
    sets: {
      // Bank statements are required, so optional CIS evidence alone cannot
      // complete the consolidated Documents stage.
      documents: bank,
      ai_review: parsed,
      questions: answers,
      form: declarations,
    },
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
    visited,
    completed,
  ] = await Promise.all([
    eventCount("page_view", since),
    eventCount("calc_done", since),
    eventCount("lead_captured", since),
    eventCount("calc_vat_gate", since),
    eventCount("calc_region_gate", since),
    visitedByStation(),
    completedByStation(),
  ]);

  const completedCounts: Record<JourneyStation, number | null> = {
    estimate: completed.estimateCount,
    documents: size(completed.sets.documents),
    ai_review: size(completed.sets.ai_review),
    questions: size(completed.sets.questions),
    form: size(completed.sets.form),
  };

  // FIX: `reached` is the UNION of visited leads and completed leads, not
  // visited alone. There is no backfill for `station_viewed`, so every lead
  // captured before this feature shipped has an artefact and zero visit rows
  // — without the union, day one would read "Reached 0 / Completed N" at
  // every station, and reached − completed (the drop-off this card exists to
  // show) would go negative. Completion implies reach: a lead who submitted a
  // required bank statement reached Documents whether or not we logged the
  // visit.
  const reachedCounts: Record<JourneyStation, number | null> =
    Object.fromEntries(
      JOURNEY_STATIONS.map((station) => {
        if (station === "estimate") {
          // The completed set for `estimate` IS every lead (see
          // CompletedByStation), and a `station_viewed` visit is only ever
          // recorded against a lead id that already exists — so
          // visited-for-estimate is always a subset of it. The union is
          // therefore just the completed count, with no extra query: fetching
          // an actual id set here would be capped at DEFAULT_ROW_CAP, unlike
          // the exact head-count `leadCount()` returns.
          const v = visited.estimate;
          const c = completedCounts.estimate;
          return [station, v === null || c === null ? null : c];
        }
        const v = visited[station];
        const c =
          completed.sets[station as Exclude<JourneyStation, "estimate">];
        if (v === null || c === null) return [station, null];
        return [station, new Set([...v, ...c]).size];
      }),
    ) as Record<JourneyStation, number | null>;

  return {
    pre: { pageViews, calculations, captures, vatGate, regionGate },
    stations: { reached: reachedCounts, completed: completedCounts },
    windowDays,
  };
}
