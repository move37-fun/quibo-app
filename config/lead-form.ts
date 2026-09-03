/**
 * ============================================================================
 *  FACEBOOK LEAD-FORM AUTOMATION — the approved WhatsApp template
 * ============================================================================
 *
 *  A Facebook Instant Form submission arrives unattended, hours or days after
 *  the subbie last thought about us, so the first message out is necessarily
 *  OUTSIDE WhatsApp's 24-hour customer-service window. Only an approved
 *  template is deliverable there, and a template is identified by its Twilio
 *  Content SID.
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

/**
 * Content SID of the approved intake template, or undefined when unset.
 *
 * Undefined is NOT a crash: the intake sequence still captures the lead and
 * mints the upload link, and the send simply fails (`messageSent: false`) so a
 * human can pick it up. Losing a captured lead because a template was not
 * configured would be the worse failure by far.
 *
 * The template declares two variables — {{1}} the subbie's first name, {{2}}
 * the tokenised upload link — matching the call in lib/lead-form/intake.ts.
 */
export function intakeTemplateSid(): string | undefined {
  return readEnv("LEAD_FORM_TEMPLATE_SID");
}
