import { z } from "zod";
import { isIsoDate } from "./protocol";
import type { ParsedBankStatement } from "./types";

export const BANK_SOURCE_VALIDATOR_VERSION = "2026-11-03.1";
export const MAX_BANK_SOURCE_ROWS = 10_000;

const pence = z.number().refine(Number.isSafeInteger);
const date = z.string().refine(isIsoDate);
const storedBankSchema = z.object({
  statementCurrency: z.literal("GBP").optional(),
  accountLabel: z.string().nullable(),
  accountNumberLast4: z.string().nullable(),
  periodStart: date,
  periodEnd: date,
  openingBalancePence: pence.nullable(),
  closingBalancePence: pence.nullable(),
  unreadable: z.array(z.object({ where: z.string(), reason: z.string() })),
  transactions: z.array(
    z
      .object({
        date,
        description: z.string().trim().min(1),
        moneyInPence: pence.refine((n) => n >= 0).nullable(),
        moneyOutPence: pence.refine((n) => n >= 0).nullable(),
        runningBalancePence: pence,
      })
      .refine(
        (row) => (row.moneyInPence === null) !== (row.moneyOutPence === null),
      ),
  ),
});

export type RunningBalanceAssessment =
  | {
      kind: "candidate";
      order: "forward" | "reverse";
      rowCount: number;
      checkedEdges: number;
      earliestRowIndex: number;
    }
  | {
      kind: "rejected";
      reason:
        | "invalid_evidence"
        | "insufficient_rows"
        | "resource_limit"
        | "full_reconciliation_required"
        | "declared_unreadable"
        | "balance_or_date_mismatch"
        | "ambiguous_order";
    };

/** Checks internal edges only. A candidate still requires independent PDF evidence. */
export function assessRunningBalance(
  statement: ParsedBankStatement,
): RunningBalanceAssessment {
  const parsed = storedBankSchema.safeParse(statement);
  if (!parsed.success) return { kind: "rejected", reason: "invalid_evidence" };
  const s = parsed.data;
  if (s.transactions.length < 2)
    return { kind: "rejected", reason: "insufficient_rows" };
  if (s.transactions.length > MAX_BANK_SOURCE_ROWS)
    return { kind: "rejected", reason: "resource_limit" };
  if (s.openingBalancePence !== null && s.closingBalancePence !== null)
    return { kind: "rejected", reason: "full_reconciliation_required" };
  if (s.unreadable.length)
    return { kind: "rejected", reason: "declared_unreadable" };
  if (s.periodStart > s.periodEnd)
    return { kind: "rejected", reason: "balance_or_date_mismatch" };

  const valid: ("forward" | "reverse")[] = [];
  for (const order of ["forward", "reverse"] as const) {
    const rows =
      order === "forward" ? s.transactions : [...s.transactions].reverse();
    let matches = true;
    for (const [index, row] of rows.entries()) {
      if (row.date < s.periodStart || row.date > s.periodEnd) {
        matches = false;
        break;
      }
      const previous = rows[index - 1];
      // BigInt prevents a near-safe-integer intermediate sum from rounding into
      // agreement. Every stored input must itself be a safe integer.
      const movement =
        BigInt(row.moneyInPence ?? 0) - BigInt(row.moneyOutPence ?? 0);
      const before = previous?.runningBalancePence ?? s.openingBalancePence;
      if (
        (previous && previous.date > row.date) ||
        (before !== null &&
          BigInt(before) + movement !== BigInt(row.runningBalancePence))
      ) {
        matches = false;
        break;
      }
    }
    if (
      s.closingBalancePence !== null &&
      rows[rows.length - 1].runningBalancePence !== s.closingBalancePence
    )
      matches = false;
    if (matches) valid.push(order);
  }
  if (valid.length !== 1)
    return {
      kind: "rejected",
      reason: valid.length ? "ambiguous_order" : "balance_or_date_mismatch",
    };
  return {
    kind: "candidate",
    order: valid[0],
    rowCount: s.transactions.length,
    checkedEdges: s.transactions.length - 1,
    earliestRowIndex: valid[0] === "forward" ? 0 : s.transactions.length - 1,
  };
}
