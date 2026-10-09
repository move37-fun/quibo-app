/** Delete expired private PDFs without exposing any customer file to the caller. */
import { NextResponse } from "next/server";
import { timingSafeEqual } from "@/lib/crypto/timing-safe";
import { readEnv } from "@/lib/env";
import { getFilingDraftStore } from "@/lib/filing/filing-draft-store";
import { getPreparedArtifactStore } from "@/lib/filing/prepared-artifact-store";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const token = readEnv("PIPELINE_TOKEN");
  const authorization = request.headers.get("authorization") ?? "";
  const presented = authorization.startsWith("Bearer ")
    ? authorization.slice(7)
    : "";
  if (!token || !presented || !timingSafeEqual(presented, token)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const removed = await getPreparedArtifactStore().cleanupExpired();
  const draftsRemoved = await getFilingDraftStore().cleanupExpired();
  return NextResponse.json(
    { ok: true, removed, draftsRemoved },
    { status: 200 },
  );
}
