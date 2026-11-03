import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isBankPromptRecoveryEnabled } from "@/config/bank-prompt-recovery";
import { requireAdminApi } from "@/lib/admin/api-guard";
import {
  recoverBankPrompt,
  reviewBankPromptRecovery,
} from "@/lib/bank-statements/prompt-recovery";
import { bankPromptRecoveryInput } from "@/lib/bank-statements/prompt-recovery-types";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ batchId: string }> };
const unavailable = () =>
  NextResponse.json({ error: "recovery_unavailable" }, { status: 503 });

export async function GET(_request: NextRequest, context: Context) {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  if (!isBankPromptRecoveryEnabled())
    return new NextResponse("Not found", { status: 404 });
  const { batchId } = await context.params;
  if (!z.uuid().safeParse(batchId).success)
    return NextResponse.json({ error: "invalid_batch" }, { status: 400 });
  const result = await reviewBankPromptRecovery(batchId);
  return result ? NextResponse.json(result) : unavailable();
}

export async function POST(request: NextRequest, context: Context) {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  if (!isBankPromptRecoveryEnabled())
    return new NextResponse("Not found", { status: 404 });
  const { batchId } = await context.params;
  const body = bankPromptRecoveryInput.safeParse(
    await request.json().catch(() => null),
  );
  if (!z.uuid().safeParse(batchId).success || !body.success)
    return NextResponse.json({ error: "invalid_review" }, { status: 400 });
  const result = await recoverBankPrompt({
    ...body.data,
    batchId,
    actorId: gate.session.profile.id,
  });
  return result
    ? NextResponse.json(result, {
        status: result.kind === "recovered" ? 200 : 409,
      })
    : unavailable();
}
