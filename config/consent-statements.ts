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
 * before launch. See notes. When the wording changes, add a new version id here rather
 * than editing this text in place.
 */
export const WEB_CONSENT_STATEMENT: ConsentStatement = {
  version: "web-2026-06-interim",
  text:
    "I agree that Quibo can use the details I've provided (name, email and mobile " +
    "number) to calculate and confirm my CIS tax refund, and to contact me about it " +
    "by phone, text or email. I can withdraw consent at any time.",
};

/**
 * The OPTIONAL WhatsApp channel opt-in, asked on the same capture step and recorded
 * separately from the marketing consent above.
 *
 * SEPARATE FROM WEB_CONSENT_STATEMENT ON PURPOSE. That statement is the consent required
 * to proceed and names "phone, text or email"; WhatsApp is a channel the subbie may
 * decline while still asking us for their figure. Bundling an optional channel into the
 * consent that gates the service is what UK GDPR Art. 7(4) is unhappy about, and it would
 * also make a refusal indistinguishable from abandoning the form.
 *
 * ITS OWN VERSION ID, so the two can be re-worded independently: widening the marketing
 * statement must not silently restate what a past WhatsApp opt-in meant, or the reverse.
 *
 * TODO(consent-copy): interim wording — get sign-off from Aaron and confirm it against
 * WhatsApp Business Policy's opt-in guidance. When the wording changes, add a new version
 * id here rather than editing this text in place.
 */
export const WHATSAPP_OPT_IN_STATEMENT: ConsentStatement = {
  version: "web-whatsapp-2026-08-interim",
  text:
    "Message me on WhatsApp about my claim, using the mobile number above. " +
    "This is optional — leave it unticked and we'll stick to phone, text and email.",
};
