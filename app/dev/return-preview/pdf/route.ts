import { NextResponse } from "next/server";
import { renderPreparedPack } from "@/lib/pdf-rendering/render-pack";
import { demoRevisedSnapshot, demoSnapshot } from "../fixture";

const cachedPdfs = new Map<string, Uint8Array>();
/** Development fixtures never read customer records, authorise or charge. */
export async function GET(request: Request) {
  if (process.env.NODE_ENV !== "development")
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  const params = new URL(request.url).searchParams;
  const selector = params.get("revision");
  const profile =
    params.get("profile") === "gotenberg-v1" ? "gotenberg-v1" : "legacy-v1";
  const snapshot = selector ? demoRevisedSnapshot : demoSnapshot;
  const revision = selector
    ? {
        version: 1,
        filingStatus:
          selector === "filed" ? ("filed" as const) : ("not_filed" as const),
      }
    : undefined;
  const cacheKey = `${profile}:${selector ?? "original"}`;
  let bytes = cachedPdfs.get(cacheKey);
  if (!bytes) {
    bytes = await renderPreparedPack({ snapshot, revision, request, profile });
    cachedPdfs.set(cacheKey, bytes);
  }
  return new Response(new Uint8Array(bytes), {
    headers: {
      "content-type": "application/pdf",
      "cache-control": "no-store",
      "content-disposition": 'attachment; filename="demo-tax-return.pdf"',
    },
  });
}
