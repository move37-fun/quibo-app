import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isBankSourceValidationEnabled } from "@/config/bank-source-validation";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { resumeBankSourceValidation } from "@/lib/bank-statements/source-resume";
export const dynamic = "force-dynamic";
export async function POST(
  _request: NextRequest,
  context: { params: Promise<{ batchId: string }> },
) {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  if (!isBankSourceValidationEnabled())
    return new NextResponse("Not found", { status: 404 });
  const { batchId } = await context.params;
  if (!z.uuid().safeParse(batchId).success)
    return NextResponse.json({ error: "invalid_batch" }, { status: 400 });
  const result = await resumeBankSourceValidation({
    batchId,
    actorId: gate.session.profile.id,
  });
  return NextResponse.json(result, {
    status:
      result.kind === "queued" ? 202 : result.kind === "refused" ? 409 : 503,
  });
}
