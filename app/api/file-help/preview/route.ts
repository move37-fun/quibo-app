/**
 * GET /api/file-help/preview — staging-only, NO-PII preview of the prepared SA100 + SA103S
 * OUTPUT. Renders the pure generator against a FABRICATED sample (lib/filing/sample-return.ts)
 * so Aaron can review the rendered return without any real taxpayer data.
 *
 * DISTINCT from the customer-facing PII flow at /api/prepared-return: that route accepts a
 * subbie's real details and is gated by PAPER_POST_FLOW_ENABLED; this one takes NO input,
 * exposes only sample data, and is gated by FILE_HELP_PREVIEW_ENABLED. The two never overlap.
 *
 * Gated by FILE_HELP_PREVIEW_ENABLED === "true" (staging only) — unset/anything else ⇒ 404,
 * so the endpoint effectively doesn't exist in production. No bearer auth: there is no real
 * data to protect here.
 */

import { NextResponse } from "next/server";
import { SA103S_PDF_LAYOUT_SIGNED_OFF } from "@/config/hmrc-pdf-layout";
import { readEnv } from "@/lib/env";
import { loadFilingTemplates } from "@/lib/filing/load-templates";
import { fillPreparedReturnPdf } from "@/lib/filing/sa103s-pdf";
import {
  prepareSa103sReturn,
  renderPreparedReturnHtml,
} from "@/lib/filing/sa103s-return";
import { SAMPLE_RETURN_INPUT } from "@/lib/filing/sample-return";

// Never prerender / cache — the gate is read from the runtime env per request.
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  // Staging gate FIRST: while the flag isn't exactly "true", the endpoint doesn't exist.
  if (readEnv("FILE_HELP_PREVIEW_ENABLED") !== "true") {
    return new NextResponse(null, { status: 404 });
  }

  // Pure generator over the fabricated sample — no PII, no store, no persistence.
  const prepared = prepareSa103sReturn(SAMPLE_RETURN_INPUT);

  // `?format=pdf` renders the filled OFFICIAL HMRC PDFs so Aaron can review the real output.
  // This is the sign-off tool for the SA103S coordinate layout, so it ALWAYS overlays the
  // figures — stamped "DRAFT" while the layout is unsigned so it can't be mistaken for final.
  if (new URL(request.url).searchParams.get("format") === "pdf") {
    let pdf: Uint8Array<ArrayBuffer>;
    try {
      const templates = await loadFilingTemplates(request);
      pdf = await fillPreparedReturnPdf(prepared, templates, {
        overlaySa103s: true,
        draftStamp: !SA103S_PDF_LAYOUT_SIGNED_OFF,
      });
    } catch {
      return new NextResponse("Failed to render preview PDF.", { status: 500 });
    }
    // Blob wrapper — a bare Uint8Array trips the Response body types; valid on Workers.
    return new NextResponse(new Blob([pdf], { type: "application/pdf" }), {
      status: 200,
      headers: { "content-type": "application/pdf" },
    });
  }

  const html = renderPreparedReturnHtml(prepared);
  return new NextResponse(html, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}
