import { NextResponse } from "next/server";
import { calculationReportBlocks } from "@/lib/filing/calculation-report";
import { loadFilingTemplates } from "@/lib/filing/load-templates";
import { preparePaidReturn } from "@/lib/filing/paid-return";
import { fillPreparedReturnPdf } from "@/lib/filing/sa103s-pdf";
import { demoRevisedSnapshot, demoSnapshot } from "../fixture";

const cachedPdfs = new Map<string, Uint8Array>();

/** Only fabricated financials, behind the development gate. No customer records. */
export async function GET(request: Request) {
  if (process.env.NODE_ENV !== "development")
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  const selector = new URL(request.url).searchParams.get("revision");
  const snapshot = selector ? demoRevisedSnapshot : demoSnapshot;
  const revision = selector
    ? {
        version: 1,
        filingStatus:
          selector === "filed" ? ("filed" as const) : ("not_filed" as const),
      }
    : undefined;
  const cacheKey = selector ?? "original";
  let bytes = cachedPdfs.get(cacheKey);
  const prepared = preparePaidReturn(snapshot);
  if (!bytes) {
    bytes = await fillPreparedReturnPdf(
      prepared,
      await loadFilingTemplates(request),
      {
        overlayCoordinates: true,
        revision,
        calculationBlocks: calculationReportBlocks(
          prepared,
          snapshot.answerSummary ?? [],
          snapshot,
          revision,
        ),
      },
    );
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
