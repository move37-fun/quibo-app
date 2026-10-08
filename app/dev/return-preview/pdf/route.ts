import { NextResponse } from "next/server";
import { calculationReportBlocks } from "@/lib/filing/calculation-report";
import { loadFilingTemplates } from "@/lib/filing/load-templates";
import { preparePaidReturn } from "@/lib/filing/paid-return";
import { fillPreparedReturnPdf } from "@/lib/filing/sa103s-pdf";
import { demoSnapshot } from "../fixture";

/** Only fabricated financials, behind the development gate. No customer records. */
export async function GET(request: Request) {
  if (process.env.NODE_ENV !== "development")
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  const prepared = preparePaidReturn(demoSnapshot);
  const bytes = await fillPreparedReturnPdf(
    prepared,
    await loadFilingTemplates(request),
    {
      overlayCoordinates: true,
      calculationBlocks: calculationReportBlocks(
        prepared,
        demoSnapshot.answerSummary ?? [],
        demoSnapshot,
      ),
    },
  );
  return new Response(new Uint8Array(bytes), {
    headers: {
      "content-type": "application/pdf",
      "cache-control": "no-store",
      "content-disposition": 'attachment; filename="demo-tax-return.pdf"',
    },
  });
}
