import { NextResponse } from "next/server";

/** Customer returns are available only as paid downloads; previews are retired. */
export async function POST(_request: Request) {
  return NextResponse.json({ error: "preview_unavailable" }, { status: 410 });
}
