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
 * - COLLECTS/STORES NO PII: personal details arrive as function parameters. Nothing here
 *   reads a store or writes one. They are collected by components/file-help/PrepareReturnForm
 *   and sent in ONE request to app/api/prepared-return, which is stateless — the details are
 *   never persisted, never logged and never sent to analytics.
 * - SINGLE SOURCE OF TRUTH for the boxes: box numbers/labels come from `SA103S_BOX_MAP` and
 *   the arithmetic (incl. box 21 = box 9 − box 20) from `computeSa103sBoxes`, both in
 *   config/hmrc-boxes.ts. Nothing is re-hard-coded here.
 *
 * Output is a structured `PreparedReturn` consumed by two renderers: `renderPreparedReturnHtml`
 * here (a print-ready A4 preparation aid) and lib/filing/sa103s-pdf.ts, which fills the real
 * official HMRC templates. Placement onto those templates is regulated, Aaron-owned content
 * and lives in config/hmrc-pdf-layout.ts behind `SA103S_PDF_LAYOUT_SIGNED_OFF`.
 */

import { DECLARATION_VERSION } from "@/config/declaration";
import {
  computeSa103sBoxes,
  SA103S_BOX_MAP,
  SA103S_TAX_YEAR_END,
  type Sa103sBoxKey,
  type Sa103sFigures,
} from "@/config/hmrc-boxes";
import { computeSa110Figures, type Sa110Figures } from "@/config/sa110-boxes";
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
 * Where HMRC should pay a refund — SA100 boxes 4 to 7. OPTIONAL end to end: a subbie who
 * would rather not hand over account details leaves this out entirely and HMRC repays another
 * way, so every consumer must treat it as absent-by-default. Partially-filled is rejected at
 * the route, so if this object exists all four values are present.
 *
 * `sortCode` and `accountNumber` are STRINGS, never numbers — "004455" and "01234567" both
 * have significant leading zeros that a numeric type would silently destroy.
 */
export interface FilingBankDetails {
  /** Name of the bank or building society (box 4). */
  bankName: string;
  /** Name of the account holder (box 5). */
  accountHolder: string;
  /** Branch sort code, exactly 6 digits, no separators (box 6). */
  sortCode: string;
  /** Account number, exactly 8 digits (box 7). */
  accountNumber: string;
}

/**
 * The subbie's answers to SA103S boxes 5Q and 6Q, plus the dates a "Yes" requires (boxes 5
 * and 6). REQUIRED, not optional: the form prints "you must put 'X' in one box" against each
 * question, so there is no "unanswered" state that produces a complete return — and defaulting
 * silently to No would put a false statement ("I did not start trading this year") on a return
 * the subbie signs. An omitted answer is therefore a compile error here and a 400 at the route.
 *
 * Most subbies traded the whole year and answer No to both (Aaron), which leaves boxes 5 and 6
 * blank — that is the common case, not a special one.
 */
export interface FilingTradingPeriod {
  /** Box 5Q — did this business start after 5 April 2025? */
  startedInYear: boolean;
  /** Box 5 — ISO "YYYY-MM-DD" date the business started. Present iff `startedInYear`. */
  startDate?: string;
  /** Box 6Q — did this business cease before 6 April 2026? */
  ceasedInYear: boolean;
  /** Box 6 — ISO "YYYY-MM-DD" final date of trading. Present iff `ceasedInYear`. */
  ceaseDate?: string;
}

/**
 * Personal details the SA100 needs. Supplied as parameters ONLY — this module never collects,
 * fetches or stores them. See the file header re: PII handling.
 */
export interface FilingPersonalDetails {
  /** Taxpayer's full name as it should appear on the return. */
  fullName: string;
  /** 10-digit Unique Taxpayer Reference. */
  utr: string;
  /** National Insurance number. */
  nino: string;
  /**
   * Date of birth as an ISO calendar date, "YYYY-MM-DD" (SA100 box 1). Stored ISO and
   * reformatted to the form's DD MM YYYY comb at draw time, so the wire format carries no
   * day/month ambiguity. Validated as a real calendar date by the route.
   */
  dateOfBirth: string;
  /** Correspondence address. */
  address: FilingAddress;
  /**
   * SA103S box 2 — "Postcode of your business address". REQUIRED: the form prints the box and
   * HMRC expects it, so an omission is an incomplete return.
   *
   * Collected as its own question rather than copied from `address.postcode`, because Aaron
   * asked for it as one ("please add that as a question too") and a subbie's business address
   * is not necessarily their home. The UI prefills it from the correspondence postcode, which
   * keeps it one keystroke for the common case while still making it an answer they gave.
   */
  businessPostcode: string;
  /**
   * What the subbie does, for SA103S box 1 "Description of business" (e.g. "Plumber").
   * Defaults from the calculator's trade and is editable, because the generic "other" trade
   * would otherwise describe every subbie as "Subcontractor".
   */
  businessDescription: string;
  /** Tax year the return is for, e.g. "2025-26". */
  taxYear: string;
  /** SA103S boxes 5Q/6Q and their dates — required, see FilingTradingPeriod. */
  trading: FilingTradingPeriod;
  /** Optional repayment destination — omitted when the subbie declines to give it. */
  bankDetails?: FilingBankDetails;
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
  /** ISO "YYYY-MM-DD" — see FilingPersonalDetails.dateOfBirth. */
  dateOfBirth: string;
  address: FilingAddress;
  /** SA103S box 2 "Postcode of your business address". */
  businessPostcode: string;
  /** SA103S box 1 "Description of business". */
  businessDescription: string;
  /** SA103S boxes 5Q/6Q and their dates — see FilingTradingPeriod. */
  trading: FilingTradingPeriod;
  /**
   * SA103S box 7, ISO "YYYY-MM-DD" — derived by `accountingDateFor`, never asked. The tax year
   * end normally; the box 6 final date of trading when the business ceased in the year.
   */
  accountingDate: string;
  /** Repayment destination, when the subbie chose to give one. */
  bankDetails?: FilingBankDetails;
  /** SA103S supplementary pages accompany this SA100. Always true for this flow. */
  sa103sEnclosed: true;
}

/** The prepared return: SA100 taxpayer section + populated SA103S boxes + framing. */
export interface PreparedReturn {
  sa100: PreparedSa100;
  /**
   * SA103S boxes, in the box-map's reading order (9 → 20 → 21 → 28 → 31 → 38). A box whose
   * figure is not ours to print is OMITTED rather than zeroed — boxes 28/31 drop out when the
   * net profit isn't positive, because the form says to complete them only if it is.
   */
  sa103s: PreparedBox[];
  /**
   * SA110 "Tax calculation summary" figures, in pounds AND PENCE.
   *
   * Always computed — it is pure arithmetic over figures already present — but only PRINTED when
   * `SA110_BOXES_SIGNED_OFF` is true, which gates whether the TC 1–2 pages are appended at all.
   * `renderPreparedReturnHtml` deliberately does NOT show these: the HTML aid is a check-list of
   * what we filled, and until Aaron confirms the box selection there is nothing to check against.
   */
  sa110: Sa110Figures;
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
 * The steps only the subbie can do, printed on the generated PDF's cover sheet.
 *
 * HMRC will reject an unsigned return, and we deliberately never fill the box 22 signature or
 * its date — signing is the taxpayer's act, and pre-dating a return the subbie posts later
 * would be wrong. So the reminder has to travel with the paper: on-screen copy is gone the
 * moment they close the tab, and we also drop HMRC's own guidance sheet from the PDF.
 */
export const POST_CHECKLIST: readonly string[] = [
  "Check every figure against your own records — you are responsible for what you send.",
  // The ONLY place the subbie is told that TR2 arrives pre-answered. Those eight "No" ticks are
  // Aaron's instruction for this route, but they are answers we gave on their behalf — and for
  // anyone with a PAYE job alongside their CIS work, question 1 is truthfully Yes. On-screen
  // copy is gone when they close the tab and HMRC's own guidance sheet is dropped from the PDF,
  // so this line has to travel with the paper.
  "On page TR 2 we have answered 'No' to every question except Self-employment — check that is right for you.",
  "Sign the declaration at box 22 on page TR 8.",
  "Write the date you post it next to your signature.",
  "Check your name, address, UTR, National Insurance number and date of birth are right.",
  "Keep a copy for your records before you post it.",
];

/**
 * SA103S box 7 — "Date your books or accounts are made up to".
 *
 * DERIVED, never asked. Aaron, 5 Aug 2026: "fill it automatically as 05/04/2026. On the cash
 * basis with tax-year reporting it's 5 April for these returns (31 March to 5 April are treated
 * the same), so no need to ask the subcontractor."
 *
 * THE EXCEPTION IS WHY THIS IS A FUNCTION AND NOT A CONSTANT, in his words: "if 6Q is ever
 * answered 'Yes', box 7 should show the final date of trading (the box 6 date) instead of 5
 * April." A business that ceased in November made its accounts up to November, and printing
 * 5 April for it is a wrong date on a signed return that renders perfectly and would pass every
 * other test in this file.
 *
 * `taxYearEnd` is a PARAMETER (the caller passes SA103S_TAX_YEAR_END) rather than read here, so
 * the form year and this date cannot drift apart, and the function stays pure.
 *
 * The `ceaseDate` guard is belt-and-braces: `FilingTradingPeriod` types the date as present iff
 * `ceasedInYear`, and the route enforces it. Falling back to the year end rather than returning
 * `undefined` keeps a malformed input from throwing inside a date comb at draw time.
 */
export function accountingDateFor(
  trading: FilingTradingPeriod,
  taxYearEnd: string,
): string {
  return trading.ceasedInYear && trading.ceaseDate
    ? trading.ceaseDate
    : taxYearEnd;
}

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
  // map without a value here is a compile error rather than a silent gap. A `null` means the
  // box is meant to stay EMPTY (boxes 28/31 when the net profit isn't positive), not zero.
  const valueByKey: Record<Sa103sBoxKey, number | null> = {
    turnover: boxes.box9,
    totalAllowableExpenses: boxes.box20,
    netProfit: boxes.box21,
    netBusinessProfit: boxes.box28,
    totalTaxableProfits: boxes.box31,
    cisDeducted: boxes.box38,
  };

  // Drop the empty boxes entirely rather than carrying a null through: both renderers then
  // simply never see them, and the PDF filler leaves those comb cells untouched.
  const sa103s: PreparedBox[] = SA103S_BOX_MAP.flatMap((entry) => {
    const value = valueByKey[entry.key];
    return value === null
      ? []
      : [{ box: entry.box, label: entry.label, value }];
  });

  const { personal } = input;
  return {
    sa100: {
      taxYear: personal.taxYear,
      fullName: personal.fullName,
      utr: personal.utr,
      nino: personal.nino,
      dateOfBirth: personal.dateOfBirth,
      address: personal.address,
      businessPostcode: personal.businessPostcode,
      businessDescription: personal.businessDescription,
      trading: personal.trading,
      // Box 7 — derived, not collected. A ceased business gets its final date of trading here
      // rather than 5 April; see accountingDateFor.
      accountingDate: accountingDateFor(personal.trading, SA103S_TAX_YEAR_END),
      // Passed through only when supplied — an absent key must stay absent so the PDF filler
      // leaves the repayment boxes blank rather than drawing empty strings.
      ...(personal.bankDetails ? { bankDetails: personal.bankDetails } : {}),
      sa103sEnclosed: true,
    },
    sa103s,
    // SA110 summary. Computed from the same figures (net profit and CIS deducted), at full
    // precision — SA110's boxes carry pence, unlike the whole-pound SA103S combs. Whether it is
    // PRINTED is a separate, gated decision; see the field's comment on PreparedReturn.
    sa110: computeSa110Figures({
      netProfit: boxes.box21,
      cisDeducted: boxes.box38,
    }),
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
    .filter((line): line is string => Boolean(line?.trim()))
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
