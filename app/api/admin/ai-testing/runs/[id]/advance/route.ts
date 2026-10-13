import { NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { advanceTestRun } from "@/lib/ai-testing/run-worker";
import { TestRunError } from "@/lib/ai-testing/runs";
import { getServiceSupabase } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const client = getServiceSupabase();
  if (!client)
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  try {
    const { id } = await context.params;
    return NextResponse.json(
      await advanceTestRun(client, id, gate.session.profile),
    );
  } catch (error) {
    const code = error instanceof TestRunError ? error.code : "unavailable";
    const status =
      code === "invalid"
        ? 400
        : code === "not_found"
          ? 404
          : code === "conflict"
            ? 409
            : code === "forbidden"
              ? 403
              : 503;
    return NextResponse.json({ error: code }, { status });
  }
}
