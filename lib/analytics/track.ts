/**
 * Single analytics abstraction. Every event in the app flows through `track()`.
 *
 * The default tracker POSTs each event to /api/events (fire-and-forget) so it lands
 * in the Supabase `events` table — the browser can't write that table directly (it's
 * server-only, same trust boundary as /api/leads). To wire a different provider
 * (PostHog, Segment, GA4, …) implement the `Tracker` interface and pass it to
 * `setTracker()` once, at app start — no call sites change.
 */

import { resolveEventSessionId } from "@/lib/session";

export type TrackEvent =
  | "calc_done"
  | "lead_captured"
  // Written once from the waitlist capture route after a new membership is saved.
  // The generic browser response never reveals whether an address was already on file.
  | "waitlist_joined"
  | "page_view"
  // Fired SERVER-SIDE by lib/events/station-visit.ts, NOT by track(), when a
  // journey page is served to a known lead. Listed here so the event vocabulary
  // stays in one place; nothing in this file emits it.
  | "station_viewed"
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
  // Fired when a subbie takes the "send us your statements" CTA from the file-help intro —
  // the route into the DOCUMENT journey. Bare event: trade/town only, NEVER a monetary,
  // tax or personal figure, exactly like prepared_return_opened.
  //
  // ⚠️ IT REPLACED prepared_return_opened ON THAT SCREEN, so the two are a BEFORE/AFTER
  // pair, not alternatives to sum. The self-reported filing branch closed for good on
  // 10 Sep 2026 (finding 13): `prepared_return_opened` has no producer left in the
  // calculator at all, not merely a flag turned off. So a funnel that adds them together
  // double-counts nothing today but silently changes meaning at that date — split any
  // file-help conversion series on it rather than spanning it.
  | "file_help_send_statements"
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
  | "filing_route_chosen"
  // Fired once when the cookie banner is ANSWERED — accept, reject, or a saved
  // preference — carrying `granted`, the `category`, the cookie `version`, plus
  // `changed` and `sessionKnown`. Bare: the choice and nothing else, no
  // identifier beyond the session id on the row.
  //
  // This is the only record that a choice was made at all. `quibo_consent` is a
  // client-only cookie that is never sent to us, so without this event the Meta
  // Pixel's coverage is unmeasurable in BOTH directions — we can neither say
  // what fraction of visitors it sees nor sanity-check Meta's own reporting
  // against ours. It reaches the server because /api/events is NOT itself
  // consent-gated, which is what lets it record the REJECTION: the half that
  // matters, and the half a consent-gated tracker can never see.
  //
  // Two things a reader needs before counting these rows. `changed` is true when
  // a stored choice already existed, i.e. someone re-opened the banner from the
  // footer and decided again — count first decisions only, or one person shows
  // up as several. And `sessionKnown` is false when the banner was answered
  // outside the calculator, where no `qb_sid` exists: those rows carry a
  // one-shot id minted for that POST alone (see lib/session.ts), so they must
  // never be joined or counted as distinct visitors. Coverage per actual signup
  // is a different quantity and comes off `lead_captured.consentAnalytics`,
  // not from these counts.
  | "consent_choice"
  // The account gate — the optional "Email me a sign-in link →" CTA that used to live on
  // the calculator's done screen, which is where the signup gate was decided to sit
  // (docs/signup-gate-position.md). Bare: trade/town only, never a figure.
  //
  // ⛔ NO PRODUCER TODAY, AND NOT MERELY A FLAG TURNED OFF. The done screen and DoneStep —
  // the component that drew this CTA and fired both this event and account_prompt_clicked
  // below — were deleted along with the rest of the calculator's ending. Nothing in the app
  // emits either event any more. The event name and its payload shape stay defined, unfired,
  // because a later stage re-instruments the equivalent screen and should pick this signal
  // back up rather than invent a new one.
  //
  // lib/analytics/signup-batch.ts documents this pair as the surviving signup-gate intent
  // signal, and scripts/read-signup-batch.mts (`npm run read:signup-batch`) reads them
  // straight off the `events` table — that script will return NO NEW ROWS from now until the
  // replacement screen ships. An empty read means this, not a broken script.
  //
  // The rest of this note is how it worked while the done screen still fired it, kept for
  // whoever re-instruments the equivalent screen. It fired on the TRANSITION into the done
  // screen, not on rendering it, and only when the CTA was genuinely DRAWN — three
  // conditions the deleted `signInCtaDrawn` gate checked in the calculator: accounts
  // enabled here, provisioning actually reported an account for this capture, and a live
  // upload token held
  // (it authenticates the send, and is never persisted). A RESTORE into the done screen
  // fired nothing — a refresh would otherwise have inflated the denominator of the gate's
  // own conversion rate. And it was de-duplicated per CALCULATOR SESSION, so a subbie who
  // bounced to the file-help intro and back was one person shown one prompt, not two.
  //
  // ⚠️ DO NOT MEASURE INTENT BY JOINING TO auth.users. Rows here predate web capture
  // provisioning the account unconditionally, so joining to auth.users now over-reports "saw
  // the offer and declined" — see the VOID notice in docs/signup-gate-position.md. This PAIR
  // of events is the surviving intent signal: `shown` the denominator, `clicked` the
  // numerator.
  | "account_prompt_shown"
  // Historical design, kept for whoever re-instruments the account gate — see the NO
  // PRODUCER TODAY note on account_prompt_shown above, which applies here too. It fired on
  // the CLICK, before the sign-in-link request (POST /api/upload/sign-in-link) resolved, so
  // it measured intent to register rather than a completed signup — the same relationship
  // filing_route_chosen's "post" has to a delivered PDF. The click no longer navigated
  // anywhere (it used to go to /signup); the default tracker still sets `keepalive`
  // unconditionally on every event, but that property wasn't what this one needed.
  //
  // A FIRST PRESS ONLY. The CTA reported the click while its send state was `idle` and not
  // on the retry its own `rateLimited`/`error` copy invited, so a rate-limited hour could not
  // push this numerator past the once-per-session `shown` it was read against. Nothing else
  // needed a guard: `sent` removed the button, and a reload lost the upload token, so the CTA
  // was not drawn — the same condition that kept `shown` silent, which is what kept the two
  // sides comparable.
  | "account_prompt_clicked"
  // A customer turned two-step sign-in on or off, and a failed challenge.
  //
  // These three exist to answer ONE question: what share of customers actually
  // enrol while MFA is optional. That adoption rate is the input to the
  // deferred mandatory-vs-optional decision (config/mfa.ts), so measuring it
  // is what makes that call answerable with data rather than a guess — and
  // `mfa_challenge_failed` is the counterweight, since an enrolment rate worth
  // acting on has to come with the friction it causes.
  //
  // NO PAYLOAD, deliberately. A factor id is session material, and an
  // enrolment count is derivable from the rows themselves. These fire from
  // /dashboard and /login/verify, which are not consent-suppressed, so they
  // carry `sessionKnown` like everything else — expect most rows to be
  // unjoinable and count them rather than joining them.
  | "mfa_enrolled"
  | "mfa_unenrolled"
  | "mfa_challenge_failed";

/** Arbitrary, JSON-serialisable event payload. */
export type TrackPayload = Record<string, unknown>;

/**
 * Who the event belongs to. `leadId` is set once the lead is known.
 *
 * There is deliberately NO `sessionId` here: `track()` resolves it (see below),
 * so a call site cannot supply one. That is what stops a component holding an
 * id minted before consent was given and stamping it on every event.
 */
export interface TrackContext {
  leadId?: string;
}

/** What actually reaches a Tracker — the caller's context plus the resolved session. */
export interface ResolvedTrackContext extends TrackContext {
  sessionId: string;
}

export interface Tracker {
  track(
    event: TrackEvent,
    payload?: TrackPayload,
    context?: ResolvedTrackContext,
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

/**
 * Emit an analytics event through the active tracker.
 *
 * THE ONE DOOR the analytics session id comes through. Callers do not supply
 * it: it is resolved here, at fire time, from the consent choice standing at
 * that moment (see lib/session.ts). Two things follow that the old
 * caller-supplied shape could not give us.
 *
 * A component can no longer hold an id minted before the banner was answered —
 * which is exactly what the calculator used to do, stamping a non-consented
 * `qb_sid` on every event from `calc_done` onwards. And because consent is read
 * per event rather than per mount, someone who accepts or withdraws mid-visit
 * is honoured from the next event, with no remount needed.
 *
 * `sessionKnown` is stamped into the payload from the same resolution that
 * produced the id, so the two can never disagree. It is false on rows whose id
 * was minted for that event alone: count those, never join them, and never read
 * them as distinct visitors.
 */
export function track(
  event: TrackEvent,
  payload?: TrackPayload,
  context?: TrackContext,
): void {
  const session = resolveEventSessionId();
  activeTracker.track(
    event,
    { ...payload, sessionKnown: session.known },
    { ...context, sessionId: session.id },
  );
}
