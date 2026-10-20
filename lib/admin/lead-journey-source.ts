/**
 * Pull visited stations out of a lead's raw event rows.
 *
 * PURE, and deliberately defensive: `lib/admin/lead-detail.ts` returns events as
 * `Record<string, unknown>[]` straight from the database, so the payload is
 * untyped JSON. A malformed row must be ignored, never thrown on: this feeds an
 * admin page whose other cards are unrelated, and one bad row should not blank
 * the lead.
 */
import { STATION_VISIT_EVENT } from "@/lib/events/station-visit";
import {
  JOURNEY_STATIONS,
  type JourneyStation,
  visibleJourneyStation,
} from "@/lib/journey/stations";

const isStation = (v: unknown): v is JourneyStation =>
  typeof v === "string" && (JOURNEY_STATIONS as readonly string[]).includes(v);

/** Historical visit names written before the customer journey was consolidated. */
const LEGACY_DOCUMENT_STATIONS = new Set(["cis_documents", "bank_documents"]);

/**
 * Read a station out of one event payload, or null if it is not a valid one.
 *
 * Exported because the aggregate counts (lib/admin/journey-counts.ts) parse the
 * same rows for a different grouping. One parser, so the two views cannot
 * disagree about which rows count.
 */
export function stationFromPayload(payload: unknown): JourneyStation | null {
  if (!payload || typeof payload !== "object") return null;
  const station = (payload as Record<string, unknown>).station;
  if (typeof station === "string" && LEGACY_DOCUMENT_STATIONS.has(station)) {
    return "documents";
  }
  return isStation(station) ? visibleJourneyStation(station) : null;
}

/** The set of stations this lead has been served a page for. */
export function visitedStationsFrom(
  events: readonly Record<string, unknown>[],
): Set<JourneyStation> {
  const visited = new Set<JourneyStation>();

  for (const row of events) {
    if (row.type !== STATION_VISIT_EVENT) continue;
    const station = stationFromPayload(row.payload);
    if (station) visited.add(station);
  }

  return visited;
}
