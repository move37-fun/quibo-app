import { NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { isUuid } from "@/lib/admin/audit-fields";
import { loadTestCase, TestCaseError } from "@/lib/ai-testing/cases";
import { deleteTestCase } from "@/lib/ai-testing/delete-case";
import { TestRunError } from "@/lib/ai-testing/runs";
import { getServiceSupabase } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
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
  try {
    return NextResponse.json(
      await loadTestCase(client, id, gate.session.profile),
    );
  } catch (error) {
    const code = error instanceof TestCaseError ? error.code : "unavailable";
    return NextResponse.json(
      { error: code },
      { status: code === "not_found" ? 404 : code === "forbidden" ? 403 : 503 },
    );
  }
}

export async function DELETE(
  _request: Request,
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
  try {
    const result = await deleteTestCase(client, {
      caseId: id,
      actor: gate.session.profile,
    });
    return NextResponse.json(result, {
      status: result.status === "deleted" ? 200 : 503,
    });
  } catch (error) {
    const code = error instanceof TestRunError ? error.code : "unavailable";
    return NextResponse.json(
      { error: code },
      { status: code === "not_found" ? 404 : code === "conflict" ? 409 : 503 },
    );
  }
}
