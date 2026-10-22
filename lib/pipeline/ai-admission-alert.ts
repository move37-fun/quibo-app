import "server-only";
import { readEnv } from "@/lib/env";
import { getServiceSupabase } from "@/lib/supabase/server";
import { sendSmsMessage } from "@/lib/whatsapp/send";

/** A database claim throttles every Worker and records even uncertain SMS sends. */
export async function alertStaffForAiHold(
  reason: "budget_hold" | "provider_hold",
): Promise<void> {
  const service = getServiceSupabase();
  if (!service) return;
  const { data: alertId, error } = await service.rpc(
    "claim_statement_ai_alert",
    {
      p_reason: reason,
    },
  );
  if (error) {
    console.error("[statement-ai] alert throttle unavailable", { reason });
    return;
  }
  if (!alertId) return;
  const recipient = readEnv("OPS_ALERT_NUMBER");
  const result = recipient
    ? await sendSmsMessage(
        recipient,
        reason === "budget_hold"
          ? "Quibo AI processing is on a budget hold. Review recorded AI costs and waiting cases in /admin."
          : "Quibo AI processing is on a provider hold. Review waiting cases in /admin.",
      )
    : { ok: false, submission: "not_submitted" as const };
  const status = result.ok
    ? "sent"
    : result.submission === "not_submitted"
      ? "failed"
      : "unknown";
  const saved = await service
    .from("statement_ai_alert_attempts")
    .update({ send_status: status })
    .eq("id", alertId);
  if (saved.error || !result.ok)
    console.error("[statement-ai] staff alert not confirmed", {
      reason,
      status,
    });
}
