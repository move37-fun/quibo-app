import { describe, expect, it } from "vitest";
import {
  buildCisStatementPrompt,
  parseCisStatementResponse,
  reconcileCisStatement,
} from "./cis-statement";
import { RECONCILIATION_LEAK_MARKERS } from "./protocol";
import type { ParsedCisStatement } from "./types";

/* ─────────────────────────────────── helpers ─────────────────────────────────── */

/**
 * A well-formed response. The figures are internally consistent at the
 * registered 20% rate: £5,000.00 gross − £1,000.00 materials = £4,000.00 liable,
 * and 20% of £4,000.00 = £800.00 deducted.
 */
function response(over: Record<string, unknown> = {}): string {
  return JSON.stringify({
    contractorName: "Bigbuild Ltd",
    employerRef: "123/AB456",
    periodEnd: "2025-05-05",
    grossAmountPaid: "5000.00",
    costOfMaterials: "1000.00",
    amountLiableToDeduction: "4000.00",
    deductionRate: "20",
    amountDeducted: "800.00",
    unreadable: [],
    ...over,
  });
}

/** The same consistent figures, already in pence. */
function cisStatement(
  over: Partial<ParsedCisStatement> = {},
): ParsedCisStatement {
  return {
    contractorName: "Bigbuild Ltd",
    employerRef: "123/AB456",
    periodEnd: "2025-05-05",
    grossPence: 500_000,
    materialsPence: 100_000,
    liablePence: 400_000,
    deductedPence: 80_000,
    deductionRateBasisPoints: 2_000,
    unreadable: [],
    ...over,
  };
}

function codes(outcome: {
  issues: readonly { code: string }[];
}): readonly string[] {
  return outcome.issues.map((issue) => issue.code);
}

function issueFor(
  outcome: {
    issues: readonly { code: string; discrepancyPence: number | null }[];
  },
  code: string,
) {
  return outcome.issues.find((issue) => issue.code === code);
}

/* ─────────────────────────────────── prompt ─────────────────────────────────── */

describe("buildCisStatementPrompt", () => {
  const prompt = buildCisStatementPrompt();

  it("forbids computing a figure and offers the unreadable escape hatch", () => {
    expect(prompt).toContain("Do not calculate");
    expect(prompt).toContain("unreadable");
  });

  it("refuses the subcontractor's identity fields", () => {
    // Data minimisation (UK GDPR Art. 5(1)(c)): every field named in the prompt
    // is a field sent to a third-party model, and a tax identifier is a far
    // bigger disclosure than a payment figure. We already hold UTR and NI as
    // pgcrypto ciphertext from the upload form, so re-deriving them buys nothing.
    expect(prompt).toContain("Unique Taxpayer Reference");
    expect(prompt).toContain("National Insurance");
    expect(prompt).toContain("DO NOT transcribe");
  });

  it("states that the figures exclude VAT", () => {
    expect(prompt).toContain("excludes VAT");
  });

  it("asks for a signed non-CIS adjustment as printed", () => {
    expect(prompt).toContain('"nonCisAdjustment"');
    expect(prompt).toContain("negative");
  });

  it("asks for printed net figures and dated rows without treating absent fields as unreadable", () => {
    expect(prompt).toContain('"netAmountPaid"');
    expect(prompt).toContain('"paymentRows"');
    expect(prompt).toContain("not printed");
    expect(prompt).toContain("dated income table with no materials line");
  });

  it("NEVER states the reconciliation rule", () => {
    const lowered = prompt.toLowerCase();
    for (const marker of RECONCILIATION_LEAK_MARKERS) {
      expect(lowered).not.toContain(marker.toLowerCase());
    }
  });
});

/* ──────────────────────────────── response parse ──────────────────────────────── */

describe("parseCisStatementResponse", () => {
  it("keeps a negative non-CIS adjustment from the supplied statement", () => {
    const result = parseCisStatementResponse(
      response({
        grossAmountPaid: "465.00",
        costOfMaterials: "0.00",
        nonCisAdjustment: "-15.00",
        amountLiableToDeduction: "480.00",
        amountDeducted: "144.00",
        netAmountPaid: "321.00",
        deductionRate: null,
        paymentRows: [
          {
            date: "2026-04-02",
            grossAmountPaid: "465.00",
            nonCisAdjustment: "-15.00",
            amountDeducted: "144.00",
            netAmountPaid: "321.00",
          },
        ],
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.nonCisAdjustmentPence).toBe(-1_500);
    expect(result.value.paymentRows?.[0].nonCisAdjustmentPence).toBe(-1_500);
    expect(reconcileCisStatement(result.value).status).toBe("reconciled");
    const row = result.value.paymentRows?.[0];
    if (!row) throw new Error("Expected the dated payment row");
    expect(
      codes(
        reconcileCisStatement({
          ...result.value,
          paymentRows: [{ ...row, nonCisAdjustmentPence: 0 }],
        }),
      ),
    ).toContain("row_total_mismatch");
  });

  it("transcribes a printed net amount and dated payment rows", () => {
    const result = parseCisStatementResponse(
      response({
        netAmountPaid: "4200.00",
        paymentRows: [
          {
            date: "2025-04-17",
            grossAmountPaid: "789.00",
            amountDeducted: "157.80",
            netAmountPaid: "631.20",
          },
        ],
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.netPaidPence).toBe(420_000);
    expect(result.value.paymentRows).toEqual([
      {
        date: "2025-04-17",
        grossPence: 78_900,
        nonCisAdjustmentPence: 0,
        deductedPence: 15_780,
        netPence: 63_120,
      },
    ]);
  });

  it("refuses a malformed payment-row date or amount", () => {
    for (const row of [
      {
        date: "17/04/2025",
        grossAmountPaid: "789.00",
        amountDeducted: "157.80",
        netAmountPaid: "631.20",
      },
      {
        date: "2025-04-17",
        grossAmountPaid: "789.00",
        amountDeducted: "oops",
        netAmountPaid: "631.20",
      },
    ]) {
      expect(
        parseCisStatementResponse(response({ paymentRows: [row] })).ok,
      ).toBe(false);
    }
  });

  it("parses a well-formed response into exact pence and basis points", () => {
    const result = parseCisStatementResponse(response());
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.value.grossPence).toBe(500_000);
    expect(result.value.materialsPence).toBe(100_000);
    expect(result.value.liablePence).toBe(400_000);
    expect(result.value.deductedPence).toBe(80_000);
    expect(result.value.deductionRateBasisPoints).toBe(2_000);
    expect(result.value.contractorName).toBe("Bigbuild Ltd");
  });

  it("reads a rate written with a percent sign", () => {
    const result = parseCisStatementResponse(
      response({ deductionRate: "30%" }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.deductionRateBasisPoints).toBe(3_000);
  });

  it("accepts zero materials", () => {
    const result = parseCisStatementResponse(
      response({ costOfMaterials: "0.00" }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.materialsPence).toBe(0);
  });

  it("keeps a null materials figure null rather than assuming zero", () => {
    // "I could not tell whether materials are shown" must stay distinguishable
    // from "materials were zero" — the gate treats the former as missing_figures.
    const result = parseCisStatementResponse(
      response({ costOfMaterials: null }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.materialsPence).toBeNull();
  });

  it("rejects a negative figure — no figure on a CIS statement can be", () => {
    const result = parseCisStatementResponse(
      response({ amountDeducted: "-800.00" }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/negative/i);
  });

  it("rejects an unreadable rate and a non-ISO period end", () => {
    expect(
      parseCisStatementResponse(response({ deductionRate: "twenty" })).ok,
    ).toBe(false);
    expect(
      parseCisStatementResponse(response({ periodEnd: "05/05/2025" })).ok,
    ).toBe(false);
  });

  it("requires the unreadable key", () => {
    expect(
      parseCisStatementResponse(response({ unreadable: undefined })).ok,
    ).toBe(false);
  });
});

/* ──────────────────────────────── the deduction gate ──────────────────────────────── */

describe("reconcileCisStatement", () => {
  it("holds a non-CIS adjustment that does not explain the liable figure", () => {
    const outcome = reconcileCisStatement(
      cisStatement({
        grossPence: 46_500,
        materialsPence: 0,
        nonCisAdjustmentPence: -1_400,
        liablePence: 48_000,
        deductedPence: 14_400,
        netPaidPence: 32_100,
        deductionRateBasisPoints: null,
      }),
    );
    expect(codes(outcome)).toContain("liable_mismatch");
  });
  it("accepts a printed net cross-check when the percentage is absent", () => {
    const outcome = reconcileCisStatement(
      cisStatement({
        grossPence: 51_900,
        materialsPence: 0,
        liablePence: 51_900,
        deductedPence: 10_380,
        deductionRateBasisPoints: null,
        netPaidPence: 41_520,
      }),
    );
    expect(outcome.status).toBe("reconciled");
  });

  it("checks a monthly payment row against totals when printed materials and liable figures exist", () => {
    const outcome = reconcileCisStatement(
      cisStatement({
        netPaidPence: 420_000,
        paymentRows: [
          {
            date: "2025-04-17",
            grossPence: 500_000,
            deductedPence: 80_000,
            netPence: 420_000,
          },
        ],
      }),
    );
    expect(outcome.status).toBe("reconciled");
  });

  it("checks multirow totals with materials against the printed aggregate liable amount", () => {
    const paymentRows = [
      {
        date: "2025-04-17",
        grossPence: 150_000,
        deductedPence: 25_000,
        netPence: 125_000,
      },
      {
        date: "2025-05-01",
        grossPence: 100_000,
        deductedPence: 15_000,
        netPence: 85_000,
      },
    ];
    const statement = cisStatement({
      grossPence: 250_000,
      materialsPence: 50_000,
      liablePence: 200_000,
      deductedPence: 40_000,
      netPaidPence: 210_000,
      paymentRows,
    });
    expect(reconcileCisStatement(statement).status).toBe("reconciled");
    expect(
      codes(
        reconcileCisStatement({
          ...statement,
          paymentRows: [
            { ...paymentRows[0], grossPence: 150_001 },
            paymentRows[1],
          ],
        }),
      ),
    ).toContain("row_total_mismatch");
  });

  it("holds a rate-free statement without an independent printed net figure", () => {
    const outcome = reconcileCisStatement(
      cisStatement({ deductionRateBasisPoints: null }),
    );
    expect(outcome.status).toBe("unreconciled");
    expect(codes(outcome)).toContain("missing_figures");
  });

  it("holds a rate-free statement when printed net or deduction is inconsistent", () => {
    const base = { deductionRateBasisPoints: null, netPaidPence: 420_000 };
    expect(
      codes(
        reconcileCisStatement(cisStatement({ ...base, netPaidPence: 420_001 })),
      ),
    ).toContain("net_mismatch");
    expect(
      codes(
        reconcileCisStatement(
          cisStatement({
            ...base,
            deductedPence: 79_997,
            netPaidPence: 420_003,
          }),
        ),
      ),
    ).toContain("deduction_mismatch");
  });

  it("accepts a multirow income statement only when every row and printed total agrees", () => {
    const paymentRows = [
      {
        date: "2025-04-17",
        grossPence: 78_900,
        deductedPence: 15_780,
        netPence: 63_120,
      },
      {
        date: "2026-04-02",
        grossPence: 147_600,
        deductedPence: 29_520,
        netPence: 118_080,
      },
    ];
    const statement = cisStatement({
      periodEnd: null,
      grossPence: 226_500,
      materialsPence: 0,
      liablePence: null,
      deductedPence: 45_300,
      deductionRateBasisPoints: null,
      netPaidPence: 181_200,
      paymentRows,
    });
    expect(reconcileCisStatement(statement).status).toBe("reconciled");
    expect(
      codes(reconcileCisStatement({ ...statement, grossPence: 226_501 })),
    ).toContain("row_total_mismatch");
    expect(
      codes(
        reconcileCisStatement({
          ...statement,
          paymentRows: [
            { ...paymentRows[0], netPence: 63_121 },
            paymentRows[1],
          ],
        }),
      ),
    ).toContain("row_net_mismatch");
    expect(
      codes(
        reconcileCisStatement({
          ...statement,
          paymentRows: [
            paymentRows[0],
            { ...paymentRows[1], date: "2026-04-06" },
          ],
        }),
      ),
    ).toContain("period_mismatch");
    expect(
      codes(reconcileCisStatement({ ...statement, materialsPence: 100 })),
    ).toContain("missing_figures");
  });

  it("passes a consistent statement at the registered rate", () => {
    const outcome = reconcileCisStatement(cisStatement());
    expect(outcome.status).toBe("reconciled");
    expect(outcome.issues).toEqual([]);
  });

  it("passes a consistent statement at the unverified rate", () => {
    // £5,000.00 gross, no materials, 30% of £5,000.00 = £1,500.00.
    const outcome = reconcileCisStatement(
      cisStatement({
        materialsPence: 0,
        liablePence: 500_000,
        deductionRateBasisPoints: 3_000,
        deductedPence: 150_000,
      }),
    );
    expect(outcome.status).toBe("reconciled");
  });

  it("checks the liable identity EXACTLY — no tolerance on a subtraction", () => {
    // 1p out. Unlike the deduction identity there is nothing here to round, so
    // slack would only ever hide a misread digit.
    const outcome = reconcileCisStatement(
      cisStatement({ liablePence: 400_001 }),
    );
    expect(outcome.status).toBe("unreconciled");
    expect(codes(outcome)).toEqual(["liable_mismatch"]);
    expect(issueFor(outcome, "liable_mismatch")?.discrepancyPence).toBe(1);
  });

  it("allows 1p on the deduction identity but not 2p", () => {
    // Contractors' payroll software differs on rounding a half, so an exact
    // check would fail honest statements. Two pence is not a rounding artefact.
    expect(
      reconcileCisStatement(cisStatement({ deductedPence: 80_001 })).status,
    ).toBe("reconciled");
    expect(
      reconcileCisStatement(cisStatement({ deductedPence: 79_999 })).status,
    ).toBe("reconciled");

    const outcome = reconcileCisStatement(
      cisStatement({ deductedPence: 80_002 }),
    );
    expect(outcome.status).toBe("unreconciled");
    expect(codes(outcome)).toEqual(["deduction_mismatch"]);
    expect(issueFor(outcome, "deduction_mismatch")?.discrepancyPence).toBe(2);
  });

  it("rejects a rate that is not a real CIS rate, and skips the deduction check", () => {
    // Checking a deduction against an implausible rate tells you nothing, so
    // only the rate itself is reported.
    const outcome = reconcileCisStatement(
      cisStatement({ deductionRateBasisPoints: 2_500 }),
    );
    expect(outcome.status).toBe("unreconciled");
    expect(codes(outcome)).toEqual(["implausible_rate"]);
    expect(codes(outcome)).not.toContain("deduction_mismatch");
  });

  it("flags materials exceeding the gross payment as its own cause", () => {
    const outcome = reconcileCisStatement(
      cisStatement({
        grossPence: 100_000,
        materialsPence: 200_000,
        liablePence: 0,
        deductedPence: 0,
      }),
    );
    expect(outcome.status).toBe("unreconciled");
    expect(codes(outcome)).toEqual(["materials_exceed_gross"]);
    expect(issueFor(outcome, "materials_exceed_gross")?.discrepancyPence).toBe(
      100_000,
    );
  });

  it("will not half-check a statement that is missing a figure", () => {
    for (const missing of [
      { grossPence: null },
      { materialsPence: null },
      { liablePence: null },
      { deductedPence: null },
      { deductionRateBasisPoints: null },
    ]) {
      const outcome = reconcileCisStatement(cisStatement(missing));
      expect(outcome.status).toBe("unreconciled");
      expect(codes(outcome)).toContain("missing_figures");
    }
  });

  it("fails a declared gap even when both identities hold", () => {
    const outcome = reconcileCisStatement(
      cisStatement({
        unreadable: [{ where: "materials line", reason: "creased" }],
      }),
    );
    expect(outcome.status).toBe("unreconciled");
    expect(codes(outcome)).toEqual(["declared_unreadable"]);
  });

  it("never overwrites the printed deduction with its own arithmetic", () => {
    // The contractor's figure is what they actually withheld and reported to
    // HMRC on their CIS300. This gate is a misread DETECTOR, not a
    // recomputation — replacing the figure would be the inventing we are here
    // to prevent.
    const outcome = reconcileCisStatement(
      cisStatement({ deductedPence: 80_001 }),
    );
    expect(outcome.status).toBe("reconciled");
    if (outcome.status !== "reconciled") return;
    expect(outcome.statement.deductedPence).toBe(80_001);
  });
});
