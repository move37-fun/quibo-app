import { NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { logAdminAction } from "@/lib/admin/audit";
import {
  createTestCase,
  listTestCases,
  TestCaseError,
} from "@/lib/ai-testing/cases";
import { getServiceSupabase } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

function failure(error: unknown) {
  if (error instanceof TestCaseError) {
    const status =
      error.code === "invalid" ? 400 : error.code === "forbidden" ? 403 : 503;
    return NextResponse.json({ error: error.code }, { status });
  }
  return NextResponse.json({ error: "unavailable" }, { status: 503 });
}

export async function GET(request: Request) {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const client = getServiceSupabase();
  if (!client) return failure(new TestCaseError("unavailable"));
  const url = new URL(request.url);
  const offset = Number(url.searchParams.get("offset") ?? "0");
  const limit = Number(url.searchParams.get("limit") ?? "50");
  const sort = url.searchParams.get("sort");
  try {
    return NextResponse.json(
      await listTestCases(client, gate.session.profile, {
        offset,
        limit,
        ...(sort ? { sort } : {}),
      }),
    );
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: Request) {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const client = getServiceSupabase();
  if (!client) return failure(new TestCaseError("unavailable"));
  const body = await request.json().catch(() => null);
  if (
    !body ||
    typeof body.name !== "string" ||
    typeof body.taxYear !== "string"
  )
    return failure(new TestCaseError("invalid"));
  try {
    const testCase = await createTestCase(client, {
      name: body.name,
      taxYear: body.taxYear,
      actor: gate.session.profile,
    });
    const logged = await logAdminAction({
      action: "ai_test_case_created",
      actor: gate.session.profile,
      subjectType: "lead",
      subjectId: testCase.id,
      leadId: testCase.id,
      metadata: { taxYear: testCase.taxYear },
    });
    if (!logged)
      return NextResponse.json(
        { error: "audit_unavailable", caseId: testCase.id },
        { status: 503 },
      );
    return NextResponse.json(testCase, { status: 201 });
  } catch (error) {
    return failure(error);
  }
}
