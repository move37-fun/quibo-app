import { NextResponse } from "next/server";
import type { SecondCheckCode } from "@/lib/recompute/second-check";
import { resolveRevisionOwnership } from "@/lib/return-revisions/ownership";
import {
  publicationDependencies,
  publishReturnRevision,
  revisionErrorResponse,
} from "@/lib/return-revisions/service";
import { parseCaseOwnership } from "@/lib/upload/case-ownership";
export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  const input = await request.json().catch(() => null);
  const proof = parseCaseOwnership(input?.ownership);
  const owner = proof ? await resolveRevisionOwnership(proof) : null;
  if (!owner) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const codes: readonly string[] = [
    "expense_ratio_high",
    "single_claim_large",
    "materials_claimed_low",
  ];
  if (
    typeof input?.draftId !== "string" ||
    !input.draftId ||
    typeof input?.declarationId !== "string" ||
    !input.declarationId ||
    !Array.isArray(input.acknowledgedFlagCodes) ||
    input.acknowledgedFlagCodes.some(
      (code: unknown) => typeof code !== "string" || !codes.includes(code),
    )
  )
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  const result = await publishReturnRevision(
    owner,
    {
      draftId: input.draftId,
      declarationId: input.declarationId,
      acknowledgedFlagCodes: input.acknowledgedFlagCodes as SecondCheckCode[],
    },
    publicationDependencies(request),
  );
  return result.kind === "error"
    ? revisionErrorResponse(result)
    : NextResponse.json({
        revisionId: result.revision.id,
        version: result.revision.version,
      });
}
