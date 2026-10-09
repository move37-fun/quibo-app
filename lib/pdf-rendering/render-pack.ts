import "server-only";
import { SA103S_PDF_LAYOUT_SIGNED_OFF } from "@/config/hmrc-pdf-layout";
import { assembleBrandedReturnPdf } from "@/lib/filing/branded-return-pdf";
import { calculationReportBlocks } from "@/lib/filing/calculation-report";
import { loadFilingTemplates } from "@/lib/filing/load-templates";
import { preparePaidReturn } from "@/lib/filing/paid-return";
import { renderPrintDocuments } from "@/lib/filing/print-html";
import { buildPrintModel } from "@/lib/filing/print-model";
import {
  fillOfficialReturnPdf,
  fillPreparedReturnPdf,
} from "@/lib/filing/sa103s-pdf";
import type { AuthorizedFigures } from "@/lib/recompute/authorization-store";
import type { RevisionPdfContext } from "@/lib/return-revisions/filing-guidance";
import { loadPrintAssets } from "./assets";
import { renderHtmlPdf, resolveRenderBinding } from "./client";
import { RenderFailure, type RenderingProfileId } from "./profiles";

/** Render from an ownership-verified immutable snapshot and its selected recipe. */
export async function renderPreparedPack(input: {
  snapshot: AuthorizedFigures;
  request: Request;
  profile: RenderingProfileId;
  revision?: RevisionPdfContext;
}): Promise<Uint8Array<ArrayBuffer>> {
  const prepared = preparePaidReturn(input.snapshot, { retained: true });
  const templates = await loadFilingTemplates(
    input.request,
    input.snapshot.taxYear,
  );
  const options = {
    overlayCoordinates: SA103S_PDF_LAYOUT_SIGNED_OFF,
    draftStamp: false,
  };
  if (input.profile === "legacy-v1")
    return fillPreparedReturnPdf(prepared, templates, {
      ...options,
      revision: input.revision,
      calculationBlocks: calculationReportBlocks(
        prepared,
        input.snapshot.answerSummary ?? [],
        input.snapshot,
        input.revision,
      ),
    });
  const assets = await loadPrintAssets(input.request, input.profile);
  const documents = renderPrintDocuments(
    buildPrintModel(prepared, input.snapshot, input.revision),
    assets,
  );
  const binding = resolveRenderBinding(input.profile);
  const official = await fillOfficialReturnPdf(prepared, templates, options);
  const cover = await renderHtmlPdf(
    {
      html: documents.coverHtml,
      footerHtml: documents.footerHtml,
      profile: input.profile,
    },
    binding,
  );
  const appendix = await renderHtmlPdf(
    {
      html: documents.appendixHtml,
      footerHtml: documents.footerHtml,
      profile: input.profile,
    },
    binding,
  );
  try {
    return await assembleBrandedReturnPdf(official, cover, appendix);
  } catch {
    throw new RenderFailure("invalid_pdf");
  }
}
