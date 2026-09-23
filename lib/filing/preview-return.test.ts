/**
 * The WATERMARKED PREVIEW of a prepared return.
 *
 * The suite exists for one success criterion: a preview PDF cannot be produced without a
 * watermark on every page. Every assertion below reads the DOCUMENT THAT COMES OUT, never a
 * spy over draw calls, because the existing `stampDraft` proves how a draw-call spy lies: it
 * stamps mid-assembly, before HMRC's guidance pages are dropped and before the cover sheet is
 * inserted at index 0, so its cover sheet comes out clean while every draw call it made was
 * observed.
 */

import { readFileSync } from "node:fs";
import { PDF } from "@libpdf/core";
import { describe, expect, it } from "vitest";
import { SA103S_BOX_MAP } from "@/config/hmrc-boxes";
import {
  type HmrcCombField,
  SA100_DOB_COMB,
  SA100_RETURN_FIRST_PAGE,
  SA103S_BOX_COMBS,
  SA103S_UTR_COMB,
} from "@/config/hmrc-pdf-layout";
import {
  fillPreviewReturnPdf,
  PREVIEW_STAMP_TEXT,
} from "@/lib/filing/preview-return";
import type { FilingTemplates } from "@/lib/filing/sa103s-pdf";
import {
  HANDWRITTEN_BLANKS_HEADING,
  PREPARE_AND_POST_NOTICE,
  PREVIEW_COVER_NOTICE,
  PREVIEW_COVER_PREPARED_BY,
  PREVIEW_COVER_TITLE,
  prepareSa103sReturn,
  STANDARD_COVER_KEEP_BACK,
  STANDARD_COVER_PREPARED_BY,
} from "@/lib/filing/sa103s-return";
import { SAMPLE_RETURN_INPUT } from "@/lib/filing/sample-return";

const templates: FilingTemplates = {
  sa100: new Uint8Array(
    readFileSync(new URL("../../public/hmrc/SA100-2026.pdf", import.meta.url)),
  ),
  sa103s: new Uint8Array(
    readFileSync(new URL("../../public/hmrc/SA103S-2026.pdf", import.meta.url)),
  ),
};

/**
 * The fixture is the PRINTED sample, on purpose.
 *
 * The preview's identity guarantee is only worth testing against an input that HAS an identity
 * to leak. A handwritten fixture carries no UTR, NI number or date of birth in the first place,
 * so every "identity is blank" assertion below would pass against a function that printed
 * whatever it was given. Feeding it the printed sample makes the stripping load-bearing.
 */
const preparedPreviewFixture = prepareSa103sReturn(SAMPLE_RETURN_INPUT);

const SAMPLE_UTR = SAMPLE_RETURN_INPUT.personal.utr;
const SAMPLE_NINO = SAMPLE_RETURN_INPUT.personal.nino;
/** The sample's date of birth as the SA100 box 1 comb would hold it: DDMMYYYY. */
const SAMPLE_DOB_DIGITS = "07031985";

/** Built once: filling two official templates and re-saving them is the slow part of the suite. */
let cached: Uint8Array | null = null;
async function previewBytes(): Promise<Uint8Array> {
  if (!cached) {
    cached = await fillPreviewReturnPdf(preparedPreviewFixture, templates);
  }
  return cached;
}

/** Flattened text of every page of a rendered document, in page order. */
async function extractTextPerPage(bytes: Uint8Array): Promise<string[]> {
  const doc = await PDF.load(bytes);
  return doc.getPages().map((page) =>
    page
      .extractText()
      .lines.map((l) =>
        l.spans.map((s) => s.chars.map((c) => c.char).join("")).join(""),
      )
      .join(" ")
      .replace(/\s+/g, " "),
  );
}

/** Every character drawn on one page of a rendered document, with its position. */
async function drawnChars(
  bytes: Uint8Array,
  pageIndex: number,
): Promise<{ char: string; x: number; baseline: number }[]> {
  const doc = await PDF.load(bytes);
  return doc
    .getPages()
    [pageIndex].extractText()
    .lines.flatMap((l) =>
      l.spans.flatMap((s) =>
        s.chars.map((c) => ({
          char: c.char,
          x: c.bbox.x,
          baseline: c.baseline,
        })),
      ),
    );
}

/**
 * Every character on one page of a rendered document, in CONTENT-STREAM order.
 *
 * ⚠️ WHY NOT THE READING-ORDER TEXT. The stamp is rotated 45 degrees, so every one of its
 * glyphs sits on its own baseline. The extractor groups by baseline into lines and emits those
 * lines top-down, which scatters the stamp's characters one at a time through the form's own
 * text and reverses them into the bargain ("g n i l i f ... W E I V E R P"). The bytes are
 * right and the page renders right; only the reading order is an artefact of laying rotated
 * text out as horizontal lines.
 *
 * `sequenceIndex` is the character's position in the page's content stream, so one `drawText`
 * call's glyphs are contiguous in this order whatever their geometry. That still reads the
 * PRODUCED DOCUMENT, which is the whole point: a spy over `drawText` passes against a stamper
 * that draws onto a page the assembly later discards, which is exactly how `stampDraft` misses
 * the cover sheet.
 */
async function pageStreamText(
  bytes: Uint8Array,
  pageIndex: number,
): Promise<string> {
  const doc = await PDF.load(bytes);
  return doc
    .getPages()
    [pageIndex].extractText()
    .lines.flatMap((l) => l.spans.flatMap((s) => s.chars))
    .map((c, fallback) => ({
      char: c.char,
      order: c.sequenceIndex ?? fallback,
    }))
    .sort((a, b) => a.order - b.order)
    .map((c) => c.char)
    .join("");
}

/**
 * The stamp's own glyphs on one page, WITH THEIR GEOMETRY, plus that page's box.
 *
 * ⚠️ WHY THIS EXISTS RATHER THAN A `toContain` ON THE TEXT. A string in the
 * content stream is not a watermark on the page. `x: width * 1.2` puts every
 * glyph outside the media box: the characters still extract, the assertion
 * still passes, and the page a subbie receives renders clean and unstamped.
 * The criterion is about the DOCUMENT, so the check has to be about where the
 * ink lands.
 *
 * Positions are mapped character by character rather than by slicing the joined
 * string: `ExtractedChar.char` may carry more than one code point, so a
 * `slice(at, at + text.length)` over the glyph array would drift off the run.
 */
async function stampGlyphsOnPage(
  bytes: Uint8Array,
  pageIndex: number,
): Promise<{
  width: number;
  height: number;
  boxes: { x: number; y: number; width: number; height: number }[];
}> {
  const doc = await PDF.load(bytes);
  const page = doc.getPages()[pageIndex];
  const chars = page
    .extractText()
    .lines.flatMap((l) => l.spans.flatMap((s) => s.chars))
    .map((c, fallback) => ({
      char: c.char,
      bbox: c.bbox,
      order: c.sequenceIndex ?? fallback,
    }))
    .sort((a, b) => a.order - b.order);

  // One entry per CHARACTER of the joined text, pointing back at its glyph.
  const owners: (typeof chars)[number][] = [];
  let text = "";
  for (const glyph of chars) {
    text += glyph.char;
    for (let i = 0; i < glyph.char.length; i++) owners.push(glyph);
  }

  const at = text.indexOf(PREVIEW_STAMP_TEXT);
  const run = at < 0 ? [] : owners.slice(at, at + PREVIEW_STAMP_TEXT.length);
  return {
    width: page.width,
    height: page.height,
    // De-duplicated: a multi-code-point glyph appears once per character above.
    boxes: [...new Set(run)].map((g) => g.bbox),
  };
}

/** HMRC draws one comb grid across both forms: every single-character cell is 13.7pt wide. */
const CELL_WIDTH = 13.7;

/**
 * The characters sitting INSIDE this comb's own cells, left to right. Restricted to the comb's
 * own x positions rather than to its baseline: a money row shares its baseline with HMRC's
 * pre-printed pence cells, so a baseline-only filter reads "36000" as "360000000".
 */
function combChars(
  chars: { char: string; x: number; baseline: number }[],
  comb: HmrcCombField,
): string {
  return chars
    .filter(
      (c) =>
        !/\s/.test(c.char) &&
        Math.abs(c.baseline - comb.baselineY) < 0.5 &&
        comb.cellXs.some((x) => c.x >= x && c.x < x + CELL_WIDTH),
    )
    .sort((a, b) => a.x - b.x)
    .map((c) => c.char)
    .join("");
}

/** Cover (0) + SA100 TR1-TR8 (1-8), then SES 1, then SES 2. */
const SES1_OUTPUT_PAGE = 9;
/** SA100 box 1's comb is indexed against the TEMPLATE; the output drops the guidance sheet. */
const DOB_OUTPUT_PAGE = SA100_DOB_COMB.page - SA100_RETURN_FIRST_PAGE + 1;

describe("fillPreviewReturnPdf", () => {
  it("stamps EVERY page of the preview, including the cover sheet", async () => {
    const bytes = await previewBytes();
    const doc = await PDF.load(bytes);
    const pages = doc.getPages();
    // The cover (0) + SA100 TR1-TR8 + SES 1-2. Pinned exactly rather than as "more than
    // one", so a preview cover that overflowed onto a second page shows up here — the
    // guard `sa103s-pdf.test.ts` already keeps on both of its sibling covers.
    expect(pages.length).toBe(11);

    // Text extraction, not a draw-call spy: the criterion is about the document a subbie
    // receives, and a spy would pass against a stamper that drew onto a page the assembly later
    // discarded, which is exactly how the existing stampDraft misses the cover sheet.
    for (let index = 0; index < pages.length; index++) {
      const text = await pageStreamText(bytes, index);
      expect(text, `page ${index} carries no preview stamp`).toContain(
        PREVIEW_STAMP_TEXT,
      );
    }
  });

  it("puts the stamp's ink INSIDE every page's own box, not merely in its content stream", async () => {
    // ⛔ THE HALF THE STRING ASSERTION ABOVE CANNOT SEE. A stamp off the edge of a page is an
    // unstamped page: the glyphs still extract and the sheet still renders clean. HMRC's pages
    // are not all the same size, which is why the stamper centres on each page's OWN box, and
    // this is what holds it to that.
    const bytes = await previewBytes();
    const pageCount = (await PDF.load(bytes)).getPages().length;

    for (let index = 0; index < pageCount; index++) {
      const { width, height, boxes } = await stampGlyphsOnPage(bytes, index);
      expect(boxes.length, `page ${index} has no stamp glyphs`).toBeGreaterThan(
        0,
      );
      for (const box of boxes) {
        expect(
          box.x,
          `page ${index}: stamp glyph left of the page`,
        ).toBeGreaterThanOrEqual(0);
        expect(
          box.y,
          `page ${index}: stamp glyph below the page`,
        ).toBeGreaterThanOrEqual(0);
        expect(
          box.x + box.width,
          `page ${index}: stamp glyph past the right edge`,
        ).toBeLessThanOrEqual(width);
        expect(
          box.y + box.height,
          `page ${index}: stamp glyph past the top edge`,
        ).toBeLessThanOrEqual(height);
      }
    }
  });

  it("has no way to ask for an unstamped preview", () => {
    // The signature is the guard: one argument list, no options object.
    //
    // ⚠️ WHAT THIS DOES AND DOES NOT CATCH. `Function.length` counts parameters BEFORE the
    // first defaulted or rest one, so `(prepared, templates, options = {})` still reports 2
    // and would slip straight past. What it does catch is a third REQUIRED parameter. The
    // invariant itself is held by the signature in the module, which a reviewer reads; this
    // is a tripwire for the careless version of the change, not a proof.
    expect(fillPreviewReturnPdf).toHaveLength(2);
  });

  it("gives the preview its own cover, with no instructions for filing the return", async () => {
    const [cover] = await extractTextPerPage(await previewBytes());

    expect(cover).toContain(PREVIEW_COVER_TITLE);
    expect(cover).toContain(PREVIEW_COVER_NOTICE.slice(0, 60));
    // The keep-back warning is true of the cover in every variant.
    expect(cover).toContain("DO NOT POST THIS PAGE");

    // The revenue hole. The handwritten pack's cover tells the reader which blanks to fill in
    // by hand and how to post the result; handing that to somebody who has not paid hands them
    // the product. Neither block may appear on a preview cover.
    expect(cover).not.toContain(HANDWRITTEN_BLANKS_HEADING);
    expect(cover).not.toContain("Before you post it");
    expect(cover).not.toContain(PREPARE_AND_POST_NOTICE.slice(0, 60));

    // ⚠️ THE OTHER TWO, WHICH NOTHING PINNED. Both are drawn on the paid cover and branched
    // out of the preview, and both could be restored with every assertion above still green:
    // the footer's "check, sign and post yourself" role line, and the orientation line naming
    // which pages go in the envelope. Asserted BY REFERENCE rather than retyped, so rewording
    // either one cannot leave a `not.toContain` guarding a string nobody draws.
    expect(cover).not.toContain(STANDARD_COVER_PREPARED_BY);
    expect(cover).not.toContain(STANDARD_COVER_KEEP_BACK);
    // And the preview's own replacements ARE there, so this is not passing because the footer
    // and the orientation line vanished altogether.
    expect(cover).toContain(PREVIEW_COVER_PREPARED_BY);
  });

  it("still fills every SA103S money box, so the preview is worth paying for", async () => {
    const chars = await drawnChars(await previewBytes(), SES1_OUTPUT_PAGE);
    const keyByBox = new Map(SA103S_BOX_MAP.map((e) => [e.box, e.key]));

    // A blank preview would satisfy the stamp and the cover assertions and sell nothing.
    // Restricted to the boxes whose combs live on SES 1, which is the page read above.
    const drawn = preparedPreviewFixture.sa103s.flatMap((box) => {
      const key = keyByBox.get(box.box);
      const comb = key ? SA103S_BOX_COMBS[key] : undefined;
      return comb && comb.page === 0 ? [{ box, comb }] : [];
    });
    expect(drawn.length).toBeGreaterThan(0);
    for (const { box, comb } of drawn) {
      expect(combChars(chars, comb), `SA103S box ${box.box}`).toBe(
        String(Math.round(box.value)),
      );
    }
  });

  it("prints no UTR, no National Insurance number and no date of birth", async () => {
    const bytes = await previewBytes();
    const whole = (await extractTextPerPage(bytes))
      .join(" ")
      .replace(/\s+/g, "");

    expect(whole).not.toContain(SAMPLE_UTR);
    expect(whole).not.toContain(SAMPLE_NINO);
    expect(whole).not.toContain(SAMPLE_DOB_DIGITS);

    // And box by box, so a change to how the identity block is drawn cannot pass by rendering
    // the same values somewhere text extraction happens not to reach.
    expect(
      combChars(await drawnChars(bytes, DOB_OUTPUT_PAGE), SA100_DOB_COMB),
    ).toBe("");
    expect(
      combChars(await drawnChars(bytes, SES1_OUTPUT_PAGE), SA103S_UTR_COMB),
    ).toBe("");
  });
});
