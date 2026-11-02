/**
 * Bank-statement transcription and the balance reconciliation gate.
 *
 * Three things live here, in the order they run:
 *   1. `buildBankStatementPrompt` — what we ask the model for.
 *   2. `parseBankStatementResponse` — strict validation of what comes back.
 *   3. `reconcileBankStatement` / `reconcileBankBatch` — the independent proof
 *      that the transcription is arithmetically complete.
 *
 * The gate is what makes the output trustworthy; the prompt only reduces how
 * often the gate has to fire. Read the note on RECONCILIATION_LEAK_MARKERS in
 * protocol.ts before editing any prompt text — the model is deliberately never
 * told the rule it is being checked against.
 *
 * Pure: no network, no secrets. The transport that attaches the actual PDF or
 * photo and calls a model is a separate module (a later PR).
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
  BankReconCode,
  BatchReconCode,
  BatchReconOutcome,
  ParsedBankStatement,
  ParsedBankTransaction,
  ParseResult,
  Reconciled,
  ReconIssue,
  ReconOutcome,
} from "./types";

/* ────────────────────────────────── prompt ────────────────────────────────── */

const BANK_SHAPE = `{
  "documentKind": "bank_statement" | "credit_card_statement" | "other" | null,
  "statementCurrency": "GBP" | "other" | "mixed" | null,
  "accountLabel": string | null,
  "accountNumberLast4": string | null,
  "periodStart": "YYYY-MM-DD" | null,
  "periodEnd": "YYYY-MM-DD" | null,
  "openingBalance": string | null,
  "closingBalance": string | null,
  "transactions": [
    { "date": "YYYY-MM-DD", "description": string, "moneyIn": string | null, "moneyOut": string | null, "runningBalance": string | null }
  ],
  "unreadable": [ { "where": string, "reason": string } ]
}`;

/**
 * Rules specific to a bank statement.
 *
 * The money-in / money-out split is the important one. A UK statement prints two
 * labelled columns, so mirroring the document removes any need for the model to
 * pick a sign convention — the failure mode already recorded on
 * `BankTransaction` in lib/bank-feed/types.ts, where a copied Plaid payload
 * would have flipped every expense on a tax return.
 *
 * Overdrawn balances are legitimate in statement-level and per-row balances,
 * so preserve their printed sign while keeping payment direction in its own
 * labelled money-in / money-out field.
 *
 * "documentKind" is OPTIONAL here, unlike the card family's own required field
 * (card-statement.ts) — see the asymmetric-tolerance comment on the schema field
 * and on the refusal check in parseBankStatementResponse below for why.
 */
const BANK_RULES = `Bank statement rules:
- Read every page of the statement, including continuation pages without repeated column headers. Keep reading until the printed statement ends; do not stop after the first page or a partial page.
- Report the currency used by the statement's transaction and balance columns. Use "GBP" only when all returned figures are pounds sterling. Use "other" for a single non-GBP currency, "mixed" when the document combines currencies, and null when the currency cannot be identified. Do not transcribe non-GBP amounts as pounds. For a mixed-currency document, do not combine its sections into one transaction list.
- The unreadable array is only for transaction-table payment rows whose date, direction, or amount cannot be read. Do not report redacted identity or account fields as unreadable; leave unavailable optional identity fields null.
- The transaction list is the posted account ledger. Do not treat separate Reverted, pending, declined, or cancelled lists as posted account transactions; include a row only when it appears in the main transaction table.
- Copy description from the printed narrative or payment-details column, including its continuation/reference lines. Do not prepend or append a separate Type column or payment-method code to that description. Preserve those words when they are part of the narrative itself; never strip merchant-name words merely because they resemble a transaction type.
- Every transaction line is money in OR money out, never both. Put the figure in the field matching the column it is printed in and set the other field to null. Never use a minus sign to show money out.
- Decide payment direction only from the printed IN or OUT column. A description such as 'refund' does not determine direction; a refund-labelled payment may be in OUT. Use any printed running balances to resolve column alignment. If the column is unclear, report the row in unreadable. Never change a printed figure or omit a payment.
- A balance-only row at the start or end of the transaction table shows a running balance but no figure in either payment column. It is the exception to the printed-line rule above, even if it has a date or uses different wording. Put its printed figure in openingBalance or closingBalance and omit the row from transactions. Examples include "Opening balance", "Closing balance", "BALANCE BROUGHT FORWARD" and "BALANCE CARRIED FORWARD". Include every actual payment line, even if its description mentions a balance. If a row is ambiguous, mark it unreadable rather than omitting it.
- When each payment row has a printed running balance, include that exact figure in its runningBalance field; set it to null only when that row has no printed running balance. Keep transaction rows in the order they appear in the statement. A statement-level account balance may be closingBalance only when the document identifies it as the balance at the end of this statement period. If the first transaction is on the period start date and its printed running figure is the displayed balance for that date, set openingBalance to null; that displayed figure already includes the transaction. Do not calculate openingBalance or closingBalance.
- Only balance fields ("openingBalance", "closingBalance", and "runningBalance") may be negative. Preserve the printed polarity: a trailing '-' means negative and a trailing '+' means positive. For example, transcribe "£67.39-" as "(67.39)" and "£2.61+" as "2.61". Apply equivalent printed CR/DR markers according to their meaning. Do not omit a printed negative sign.
- If the opening or closing balance is not printed on the document, set that field to null rather than supplying a figure that is not printed.
- Record the account number as its last four digits only. Never write the full account number or the sort code.
- "documentKind": if you can tell what this document actually is, say so: "bank_statement" for a current/savings account statement, "credit_card_statement" for a credit card statement, or "other" for anything else. If you are not sure, leave this field out rather than guessing.`;

/** The instruction sent alongside the statement file. */
export function buildBankStatementPrompt(): string {
  return buildPrompt({
    role: "You are transcribing one UK bank statement. Record only what is printed on it.",
    shape: BANK_SHAPE,
    specificRules: BANK_RULES,
  });
}

/* ─────────────────────────────── response parse ─────────────────────────────── */

/**
 * Exported so lib/statement-parse/response-schema.ts can derive the structured-output
 * JSON schema from it rather than hand-mirroring it. Deriving is what makes "amounts
 * are strings" structural: this schema already says `z.string()`, so no separate
 * document can disagree with it.
 */
export const bankResponseSchema = z.object({
  /**
   * OPTIONAL — nullish, not required. The card family's `documentKind` (see
   * card-statement.ts) is REQUIRED because that door has no live traffic to
   * protect; this one is. Requiring the field here (or refusing on its absence)
   * would be a behaviour change on a call site that is already live in
   * production, contradicting this transport's own stated rule that a refactor
   * must never change what the working path sends or accepts. So a model that
   * omits the field — exactly like every response before this field existed —
   * still parses; only a response that POSITIVELY reports a different kind is
   * refused. See the check in parseBankStatementResponse below.
   */
  documentKind: z
    .enum(["bank_statement", "credit_card_statement", "other"])
    .nullish(),
  // Required so a non-GBP balance cannot pass the GBP arithmetic gate and be
  // recorded as pounds. Only GBP statements are eligible for this pipeline.
  statementCurrency: z.enum(["GBP", "other", "mixed"]).nullable(),
  accountLabel: z.string().nullish(),
  accountNumberLast4: z.string().nullish(),
  periodStart: z.string().nullish(),
  periodEnd: z.string().nullish(),
  openingBalance: z.string().nullish(),
  closingBalance: z.string().nullish(),
  transactions: z.array(
    z.object({
      date: z.string(),
      description: z.string(),
      moneyIn: z.string().nullish(),
      moneyOut: z.string().nullish(),
      runningBalance: z.string().nullish(),
    }),
  ),
  // REQUIRED, not defaulted to []. If the key is absent we cannot distinguish
  // "read everything confidently" from "forgot to report the gaps", and guessing
  // the benign reading would defeat the whole point of the escape hatch.
  unreadable: unreadableSchema,
});

/**
 * Parse an optional amount field.
 *
 * Absent, null or blank means "not printed" and yields null. Present but
 * malformed is an ERROR, never a silent null — a figure we cannot parse is a
 * figure we misread, and dropping it would quietly unbalance the statement.
 *
 * Error text names the field only. The offending value is transcribed financial
 * data and must not travel into logs or operator surfaces.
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
 * Validate and convert a raw model response into a `ParsedBankStatement`.
 *
 * Fails closed on anything unexpected: a wrong shape, an unparseable amount, a
 * line carrying both directions or neither, or a negative transaction amount.
 * Nothing is repaired or defaulted — a response we cannot read exactly is a
 * response we do not use.
 */
export function parseBankStatementResponse(
  raw: string,
): ParseResult<ParsedBankStatement> {
  const extracted = extractJsonObject(raw);
  if (!extracted.ok) return extracted;

  const validated = bankResponseSchema.safeParse(extracted.value);
  if (!validated.success) {
    return { ok: false, error: describeSchemaError(validated.error) };
  }
  const body = validated.data;

  // ASYMMETRIC TOLERANCE, DELIBERATE. Unlike the card side's `documentKind` (which
  // is REQUIRED and refuses on ANY value other than "credit_card_statement"), this
  // refuses ONLY when the model POSITIVELY reports a kind other than
  // "bank_statement" — never when it omits the field. That is what keeps this
  // check byte-identical to today's behaviour on the live bank path for every
  // response that doesn't carry an opinion on the question.
  //
  // The check exists because the drop zone, not the model's answer, is what
  // currently selects this parser (lib/bank-statements/pipeline.ts reads the
  // file's stored sourceType, never the model's response) — so a credit-card
  // statement dropped in the BANK zone had no refusal available at all: purchases
  // mapped to moneyIn and the card payment mapped to moneyOut satisfy the SAME
  // arithmetic shape as the bank identity (see the warning on
  // `ParsedCardTransaction` in types.ts), reconcile to the penny, and record every
  // material purchase as income. This is the other half of that check — the card
  // side already refuses a bank statement dropped in the CARD zone.
  if (body.documentKind != null && body.documentKind !== "bank_statement") {
    return {
      ok: false,
      error: `source_mismatch: the model read this as "${body.documentKind}", not a bank statement`,
    };
  }

  if (body.statementCurrency !== "GBP") {
    return {
      ok: false,
      error: `unsupported_currency: the statement currency is ${body.statementCurrency ?? "unknown"}, not GBP`,
    };
  }

  const periodStart = optionalIsoDate(body.periodStart, "periodStart");
  if (!periodStart.ok) return { ok: false, error: periodStart.error };
  const periodEnd = optionalIsoDate(body.periodEnd, "periodEnd");
  if (!periodEnd.ok) return { ok: false, error: periodEnd.error };

  const opening = optionalAmount(body.openingBalance, "openingBalance");
  if (!opening.ok) return { ok: false, error: opening.error };
  const closing = optionalAmount(body.closingBalance, "closingBalance");
  if (!closing.ok) return { ok: false, error: closing.error };

  const transactions: ParsedBankTransaction[] = [];
  for (const [index, line] of body.transactions.entries()) {
    const where = `transactions[${index}]`;

    if (!isIsoDate(line.date.trim())) {
      return { ok: false, error: `${where}.date was not a YYYY-MM-DD date` };
    }

    const moneyIn = optionalAmount(line.moneyIn, `${where}.moneyIn`);
    if (!moneyIn.ok) return { ok: false, error: moneyIn.error };
    const moneyOut = optionalAmount(line.moneyOut, `${where}.moneyOut`);
    if (!moneyOut.ok) return { ok: false, error: moneyOut.error };
    const runningBalance = optionalAmount(
      line.runningBalance,
      `${where}.runningBalance`,
    );
    if (!runningBalance.ok) return { ok: false, error: runningBalance.error };

    // A model may include a balance-only edge row despite the prompt's exception.
    // Accept recognised balance wording only; an unknown no-amount line stays
    // invalid so a missed payment cannot silently disappear.
    const label = line.description.trim().replace(/\s+/g, " ").toUpperCase();
    const isOpeningMarker =
      /^(?:BALANCE BROUGHT FORWARD|OPENING BALANCE|BALANCE AT (?:THE )?START(?: OF (?:THE )?PERIOD)?)$/.test(
        label,
      );
    const isClosingMarker =
      /^(?:BALANCE CARRIED FORWARD|CLOSING BALANCE|BALANCE AT (?:THE )?END(?: OF (?:THE )?PERIOD)?)$/.test(
        label,
      );
    if (isOpeningMarker || isClosingMarker) {
      if (
        moneyIn.value !== null ||
        moneyOut.value !== null ||
        (isOpeningMarker && index !== 0) ||
        (isClosingMarker && index !== body.transactions.length - 1)
      ) {
        return {
          ok: false,
          error: `${where} had a misplaced or payment-bearing balance marker`,
        };
      }
      continue;
    }

    // Exactly one direction per line. Both set means the model was confused
    // about the columns; neither means it emitted a line with no figure. Either
    // way the transcription is unusable, and both would corrupt the gate's sums.
    if (moneyIn.value !== null && moneyOut.value !== null) {
      return {
        ok: false,
        error: `${where} had both moneyIn and moneyOut; a statement line is one or the other`,
      };
    }
    if (moneyIn.value === null && moneyOut.value === null) {
      return { ok: false, error: `${where} had neither moneyIn nor moneyOut` };
    }

    // Direction is carried by the column, so a signed figure means the model
    // fell back on a sign convention despite being told not to. Rejecting it
    // here is what stops a "-50.00" in moneyIn from silently becoming a credit.
    const amount = (moneyIn.value ?? moneyOut.value) as Pence;
    if (amount < 0) {
      return {
        ok: false,
        error: `${where} had a negative amount; direction is carried by the column, not a sign`,
      };
    }

    transactions.push({
      date: line.date.trim(),
      description: line.description,
      moneyInPence: moneyIn.value,
      moneyOutPence: moneyOut.value,
      runningBalancePence: runningBalance.value,
    });
  }

  return {
    ok: true,
    value: {
      accountLabel: body.accountLabel?.trim() || null,
      accountNumberLast4: body.accountNumberLast4?.trim() || null,
      periodStart: periodStart.value,
      periodEnd: periodEnd.value,
      openingBalancePence: opening.value,
      closingBalancePence: closing.value,
      transactions,
      unreadable: toUnreadableNotes(body.unreadable),
    },
  };
}

/* ──────────────────────────── the reconciliation gate ──────────────────────────── */

/**
 * Prove the transcription accounts for the whole balance movement.
 *
 * The identity, in exact integer pence:
 *
 *     openingBalance + Σ money in − Σ money out === closingBalance
 *
 * TOLERANCE IS ZERO, deliberately. Working in pence makes the arithmetic exact,
 * so any epsilon here would exist only to swallow a real discrepancy — and a
 * small real discrepancy is exactly a small missing transaction. Strictness is
 * affordable precisely because money.ts refuses to use floats.
 *
 * A declared `unreadable` entry fails the gate EVEN IF the sums close. If the
 * model told us it could not read a line and the arithmetic still balances, it
 * absorbed that line somewhere — a silent, self-consistent error, which is worse
 * than an open mismatch.
 */
export function reconcileBankStatement(
  statement: ParsedBankStatement,
): ReconOutcome<ParsedBankStatement, BankReconCode> {
  const issues: ReconIssue<BankReconCode>[] = [];

  if (statement.unreadable.length > 0) {
    issues.push({
      code: "declared_unreadable",
      detail: `the model reported ${statement.unreadable.length} place(s) it could not read, so lines may be missing`,
      discrepancyPence: null,
    });
  }

  let opening = statement.openingBalancePence;
  const closing = statement.closingBalancePence;
  const orderedTransactions = transactionsInDateOrder(statement.transactions);
  const terminalRunningBalance =
    statement.periodEnd !== null &&
    orderedTransactions?.at(-1)?.date === statement.periodEnd &&
    orderedTransactions.at(-1)?.runningBalancePence !== null &&
    orderedTransactions.at(-1)?.runningBalancePence !== undefined;

  // Row-level balances are additional evidence, not a required field on every
  // payment. Validate each printed anchor against the transcribed movements and
  // the statement endpoints; a missing row anchor alone is not a failure.
  const runningBalanceValues = statement.transactions.map(
    (line) => line.runningBalancePence ?? null,
  );
  const runningBalanceCount = runningBalanceValues.filter(
    (value) => value !== null,
  ).length;

  if (runningBalanceCount > 0 && statement.transactions.length > 0) {
    if (closing === null && !terminalRunningBalance) {
      issues.push({
        code: "missing_balances",
        detail:
          "transaction running balances cannot anchor the statement without a printed period-end balance",
        discrepancyPence: null,
      });
    } else {
      const rowCheck = reconcileRunningBalanceRows(
        statement.transactions,
        closing,
        opening,
        statement.periodStart,
      );
      if (!rowCheck.ok) {
        issues.push({
          code: "balance_mismatch",
          detail: rowCheck.detail,
          discrepancyPence: rowCheck.discrepancyPence,
        });
      } else {
        opening = rowCheck.openingBalancePence;
      }
    }
  }

  if (opening === null || (closing === null && !terminalRunningBalance)) {
    // Distinct from a mismatch on purpose: a photo of a middle page is a
    // user-side problem with a different remedy (ask for the full page), not a
    // sign that the model got anything wrong. The two must not share a code.
    issues.push({
      code: "missing_balances",
      detail:
        "the statement did not show both an opening and a closing balance, so it cannot be reconciled",
      discrepancyPence: null,
    });
  } else if (closing !== null) {
    const moneyIn = sumPence(
      statement.transactions.map((line) => line.moneyInPence ?? 0),
    );
    const moneyOut = sumPence(
      statement.transactions.map((line) => line.moneyOutPence ?? 0),
    );
    const expected = opening + moneyIn - moneyOut;
    const discrepancy = closing - expected;

    if (discrepancy !== 0) {
      issues.push({
        code: "balance_mismatch",
        detail: `the transcribed lines do not account for the balance movement: the printed closing balance is ${formatPence(
          Math.abs(discrepancy),
        )} ${discrepancy > 0 ? "higher" : "lower"} than the lines produce`,
        discrepancyPence: discrepancy,
      });
    }
  }

  if (issues.length > 0) return { status: "unreconciled", statement, issues };

  // The ONE place a Reconciled<ParsedBankStatement> is minted. The brand carries
  // no runtime data, so this cast is the mechanism by which downstream steps can
  // demand a gated statement and be unable to receive an ungated one.
  return {
    status: "reconciled",
    statement: (opening === statement.openingBalancePence
      ? statement
      : {
          ...statement,
          openingBalancePence: opening,
        }) as Reconciled<ParsedBankStatement>,
    issues: [],
  };
}

function reconcileRunningBalanceRows(
  transactions: readonly ParsedBankTransaction[],
  closingBalancePence: Pence | null,
  printedOpeningBalancePence: Pence | null,
  periodStart: string | null,
):
  | { ok: true; openingBalancePence: Pence }
  | { ok: false; detail: string; discrepancyPence: Pence | null } {
  const ascending = transactions.every((line, index) => {
    const previous = transactions[index - 1];
    return previous === undefined || previous.date <= line.date;
  });
  const descending = transactions.every((line, index) => {
    const previous = transactions[index - 1];
    return previous === undefined || previous.date >= line.date;
  });
  if (!ascending && !descending) {
    return {
      ok: false,
      detail: "transaction rows did not retain a consistent date order",
      discrepancyPence: null,
    };
  }

  const chronologicalTransactions = ascending
    ? transactions
    : [...transactions].reverse();
  let openingBalancePence = printedOpeningBalancePence;

  const firstTransaction = chronologicalTransactions[0];
  if (
    openingBalancePence !== null &&
    periodStart !== null &&
    firstTransaction?.date === periodStart &&
    firstTransaction.runningBalancePence === openingBalancePence
  ) {
    // Some statements label the end-of-day balance on the first covered date as
    // the opening figure. When it exactly matches that day's first printed row
    // balance, use the row's movement to recover the preceding balance and let
    // every subsequent anchor and the period-end total verify it.
    openingBalancePence -=
      (firstTransaction.moneyInPence ?? 0) -
      (firstTransaction.moneyOutPence ?? 0);
  }

  if (openingBalancePence === null) {
    let movementToAnchor = 0;
    for (const line of chronologicalTransactions) {
      movementToAnchor += (line.moneyInPence ?? 0) - (line.moneyOutPence ?? 0);
      if (line.runningBalancePence != null) {
        openingBalancePence = line.runningBalancePence - movementToAnchor;
        break;
      }
    }
  }

  if (openingBalancePence === null) {
    return {
      ok: false,
      detail:
        "transaction rows did not include a usable running-balance anchor",
      discrepancyPence: null,
    };
  }

  let expectedBalance = openingBalancePence;
  for (const line of chronologicalTransactions) {
    expectedBalance += (line.moneyInPence ?? 0) - (line.moneyOutPence ?? 0);
    if (
      line.runningBalancePence != null &&
      expectedBalance !== line.runningBalancePence
    ) {
      return {
        ok: false,
        detail:
          "a printed transaction running balance does not match the transcribed lines",
        discrepancyPence: line.runningBalancePence - expectedBalance,
      };
    }
  }

  if (closingBalancePence !== null && expectedBalance !== closingBalancePence) {
    return {
      ok: false,
      detail:
        "transaction running balances and lines did not reconcile to the printed period-end balance",
      discrepancyPence: closingBalancePence - expectedBalance,
    };
  }

  return { ok: true, openingBalancePence };
}

/** Returns chronological order only when every printed row follows one direction. */
function transactionsInDateOrder(
  transactions: readonly ParsedBankTransaction[],
): readonly ParsedBankTransaction[] | null {
  const ascending = transactions.every((line, index) => {
    const previous = transactions[index - 1];
    return previous === undefined || previous.date <= line.date;
  });
  const descending = transactions.every((line, index) => {
    const previous = transactions[index - 1];
    return previous === undefined || previous.date >= line.date;
  });
  if (!ascending && !descending) return null;
  return ascending ? transactions : [...transactions].reverse();
}

/**
 * Prove each statement reconciles and that overlapping statements do not
 * double-count transactions. Compare balances only where two statement periods
 * touch; across a genuine date gap, the missing transactions make a balance join
 * meaningless. Callers derive and disclose the uncovered tax-year periods.
 */
export function reconcileBankBatch(
  statements: readonly ParsedBankStatement[],
): BatchReconOutcome {
  const issues: ReconIssue<BatchReconCode>[] = [];

  if (statements.length === 0) {
    return {
      status: "unreconciled",
      statements,
      issues: [
        {
          code: "empty_batch",
          detail: "there were no statements to reconcile",
          discrepancyPence: null,
        },
      ],
    };
  }

  // A batch cannot be more trustworthy than its members, so every statement
  // clears its own gate first.
  const reconciled: Reconciled<ParsedBankStatement>[] = [];
  for (const [index, statement] of statements.entries()) {
    const outcome = reconcileBankStatement(statement);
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
    statement: Reconciled<ParsedBankStatement>;
    start: number;
    end: number;
    opening: Pence | null;
    closing: Pence | null;
  }[] = [];

  for (const statement of reconciled) {
    if (statement.periodStart === null || statement.periodEnd === null) {
      issues.push({
        code: "missing_period",
        detail:
          "a statement did not show its period dates, so the batch cannot be put in order",
        discrepancyPence: null,
      });
      continue;
    }
    dated.push({
      statement,
      start: isoDateToUtcDays(statement.periodStart),
      end: isoDateToUtcDays(statement.periodEnd),
      opening: statement.openingBalancePence,
      closing: statement.closingBalancePence,
    });
  }

  if (issues.length > 0) return { status: "unreconciled", statements, issues };

  dated.sort((a, b) => a.start - b.start);

  for (let index = 0; index < dated.length - 1; index += 1) {
    const current = dated[index];
    const next = dated[index + 1];

    // 1 day apart is the normal join (a period ends the 5th, the next starts the
    // 6th). 0 is tolerated because some banks print the new period as starting
    // on the previous closing date. Never join balances across a larger gap.
    const gapDays = next.start - current.end;
    if (gapDays < 0) {
      issues.push({
        code: "period_overlap",
        detail: `statement ${index + 2} starts before statement ${
          index + 1
        } ends, so some lines may be counted twice`,
        discrepancyPence: null,
      });
    } else if (gapDays <= 1) {
      if (current.closing === null || next.opening === null) {
        issues.push({
          code: "statement_unreconciled",
          detail:
            "adjacent statements need printed closing and opening balances to verify the join",
          discrepancyPence: null,
        });
      } else if (current.closing !== next.opening) {
        issues.push({
          code: "chain_break",
          detail: `statement ${index + 1}'s closing balance is not statement ${
            index + 2
          }'s opening balance across an adjacent period`,
          discrepancyPence: next.opening - current.closing,
        });
      }
    }
  }

  if (issues.length > 0) return { status: "unreconciled", statements, issues };

  return {
    status: "reconciled",
    statements: dated.map((entry) => entry.statement),
    issues: [],
  };
}
