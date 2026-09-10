/**
 * Proves the generated specimen CARD statements would actually survive the pipeline —
 * against the REAL reconcile functions, not the generator's own arithmetic.
 *
 * The generator self-checks its sums, but a self-check only proves it agrees with itself.
 * This runs `reconcileCardStatement` (zero tolerance) and `reconcileCardBatch`
 * (chain + calendar) over the expected parse, so a rule the generator misread — the
 * 0-or-1-day gap allowance, say — fails here rather than silently on production as an
 * `unreconciled` batch with no visible error.
 *
 * ⚠️ The suite ALSO pins the inversion defence. A card's identity is inverted against a
 * bank's, and mapping one onto the other's field names still reconciles — which is why
 * `purchasePence` / `paymentOrCreditPence` exist as distinct names. The last describe
 * block proves the bill payment never reaches the categoriser as spending, because that
 * is the failure that balances perfectly while being completely wrong.
 *
 * Reads the IN-REPO fixture by default so it is hermetic on a fresh checkout; point
 * CARD_STATEMENTS_DIR at a generator output directory to verify a freshly generated set.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { candidateLinesFromCard } from "@/lib/expense-categorise/candidate-lines";
import { groupCandidates } from "@/lib/expense-categorise/merchant";
import {
  reconcileCardBatch,
  reconcileCardStatement,
} from "@/lib/statement-parse/card-statement";
import type {
  ParsedCardStatement,
  Reconciled,
} from "@/lib/statement-parse/types";

/**
 * DEFAULT is the IN-REPO fixture, so this suite is hermetic and passes on a fresh CI
 * checkout — the same reason gen-statements.verify.test.ts stopped defaulting to
 * ~/Downloads, where `readFileSync` threw at module load and the whole file reported
 * "no tests" rather than failing an assertion.
 */
const EXPECTED_FILE = process.env.CARD_STATEMENTS_DIR
  ? join(process.env.CARD_STATEMENTS_DIR, "expected.json")
  : join(
      import.meta.dirname,
      "..",
      "test",
      "fixtures",
      "specimen-card-statements.expected.json",
    );

const expected: ParsedCardStatement[] = JSON.parse(
  readFileSync(EXPECTED_FILE, "utf8"),
);

describe("specimen card statements — per-statement reconciliation", () => {
  it("generated twelve statements covering 2025/26", () => {
    expect(expected).toHaveLength(12);
    expect(expected[0].periodStart).toBe("2025-04-06");
    expect(expected.at(-1)?.periodEnd).toBe("2026-04-05");
  });

  it.each(expected.map((s, i) => [i + 1, s] as const))(
    "statement %i reconciles at zero tolerance",
    (_index, statement) => {
      const outcome = reconcileCardStatement(statement);
      // Print the issues rather than a bare boolean — a failure here needs to say
      // which rule broke, not just that one did.
      expect(
        outcome.status === "unreconciled" ? outcome.issues : "reconciled",
      ).toBe("reconciled");
    },
  );

  it("gives every line exactly one of the two amount columns", () => {
    // The parser refuses a line carrying both or neither, so a generator that emitted
    // one would produce a set that cannot be parsed at all — and the failure would
    // surface as `invalid_response`, which reads like a model problem.
    for (const statement of expected) {
      for (const line of statement.transactions) {
        const filled = [line.purchasePence, line.paymentOrCreditPence].filter(
          (v) => v !== null,
        );
        expect(filled).toHaveLength(1);
      }
    }
  });
});

describe("specimen card statements — the batch", () => {
  it("chains with no gap, overlap or balance break", () => {
    const outcome = reconcileCardBatch(expected);
    expect(
      outcome.status === "unreconciled" ? outcome.issues : "reconciled",
    ).toBe("reconciled");
  });

  it("a NON-contiguous subset is correctly refused", () => {
    // The trap a tester falls into: dropping a middle statement leaves each file
    // individually valid, so only the batch check catches it. If this ever passed,
    // the set would be useless as a test of the chain.
    const holed = [expected[0], expected[1], expected[3]];
    const outcome = reconcileCardBatch(holed);
    expect(outcome.status).toBe("unreconciled");
    if (outcome.status === "unreconciled") {
      expect(outcome.issues.map((i) => i.code)).toContain("chain_break");
    }
  });

  it("an empty set is `empty_chain`, not `empty_batch`", () => {
    // Cards and banks use DIFFERENT codes for the empty case on purpose. A test
    // asserting the bank's code here would pass for the wrong reason if the card
    // module ever started borrowing it.
    const outcome = reconcileCardBatch([]);
    expect(outcome.status).toBe("unreconciled");
    if (outcome.status === "unreconciled") {
      expect(outcome.issues.map((i) => i.code)).toContain("empty_chain");
    }
  });
});

describe("specimen card statements — the inversion defence", () => {
  const groups = groupCandidates(
    (expected as never as Reconciled<ParsedCardStatement>[]).flatMap(
      (statement) => candidateLinesFromCard(statement),
    ),
  );
  const total = (key: string) =>
    groups.find((g) => g.merchantKey.includes(key))?.totalPence ?? 0;

  it("never offers the card bill payment as spending", () => {
    // THE defect this whole family exists to prevent. `previous + purchases −
    // payments = new` closes whether or not the settlement is read as an expense, so
    // arithmetic cannot catch this — only the field names and this assertion can.
    // Counting it would double the card and claim the subbie's own bank transfer.
    expect(total("payment received")).toBe(0);
  });

  it("offers the trade purchases it should", () => {
    expect(total("toolstation")).toBeGreaterThan(0);
    expect(total("city plumbing")).toBeGreaterThan(0);
    expect(total("bp fuel")).toBeGreaterThan(0);
  });

  it("keeps the card's merchants distinct from the bank set's", () => {
    // A batch holding both families must not look like one statement uploaded twice.
    // Travis Perkins and Vodafone are the bank set's; neither belongs here.
    expect(total("travis perkins")).toBe(0);
    expect(total("vodafone")).toBe(0);
  });

  it("stays under the £5,000 single-claim threshold on its own", () => {
    // Deliberate: the second-check rules read the COMBINED claim, so a card merchant
    // that tripped `single_claim_large` by itself would hide which family caused it.
    for (const group of groups) {
      expect(group.totalPence).toBeLessThan(500_000);
    }
  });
});
