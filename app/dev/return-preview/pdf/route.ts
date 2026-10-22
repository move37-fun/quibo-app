import { NextResponse } from "next/server";
/** Historical generated-return preview; no longer available. */
export async function GET(_request: Request) {
  if (process.env.NODE_ENV !== "development")
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json({ error: "format_retired" }, { status: 410 });
}
