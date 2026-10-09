import "server-only";
import { SA103S_PDF_LAYOUT_SIGNED_OFF } from "@/config/hmrc-pdf-layout";
import { calculationReportBlocks } from "@/lib/filing/calculation-report";
import { loadFilingTemplates } from "@/lib/filing/load-templates";
import { preparePaidReturn } from "@/lib/filing/paid-return";
import { getPreparedArtifactStore } from "@/lib/filing/prepared-artifact-store";
import { fillPreparedReturnPdf } from "@/lib/filing/sa103s-pdf";
import type { AuthorizedFigures } from "@/lib/recompute/authorization-store";
import type { RevisionPdfContext } from "./filing-guidance";
export async function stageRevisionPdf(
  leadId: string,
  snapshot: AuthorizedFigures,
  revision: RevisionPdfContext,
  digest: string,
  request: Request = new Request(
    "https://quibo.co.uk/api/return-revisions/publish",
  ),
): Promise<string | null> {
  const prepared = preparePaidReturn(snapshot, { retained: true });
  const bytes = await fillPreparedReturnPdf(
    prepared,
    await loadFilingTemplates(request, snapshot.taxYear),
    {
      overlayCoordinates: SA103S_PDF_LAYOUT_SIGNED_OFF,
      revision,
      calculationBlocks: calculationReportBlocks(
        prepared,
        snapshot.answerSummary ?? [],
        snapshot,
        revision,
      ),
    },
  );
  return getPreparedArtifactStore().stage({
    leadId,
    figureDigest: digest,
    bytes,
  });
}
