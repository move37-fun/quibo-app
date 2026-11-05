/**
 * CIS payment-and-deduction statement transcription and its reconciliation gate.
 *
 * A contractor must give a CIS subcontractor one of these for every tax month
 * they were paid in. Unlike a bank statement it has NO running balance, so the
 * balance gate in bank-statement.ts does not apply. We check independent
 * identities among printed totals, permitted deduction rates, and, when
 * present, dated payment rows.
 *
 * IMPORTANT SCOPE NOTE: this gate is a MISREAD DETECTOR, not a recomputation.
 * The authoritative deducted figure is whatever the contractor actually withheld
 * and reported to HMRC on their CIS300 — we transcribe it, satisfy ourselves it
 * is internally consistent, and never overwrite it. Replacing a printed figure
 * with our own arithmetic would be precisely the inventing this whole design
 * exists to prevent.
 *
 * Pure: no network, no secrets. Read the RECONCILIATION_LEAK_MARKERS note in
 * protocol.ts before touching any prompt text.
 */

import { z } from "zod";
import { CIS_UNVERIFIED_RATE, DEFAULT_CIS_RATE } from "@/config/tax-rates";
import {
  formatPence,
  type Pence,
  parseAmountToPence,
  parsePercentToBasisPoints,
  sumPence,
} from "./money";
import {
  buildPrompt,
  describeSchemaError,
  extractJsonObject,
  isIsoDate,
  toUnreadableNotes,
  unreadableSchema,
} from "./protocol";
import type {
  CisReconCode,
  ParsedCisStatement,
  ParseResult,
  Reconciled,
  ReconIssue,
  ReconOutcome,
} from "./types";

/**
 * The allowed CIS deduction rates: the registered rate, and the higher rate
 * for a subcontractor the contractor could not verify against HMRC's records.
 *
 * Derived from config/tax-rates.ts rather than written as literals — that file
 * is the single source of truth for every tax figure in the app, and a rate
 * duplicated here would be one edit away from disagreeing with the engine.
 */
const PERMITTED_RATES_BASIS_POINTS: readonly number[] = [
  Math.round(DEFAULT_CIS_RATE * 10_000),
  Math.round(CIS_UNVERIFIED_RATE * 10_000),
];

/**
 * Slack allowed on the deduction identity, in pence.
 *
 * ONE PENNY, and only on this identity. HMRC expects a deduction computed to the
 * penny, but contractors' payroll software differs on how it rounds a half —
 * half-up versus half-to-even — so an exact check would fail honest statements.
 *
 * The liable identity below gets NO allowance, because it is pure subtraction
 * with nothing to round. That split is the principle: exact where the arithmetic
 * is exact, slack only where a convention is genuinely ambiguous.
 */
const DEDUCTION_ROUNDING_ALLOWANCE_PENCE = 1;

/* ────────────────────────────────── prompt ────────────────────────────────── */

const CIS_SHAPE = `{
  "contractorName": string | null,
  "employerRef": string | null,
  "periodEnd": "YYYY-MM-DD" | null,
  "grossAmountPaid": string | null,
  "costOfMaterials": string | null,
  "nonCisAdjustment": string | null,
  "amountLiableToDeduction": string | null,
  "deductionRate": string | null,
  "amountDeducted": string | null,
  "netAmountPaid": string | null,
  "paymentRows": [
    { "date": "YYYY-MM-DD", "grossAmountPaid": string, "nonCisAdjustment": string | null, "amountDeducted": string, "netAmountPaid": string }
  ],
  "unreadable": [ { "where": string, "reason": string } ]
}`;

/**
 * Rules specific to a CIS statement.
 *
 * The identity-field prohibition is deliberate and load-bearing. Every field
 * named in the shape above is a field transmitted to a third-party model, and a
 * tax identifier is a materially larger disclosure than a payment figure. We
 * do not collect UTR/NI as app properties and do not derive them from documents (UK GDPR
 * Art. 5(1)(c) — collect only what is needed).
 */
const CIS_RULES = `CIS statement rules:
- Every figure on this document excludes VAT. Transcribe them as printed; do not add or remove VAT.
- "employerRef" is the CONTRACTOR's PAYE employer reference, if printed.
- If the statement prints a materials figure of zero, or shows no materials line at all, write "0.00" for "costOfMaterials". If you cannot tell which, set it to null and record it in "unreadable".
- For a dated income table with no materials line or column, write "0.00" for "costOfMaterials". The absence of that line is not unreadable.
- Exception to the money format above: transcribe a printed "Less non-CIS" amount into "nonCisAdjustment", preserving a printed negative sign. Use "0.00" if no non-CIS adjustment is printed. The same rule applies to each dated payment row. This is the only money field here that may be negative.
- Write "deductionRate" as the percentage printed on the statement, e.g. "20" or "20%".
- Write "netAmountPaid" from the printed net remittance, net payment, or amount payable excluding VAT. Leave it null if none is printed.
- For a dated payment table, put every individual payment in "paymentRows" and omit its total row. Otherwise use an empty array. Keep "periodEnd" null if no period end is printed.
- A field that is not printed is null, not unreadable. Use "unreadable" only for printed content that cannot be read.
- DO NOT transcribe the subcontractor's Unique Taxpayer Reference, National Insurance number, verification number, name or address. Leave them out entirely: they are not wanted in your answer.`;

/** The instruction sent alongside the CIS statement file. */
export function buildCisStatementPrompt(): string {
  return buildPrompt({
    role: "You are transcribing one UK CIS payment and deduction statement. Record only what is printed on it.",
    shape: CIS_SHAPE,
    specificRules: CIS_RULES,
  });
}

/* ─────────────────────────────── response parse ─────────────────────────────── */

/**
 * The response shape we ask the model for and then validate.
 *
 * Exported because lib/statement-parse/response-schema.ts DERIVES the structured-output
 * JSON Schema from it — so the two documents can never disagree, and the
 * amounts-are-strings rule holds by construction rather than by someone remembering it.
 */
export const cisResponseSchema = z.object({
  contractorName: z.string().nullish(),
  employerRef: z.string().nullish(),
  periodEnd: z.string().nullish(),
  grossAmountPaid: z.string().nullish(),
  costOfMaterials: z.string().nullish(),
  nonCisAdjustment: z.string().nullish(),
  amountLiableToDeduction: z.string().nullish(),
  deductionRate: z.string().nullish(),
  amountDeducted: z.string().nullish(),
  netAmountPaid: z.string().nullish(),
  paymentRows: z
    .array(
      z.object({
        date: z.string(),
        grossAmountPaid: z.string(),
        nonCisAdjustment: z.string().nullish(),
        amountDeducted: z.string(),
        netAmountPaid: z.string(),
      }),
    )
    .optional(),
  // Required for the same fail-closed reason as the bank schema: an absent key
  // cannot be told apart from a forgotten one.
  unreadable: unreadableSchema,
});

/**
 * Parse an optional CIS money field.
 *
 * Payment and CIS deduction figures cannot be negative. The separately parsed
 * non-CIS adjustment can be signed. Malformed is an
 * error rather than a silent null, and the error names only the field: the value
 * itself is transcribed financial data.
 */
function optionalUnsignedAmount(
  raw: string | null | undefined,
  field: string,
): { ok: true; value: Pence | null } | { ok: false; error: string } {
  if (raw === null || raw === undefined || raw.trim() === "") {
    return { ok: true, value: null };
  }

  const pence = parseAmountToPence(raw);
  if (pence === null)
    return { ok: false, error: `${field} was not a valid amount` };
  if (pence < 0) {
    return {
      ok: false,
      error: `${field} was negative; no figure on a CIS statement can be`,
    };
  }
  return { ok: true, value: pence };
}

/** Non-CIS adjustments can be signed, unlike payment and deduction amounts. */
function optionalSignedAdjustment(
  raw: string | null | undefined,
  field: string,
): { ok: true; value: Pence } | { ok: false; error: string } {
  if (raw === null || raw === undefined || raw.trim() === "") {
    return { ok: true, value: 0 };
  }
  const value = parseAmountToPence(raw);
  if (value === null)
    return { ok: false, error: `${field} was not a valid amount` };
  return { ok: true, value };
}

/**
 * Validate and convert a raw model response into a `ParsedCisStatement`.
 *
 * Fails closed on a wrong shape, an unparseable or negative figure, a
 * non-ISO period date, or an unreadable deduction rate. Nothing is defaulted.
 */
export function parseCisStatementResponse(
  raw: string,
): ParseResult<ParsedCisStatement> {
  const extracted = extractJsonObject(raw);
  if (!extracted.ok) return extracted;

  const validated = cisResponseSchema.safeParse(extracted.value);
  if (!validated.success) {
    return { ok: false, error: describeSchemaError(validated.error) };
  }
  const body = validated.data;

  let periodEnd: string | null = null;
  if (
    body.periodEnd !== null &&
    body.periodEnd !== undefined &&
    body.periodEnd.trim() !== ""
  ) {
    periodEnd = body.periodEnd.trim();
    if (!isIsoDate(periodEnd)) {
      return { ok: false, error: "periodEnd was not a YYYY-MM-DD date" };
    }
  }

  const gross = optionalUnsignedAmount(body.grossAmountPaid, "grossAmountPaid");
  if (!gross.ok) return { ok: false, error: gross.error };
  const materials = optionalUnsignedAmount(
    body.costOfMaterials,
    "costOfMaterials",
  );
  if (!materials.ok) return { ok: false, error: materials.error };
  const nonCisAdjustment = optionalSignedAdjustment(
    body.nonCisAdjustment,
    "nonCisAdjustment",
  );
  if (!nonCisAdjustment.ok) return { ok: false, error: nonCisAdjustment.error };
  const liable = optionalUnsignedAmount(
    body.amountLiableToDeduction,
    "amountLiableToDeduction",
  );
  if (!liable.ok) return { ok: false, error: liable.error };
  const deducted = optionalUnsignedAmount(
    body.amountDeducted,
    "amountDeducted",
  );
  if (!deducted.ok) return { ok: false, error: deducted.error };
  const netPaid = optionalUnsignedAmount(body.netAmountPaid, "netAmountPaid");
  if (!netPaid.ok) return { ok: false, error: netPaid.error };

  const paymentRows = [];
  for (const [index, row] of (body.paymentRows ?? []).entries()) {
    if (!isIsoDate(row.date))
      return {
        ok: false,
        error: `paymentRows.${index}.date was not a YYYY-MM-DD date`,
      };
    const rowGross = optionalUnsignedAmount(
      row.grossAmountPaid,
      `paymentRows.${index}.grossAmountPaid`,
    );
    if (!rowGross.ok) return { ok: false, error: rowGross.error };
    const rowNonCisAdjustment = optionalSignedAdjustment(
      row.nonCisAdjustment,
      `paymentRows.${index}.nonCisAdjustment`,
    );
    if (!rowNonCisAdjustment.ok)
      return { ok: false, error: rowNonCisAdjustment.error };
    const rowDeducted = optionalUnsignedAmount(
      row.amountDeducted,
      `paymentRows.${index}.amountDeducted`,
    );
    if (!rowDeducted.ok) return { ok: false, error: rowDeducted.error };
    const rowNet = optionalUnsignedAmount(
      row.netAmountPaid,
      `paymentRows.${index}.netAmountPaid`,
    );
    if (!rowNet.ok) return { ok: false, error: rowNet.error };
    if (
      rowGross.value === null ||
      rowDeducted.value === null ||
      rowNet.value === null
    )
      return {
        ok: false,
        error: `paymentRows.${index} was missing a printed figure`,
      };
    paymentRows.push({
      date: row.date,
      grossPence: rowGross.value,
      nonCisAdjustmentPence: rowNonCisAdjustment.value,
      deductedPence: rowDeducted.value,
      netPence: rowNet.value,
    });
  }

  let rateBasisPoints: number | null = null;
  if (
    body.deductionRate !== null &&
    body.deductionRate !== undefined &&
    body.deductionRate.trim() !== ""
  ) {
    rateBasisPoints = parsePercentToBasisPoints(body.deductionRate);
    if (rateBasisPoints === null) {
      return { ok: false, error: "deductionRate was not a valid percentage" };
    }
  }

  return {
    ok: true,
    value: {
      contractorName: body.contractorName?.trim() || null,
      employerRef: body.employerRef?.trim() || null,
      periodEnd,
      grossPence: gross.value,
      materialsPence: materials.value,
      nonCisAdjustmentPence: nonCisAdjustment.value,
      liablePence: liable.value,
      deductedPence: deducted.value,
      deductionRateBasisPoints: rateBasisPoints,
      netPaidPence: netPaid.value,
      paymentRows,
      unreadable: toUnreadableNotes(body.unreadable),
    },
  };
}

/* ──────────────────────────── the reconciliation gate ──────────────────────────── */

/**
 * Prove a CIS statement is internally consistent without inventing a missing
 * percentage or period end. Single-period documents use printed liable and
 * either a printed rate or a printed net payment. Dated tables additionally
 * prove each row and the printed column totals. Subtractions are exact; rate
 * checks allow the documented penny of rounding slack.
 */
export function reconcileCisStatement(
  statement: ParsedCisStatement,
): ReconOutcome<ParsedCisStatement, CisReconCode> {
  const issues: ReconIssue<CisReconCode>[] = [];

  if (statement.unreadable.length > 0) {
    issues.push({
      code: "declared_unreadable",
      detail: `the model reported ${statement.unreadable.length} place(s) it could not read, so a figure may be missing`,
      discrepancyPence: null,
    });
  }

  const gross = statement.grossPence;
  const materials = statement.materialsPence;
  const nonCisAdjustment = statement.nonCisAdjustmentPence ?? 0;
  const liable = statement.liablePence;
  const deducted = statement.deductedPence;
  const rate = statement.deductionRateBasisPoints;
  const netPaid = statement.netPaidPence ?? null;
  const rows = statement.paymentRows ?? [];

  // A printed percentage and a printed net total are two distinct ways to
  // cross-check a single-period statement. A dated payment table needs its
  // printed column totals and every row instead of a printed liable amount.
  if (
    gross === null ||
    materials === null ||
    deducted === null ||
    (rows.length === 0 &&
      (liable === null || (rate === null && netPaid === null))) ||
    (rows.length > 0 && netPaid === null)
  ) {
    issues.push({
      code: "missing_figures",
      detail:
        "the statement did not yield enough printed gross, materials, liable, rate, deduction, net or payment-row figures to check",
      discrepancyPence: null,
    });
    return { status: "unreconciled", statement, issues };
  }

  if (materials > gross) {
    // Checked before the liable identity because it explains the cause: a liable
    // amount derived from these two figures could not be right either way, and
    // "materials exceed the payment" is the actionable diagnostic.
    issues.push({
      code: "materials_exceed_gross",
      detail: `the materials cost is ${formatPence(
        materials - gross,
      )} more than the gross payment, so the figures cannot both be right`,
      discrepancyPence: materials - gross,
    });
  } else {
    // "Less non-CIS -15.00" increases liable pay by £15; keep the sign printed.
    const expectedLiable = gross - materials - nonCisAdjustment;
    const liableDrift = liable === null ? 0 : liable - expectedLiable;
    if (liable !== null && liableDrift !== 0) {
      issues.push({
        code: "liable_mismatch",
        detail: `the printed amount liable to deduction is ${formatPence(
          Math.abs(liableDrift),
        )} ${liableDrift > 0 ? "more" : "less"} than the gross payment less materials and non-CIS adjustment`,
        discrepancyPence: liableDrift,
      });
    }
  }

  if (rate !== null && !PERMITTED_RATES_BASIS_POINTS.includes(rate)) {
    issues.push({
      code: "implausible_rate",
      detail: `the printed deduction rate of ${
        rate / 100
      }% is neither the registered nor the unverified CIS rate`,
      discrepancyPence: null,
    });
  } else if (liable !== null) {
    // The permitted rates are small whole percentages. Compute one candidate
    // per allowed rate when the percentage was not printed; retain the printed
    // deduction as authoritative rather than replacing it with a calculation.
    const rates = rate === null ? PERMITTED_RATES_BASIS_POINTS : [rate];
    const drifts = rates.map(
      (basisPoints) =>
        deducted - Math.round((liable * (basisPoints / 100)) / 100),
    );
    const nearestDrift = drifts.reduce((nearest, drift) =>
      Math.abs(drift) < Math.abs(nearest) ? drift : nearest,
    );
    if (Math.abs(nearestDrift) > DEDUCTION_ROUNDING_ALLOWANCE_PENCE) {
      issues.push({
        code: "deduction_mismatch",
        detail:
          "the printed deduction does not agree with a permitted CIS rate on the printed liable amount",
        discrepancyPence: nearestDrift,
      });
    }
  }

  if (netPaid !== null && gross - deducted !== netPaid) {
    issues.push({
      code: "net_mismatch",
      detail:
        "the printed net payment does not agree with gross paid less the deduction",
      discrepancyPence: netPaid - (gross - deducted),
    });
  }

  if (rows.length > 0) {
    if (materials !== 0 && liable === null) {
      issues.push({
        code: "missing_figures",
        detail:
          "dated payment rows with materials need printed per-row liable figures",
        discrepancyPence: null,
      });
    }
    const taxYears = new Set(rows.map((row) => taxYearStart(row.date)));
    if (
      taxYears.size !== 1 ||
      (statement.periodEnd !== null &&
        !taxYears.has(taxYearStart(statement.periodEnd)))
    ) {
      issues.push({
        code: "period_mismatch",
        detail:
          "the dated payments span tax years or disagree with the printed period end",
        discrepancyPence: null,
      });
    }
    if (
      sumPence(rows.map((row) => row.grossPence)) !== gross ||
      sumPence(rows.map((row) => row.nonCisAdjustmentPence ?? 0)) !==
        nonCisAdjustment ||
      sumPence(rows.map((row) => row.deductedPence)) !== deducted ||
      sumPence(rows.map((row) => row.netPence)) !== netPaid
    ) {
      issues.push({
        code: "row_total_mismatch",
        detail:
          "the dated payment rows do not agree with the printed column totals",
        discrepancyPence: null,
      });
    }
    for (const [index, row] of rows.entries()) {
      if (row.grossPence - row.deductedPence !== row.netPence) {
        issues.push({
          code: "row_net_mismatch",
          detail: `dated payment row ${index + 1} has an inconsistent printed net amount`,
          discrepancyPence: row.netPence - (row.grossPence - row.deductedPence),
        });
      }
      const rates = rate === null ? PERMITTED_RATES_BASIS_POINTS : [rate];
      // A row without its own materials figure cannot be rate-checked against
      // gross when the statement has materials. The printed aggregate liable
      // amount was checked above instead; row net and column totals still hold.
      if (
        materials === 0 &&
        !rates.some(
          (basisPoints) =>
            Math.abs(
              row.deductedPence -
                Math.round(
                  ((row.grossPence - (row.nonCisAdjustmentPence ?? 0)) *
                    (basisPoints / 100)) /
                    100,
                ),
            ) <= DEDUCTION_ROUNDING_ALLOWANCE_PENCE,
        )
      ) {
        issues.push({
          code: "row_deduction_mismatch",
          detail: `dated payment row ${index + 1} does not agree with a permitted CIS rate`,
          discrepancyPence: null,
        });
      }
    }
  }

  if (issues.length > 0) return { status: "unreconciled", statement, issues };

  // The ONE place a Reconciled<ParsedCisStatement> is minted.
  return {
    status: "reconciled",
    statement: statement as Reconciled<ParsedCisStatement>,
    issues: [],
  };
}

function taxYearStart(date: string): number {
  const year = Number(date.slice(0, 4));
  return date.slice(5) >= "04-06" ? year : year - 1;
}
