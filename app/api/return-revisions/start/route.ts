import { NextResponse } from "next/server";
import { resolveRevisionOwnership } from "@/lib/return-revisions/ownership";
import {
  revisionErrorResponse,
  startReturnRevision,
} from "@/lib/return-revisions/service";
import { parseCaseOwnership } from "@/lib/upload/case-ownership";

export const dynamic = "force-dynamic";
/** Ownership and filing acknowledgment precede any creation of a paid draft. */
export async function POST(request: Request) {
  const input = await request.json().catch(() => null);
  const proof = parseCaseOwnership(input?.ownership);
  const owner = proof ? await resolveRevisionOwnership(proof) : null;
  if (!owner) return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (
    (input?.filingStatus !== "filed" && input?.filingStatus !== "not_filed") ||
    typeof input?.guidanceAcknowledged !== "boolean"
  ) {
    return NextResponse.json(
      { error: "invalid_filing_status" },
      { status: 400 },
    );
  }
  const result = await startReturnRevision(owner, {
    filingStatus: input.filingStatus,
    guidanceAcknowledged: input.guidanceAcknowledged,
  });
  return result.kind === "error"
    ? revisionErrorResponse(result)
    : NextResponse.json(
        { revisionId: result.draft.id, questionsHref: result.questionsHref },
        { status: result.resumed ? 200 : 201 },
      );
}
