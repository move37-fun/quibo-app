/**
 * CIS payment-and-deduction statement transcription and its reconciliation gate.
 *
 * A contractor must give a CIS subcontractor one of these for every tax month
 * they were paid in. Unlike a bank statement it has NO running balance, so the
 * balance gate in bank-statement.ts does not apply. What it does have is two
 * arithmetic identities printed on its own face, and those are what we check.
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
 * The only deduction rates a CIS statement can legitimately print: the
 * registered rate, and the higher rate for a subcontractor the contractor could
 * not verify against HMRC's records.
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
  "amountLiableToDeduction": string | null,
  "deductionRate": string | null,
  "amountDeducted": string | null,
  "unreadable": [ { "where": string, "reason": string } ]
}`;

/**
 * Rules specific to a CIS statement.
 *
 * The identity-field prohibition is deliberate and load-bearing. Every field
 * named in the shape above is a field transmitted to a third-party model, and a
 * tax identifier is a materially larger disclosure than a payment figure. We
 * already hold the subbie's UTR and NI from the upload form as pgcrypto
 * ciphertext, so re-deriving them from the document buys nothing (UK GDPR
 * Art. 5(1)(c) — collect only what is needed).
 */
const CIS_RULES = `CIS statement rules:
- Every figure on this document excludes VAT. Transcribe them as printed; do not add or remove VAT.
- "employerRef" is the CONTRACTOR's PAYE employer reference, if printed.
- If the statement prints a materials figure of zero, or shows no materials line at all, write "0.00" for "costOfMaterials". If you cannot tell which, set it to null and record it in "unreadable".
- Write "deductionRate" as the percentage printed on the statement, e.g. "20" or "20%".
- DO NOT transcribe the subcontractor's Unique Taxpayer Reference, National Insurance number, verification number, name or address. Leave them out entirely — they are not wanted in your answer.`;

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
  amountLiableToDeduction: z.string().nullish(),
  deductionRate: z.string().nullish(),
  amountDeducted: z.string().nullish(),
  // Required for the same fail-closed reason as the bank schema: an absent key
  // cannot be told apart from a forgotten one.
  unreadable: unreadableSchema,
});

/**
 * Parse an optional CIS money field.
 *
 * Every figure on a CIS statement is a payment or a deduction, so none may be
 * negative — a signed value means a misread, not a credit. Malformed is an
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
      liablePence: liable.value,
      deductedPence: deducted.value,
      deductionRateBasisPoints: rateBasisPoints,
      unreadable: toUnreadableNotes(body.unreadable),
    },
  };
}

/* ──────────────────────────── the reconciliation gate ──────────────────────────── */

/**
 * Prove a CIS statement is internally consistent.
 *
 * Two independent identities, both printed on the document:
 *
 *   1. amountLiableToDeduction === grossAmountPaid − costOfMaterials
 *        Pure subtraction, so checked EXACTLY with no tolerance.
 *
 *   2. amountDeducted === amountLiableToDeduction × deductionRate
 *        Allowed ±1p for the rounding-convention reasons documented on
 *        DEDUCTION_ROUNDING_ALLOWANCE_PENCE.
 *
 * Identity 2 only runs once the printed rate is known to be a real CIS rate —
 * checking a deduction against an implausible rate tells you nothing, and it is
 * also what keeps the arithmetic in safe integers (see the note at the call).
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
  const liable = statement.liablePence;
  const deducted = statement.deductedPence;
  const rate = statement.deductionRateBasisPoints;

  // Without all five there is no identity to check. Reported and returned rather
  // than half-checked, so a partially-read statement never looks reconciled.
  if (
    gross === null ||
    materials === null ||
    liable === null ||
    deducted === null ||
    rate === null
  ) {
    issues.push({
      code: "missing_figures",
      detail:
        "the statement did not yield all of gross paid, materials, amount liable, rate and amount deducted",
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
    const expectedLiable = gross - materials;
    const liableDrift = liable - expectedLiable;
    if (liableDrift !== 0) {
      issues.push({
        code: "liable_mismatch",
        detail: `the printed amount liable to deduction is ${formatPence(
          Math.abs(liableDrift),
        )} ${liableDrift > 0 ? "more" : "less"} than the gross payment less materials`,
        discrepancyPence: liableDrift,
      });
    }
  }

  if (!PERMITTED_RATES_BASIS_POINTS.includes(rate)) {
    issues.push({
      code: "implausible_rate",
      detail: `the printed deduction rate of ${
        rate / 100
      }% is neither the registered nor the unverified CIS rate`,
      discrepancyPence: null,
    });
  } else {
    // The rate is 2000 or 3000 basis points here, so `rate / 100` is a small
    // whole number and `liable × percent` stays inside the safe-integer range
    // even at the parser's maximum amount — which `liable × rate` would not.
    // The single division that follows is the only non-integer step, and it is
    // rounded immediately, well inside the 1p allowance.
    const percent = rate / 100;
    const expectedDeducted = Math.round((liable * percent) / 100);
    const deductionDrift = deducted - expectedDeducted;

    if (Math.abs(deductionDrift) > DEDUCTION_ROUNDING_ALLOWANCE_PENCE) {
      issues.push({
        code: "deduction_mismatch",
        detail: `the printed deduction is ${formatPence(
          Math.abs(deductionDrift),
        )} ${
          deductionDrift > 0 ? "more" : "less"
        } than ${percent}% of the amount liable — a digit was probably misread`,
        discrepancyPence: deductionDrift,
      });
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
