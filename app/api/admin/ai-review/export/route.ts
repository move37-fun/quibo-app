import { NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { logAdminAction } from "@/lib/admin/audit";
import { getServiceSupabase } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
const PAGE_SIZE = 500;

/** Admin-only review candidates. No raw documents are sent or included. */
export async function GET(request: Request) {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const svc = getServiceSupabase();
  if (!svc) return NextResponse.json({ error: "unavailable" }, { status: 503 });
  const url = new URL(request.url);
  const kind = url.searchParams.get("kind");
  const offset = Number(url.searchParams.get("offset") ?? "0");
  if (
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    !["fields", "merchants"].includes(kind ?? "")
  ) {
    return NextResponse.json({ error: "invalid_query" }, { status: 400 });
  }

  if (kind === "fields") {
    const { data, error } = await svc
      .from("ai_review_labels")
      .select(
        "id, source_kind, source_row_id, field_path, original_value, correct_value, model, prompt_sha256, schema_sha256, rule_version, error_type, review_note, evidence_locator, reviewed_at",
      )
      .neq("source_kind", "merchant_category")
      .order("seq", { ascending: true })
      .range(offset, offset + PAGE_SIZE - 1);
    if (error)
      return NextResponse.json({ error: "read_failed" }, { status: 503 });
    const recorded = await logAdminAction({
      action: "table_exported",
      actor: gate.session.profile,
      subjectType: "table",
      subjectId: "ai_review_labels",
      metadata: {
        rowCount: data?.length ?? 0,
        columns: [
          "id",
          "source_kind",
          "source_row_id",
          "field_path",
          "original_value",
          "correct_value",
          "model",
          "prompt_sha256",
          "schema_sha256",
          "rule_version",
          "error_type",
          "review_note",
          "evidence_locator",
          "reviewed_at",
        ],
        filtered: true,
        kind,
        offset,
      },
    });
    if (!recorded)
      return NextResponse.json({ error: "audit_failed" }, { status: 503 });
    return NextResponse.json(
      {
        kind,
        offset,
        nextOffset: data?.length === PAGE_SIZE ? offset + PAGE_SIZE : null,
        records: data ?? [],
      },
      {
        headers: {
          "content-disposition": `attachment; filename="ai-field-reviews-${offset}.json"`,
          "cache-control": "no-store",
        },
      },
    );
  }

  const [correctionRead, confirmationRead] = await Promise.all([
    svc
      .from("categorize_proposals")
      .select(
        "id, batch_id, merchant_key, outcome, category, model_proposal_id, source_proposal_id, review_error_type, review_note, proposed_at",
      )
      .not("model_proposal_id", "is", null)
      .order("seq", { ascending: true })
      .range(offset, offset + PAGE_SIZE - 1),
    svc
      .from("ai_review_labels")
      .select(
        "id, source_row_id, original_value, correct_value, model, prompt_sha256, schema_sha256, rule_version, review_note, reviewed_at",
      )
      .eq("source_kind", "merchant_category")
      .eq("error_type", "confirmed")
      .order("seq", { ascending: true })
      .range(offset, offset + PAGE_SIZE - 1),
  ]);
  if (correctionRead.error || confirmationRead.error)
    return NextResponse.json({ error: "read_failed" }, { status: 503 });
  const corrections = correctionRead.data ?? [];
  const confirmations = confirmationRead.data ?? [];
  const ids = [
    ...new Set(
      [
        ...corrections.map((row) => row.model_proposal_id),
        ...confirmations.map((row) => row.source_row_id),
      ].filter((id): id is string => typeof id === "string"),
    ),
  ];
  const byId = new Map<string, Record<string, unknown>>();
  // Keep PostgREST URLs bounded even when both review streams fill a page.
  for (let index = 0; index < ids.length; index += 50) {
    const { data: models, error: modelError } = await svc
      .from("categorize_proposals")
      .select(
        "id, outcome, category, confidence, reason, model, prompt_sha256, schema_sha256, rule_version",
      )
      .in("id", ids.slice(index, index + 50));
    if (modelError)
      return NextResponse.json({ error: "read_failed" }, { status: 503 });
    for (const row of models ?? []) byId.set(row.id, row);
  }
  if (ids.some((id) => !byId.has(id)))
    return NextResponse.json(
      { error: "missing_model_baseline" },
      { status: 503 },
    );
  const records = [
    ...corrections.map((row) => ({
      kind: "correction",
      ...row,
      originalModelProposal: byId.get(row.model_proposal_id) ?? null,
    })),
    ...confirmations.map((row) => ({
      kind: "confirmation",
      ...row,
      originalModelProposal: byId.get(row.source_row_id) ?? null,
    })),
  ];
  const recorded = await logAdminAction({
    action: "table_exported",
    actor: gate.session.profile,
    subjectType: "table",
    subjectId: "ai_review_labels",
    metadata: {
      rowCount: records.length,
      columns: [
        "kind",
        "id",
        "batch_id",
        "merchant_key",
        "model_proposal_id",
        "source_proposal_id",
        "outcome",
        "category",
        "review_error_type",
        "review_note",
        "originalModelProposal",
      ],
      filtered: true,
      kind,
      offset,
    },
  });
  if (!recorded)
    return NextResponse.json({ error: "audit_failed" }, { status: 503 });
  return NextResponse.json(
    {
      kind,
      offset,
      nextOffset:
        corrections.length === PAGE_SIZE || confirmations.length === PAGE_SIZE
          ? offset + PAGE_SIZE
          : null,
      records,
    },
    {
      headers: {
        "content-disposition": `attachment; filename="ai-merchant-reviews-${offset}.json"`,
        "cache-control": "no-store",
      },
    },
  );
}
