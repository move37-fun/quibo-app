/**
 * ============================================================================
 *  FACEBOOK LEAD-FORM AUTOMATION — the approved WhatsApp template
 * ============================================================================
 *
 *  A Facebook Instant Form submission arrives unattended, hours or days after
 *  the subbie last thought about us, so the first message out is necessarily
 *  OUTSIDE WhatsApp's 24-hour customer-service window. Only an approved
 *  template is deliverable there, and a template is identified by its Twilio
 *  Content SID. Direct Meta uses an opaque meta:<name>:<language> reference,
 *  configured separately so an existing HX identifier never reaches Cloud API.
 *
 *  ENVIRONMENT CONFIG, NOT A LITERAL. The SID names a template approved against
 *  a particular WhatsApp Business account, so staging and production do not
 *  share one, and a template can be re-approved (new SID) without any code
 *  change. Hardcoding it would either send from staging against production's
 *  approved wording, or need a deploy to fix an unapproved template.
 *
 *  Read at CALL TIME rather than captured in a module-level const: on the
 *  Workers runtime the bindings live on the request context, and every other
 *  Twilio value in this app (TWILIO_WHATSAPP_FROM, TWILIO_ACCOUNT_SID) is read
 *  the same way inside lib/whatsapp/send.ts. The boolean gates in config/ can
 *  afford module scope; a value we must actually hand to Twilio cannot.
 */

import { readEnv } from "@/lib/env";
import { whatsappProvider } from "@/lib/whatsapp/provider";

/**
 * Content SID of the approved intake template that quotes NO refund figure, or
 * undefined when unset.
 *
 * Undefined is NOT a crash: the intake sequence still captures the lead and
 * mints the upload link, and the send simply fails (`messageSent: false`) so a
 * human can pick it up. Losing a captured lead because a template was not
 * configured would be the worse failure by far.
 *
 * The template declares two variables — {{1}} the subbie's first name, {{2}}
 * the tokenised link — matching lib/lead-form/intake-template.ts. That link is
 * the ESTIMATE page when the form declared a monthly figure and the upload page
 * otherwise; the template's wording covers both, which is why one SID serves
 * every outcome that has no figure to quote.
 */
export function intakeTemplateSid(): string | undefined {
  return whatsappProvider() === "meta"
    ? readEnv("META_WHATSAPP_INTAKE_TEMPLATE")
    : readEnv("LEAD_FORM_TEMPLATE_SID");
}

/** Approved two-variable message that sends a new ad buyer to payment first. */
export function adPaymentTemplateSid(): string | undefined {
  return whatsappProvider() === "meta"
    ? readEnv("META_WHATSAPP_AD_PAYMENT_TEMPLATE")
    : readEnv("AD_PAYMENT_TEMPLATE_SID");
}

/**
 * Content SID of the intake template that QUOTES THE REFUND RANGE, or undefined
 * when unset.
 *
 * ⚠️ UNSET IS THE DEFAULT AND IS THE SAFE STATE. Absent, every lead falls
 * through to `intakeTemplateSid()` above — exactly the behaviour that shipped
 * before the range was ever quoted. That is what lets the routing merge and
 * deploy before Meta has approved a wording and before anyone has chosen
 * between the two submitted candidates: enabling it is setting this one secret.
 *
 * The template declares three variables — {{1}} first name, {{2}} the refund
 * range, {{3}} the tokenised estimate link. A two-variable SID here would
 * render the link into the amount placeholder, so this must never be pointed at
 * `LEAD_FORM_TEMPLATE_SID`'s value.
 */
export function estimateTemplateSid(): string | undefined {
  return whatsappProvider() === "meta"
    ? readEnv("META_WHATSAPP_ESTIMATE_TEMPLATE")
    : readEnv("LEAD_FORM_ESTIMATE_TEMPLATE_SID");
}

/** Calculator-only wording; missing config must never select a Facebook template. */
export function calculatorIntakeTemplateSid(): string | undefined {
  return whatsappProvider() === "meta"
    ? readEnv("META_WHATSAPP_CALCULATOR_TEMPLATE")
    : readEnv("CALCULATOR_TEMPLATE_SID");
}

/** Three positional variables: first name, estimated refund range, private link. */
export function calculatorEstimateTemplateSid(): string | undefined {
  return whatsappProvider() === "meta"
    ? readEnv("META_WHATSAPP_CALCULATOR_ESTIMATE_TEMPLATE")
    : readEnv("CALCULATOR_ESTIMATE_TEMPLATE_SID");
}

/** Returning-case template has one positional variable: the existing private link. */
export function returnLinkTemplateSid(): string | undefined {
  return whatsappProvider() === "meta"
    ? readEnv("META_WHATSAPP_RETURN_TEMPLATE")
    : readEnv("RETURN_LINK_TEMPLATE_SID");
}
