import { NextResponse } from "next/server";
import {
  MAX_BANK_STATEMENT_FILES,
  MAX_CARD_STATEMENT_FILES,
  MAX_STATEMENT_FILES,
} from "@/config/uploads";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { logAdminAction } from "@/lib/admin/audit";
import { isUuid } from "@/lib/admin/audit-fields";
import {
  TestCaseError,
  type TestDocumentType,
  uploadTestDocuments,
} from "@/lib/ai-testing/cases";
import { getServiceSupabase } from "@/lib/supabase/server";
import {
  validateCombinedTotalSize,
  validateStatementFiles,
} from "@/lib/uploads/files";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const { id } = await context.params;
  if (!isUuid(id))
    return NextResponse.json({ error: "invalid" }, { status: 400 });
  const client = getServiceSupabase();
  if (!client)
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  const form = await request.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "invalid" }, { status: 400 });
  const files = form.getAll("files");
  const rawTypes = form.get("documentTypes");
  let types: unknown;
  try {
    types = JSON.parse(String(rawTypes));
  } catch {
    types = null;
  }
  if (
    !Array.isArray(types) ||
    types.length !== files.length ||
    files.length === 0 ||
    files.some((item) => !(item instanceof File)) ||
    types.some((type) => !["bank", "credit_card", "cis"].includes(type))
  )
    return NextResponse.json({ error: "invalid" }, { status: 400 });
  const browserFiles = files as File[];
  for (const [kind, limit] of [
    ["bank", MAX_BANK_STATEMENT_FILES],
    ["credit_card", MAX_CARD_STATEMENT_FILES],
    ["cis", MAX_STATEMENT_FILES],
  ] as const) {
    const selected = browserFiles.filter((_, index) => types[index] === kind);
    if (selected.length && validateStatementFiles(selected, limit))
      return NextResponse.json({ error: "invalid" }, { status: 400 });
  }
  if (validateCombinedTotalSize(browserFiles))
    return NextResponse.json({ error: "invalid" }, { status: 400 });
  try {
    const prepared = await Promise.all(
      browserFiles.map(async (file, index) => ({
        name: file.name,
        type: file.type,
        size: file.size,
        bytes: new Uint8Array(await file.arrayBuffer()),
        documentType: types[index] as TestDocumentType,
      })),
    );
    const result = await uploadTestDocuments(client, {
      caseId: id,
      files: prepared,
      actor: gate.session.profile,
    });
    const logged = await logAdminAction({
      action: "ai_test_documents_uploaded",
      actor: gate.session.profile,
      subjectType: "lead",
      subjectId: id,
      leadId: id,
      metadata: {
        batchIds: result.batches.map((batch) => batch.batchId),
        documentCount: result.batches.reduce(
          (count, batch) => count + batch.documentIds.length,
          0,
        ),
      },
    });
    if (!logged)
      return NextResponse.json(
        { error: "audit_unavailable", result },
        { status: 503 },
      );
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    if (error instanceof TestCaseError) {
      const status =
        error.code === "invalid"
          ? 400
          : error.code === "forbidden"
            ? 403
            : error.code === "not_found"
              ? 404
              : error.code === "conflict"
                ? 409
                : error.code === "partial"
                  ? 503
                  : 503;
      return NextResponse.json({ error: error.code }, { status });
    }
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }
}
