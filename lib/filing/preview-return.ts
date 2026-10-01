/**
 * The WATERMARKED PREVIEW of a prepared return: what a subbie sees before they pay.
 *
 * It is the whole sales argument for the product, so it has to be the real return with real
 * figures. It is also the thing we have not been paid for, so two properties have to hold no
 * matter what a later caller does:
 *
 *  1. EVERY PAGE CARRIES THE STAMP. This is a named success criterion of the project, not a
 *     detail of the rendering.
 *  2. IT CARRIES NO IDENTITY. No UTR, no National Insurance number, no date of birth.
 *
 * Both are enforced here rather than left to the caller, because the caller is the surface
 * that wants an unstamped copy.
 *
 * ⛔ THIS IS NOT `stampDraft`, AND MUST NOT REUSE IT. `draftStamp` means "the coordinate
 * layout is pending Aaron's sign-off", which is a different fact about a different risk, and
 * its trigger comes back on the day layout sign-off is ever revoked. Sharing one stamp would
 * make an unpaid preview indistinguishable from an unsigned layout and would tie the paywall
 * to a regulated gate that is allowed to move.
 */

import { PDF, rgb, StandardFonts } from "@libpdf/core";
import { SA103S_PDF_LAYOUT_SIGNED_OFF } from "@/config/hmrc-pdf-layout";
import {
  type FilingTemplates,
  fillPreparedReturnPdf,
} from "@/lib/filing/sa103s-pdf";
import type { PreparedReturn } from "@/lib/filing/sa103s-return";

/**
 * The watermark, in the subbie's own words rather than ours: it says what the document is and
 * what it is not for. Exported so tests assert on the constant rather than retyping the string,
 * which would let the constant change while the page did not.
 */
export const PREVIEW_STAMP_TEXT = "PREVIEW: not for filing";

/**
 * The same return with every identifier removed, rebuilt FIELD BY FIELD as an allow-list.
 *
 * ⚠️ An allow-list, never a delete-list, and the same discipline as `onlineHandoverFrom`:
 * `PreparedSa100`'s printed member carries a UTR, an NI number, a date of birth, a home
 * address and bank details, and a future field added to it must default to being withheld
 * from an unpaid preview rather than to being shown. A `delete prepared.sa100.utr` would leak
 * the next field somebody adds, silently and convincingly.
 *
 * The result is the `handwritten` member of the union, which the filler already understands:
 * absent identifiers mean its "absent ⇒ skip" branches leave every identity box untouched.
 */
function withoutIdentifiers(prepared: PreparedReturn): PreparedReturn {
  const { taxYear, fullName, businessDescription, sa103sEnclosed } =
    prepared.sa100;
  return {
    ...prepared,
    sa100: {
      identifiers: "handwritten",
      taxYear,
      fullName,
      businessDescription,
      sa103sEnclosed,
    },
  };
}

/**
 * The ONLY way to produce a preview of a prepared return.
 *
 * ⛔ THE STAMP IS UNCONDITIONAL AND THIS FUNCTION TAKES NO OPTIONS. That is the revenue
 * invariant, stated as a signature rather than as a default: there is no argument a later
 * caller can pass to get an unstamped preview, so the only way to produce one is to write a
 * different function, which is a conscious act a reviewer will see.
 *
 * ⚠️ STAMPED AFTER ASSEMBLY, ON PURPOSE. `stampDraft` stamps mid-assembly, which is BEFORE
 * HMRC's guidance pages are removed and BEFORE `drawCoverSheet` inserts the cover at index 0,
 * so its cover sheet comes out clean. The criterion here is "a watermark on every page", so
 * this re-loads the FINISHED bytes and walks `getPages()`, which cannot miss a page that
 * exists. A draw-call spy would not catch the difference; only reading the output document
 * does.
 */
export async function fillPreviewReturnPdf(
  prepared: PreparedReturn,
  templates: FilingTemplates,
  calculationLines: readonly string[] = [],
): Promise<Uint8Array<ArrayBuffer>> {
  const clean = await fillPreparedReturnPdf(
    withoutIdentifiers(prepared),
    templates,
    {
      overlayCoordinates: SA103S_PDF_LAYOUT_SIGNED_OFF,
      coverVariant: "preview",
      calculationLines,
    },
  );

  const doc = await PDF.load(clean);
  for (const page of doc.getPages()) {
    // Centred on each page's OWN box rather than at fixed coordinates: the cover sheet is A4
    // and HMRC's pages are not all the same size, and a stamp off the edge of a page is an
    // unstamped page. `width`/`height` are getters here (not `getSize()`) and already account
    // for page rotation.
    //
    // ⚠️ `opacity` IS UNASSERTED, AND KNOWINGLY SO. `opacity: 0` is an invisible watermark:
    // the glyphs extract, their boxes sit inside the page, and the sheet renders clean. The
    // extractor exposes each character's text, geometry and font and NOT the graphics state
    // the alpha lives in, so there is no reading of the produced document that could catch it
    // — and a spy over `drawText` is the check this module exists to avoid, because it passes
    // against a stamper drawing onto pages the assembly later discards. Recorded here rather
    // than left as a silent gap under a named success criterion: the value below is held by
    // review, not by a test.
    const { width, height } = page;
    page.drawText(PREVIEW_STAMP_TEXT, {
      x: width * 0.12,
      y: height * 0.45,
      size: 28,
      font: StandardFonts.HelveticaBold,
      color: rgb(0.85, 0.1, 0.1),
      opacity: 0.3,
      rotate: { angle: 45 },
    });
  }
  // Copied into a fresh ArrayBuffer-backed Uint8Array for the same reason
  // fillPreparedReturnPdf does it: LibPDF's save() is typed over ArrayBufferLike, which the
  // Response/Blob types reject over the SharedArrayBuffer possibility.
  return new Uint8Array(await doc.save());
}
