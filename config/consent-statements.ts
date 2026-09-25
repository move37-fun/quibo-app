/**
 * The consent wording we show, and its version.
 *
 * NOT to be confused with [config/consent.ts](consent.ts), which is the cookie/PECR
 * layer (Meta Pixel gating). This file is the *marketing and data-processing* consent the
 * subbie ticks on the calculator's capture step — a different legal question with a
 * different record.
 *
 * Why a version id: `leads.consent_statement_version` records which wording a given lead
 * actually agreed to. Without it, editing the copy below silently rewrites what every
 * past consent means — so bump the version when the wording changes and old rows keep
 * pointing at what they were really shown. A version key is enough for our own wording
 * because the text lives in git; imported cohorts snapshot the platform's verbatim
 * wording on their `lead_import_batches` row instead, since a third-party form cannot be
 * re-read historically.
 *
 * Version ids are `web-<YYYY-MM>-<label>` and are append-only in spirit: never re-point
 * an existing id at different text.
 */

export interface ConsentStatement {
  /** Recorded on the lead row. Never reuse an id for changed wording. */
  version: string;
  /** The exact text rendered to the user. */
  text: string;
}

/**
 * The statement on the calculator capture step.
 *
 * REVIEWED AND SETTLED 2026-09-10 — the `TODO(consent-copy)` that sat here since June is
 * closed. ⚠️ It was closed by OUR OWN reasoned decision, recorded in
 * [docs/consent-wording-decision.md](../docs/consent-wording-decision.md) — **not** by an
 * external solicitor, and not by Aaron (consent is not his lane). Do not upgrade that
 * claim to "legal sign-off" when quoting it anywhere. Read the doc before rewording: the
 * reasoning is what makes this text defensible — service contact rests on Art. 6(1)(b)
 * rather than on this tick, PECR consent bites only on *marketing*, and the UTILITY-only
 * template filter in [lib/whatsapp/templates.ts](../lib/whatsapp/templates.ts) is what
 * keeps us on the right side of that line. A reword that ignores any of the three
 * reopens a question this closed.
 *
 * This sentence is load-bearing: `/api/leads` records a WhatsApp permission on the
 * strength of it (`whatsappOptIn: true` for every lead who agrees), so it is the whole
 * evidence base for every new lead's WhatsApp channel. When the wording changes, add a
 * new version id here rather than editing this text in place.
 *
 * VERSION BUMPED 2026-09-10 (web-2026-08-whatsapp -> web-2026-09-reviewed) because the
 * withdrawal route is now NAMED rather than merely asserted: "I can withdraw consent at
 * any time" promised a mechanism without saying what it was, and a promise nobody can act
 * on is the weakest part of a consent record.
 * ⚠️ It says "reply STOP to any WhatsApp message" and NOT "any message" ON PURPOSE. A
 * STOP arriving over **SMS** is still not honoured (the SMS send path has no opt-out
 * check — see .claude/rules/lead-capture.md), so the wider wording would promise a
 * withdrawal route we do not actually have. Widen this sentence only when that gap
 * closes, and then only with a new version id.
 *
 * VERSION BUMPED 2026-08-26 (web-2026-06-interim -> web-2026-08-whatsapp) BECAUSE THE
 * CHANNELS CHANGED, not for cosmetic reasons: WhatsApp was folded into this statement in
 * place of the separate WHATSAPP_OPT_IN_STATEMENT checkbox (now deleted — see git
 * history and docs/superpowers/specs/2026-08-25-whatsapp-opt-in-design.md's dated
 * addendum for why a separate optional checkbox was replaced rather than kept). A
 * pre-ticked or service-gated WhatsApp consent would not be freely given (UK GDPR Art.
 * 7(4)/Recital 32); naming WhatsApp as one of the channels for the service the subbie
 * already asked for is not the same bundling problem.
 */
export const WEB_CONSENT_STATEMENT: ConsentStatement = {
  version: "web-2026-09-reviewed",
  text:
    "I agree that Quibo can use the details I've provided (name, email and mobile " +
    "number) to calculate and confirm my CIS tax refund, and to contact me about it " +
    "by phone, text, WhatsApp or email. I can withdraw consent at any time — reply " +
    "STOP to any WhatsApp message from us, or email hello@quibo.co.uk.",
};

/** The requested one-time launch invitation shown beside the waitlist button. */
export const WAITLIST_WHATSAPP_NOTICE: ConsentStatement = {
  version: "waitlist-2026-09-v1",
  text: "Join the waitlist and we'll use your details to send your private access link by WhatsApp when Quibo is ready. You can reply STOP to any WhatsApp message or email hello@quibo.co.uk to opt out.",
};

/** Append a version here only when the recorded wording really named WhatsApp. */
export const WAITLIST_WHATSAPP_NOTICE_VERSIONS = [
  WAITLIST_WHATSAPP_NOTICE.version,
] as const;
