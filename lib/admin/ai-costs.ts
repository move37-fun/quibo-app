/** Admin-only lead accounting reads. Source-document visibility never filters past spending. */
import "server-only";
import { notFound } from "next/navigation";
import { ADMIN_DASHBOARD_ENABLED } from "@/config/admin";
import { parseLeadAiCosts } from "@/lib/ai-costs/response";
import type { AiCostCursor, LeadAiCosts } from "@/lib/ai-costs/types";
import { getAdminSupabase } from "./data";
import { requireAdmin } from "./session";

/** Gate before reading, and keep auth redirects outside the recoverable database failure branch. */
export async function loadLeadAiCosts(
  leadId: string,
  cursor?: AiCostCursor,
): Promise<LeadAiCosts> {
  if (!ADMIN_DASHBOARD_ENABLED) notFound();
  await requireAdmin();
  try {
    const { data, error } = await getAdminSupabase().rpc("read_lead_ai_costs", {
      p_lead_id: leadId,
      p_before_started_at: cursor?.startedAt ?? null,
      p_before_id: cursor?.id ?? null,
      p_limit: 25,
    });
    if (error) return { status: "unavailable" };
    return (
      parseLeadAiCosts({ ...data, status: "available" }) ?? {
        status: "unavailable",
      }
    );
  } catch {
    return { status: "unavailable" };
  }
}
