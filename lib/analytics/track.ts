/**
 * Single analytics abstraction. Every event in the app flows through `track()`.
 *
 * The default tracker POSTs each event to /api/events (fire-and-forget) so it lands
 * in the Supabase `events` table — the browser can't write that table directly (it's
 * server-only, same trust boundary as /api/leads). To wire a different provider
 * (PostHog, Segment, GA4, …) implement the `Tracker` interface and pass it to
 * `setTracker()` once, at app start — no call sites change.
 */

export type TrackEvent =
  | "calc_done"
  | "lead_captured"
  | "page_view"
  // Fired when the £90k VAT gate blocks a calculation (out-of-scope, high-value lead).
  | "calc_vat_gate"
  // Fired when the REGION gate blocks a calculation: the subbie's main home is in a
  // region we hold no signed-off band table for (Scotland today). Carries `region`,
  // so refused demand is countable per region — this is the only signal that a market
  // we have declined is being asked for, since a gated subbie never reaches calc_done
  // and no lead row is written.
  | "calc_region_gate"
  // Fired when a subbie opts into the post-estimate "help me file my return" step.
  | "file_help_opened"
  // Fired when a subbie opens the box-by-box SA103S assist from the file-help intro.
  | "hmrc_box_guide_opened"
  // Fired when a subbie opens the "prepare my return" step from the file-help intro —
  // the step that ends in a choice of how to file (see filing_route_chosen below), not
  // print-and-post alone. Bare event — trade/town only, NEVER a monetary/tax/personal figure.
  | "prepared_return_opened"
  // Fired when the subbie picks how to file a prepared return: "online" (box by box, into
  // their own HMRC account, deadline 31 January) or "post" (the printed SA100 + SA103S,
  // deadline 31 October). Bare event — trade/town + the route only, NEVER a monetary, tax or
  // personal figure, exactly like prepared_return_opened. `route` is the point of it: it is
  // the only signal of whether the online path — and so the November-to-January season — is
  // actually being used.
  //
  // Two facts anyone reading this metric needs. First, "post" fires on CLICK, before the PDF
  // request resolves, so this measures the subbie's INTENT to file that way, not a delivered
  // file. Second, it is de-duplicated per CALCULATOR SESSION, not per attempt: Calculator.tsx
  // guards it against firing twice for the same route, and that guard deliberately survives a
  // full exit back to the file-help intro and a fresh re-entry through the declaration gate —
  // a subbie who leaves and comes back to choose the same route again is still one subbie
  // making one choice, and counting them again would inflate the metric. So this is a count
  // of subbies choosing a route, not of button presses.
  | "filing_route_chosen";

/** Arbitrary, JSON-serialisable event payload. */
export type TrackPayload = Record<string, unknown>;

/**
 * Who/what the event belongs to. `sessionId` is the anonymous browser session
 * (see lib/session.ts); `leadId` is set once the lead is known (lead_captured).
 */
export interface TrackContext {
  sessionId?: string;
  leadId?: string;
}

export interface Tracker {
  track(
    event: TrackEvent,
    payload?: TrackPayload,
    context?: TrackContext,
  ): void;
}

/**
 * Default implementation — POSTs to /api/events, never blocking and never throwing.
 * A tracking failure must never break the calculator or form submission, so the
 * promise is fire-and-forget with its rejection swallowed.
 */
const httpTracker: Tracker = {
  track(event, payload, context) {
    if (typeof window === "undefined") return; // browser-only; nothing to POST server-side
    try {
      void fetch("/api/events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // keepalive lets the request outlive a navigation (e.g. a click-through after capture).
        keepalive: true,
        body: JSON.stringify({
          type: event,
          sessionId: context?.sessionId,
          leadId: context?.leadId,
          payload,
        }),
      }).catch(() => {});
    } catch {
      // Never let tracking throw into a user-facing flow.
    }
  },
};

let activeTracker: Tracker = httpTracker;

/** Swap the active tracker (e.g. at app bootstrap). */
export function setTracker(tracker: Tracker): void {
  activeTracker = tracker;
}

/** Emit an analytics event through the active tracker. */
export function track(
  event: TrackEvent,
  payload?: TrackPayload,
  context?: TrackContext,
): void {
  activeTracker.track(event, payload, context);
}
