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
import { AUTO_PIPELINE_ENABLED } from "@/config/auto-pipeline";
import { readEnv } from "@/lib/env";
import { sendSmsMessage } from "@/lib/whatsapp/send";

/**
 * Tell whoever is on duty that a subbie's documents have arrived.
 *
 * WHY THIS EXISTS. Parse and categorise used to be admin-triggered by choice, and
 * that click was what let a customer reach their questions, their figure, and the
 * card step — so until someone pressed it, a subbie who had done everything we
 * asked could go no further. Before this alert existed, nothing announced that the
 * wait had started, and with ads running and leads arriving outside UK hours, that
 * is where the journey stalled silently.
 *
 * AUTOMATION NOW EXISTS (`AUTO_PIPELINE_ENABLED`), but it SHIPS OFF and every
 * environment starts that way — so the alert's wording is DERIVED from the flag
 * rather than asserting either state unconditionally. Telling an operator "run
 * parse + categorise" while the flag is on would waste a click on work already
 * running; telling them "this is automatic" while it is off would tell them to
 * stand down on exactly the customer this whole build exists to unblock. See
 * `nextStepFor` for the two wordings.
 *
 * The alert carries a lead id and which kind of document arrived — nothing more.
 *
 * FAIL-SOFT because the caller is a customer-facing upload route that has ALREADY
 * SUCCEEDED: the subbie's documents are safely stored, and an alert failure must never
 * be reported to them as a failed upload.
 *
 * FIRES TWICE, EXPECTEDLY, for a lead who uses both CIS doors: once when the
 * in-calculator `"cis"` step's files-only batch is recorded
 * (POST /api/cis-documents/statements), and again when that same lead later completes
 * the identity-bearing submission on the tokenised link (POST /api/cis-documents/submit).
 * This is a consequence of the alert now sitting on the main funnel rather than the rare
 * standalone-token-only door it was built for — not a bug to dedupe. An operator seeing
 * two "CIS documents received" texts for one lead just means that lead used both doors,
 * which is worth knowing either way (a batch and, later, a claimed submission).
 */

/**
 * The one line that changes with the flag. Exported so a test can assert both
 * branches without sending an SMS — the wording is what this alert exists to get
 * right, and it must stay correct in whichever state the flag actually ships in.
 */
export function nextStepFor(): string {
  return AUTO_PIPELINE_ENABLED
    ? "Parse and categorise are running automatically."
    : "Run parse + categorise so they can be asked their questions.";
}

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
      `Quibo: ${what} received for lead ${leadId}. ${nextStepFor()}`,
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
 * runParseFile/runCategorize, or one the pipeline mints itself: "hop_ceiling",
 * "cap_exceeded", "batch_missing", "counts_unavailable", "state_unreadable",
 * "persist_failed" (the work ran and the row did not save), "runner_threw",
 * "kickoff_failed" (hop 0 was refused, so nothing ever started), "kickoff_threw" (the
 * hop 0 dispatch itself threw — network/DNS, distinct from a refusal so an operator
 * can tell them apart), "dispatch_failed", "hop_not_scheduled" (a hop answered 202
 * but was never going to run — for hop 0 this means the whole batch never starts, not
 * just this step), and "batch_partially_blocked" (Task 3, 15 Sep 2026 — a `ready`
 * verdict carried a blocked family alongside a usable one; UNLIKE every other reason
 * here, this one does NOT precede a stop — the batch still categorises on its usable
 * family, and this alert only tells a human some of the subbie's documents did not
 * make it). `detail` on that one names each blocked family and why
 * (`source:reason`, e.g. `credit_card:unreadable`) — a document family and a
 * closed-set code, never a figure or a narrative. `cap` names which ceiling, when
 * that is the reason, so one SMS points at one query.
 *
 * FAIL-SOFT, ALWAYS, and for a sharper reason than its sibling's: this runs inside
 * ctx.waitUntil with no request left to fail, so an unhandled rejection here would be
 * an unattributable crash in background work rather than a failed response.
 */
/**
 * How much of an underlying error may ride along in the SMS.
 *
 * An SMS is billed and segmented by length and a driver error can be a wall of text,
 * so this bounds one stalled batch to a sensible message. The head is what carries
 * the diagnosis — "fetch failed", "too many subrequests" — so truncating the tail
 * loses little.
 */
const MAX_ALERT_DETAIL_CHARS = 120;

export async function notifyOpsPipelineStalled(input: {
  batchId: string;
  leadId: string | null;
  reason: string;
  cap?: string;
  /**
   * The underlying error, when the stop had one.
   *
   * ⚠️ THIS IS THE DURABLE RECORD, and that is not a nicety. Twilio's message
   * history is queryable months later; a Worker's console log is gone in minutes,
   * and when the hop-14 stall was investigated live `wrangler tail` dropped exactly
   * the failing invocations. The reason code alone says a read failed — this says
   * which failure it was.
   *
   * Never a customer figure or identifier: callers pass a driver/network message.
   */
  detail?: string;
}): Promise<void> {
  const to = readEnv("OPS_ALERT_NUMBER");
  // Unset means "alerts are off", not an error — see the module header.
  if (!to) return;

  const withCap = input.cap ? `${input.reason} (${input.cap})` : input.reason;
  const detail = input.detail?.trim();
  const truncatedDetail = detail?.slice(0, MAX_ALERT_DETAIL_CHARS);
  const because = truncatedDetail ? `${withCap}: ${truncatedDetail}` : withCap;
  // "unknown" rather than an omitted field: bank_statement_uploads.lead_id is
  // nullable, and a silently missing id reads as a formatting bug rather than as
  // "this batch could not be attributed".
  const lead = input.leadId ?? "unknown";

  // Review fix A (Task 3, 15 Sep 2026): "batch_partially_blocked" is the ONE reason
  // that does NOT precede a stop (see this function's own doc comment) — the run
  // CONTINUED and categorised the families that reconciled. Sending it through the
  // same "pipeline stopped ... Run parse + categorise from /admin" wording every
  // other reason uses would tell an operator the opposite of what happened: nothing
  // stopped, categorise already ran (or is running), and instructing a manual re-run
  // would either duplicate an irreversible transmission of merchant narratives that
  // already went out, or send them hunting a stall that never occurred. So this one
  // reason gets its own sentence, naming what was excluded via `detail` instead of
  // instructing a re-run. Every other reason keeps today's wording unchanged.
  const body =
    input.reason === "batch_partially_blocked"
      ? `Quibo: statement pipeline for lead ${lead} (batch ${input.batchId}) ` +
        `categorised the families that reconciled. Excluded: ` +
        `${truncatedDetail ?? "see /admin"}. Some documents may need re-uploading.`
      : `Quibo: statement pipeline stopped for lead ${lead} ` +
        `(batch ${input.batchId}): ${because}. Run parse + categorise from /admin.`;

  try {
    const result = await sendSmsMessage(to, body);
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
