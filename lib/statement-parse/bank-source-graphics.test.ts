import {
  PDF,
  PdfArray,
  PdfDict,
  PdfName,
  PdfNumber,
  PdfStream,
} from "@libpdf/core";
import { describe, expect, it } from "vitest";
import {
  bankSourcePdf,
  sourceStatement,
} from "../../test/helpers/bank-source-pdf";
import { verifyBankSource } from "./bank-source";
import { inspectBankSourcePage } from "./bank-source-graphics";

async function ordinary(before = "", after = "") {
  const pdf = await PDF.load(await bankSourcePdf(sourceStatement()));
  const page = pdf.getPages()[0],
    original = page.dict.get("Contents");
  if (!original) throw new Error("Missing synthetic contents");
  page.dict.set(
    "Contents",
    PdfArray.of(
      pdf.context.register(
        PdfStream.fromDict({}, new TextEncoder().encode(before)),
      ),
      ...(original instanceof PdfArray ? [...original] : [original]),
      pdf.context.register(
        PdfStream.fromDict({}, new TextEncoder().encode(after)),
      ),
    ),
  );
  return { pdf, page };
}
function vectorFont(glyph = "0 0 500 700 re f", prefix = "", suffix = "") {
  const pdf = PDF.create(),
    page = pdf.addPage({ size: "a4" });
  const font = PdfDict.of({
    Type: PdfName.of("Font"),
    Subtype: PdfName.of("Type3"),
    FontBBox: PdfArray.of(...[0, 0, 600, 800].map(PdfNumber.of)),
    FontMatrix: PdfArray.of(...[0.001, 0, 0, 0.001, 0, 0].map(PdfNumber.of)),
    FirstChar: PdfNumber.of(65),
    LastChar: PdfNumber.of(65),
    Widths: PdfArray.of(PdfNumber.of(600)),
    Encoding: PdfDict.of({
      Type: PdfName.of("Encoding"),
      Differences: PdfArray.of(PdfNumber.of(65), PdfName.of("A")),
    }),
    CharProcs: PdfDict.of({
      A: pdf.context.register(
        PdfStream.fromDict(
          {},
          new TextEncoder().encode(`600 0 0 0 600 800 d1 ${glyph}`),
        ),
      ),
    }),
  });
  page.dict.set("Resources", PdfDict.of({ Font: PdfDict.of({ F1: font }) }));
  page.dict.set(
    "Contents",
    pdf.context.register(
      PdfStream.fromDict(
        {},
        new TextEncoder().encode(
          `${prefix} BT /F1 10 Tf 1 0 0 1 70 700 Tm (A) Tj ET ${suffix}`,
        ),
      ),
    ),
  );
  return { pdf, page };
}
describe("source graphics interpreted as used", () => {
  it.each([
    {
      metrics: [0, -50000, 55000, 0],
      paint: "0 -50000 55000 50000 re f",
      label: "text paint covering earlier financial rows",
    },
    {
      metrics: [0, 0, 600, 800],
      paint: "10000 0 500 700 re f",
      label: "glyph paint outside declared d1 bounds",
    },
  ])(
    "refuses $label through complete source verification",
    async ({ metrics, paint }) => {
      const pdf = await PDF.load(await bankSourcePdf(sourceStatement()));
      const page = pdf.getPages()[0];
      const font = PdfDict.of({
        Type: PdfName.of("Font"),
        Subtype: PdfName.of("Type3"),
        FontBBox: PdfArray.of(...metrics.map(PdfNumber.of)),
        FontMatrix: PdfArray.of(
          ...[0.001, 0, 0, 0.001, 0, 0].map(PdfNumber.of),
        ),
        FirstChar: PdfNumber.of(65),
        LastChar: PdfNumber.of(65),
        Widths: PdfArray.of(PdfNumber.of(600)),
        Encoding: PdfDict.of({
          Type: PdfName.of("Encoding"),
          Differences: PdfArray.of(PdfNumber.of(65), PdfName.of("A")),
        }),
        CharProcs: PdfDict.of({
          A: pdf.context.register(
            PdfStream.fromDict(
              {},
              new TextEncoder().encode(
                `600 0 ${metrics.join(" ")} d1 ${paint}`,
              ),
            ),
          ),
        }),
      });
      const fonts = page
        .getResources()
        .getDict("Font", (r) => pdf.context.resolve(r));
      if (!fonts) throw Error("Missing synthetic fonts");
      fonts.set("Overlay", font);
      const old = page.dict.get("Contents");
      if (!old) throw Error("Missing synthetic contents");
      page.dict.set(
        "Contents",
        PdfArray.of(
          ...(old instanceof PdfArray ? [...old] : [old]),
          pdf.context.register(
            PdfStream.fromDict(
              {},
              new TextEncoder().encode(
                "BT /Overlay 10 Tf 1 0 0 1 40 775 Tm (A) Tj ET",
              ),
            ),
          ),
        ),
      );
      expect(
        await verifyBankSource(await pdf.save(), sourceStatement()),
      ).toEqual({ kind: "rejected", reason: "unsupported_pdf" });
    },
  );

  it("verifies bank rows with ordinary backgrounds through the production source verifier", async () => {
    const { pdf } = await ordinary("q .95 g 0 0 595 842 re f Q");
    const bytes = await pdf.save();
    const reloaded = await PDF.load(bytes);
    await inspectBankSourcePage(reloaded, reloaded.getPages()[0]);
    const result = await verifyBankSource(bytes, sourceStatement());
    expect(result, JSON.stringify(result)).toMatchObject({ kind: "verified" });
  });
  it("accepts opaque graphics state and unused resources", async () => {
    const { pdf, page } = await ordinary("/G3 gs");
    page.getResources().set(
      "ExtGState",
      PdfDict.of({
        G3: PdfDict.of({ ca: PdfNumber.of(1), BM: PdfName.of("Normal") }),
      }),
    );
    page.getResources().set(
      "XObject",
      PdfDict.of({
        Unused: PdfStream.fromDict(
          { Subtype: PdfName.of("Image") },
          new Uint8Array([1]),
        ),
      }),
    );
    expect(
      (await inspectBankSourcePage(pdf, page)).lines.length,
    ).toBeGreaterThan(5);
  });
  it("accepts light backgrounds drawn before text and nonoverlapping rules", async () => {
    const { pdf, page } = await ordinary(
      "q .95 g 0 0 595 842 re f Q",
      "q 0 G 1 w 20 20 m 575 20 l S Q",
    );
    expect(
      (await inspectBankSourcePage(pdf, page)).lines.length,
    ).toBeGreaterThan(5);
  });
  it.each(["q 0 g 0 0 595 842 re f Q", "q 0 G 800 w 0 400 m 595 400 l S Q"])(
    "refuses later paint that covers evidence",
    async (after) => {
      const { pdf, page } = await ordinary("", after);
      await expect(inspectBankSourcePage(pdf, page)).rejects.toThrow(
        "unsupported_pdf",
      );
    },
  );
  it.each([0, 0.5])("refuses used opacity %s", async (alpha) => {
    const { pdf, page } = await ordinary("/G3 gs");
    page
      .getResources()
      .set(
        "ExtGState",
        PdfDict.of({ G3: PdfDict.of({ ca: PdfNumber.of(alpha) }) }),
      );
    await expect(inspectBankSourcePage(pdf, page)).rejects.toThrow(
      "unsupported_pdf",
    );
  });
  it("accepts visible Type3 glyphs using their actual painted bounds", async () => {
    const original = vectorFont();
    const pdf = await PDF.load(await original.pdf.save());
    const result = await inspectBankSourcePage(pdf, pdf.getPages()[0]);
    expect(
      result.lines
        .flatMap((l) => l.spans.flatMap((s) => s.chars))
        .map((c) => c.char)
        .join(""),
    ).toBe("A");
  });
  it("accepts matching accessibility text but rejects an override of rendered glyphs", async () => {
    const good = vectorFont(
      undefined,
      "/Span << /ActualText (A) >> BDC",
      "EMC",
    );
    expect(
      (await inspectBankSourcePage(good.pdf, good.page)).lines.length,
    ).toBe(1);
    const bad = vectorFont(undefined, "/Span << /ActualText (B) >> BDC", "EMC");
    await expect(inspectBankSourcePage(bad.pdf, bad.page)).rejects.toThrow(
      "unsupported_pdf",
    );
  });
  it.each([
    "",
    "0 0 m 500 700 l 0 0 l f",
    "1 g 0 0 500 700 re f",
    "100000 100000 500 700 re f",
  ])("refuses blank, invisible or off-page vector glyphs", async (glyph) => {
    const { pdf, page } = vectorFont(glyph);
    await expect(inspectBankSourcePage(pdf, page)).rejects.toThrow(
      "unsupported_pdf",
    );
  });
  it("accounts for the closing segment of a stroked path", async () => {
    const { pdf, page } = vectorFont(
      undefined,
      "",
      "0 G 1 j 1 w 65 703 m 65 680 l 85 680 l 85 703 l s",
    );
    await expect(inspectBankSourcePage(pdf, page)).rejects.toThrow(
      "unsupported_pdf",
    );
  });
  it("refuses an untracked text advance before a Type3 font switch", async () => {
    const { pdf, page } = vectorFont();
    page
      .getResources()
      .getDict("Font")
      ?.set(
        "F2",
        PdfDict.of({
          Type: PdfName.of("Font"),
          Subtype: PdfName.of("Type1"),
          BaseFont: PdfName.of("Helvetica"),
        }),
      );
    page.dict.set(
      "Contents",
      PdfStream.fromDict(
        {},
        new TextEncoder().encode(
          "BT 1 0 0 1 70 700 Tm /F2 10 Tf (ordinary) Tj /F1 10 Tf (A) Tj ET",
        ),
      ),
    );
    await expect(inspectBankSourcePage(pdf, page)).rejects.toThrow(
      "unsupported_pdf",
    );
  });
  it("refuses a singular text transform even when its diagonal bounding box has area", async () => {
    const { pdf, page } = vectorFont(undefined, "1 1 1 1 -600 -600 cm");
    await expect(inspectBankSourcePage(pdf, page)).rejects.toThrow(
      "unsupported_pdf",
    );
  });
  it("allows adjacent same-font kerning within a text object without allowing later overprinting", async () => {
    const { pdf, page } = vectorFont("0 0 100 700 re 0 500 590 100 re f");
    const content = "BT /F1 10 Tf 1 0 0 1 70 700 Tm [(A) 100 (A)] TJ ET";
    page.dict.set(
      "Contents",
      pdf.context.register(
        PdfStream.fromDict({}, new TextEncoder().encode(content)),
      ),
    );
    expect((await inspectBankSourcePage(pdf, page)).text).toBe("AA");
    page.dict.set(
      "Contents",
      pdf.context.register(
        PdfStream.fromDict(
          {},
          new TextEncoder().encode(
            content + " BT /F1 10 Tf 1 0 0 1 70 700 Tm (A) Tj ET",
          ),
        ),
      ),
    );
    await expect(inspectBankSourcePage(pdf, page)).rejects.toThrow(
      "unsupported_pdf",
    );
  });
  it("uses actual glyph ink beyond a misleading declared box to detect coverage", async () => {
    const { pdf, page } = vectorFont(
      "0 0 2000 700 re f",
      "",
      "0 g 80 700 5 10 re f",
    );
    await expect(inspectBankSourcePage(pdf, page)).rejects.toThrow(
      "unsupported_pdf",
    );
  });
  it("refuses an unmapped source code even if the remaining extraction looks valid", async () => {
    const { pdf, page } = vectorFont();
    page.dict.set(
      "Contents",
      PdfStream.fromDict(
        {},
        new TextEncoder().encode(
          "BT /Absent 10 Tf (hidden) Tj /F1 10 Tf (A) Tj ET",
        ),
      ),
    );
    await expect(inspectBankSourcePage(pdf, page)).rejects.toThrow(
      "unsupported_pdf",
    );
  });
  it("respects clips without rejecting a normal page-sized clip", async () => {
    const good = vectorFont(undefined, "0 0 595 842 re W n");
    expect(
      (await inspectBankSourcePage(good.pdf, good.page)).lines.length,
    ).toBe(1);
    const bad = vectorFont(undefined, "0 0 1 1 re W n");
    await expect(inspectBankSourcePage(bad.pdf, bad.page)).rejects.toThrow(
      "unsupported_pdf",
    );
  });
  it("allows an isolated decorative clip but refuses text inside an unproved clip", async () => {
    const graphic = "q 0 0 m 10 0 l 5 10 l h W n 0 g 0 0 10 10 re f Q";
    const good = vectorFont(undefined, graphic);
    expect(
      (await inspectBankSourcePage(good.pdf, good.page)).lines.length,
    ).toBe(1);
    const bad = vectorFont(undefined, "0 0 m 595 0 l 0 842 l h W n");
    await expect(inspectBankSourcePage(bad.pdf, bad.page)).rejects.toThrow(
      "unsupported_pdf",
    );
  });
});
