import { readFileSync } from "node:fs";
import { PDF } from "@libpdf/core";
import { expect, it } from "vitest";
import { onlineFilingPdf } from "./online-filing-pdf";

async function purchasedPack() {
  const doc = await PDF.load(
    new Uint8Array(readFileSync("public/hmrc/SA103S-2026.pdf")),
  );
  doc
    .addPage({ size: "a4", insertAt: 0 })
    .drawText("Old instructions: sign and post your return");
  return new Uint8Array(await doc.save());
}

it("replaces obsolete guidance while retaining every original financial page", async () => {
  const original = await purchasedPack();
  const before = await PDF.load(original);
  const bytes = await onlineFilingPdf(original, "2025/26");
  const after = await PDF.load(bytes);
  expect(after.getPageCount()).toBe(before.getPageCount());
  const text = after.getPages()[0].extractText().text;
  expect(text).toContain("File your return online with HMRC");
  expect(text).toContain("31 January 2027");
  expect(text).toContain("31 October 2026");
  expect(text).toContain("Self-employment");
  expect(text).toContain("box 38");
  expect(text).not.toContain("Old instructions");
  for (let i = 1; i < before.getPageCount(); i++) {
    expect(after.getPages()[i].extractText()).toEqual(
      before.getPages()[i].extractText(),
    );
  }
  expect(
    after
      .getPages()[0]
      .getLinkAnnotations()
      .map((link) => link.uri),
  ).toContain("https://www.gov.uk/log-in-file-self-assessment-tax-return");
  // A repeat download replaces the cover again, never accumulating guide pages.
  expect(
    (await PDF.load(await onlineFilingPdf(bytes, "2025/26"))).getPageCount(),
  ).toBe(after.getPageCount());
  expect(await onlineFilingPdf(original, "2025/26")).toEqual(bytes);
});

it("directs already-filed revisions to amendments rather than a second submission", async () => {
  const doc = await PDF.load(
    await onlineFilingPdf(await purchasedPack(), "2025/26", {
      version: 2,
      filingStatus: "filed",
    }),
  );
  const text = doc.getPages()[0].extractText().text;
  expect(text).toContain("Update your filed return with HMRC");
  expect(text).toContain("how you originally filed");
  expect(text).not.toContain("Do not print, sign or post this pack");
  expect(
    doc
      .getPages()[0]
      .getLinkAnnotations()
      .map((link) => link.uri),
  ).toContain("https://www.gov.uk/self-assessment-tax-returns/corrections");
});
