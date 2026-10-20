import { POST as prepareReturn } from "@/app/api/prepared-return/route";

export const dynamic = "force-dynamic";

/** Durable download only: all payment, revocation and frozen-figure checks remain shared. */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const { token } = await params;
  const response = await prepareReturn(
    new Request(new URL("/api/prepared-return?format=pdf", request.url), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ downloadToken: token }),
    }),
  );
  response.headers.set("cache-control", "private, no-store");
  response.headers.set("referrer-policy", "no-referrer");
  response.headers.set("x-robots-tag", "noindex, nofollow, noarchive");
  return response;
}
