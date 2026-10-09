import { PDF } from "@libpdf/core";

const MAX_PACK_BYTES = 20 * 1024 * 1024;

/** Assemble supplied Quibo pages around the official forms, retaining template metadata. */
export async function assembleBrandedReturnPdf(
  official: Uint8Array,
  cover: Uint8Array,
  appendix: Uint8Array,
): Promise<Uint8Array<ArrayBuffer>> {
  if (
    [official, cover, appendix].some(
      (bytes) => bytes.byteLength > MAX_PACK_BYTES,
    )
  ) {
    throw new Error("Invalid branded PDF: size limit");
  }
  const [doc, coverDoc, appendixDoc] = await Promise.all([
    PDF.load(official),
    PDF.load(cover),
    PDF.load(appendix),
  ]);
  const coverPage = coverDoc.getPages()[0];
  if (
    coverDoc.getPageCount() !== 1 ||
    !coverPage ||
    Math.abs(coverPage.width - 595.28) > 1 ||
    Math.abs(coverPage.height - 841.89) > 1 ||
    appendixDoc.getPageCount() < 1 ||
    doc.getPageCount() < 1
  ) {
    throw new Error("Invalid branded PDF: page structure");
  }
  const expected = 1 + doc.getPageCount() + appendixDoc.getPageCount();
  await doc.copyPagesFrom(coverDoc, [0], { insertAt: 0 });
  await doc.copyPagesFrom(
    appendixDoc,
    appendixDoc.getPages().map((_, i) => i),
  );
  const bytes = new Uint8Array(await doc.save());
  if (
    bytes.byteLength > MAX_PACK_BYTES ||
    (await PDF.load(bytes)).getPageCount() !== expected
  ) {
    throw new Error("Invalid branded PDF: assembled structure");
  }
  return bytes;
}
