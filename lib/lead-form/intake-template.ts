/**
 * Which WhatsApp template a Facebook lead-form send uses, and what fills it.
 *
 * WHY THIS IS A DECISION AND NOT A VARIABLE. The estimate template quotes a refund
 * range in its own placeholder, and Twilio substitutes a variable's SAMPLE when the
 * variable is undefined at send time. So "send the estimate template and leave the
 * amount blank" is not a neutral degradation — it delivers the sample figure to a real
 * subbie as though we had calculated it for them. Four of the five outcomes
 * `declaredEstimateFrom` can return have no figure to quote, which is why the choice of
 * TEMPLATE, not the value of a variable, is what carries the safety property here.
 *
 * PURE, AND TAKES THE OUTCOME RATHER THAN THE MONTHLY FIGURE. Two consequences, both
 * deliberate: the caller keeps `declaredEstimateFrom` as the single door to the
 * arithmetic (so the message and /estimate/[token] cannot drift apart), and the
 * `kind: "region"` branch stays unit-testable even though the lead form asks no region
 * question today. The SIDs arrive as parameters for the same reason
 * `declaredEstimateFrom` takes an explicit `expenseRate` — an env read here would make
 * the routing untestable without mocking a runtime.
 *
 * Mirrors the split the rest of the app already uses: pure and testable here
 * (`sendableTemplates`, `estimateFrom`, `whatsAppSendAllowed`), impure at the call site.
 */

import type { EstimateOutcome } from "@/lib/calculator/resume";
import { formatGBP } from "@/lib/format";

/** A template to send, and the values for its placeholders. */
export interface IntakeTemplateChoice {
  /** Twilio Content SID of the template to send. */
  contentSid: string;
  /**
   * Placeholder values, keyed by Twilio's 1-based variable numbers as STRINGS —
   * matching the `ContentVariables` JSON object the send path posts.
   */
  variables: Record<string, string>;
}

export interface IntakeTemplateContext {
  /** The subbie's first name, already split by the caller. */
  firstName: string;
  /** Where the message points them — the estimate link, or the upload link. */
  link: string;
  /**
   * The three-variable template quoting a refund range
   * (`LEAD_FORM_ESTIMATE_TEMPLATE_SID`). UNSET IS THE DEFAULT AND MUST STAY SAFE:
   * absent, every lead falls through to the figure-free template below, which is
   * exactly the behaviour that shipped before this routing existed.
   */
  estimateSid?: string;
  /**
   * The two-variable template that quotes NO figure (`LEAD_FORM_TEMPLATE_SID`) — the
   * approved `lead_form_intake` wording, and the destination for every outcome we
   * cannot put a number on.
   */
  fallbackSid?: string;
}

/**
 * Pick the template for one lead-form send.
 *
 * Returns `null` when the branch it chose has no SID configured. The caller reports
 * that as `messageSent: false` and keeps the lead and the link — losing a captured
 * lead over an unconfigured template would be much the worse failure.
 */
export function intakeTemplateFor(
  outcome: EstimateOutcome,
  ctx: IntakeTemplateContext,
): IntakeTemplateChoice | null {
  const { firstName, link, estimateSid, fallbackSid } = ctx;

  // THE ONLY PATH THAT QUOTES A FIGURE. `noRefundDue` is checked alongside `kind`
  // because it lives INSIDE the estimate — the maths says the CIS withheld does not
  // exceed the tax due, so there is a valid estimate object carrying nothing we can
  // honestly call a refund. The page renders "no refund showing" for it; a message
  // saying "you are owed" would contradict the page one tap later.
  if (
    outcome.kind === "estimate" &&
    !outcome.estimate.noRefundDue &&
    estimateSid
  ) {
    return {
      contentSid: estimateSid,
      variables: {
        "1": firstName,
        // LOW TO HIGH, never `central`, and formatted exactly as EstimatePanel renders
        // it — the subbie reads this range in WhatsApp and then sees the same figures
        // on /estimate/[token], computed by this same function from this same declared
        // pay. Quoting the central figure would show them two different numbers.
        "2": `${formatGBP(outcome.estimate.low)} - ${formatGBP(outcome.estimate.high)}`,
        "3": link,
      },
    };
  }

  // Everything else — the VAT gate, an unsupported region, no refund due, and a blank
  // or unparseable answer — keeps the figure-free wording. For the VAT case that is a
  // deliberate choice rather than a fallback: the subbie lands on the estimate page,
  // which shows them the gate and offers a human, so the journey stays honest and no
  // lead goes unmessaged.
  if (!fallbackSid) return null;
  return {
    contentSid: fallbackSid,
    variables: { "1": firstName, "2": link },
  };
}
