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
 * Reads the IN-REPO fixture by default so it is hermetic on a fresh checkout; point
 * STATEMENTS_DIR at a generator output directory to verify a freshly generated set
 * instead. See EXPECTED_FILE below.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { candidateLinesFromBank } from "@/lib/expense-categorise/candidate-lines";
import { groupCandidates } from "@/lib/expense-categorise/merchant";
import {
  reconcileBankBatch,
  reconcileBankStatement,
} from "@/lib/statement-parse/bank-statement";
import type {
  ParsedBankStatement,
  Reconciled,
} from "@/lib/statement-parse/types";

/**
 * Where the expected parse comes from.
 *
 * DEFAULT is the IN-REPO fixture, so this suite is hermetic and passes on a fresh
 * CI checkout. It previously defaulted to the generator's output directory under
 * ~/Downloads, which meant `readFileSync` threw at module load anywhere the
 * generator had not been run — the whole file erroring with "no tests" rather
 * than failing an assertion.
 *
 * Set STATEMENTS_DIR to a generator output directory to verify a FRESHLY
 * generated set instead. If you change the money story in gen-statements.mjs,
 * re-run it and copy its expected.json over the fixture, or the two drift.
 */
const EXPECTED_FILE = process.env.STATEMENTS_DIR
  ? join(process.env.STATEMENTS_DIR, "expected.json")
  : join(
      import.meta.dirname,
      "..",
      "test",
      "fixtures",
      "specimen-bank-statements.expected.json",
    );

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
  readFileSync(EXPECTED_FILE, "utf8"),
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
  const groups = groupCandidates(
    (
      expected.map(asStatement) as never as Reconciled<ParsedBankStatement>[]
    ).flatMap((statement) => candidateLinesFromBank(statement)), // grouping reads only transactions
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
