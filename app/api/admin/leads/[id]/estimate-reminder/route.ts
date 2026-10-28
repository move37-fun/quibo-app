/** Admin-only values for the manual calculator estimate reminder. */
import { NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { isUuid } from "@/lib/admin/audit-fields";
import { prepareEstimateReminder } from "@/lib/admin/estimate-reminder";

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const { id } = await params;
  if (!isUuid(id))
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  return NextResponse.json(
    await prepareEstimateReminder(id, gate.session.profile),
  );
}
