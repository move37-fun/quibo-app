import { measureText, PDF, PDFPage, StandardFonts } from "@libpdf/core";
import { expect, it, vi } from "vitest";
import { appendCalculationAppendix } from "./calculation-appendix-pdf";

it("preserves unsupported source characters explicitly through PDF extraction", async () => {
  const pdf = PDF.create();
  appendCalculationAppendix(pdf, [
    { kind: "paragraph", text: "ACME Łódź; 材料費; Business 🛠" },
  ]);
  const read = await PDF.load(await pdf.save());
  const text = read
    .getPages()
    .flatMap((page) =>
      page
        .extractText()
        .lines.flatMap((line) =>
          line.spans.flatMap((span) => span.chars.map((char) => char.char)),
        ),
    )
    .join("");
  expect(text).toContain("ACME [U+0141]ód[U+017A]");
  expect(text).toContain("[U+6750][U+6599][U+8CBB]");
  expect(text).toContain("Business [U+1F6E0]");
  expect(text).toContain("preserve the original characters");
});

it("keeps a heading with the first body line across a page boundary", () => {
  const pdf = PDF.create();
  appendCalculationAppendix(pdf, [
    { kind: "paragraph", text: Array(43).fill("Expense source").join("\n") },
    { kind: "heading", text: "Refund working" },
    { kind: "paragraph", text: "CIS less tax gives the refund" },
  ]);
  const pages = pdf.getPages().map((page) =>
    page
      .extractText()
      .lines.flatMap((line) =>
        line.spans.flatMap((span) => span.chars.map((char) => char.char)),
      )
      .join(""),
  );
  expect(pages.find((text) => text.includes("Refund working"))).toContain(
    "CIS less tax gives the refund",
  );
});

it("prints a paragraph longer than a page and oversized words without clipping", async () => {
  const pdf = PDF.create();
  const draws = vi.spyOn(PDFPage.prototype, "drawText");
  const longWord = "W".repeat(300);
  appendCalculationAppendix(pdf, [
    { kind: "heading", text: "Allowable expenses" },
    {
      kind: "paragraph",
      text: `START ${"source working £1.23 × 80% − £0.01; ".repeat(130)}MIDDLE ${"excluded source £0.00; ".repeat(130)}END ${longWord}`,
    },
  ]);
  expect(pdf.getPages().length).toBeGreaterThan(1);
  for (const [text, options] of draws.mock.calls) {
    if (typeof text !== "string" || !options)
      throw new Error("Invalid drawing");
    expect(
      measureText(
        text,
        options.font ?? StandardFonts.Helvetica,
        options.size ?? 11,
      ),
    ).toBeLessThanOrEqual(504);
    expect(options.y).toBeGreaterThanOrEqual(30);
    expect(options.y).toBeLessThanOrEqual(790);
  }
  draws.mockRestore();
  const read = await PDF.load(await pdf.save());
  const pages = read.getPages().map((page) =>
    page
      .extractText()
      .lines.flatMap((line) =>
        line.spans.flatMap((span) => span.chars.map((char) => char.char)),
      )
      .join(""),
  );
  const text = pages.join(" ");
  expect(text).toContain("START");
  expect(text).toContain("MIDDLE");
  expect(text).toContain("END");
  expect(text).toContain("£1.23");
  expect(text).toContain("- £0.01");
  expect(
    pages.every((page) =>
      page.includes("For your records: calculation breakdown"),
    ),
  ).toBe(true);
  expect(pages.at(-1)).toContain(`page ${pages.length}`);
});
