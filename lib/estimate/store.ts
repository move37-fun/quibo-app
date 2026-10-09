/**
 * Narrow monthly-pay projection for the token estimate page. The figure comes
 * from the latest capture answer in question_submissions; this module returns
 * only that scalar, never the rest of the submission.
 */
import "server-only";
import { getServiceSupabase } from "@/lib/supabase/server";

/** A missing, malformed or nonpositive figure cannot drive an estimate. */
export function parseDeclaredMonthlyPay(raw: unknown): number | null {
  if (typeof raw !== "number" && typeof raw !== "string") return null;
  const value = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(value) || value <= 0) return null;
  return value;
}

export async function loadDeclaredMonthlyPay(
  leadId: string,
): Promise<number | null> {
  const client = getServiceSupabase();
  if (!client) return null;

  const { data, error } = await client.rpc("current_capture_monthly_pay", {
    p_lead_id: leadId,
  });
  if (error) {
    console.error("[estimate] declared pay read failed", error.message);
    return null;
  }
  return parseDeclaredMonthlyPay(data);
}
