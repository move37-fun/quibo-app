/**
 * Proves the generated specimen statements would actually survive the pipeline —
 * against the REAL reconcile functions, not the generator's own arithmetic.
 *
 * The generator self-checks its sums, but a self-check only proves it agrees with
 * itself. This runs `reconcileBankStatement` (zero tolerance) and
 * `reconcileBankBatch` (chain + calendar) over the expected parse, so a rule the
 * generator misread — the 0-or-1-day gap allowance, say — fails here rather than
 * silently on production as an `unreconciled` batch with no visible error.
 *
 * Reads expected.json from the generator's output directory, so it verifies the
 * files that actually exist rather than a copy of the data.
 */

import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { groupMoneyOut } from "@/lib/expense-categorise/merchant";
import {
  reconcileBankBatch,
  reconcileBankStatement,
} from "@/lib/statement-parse/bank-statement";
import type { ParsedBankStatement } from "@/lib/statement-parse/types";

const OUT_DIR =
  process.env.STATEMENTS_DIR ??
  join(homedir(), "Downloads", "quibo-rehearsal-statements");

type ExpectedStatement = Pick<
  ParsedBankStatement,
  | "periodStart"
  | "periodEnd"
  | "openingBalancePence"
  | "closingBalancePence"
  | "transactions"
  | "unreadable"
>;

const expected: ExpectedStatement[] = JSON.parse(
  readFileSync(join(OUT_DIR, "expected.json"), "utf8"),
);

/** The two fields the generator omits because no reconcile rule reads them. */
const asStatement = (s: ExpectedStatement): ParsedBankStatement => ({
  accountLabel: "R J TESTWORTH T/A TESTWORTH PLUMBING",
  accountNumberLast4: "4417",
  ...s,
});

describe("specimen statements — per-statement reconciliation", () => {
  it("generated twelve statements covering 2025/26", () => {
    expect(expected).toHaveLength(12);
    expect(expected[0].periodStart).toBe("2025-04-06");
    expect(expected.at(-1)?.periodEnd).toBe("2026-04-05");
  });

  it.each(expected.map((s, i) => [i + 1, s] as const))(
    "statement %i reconciles at zero tolerance",
    (_index, statement) => {
      const outcome = reconcileBankStatement(asStatement(statement));
      // Print the issues rather than a bare boolean — a failure here needs to say
      // which rule broke, not just that one did.
      expect(
        outcome.status === "unreconciled" ? outcome.issues : "reconciled",
      ).toBe("reconciled");
    },
  );
});

describe("specimen statements — the batch", () => {
  it("chains with no gap, overlap or balance break", () => {
    const outcome = reconcileBankBatch(expected.map(asStatement));
    expect(
      outcome.status === "unreconciled" ? outcome.issues : "reconciled",
    ).toBe("reconciled");
  });

  it("a NON-contiguous subset is correctly refused", () => {
    // The trap worth proving, because it is the one a tester falls into: dropping
    // a middle statement leaves each file individually valid, so only the batch
    // check catches it. If this ever passed, the fixture set would be useless as
    // a test of the chain.
    const holed = [expected[0], expected[1], expected[3]].map(asStatement);
    const outcome = reconcileBankBatch(holed);
    expect(outcome.status).toBe("unreconciled");
    if (outcome.status === "unreconciled") {
      expect(outcome.issues.map((i) => i.code)).toContain("chain_break");
    }
  });
});

describe("specimen statements — what categorise will be given", () => {
  const groups = groupMoneyOut(
    expected.map(asStatement) as never, // grouping reads only transactions
  );
  const total = (key: string) =>
    groups.find((g) => g.merchantKey.includes(key))?.totalPence ?? 0;

  it("collapses repeated narratives into one merchant each", () => {
    // 12 months of the same six narratives plus four one-off merchants. If
    // normaliseNarrative stopped stripping dates or card prefixes this would
    // balloon and every merchant would be asked about separately.
    expect(groups.length).toBeLessThanOrEqual(12);
    expect(groups.length).toBeGreaterThanOrEqual(8);
  });

  it("puts one merchant over the £5,000 single-claim threshold", () => {
    // config/second-check.ts maxSingleClaimPence — the flag this set exists to fire.
    expect(total("travis perkins")).toBeGreaterThan(500_000);
  });

  it("carries the never-allowable narratives the categoriser must exclude", () => {
    expect(total("owner drawings")).toBeGreaterThan(0);
    expect(total("parking fine")).toBeGreaterThan(0);
    expect(total("hmrc self assessment")).toBeGreaterThan(0);
  });
});
