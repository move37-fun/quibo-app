import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/** Existing receipt links now open the table; the destination rechecks the paid capability. */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const { token } = await params;
  const headers = {
    "cache-control": "private, no-store",
    "referrer-policy": "no-referrer",
    "x-robots-tag": "noindex, nofollow, noarchive",
  };
  if (!/^[a-f0-9]{64}$/.test(token))
    return new Response("Not found", { status: 404, headers });
  const response = NextResponse.redirect(
    new URL(`/upload/receipt/${token}`, request.url),
    303,
  );
  for (const [key, value] of Object.entries(headers))
    response.headers.set(key, value);
  return response;
}
