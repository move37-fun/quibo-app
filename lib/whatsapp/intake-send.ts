/**
 * Send a freshly captured subbie their journey link over WhatsApp, once.
 *
 * ⛔ EXTRACTED SO THE COMPLIANCE GATES CANNOT DRIFT APART. This sequence used to live
 * inline in lib/lead-form/intake.ts, whose own comments said the gates belong
 * "attached to the sender, so the next caller inherits it rather than having to
 * remember it". Web capture then became exactly that next caller (Gabriel, 22 Sep
 * 2026: "send a WhatsApp message containing the upload link as soon as a phone number
 * is available"), and copying 100 lines of consent checks into a second route is how
 * one door quietly stops honouring a STOP. There is now one sender and two callers.
 *
 * THE THREE GATES, ALL OF WHICH MUST PASS:
 *   1. Is an approved template configured, or staging session mode explicitly enabled?
 *   2. Did the wording they agreed to NAME WhatsApp at all?   -> whatsappNamedInConsent
 *   3. Has this person since withdrawn?                       -> whatsAppSendAllowed
 *
 * ⚠️ (2) AND (3) ARE DIFFERENT QUESTIONS AND NEITHER IMPLIES THE OTHER. `whatsapp_opt_in`
 * is three-state, and `null` (never asked) is deliberately ALLOWED by
 * `whatsAppSendAllowed` because that is right for the imported cohorts who arrived
 * through a different door. It is wrong as a permission to OPEN the channel, which is
 * what (2) answers. Both of this module's callers happen to pass `true` for (2) today
 * (the Facebook form's wording names WhatsApp, and so does WEB_CONSENT_STATEMENT), but
 * it stays a required parameter rather than a default: a future intake whose wording
 * does not name the channel must be a compile error, not a silent send.
 *
 * NEVER THROWS AND NEVER ROLLS ANYTHING BACK. Every failure degrades to
 * `messageSent: false` with the lead and the link intact. Losing a captured lead over
 * an unconfigured template, a Twilio outage or a failed audit write would be far worse
 * than a message a human sends by hand.
 */

import "server-only";
import {
  adPaymentTemplateSid,
  calculatorEstimateTemplateSid,
  calculatorIntakeTemplateSid,
  estimateTemplateSid,
  intakeTemplateSid,
  returnLinkTemplateSid,
} from "@/config/lead-form";
import { logAdminAction } from "@/lib/admin/audit";
import { sendAuditMetadata } from "@/lib/admin/audit-fields";
import { declaredEstimateFrom } from "@/lib/estimate/declared-estimate";
import type { AdTemplates } from "@/lib/lead-form/ad-templates";
import { intakeTemplateFor } from "@/lib/lead-form/intake-template";
import { getServiceSupabase } from "@/lib/supabase/server";
import { whatsAppSendAllowed } from "@/lib/whatsapp/opt-in";
import { whatsAppOptInFor } from "@/lib/whatsapp/opt-in-lookup";
import {
  type SendResult,
  senderE164,
  sendWhatsAppMessage,
  sendWhatsAppTemplate,
} from "@/lib/whatsapp/send";
import { metaSessionIntakeEnabled } from "./provider";

/**
 * Which door captured this subbie.
 *
 * Carried rather than inferred because it decides two durable things: the log key an
 * operator greps, and the audit row's `via`, which is the only record of whether a
 * message was sent by the Facebook automation or by web capture.
 */
export type IntakeSendSource =
  | "lead_form"
  | "ad_payment"
  | "web_capture"
  | "returning";

/** Log prefixes, preserved verbatim per source so existing log searches still match. */
const LOG_PREFIX: Record<IntakeSendSource, string> = {
  lead_form: "[lead-form]",
  ad_payment: "[lead-form-ad-payment]",
  web_capture: "[leads]",
  returning: "[leads-return]",
};

/** `admin_audit_log.metadata.via`, naming the automation rather than a member of staff. */
const AUDIT_VIA: Record<IntakeSendSource, string> = {
  lead_form: "lead_form_automation",
  ad_payment: "lead_form_ad_payment_automation",
  web_capture: "web_capture_automation",
  returning: "return_link_automation",
};

export interface IntakeSendInput {
  /** Server-allowlisted Facebook ad templates; absent for legacy and web capture. */
  adTemplates?: AdTemplates;
  leadId: string;
  /** The mobile as stored, free text ("07…", "+44 7…", spaced). */
  mobile: string;
  /** Full name; the first word becomes the template's greeting. */
  name: string;
  /**
   * The monthly figure the subbie declared, NET of CIS, as free text. Empty string
   * when they declared none.
   *
   * ⚠️ PASSED THROUGH `declaredEstimateFrom`, NEVER FORMATTED HERE. That function is
   * the ONE door to the arithmetic and the same one /estimate/[token] renders from, so
   * the message and the page cannot quote different numbers.
   */
  declaredMonthlyPay: string;
  /** Where the message points: the estimate link when there is a figure, else upload. */
  link: string;
  /** Did the consent wording this subbie agreed to name WhatsApp? See gate (2) above. */
  whatsappNamedInConsent: boolean;
  source: IntakeSendSource;
}

/**
 * Record an API-ACCEPTED outbound intake message in `whatsapp_messages`, mirroring what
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
 * reply window off a delivery that never happened.
 *
 * Returns nothing on purpose: a failed insert must not change what the caller is told.
 */
async function recordOutboundTemplate(input: {
  leadId: string;
  to: string;
  contentSid: string;
  sent: SendResult;
  source: IntakeSendSource;
}): Promise<void> {
  const { leadId, to, contentSid, sent, source } = input;
  const prefix = LOG_PREFIX[source];
  const twilioSid = sent.sid ?? null;
  // Twilio returns the RENDERED text for a ContentSid send, and that is the only place
  // we can get it: the template's wording lives in Twilio's Console and this app holds
  // no local copy to render from (lib/whatsapp/templates.ts fetches them over the API).
  // A null body therefore means Twilio omitted it, not that the message was empty.
  const body = sent.body ?? null;

  const svc = getServiceSupabase();
  const written = svc
    ? await svc
        .from("whatsapp_messages")
        .insert({
          ...(sent.trackingMessageId ? { id: sent.trackingMessageId } : {}),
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
    console.error(`${prefix} message sent but the row could not be persisted`, {
      lead: leadId,
      sid: twilioSid,
      error: written.error.message,
    });
  }

  // The audit row is the backstop: it records that this person WAS contacted even when
  // the message row above failed, which is the same reason the admin route writes one.
  // NOT fail-closed, unlike the link mint in lib/lead-form/intake.ts: there is no
  // credential left to withhold, because the message has already been delivered.
  const recorded = await logAdminAction({
    action: "message_sent",
    // No human actor: this is the automation. `via` names it so the trail never implies
    // a member of staff sent the message.
    actor: null,
    subjectType: "message",
    subjectId: persisted
      ? String(written.data?.id)
      : (sent.trackingMessageId ?? twilioSid),
    leadId,
    metadata: {
      ...sendAuditMetadata({
        channel: "whatsapp",
        to,
        // Length only, never the text: it already lives in the row above.
        body: body ?? "",
        persisted,
        twilioSid,
      }),
      // The template that ACTUALLY went out, not the configured default. With two
      // possible templates this is the only durable pointer back to which wording
      // (and so whether a figure) this subbie was sent.
      templateSid: contentSid,
      via: AUDIT_VIA[source],
      ...(!persisted && sent.trackingMessageId
        ? { trackingMessageId: sent.trackingMessageId }
        : {}),
    },
  });

  if (!persisted && !recorded) {
    // Both writes failed: a real person was messaged and nothing in the database says
    // so. The Worker log is the last surviving record, as in the admin route.
    console.error(
      `${prefix} message sent but neither the message row nor the audit row persisted`,
      { lead: leadId, sid: twilioSid },
    );
  }
}

/**
 * Run the three gates and, if they all pass, send.
 *
 * `messageSent` describes provider acceptance, never handset delivery or database persistence. Reporting
 * false after a real delivery would make an operator send the same subbie a second
 * message by hand.
 */
export async function sendIntakeLink(
  input: IntakeSendInput,
): Promise<{ messageSent: boolean }> {
  const {
    leadId,
    mobile,
    name,
    declaredMonthlyPay,
    link,
    whatsappNamedInConsent,
    source,
    adTemplates,
  } = input;
  const prefix = LOG_PREFIX[source];

  // `|| name` rather than `??`: a one-word name splits to itself, but a leading space
  // would otherwise greet the subbie with an empty string.
  const firstName = name.trim().split(/\s+/)[0] || name;

  // GATE 1 — WHICH TEMPLATE, and it is a choice about the MESSAGE, not just a variable.
  //
  // Estimate templates quote a refund range, so only send one for a quotable outcome.
  // The ad map may supply just the estimate template; other outcomes use the
  // existing Facebook message so no sample or invented amount reaches a customer.
  //
  // Decided BEFORE the consent gates because it is pure and cheap, so an unconfigured
  // template is reported without two Supabase reads first.
  // Free Meta test accounts may lack a custom template. This explicit staging mode
  // sends only inside a verified customer-service window; sendWhatsAppMessage enforces it.
  // This legacy Facebook-only test mode has no calculator estimate/expiry wording.
  const sessionIntake =
    source === "lead_form" && !adTemplates && metaSessionIntakeEnabled();
  // A returning case needs its own wording, without new-signup claims or amounts.
  const returnSid =
    source === "returning" ? returnLinkTemplateSid() : undefined;
  const template =
    source === "returning"
      ? returnSid
        ? { contentSid: returnSid, variables: { "1": link } }
        : null
      : source === "ad_payment"
        ? intakeTemplateFor(declaredEstimateFrom(declaredMonthlyPay), {
            firstName,
            link,
            estimateSid: adTemplates?.estimateSid,
            fallbackSid: adTemplates?.fallbackSid ?? adPaymentTemplateSid(),
          })
        : sessionIntake
          ? {
              contentSid: "meta:session-intake",
              variables: { "1": firstName, "2": link },
            }
          : intakeTemplateFor(declaredEstimateFrom(declaredMonthlyPay), {
              firstName,
              link,
              // Share consent and transport, but never Facebook's wording for web capture.
              estimateSid:
                source === "web_capture"
                  ? calculatorEstimateTemplateSid()
                  : adTemplates
                    ? adTemplates.estimateSid
                    : estimateTemplateSid(),
              fallbackSid:
                source === "web_capture"
                  ? calculatorIntakeTemplateSid()
                  : (adTemplates?.fallbackSid ?? intakeTemplateSid()),
            });

  if (!template) {
    console.error(`${prefix} no WhatsApp intake template is configured`, {
      lead: leadId,
    });
    return { messageSent: false };
  }

  // GATE 2 — NEVER SEND ON A CONSENT THAT NEVER NAMED THE CHANNEL. Logged DISTINCTLY
  // from a decline (different message, different shape) so the two are tellable apart
  // in the Worker log: a batch-wide "wording never named the channel" is an operator
  // problem to fix in the next form, while a decline is one person exercising a right
  // and must never be "fixed".
  if (!whatsappNamedInConsent) {
    console.error(`${prefix} send withheld: consent never named WhatsApp`, {
      lead: leadId,
    });
    return { messageSent: false };
  }

  // GATE 3 — NEVER SEND TO SOMEONE WHO HAS DECLINED. Every other outbound WhatsApp
  // path goes through this rule, and these are the UNATTENDED senders, so they are the
  // ones that most need it: nobody is watching a screen when they fire.
  //
  // Every row matching the lead id OR the normalised number, a decline on ANY of them
  // winning, through the SHARED lookup so no two senders can drift apart on a
  // compliance rule. A missing environment or a failed query FAILS OPEN (state
  // `undefined`), which is the rule's own documented behaviour: we cannot refuse on
  // the strength of a record we failed to read.
  const svc = getServiceSupabase();
  const optIn = svc
    ? await whatsAppOptInFor(svc, leadId, mobile)
    : { state: undefined, matchedLeadId: null, lookupFailed: true };
  if (!whatsAppSendAllowed(optIn.state).allowed) {
    // A WhatsApp decline is not a refusal of the service: it withdraws ONE channel,
    // and staff can still reach this subbie by SMS, phone or email.
    console.error(`${prefix} send withheld: WhatsApp opt-in declined`, {
      lead: leadId,
      declinedOn: optIn.matchedLeadId,
    });
    return { messageSent: false };
  }

  // Both the template and its variables were decided together in gate 1: the
  // placeholder values belong to the template that declares them, and a two-variable
  // payload sent against the three-variable template would render the link into the
  // amount.
  const sent = sessionIntake
    ? await sendWhatsAppMessage(
        mobile,
        `${firstName}, here is your Quibo link: ${link}`,
      )
    : await sendWhatsAppTemplate(
        mobile,
        template.contentSid,
        template.variables,
      );
  if (!sent.ok) {
    console.error(`${prefix} intake send failed`, {
      lead: leadId,
      // Provider errors can echo the mobile or private case link.
      reason: "provider_refused",
    });
  }

  if (sent.ok) {
    await recordOutboundTemplate({
      leadId,
      to: mobile,
      contentSid: template.contentSid,
      sent,
      source,
    });
  }

  return { messageSent: sent.ok };
}
