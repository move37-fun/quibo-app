import { NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { fieldAtPath, validCorrectValue } from "@/lib/ai/review-labels";
import { getServiceSupabase } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ERROR_TYPES = [
  "confirmed",
  "transcription",
  "omission",
  "direction",
  "date",
  "other",
];

/** Append a verified training/evaluation label. It never changes a live parse. */
export async function POST(request: Request) {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const svc = getServiceSupabase();
  if (!svc) return NextResponse.json({ error: "unavailable" }, { status: 503 });

  let body: Record<string, unknown>;
  try {
    const raw: unknown = await request.json();
    if (!raw || typeof raw !== "object" || Array.isArray(raw))
      throw new Error("invalid body");
    body = raw as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }
  const {
    sourceKind,
    sourceRowId,
    fieldPath,
    correctValue,
    errorType,
    reviewNote,
    evidenceLocator,
  } = body;
  if (
    !["bank_parse", "card_parse", "cis_parse", "merchant_category"].includes(
      String(sourceKind),
    ) ||
    typeof sourceRowId !== "string" ||
    !UUID.test(sourceRowId) ||
    typeof fieldPath !== "string" ||
    !ERROR_TYPES.includes(String(errorType)) ||
    typeof reviewNote !== "string" ||
    reviewNote.trim().length < 10 ||
    reviewNote.trim().length > 500 ||
    (evidenceLocator !== undefined &&
      (typeof evidenceLocator !== "string" || evidenceLocator.length > 120))
  ) {
    return NextResponse.json(
      { error: "invalid_review_evidence" },
      { status: 400 },
    );
  }

  if (sourceKind === "merchant_category") {
    if (fieldPath !== "category" || errorType !== "confirmed") {
      return NextResponse.json(
        { error: "invalid_review_evidence" },
        { status: 400 },
      );
    }
    const { data: proposal, error: proposalError } = await svc
      .from("categorize_proposals")
      .select(
        "id, batch_id, merchant_key, lead_id, proposed_by, category, outcome, model, prompt_sha256, schema_sha256, rule_version",
      )
      .eq("id", sourceRowId)
      .maybeSingle();
    if (proposalError)
      return NextResponse.json({ error: "read_failed" }, { status: 503 });
    if (
      !proposal?.lead_id ||
      !proposal.batch_id ||
      !proposal.merchant_key ||
      proposal.proposed_by !== null ||
      proposal.outcome === "never_allowable"
    )
      return NextResponse.json({ error: "source_not_found" }, { status: 404 });
    const { data: latest, error: latestError } = await svc
      .from("categorize_proposals")
      .select("id")
      .eq("batch_id", proposal.batch_id)
      .eq("merchant_key", proposal.merchant_key)
      .order("seq", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (latestError)
      return NextResponse.json({ error: "read_failed" }, { status: 503 });
    if (latest?.id !== proposal.id)
      return NextResponse.json({ error: "stale_proposal" }, { status: 409 });
    const value = proposal.category ?? proposal.outcome;
    if (correctValue !== value)
      return NextResponse.json(
        { error: "invalid_field_value" },
        { status: 400 },
      );
    const { error } = await svc.from("ai_review_labels").insert({
      lead_id: proposal.lead_id,
      source_kind: sourceKind,
      source_row_id: sourceRowId,
      field_path: "category",
      original_value: value,
      correct_value: value,
      model: proposal.model,
      prompt_sha256: proposal.prompt_sha256,
      schema_sha256: proposal.schema_sha256,
      rule_version: proposal.rule_version,
      error_type: "confirmed",
      review_note: reviewNote.trim(),
      evidence_locator:
        typeof evidenceLocator === "string"
          ? evidenceLocator.trim() || null
          : null,
      reviewed_by: gate.session.profile.email,
    });
    if (error)
      return NextResponse.json({ error: "write_failed" }, { status: 503 });
    return NextResponse.json({ ok: true }, { status: 201 });
  }

  const cis = sourceKind === "cis_parse";
  const { data: source, error: sourceError } = cis
    ? await svc
        .from("parsed_cis_statements")
        .select(
          "id, lead_id, parsed, model, prompt_sha256, schema_sha256, rule_version",
        )
        .eq("id", sourceRowId)
        .maybeSingle()
    : await svc
        .from("parsed_statements")
        .select(
          "id, lead_id, parsed, source_type, model, prompt_sha256, schema_sha256, rule_version",
        )
        .eq("id", sourceRowId)
        .maybeSingle();
  if (sourceError)
    return NextResponse.json({ error: "read_failed" }, { status: 503 });
  if (
    !source?.lead_id ||
    (!cis &&
      (source as { source_type?: string }).source_type !==
        (sourceKind === "bank_parse" ? "bank" : "credit_card"))
  ) {
    return NextResponse.json({ error: "source_not_found" }, { status: 404 });
  }

  const field = fieldAtPath(source.parsed, fieldPath);
  if (
    !field ||
    (errorType === "confirmed"
      ? field.value !== correctValue
      : !validCorrectValue(field.path, field.value, correctValue))
  ) {
    return NextResponse.json({ error: "invalid_field_value" }, { status: 400 });
  }
  if ((errorType === "confirmed") !== (field.value === correctValue)) {
    return NextResponse.json({ error: "unchanged_value" }, { status: 409 });
  }

  const { error } = await svc.from("ai_review_labels").insert({
    lead_id: source.lead_id,
    source_kind: sourceKind,
    source_row_id: sourceRowId,
    field_path: field.path,
    original_value: field.value,
    correct_value: correctValue,
    model: source.model,
    prompt_sha256: source.prompt_sha256,
    schema_sha256: source.schema_sha256,
    rule_version: source.rule_version,
    error_type: errorType,
    review_note: reviewNote.trim(),
    evidence_locator:
      typeof evidenceLocator === "string"
        ? evidenceLocator.trim() || null
        : null,
    reviewed_by: gate.session.profile.email,
  });
  if (error)
    return NextResponse.json({ error: "write_failed" }, { status: 503 });
  return NextResponse.json({ ok: true }, { status: 201 });
}
