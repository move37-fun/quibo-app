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
 *   2. Mint the token, and pick which of its two pages the link points at — the
 *      estimate when the form declared a monthly figure, the upload page otherwise.
 *      ONE token either way; the estimate page is a second door on it, not a second
 *      credential (see lib/estimate/link.ts).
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
import { estimateTemplateSid, intakeTemplateSid } from "@/config/lead-form";
import { TAX_YEAR } from "@/config/tax-rates";
import { UPLOAD_TOKEN_TTL_HOURS } from "@/config/uploads";
import { logAdminAction } from "@/lib/admin/audit";
import { sendAuditMetadata } from "@/lib/admin/audit-fields";
import { createCustomerAccount } from "@/lib/auth/customer-account";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { declaredEstimateFrom } from "@/lib/estimate/declared-estimate";
import { estimateLinkFor } from "@/lib/estimate/link";
import { intakeTemplateFor } from "@/lib/lead-form/intake-template";
import { IMPORTED_PRODUCT, IMPORTED_SOURCE } from "@/lib/leads/cohort-import";
import { getLeadStore } from "@/lib/leads/store";
import { getServiceSupabase } from "@/lib/supabase/server";
import { whatsAppSendAllowed } from "@/lib/whatsapp/opt-in";
import { whatsAppOptInFor } from "@/lib/whatsapp/opt-in-lookup";
import {
  type SendResult,
  senderE164,
  sendWhatsAppTemplate,
} from "@/lib/whatsapp/send";

export interface LeadFormIntakeInput {
  /** Meta's own id for the submission — the consent evidence, and the idempotency key. */
  leadgenId: string;
  name: string;
  mobile: string;
  email: string;
  /** The `lead_import_batches` row holding this form's cohort-level provenance. */
  batchId: string;
  /**
   * When the subbie actually submitted the form (ISO-8601), from Meta's own
   * `created_time`. OPTIONAL, falling back to now.
   *
   * It matters because `leads.consent_at` is documented as the FORM-SUBMISSION moment
   * — lib/leads/cohort-import.ts normalises Meta's value to UTC for exactly that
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
   * It does TWO things. It is stored on the lead, and it DECIDES WHICH LINK IS SENT:
   * with a figure the subbie gets `/estimate/<token>`, which shows them the money
   * before asking for anything; without one they get `/upload/<token>` exactly as
   * before, because an estimate page with no figure to show would be a worse first
   * impression than the page that at least asks for documents.
   *
   * That is why the switch is gated on the figure rather than on a flag: every lead
   * captured before the form asks the question keeps today's behaviour, and new ones
   * move over on their own the day the question ships.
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

/**
 * Record a DELIVERED outbound template in `whatsapp_messages`, mirroring what
 * POST /api/admin/whatsapp/send writes for a staff-composed message.
 *
 * WHY THIS EXISTS: without it Twilio delivers a real message to a real person and
 * nothing in the database says so. The admin lead page reads this table filtered on
 * `lead_id`, so the WhatsApp/SMS card renders empty; `isWindowOpen` is measured over
 * these same rows, so staff cannot even reply; and /api/twilio/status only ever UPDATEs
 * a row matched on `twilio_sid`, so every delivery receipt for the message matches
 * nothing and is silently discarded. The visible symptom is a thread that begins with
 * the subbie's REPLY, because the inbound webhook does write its row.
 *
 * ONLY EVER CALLED FOR A SUCCESSFUL SEND, which is why it reads `sent` without
 * re-checking `ok`. A failed send has no SID for a status callback to key on, and an
 * outbound row would both display a message that never arrived and open the 24-hour
 * reply window off a delivery that never happened. A failure is already reported to the
 * caller and written to the sheet for a human to send by hand.
 *
 * Returns nothing on purpose — see the call site for why a failed insert must not
 * change what the caller is told.
 */
async function recordOutboundTemplate(input: {
  leadId: string;
  to: string;
  contentSid: string;
  sent: SendResult;
}): Promise<void> {
  const { leadId, to, contentSid, sent } = input;
  const twilioSid = sent.sid ?? null;
  // Twilio returns the RENDERED text for a ContentSid send, and that is the only place
  // we can get it: the template's wording lives in Twilio's Console and this app holds
  // no local copy to render from (lib/whatsapp/templates.ts fetches them over the API).
  // A null body therefore means Twilio omitted it, not that the message was empty — and
  // the audit row's `templateSid` is the durable pointer back to the copy either way.
  const body = sent.body ?? null;

  const svc = getServiceSupabase();
  const written = svc
    ? await svc
        .from("whatsapp_messages")
        .insert({
          lead_id: leadId,
          direction: "outbound",
          channel: "whatsapp",
          from_number: senderE164(),
          to_number: to,
          body,
          twilio_sid: twilioSid,
          status: sent.status ?? "queued",
          sent_at: new Date().toISOString(),
        })
        .select("id")
        .single()
    : { data: null, error: { message: "Supabase is not configured." } };

  const persisted = !written.error;
  if (written.error) {
    console.error(
      "[lead-form] message sent but the row could not be persisted",
      { lead: leadId, sid: twilioSid, error: written.error.message },
    );
  }

  // The audit row is the backstop: it records that this person WAS contacted even when
  // the message row above failed, which is the same reason the admin route writes one.
  // NOT fail-closed, unlike the link mint earlier in this file — there is no credential
  // left to withhold, because the message has already been delivered.
  const recorded = await logAdminAction({
    action: "message_sent",
    // No human actor: this is the automation. `via` names it so the trail never implies
    // a member of staff sent the message, matching upload_link_generated above.
    actor: null,
    subjectType: "message",
    subjectId: persisted ? String(written.data?.id) : twilioSid,
    leadId,
    metadata: {
      ...sendAuditMetadata({
        channel: "whatsapp",
        to,
        // Length only, never the text — it already lives in the row above.
        body: body ?? "",
        persisted,
        twilioSid,
      }),
      templateSid: contentSid,
      via: "lead_form_automation",
    },
  });

  if (!persisted && !recorded) {
    // Both writes failed: a real person was messaged and nothing in the database says
    // so. The Worker log is the last surviving record, as in the admin route.
    console.error(
      "[lead-form] message sent but neither the message row nor the audit row persisted",
      { lead: leadId, sid: twilioSid },
    );
  }
}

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
    // reused from the importer rather than re-spelt, so the two can never drift.
    product: IMPORTED_PRODUCT,
    source: IMPORTED_SOURCE,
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

  // WHERE THE LINK LANDS THEM: the estimate when we have a figure to show, the upload
  // page when we do not. Money before documents — the subbie sees what they may be owed
  // before being asked for anything (see the campaign-3 design, §3).
  //
  // ONE VALUE FOR ALL FIVE USES, computed here rather than at the send call, because it
  // is also what is reported back to the caller and written into the sheet. A message
  // link and a sheet link that disagree would send a human following up by hand to a
  // different page than the automation used.
  //
  // BOTH FALLBACKS COLLAPSE TO THE UPLOAD LINK, and neither is a failure: no declared
  // figure means the form never asked (every lead before the earnings question), and a
  // null from estimateLinkFor means BASE_URL is unset — which cannot actually happen
  // here, since createUploadLink above fails first on the same variable. Losing a
  // captured lead over the second surface's link would be the wrong trade either way.
  const estimateLink =
    input.declaredMonthlyPay !== undefined && minted.token
      ? estimateLinkFor(minted.token)
      : null;
  const link = estimateLink ?? minted.link;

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
      "[lead-form] upload link withheld — audit row could not be written",
      { lead: saved.id },
    );
    // The lead row already exists, so a retry would re-hit the duplicate branch and
    // never send — NOT retryable.
    return { status: "refused", reason: "audit_unavailable", retryable: false };
  }

  // `|| input.name` rather than `??`: a one-word name splits to itself, but a leading
  // space would otherwise greet the subbie with an empty string.
  const firstName = input.name.trim().split(/\s+/)[0] || input.name;

  // WHICH TEMPLATE — and it is a choice about the MESSAGE, not just a variable.
  //
  // The estimate template quotes a refund range in its own placeholder, and Twilio
  // substitutes a variable's SAMPLE when that variable is undefined at send time. So
  // sending it with no figure would deliver the sample range to a subbie we never
  // calculated anything for. `declaredEstimateFrom` is the ONE door to the arithmetic
  // — the same function /estimate/[token] renders from, so the message and the page
  // cannot quote different numbers — and four of the five outcomes it can return have
  // no figure to put in the placeholder. intakeTemplateFor routes those to the
  // figure-free wording instead; see that module for the full reasoning.
  //
  // Decided BEFORE the two consent gates below because it is pure and cheap, and
  // because an unconfigured template should be reported the same cheap way it always
  // was, rather than after two Supabase reads.
  const template = intakeTemplateFor(
    declaredEstimateFrom(String(input.declaredMonthlyPay ?? "")),
    {
      firstName,
      link,
      estimateSid: estimateTemplateSid(),
      fallbackSid: intakeTemplateSid(),
    },
  );

  // A missing template is not a reason to lose a captured lead either: report it the
  // same way a failed send is reported, and let a human send by hand. Null here means
  // the branch we chose had no SID configured — in practice LEAD_FORM_TEMPLATE_SID
  // being unset, since every figure-free outcome needs it.
  if (!template) {
    console.error("[lead-form] no WhatsApp intake template is configured", {
      lead: saved.id,
    });
    return {
      status: "created",
      leadId: saved.id,
      link,
      messageSent: false,
    };
  }

  // NEVER SEND ON A CONSENT THAT NEVER NAMED THE CHANNEL. This is the POSITIVE half of
  // the rule, and it is a different question from the decline lookup below:
  //
  //   "Did the wording they agreed to name WhatsApp at all?"  -> this check
  //   "Has this person since withdrawn?"                      -> whatsAppSendAllowed
  //
  // Both must pass. `whatsappOptIn` is deliberately three-state, and `null` (never
  // asked) is deliberately ALLOWED by whatsAppSendAllowed — that is right for the
  // imported cohorts and every pre-opt-in lead, who arrived through a different door.
  // It is wrong here: a Facebook form whose consent wording never mentioned WhatsApp
  // gives us no permission to open that channel at all, so a gate resting on the
  // decline lookup alone would message every lead in such a batch. The column records
  // the state correctly and this is what acts on it.
  //
  // It lives HERE, attached to the sender, for the same reason the decline check does:
  // the invariant travels with the send, so the next caller of this function inherits
  // it rather than having to remember it. It is also cheap — refusing before the
  // lookup saves a Supabase read that could not change the outcome.
  if (!input.whatsappNamedInConsent) {
    // Logged DISTINCTLY from a decline (different message, different key) so the two
    // are tellable apart in the Worker log: a batch-wide "wording never named the
    // channel" is an operator problem to fix in the next form, while a decline is one
    // person exercising a right and must never be "fixed".
    console.error(
      "[lead-form] send withheld — form consent never named WhatsApp",
      {
        lead: saved.id,
        batch: input.batchId,
      },
    );
    // Exactly the decline path's shape: the lead and the link survive, and a human can
    // follow up on a channel the wording DID cover.
    return {
      status: "created",
      leadId: saved.id,
      link,
      messageSent: false,
    };
  }

  // NEVER SEND TO SOMEONE WHO HAS DECLINED. Every other outbound WhatsApp path goes
  // through this rule (app/api/admin/whatsapp/send), and this is the only UNATTENDED
  // sender in the app, so it is the one that most needs it: nobody is watching a screen
  // when it fires. The check lives HERE, attached to the sender, rather than in the
  // calling route — "never to someone who declined" is an invariant of SENDING, so the
  // next caller of this function must inherit it rather than remember it.
  //
  // Latent today (nothing writes `false` until STOP handling ships) and deliberately
  // built anyway: the asymmetry is that wrongly refusing costs a visible unsent message
  // a human can chase, while wrongly messaging someone who declined is unrecoverable.
  //
  // Same shape as the admin composer — every row matching the lead id OR the normalised
  // number, a decline on ANY of them winning — through the SHARED lookup, so the two
  // senders cannot drift apart on a compliance rule. A missing environment or a failed
  // query FAILS OPEN (state `undefined`), which is the rule's own documented behaviour:
  // we cannot refuse on the strength of a record we failed to read.
  const svc = getServiceSupabase();
  const optIn = svc
    ? await whatsAppOptInFor(svc, saved.id, input.mobile)
    : { state: undefined, matchedLeadId: null, lookupFailed: true };
  if (!whatsAppSendAllowed(optIn.state).allowed) {
    // Reported exactly like a Twilio failure: the lead and the link must still survive.
    // A WhatsApp decline is not a refusal of the service — it withdraws ONE channel,
    // and staff can still reach this subbie by SMS, phone or email.
    console.error("[lead-form] send withheld — WhatsApp opt-in declined", {
      lead: saved.id,
      declinedOn: optIn.matchedLeadId,
    });
    return {
      status: "created",
      leadId: saved.id,
      link,
      messageSent: false,
    };
  }

  // Both the template and its variables were decided above, together — the placeholder
  // values belong to the template that declares them, and a two-variable payload sent
  // against the three-variable template would render the link into the amount.
  const sent = await sendWhatsAppTemplate(
    input.mobile,
    template.contentSid,
    template.variables,
  );
  if (!sent.ok) {
    console.error("[lead-form] template send failed", {
      lead: saved.id,
      error: sent.error,
    });
  }

  // Persist the message so the admin dashboard shows it, staff can reply within the
  // 24-hour window, and Twilio's delivery receipts have a row to land on. Its outcome
  // deliberately does NOT reach the return value: `messageSent` describes what TWILIO
  // did, never what the database did. Reporting false after a real delivery would make
  // n8n mark the sheet row for manual send, and a human would then message the same
  // subbie a second time.
  if (sent.ok) {
    await recordOutboundTemplate({
      leadId: saved.id,
      to: input.mobile,
      // The template that ACTUALLY went out, not the configured default — with two
      // possible templates the audit row's `templateSid` is the only durable pointer
      // back to which wording (and so whether a figure) this subbie was sent.
      contentSid: template.contentSid,
      sent,
    });
  }

  // A failed send must NEVER roll back a captured lead or a minted link. The caller
  // reports it, n8n writes it to the sheet, and a human sends by hand.
  return {
    status: "created",
    leadId: saved.id,
    link,
    messageSent: sent.ok,
  };
}
