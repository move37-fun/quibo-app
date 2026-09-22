/**
 * The model behind the journey header: who the subbie is, and what their claim is
 * currently worth.
 *
 * Gabriel, 22 Sep 2026: keep the estimated refund visible at the top of every
 * calculator-flow step, greet the subbie by name, and tell them the link was also sent
 * over WhatsApp so they can come back later.
 *
 * ⚠️ ASSEMBLED HERE, NOT IN FIVE PAGES. Every tokenised step already resolves a lead id
 * and then renders its own layout; without one loader each page would grow its own
 * version of "read the pay, run the estimate, format the range", and the five would
 * drift about which figure they show. Drift here is not cosmetic: the header states a
 * refund, so two steps disagreeing means we quoted a subbie two different numbers on
 * consecutive screens.
 *
 * ⛔ THE ARITHMETIC IS `declaredEstimateFrom`, NEVER A LOCAL SUM. That is the one door
 * to the estimate, shared with /estimate/[token] and the WhatsApp template, so the
 * header cannot quote a figure the estimate page would contradict.
 *
 * ⚠️ RETURNS A RANGE, NEVER A SINGLE FIGURE. The engine's whole contract is that a
 * refund is a range carrying "Estimate, confirm before you file"; collapsing it to
 * `central` here would quietly turn a hedge into a promise on the most-seen surface in
 * the product.
 */

import "server-only";
import { declaredEstimateFrom } from "@/lib/estimate/declared-estimate";
import { loadDeclaredMonthlyPay } from "@/lib/estimate/store";
import { formatGBP } from "@/lib/format";
import { getLeadStore } from "@/lib/leads/store";
import { getServiceSupabase } from "@/lib/supabase/server";

export interface JourneyHeaderModel {
  /**
   * The subbie's first name, or null when we have none.
   *
   * FIRST NAME, from a full-name column. `leads.name` is a single free-text field, so
   * "Dave Smith" greets as "Hey Dave" rather than "Hey Dave Smith", which reads like a
   * letter from a bank. Null whenever the read failed or the row has no name, and the
   * header then drops the greeting entirely rather than greeting nobody.
   */
  firstName: string | null;
  /**
   * The refund range as display copy ("£1,200 to £1,800"), or null when there is no
   * figure to state.
   *
   * ⛔ NULL IS THE COMMON CASE, NOT AN ERROR PATH, and the header must render without
   * it. It is null for a subbie who declared no monthly pay (every lead captured before
   * the form asked), for the VAT gate, and for an unsupported region. Quoting anything
   * in those cases would be inventing a number: the VAT and region branches are
   * REFUSALS, and a header that printed a figure over them would undo the refusal on
   * every screen.
   */
  refundRange: string | null;
  /**
   * Whether a WhatsApp message has actually gone to this lead.
   *
   * ⛔ READ, NEVER ASSUMED TRUE. The send at capture is best-effort: an unconfigured
   * template, a decline, a missing token or a Twilio outage all leave the subbie with
   * nothing, and "we have sent this to your WhatsApp" shown to that person sends them
   * hunting for a message that does not exist. This repo has shipped that exact shape
   * of copy before, which is why it is a query rather than a constant.
   */
  whatsappSent: boolean;
}

/**
 * Read the header model for one lead.
 *
 * Never throws and never refuses: both halves degrade to null independently, because a
 * missing name must not cost the subbie their figure and a missing figure must not cost
 * them the greeting.
 */
export async function loadJourneyHeader(
  leadId: string,
): Promise<JourneyHeaderModel> {
  const [name, monthlyPay, whatsappSent] = await Promise.all([
    getLeadStore()
      .nameFor(leadId)
      .catch(() => null),
    loadDeclaredMonthlyPay(leadId).catch(() => null),
    hasWhatsAppMessage(leadId).catch(() => false),
  ]);

  return {
    firstName: firstNameFrom(name),
    refundRange: rangeFrom(monthlyPay),
    whatsappSent,
  };
}

/**
 * Has an outbound WhatsApp message actually gone to this lead?
 *
 * A COUNT, NEVER THE ROWS. `head: true` fetches no bodies at all, which matters twice:
 * this runs on every step render, and `whatsapp_messages.body` is free text we have no
 * business pulling into a page that only needs a boolean.
 *
 * ⚠️ FAILS CLOSED, unlike most reads in this file. A failed query returns false, so the
 * header stays silent rather than promising a message we cannot confirm was sent. The
 * cost of a false negative is a missing sentence; the cost of a false positive is
 * sending a subbie to look for a message that never arrived.
 *
 * Private to this module on purpose: one consumer, and a shared helper would invite a
 * caller that wants the messages themselves, which is `lib/whatsapp/conversations.ts`.
 */
async function hasWhatsAppMessage(leadId: string): Promise<boolean> {
  const client = getServiceSupabase();
  if (!client) return false;

  const { count, error } = await client
    .from("whatsapp_messages")
    .select("id", { count: "exact", head: true })
    .eq("lead_id", leadId)
    .eq("direction", "outbound")
    .eq("channel", "whatsapp");

  if (error) {
    // Message only, never the lead id, matching lib/estimate/store.ts.
    console.error("[journey] whatsapp send check failed", error.message);
    return false;
  }
  return (count ?? 0) > 0;
}

/**
 * The first word of a captured name, or null when there is nothing usable.
 *
 * `|| null` on the split rather than `??`: a name of only whitespace splits to an empty
 * string, which would greet the subbie as "Hey ,".
 */
function firstNameFrom(name: string | null): string | null {
  if (!name) return null;
  return name.trim().split(/\s+/)[0] || null;
}

/** Format the range, or null for the three outcomes that have no figure to state. */
function rangeFrom(monthlyPay: number | null): string | null {
  if (monthlyPay === null) return null;
  const outcome = declaredEstimateFrom(String(monthlyPay));
  // Only the `estimate` branch carries figures. `none`, `vat` and `region` are all
  // states where stating a number would be wrong, and the last two are refusals.
  if (outcome.kind !== "estimate") return null;
  const { low, high } = outcome.estimate;
  return `${formatGBP(low)} to ${formatGBP(high)}`;
}
