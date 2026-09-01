import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  parseCisStatementResponse,
  reconcileCisStatement,
} from "@/lib/statement-parse/cis-statement";

/**
 * Prove the generated CIS fixtures are actually valid, using the REAL reconciler rather
 * than the generator's own arithmetic — a self-check only proves the script agrees with
 * itself, which is precisely the failure these fixtures exist to rule out.
 *
 * The figures are committed here rather than read from the generator's output directory.
 * The bank set's verify test learned that the hard way: reading `expected.json` from
 * `~/Downloads` threw at module load on any checkout where the generator had not been
 * run, and the whole file errored with "no tests" instead of failing an assertion — a red
 * build on every fresh CI checkout.
 *
 * ⚠️ If you change the money story in gen-cis-statements.mjs, copy the new figures over
 * `test/fixtures/specimen-cis-statements.expected.json`, or the two drift silently.
 *
 * The tie to the bank set is asserted too: each net payment IS a BACS credit in
 * scripts/gen-statements.mjs, and the totals are the £42,000 / £8,400 / £33,600 story
 * that the runbook's box 9 figure depends on.
 */

interface Fixture {
  deductionRatePercent: number;
  totals: {
    grossPence: number;
    materialsPence: number;
    deductedPence: number;
    netPence: number;
  };
  statements: {
    n: number;
    taxMonthEnd: string;
    grossPence: number;
    materialsPence: number;
    liablePence: number;
    deductedPence: number;
    netPence: number;
  }[];
}

const fixture = JSON.parse(
  readFileSync(
    join(process.cwd(), "test/fixtures/specimen-cis-statements.expected.json"),
    "utf8",
  ),
) as Fixture;

/** Pence → the "1,234.56" string shape the parser's amount reader accepts. */
const amount = (pence: number) =>
  (pence / 100).toLocaleString("en-GB", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

/** The JSON a correct model response would carry for one statement. */
const responseFor = (s: Fixture["statements"][number]) =>
  JSON.stringify({
    contractorName: "Harwood Construction Ltd",
    employerRef: "475/HA82914",
    periodEnd: s.taxMonthEnd,
    grossAmountPaid: amount(s.grossPence),
    costOfMaterials: amount(s.materialsPence),
    amountLiableToDeduction: amount(s.liablePence),
    deductionRate: String(fixture.deductionRatePercent),
    amountDeducted: amount(s.deductedPence),
    unreadable: [],
  });

describe("the specimen CIS statements", () => {
  it("covers all twelve tax months", () => {
    expect(fixture.statements).toHaveLength(12);
  });

  it.each(fixture.statements.map((s) => [s.n, s] as const))(
    "statement %i reconciles against the real gate",
    (_n, s) => {
      const parsed = parseCisStatementResponse(responseFor(s));
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) return;

      const outcome = reconcileCisStatement(parsed.value);
      // Any issue at all fails the gate — liable_mismatch, deduction_mismatch,
      // implausible_rate or missing_figures would each mean a fixture that cannot be
      // used, and would be invisible until a tester hit it.
      expect(outcome.status).toBe("reconciled");
    },
  );

  it("REFUSES a statement whose figures do not add up", () => {
    // The negative control. Without it, every assertion above would still pass if
    // reconcileCisStatement returned "reconciled" for anything at all, and a set of
    // fixtures verified by a toothless gate is worse than none.
    const good = fixture.statements[0];
    const broken = { ...good, liablePence: good.liablePence + 100 };

    const parsed = parseCisStatementResponse(responseFor(broken));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(reconcileCisStatement(parsed.value).status).toBe("unreconciled");
  });

  it("keeps each statement's own identities exact", () => {
    for (const s of fixture.statements) {
      // liable === gross − materials, checked EXACTLY by the gate.
      expect(s.liablePence).toBe(s.grossPence - s.materialsPence);
      // net === gross − deducted. Not the gate's rule, but it is what the bank credit
      // has to equal, so a drift here desynchronises the two document sets.
      expect(s.netPence).toBe(s.grossPence - s.deductedPence);
    }
  });

  it("ties to the bank set's documented money story", () => {
    // £42,000 turnover − £8,400 CIS = £33,600 money in across the 12 bank statements.
    // Box 9 in the runbook is the first of these, so all three move together.
    expect(fixture.totals.grossPence).toBe(4_200_000);
    expect(fixture.totals.deductedPence).toBe(840_000);
    expect(fixture.totals.netPence).toBe(3_360_000);
  });

  it("matches every BACS credit in the specimen bank statements", () => {
    // Copied from scripts/gen-statements.mjs. If either set changes, this fails rather
    // than letting a tester find two documents that describe different money.
    const bankCredits = [
      2650, 3100, 2400, 2950, 2800, 3250, 2500, 2900, 2750, 3050, 2600, 2650,
    ].map((pounds) => pounds * 100);

    expect(fixture.statements.map((s) => s.netPence)).toEqual(bankCredits);
  });

  it("declares nil materials, so the materials second-check stays skipped", () => {
    // Deliberate: the `> 0` guard in lib/recompute/second-check.ts skips the rule for a
    // nil declaration, because someone who declared no materials has nothing to fall
    // short of. Asserted so that turning materials on is a visible, considered change.
    expect(fixture.totals.materialsPence).toBe(0);
  });
});
