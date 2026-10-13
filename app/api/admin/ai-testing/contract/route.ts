import { NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { currentRunContract } from "@/lib/ai-testing/runs";

export const dynamic = "force-dynamic";

export async function GET() {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  return NextResponse.json(await currentRunContract());
}
