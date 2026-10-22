import { NextResponse } from "next/server";
import {
  AUTO_PIPELINE_ENABLED,
  isDurableStatementQueueEnabled,
} from "@/config/auto-pipeline";
import {
  listStalledCisPipelineDocuments,
  MAX_CIS_PIPELINE_RESUMES_PER_SWEEP,
} from "@/lib/cis-documents/pipeline-lease";
import { dispatchNextCisHop } from "@/lib/cis-documents/pipeline-runner";
import { timingSafeEqual } from "@/lib/crypto/timing-safe";
import { readEnv } from "@/lib/env";

export const dynamic = "force-dynamic";

function authorized(request: Request) {
  const expected = readEnv("PIPELINE_TOKEN");
  const header = request.headers.get("authorization") ?? "";
  const presented = header.startsWith("Bearer ") ? header.slice(7) : "";
  return Boolean(expected && presented && timingSafeEqual(presented, expected));
}

export async function POST(request: Request) {
  if (!authorized(request))
    return NextResponse.json(
      { ok: false, error: "Unauthorised." },
      { status: 401 },
    );
  if (!AUTO_PIPELINE_ENABLED)
    return new NextResponse("Not found", { status: 404 });
  // The bank sweep reconciles both families in Queue mode. Keep this authenticated
  // endpoint harmless for cron jobs still calling both legacy routes.
  if (isDurableStatementQueueEnabled())
    return NextResponse.json({ ok: true, resumed: 0 });
  const candidates = await listStalledCisPipelineDocuments();
  if (!candidates)
    return NextResponse.json(
      { ok: false, error: "state_unavailable" },
      { status: 503 },
    );
  let resumed = 0;
  for (const candidate of candidates.slice(
    0,
    MAX_CIS_PIPELINE_RESUMES_PER_SWEEP,
  )) {
    if (await dispatchNextCisHop(candidate.documentId, candidate.hop, 0))
      resumed += 1;
  }
  return NextResponse.json({ ok: true, resumed });
}
