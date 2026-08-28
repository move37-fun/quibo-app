/**
 * Tell whoever is on duty that a subbie's documents have arrived.
 *
 * WHY THIS EXISTS. Parse and categorise are admin-triggered by choice (the
 * auto-trigger, Ms9HbPrPEdxzNvthNek7fi, is parked in Someday). That click is what lets
 * a customer reach their questions, their figure, and the card step — so until someone
 * presses it, a subbie who has done everything we asked can go no further. Before this,
 * nothing announced that the wait had started, and with ads running and leads arriving
 * outside UK hours, that is where the journey stalled silently.
 *
 * SMS rather than WhatsApp: this goes to a member of staff outside any 24-hour
 * customer-service window, and SMS has no window at all, so it needs no approved
 * template.
 *
 * NO PII, deliberately. The alert carries a lead id and which kind of document
 * arrived — enough to act on from the admin dashboard, and nothing that turns a
 * staff member's phone into a place customer data is retained.
 *
 * FAIL-SOFT, ALWAYS. It swallows every error and returns void: the caller is a
 * customer-facing upload route that has ALREADY SUCCEEDED — the subbie's documents
 * are safely stored — and an alert failure must never be reported to them as a
 * failed upload.
 */
import { readEnv } from "@/lib/env";
import { sendSmsMessage } from "@/lib/whatsapp/send";

export async function notifyOpsDocumentsReceived(
  leadId: string,
  kind: "cis" | "bank",
): Promise<void> {
  const to = readEnv("OPS_ALERT_NUMBER");
  // Unset means "alerts are off", not an error — local dev and preview have no
  // number, and an upload must behave identically there.
  if (!to) return;

  const what = kind === "cis" ? "CIS documents" : "bank statements";
  try {
    const result = await sendSmsMessage(
      to,
      `Quibo: ${what} received for lead ${leadId}. Run parse + categorise so they can be asked their questions.`,
    );
    // sendSmsMessage signals a configuration problem or a Twilio 4xx by RETURNING
    // { ok: false, error } rather than throwing (e.g. TWILIO_SMS_FROM/TWILIO_ACCOUNT_SID
    // unset, or Twilio rejecting the number) — that would otherwise no-op silently,
    // the exact class of failure this alert exists to remove, just one level up. Log
    // the error text only: never the destination number, which stays out of every log.
    if (!result.ok) {
      console.error("[ops] documents-received alert not sent", {
        leadId,
        kind,
        error: result.error,
      });
    }
  } catch (error) {
    console.error("[ops] documents-received alert failed", {
      leadId,
      kind,
      error,
    });
  }
}
