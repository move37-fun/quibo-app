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
  type JourneyKnowledge,
  type JourneyStation,
  VISIBLE_JOURNEY_STATIONS,
  visibleJourneyStation,
} from "@/lib/journey/stations";

/**
 * How far a lead got with one station.
 *
 * `unknown` covers a lead whose counts are `unreadable`: we cannot tell
 * `completed` from `reached` from `not_reached`, so we must not assert any of
 * them. See `leadJourneyFrom` below.
 */
export type StationProgress =
  | "completed"
  | "reached"
  | "not_reached"
  | "unknown";

/** One station, resolved for the admin view. */
export interface LeadJourneyStation {
  station: JourneyStation;
  label: string;
  progress: StationProgress;
}

/**
 * Resolve the customer-visible stations for one lead.
 *
 * `knowledge` is `unreadable` when the lead exists but the counts failed.
 * Every station then reports `unknown`, never `not_reached` (or `reached`,
 * even where a visit row exists): a visit alone cannot distinguish "opened
 * and sent" from "opened and sent nothing", and asserting either "Not
 * reached" or "Opened, nothing sent" while the counts are unreadable is the
 * same false claim this card exists to avoid, just in a smaller font. The
 * estimate station is included in this: it looks derivable from the lead
 * row being viewed, but reporting it as done while every other count failed
 * would be an inconsistent, half-trusted read of the very knowledge we just
 * said we could not trust.
 */
export function leadJourneyFrom(
  knowledge: JourneyKnowledge,
  visited: ReadonlySet<JourneyStation>,
): LeadJourneyStation[] {
  const visibleVisits = new Set([...visited].map(visibleJourneyStation));
  return VISIBLE_JOURNEY_STATIONS.map((station) => ({
    station,
    label: JOURNEY_STATION_COPY[station].label,
    progress:
      knowledge.kind !== "known"
        ? "unknown"
        : hasArtifact(station, knowledge)
          ? "completed"
          : visibleVisits.has(station)
            ? "reached"
            : "not_reached",
  }));
}
