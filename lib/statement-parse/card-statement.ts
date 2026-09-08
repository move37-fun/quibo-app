/**
 * The credit-card document family: prompt, validation, and the identity gate.
 *
 * The THIRD family, after bank and CIS. It exists as its own module rather than
 * an option on the bank parser because the arithmetic identity is INVERTED — see
 * the warning on `ParsedCardTransaction`.
 *
 * Aaron's ruling of 2026-09-04 is what makes this family necessary at all:
 * "we need to take them from the transactions on the credit card statement."
 *
 * Same three-part shape as bank-statement.ts, in the same order:
 *   1. `buildCardStatementPrompt` — what we ask the model for.
 *   2. `parseCardStatementResponse` — strict validation of what comes back,
 *      including the REFUSAL when the model reports a different document kind.
 *   3. `reconcileCardStatement` / `reconcileCardBatch` — the independent proof.
 */
import { z } from "zod";
import { formatPence, type Pence, parseAmountToPence, sumPence } from "./money";
import {
  buildPrompt,
  describeSchemaError,
  extractJsonObject,
  isIsoDate,
  isoDateToUtcDays,
  toUnreadableNotes,
  unreadableSchema,
} from "./protocol";
import type {
  CardBatchReconCode,
  CardBatchReconOutcome,
  CardReconCode,
  ParsedCardStatement,
  ParsedCardTransaction,
  ParseResult,
  Reconciled,
  ReconIssue,
  ReconOutcome,
} from "./types";

/* ────────────────────────────────── prompt ────────────────────────────────── */

const CARD_SHAPE = `{
  "documentKind": "credit_card_statement" | "bank_statement" | "other",
  "cardLabel": string | null,
  "periodStart": "YYYY-MM-DD" | null,
  "periodEnd": "YYYY-MM-DD" | null,
  "previousBalance": string | null,
  "newBalance": string | null,
  "transactions": [
    { "date": "YYYY-MM-DD", "description": string, "purchase": string | null, "paymentOrCredit": string | null }
  ],
  "unreadable": [{ "where": string, "reason": string }]
}`;

/**
 * Rules specific to a credit-card statement.
 *
 * Two things earn their own paragraph. The purchase-vs-posting-date rule exists
 * because a card statement — unlike a bank one — routinely prints both dates for
 * the same line, and the wrong one shifts a purchase into the wrong tax month.
 * The single-column "CR" rule exists because UK card statements vary more in
 * layout than current accounts: many print one amount column with credits
 * marked "CR" rather than two labelled columns, and a model left to infer
 * direction from a number's sign will guess — which is the inversion arriving
 * one line at a time (see the warning on `ParsedCardTransaction` in types.ts).
 */
const CARD_RULES = `Credit card specific rules:
- "documentKind": say what this document actually is. If it is not a credit card statement, set it accordingly and return an empty "transactions" array. Do not try to transcribe it as one.
- "date" is the PURCHASE or TRANSACTION date printed for that line, NOT the posting date. Many statements print both; use the purchase date. If only a posting date is printed for a line, record that line in "unreadable" instead.
- "purchase" is a purchase, charge, fee or interest — anything that INCREASES the amount owed.
- "paymentOrCredit" is a payment, refund or credit — anything that REDUCES the amount owed. Statements often mark these "CR".
- Exactly one of "purchase" and "paymentOrCredit" per line. Never both, never neither.
- Some statements print a single amount column with credits marked "CR" rather than two columns. Use the "CR" marker to decide which field a line belongs in. If a line's direction is not marked and not otherwise clear, record it in "unreadable" rather than choosing.
- "previousBalance" is the balance brought forward; "newBalance" is the balance carried forward.`;

/** The prompt for one credit-card statement image or PDF page. */
export function buildCardStatementPrompt(): string {
  return buildPrompt({
    role: "You are transcribing a UK CREDIT CARD statement. Record only what is printed on the document.",
    shape: CARD_SHAPE,
    specificRules: CARD_RULES,
  });
}

/* ─────────────────────────────── response parse ─────────────────────────────── */

/**
 * Exported so lib/statement-parse/response-schema.ts can derive the structured-output
 * JSON schema from it rather than hand-mirroring it, exactly as the bank and CIS
 * schemas are — amounts are `z.string()` here too, so no separate document can
 * disagree about the exact-integer-pence contract.
 *
 * `documentKind` is the identity check: REQUIRED, not defaulted, because the
 * customer's drop zone tells us which family to expect and a value other than
 * "credit_card_statement" means that expectation was wrong — see the refusal
 * in `parseCardStatementResponse` below.
 */
export const cardResponseSchema = z.object({
  documentKind: z.enum(["credit_card_statement", "bank_statement", "other"]),
  cardLabel: z.string().nullable(),
  periodStart: z.string().nullable(),
  periodEnd: z.string().nullable(),
  previousBalance: z.string().nullable(),
  newBalance: z.string().nullable(),
  transactions: z.array(
    z.object({
      date: z.string(),
      description: z.string(),
      purchase: z.string().nullish(),
      paymentOrCredit: z.string().nullish(),
    }),
  ),
  unreadable: unreadableSchema,
});

/**
 * Parse an optional amount field.
 *
 * Mirrors `optionalAmount` in bank-statement.ts. Absent, null or blank means
 * "not printed" and yields null; present but malformed is an ERROR, never a
 * silent null, because a figure we cannot parse is a figure we misread and
 * dropping it would quietly unbalance the statement.
 */
function optionalAmount(
  raw: string | null | undefined,
  field: string,
): { ok: true; value: Pence | null } | { ok: false; error: string } {
  if (raw === null || raw === undefined || raw.trim() === "") {
    return { ok: true, value: null };
  }

  const pence = parseAmountToPence(raw);
  if (pence === null)
    return { ok: false, error: `${field} was not a valid amount` };
  return { ok: true, value: pence };
}

/** Validate an optional ISO date field the same way. */
function optionalIsoDate(
  raw: string | null | undefined,
  field: string,
): { ok: true; value: string | null } | { ok: false; error: string } {
  if (raw === null || raw === undefined || raw.trim() === "") {
    return { ok: true, value: null };
  }

  const value = raw.trim();
  if (!isIsoDate(value))
    return { ok: false, error: `${field} was not a YYYY-MM-DD date` };
  return { ok: true, value };
}

/**
 * Validate and convert a raw model response into a `ParsedCardStatement`.
 *
 * Fails closed on anything unexpected: a wrong shape, an unparseable amount, a
 * line carrying both directions or neither, or a document the model itself
 * says is not a credit-card statement. Nothing is repaired or defaulted — a
 * response we cannot read exactly is a response we do not use.
 */
export function parseCardStatementResponse(
  raw: string,
): ParseResult<ParsedCardStatement> {
  const extracted = extractJsonObject(raw);
  if (!extracted.ok) return extracted;

  const validated = cardResponseSchema.safeParse(extracted.value);
  if (!validated.success) {
    return { ok: false, error: describeSchemaError(validated.error) };
  }
  const body = validated.data;

  // A card statement parsed as a bank statement (or the reverse) is how the wrong
  // arithmetic identity gets applied to a document, so a disagreement between the
  // drop zone the customer used and what the model actually read is a REFUSAL.
  // Never a silent re-route.
  if (body.documentKind !== "credit_card_statement") {
    return {
      ok: false,
      error: `source_mismatch: the model read this as "${body.documentKind}", not a credit card statement`,
    };
  }

  const periodStart = optionalIsoDate(body.periodStart, "periodStart");
  if (!periodStart.ok) return { ok: false, error: periodStart.error };
  const periodEnd = optionalIsoDate(body.periodEnd, "periodEnd");
  if (!periodEnd.ok) return { ok: false, error: periodEnd.error };

  const previous = optionalAmount(body.previousBalance, "previousBalance");
  if (!previous.ok) return { ok: false, error: previous.error };
  const next = optionalAmount(body.newBalance, "newBalance");
  if (!next.ok) return { ok: false, error: next.error };

  const transactions: ParsedCardTransaction[] = [];
  for (const [index, line] of body.transactions.entries()) {
    const where = `transactions[${index}]`;

    if (!isIsoDate(line.date.trim())) {
      return { ok: false, error: `${where}.date was not a YYYY-MM-DD date` };
    }

    const purchase = optionalAmount(line.purchase, `${where}.purchase`);
    if (!purchase.ok) return { ok: false, error: purchase.error };
    const paymentOrCredit = optionalAmount(
      line.paymentOrCredit,
      `${where}.paymentOrCredit`,
    );
    if (!paymentOrCredit.ok) return { ok: false, error: paymentOrCredit.error };

    // Exactly one direction per line, exactly as the bank parser enforces for
    // moneyIn/moneyOut. Both set means the model was confused about the
    // columns; neither means it emitted a line with no figure. Either way the
    // transcription is unusable, and both would corrupt the gate's sums.
    if (purchase.value !== null && paymentOrCredit.value !== null) {
      return {
        ok: false,
        error: `${where} had both purchase and paymentOrCredit; a statement line is one or the other`,
      };
    }
    if (purchase.value === null && paymentOrCredit.value === null) {
      return {
        ok: false,
        error: `${where} had neither purchase nor paymentOrCredit`,
      };
    }

    // Direction is carried by the field (or the printed "CR" marker), so a
    // signed figure means the model fell back on a sign convention despite
    // being told not to.
    const amount = (purchase.value ?? paymentOrCredit.value) as Pence;
    if (amount < 0) {
      return {
        ok: false,
        error: `${where} had a negative amount; direction is carried by the field, not a sign`,
      };
    }

    transactions.push({
      date: line.date.trim(),
      description: line.description,
      purchasePence: purchase.value,
      paymentOrCreditPence: paymentOrCredit.value,
    });
  }

  return {
    ok: true,
    value: {
      cardLabel: body.cardLabel?.trim() || null,
      periodStart: periodStart.value,
      periodEnd: periodEnd.value,
      previousBalancePence: previous.value,
      newBalancePence: next.value,
      transactions,
      unreadable: toUnreadableNotes(body.unreadable),
    },
  };
}

/**
 * Prove a card statement against the identity printed on its face:
 *
 *   previous balance + purchases and charges − payments and credits = new balance
 *
 * NO SLACK. The 1p allowance on the CIS deduction identity is specific to a rate
 * computation and has no analogue here — this is pure addition over printed
 * figures, exactly like the bank gate.
 *
 * A declared `unreadable` entry fails the gate EVEN IF the sums close. If the
 * model told us it could not read a line and the arithmetic still balances, it
 * absorbed that line somewhere — a silent, self-consistent error, which is worse
 * than an open mismatch.
 */
export function reconcileCardStatement(
  statement: ParsedCardStatement,
): ReconOutcome<ParsedCardStatement, CardReconCode> {
  const issues: ReconIssue<CardReconCode>[] = [];

  if (statement.unreadable.length > 0) {
    issues.push({
      code: "declared_unreadable",
      detail: `the model reported ${statement.unreadable.length} place(s) it could not read, so lines may be missing`,
      discrepancyPence: null,
    });
  }

  const previous = statement.previousBalancePence;
  const next = statement.newBalancePence;

  if (previous === null || next === null) {
    // Distinct from a mismatch on purpose: a photo of a middle page is a
    // user-side problem with a different remedy (ask for the full statement),
    // not a sign the model got anything wrong.
    issues.push({
      code: "missing_balances",
      detail:
        "the statement did not show both a previous and a new balance, so it cannot be reconciled",
      discrepancyPence: null,
    });
  } else {
    const purchases = sumPence(
      statement.transactions.map((line) => line.purchasePence ?? 0),
    );
    const payments = sumPence(
      statement.transactions.map((line) => line.paymentOrCreditPence ?? 0),
    );
    // Purchases ADD to what is owed and payments SUBTRACT — the opposite of the
    // bank identity. Getting this the wrong way round still closes for some
    // inputs, which is why there is a test dedicated to the inverted case.
    const expected = previous + purchases - payments;
    const discrepancy = next - expected;

    if (discrepancy !== 0) {
      issues.push({
        code: "balance_mismatch",
        detail: `the transcribed lines do not account for the balance movement: the printed new balance is ${formatPence(
          next,
        )} but the lines give ${formatPence(expected)}`,
        discrepancyPence: discrepancy,
      });
    }
  }

  if (issues.length > 0) return { status: "unreconciled", statement, issues };

  // The ONE place a Reconciled<ParsedCardStatement> is minted. The brand carries
  // no runtime data, so this cast is the mechanism by which downstream steps can
  // demand a gated statement and be unable to receive an ungated one.
  return {
    status: "reconciled",
    statement: statement as Reconciled<ParsedCardStatement>,
    issues: [],
  };
}

/**
 * Prove a CHAIN of card statements joins into one continuous run.
 *
 * Mirrors `reconcileBankBatch` (lib/statement-parse/bank-statement.ts) exactly:
 * gate every member first, order by period, then walk adjacent pairs checking
 * the balance join and the calendar join. The two checks are complementary,
 * not redundant — the same argument as the bank batch gate:
 *   - the BALANCE join catches a missing month that had transactions;
 *   - the CALENDAR join catches a missing month whose transactions happened to
 *     net to zero, where the balances would still line up regardless.
 *
 * ⚠️ ONE CARD, ONE CHAIN. This function must never be handed statements from two
 * different cards, and never a mix of families: joining one card's new balance to
 * another card's previous balance is meaningless arithmetic that can coincidentally
 * pass. Callers group before calling — see `assessBatchForGrouping`.
 */
export function reconcileCardBatch(
  statements: readonly ParsedCardStatement[],
): CardBatchReconOutcome {
  const issues: ReconIssue<CardBatchReconCode>[] = [];

  if (statements.length === 0) {
    return {
      status: "unreconciled",
      statements,
      issues: [
        {
          // `empty_chain`, deliberately not `empty_batch` — a batch may legitimately
          // hold zero card statements (a subbie may send only bank statements), but
          // a non-empty chain must still join end to end. See the comment on
          // `CardBatchReconCode` in types.ts.
          code: "empty_chain",
          detail: "there were no statements to reconcile",
          discrepancyPence: null,
        },
      ],
    };
  }

  // A chain cannot be more trustworthy than its members, so every statement
  // clears its own gate first.
  const reconciled: Reconciled<ParsedCardStatement>[] = [];
  for (const [index, statement] of statements.entries()) {
    const outcome = reconcileCardStatement(statement);
    if (outcome.status === "unreconciled") {
      issues.push({
        code: "statement_unreconciled",
        detail: `statement ${index + 1} did not reconcile (${outcome.issues
          .map((issue) => issue.code)
          .join(", ")})`,
        discrepancyPence: null,
      });
      continue;
    }
    reconciled.push(outcome.statement);
  }

  if (issues.length > 0) return { status: "unreconciled", statements, issues };

  // Period dates are what order the run; without them there is no chain to walk.
  const dated: {
    statement: Reconciled<ParsedCardStatement>;
    start: number;
    end: number;
    previous: number;
    next: number;
  }[] = [];

  for (const statement of reconciled) {
    if (statement.periodStart === null || statement.periodEnd === null) {
      issues.push({
        code: "missing_period",
        detail:
          "a statement did not show its period dates, so the chain cannot be put in order",
        discrepancyPence: null,
      });
      continue;
    }
    // Unreachable in practice: every statement here cleared the member gate,
    // which fails `missing_balances` when either balance is absent. Narrowed
    // rather than asserted so the chain walk below cannot skip a pair silently.
    if (
      statement.previousBalancePence === null ||
      statement.newBalancePence === null
    ) {
      issues.push({
        code: "statement_unreconciled",
        detail: "a statement reached the chain check without both balances",
        discrepancyPence: null,
      });
      continue;
    }

    dated.push({
      statement,
      start: isoDateToUtcDays(statement.periodStart),
      end: isoDateToUtcDays(statement.periodEnd),
      previous: statement.previousBalancePence,
      next: statement.newBalancePence,
    });
  }

  if (issues.length > 0) return { status: "unreconciled", statements, issues };

  dated.sort((a, b) => a.start - b.start);

  for (let index = 0; index < dated.length - 1; index += 1) {
    const current = dated[index];
    const next = dated[index + 1];

    if (current.next !== next.previous) {
      issues.push({
        code: "chain_break",
        detail: `statement ${index + 1}'s new balance is not statement ${
          index + 2
        }'s previous balance — a statement is missing between them, or one was misread`,
        discrepancyPence: next.previous - current.next,
      });
    }

    // 1 day apart is the normal join (a period ends the 5th, the next starts the
    // 6th). 0 is tolerated because some card issuers print the new period as
    // starting on the previous closing date. Anything else is a real gap or overlap.
    const gapDays = next.start - current.end;
    if (gapDays > 1) {
      issues.push({
        code: "period_gap",
        detail: `${gapDays - 1} day(s) between statement ${index + 1} and ${
          index + 2
        } are not covered by any statement`,
        discrepancyPence: null,
      });
    } else if (gapDays < 0) {
      issues.push({
        code: "period_overlap",
        detail: `statement ${index + 2} starts before statement ${
          index + 1
        } ends, so some purchases may be counted twice`,
        discrepancyPence: null,
      });
    }
  }

  if (issues.length > 0) return { status: "unreconciled", statements, issues };

  return {
    status: "reconciled",
    statements: dated.map((entry) => entry.statement),
    issues: [],
  };
}
