/**
 * The SECOND door into the `events` table, for journey progress.
 *
 * ⛔ NOT ANALYTICS, AND DELIBERATELY NOT `track()`. `track()` is browser-only by
 * construction (it returns early when `window` is undefined), so any
 * server-recorded event bypasses it necessarily. Rather than smuggle that, this
 * is a named door with different rules: no consent gate, no browser session, no
 * `sessionKnown`. It records that we served a journey page to a lead who is
 * holding our link, which is first-party record-keeping about a claim they asked
 * us to handle, not telemetry about a visitor.
 *
 * WHY THE LEAD ID NEVER LEAVES THE SERVER. Attributing this from the browser
 * would need the lead id in the browser, which Stage 1 deliberately removed (see
 * components/journey/JourneyRail.tsx). Every call site already resolves the lead
 * server-side from the token or the session.
 *
 * ⚠️ IT IS AWAITED. On Cloudflare Workers an un-awaited promise can be dropped
 * when the response finishes, so fire-and-forget would land only sometimes. It
 * must never throw into a render, hence the catch-all.
 */
import { getEventStore } from "@/lib/events/store";
import type { JourneyStation } from "@/lib/journey/stations";

/** The one event type this door writes. */
export const STATION_VISIT_EVENT = "station_viewed";

/**
 * Sentinel for the NOT NULL `events.session_id`, which these rows have no honest
 * value for.
 *
 * ⚠️ NEVER PUT `qb_sid` HERE. It is the functional cookie, held by anyone who
 * captured a lead, so using it would stitch journey rows to someone who declined
 * analytics. Nothing reads `events.session_id` today; this constant is what a
 * future reader excludes on if that changes.
 */
export const STATION_VISIT_SESSION = "server:station-visit";

/** Record that `leadId` was served the page for `station`. Never throws. */
export async function recordStationVisit(
  leadId: string,
  station: JourneyStation,
): Promise<void> {
  try {
    await getEventStore().save({
      type: STATION_VISIT_EVENT,
      sessionId: STATION_VISIT_SESSION,
      leadId,
      payload: { station },
    });
  } catch {
    // A progress record must never break a subbie's upload page.
  }
}
