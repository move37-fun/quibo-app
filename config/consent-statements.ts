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
 * past consent means. The wording here is still interim (see the TODO), so that edit is
 * coming — bump the version when it lands and old rows keep pointing at what they were
 * really shown. A version key is enough for our own wording because the text lives in
 * git; imported cohorts snapshot the platform's verbatim wording on their
 * `lead_import_batches` row instead, since a third-party form cannot be re-read
 * historically.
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
 * TODO(consent-copy): interim wording — get legal sign-off and link the Privacy Policy
 * before launch. See notes. **This now carries more weight than a wording review usually
 * would**: since the version bump below, `/api/leads` records a WhatsApp permission on
 * the strength of this exact sentence (`whatsappOptIn: true` for every lead who agrees to
 * it), so sign-off on this text is sign-off on that channel too. When the wording
 * changes, add a new version id here rather than editing this text in place.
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
  version: "web-2026-08-whatsapp",
  text:
    "I agree that Quibo can use the details I've provided (name, email and mobile " +
    "number) to calculate and confirm my CIS tax refund, and to contact me about it " +
    "by phone, text, WhatsApp or email. I can withdraw consent at any time.",
};
