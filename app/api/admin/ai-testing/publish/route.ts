import { NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { publishPrompt } from "@/lib/ai-testing/publish";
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
    typeof body.draftId !== "string" ||
    typeof body.draftRunId !== "string" ||
    typeof body.baselineRunId !== "string"
  )
    return NextResponse.json({ error: "invalid" }, { status: 400 });
  try {
    return NextResponse.json(
      await publishPrompt(client, { ...body, actor: gate.session.profile }),
    );
  } catch (error) {
    const code = error instanceof TestRunError ? error.code : "unavailable";
    return NextResponse.json(
      { error: code },
      { status: code === "invalid" ? 400 : code === "conflict" ? 409 : 503 },
    );
  }
}
