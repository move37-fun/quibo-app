import { NextResponse } from "next/server";
import {
  AUTO_PIPELINE_ENABLED,
  isDurableStatementQueueEnabled,
} from "@/config/auto-pipeline";
import { isUuid } from "@/lib/admin/audit-fields";
import { scheduleBackground } from "@/lib/bank-statements/pipeline-scheduler";
import { advanceCisPipeline } from "@/lib/cis-documents/pipeline-runner";
import { timingSafeEqual } from "@/lib/crypto/timing-safe";
import { readEnv } from "@/lib/env";
import { enqueueStatementWork } from "@/lib/pipeline/queue-dispatch";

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
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }
  const raw = (body ?? {}) as {
    documentId?: unknown;
    hop?: unknown;
    chainDepth?: unknown;
  };
  if (
    !isUuid(raw.documentId) ||
    typeof raw.hop !== "number" ||
    !Number.isInteger(raw.hop) ||
    raw.hop < 0
  ) {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }
  const chainDepth = raw.chainDepth === undefined ? 0 : raw.chainDepth;
  if (
    typeof chainDepth !== "number" ||
    !Number.isInteger(chainDepth) ||
    chainDepth < 0
  ) {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }
  if (isDurableStatementQueueEnabled()) {
    const documentId = raw.documentId as string;
    const hop = raw.hop as number;
    const scheduled = await enqueueStatementWork({
      version: 1,
      kind: "cis_document",
      documentId,
      hop,
    });
    return NextResponse.json(
      { ok: true, documentId, hop, scheduled },
      { status: scheduled ? 202 : 503 },
    );
  }
  const scheduled = scheduleBackground(() =>
    advanceCisPipeline({
      documentId: raw.documentId as string,
      hop: raw.hop as number,
      chainDepth,
    }),
  );
  return NextResponse.json(
    { ok: true, documentId: raw.documentId, hop: raw.hop, scheduled },
    { status: 202 },
  );
}
