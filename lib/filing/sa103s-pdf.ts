/**
 * SA100 + SA103S official-PDF FILLER (engine only).
 *
 * Takes a prepared return (from lib/filing/sa103s-return.ts) plus the bytes of the two
 * official HMRC templates, and returns ONE combined, print-ready PDF: the SA100 with the
 * taxpayer's Name/UTR/NINO filled in, followed by the SA103S. This is the "actual PDF of
 * the forms to post" step — the subbie prints it, checks it, signs it and posts it. We
 * never file. Software-not-agent, same as the HTML generator it complements.
 *
 * ── Hard constraints this module upholds ──────────────────────────────────────────────
 * - PURE + side-effect-free: no Supabase, no env, no network, no `Date.now()`. The template
 *   bytes arrive as a PARAMETER (the route reads them from the ASSETS binding), so this
 *   module stays deterministic and unit-testable.
 * - COMPUTES NO FIGURE: every value comes from `prepared` (ultimately `computeSa103sBoxes`
 *   in config/hmrc-boxes.ts). This module only POSITIONS values onto the page.
 * - PLACEMENT is regulated + Aaron-owned (config/hmrc-pdf-layout.ts). The SA103S coordinate
 *   overlay is gated: the caller passes `overlaySa103s` (the customer route passes
 *   SA103S_PDF_LAYOUT_SIGNED_OFF; the staging preview passes true to let Aaron sign it off).
 *
 * Engine: @libpdf/core (pure-JS, Workers-compatible). SA100 has interactive AcroForm fields
 * (Name/UTR/NINO) which we fill then flatten; SA103S is a FLAT PDF so its figures are drawn
 * as coordinate overlays.
 */

import { PDF, StandardFonts, rgb } from "@libpdf/core";
import type { PreparedReturn } from "@/lib/filing/sa103s-return";
import { SA103S_BOX_MAP } from "@/config/hmrc-boxes";
import {
  SA100_FIELD_NAMES,
  SA103S_BOX_COORDS,
} from "@/config/hmrc-pdf-layout";

/** The two official templates, as raw bytes. Supplied by the caller (never read here). */
export interface FilingTemplates {
  /** Official SA100 PDF bytes (public/hmrc/SA100-2026.pdf). */
  sa100: Uint8Array;
  /** Official SA103S PDF bytes (public/hmrc/SA103S-2026.pdf). */
  sa103s: Uint8Array;
}

export interface FillPdfOptions {
  /**
   * Overlay the SA103S figures at their coordinates. GATED BY THE CALLER: pass
   * SA103S_PDF_LAYOUT_SIGNED_OFF for the customer flow (dark until Aaron signs) or `true`
   * for the staging preview. When false, the SA103S is left blank for the subbie to fill
   * from the on-screen box guide, so no unverified placement is presented as final.
   */
  overlaySa103s: boolean;
  /**
   * Stamp "DRAFT — layout pending sign-off" across the SA103S pages. Used by the preview
   * while the coordinates are unsigned, so a draft can never be mistaken for a final layout.
   */
  draftStamp?: boolean;
}

/** Whole-pound figure as grouped digits (no £ — the form pre-prints the symbol + ".00"). */
function wholePounds(value: number): string {
  // Values from computeSa103sBoxes are already whole-pound integers; guard anyway.
  return new Intl.NumberFormat("en-GB").format(Math.round(value));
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
  // ── SA100: fill the interactive Name/UTR/NINO fields (HMRC's own field names), then
  // flatten so the values become permanent page content. Address has no field and is left
  // for the subbie. ──────────────────────────────────────────────────────────────────
  const sa100 = await PDF.load(templates.sa100);
  const form = sa100.getForm();
  if (form) {
    form.fill({
      [SA100_FIELD_NAMES.fullName]: prepared.sa100.fullName,
      [SA100_FIELD_NAMES.utr]: prepared.sa100.utr,
      [SA100_FIELD_NAMES.nino]: prepared.sa100.nino,
    });
    form.flatten();
  }
  const sa100Bytes = await sa100.save();

  // ── SA103S: flat PDF, so figures are drawn as coordinate overlays (only when the caller
  // opted in via the sign-off gate). Values are looked up by box number from `prepared`,
  // linked to a coordinate by key through SA103S_BOX_MAP (the SSOT for key↔box). ─────────
  const sa103s = await PDF.load(templates.sa103s);
  if (options.overlaySa103s) {
    const pages = sa103s.getPages();
    const valueByBox = new Map(prepared.sa103s.map((b) => [b.box, b.value]));

    for (const entry of SA103S_BOX_MAP) {
      const coord = SA103S_BOX_COORDS[entry.key];
      const value = valueByBox.get(entry.box);
      if (value === undefined) continue; // box present in map but absent from prepared — skip
      const page = pages[coord.page];
      if (!page) continue;
      page.drawText(wholePounds(value), {
        x: coord.x,
        y: coord.y,
        size: 11,
        font: StandardFonts.Helvetica,
        color: rgb(0, 0, 0),
      });
    }

    // Draft stamp (preview only, while coordinates are unsigned) — a light red diagonal
    // notice on each page so a draft layout can never be mistaken for a signed-off one.
    if (options.draftStamp) {
      for (const page of pages) {
        page.drawText("DRAFT — layout pending sign-off", {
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
  }
  const sa103sBytes = await sa103s.save();

  // ── Combine: SA100 (10pp) followed by SA103S (2pp) into one document to print + post. ──
  const combined = await PDF.merge([sa100Bytes, sa103sBytes]);
  // Copy into a fresh ArrayBuffer-backed Uint8Array so the result is a well-typed BodyInit
  // (LibPDF's save() is typed Uint8Array<ArrayBufferLike>, which the Response/Blob types
  // reject over the SharedArrayBuffer possibility).
  return new Uint8Array(await combined.save());
}
