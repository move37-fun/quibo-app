/**
 * A lead's journey as STAFF need to see it: what they completed, and what they
 * merely opened.
 *
 * PURE. The page resolves the facts; this decides what they mean.
 *
 * WHY TWO SOURCES. Artefacts prove completion and are retroactive, but they are
 * blind to abandonment: a subbie who opens their CIS page and uploads nothing
 * looks exactly like one who never clicked the link. `station_viewed` rows
 * supply that half, and only that half.
 *
 * ⚠️ COMPLETED BEATS REACHED. Both are usually true of a finished step, and
 * reporting such a step as "reached" would read as a stall.
 */
import {
  hasArtifact,
  JOURNEY_STATION_COPY,
  JOURNEY_STATIONS,
  type JourneyKnowledge,
  type JourneyStation,
} from "@/lib/journey/stations";

/** How far a lead got with one station. */
export type StationProgress = "completed" | "reached" | "not_reached";

/** One station, resolved for the admin view. */
export interface LeadJourneyStation {
  station: JourneyStation;
  label: string;
  progress: StationProgress;
}

/**
 * Resolve all six stations for one lead.
 *
 * `knowledge` is `unreadable` when the lead exists but the counts failed. That
 * yields no completions, deliberately: claiming nothing was done is a smaller
 * lie than rendering zeros as fact, and the visits are still true.
 */
export function leadJourneyFrom(
  knowledge: JourneyKnowledge,
  visited: ReadonlySet<JourneyStation>,
): LeadJourneyStation[] {
  return JOURNEY_STATIONS.map((station) => ({
    station,
    label: JOURNEY_STATION_COPY[station].label,
    progress: hasArtifact(station, knowledge)
      ? "completed"
      : visited.has(station)
        ? "reached"
        : "not_reached",
  }));
}
