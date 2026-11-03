import {
  PDF,
  PdfArray,
  PdfDict,
  PdfName,
  PdfNumber,
  PdfStream,
} from "@libpdf/core";
import { expect, it } from "vitest";
import { fingerprintPdfImage } from "./pdf-image-fingerprint";

const image = () =>
  PdfStream.fromDict(
    {
      Type: PdfName.of("XObject"),
      Subtype: PdfName.of("Image"),
      Width: PdfNumber.of(1),
      Height: PdfNumber.of(1),
      BitsPerComponent: PdfNumber.of(8),
      ColorSpace: PdfName.of("DeviceRGB"),
    },
    new Uint8Array([128, 0, 128]),
  );
it("fingerprints pixels together with all rendering metadata and resolved dependencies", async () => {
  const pdf = PDF.create(),
    original = image(),
    hash = await fingerprintPdfImage(pdf, original);
  for (const change of [
    (i: PdfStream) => i.set("Width", PdfNumber.of(2)),
    (i: PdfStream) => i.set("ColorSpace", PdfName.of("DeviceGray")),
    (i: PdfStream) =>
      i.set("Decode", PdfArray.of(PdfNumber.of(1), PdfNumber.of(0))),
    (i: PdfStream) =>
      i.set(
        "SMask",
        pdf.context.register(
          PdfStream.fromDict(
            { Width: PdfNumber.of(1), Height: PdfNumber.of(1) },
            new Uint8Array([0]),
          ),
        ),
      ),
    (i: PdfStream) => i.setData(new Uint8Array([0, 0, 0])),
  ]) {
    const modified = image();
    change(modified);
    expect(await fingerprintPdfImage(pdf, modified)).not.toBe(hash);
  }
  const indirect = image();
  indirect.set("ColorSpace", pdf.context.register(PdfName.of("DeviceRGB")));
  expect(await fingerprintPdfImage(pdf, indirect)).toBe(hash);
});
it("refuses cyclic resource definitions", async () => {
  const pdf = PDF.create(),
    i = image(),
    d = PdfDict.of({});
  const ref = pdf.context.register(d);
  d.set("Cycle", ref);
  i.set("ColorSpace", ref);
  await expect(fingerprintPdfImage(pdf, i)).rejects.toThrow();
});
