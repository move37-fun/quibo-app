import { NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { compareRuns } from "@/lib/ai-testing/compare";
import { TestRunError } from "@/lib/ai-testing/runs";
import { getServiceSupabase } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const client = getServiceSupabase();
  if (!client)
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  const body = await request.json().catch(() => null);
  if (
    !body ||
    typeof body.leftRunId !== "string" ||
    typeof body.rightRunId !== "string"
  )
    return NextResponse.json({ error: "invalid" }, { status: 400 });
  try {
    return NextResponse.json(
      await compareRuns(
        client,
        body.leftRunId,
        body.rightRunId,
        gate.session.profile,
      ),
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
