/** Staff-only, read-only pagination. Neither money nor customer data is sent to Anthropic here. */
import { NextResponse } from "next/server";
import { loadLeadAiCosts } from "@/lib/admin/ai-costs";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { isUuid } from "@/lib/admin/audit-fields";
import { fetchById } from "@/lib/admin/data";
import { aiCostCursorSchema } from "@/lib/ai-costs/response";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const { id } = await params;
  const query = new URL(request.url).searchParams;
  const before = query.get("before");
  const beforeId = query.get("beforeId");
  const cursor =
    before !== null || beforeId !== null
      ? aiCostCursorSchema.safeParse({ startedAt: before, id: beforeId })
      : null;
  const headers = { "Cache-Control": "private, no-store" };
  if (!isUuid(id) || (cursor && !cursor.success))
    return NextResponse.json(
      { error: "invalid_request" },
      { status: 400, headers },
    );
  try {
    if (!(await fetchById("leads", id, "id")))
      return NextResponse.json(
        { error: "not_found" },
        { status: 404, headers },
      );
  } catch {
    return NextResponse.json(
      { status: "unavailable" },
      { status: 503, headers },
    );
  }
  const data = await loadLeadAiCosts(
    id,
    cursor?.success ? cursor.data : undefined,
  );
  return NextResponse.json(data, {
    status: data.status === "available" ? 200 : 503,
    headers,
  });
}
