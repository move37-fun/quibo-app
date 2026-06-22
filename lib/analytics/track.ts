/**
 * Single analytics abstraction. Every event in the app flows through `track()`.
 *
 * Today it's a console stub. To wire a real provider (PostHog, Segment, GA4,
 * a Cloudflare Worker endpoint, …) implement the `Tracker` interface and pass
 * it to `setTracker()` once, at app start — no call sites change.
 */

export type TrackEvent = "calc_done" | "lead_captured" | "page_view";

/** Arbitrary, JSON-serialisable event payload. */
export type TrackPayload = Record<string, unknown>;

export interface Tracker {
  track(event: TrackEvent, payload?: TrackPayload): void;
}

/** Default implementation — logs to the console. Replace via setTracker(). */
const consoleTracker: Tracker = {
  track(event, payload) {
    if (typeof console !== "undefined") {
      // eslint-disable-next-line no-console
      console.info(`[track] ${event}`, payload ?? {});
    }
  },
};

let activeTracker: Tracker = consoleTracker;

/** Swap the active tracker (e.g. at app bootstrap). */
export function setTracker(tracker: Tracker): void {
  activeTracker = tracker;
}

/** Emit an analytics event through the active tracker. */
export function track(event: TrackEvent, payload?: TrackPayload): void {
  activeTracker.track(event, payload);
}
