import { NextResponse } from "next/server";
import { resolveRevisionOwnership } from "@/lib/return-revisions/ownership";
import { revisionErrorResponse } from "@/lib/return-revisions/service";
import { parseCaseOwnership } from "@/lib/upload/case-ownership";

export const dynamic = "force-dynamic";
/** Customers must request paid form changes through support; archived downloads remain available. */
export async function POST(request: Request) {
  const input = await request.json().catch(() => null);
  const proof = parseCaseOwnership(input?.ownership);
  const owner = proof ? await resolveRevisionOwnership(proof) : null;
  if (!owner) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return revisionErrorResponse({ kind: "error", code: "contact_support" });
}
