import { expect, it } from "vitest";
import { demoSnapshot } from "@/app/dev/return-preview/fixture";
import { preparePaidReturn } from "./paid-return";
import { renderPrintDocuments } from "./print-html";
import { buildPrintModel } from "./print-model";

const assets = {
  logoDataUrl: "data:image/svg+xml;base64,PHN2Zy8+",
  fontDataUrl: "data:font/ttf;base64,AA==",
};
const model = () =>
  buildPrintModel(preparePaidReturn(demoSnapshot), demoSnapshot);

it("escapes_customer_markup", () => {
  const prepared = preparePaidReturn(demoSnapshot);
  prepared.sa100.businessDescription = '<script>alert("x")</script>';
  const docs = renderPrintDocuments(
    buildPrintModel(prepared, {
      ...demoSnapshot,
      answerSummary: ['<img src="https://customer.example">'],
    }),
    assets,
  );
  expect(docs.coverHtml).toContain("&lt;script&gt;");
  expect(docs.coverHtml).not.toContain("<script>");
  expect(docs.appendixHtml).toContain("&lt;img");
  expect(docs.appendixHtml).not.toContain('<img src="https:');
});
it("keeps_every_saved_result_and_reason", () => {
  const value = model();
  const { appendixHtml } = renderPrintDocuments(value, assets);
  for (const row of value.rows) {
    for (const text of [
      row.label,
      row.formula,
      row.result,
      row.destination,
      row.reason,
    ]) {
      if (text)
        expect(appendixHtml).toContain(
          text.replaceAll("&", "&amp;").replaceAll('"', "&quot;"),
        );
    }
  }
});
it("print_styles_repeat_headers_and_reserve_footer", () => {
  const docs = renderPrintDocuments(model(), assets);
  expect(docs.appendixHtml).toContain("size:A4");
  expect(docs.appendixHtml).toContain("table-header-group");
  expect(docs.appendixHtml).toContain("22mm");
  expect(docs.footerHtml).toContain('class="pageNumber"');
  expect(docs.appendixHtml).not.toMatch(/(?:src|href)=["']https?:/);
});
it("oversized_row_can_split", () => {
  const value = model();
  const { appendixHtml } = renderPrintDocuments(value, assets);
  expect(appendixHtml).toContain(".oversized{break-inside:auto}");
});
it("long_unicode_source_is_preserved", () => {
  const snapshot = structuredClone(demoSnapshot);
  const details = snapshot.calculationBreakdown?.rows.find(
    (row) => row.expenseDetails?.length,
  )?.expenseDetails;
  if (!details?.[0]) throw new Error("Missing source fixture");
  details[0].source = "Électricité 中文 José " + "long source ".repeat(1000);
  expect(
    renderPrintDocuments(
      buildPrintModel(preparePaidReturn(snapshot), snapshot),
      assets,
    ).appendixHtml,
  ).toContain(details[0].source);
});
it("legacy_html_keeps_missing_evidence_notice", () => {
  const snapshot = { ...demoSnapshot, calculationBreakdown: undefined };
  expect(
    renderPrintDocuments(
      buildPrintModel(preparePaidReturn(snapshot), snapshot),
      assets,
    ).appendixHtml,
  ).toContain("An item-level breakdown was not saved for this purchase.");
});
