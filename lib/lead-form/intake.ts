/**
 * Facebook lead form → account → lead → link → WhatsApp, as ONE sequence.
 *
 * Lives here rather than in the route because the ORDER carries the safety
 * properties, and those deserve unit tests that do not need HTTP:
 *
 *   0. Create the auth account. NOT fatal if it fails — see below.
 *   1. INSERT the lead (never upsert). A unique violation on
 *      leads_consent_evidence_ref_key means this leadgen id was already handled, so
 *      we stop WITHOUT sending. An upsert would swallow that signal and re-message a
 *      real person on every n8n retry.
 *   2. Mint the token, and send people who can continue to Documents. An
 *      out-of-scope or no-refund estimate still opens its explanatory gate.
 *      ONE token either way (see lib/estimate/link.ts).
 *   3. Audit, THEN disclose — fail-closed, matching the three routes that hand out a
 *      credential (file-url, login-link, admin cis-documents/link).
 *   4. Send, unless EITHER consent rule refuses — the form's wording must have named
 *      WhatsApp as a channel, AND nobody matching this lead may be on file as declined.
 *      Neither a refusal nor a send failure destroys the lead or the link.
 *
 * Called by an unattended n8n webhook, so nothing here throws: every outcome is a
 * value the caller can report back into the sheet.
 */

import "server-only";
import { TAX_YEAR } from "@/config/tax-rates";
import { UPLOAD_TOKEN_TTL_HOURS } from "@/config/uploads";
import { logAdminAction } from "@/lib/admin/audit";
import { createCustomerAccount } from "@/lib/auth/customer-account";
import { createAdPaymentLink } from "@/lib/billing/ad-payment-link";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { declaredEstimateFrom } from "@/lib/estimate/declared-estimate";
import { estimateLinkFor } from "@/lib/estimate/link";
import type { AdTemplates } from "@/lib/lead-form/ad-templates";
import { LEAD_FORM_PRODUCT, LEAD_FORM_SOURCE } from "@/lib/lead-form/source";
import type { ConsentProvenance } from "@/lib/leads/consent-provenance";
import { getLeadStore } from "@/lib/leads/store";
import { AD_OFFER, type PaidAdOffer } from "@/lib/marketing/ad-offer";
import type { MarketingOffer } from "@/lib/marketing/offer-video";
// The template routing, the consent gates and the outbound record all moved to this
// one module on 22 Sep 2026 so web capture could reuse them rather than copy them.
import { sendIntakeLink } from "@/lib/whatsapp/intake-send";

export interface LeadFormIntakeInput {
  /** Trusted ad-specific template selection resolved from server configuration. */
  adTemplates?: AdTemplates;
  /** Trusted n8n campaign offer. Absent keeps the existing pay-at-end journey. */
  offer?: PaidAdOffer;
  /** Server-selected presentation only; never chooses a price. */
  marketingOffer?: MarketingOffer;
  /** Meta's own id for the submission — the consent evidence, and the idempotency key. */
  leadgenId: string;
  name: string;
  mobile: string;
  email: string;
  /** The `lead_import_batches` row holding this form's cohort-level provenance. */
  batchId?: string;
  /** Trusted form configuration supplied by the route, never by the caller. */
  consentProvenance?: ConsentProvenance;
  /**
   * When the subbie actually submitted the form (ISO-8601), from Meta's own
   * `created_time`. OPTIONAL, falling back to now.
   *
   * It matters because `leads.consent_at` is documented as the FORM-SUBMISSION moment
   * — historical intake normalised Meta's value to UTC for exactly that
   * reason — so the imported July rows hold real submission times. A sheet-watching
   * n8n run can fire hours later, and a processing time written into that column would
   * be INDISTINGUISHABLE from a submission time, quietly degrading the one field that
   * has to be defensible under UK GDPR Art. 7(1). The fallback exists so a caller with
   * nothing to offer still gets a value, never so a caller can skip one it has.
   */
  consentAt?: string;
  /** Attribution, not a legal claim — so unlike `source` these DO come from the caller. */
  campaign?: string;
  ref?: string;
  /**
   * Whether the FACEBOOK FORM's own consent wording named WhatsApp as a channel.
   *
   * DECLARED, NOT DERIVED — and the distinction is the whole point. The route READS a
   * boolean the operator recorded on the batch when they minted it
   * (`lead_import_batches.whatsapp_named_in_consent`), having read the form's wording
   * themselves. Nothing parses the snapshotted statement: two generations of matcher
   * tried, and each failed in BOTH directions — one read "we will not contact you on
   * WhatsApp" as permission, the next read "you can message us on WhatsApp" as
   * permission while refusing Quibo's own live consent wording. Do not reintroduce an
   * inference here, not even as a fallback or a hint.
   *
   * The column is three-state and NULL means NEVER DECLARED (a batch predating it, or
   * a CSV import, which is not asked). The route collapses NULL to `false` here: never
   * asked is no permission. Still never sent by the caller, and never hardcoded.
   *
   * It does TWO things, and the second is the one that matters. False leaves
   * `whatsappOptIn` UNDEFINED (never asked), not false (withdrawn) — those two states
   * mean different things and only one of them is a withdrawal. And false BLOCKS THE
   * SEND outright: `null` is allowed by the decline rule by design, so without this the
   * whole batch would be messaged on a consent that never named the channel.
   */
  whatsappNamedInConsent: boolean;
  /**
   * Monthly pay the subbie declared on the form, as received (net of CIS). OPTIONAL,
   * because the earnings question is newer than this sequence.
   *
   * It is stored on the lead and checked before choosing the destination. A lead
   * with a normal estimate goes straight to Documents; an out-of-scope or
   * no-refund result still opens the estimate page, where the gate is explained.
   */
  declaredMonthlyPay?: number;
}

export type LeadFormIntakeResult =
  /** The lead is captured and the link minted, whether or not the message went. */
  | { status: "created"; leadId: string; link: string; messageSent: boolean }
  /** This leadgen id has been handled before. Nothing was written, nothing was sent. */
  | { status: "duplicate"; leadId: string }
  /** Nothing usable happened; the caller should surface it for a human. */
  | {
      status: "refused";
      reason: "not_configured" | "audit_unavailable" | "failed";
      /**
       * Whether re-POSTing the same input (n8n's only retry strategy) can heal this.
       *
       * TRUE only for the one refusal that happens BEFORE any row exists — the
       * generic save failure below. A retry there is a normal fresh insert attempt.
       *
       * FALSE for every refusal that happens AFTER the lead row exists (the mint
       * failure, the audit failure, and a duplicate whose existing row could not be
       * re-read): a retry of any of those re-POSTs the same leadgenId, lands on the
       * duplicate branch, and returns `{status:"duplicate"}` — which sends nothing.
       * The route must not infer this from `reason` (both `true` and `false` cases
       * can carry reason "failed") — it is set here, at the return site that
       * actually knows whether the insert happened.
       */
      retryable: boolean;
    };

export async function runLeadFormIntake(
  input: LeadFormIntakeInput,
): Promise<LeadFormIntakeResult> {
  // Create the customer's auth account UP FRONT, so they never meet a signup form.
  //
  // ⚠️ THIS IS NOT WHAT REMOVES THE FRICTION, and it must not be mistaken for it.
  // /signup asks for no password and no name — it is signInWithOtp with
  // shouldCreateUser: true — so an existing account saves the subbie nothing on its
  // own. What it buys is: no signup CONCEPT, an account email guaranteed to match the
  // Facebook form's exactly (no typo, no mismatch against findAdoptableCases), and the
  // ability to greet them by name. The step it removes is delivered by the one-tap
  // sign-in link, not by this.
  //
  // NOT fatal if it fails. A lead with no account can still upload through the token
  // and sign in later via shouldCreateUser: true, so refusing the whole intake here
  // would throw away a real lead to protect a convenience.
  const account = await createCustomerAccount(input.email, input.name);
  if (!account.ok) {
    console.error("[lead-form] account pre-creation failed; continuing", {
      reason: account.reason,
    });
  }

  const saved = await getLeadStore().save({
    // These rows never chose a trade and never saw a calculator, so they carry the
    // same product/source the imported Meta cohort already carries in production —
    // defined by the shared lead-form source contract.
    product: LEAD_FORM_PRODUCT,
    source: LEAD_FORM_SOURCE,
    cohort: input.offer ? AD_OFFER[input.offer].cohort : undefined,
    marketingOffer: input.marketingOffer,
    // Attribution comes from the caller; the consent provenance below never does.
    campaign: input.campaign,
    ref: input.ref,
    name: input.name,
    mobile: input.mobile,
    email: input.email,
    consent: true,
    // The form-submission moment where the caller knows it; otherwise now — see the
    // input type for why that distinction is not cosmetic.
    consentAt: input.consentAt ?? new Date().toISOString(),
    // SERVER-DETERMINED, never read from the caller — the same rule /api/leads
    // follows. A caller able to name its own consent method could claim its consent
    // came from somewhere it never did, which is the one field that has to be
    // defensible under UK GDPR Art. 7(1).
    consentMethod: "meta_lead_form",
    // The idempotency key. Stored VERBATIM (Meta's `l:` tag included) because the
    // export is the evidence and stripping it is a lossy reinterpretation — matching
    // what the cohort importer already wrote for the July rows.
    consentEvidenceRef: input.leadgenId,
    // The verbatim wording shown on the form is snapshotted on the BATCH, not per
    // row, which is why consentStatementVersion (our own copy's version key) stays
    // absent here.
    importBatchId: input.batchId,
    consentProvenance: input.consentProvenance,
    // ASSUMED, and recorded as such. The Facebook form collects name, phone and
    // email only. 2025/26 is the only year with signed-off figures, so this is the
    // only year lib/recompute could process regardless — but it is a guess about the
    // subbie's claim, so it must not look like an answer.
    taxYear: TAX_YEAR,
    taxYearSource: "assumed",
    // THREE-STATE (see the Lead type): true = agreed, absent = never asked, false =
    // withdrawn. Only `false` blocks a WhatsApp send, so a form whose consent wording
    // simply never mentioned WhatsApp must leave this UNDEFINED — writing false would
    // record a withdrawal nobody ever made.
    whatsappOptIn: input.whatsappNamedInConsent ? true : undefined,
    // The one lead-form answer that is not follow-up metadata: it drives the figure on
    // the estimate page. Undefined when the form did not ask.
    declaredMonthlyPay: input.declaredMonthlyPay,
  });

  // The duplicate check comes BEFORE the generic failure check, because a duplicate
  // arrives as ok:false and is not a failure — it is this sequence recognising its own
  // earlier run. Returning here is what stops a retried n8n delivery messaging a real
  // person a second time.
  if (saved.duplicateEvidenceRef) {
    if (!saved.id) {
      // The row exists but could not be re-read, so we have no honest id to return.
      // Refuse rather than report a `duplicate` with a fabricated lead id — either
      // way nothing is sent, and a retry lands on this same branch harmlessly.
      console.error("[lead-form] duplicate lead could not be re-read", {
        leadgenId: input.leadgenId,
      });
      // The row exists (this IS a duplicate), so a retry re-hits this same branch and
      // never sends. NOT retryable.
      return { status: "refused", reason: "failed", retryable: false };
    }
    return { status: "duplicate", leadId: saved.id };
  }
  // No row was inserted — this is the ONLY refusal that happens before any side
  // effect, so it is the ONLY one where a retry is a normal, safe fresh attempt.
  if (!saved.ok || !saved.id)
    return { status: "refused", reason: "failed", retryable: true };

  if (input.offer) {
    const paymentLink = await createAdPaymentLink(saved.id, input.offer);
    if (!paymentLink)
      return { status: "refused", reason: "failed", retryable: false };
    const recorded = await logAdminAction({
      action: "ad_payment_link_generated",
      actor: null,
      subjectType: "lead",
      subjectId: saved.id,
      leadId: saved.id,
      metadata: {
        ttlHours: UPLOAD_TOKEN_TTL_HOURS,
        via: "lead_form_automation",
      },
    });
    if (!recorded)
      return {
        status: "refused",
        reason: "audit_unavailable",
        retryable: false,
      };
    const { messageSent } = await sendIntakeLink({
      leadId: saved.id,
      mobile: input.mobile,
      name: input.name,
      declaredMonthlyPay: String(input.declaredMonthlyPay ?? ""),
      link: paymentLink.url,
      whatsappNamedInConsent: input.whatsappNamedInConsent,
      source: "ad_payment",
      adTemplates: input.adTemplates,
    });
    return {
      status: "created",
      leadId: saved.id,
      link: paymentLink.url,
      messageSent,
    };
  }

  const minted = await getCisDocumentStore().createUploadLink(saved.id);
  if (!minted.ok || !minted.link) {
    // Branch on `reason`, never the human copy in `error` — an unset BASE_URL is an
    // operator problem worth naming, everything else is just a failure. The lead row
    // already exists at this point (only the mint failed), so a retry would re-hit
    // the duplicate branch and never send — NOT retryable.
    return {
      status: "refused",
      reason: minted.reason === "not_configured" ? "not_configured" : "failed",
      retryable: false,
    };
  }

  // WHERE THE LINK LANDS THEM: go directly to Documents unless the calculated
  // outcome needs the estimate page to explain an out-of-scope or no-refund gate.
  //
  // ONE VALUE FOR ALL FIVE USES, computed here rather than at the send call, because it
  // is also what is reported back to the caller and written into the sheet. A message
  // link and a sheet link that disagree would send a human following up by hand to a
  // different page than the automation used.
  //
  // The mint supplies the absolute /upload/<token> URL, so appending /documents
  // retains the same credential. If the stepped journey is disabled later, that
  // route redirects to the flag-off Documents page at /upload/<token>.
  const outcome =
    input.declaredMonthlyPay === undefined
      ? null
      : declaredEstimateFrom(String(input.declaredMonthlyPay));
  const needsEstimateGate =
    outcome?.kind === "vat" ||
    outcome?.kind === "region" ||
    (outcome?.kind === "estimate" && outcome.estimate.noRefundDue);
  const estimateLink =
    needsEstimateGate && minted.token ? estimateLinkFor(minted.token) : null;
  const link = estimateLink ?? `${minted.link.replace(/\/+$/, "")}/documents`;

  // AUDIT, THEN DISCLOSE. The link is a credential: it authorises uploading this
  // subbie's UTR, NI number and identity documents for the whole TTL. metadata carries
  // the lifetime and the origin and nothing else — never the link or the token, or the
  // trail becomes a way in rather than a record of one.
  //
  // `saved.id` is the id Postgres just returned, so it is a uuid wherever the audit
  // insert can actually run (both go through the same service-role client).
  const recorded = await logAdminAction({
    action: "upload_link_generated",
    // No human actor: this is the automation. `via` names it so the trail never
    // implies a member of staff minted the link.
    actor: null,
    subjectType: "lead",
    subjectId: saved.id,
    leadId: saved.id,
    metadata: { ttlHours: UPLOAD_TOKEN_TTL_HOURS, via: "lead_form_automation" },
  });
  if (!recorded) {
    // Withhold the link — but say so loudly, as the admin mint route does. Refusing
    // the disclosure AND keeping no trace of the attempt would destroy the very record
    // this policy exists to guarantee, and the Worker log is the only place left.
    //
    // NB the lead is already saved, so a retry returns `duplicate` and this subbie
    // will never be messaged automatically. That is the intended trade: a human sends
    // by hand from the admin dashboard, where the mint IS audited.
    console.error(
      "[lead-form] upload link withheld: audit row could not be written",
      { lead: saved.id },
    );
    // The lead row already exists, so a retry would re-hit the duplicate branch and
    // never send — NOT retryable.
    return { status: "refused", reason: "audit_unavailable", retryable: false };
  }

  // THE SEND IS lib/whatsapp/intake-send.ts, SHARED WITH WEB CAPTURE SINCE 22 SEP 2026.
  // The three consent gates that used to sit inline here moved there unchanged, along
  // with recordOutboundTemplate, so this door and POST /api/leads cannot drift apart on
  // a compliance rule. That was this block's own stated reason for holding them
  // ("attached to the sender, so the next caller inherits it rather than having to
  // remember it"); web capture became that next caller.
  const { messageSent } = await sendIntakeLink({
    leadId: saved.id,
    mobile: input.mobile,
    name: input.name,
    // String-coerced here rather than in the sender: the lead form's field is a number
    // or absent, and "" is what declaredEstimateFrom reads as "they declared nothing".
    declaredMonthlyPay: String(input.declaredMonthlyPay ?? ""),
    // The destination chosen above is shared by the WhatsApp template and n8n's
    // Sheet write-back, so the customer and a staff follow-up see the same page.
    link,
    whatsappNamedInConsent: input.whatsappNamedInConsent,
    source: "lead_form",
    adTemplates: input.adTemplates,
  });

  // A failed send must NEVER roll back a captured lead or a minted link. The caller
  // reports it, n8n writes it to the sheet, and a human sends by hand.
  return {
    status: "created",
    leadId: saved.id,
    link,
    messageSent,
  };
}
