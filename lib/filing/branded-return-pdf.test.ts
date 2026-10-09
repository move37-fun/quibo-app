import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { PDF } from "@libpdf/core";
import { describe, expect, it, vi } from "vitest";
import { assembleBrandedReturnPdf } from "./branded-return-pdf";
import { fillOfficialReturnPdf, fillPreparedReturnPdf } from "./sa103s-pdf";
import { prepareSa103sReturn } from "./sa103s-return";
import { SAMPLE_RETURN_INPUT } from "./sample-return";

const templates = {
  sa100: readFileSync("public/hmrc/SA100-2026.pdf"),
  sa103s: readFileSync("public/hmrc/SA103S-2026.pdf"),
  sa110: readFileSync("public/hmrc/SA110-2026.pdf"),
};
const prepared = prepareSa103sReturn(SAMPLE_RETURN_INPUT);
const options = { overlayCoordinates: true };
async function customPages(count: number, size: "a4" | "letter" = "a4") {
  const doc = await PDF.load(templates.sa103s);
  for (let i = doc.getPageCount() - 1; i >= 0; i--) doc.removePage(i);
  for (let i = 0; i < count; i++)
    doc
      .addPage({ size })
      .drawText(`Quibo test page ${i + 1}`, { x: 40, y: 400 });
  return new Uint8Array(await doc.save());
}

function pageText(doc: PDF, index: number) {
  return doc
    .extractText()
    [index].lines.map((line) =>
      line.spans.map((span) => span.chars.map((c) => c.char).join("")).join(""),
    )
    .join(" ");
}

describe("branded return assembly", () => {
  it("official_export_has_only_signed_off_forms", async () => {
    const doc = await PDF.load(
      await fillOfficialReturnPdf(prepared, templates, options),
    );
    expect(doc.getPageCount()).toBe(10);
    expect(
      doc
        .extractText()
        .map((page) =>
          page.lines
            .map((line) =>
              line.spans
                .map((span) => span.chars.map((c) => c.char).join(""))
                .join(""),
            )
            .join(" "),
        )
        .join(" "),
    ).not.toContain("Quibo test page");
  });
  it("legacy_bytes_and_page_order_are_preserved", async () => {
    const bytes = await fillPreparedReturnPdf(prepared, templates, options);
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(
      "d860c233f2620c1664e8e7760103363a59c0eb3574bdc10410659a6aa79dcbff",
    );
    expect((await PDF.load(bytes)).getPageCount()).toBe(11);
  });
  it("assembler_is_deterministic", async () => {
    const official = await fillOfficialReturnPdf(prepared, templates, options);
    const cover = await customPages(1);
    const appendix = await customPages(3);
    const first = await assembleBrandedReturnPdf(official, cover, appendix);
    expect(await assembleBrandedReturnPdf(official, cover, appendix)).toEqual(
      first,
    );
    const doc = await PDF.load(first);
    expect(doc.getPageCount()).toBe(14);
    expect(pageText(doc, 0)).toContain("Quibo test page 1");
    expect(pageText(doc, 13)).toContain("Quibo test page 3");
  });
  it("rejects_non_A4_or_multi_page_cover", async () => {
    const official = await fillOfficialReturnPdf(prepared, templates, options);
    const appendix = await customPages(1);
    for (const cover of [
      await customPages(2),
      await customPages(1, "letter"),
    ]) {
      await expect(
        assembleBrandedReturnPdf(official, cover, appendix),
      ).rejects.toThrow("Invalid branded PDF");
    }
  });
  it("rejects_empty_appendix", async () => {
    await expect(
      assembleBrandedReturnPdf(
        await fillOfficialReturnPdf(prepared, templates, options),
        await customPages(1),
        await customPages(0),
      ),
    ).rejects.toThrow();
  });
  it("supplementary_forms_are_not_removed", async () => {
    vi.resetModules();
    vi.doMock("@/config/sa110-boxes", () => ({ SA110_BOXES_SIGNED_OFF: true }));
    try {
      const { fillOfficialReturnPdf: fill } = await import("./sa103s-pdf");
      const official = await fill(prepared, templates, options);
      const count = (await PDF.load(official)).getPageCount();
      expect(count).toBe(12);
      expect(
        (
          await PDF.load(
            await assembleBrandedReturnPdf(
              official,
              await customPages(1),
              await customPages(2),
            ),
          )
        ).getPageCount(),
      ).toBe(15);
    } finally {
      vi.doUnmock("@/config/sa110-boxes");
      vi.resetModules();
    }
  });
});
