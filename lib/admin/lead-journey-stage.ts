/** The furthest customer-facing station evidenced on the current Leads page. */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { STATION_VISIT_EVENT } from "@/lib/events/station-visit";
import {
  JOURNEY_STATION_COPY,
  type JourneyStation,
  VISIBLE_JOURNEY_STATIONS,
  visibleJourneyStation,
} from "@/lib/journey/stations";
import { getAdminSupabase } from "./data";
import { stationFromPayload } from "./lead-journey-source";

export type LeadJourneyStage = "Estimate" | "Documents" | "Questions" | "Form";

/** An opened station or a submitted artefact proves the lead reached it. */
export function stageFromEvidence(
  evidence: readonly JourneyStation[],
): LeadJourneyStage {
  const furthest = evidence.reduce<JourneyStation>((current, station) => {
    const visible = visibleJourneyStation(station);
    return VISIBLE_JOURNEY_STATIONS.indexOf(visible) >
      VISIBLE_JOURNEY_STATIONS.indexOf(current)
      ? visible
      : current;
  }, "estimate");
  return JOURNEY_STATION_COPY[furthest].label as LeadJourneyStage;
}

type ReadResult<T> = PromiseLike<{
  data: T[] | null;
  error: { message: string } | null;
}>;

async function readAll<T>(
  page: (from: number, to: number) => ReadResult<T>,
): Promise<T[]> {
  const rows: T[] = [];
  const size = 1000;
  for (let from = 0; ; from += size) {
    const { data, error } = await page(from, from + size - 1);
    if (error || !data)
      throw new Error(error?.message ?? "Journey read unavailable");
    rows.push(...data);
    if (data.length < size) return rows;
  }
}

/** Scope every read to the current server-paginated rows; never load all leads. */
export async function loadLeadJourneyStages(
  leadIds: readonly string[],
  client: SupabaseClient = getAdminSupabase(),
): Promise<Map<string, LeadJourneyStage | null>> {
  const stages = new Map<string, LeadJourneyStage | null>();
  if (leadIds.length === 0) return stages;
  try {
    const ids = [...new Set(leadIds)];
    const [visits, cis, batches, answers, declarations] = await Promise.all([
      readAll<{ lead_id: string | null; payload: unknown }>((from, to) =>
        client
          .from("events")
          .select("lead_id,payload")
          .in("lead_id", ids)
          .eq("type", STATION_VISIT_EVENT)
          .order("id")
          .range(from, to),
      ),
      readAll<{ lead_id: string | null }>((from, to) =>
        client
          .from("documents")
          .select("lead_id")
          .in("lead_id", ids)
          .eq("document_type", "cis")
          .is("removed_at", null)
          .order("id")
          .range(from, to),
      ),
      readAll<{ lead_id: string | null }>((from, to) =>
        client
          .from("document_batches")
          .select("lead_id")
          .in("lead_id", ids)
          .eq("intake_kind", "statement")
          .is("superseded_at", null)
          .order("id")
          .range(from, to),
      ),
      readAll<{ lead_id: string | null }>((from, to) =>
        client
          .from("question_submissions")
          .select("lead_id")
          .in("lead_id", ids)
          .eq("source", "questions")
          .order("id")
          .range(from, to),
      ),
      readAll<{ lead_id: string | null }>((from, to) =>
        client
          .from("return_declarations")
          .select("lead_id")
          .in("lead_id", ids)
          .order("id")
          .range(from, to),
      ),
    ]);
    const evidence = new Map(ids.map((id) => [id, [] as JourneyStation[]]));
    const add = (id: string | null, station: JourneyStation) => {
      if (id) evidence.get(id)?.push(station);
    };
    for (const row of visits) {
      const station = stationFromPayload(row.payload);
      if (station) add(row.lead_id, station);
    }
    for (const row of cis) add(row.lead_id, "documents");
    for (const row of batches) add(row.lead_id, "documents");
    for (const row of answers) add(row.lead_id, "questions");
    for (const row of declarations) add(row.lead_id, "form");
    for (const id of ids)
      stages.set(id, stageFromEvidence(evidence.get(id) ?? []));
  } catch (error) {
    console.error(
      "[admin] lead journey stage read failed",
      error instanceof Error ? error.message : "unknown error",
    );
    for (const id of leadIds) stages.set(id, null);
  }
  return stages;
}
