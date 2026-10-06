import { NextResponse } from "next/server";
import { CUSTOMER_DASHBOARD_ENABLED } from "@/config/customer-dashboard";
import { EXPENSE_TAXONOMY_SIGNED_OFF } from "@/config/expense-categories";
import { requireCustomerApiSession } from "@/lib/auth/customer-session";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { findAdoptableCases } from "@/lib/live-questions/adopt";
import { parseAnswerOwnership } from "@/lib/live-questions/answer-ownership";
import { loadAiReviewCompletion } from "@/lib/upload/ai-review-completion";

export const dynamic = "force-dynamic";

/** Fresh, ownership-checked status for restored Questions pages. */
export async function POST(request: Request) {
  const json = (reviewComplete: boolean) =>
    NextResponse.json(
      { reviewComplete },
      { headers: { "Cache-Control": "no-store" } },
    );
  if (!EXPENSE_TAXONOMY_SIGNED_OFF) return json(false);
  try {
    const body = await request.json();
    const ownership = parseAnswerOwnership(body?.ownership);
    if (!ownership) return json(false);
    let leadId: string | null = null;
    if (ownership.kind === "token") {
      leadId = await getCisDocumentStore().findLeadForUnexpiredToken(
        ownership.token,
      );
    } else {
      if (!CUSTOMER_DASHBOARD_ENABLED) return json(false);
      const gate = await requireCustomerApiSession();
      if (gate.status === "mfa-required") return gate.response;
      if (gate.status !== "ok" || !gate.profile.email) return json(false);
      const cases = await findAdoptableCases(gate.profile.email);
      leadId =
        cases.find((item) => item.leadId === ownership.leadId)?.leadId ?? null;
    }
    return json(leadId ? await loadAiReviewCompletion(leadId) : false);
  } catch {
    return json(false);
  }
}
