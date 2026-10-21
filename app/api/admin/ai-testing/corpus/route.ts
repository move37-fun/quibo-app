import { NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { listCorpusReports } from "@/lib/ai-corpus/store";
import { getServiceSupabase } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const client = getServiceSupabase();
  if (!client)
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  const url = new URL(request.url);
  const offset = Number(url.searchParams.get("offset") ?? "0");
  const limit = Number(url.searchParams.get("limit") ?? "10");
  const sort = url.searchParams.get("sort");
  const caseId = url.searchParams.get("caseId") ?? undefined;
  try {
    return NextResponse.json(
      await listCorpusReports(client, {
        caseId,
        offset,
        limit,
        ...(sort ? { sort } : {}),
      }),
    );
  } catch {
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }
}
