/**
 * The ops alerts: SMS to whoever is on duty when a subbie's journey needs a human.
 *
 * THREE PROPERTIES ARE SHARED BY EVERY ALERT IN THIS FILE, and each function's own
 * header argues only what is specific to it.
 *
 * SMS rather than WhatsApp: these go to a member of staff outside any 24-hour
 * customer-service window, and SMS has no window at all, so no approved template is
 * needed.
 *
 * NO PII, deliberately. Ids and a reason code only — enough to act on from the admin
 * dashboard, and nothing that turns a staff member's phone into a place customer data
 * is retained. Never a name, a figure, a merchant, a file name or a discrepancy.
 *
 * FAIL-SOFT, ALWAYS. Every one of these swallows its errors and returns void. Their
 * callers have either already succeeded (an upload whose files are stored) or have no
 * request left to fail at all (background work inside ctx.waitUntil), so a failed
 * alert must never surface as a failed operation.
 */
import { readEnv } from "@/lib/env";
import { sendSmsMessage } from "@/lib/whatsapp/send";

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
 * The alert carries a lead id and which kind of document arrived — nothing more.
 *
 * FAIL-SOFT because the caller is a customer-facing upload route that has ALREADY
 * SUCCEEDED: the subbie's documents are safely stored, and an alert failure must never
 * be reported to them as a failed upload.
 */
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

/**
 * Tell whoever is on duty that a batch stopped part-way through the pipeline.
 *
 * WHY THIS IS PART OF THE AUTOMATION rather than a follow-up. Reconciliation is
 * zero-tolerance by design — any declared unreadable line, a missing balance, or a
 * single penny of discrepancy — so an unreconcilable batch is a NORMAL outcome. And to
 * a customer it renders identically to one uploaded thirty seconds ago, because
 * loadCaseProposals collapses every non-ready verdict into one awaiting_processing
 * state. With the operator click removed, nobody notices, and the subbie waits forever
 * one step short of paying.
 *
 * `reason` is a STABLE CODE, never prose — a PipelineStopReason, a refusal code from
 * runParseFile/runCategorise, or one of the runner's own ("cap_exceeded",
 * "batch_missing", "counts_unavailable"). `cap` names which ceiling, when that is the
 * reason, so one SMS points at one query.
 *
 * FAIL-SOFT, ALWAYS, and for a sharper reason than its sibling's: this runs inside
 * ctx.waitUntil with no request left to fail, so an unhandled rejection here would be
 * an unattributable crash in background work rather than a failed response.
 */
export async function notifyOpsPipelineStalled(input: {
  batchId: string;
  leadId: string | null;
  reason: string;
  cap?: string;
}): Promise<void> {
  const to = readEnv("OPS_ALERT_NUMBER");
  // Unset means "alerts are off", not an error — see the module header.
  if (!to) return;

  const because = input.cap ? `${input.reason} (${input.cap})` : input.reason;
  try {
    const result = await sendSmsMessage(
      to,
      // "unknown" rather than an omitted field: bank_statement_uploads.lead_id is
      // nullable, and a silently missing id reads as a formatting bug rather than as
      // "this batch could not be attributed".
      `Quibo: statement pipeline stopped for lead ${input.leadId ?? "unknown"} ` +
        `(batch ${input.batchId}): ${because}. Run parse + categorise from /admin.`,
    );
    // The ok:false channel, not an exception — see notifyOpsDocumentsReceived's note.
    // Log the error text only: never the destination number.
    if (!result.ok) {
      console.error("[ops] pipeline-stalled alert not sent", {
        batchId: input.batchId,
        reason: input.reason,
        error: result.error,
      });
    }
  } catch (error) {
    console.error("[ops] pipeline-stalled alert failed", {
      batchId: input.batchId,
      reason: input.reason,
      error,
    });
  }
}
