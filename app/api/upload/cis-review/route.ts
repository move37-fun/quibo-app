import { NextResponse } from "next/server";
import { getCisReviewDraft } from "@/lib/cis-documents/review";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { getLeadStore } from "@/lib/leads/store";
import { getLiveQuestionStore } from "@/lib/live-questions/store";
import type { Answer } from "@/lib/live-questions/types";
import { getServiceSupabase } from "@/lib/supabase/server";
import { paidCaseEditResponse } from "@/lib/upload/paid-case";

export const dynamic = "force-dynamic";

async function leadFor(
  body: { token?: unknown } | null,
): Promise<string | null> {
  const token = typeof body?.token === "string" ? body.token : "";
  return token ? getCisDocumentStore().findLeadForUnexpiredToken(token) : null;
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  const leadId = await leadFor(body);
  if (!leadId)
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  const paidRefusal = await paidCaseEditResponse(leadId);
  if (paidRefusal) return paidRefusal;
  const draft = await getCisReviewDraft(leadId);
  if (body?.action === "draft") return NextResponse.json({ ok: true, draft });
  if (draft.status !== "ready")
    return NextResponse.json({ error: "review_not_ready" }, { status: 409 });
  const grossPence = body?.grossPence;
  const deductedPence = body?.deductedPence;
  const materialsPence = body?.materialsPence;
  const claimMaterials = body?.claimMaterials;
  if (
    ![grossPence, deductedPence, materialsPence].every(
      (value) =>
        typeof value === "number" && Number.isInteger(value) && value >= 0,
    ) ||
    Number(grossPence) <= 0 ||
    Number(deductedPence) > Number(grossPence)
  ) {
    return NextResponse.json({ error: "invalid_figures" }, { status: 400 });
  }
  const taxYear = await getLeadStore().taxYearFor(leadId);
  if (!taxYear)
    return NextResponse.json({ error: "tax_year_missing" }, { status: 409 });
  const answers: Answer[] = [
    {
      questionId: "turnover_declared",
      kind: "turnover_declared",
      turnoverPence: grossPence as number,
      cisDeductedPence: deductedPence as number,
    },
    {
      questionId: "cis_materials_declared",
      kind: "cis_materials_declared",
      materialsPence: materialsPence as number,
      claimAsExpense: claimMaterials === true,
    },
  ];
  const saved = await getLiveQuestionStore().saveAnswers(
    answers.map((answer) => ({ leadId, profileId: null, taxYear, answer })),
  );
  if (!saved)
    return NextResponse.json({ error: "save_failed" }, { status: 500 });
  const svc = getServiceSupabase();
  if (!svc || !draft.evidenceVersion) {
    return NextResponse.json(
      { error: "confirmation_unavailable" },
      { status: 503 },
    );
  }
  const { error: confirmationError } = await svc
    .from("cis_review_confirmations")
    .upsert(
      {
        lead_id: leadId,
        tax_year: taxYear,
        evidence_version: draft.evidenceVersion,
        gross_pence: grossPence,
        deducted_pence: deductedPence,
        materials_pence: materialsPence,
        claim_materials: claimMaterials === true,
      },
      { onConflict: "lead_id,tax_year" },
    );
  if (confirmationError)
    return NextResponse.json(
      { error: "confirmation_unavailable" },
      { status: 503 },
    );
  return NextResponse.json({ ok: true });
}
