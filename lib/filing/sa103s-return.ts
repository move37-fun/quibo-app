/**
 * SA100 + SA103S paper-return GENERATOR (engine only).
 *
 * Turns a set of real figures + the taxpayer's personal details into a prepared SA100 tax
 * return with its SA103S (Self-employment, short) supplementary pages populated. This is
 * the software-not-agent position: Quibo PREPARES the figures; the subbie CHECKS, SIGNS and
 * POSTS the return themselves. We never file, and the refund goes to their own bank.
 *
 * ── Hard constraints this module upholds ──────────────────────────────────────────────
 * - PURE + side-effect-free: no Supabase, no env, no network, no `Date.now()`. Everything
 *   it needs is a parameter. Deterministic — same input, same output.
 * - COLLECTS/STORES NO PII: personal details arrive as function parameters (supplied by
 *   test fixtures today). Nothing here reads a store or writes one. Wiring real collection
 *   is gated on Aaron's software-not-agent confirmation + the PII encryption/retention
 *   design — see `TODO(file-help)` in components/file-help/FileHelpIntro.tsx.
 * - SINGLE SOURCE OF TRUTH for the boxes: box numbers/labels come from `SA103S_BOX_MAP` and
 *   the arithmetic (incl. box 21 = box 9 − box 20) from `computeSa103sBoxes`, both in
 *   config/hmrc-boxes.ts. Nothing is re-hard-coded here.
 * - The whole feature stays behind `HMRC_BOXES_SIGNED_OFF` (false) — not customer-facing.
 *
 * Output is a structured `PreparedReturn` model plus `renderPreparedReturnHtml`, a clean
 * print-ready (A4) HTML rendering the subbie can print, check and transcribe/sign. A
 * faithful overlay onto the official HMRC fillable PDFs is a later, separate step (needs
 * the official templates + a PDF library) — deliberately out of scope here.
 */

import { DECLARATION_VERSION } from "@/config/declaration";
import {
  computeSa103sBoxes,
  SA103S_BOX_MAP,
  type Sa103sBoxKey,
  type Sa103sFigures,
} from "@/config/hmrc-boxes";
import { formatGBP } from "@/lib/format";

/** Real filing figures for the return. Reuses the box-config figure shape (the SSOT). */
export type FilingFigures = Sa103sFigures;

/** A UK postal address for the SA100 taxpayer section. */
export interface FilingAddress {
  line1: string;
  line2?: string;
  town: string;
  postcode: string;
}

/**
 * Personal details the SA100 needs. Supplied as parameters ONLY (test fixtures today) —
 * this module never collects, fetches or stores them. See the file header re: the PII gate.
 */
export interface FilingPersonalDetails {
  /** Taxpayer's full name as it should appear on the return. */
  fullName: string;
  /** 10-digit Unique Taxpayer Reference. */
  utr: string;
  /** National Insurance number. */
  nino: string;
  /** Correspondence address. */
  address: FilingAddress;
  /** Tax year the return is for, e.g. "2025-26". */
  taxYear: string;
}

/** Everything the generator needs — all real, all passed in. */
export interface Sa103sReturnInput {
  figures: FilingFigures;
  personal: FilingPersonalDetails;
}

/** One populated SA103S box on the prepared return. */
export interface PreparedBox {
  /** SA103S box number, e.g. "20" (from SA103S_BOX_MAP). */
  box: string;
  /** Box label as printed on the form (from SA103S_BOX_MAP). */
  label: string;
  /** Whole-pound figure for the box. */
  value: number;
}

/** The SA100 (main return) taxpayer section, populated. */
export interface PreparedSa100 {
  taxYear: string;
  fullName: string;
  utr: string;
  nino: string;
  address: FilingAddress;
  /** SA103S supplementary pages accompany this SA100. Always true for this flow. */
  sa103sEnclosed: true;
}

/** The prepared return: SA100 taxpayer section + populated SA103S boxes + framing. */
export interface PreparedReturn {
  sa100: PreparedSa100;
  /** SA103S boxes, in the box-map's reading order (9 → 20 → 21 → 38). */
  sa103s: PreparedBox[];
  /** Plain-English notice: prepared for the subbie to check, sign and post themselves. */
  notice: string;
  /**
   * The version of the pre-submit declaration wording that governs this return. Referenced
   * from config/declaration.ts (DECLARATION_VERSION) — the wording itself is NOT reproduced
   * here, so the version-locked copy can never drift.
   */
  declarationVersion: string;
}

/**
 * Prepare-and-post framing. States plainly that Quibo prepared the figures and the subbie
 * is responsible for checking, signing and posting the return — the software-not-agent line.
 * This is NOT the version-locked declaration copy (that lives in config/declaration.ts and
 * is referenced by version only).
 */
export const PREPARE_AND_POST_NOTICE =
  "These figures have been prepared for you from the details you provided. Check every box " +
  "against your own records, then sign and post the return to HMRC yourself. Quibo does not " +
  "file on your behalf, and you remain responsible for the figures on your return.";

/**
 * Prepare a SA100 + SA103S return from real figures and the taxpayer's details.
 *
 * Box values come entirely from `computeSa103sBoxes` (the SSOT arithmetic: box 9 = turnover,
 * box 20 = total allowable expenses, box 21 = box 9 − box 20, box 38 = CIS), and the box
 * numbers/labels/order from `SA103S_BOX_MAP`. Pure and deterministic.
 */
export function prepareSa103sReturn(input: Sa103sReturnInput): PreparedReturn {
  const boxes = computeSa103sBoxes(input.figures);

  // Map each SSOT box key to its computed value. Keyed by Sa103sBoxKey so a new box in the
  // map without a value here is a compile error rather than a silent gap.
  const valueByKey: Record<Sa103sBoxKey, number> = {
    turnover: boxes.box9,
    totalAllowableExpenses: boxes.box20,
    netProfit: boxes.box21,
    cisDeducted: boxes.box38,
  };

  const sa103s: PreparedBox[] = SA103S_BOX_MAP.map((entry) => ({
    box: entry.box,
    label: entry.label,
    value: valueByKey[entry.key],
  }));

  const { personal } = input;
  return {
    sa100: {
      taxYear: personal.taxYear,
      fullName: personal.fullName,
      utr: personal.utr,
      nino: personal.nino,
      address: personal.address,
      sa103sEnclosed: true,
    },
    sa103s,
    notice: PREPARE_AND_POST_NOTICE,
    declarationVersion: DECLARATION_VERSION,
  };
}

/** Escape user-supplied text so it can't break or inject into the generated HTML. */
function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ] as string,
  );
}

/**
 * Render a prepared return as a clean, print-ready (A4) HTML document. Self-contained
 * (inline styles, no external assets) so it prints/opens anywhere. Personal details are
 * HTML-escaped. This is a preparation aid for the subbie to check and transcribe/sign — not
 * an official HMRC PDF.
 */
export function renderPreparedReturnHtml(prepared: PreparedReturn): string {
  const { sa100, sa103s, notice, declarationVersion } = prepared;

  const addressLines = [
    sa100.address.line1,
    sa100.address.line2,
    sa100.address.town,
    sa100.address.postcode,
  ]
    .filter((line): line is string => Boolean(line && line.trim()))
    .map((line) => escapeHtml(line))
    .join("<br />");

  const boxRows = sa103s
    .map(
      (b) => `
        <tr>
          <td class="box-num">Box ${escapeHtml(b.box)}</td>
          <td class="box-label">${escapeHtml(b.label)}</td>
          <td class="box-value">${escapeHtml(formatGBP(b.value))}</td>
        </tr>`,
    )
    .join("");

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Prepared tax return — ${escapeHtml(sa100.fullName)} (${escapeHtml(sa100.taxYear)})</title>
    <style>
      @page { size: A4; margin: 20mm; }
      body { font-family: system-ui, -apple-system, "Segoe UI", sans-serif; color: #1a1a1a; line-height: 1.5; }
      h1 { font-size: 20px; margin: 0 0 4px; }
      h2 { font-size: 15px; margin: 24px 0 8px; border-bottom: 1px solid #ccc; padding-bottom: 4px; }
      .muted { color: #555; font-size: 13px; }
      .notice { background: #f5f2ea; border: 1px solid #e0d9c8; border-radius: 8px; padding: 12px 14px; font-size: 13px; margin: 16px 0; }
      dl { display: grid; grid-template-columns: 200px 1fr; gap: 4px 12px; margin: 0; font-size: 14px; }
      dt { color: #555; }
      dd { margin: 0; font-weight: 600; }
      table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 14px; }
      th, td { text-align: left; padding: 8px 6px; border-bottom: 1px solid #eee; vertical-align: top; }
      th { font-size: 12px; text-transform: uppercase; letter-spacing: 0.04em; color: #555; }
      .box-num { white-space: nowrap; font-weight: 700; }
      .box-value { text-align: right; white-space: nowrap; font-weight: 700; font-variant-numeric: tabular-nums; }
      footer { margin-top: 28px; font-size: 12px; color: #777; }
    </style>
  </head>
  <body>
    <h1>Prepared tax return</h1>
    <p class="muted">SA100 with SA103S (Self-employment, short) — tax year ${escapeHtml(sa100.taxYear)}</p>

    <div class="notice">${escapeHtml(notice)}</div>

    <h2>Your details (SA100)</h2>
    <dl>
      <dt>Name</dt><dd>${escapeHtml(sa100.fullName)}</dd>
      <dt>Unique Taxpayer Reference (UTR)</dt><dd>${escapeHtml(sa100.utr)}</dd>
      <dt>National Insurance number</dt><dd>${escapeHtml(sa100.nino)}</dd>
      <dt>Address</dt><dd>${addressLines}</dd>
      <dt>Tax year</dt><dd>${escapeHtml(sa100.taxYear)}</dd>
      <dt>Supplementary pages</dt><dd>SA103S (Self-employment, short) enclosed</dd>
    </dl>

    <h2>Self-employment, short (SA103S)</h2>
    <table>
      <thead>
        <tr><th>Box</th><th>What goes here</th><th>Figure</th></tr>
      </thead>
      <tbody>${boxRows}
      </tbody>
    </table>

    <footer>
      Prepared by Quibo for you to check, sign and post yourself — Quibo does not file on
      your behalf. Declaration wording version ${escapeHtml(declarationVersion)}.
    </footer>
  </body>
</html>`;
}
