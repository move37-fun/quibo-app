import { NextResponse } from "next/server";
import { contactDetailsFor } from "@/lib/contact/case-details";
import { resolveCaseRequest } from "@/lib/upload/resolve-case-request";

export const dynamic = "force-dynamic";

/** Supply previously captured fields to a support form after checking its case proof. */
export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body))
      throw new Error("Invalid body");
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
  const owner = await resolveCaseRequest(body);
  if (!owner || owner instanceof Response)
    return owner instanceof Response
      ? owner
      : NextResponse.json({ ok: false }, { status: 404 });
  const details = await contactDetailsFor(owner.leadId);
  if (!details) return NextResponse.json({ ok: false }, { status: 404 });
  return NextResponse.json(
    { ok: true, details },
    { headers: { "Cache-Control": "no-store" } },
  );
}
