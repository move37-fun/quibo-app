import {
  AMENDMENT_GUIDANCE,
  AMENDMENT_GUIDANCE_URL,
  type RevisionPdfContext,
  revisionTitle,
} from "@/lib/return-revisions/filing-guidance";
/**
 * SA100 + SA103S official-PDF FILLER (engine only).
 *
 * Takes a prepared return (from lib/filing/sa103s-return.ts) plus the bytes of the two
 * official HMRC templates, and returns ONE combined, print-ready PDF: a keep-back cover sheet,
 * then the SA100 (TR1–TR8) with the taxpayer's details filled in, then the SA103S with its
 * figures. This is the "actual PDF of the forms to post" step — the subbie prints it, checks
 * it, SIGNS it and posts it. We never file. Software-not-agent, same as the HTML generator it
 * complements.
 *
 * ── Hard constraints this module upholds ──────────────────────────────────────────────
 * - PURE + side-effect-free: no Supabase, no env, no network, no `Date.now()`. The template
 *   bytes arrive as a PARAMETER (the route reads them from the ASSETS binding), so this
 *   module stays deterministic and unit-testable.
 * - COMPUTES NO FIGURE: every value comes from `prepared` (ultimately `computeSa103sBoxes`
 *   in config/hmrc-boxes.ts). This module only POSITIONS values onto the page.
 * - PLACEMENT is regulated + Aaron-owned (config/hmrc-pdf-layout.ts). Every coordinate
 *   overlay is gated behind the caller's `overlayCoordinates` flag; only HMRC's own named
 *   AcroForm fields are filled unconditionally.
 * - NEVER signs or dates the return. The box 22 signature and its date are the taxpayer's
 *   act; the cover sheet reminds them instead.
 *
 * Engine: @libpdf/core (pure-JS, Workers-compatible — needs the `enable_weak_ref` compat flag,
 * see wrangler.jsonc). SA100 exposes four AcroForm fields (`Name`/`UTR`/`NINO`/`Ref`) which we
 * fill then flatten; everything else on SA100, and ALL of SA103S, is a flat page needing a
 * coordinate overlay.
 */

import {
  type FontInput,
  PDF,
  type PDFPage,
  rgb,
  StandardFonts,
} from "@libpdf/core";
import { SA103S_BOX_MAP } from "@/config/hmrc-boxes";
import {
  HMRC_CELL_DIGIT_DX,
  HMRC_CELL_DIGIT_SIZE,
  HMRC_OFFICE_ADDRESS,
  type HmrcCombField,
  type HmrcTextField,
  SA100_ACCOUNT_HOLDER_FIELD,
  SA100_ACCOUNT_NUMBER_COMB,
  SA100_BANK_NAME_FIELD,
  SA100_DOB_COMB,
  SA100_FIELD_NAMES,
  SA100_HMRC_OFFICE_ADDRESS_FIELD,
  SA100_RETURN_FIRST_PAGE,
  SA100_SELF_EMPLOYMENT_COUNT_CELL,
  SA100_SELF_EMPLOYMENT_YES_TICK,
  SA100_SORT_CODE_COMB,
  SA100_SUPPLEMENTARY_PAGES_TICK,
  SA100_TR2_NO_TICKS,
  SA100_TR2_SUPPLEMENTARY_PAGES_YES_TICK,
  SA103S_ACCOUNTING_DATE_COMB,
  SA103S_BOX_COMBS,
  SA103S_BUSINESS_CEASED_DATE_COMB,
  SA103S_BUSINESS_CEASED_TICKS,
  SA103S_BUSINESS_POSTCODE_COMB,
  SA103S_BUSINESS_STARTED_DATE_COMB,
  SA103S_BUSINESS_STARTED_TICKS,
  SA103S_DESCRIPTION_FIELD,
  SA103S_NAME_FIELD,
  SA110_CLASS4_NIC_COMB,
  SA110_NAME_FIELD,
  SA110_TOTAL_TAX_DUE_COMB,
  SA110_TOTAL_TAX_OVERPAID_COMB,
  type Sa100Tr2DrawnQuestionKey,
  type Sa110MoneyComb,
} from "@/config/hmrc-pdf-layout";
import { SA110_BOXES_SIGNED_OFF } from "@/config/sa110-boxes";
import {
  coverSheetTitleFor,
  HANDWRITTEN_BLANKS_HEADING,
  HANDWRITTEN_BLANKS_NOTICE,
  PREPARE_AND_POST_NOTICE,
  PREVIEW_COVER_NOTICE,
  PREVIEW_COVER_PREPARED_BY,
  PREVIEW_COVER_TITLE,
  type PreparedReturn,
  postChecklistFor,
  STANDARD_COVER_KEEP_BACK,
  STANDARD_COVER_PREPARED_BY,
} from "@/lib/filing/sa103s-return";
import { appendCalculationAppendix } from "./calculation-appendix-pdf";
import type { CalculationReportBlock } from "./calculation-report";

/** The two official templates, as raw bytes. Supplied by the caller (never read here). */
export interface FilingTemplates {
  /** Official SA100 PDF bytes (public/hmrc/SA100-2026.pdf). */
  sa100: Uint8Array;
  /** Official SA103S PDF bytes (public/hmrc/SA103S-2026.pdf). */
  sa103s: Uint8Array;
  /**
   * Official SA110 PDF bytes (public/hmrc/SA110-2026.pdf). OPTIONAL: the tax calculation summary
   * is only appended while `SA110_BOXES_SIGNED_OFF` is true, so a caller that never enables it
   * need not read the asset at all.
   */
  sa110?: Uint8Array;
}

export interface FillPdfOptions {
  revision?: RevisionPdfContext;
  /** Versioned saved explanation, rendered with measured wrapping and pagination. */
  calculationBlocks?: readonly CalculationReportBlock[];
  /**
   * Draw the coordinate overlays — the SA103S figures and header, and the SA100 fields HMRC
   * leaves flat (date of birth, office address, the box 2 / box 21 ticks, the repayment
   * boxes). GATED BY THE CALLER: pass SA103S_PDF_LAYOUT_SIGNED_OFF for the customer flow or
   * `true` for the staging preview. When false the subbie gets the official forms with only
   * HMRC's own named fields filled, so no unverified placement is presented as final.
   */
  overlayCoordinates: boolean;
  /**
   * Stamp "DRAFT — layout pending sign-off" across the overlaid pages. Used by the preview
   * while the coordinates are unsigned, so a draft can never be mistaken for a final layout.
   */
  draftStamp?: boolean;
  /**
   * Which cover sheet to print. "standard" (the default) is the post-it-yourself pack, whose
   * cover is route-aware via `coverSheetTitleFor` / `postChecklistFor`. "preview" is the unpaid
   * preview: it must NOT print the handwritten-blanks callout or the "Before you post it"
   * checklist, because both instruct the reader to complete and file the document, which is
   * precisely what an unpaid preview must not tell them how to do.
   *
   * ⛔ THIS IS NOT THE STAMP CONTROL. The preview stamp lives in `lib/filing/preview-return.ts`
   * and is unconditional there, applied to the finished document. Do not add a stamp option
   * here: an option is something a caller can pass `false` to.
   */
  coverVariant?: "standard" | "preview";
  /** Additional customer record pages after the official return. */
  calculationLines?: readonly string[];
}

/** Cover-sheet body text metrics — shared by the drawing code and the fit assertion. */
const COVER_COLUMN_WIDTH = 483; // A4 (595.28) less the 56pt margins
const COVER_BODY_SIZE = 11;
const COVER_LINE_HEIGHT = 14;

/**
 * Roughly how many lines `text` wraps to in a `width`-point column at `size`.
 *
 * An ESTIMATE, and deliberately a cheap one: LibPDF wraps internally at draw time and does not
 * report back how many lines it used, so the alternative is measuring every glyph. Helvetica
 * averages about half an em per character across mixed-case prose, which is close enough to
 * size a vertical gap. Rounding up means the estimate errs toward extra space.
 */
export function wrappedLineCount(
  text: string,
  size: number,
  width: number,
): number {
  const charsPerLine = Math.max(1, Math.floor(width / (size * 0.5)));
  return Math.max(1, Math.ceil(text.length / charsPerLine));
}

/**
 * The vertical distance the cover sheet advances after drawing one checklist item.
 *
 * DERIVED from the item's own wrapped height rather than a fixed step. A fixed step was fine
 * while every item was one or two short lines, but the handwritten checklist has items that
 * wrap to four — and an item drawn into a gap smaller than itself OVERPRINTS the next one.
 * Nothing catches that downstream: the page still renders, and text extraction still finds
 * both strings, so the only symptom is an unreadable instruction sheet in the subbie's hands.
 */
export function checklistItemGap(item: string): number {
  const lines = wrappedLineCount(
    `•  ${item}`,
    COVER_BODY_SIZE,
    COVER_COLUMN_WIDTH,
  );
  return lines * COVER_LINE_HEIGHT + 10;
}

/** Whole-pound digits only — NO thousands separator, NO £, NO pence (the form pre-prints
 * `£`, `•` and the `0 0` pence cells; we fill only the whole-pound comb cells). */
function wholePoundDigits(value: number): string {
  return String(Math.round(value));
}

/** One character placed at an absolute page coordinate (PDF points, origin bottom-left). */
export interface DigitPlacement {
  digit: string;
  x: number;
  y: number;
}

/**
 * Compute where each character of `chars` is drawn in a comb — the pure, unit-tested geometry
 * behind every overlay. Characters are RIGHT-ALIGNED: the last one lands in the rightmost cell
 * and fills leftward, leaving any leading cells empty. Throws (fail loud) if there are more
 * characters than cells, rather than overflowing the grid.
 *
 * Takes a STRING, not a number, so fixed-width fields keep their leading zeros — a sort code
 * of "004455" or account number "01234567" would be mangled by any numeric round-trip. For
 * those, pass exactly `cellXs.length` characters so right-alignment fills the grid exactly.
 */
export function placeCombChars(
  chars: string,
  comb: HmrcCombField,
): DigitPlacement[] {
  if (chars.length > comb.cellXs.length) {
    throw new Error(
      `HMRC comb overflow: "${chars}" needs ${chars.length} cells but the comb ` +
        `has only ${comb.cellXs.length}.`,
    );
  }
  const startCell = comb.cellXs.length - chars.length; // right-align
  return [...chars].map((digit, i) => ({
    digit,
    x: comb.cellXs[startCell + i] + HMRC_CELL_DIGIT_DX,
    y: comb.baselineY,
  }));
}

/**
 * Comb placement for a whole-pound money value — the SA103S figures. Thin wrapper over
 * `placeCombChars` so money and fixed-width fields share one geometry implementation.
 */
export function placeCombDigits(
  value: number,
  comb: HmrcCombField,
): DigitPlacement[] {
  return placeCombChars(wholePoundDigits(value), comb);
}

/**
 * Split a pounds-and-pence amount into the two strings SA110's money combs expect.
 *
 * SA110 differs from SA103S here: HMRC pre-prints `0 0` in the SA103S pence cells, but leaves
 * SA110's pence EDITABLE — so both halves are ours to draw. Pence are always exactly two
 * characters, zero-padded, because "5" in a two-cell pence grid right-aligns to `_5` and reads as
 * five pence rather than fifty.
 *
 * `toFixed(2)` rather than arithmetic on the fractional part: `Math.round(x * 100) % 100` is
 * subject to the same binary-float error that makes `1152.36 * 100` come out as
 * `115235.99999999999`, and a pence value one short is a wrong figure on a return.
 */
export function moneyCombChars(amount: number): {
  pounds: string;
  pence: string;
} {
  const [pounds, pence] = amount.toFixed(2).split(".");
  return { pounds, pence };
}

/**
 * Reformat a UK postcode into the 8 characters SES 1 box 2's comb expects.
 *
 * That comb is TWO GROUPS OF FOUR cells with a visible gap between them, so the usual
 * right-alignment is wrong here: "NE11AA" right-aligned across eight cells would put the
 * outcode's "1" in the incode group, straddling the gap and reading as a different postcode.
 *
 * A UK incode is ALWAYS the last three characters (digit + two letters) and the outcode is
 * whatever precedes it, so the split needs no postcode grammar — just `slice(-3)`. Each group is
 * then padded to four with trailing SPACES, which right-alignment fills exactly, one character
 * per cell, leaving the eighth cell blank. Padding rather than adding a left-aligned code path
 * keeps one placement implementation for every comb on both forms.
 *
 * An outcode longer than four characters (impossible in a real postcode, so this means bad input)
 * produces a 9-character string, which `placeCombChars` rejects by throwing rather than
 * overflowing the grid.
 */
export function postcodeCombChars(postcode: string): string {
  const clean = postcode.replace(/\s+/g, "").toUpperCase();
  const incode = clean.slice(-3);
  const outcode = clean.slice(0, -3);
  return outcode.padEnd(4, " ") + incode.padEnd(4, " ");
}

/**
 * Reformat an ISO "YYYY-MM-DD" date into the 8 characters a DD MM YYYY comb expects. Used for
 * SA100 box 1 (date of birth) and SA103S boxes 5 and 6 (business started / ceased), which all
 * share the same 8-cell layout. Fails loud on anything that isn't a well-formed ISO date,
 * because a silently mis-parsed date would be drawn into the boxes looking perfectly plausible.
 */
export function dateCombDigits(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) throw new Error(`Date must be ISO YYYY-MM-DD, got "${iso}".`);
  const [, year, month, day] = m;
  return `${day}${month}${year}`;
}

/** Draw one comb's characters at their cell coordinates, in the form's cell font/size. */
function drawComb(
  page: { drawText: (text: string, options: object) => unknown },
  chars: string,
  comb: HmrcCombField,
): void {
  for (const placement of placeCombChars(chars, comb)) {
    page.drawText(placement.digit, {
      x: placement.x,
      y: placement.y,
      size: HMRC_CELL_DIGIT_SIZE,
      font: StandardFonts.Helvetica,
      color: rgb(0, 0, 0),
    });
  }
}

/**
 * Draw free text into a flat ruled box. `field.x` is the box's own left edge, so the same
 * HMRC_CELL_DIGIT_DX inset used for comb cells is applied here too — that keeps the config
 * values directly comparable to the template's measured rectangles.
 */
function drawTextField(
  page: { drawText: (text: string, options: object) => unknown },
  lines: readonly string[],
  field: HmrcTextField,
): void {
  const size = field.size ?? HMRC_CELL_DIGIT_SIZE;
  const lineHeight = field.lineHeight ?? size * 1.2;
  lines.forEach((line, i) => {
    if (!line) return;
    page.drawText(line, {
      x: field.x + HMRC_CELL_DIGIT_DX,
      y: field.baselineY - i * lineHeight,
      size,
      font: StandardFonts.Helvetica,
      color: rgb(0, 0, 0),
      ...(field.maxWidth ? { maxWidth: field.maxWidth } : {}),
    });
  });
}

/** The taxpayer's address as printable lines, blanks dropped. */
function addressLines(prepared: PreparedReturn): string[] {
  // No address at all on the handwritten route, so the Issue address block reduces to the name
  // and the subbie writes their address underneath it.
  if (prepared.sa100.identifiers !== "printed") return [];
  const { address } = prepared.sa100;
  return [address.line1, address.line2, address.town, address.postcode].filter(
    (line): line is string => Boolean(line?.trim()),
  );
}

/**
 * The value written into the SA100's multiline `Name` field — HMRC's *Issue address* block, so
 * it carries the taxpayer's name followed by their address, one per line. Exported for test:
 * a flattened field's appearance is a Form XObject that text extraction can't see, so the
 * composition is asserted here rather than by reading it back off the page.
 */
export function issueAddressValue(prepared: PreparedReturn): string {
  return [prepared.sa100.fullName, ...addressLines(prepared)].join("\n");
}

/**
 * Draw the keep-back cover sheet: what Quibo prepared, and the steps only the subbie can do
 * (check, sign box 22, date it). Headed "DO NOT POST THIS PAGE" because it is ours, not
 * HMRC's — it must not end up in the envelope, and HMRC's own guidance sheet is dropped from
 * the return pages so this is the only instruction sheet they get.
 *
 * Drawn onto a page INSERTED INTO the SA100 document rather than a standalone `PDF.create()`
 * doc: a fresh document is stamped with a wall-clock /CreationDate and a random /ID, which
 * would make the output non-deterministic (and smuggle a clock into a module that promises not
 * to read one). Borrowing the template's document keeps the bytes reproducible.
 */
function drawCoverSheet(
  page: PDFPage,
  prepared: PreparedReturn,
  variant: NonNullable<FillPdfOptions["coverVariant"]> = "standard",
  revision?: RevisionPdfContext,
): void {
  // The preview cover is the SAME sheet with every filing instruction removed, rather than a
  // second drawing routine, so the two can never drift about what a cover sheet looks like.
  const preview = variant === "preview";
  const left = 56;
  const width = 483; // A4 (595.28) less the 56pt margins
  let y = 780;

  const line = (
    text: string,
    size: number,
    font: FontInput,
    gap: number,
    color = rgb(0, 0, 0),
  ) => {
    page.drawText(text, { x: left, y, size, font, color, maxWidth: width });
    y -= gap;
  };

  // Route-aware: the handwritten pack must not open by claiming it is ready to post, because
  // it is not — a page of boxes is still waiting for the subbie's pen. The preview must not
  // claim it either, for a different reason: it is not ready to post until it is paid for.
  line(
    preview
      ? PREVIEW_COVER_TITLE
      : revision
        ? revisionTitle(revision)
        : coverSheetTitleFor(prepared.sa100.identifiers),
    17,
    StandardFonts.HelveticaBold,
    26,
  );
  line(
    `SA100 with SA103S (Self-employment, short), tax year ${prepared.sa100.taxYear}`,
    11,
    StandardFonts.Helvetica,
    30,
  );
  line(
    "DO NOT POST THIS PAGE",
    13,
    StandardFonts.HelveticaBold,
    16,
    rgb(0.7, 0.1, 0.1),
  );
  if (revision?.filingStatus === "filed" && !preview) {
    y -= 18;
    for (const text of [
      AMENDMENT_GUIDANCE,
      AMENDMENT_GUIDANCE_URL,
      "Check the revised figures against your records. Personal fields remain blank for you to complete. Keep this cover and the calculation record; send only the corrected official pages required by HMRC.",
    ]) {
      page.drawText(text, {
        x: left,
        y,
        size: COVER_BODY_SIZE,
        font: StandardFonts.Helvetica,
        maxWidth: width,
        lineHeight: COVER_LINE_HEIGHT,
      });
      y -= checklistItemGap(text) + 16;
    }
    return;
  }
  if (preview) {
    // The preview's own orientation line replaces the "post only the pages that follow"
    // instruction: naming which pages go in the envelope is itself a filing instruction.
    page.drawText(PREVIEW_COVER_NOTICE, {
      x: left,
      y,
      size: COVER_BODY_SIZE,
      font: StandardFonts.Helvetica,
      color: rgb(0, 0, 0),
      maxWidth: width,
      lineHeight: COVER_LINE_HEIGHT,
    });
    // Advance by the notice's own wrapped height, never a guess — same hazard as below.
    y -= checklistItemGap(PREVIEW_COVER_NOTICE) + 10;
  } else {
    line(STANDARD_COVER_KEEP_BACK, 10, StandardFonts.Helvetica, 34);
  }

  // The blanks callout, handwritten route only. Placed ABOVE "Before you post it" so it is read
  // before the eleven-item checklist rather than inside it — being inside it, below a three-line
  // penalty warning, is exactly what let a reader take the empty boxes for a defect. The
  // all-caps heading mirrors "DO NOT POST THIS PAGE" above, which is the one treatment on this
  // sheet already proven to catch an eye. Black rather than red: the red warning is about not
  // posting our page, and two competing red alarms weaken both.
  // ⛔ `!preview` is load-bearing, not tidiness. The preview rides the handwritten identifier
  // route (it is the route that leaves the identity boxes empty), so without this guard the
  // unpaid preview would print the list of blanks to fill in by hand.
  if (!preview && prepared.sa100.identifiers === "handwritten") {
    line(HANDWRITTEN_BLANKS_HEADING, 12, StandardFonts.HelveticaBold, 15);
    page.drawText(HANDWRITTEN_BLANKS_NOTICE, {
      x: left,
      y,
      size: COVER_BODY_SIZE,
      font: StandardFonts.Helvetica,
      color: rgb(0, 0, 0),
      maxWidth: width,
      lineHeight: COVER_LINE_HEIGHT,
    });
    // Advance by the notice's own wrapped height, never a guess — the same overprinting hazard
    // checklistItemGap exists for, and this block sits directly above a heading.
    y -= checklistItemGap(HANDWRITTEN_BLANKS_NOTICE);
  }

  // ⛔ THE WHOLE CHECKLIST IS OUT OF THE PREVIEW, heading included. It is the how-to-file
  // instructions and the two statutory deadlines, which is the product rather than a trailer
  // for it.
  if (!preview) {
    line("Before you post it", 13, StandardFonts.HelveticaBold, 20);
    // Which checklist depends on the route: the handwritten pack has to name every box the
    // subbie must fill in, because those blanks are otherwise indistinguishable from a bug in
    // our filler.
    for (const item of postChecklistFor(prepared.sa100.identifiers)) {
      page.drawText(`•  ${item}`, {
        x: left,
        y,
        size: COVER_BODY_SIZE,
        font: StandardFonts.Helvetica,
        color: rgb(0, 0, 0),
        maxWidth: width,
        lineHeight: COVER_LINE_HEIGHT,
      });
      // Advance by THIS item's wrapped height, not a fixed step — see checklistItemGap.
      y -= checklistItemGap(item);
    }
    y -= 10;
  }

  line("What we filled in for you", 13, StandardFonts.HelveticaBold, 20);
  // PREPARE_AND_POST_NOTICE ends "sign and post the return to HMRC yourself", so it is an
  // instruction too and stays out of the preview. The SA103S figure summary below it is the
  // part the preview keeps: it is what makes the preview worth unlocking.
  if (!preview) {
    page.drawText(PREPARE_AND_POST_NOTICE, {
      x: left,
      y,
      size: 10,
      font: StandardFonts.Helvetica,
      color: rgb(0.2, 0.2, 0.2),
      maxWidth: width,
      lineHeight: 13,
    });
    y -= 60;
  }

  const boxSummary = prepared.sa103s
    .map((b) => `Box ${b.box}: ${b.value}`)
    .join("    ");
  page.drawText(`SA103S figures: ${boxSummary}`, {
    x: left,
    y,
    size: 10,
    font: StandardFonts.Helvetica,
    color: rgb(0.2, 0.2, 0.2),
    maxWidth: width,
    lineHeight: 12,
  });

  // The footer names who prepared the document. On the standard pack it also carries the
  // software-not-agent line; on the preview that line would be a filing instruction, so the
  // preview says only where the figures came from.
  page.drawText(
    `${preview ? PREVIEW_COVER_PREPARED_BY : STANDARD_COVER_PREPARED_BY} Declaration wording version ${prepared.declarationVersion}.`,
    {
      x: left,
      y: 60,
      size: 9,
      font: StandardFonts.Helvetica,
      color: rgb(0.45, 0.45, 0.45),
      maxWidth: width,
      lineHeight: 12,
    },
  );
}

/**
 * Fill the SA100 + SA103S templates from a prepared return and return one combined PDF.
 * See the file header for the purity/placement/gating constraints.
 */
export async function fillPreparedReturnPdf(
  prepared: PreparedReturn,
  templates: FilingTemplates,
  options: FillPdfOptions,
): Promise<Uint8Array<ArrayBuffer>> {
  return fillReturnPdf(prepared, templates, options, true);
}

/** Fill only signed-off HMRC forms, for assembly with externally rendered Quibo pages. */
export async function fillOfficialReturnPdf(
  prepared: PreparedReturn,
  templates: FilingTemplates,
  options: Pick<FillPdfOptions, "overlayCoordinates" | "draftStamp">,
): Promise<Uint8Array<ArrayBuffer>> {
  return fillReturnPdf(prepared, templates, options, false);
}

// Keep legacy operation order intact; the official path skips creating Quibo pages.
async function fillReturnPdf(
  prepared: PreparedReturn,
  templates: FilingTemplates,
  options: FillPdfOptions,
  quiboPages: boolean,
): Promise<Uint8Array<ArrayBuffer>> {
  // ── SA100 ────────────────────────────────────────────────────────────────────────────
  // Fill HMRC's own named fields first, then flatten so the values become permanent page
  // content. `Name` is the multiline Issue address block, so the taxpayer's name AND address
  // go in it, one per line — which is why SA100 box 2 ("your name and address, if different
  // from the front of this form") is correctly left blank.
  //
  // Narrowed ONCE here rather than at each of the nine identifier sites below. `printed` is
  // null on the handwritten route, and every site is written as an explicit null check so the
  // blanks are visible as decisions rather than as fields somebody forgot to draw.
  const printed =
    prepared.sa100.identifiers === "printed" ? prepared.sa100 : null;

  const sa100 = await PDF.load(templates.sa100);
  const form = sa100.getForm();
  if (form) {
    form.fill({
      // The name is filled either way — without it the return reaches HMRC unattributed. Only
      // the UTR and NI number are always left blank for the customer to complete.
      [SA100_FIELD_NAMES.fullName]: issueAddressValue(prepared),
    });
    form.flatten();
  }

  // Coordinate overlays onto the flat parts of the SA100. Page indices are ORIGINAL template
  // indices — the guidance pages are trimmed AFTER drawing, below.
  if (options.overlayCoordinates) {
    const pages = sa100.getPages();

    // Box 1 — date of birth, into its DD MM YYYY comb (exactly 8 characters, so the comb is
    // filled edge to edge and leading zeros survive).
    const dobPage = pages[SA100_DOB_COMB.page];
    if (dobPage && printed) {
      drawComb(dobPage, dateCombDigits(printed.dateOfBirth), SA100_DOB_COMB);
    }

    // "HM Revenue and Customs office address" — where the return is posted. HMRC leaves this
    // block empty on the gov.uk download.
    const officePage = pages[SA100_HMRC_OFFICE_ADDRESS_FIELD.page];
    if (officePage) {
      drawTextField(
        officePage,
        HMRC_OFFICE_ADDRESS,
        SA100_HMRC_OFFICE_ADDRESS_FIELD,
      );
    }

    // TR2 box 2 — tick Self-employment "Yes" and say how many businesses. Always exactly one
    // here: this flow encloses exactly one SA103S.
    const tr2 = pages[SA100_SELF_EMPLOYMENT_YES_TICK.page];
    if (tr2) {
      drawComb(tr2, "X", SA100_SELF_EMPLOYMENT_YES_TICK);
      drawComb(tr2, "1", SA100_SELF_EMPLOYMENT_COUNT_CELL);

      // The further question below Q9 — "Do you need to get and fill in separate supplementary
      // pages?" — is Yes on every route, printed or handwritten. `sa103sEnclosed` is typed
      // `true`, so this pack always encloses the SA103S; like Q2 above it is a fact about what
      // we built rather than an answer given on the subbie's behalf (Aaron, 6 Aug 2026: "If we
      // include the sa103 yes needs to be ticked").
      drawComb(tr2, "X", SA100_TR2_SUPPLEMENTARY_PAGES_YES_TICK);

      // Every OTHER TR2 question, answered FROM THE SUBBIE'S OWN ANSWER — never from a
      // constant. PR #213 drew "No" in all eight unconditionally on Aaron's 5 Aug instruction;
      // he overruled it on 6 Aug once the consequence was put to him ("We need to ask the
      // client and anything other than a no at this stage we cannot proceed"), because a
      // blanket No is a false declaration for any subbie with a PAYE job, a rental property or
      // a capital gain — and it renders perfectly.
      //
      // A "Yes" draws NOTHING. The route refuses such a return upstream, so this branch should
      // be unreachable; it fails toward a visibly incomplete form rather than a convincingly
      // wrong one, because that is the only failure a human catches.
      //
      // PRINTED ROUTE ONLY: the handwritten route never collected these answers (they are
      // absent from the type), so the subbie fills TR2 in themselves against the stop condition
      // on the cover sheet. Question 2 stays ticked either way — see above.
      if (printed) {
        for (const [key, tick] of Object.entries(SA100_TR2_NO_TICKS)) {
          if (!printed.supplementaryPages[key as Sa100Tr2DrawnQuestionKey]) {
            drawComb(tr2, "X", tick);
          }
        }
      }
    }

    // TR8 box 21 — "enclosing separate supplementary pages". `sa103sEnclosed` is typed `true`,
    // so this is unconditional; box 22's signature and date are deliberately left blank.
    const tr8 = pages[SA100_SUPPLEMENTARY_PAGES_TICK.page];
    if (tr8 && prepared.sa100.sa103sEnclosed) {
      drawComb(tr8, "X", SA100_SUPPLEMENTARY_PAGES_TICK);
    }

    // TR6 boxes 4–7 — repayment destination. Entirely optional: with no bank details these
    // boxes stay untouched and HMRC repays another way.
    const bank = printed?.bankDetails;
    const tr6 = pages[SA100_BANK_NAME_FIELD.page];
    if (bank && tr6) {
      drawTextField(tr6, [bank.bankName], SA100_BANK_NAME_FIELD);
      drawTextField(tr6, [bank.accountHolder], SA100_ACCOUNT_HOLDER_FIELD);
      drawComb(tr6, bank.sortCode, SA100_SORT_CODE_COMB);
      drawComb(tr6, bank.accountNumber, SA100_ACCOUNT_NUMBER_COMB);
    }

    if (options.draftStamp) stampDraft(pages);
  }

  // Drop HMRC's guidance sheet + its blank back (pages 0–1): they are not part of the return
  // and must not be posted back. Removed in DESCENDING order so earlier indices stay valid,
  // and only after every overlay above has been drawn at its original-page coordinate.
  for (let i = SA100_RETURN_FIRST_PAGE - 1; i >= 0; i--) sa100.removePage(i);

  // Our keep-back cover sheet goes in front, in this same document (see drawCoverSheet).
  if (quiboPages) {
    drawCoverSheet(
      sa100.addPage({ size: "a4", insertAt: 0 }),
      prepared,
      options.coverVariant ?? "standard",
      options.revision,
    );
  }
  const sa100Bytes = await sa100.save();

  // ── SA103S ───────────────────────────────────────────────────────────────────────────
  // A FLAT PDF (zero AcroForm fields), so even the identity header is a coordinate overlay.
  // Figures are drawn per-digit into the printed comb cells, looked up by box number from
  // `prepared` and linked to their geometry by key through SA103S_BOX_MAP (the SSOT for
  // key↔box). Each whole-pound value is RIGHT-ALIGNED — units in the rightmost pound cell,
  // flush to the pence point — with no separator, £ or pence.
  const sa103s = await PDF.load(templates.sa103s);
  if (options.overlayCoordinates) {
    const pages = sa103s.getPages();

    // Header block: without name + UTR the supplementary pages reach HMRC unattributed.
    const headerPage = pages[SA103S_NAME_FIELD.page];
    if (headerPage) {
      drawTextField(headerPage, [prepared.sa100.fullName], SA103S_NAME_FIELD);
      drawTextField(
        headerPage,
        [prepared.sa100.businessDescription],
        SA103S_DESCRIPTION_FIELD,
      );
    }

    // Everything else in the header is an identifier or an answer only the subbie can give, so
    // the whole block is printed-route-only. On the handwritten route these cells stay empty and
    // the cover sheet names each one — box 2, boxes 5Q/6Q and box 7 are all on its list.
    if (headerPage && printed) {
      // Box 2 — postcode of the business address. Grouped 4+4, so the value is padded per group
      // rather than right-aligned across all eight cells; see postcodeCombChars.
      drawComb(
        headerPage,
        postcodeCombChars(printed.businessPostcode),
        SA103S_BUSINESS_POSTCODE_COMB,
      );

      // Box 7 — date the books are made up to. Derived in sa103s-return.ts: the tax year end
      // normally, or the box 6 final date of trading when the business ceased in the year.
      drawComb(
        headerPage,
        dateCombDigits(printed.accountingDate),
        SA103S_ACCOUNTING_DATE_COMB,
      );

      // Boxes 5Q and 6Q — the form says "you must put 'X' in one box" for each, so both are
      // answered unconditionally (the answer is a required field, never inferred). Exactly one
      // cell of each pair is touched. A Yes additionally needs its date, in box 5 / box 6;
      // a No leaves that date row untouched, which is the common whole-year case.
      const { trading } = printed;
      drawComb(
        headerPage,
        "X",
        trading.startedInYear
          ? SA103S_BUSINESS_STARTED_TICKS.yes
          : SA103S_BUSINESS_STARTED_TICKS.no,
      );
      if (trading.startedInYear && trading.startDate) {
        drawComb(
          headerPage,
          dateCombDigits(trading.startDate),
          SA103S_BUSINESS_STARTED_DATE_COMB,
        );
      }
      drawComb(
        headerPage,
        "X",
        trading.ceasedInYear
          ? SA103S_BUSINESS_CEASED_TICKS.yes
          : SA103S_BUSINESS_CEASED_TICKS.no,
      );
      if (trading.ceasedInYear && trading.ceaseDate) {
        drawComb(
          headerPage,
          dateCombDigits(trading.ceaseDate),
          SA103S_BUSINESS_CEASED_DATE_COMB,
        );
      }
    }

    const valueByBox = new Map(prepared.sa103s.map((b) => [b.box, b.value]));
    for (const entry of SA103S_BOX_MAP) {
      const comb = SA103S_BOX_COMBS[entry.key];
      const value = valueByBox.get(entry.box);
      if (value === undefined) continue; // box present in map but absent from prepared — skip
      // Online-only loss boxes have no approved PDF coordinates. Refuse if a
      // caller ever passes one to the paper renderer despite the layout gate.
      if (!comb)
        throw new Error(`No signed PDF placement for SA103S box ${entry.box}`);
      const page = pages[comb.page];
      if (!page) continue;
      drawComb(page, wholePoundDigits(value), comb);
    }

    if (options.draftStamp) stampDraft(pages);
  }
  const sa103sBytes = await sa103s.save();

  // ── SA110 (TC1–2) — OPTIONAL, and DEFAULT OFF ─────────────────────────────────────────
  // HMRC calculates the tax itself for a paper return received by 31 October, so this page is
  // never required. Which of its boxes we populate is a tax judgement Aaron has not yet
  // confirmed, so SA110_BOXES_SIGNED_OFF gates the pages out entirely rather than printing an
  // unsigned liability onto a return the subbie signs. While it is false the output is the same
  // 11 pages it always was.
  const sa110Bytes = await fillSa110(prepared, templates, options);

  // ── Combine: [cover + SA100 TR1–TR8] + SA103S (SES1–2) [+ SA110 (TC1–2)] ──────────────
  // 11 pages normally; 13 once the SA110 gate opens. SA110 is appended LAST so every existing
  // page index — and every test that depends on one — is unaffected by enabling it.
  const combined = await PDF.merge(
    sa110Bytes
      ? [sa100Bytes, sa103sBytes, sa110Bytes]
      : [sa100Bytes, sa103sBytes],
  );
  if (quiboPages && options.calculationBlocks?.length) {
    appendCalculationAppendix(combined, options.calculationBlocks);
  } else if (quiboPages && options.calculationLines?.length) {
    let page = combined.addPage({ size: "a4" });
    let y = page.height - 52;
    page.drawText("Calculation and answers record - keep this section", {
      x: 46,
      y,
      size: 14,
      font: StandardFonts.HelveticaBold,
    });
    y -= 32;
    for (const line of options.calculationLines) {
      const lineCount = wrappedLineCount(line, 9, 500);
      if (y - lineCount * 14 < 45) {
        page = combined.addPage({ size: "a4" });
        y = page.height - 52;
      }
      page.drawText(line, {
        x: 46,
        y,
        size: 9,
        font: StandardFonts.Helvetica,
        maxWidth: 500,
        lineHeight: 14,
      });
      y -= lineCount * 14 + 7;
    }
  }
  // Copy into a fresh ArrayBuffer-backed Uint8Array so the result is a well-typed BodyInit
  // (LibPDF's save() is typed Uint8Array<ArrayBufferLike>, which the Response/Blob types
  // reject over the SharedArrayBuffer possibility).
  return new Uint8Array(await combined.save());
}

/**
 * Fill the SA110 "Tax calculation summary" (TC 1) and return its bytes, or `null` when the pages
 * must not be included at all.
 *
 * Returns null — rather than blank pages — in three cases, each of which means "do not append":
 *  1. `SA110_BOXES_SIGNED_OFF` is false. The box selection is regulated content Aaron has not
 *     confirmed, and an unsigned figure on a posted return is the thing the gate exists to stop.
 *  2. The caller supplied no `sa110` template bytes.
 *  3. `overlayCoordinates` is off. A blank SA110 is worse than no SA110: it tells HMRC the
 *     taxpayer chose to calculate their own tax and then declares nothing.
 *
 * Boxes 1 and 2 are mutually exclusive by construction — `computeSa110Figures` leaves the other
 * at zero — and a zero is SKIPPED rather than printed, because "0.00" in box 2 is a positive
 * assertion that nothing is owed back.
 */
async function fillSa110(
  prepared: PreparedReturn,
  templates: FilingTemplates,
  options: FillPdfOptions,
): Promise<Uint8Array | null> {
  if (!SA110_BOXES_SIGNED_OFF) return null;
  if (!templates.sa110) return null;
  if (!options.overlayCoordinates) return null;

  const doc = await PDF.load(templates.sa110);
  const pages = doc.getPages();
  const tc1 = pages[SA110_NAME_FIELD.page];
  if (!tc1) return null;

  // Identity header, so the supplementary pages are attributable. The UTR is withheld on the
  // handwritten route like every other identifier — the subbie writes it here too.
  drawTextField(tc1, [prepared.sa100.fullName], SA110_NAME_FIELD);

  // Box 4 — Class 4 NICs due. Always present: any profit above the Class 4 threshold produces
  // one, and a profit below it produces zero, which is skipped like any other zero.
  drawMoney(tc1, prepared.sa110.class4Nic, SA110_CLASS4_NIC_COMB);
  // Boxes 1 and 2 — the same figure with opposite signs; at most one is non-zero.
  drawMoney(tc1, prepared.sa110.stillOwed, SA110_TOTAL_TAX_DUE_COMB);
  drawMoney(tc1, prepared.sa110.overpaid, SA110_TOTAL_TAX_OVERPAID_COMB);

  if (options.draftStamp) stampDraft(pages);
  return new Uint8Array(await doc.save());
}

/**
 * Draw a pounds-and-pence amount into an SA110 money box, or draw NOTHING when it is zero.
 *
 * Skipping zero is the same discipline as `computeSa103sBoxes` returning null for boxes 28/31
 * when there is no profit: an empty box says "this does not apply to me", whereas a printed
 * "0.00" is a figure the subbie is asserting.
 */
function drawMoney(page: PDFPage, amount: number, comb: Sa110MoneyComb): void {
  if (amount === 0) return;
  const { pounds, pence } = moneyCombChars(amount);
  drawComb(page, pounds, comb.pounds);
  drawComb(page, pence, comb.pence);
}

/**
 * Light red diagonal "DRAFT" notice on every page, so an unsigned-off layout can never be
 * mistaken for a final one. Hoisted out of the overlay loops (it used to be nested inside the
 * SA103S branch, which meant a draft stamp could never be drawn without the figures).
 */
function stampDraft(
  pages: { drawText: (text: string, options: object) => unknown }[],
): void {
  for (const page of pages) {
    page.drawText("DRAFT: layout pending sign-off", {
      x: 60,
      y: 500,
      size: 22,
      font: StandardFonts.HelveticaBold,
      color: rgb(0.85, 0.1, 0.1),
      opacity: 0.25,
      rotate: { angle: 45 },
    });
  }
}
