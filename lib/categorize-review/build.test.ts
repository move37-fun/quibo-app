import { describe, expect, it } from "vitest";
import type { ProposalRecord } from "@/lib/bank-statements/proposal-store";
import type { MerchantGroup } from "@/lib/expense-categorize/types";
import type {
  ParsedBankStatement,
  ParsedCardStatement,
  Reconciled,
} from "@/lib/statement-parse/types";
import { buildCategorizeReview } from "./build";

/**
 * The three things that make this view honest rather than merely present:
 *
 *  1. a merchant with no usable stored row shows as `not_categorised` and is NOT
 *     silently dropped — that spend vanishes from a tax year otherwise, with
 *     nothing on screen looking wrong;
 *  2. money IN appears, because `groupMoneyOut` skips it and a table claiming to
 *     show every row would lose every credit on the statement; and
 *  3. the provisional total counts ONLY proposed groups, so an excluded or
 *     unplaceable merchant can never inflate it.
 */

const group = (
  merchantKey: string,
  lines: { date: string; description: string; moneyOutPence: number }[],
): MerchantGroup => ({
  merchantKey,
  exampleDescription: lines[0]?.description ?? merchantKey,
  lines,
  totalPence: lines.reduce((t, l) => t + l.moneyOutPence, 0),
});

const row = (
  merchantKey: string,
  overrides: Partial<ProposalRecord> = {},
): ProposalRecord => ({
  batchId: "b1",
  leadId: "l1",
  taxYear: "2025/26",
  merchantKey,
  outcome: "proposed",
  category: "tools_and_equipment",
  confidence: "high",
  reason: "Trade supplier.",
  matched: null,
  model: "claude-opus-5",
  usage: null,
  proposedAt: "2026-09-01T10:00:00Z",
  proposedBy: null,
  ...overrides,
});

/**
 * A reconciled statement. `as unknown as` because the brand is a private symbol only
 * `reconcileBankStatement` can mint — the same cast merchant.test.ts and
 * parsed-status.test.ts use, and the reason the brand is worth having.
 */
const statement = (
  transactions: ParsedBankStatement["transactions"],
): Reconciled<ParsedBankStatement> =>
  ({
    accountLabel: null,
    accountNumberLast4: null,
    periodStart: "2025-04-06",
    periodEnd: "2025-05-05",
    openingBalancePence: 0,
    closingBalancePence: 0,
    transactions,
    unreadable: [],
  }) as unknown as Reconciled<ParsedBankStatement>;

/**
 * A reconciled card statement — same "cast because the brand is private" pattern
 * as `statement` above.
 */
const cardStatement = (
  transactions: ParsedCardStatement["transactions"],
): Reconciled<ParsedCardStatement> =>
  ({
    cardLabel: null,
    periodStart: "2025-04-06",
    periodEnd: "2025-05-05",
    previousBalancePence: 0,
    newBalancePence: 0,
    transactions,
    unreadable: [],
  }) as unknown as Reconciled<ParsedCardStatement>;

describe("buildCategorizeReview", () => {
  it("attaches each line to its group's outcome", () => {
    const groups = [
      group("screwfix", [
        {
          date: "2025-04-17",
          description: "SCREWFIX DIRECT",
          moneyOutPence: 21000,
        },
        {
          date: "2025-05-02",
          description: "SCREWFIX 118",
          moneyOutPence: 4000,
        },
      ]),
    ];

    const review = buildCategorizeReview({
      groups,
      proposalRows: [row("screwfix")],
      statements: [],
    });

    expect(review.lines).toHaveLength(2);
    for (const line of review.lines) {
      expect(line.status).toMatchObject({
        kind: "proposed",
        category: "tools_and_equipment",
      });
      expect(line.direction).toBe("out");
    }
    // The narrative is shown exactly as printed — never the normalised key, which
    // is a grouping artefact and not what the subbie's statement says.
    expect(review.lines[1]?.description).toBe("SCREWFIX 118");
  });

  it("marks a merchant with no usable row as not categorised", () => {
    const review = buildCategorizeReview({
      groups: [
        group("mystery", [
          {
            date: "2025-04-01",
            description: "MYSTERY LTD",
            moneyOutPence: 5000,
          },
        ]),
      ],
      proposalRows: [],
      statements: [],
    });

    // Not dropped. Spend that is neither proposed nor excluded is exactly what
    // disappears from a return while every screen still looks complete.
    expect(review.groups).toHaveLength(1);
    expect(review.groups[0]?.status.kind).toBe("not_categorised");
  });

  it("includes money IN, which groupMoneyOut skips entirely", () => {
    const review = buildCategorizeReview({
      groups: [],
      proposalRows: [],
      statements: [
        statement([
          {
            date: "2025-04-14",
            description: "BACS CREDIT HARWOOD CONSTRUCTION",
            moneyInPence: 265000,
            moneyOutPence: null,
          },
          {
            date: "2025-04-17",
            description: "SCREWFIX DIRECT",
            moneyInPence: null,
            moneyOutPence: 21000,
          },
        ]),
      ],
    });

    expect(review.incomeLines).toHaveLength(1);
    expect(review.incomeLines[0]).toMatchObject({
      direction: "in",
      amountPence: 265000,
      // Null on purpose: nothing groups income, and a key here would invite a join
      // that must never happen.
      merchantKey: null,
      status: { kind: "income" },
    });
    // Income is NOT spend and must never reach the money-out total.
    expect(review.totalOutPence).toBe(0);
  });

  it("shows a card statement's payments/credits as an out-of-scope income line, without changing what is claimed", () => {
    // Reproduces the whole-branch review's finding: a £500 SCREWFIX purchase
    // refunded in full on the SAME card statement, alongside £200 of genuine
    // TOOLSTATION spend. Before this fix the refund reached NO surface — it is
    // not a candidate line (`candidateLinesFromCard` correctly excludes a
    // payment/credit from spend) and, unlike a bank credit, there was nowhere
    // else on this screen it could show up either.
    const review = buildCategorizeReview({
      groups: [
        group("toolstation", [
          {
            date: "2025-04-10",
            description: "TOOLSTATION",
            moneyOutPence: 20000,
          },
        ]),
      ],
      proposalRows: [row("toolstation")],
      statements: [],
      cardStatements: [
        cardStatement([
          {
            date: "2025-04-05",
            description: "SCREWFIX",
            purchasePence: 50000,
            paymentOrCreditPence: null,
          },
          {
            date: "2025-04-20",
            description: "SCREWFIX REFUND",
            purchasePence: null,
            paymentOrCreditPence: 50000,
          },
        ]),
      ],
    });

    expect(review.incomeLines).toHaveLength(1);
    expect(review.incomeLines[0]).toMatchObject({
      direction: "in",
      amountPence: 50000,
      description: "SCREWFIX REFUND",
      merchantKey: null,
      status: { kind: "income" },
    });
    // THE POINT: the claimable total reflects only the TOOLSTATION group. The
    // accountant's ruling — a card payment/credit is never an expense — is
    // enforced upstream by `candidateLinesFromCard`; this pins that the
    // VISIBILITY fix does not touch it.
    expect(review.proposedTotalPence).toBe(20000);
    expect(review.totalOutPence).toBe(20000);
  });

  it("counts only PROPOSED groups in the provisional total", () => {
    const review = buildCategorizeReview({
      groups: [
        group("screwfix", [
          { date: "2025-04-17", description: "SCREWFIX", moneyOutPence: 21000 },
        ]),
        group("tesco", [
          { date: "2025-04-25", description: "TESCO", moneyOutPence: 22500 },
        ]),
        group("hmrc", [
          { date: "2025-04-28", description: "HMRC", moneyOutPence: 50000 },
        ]),
      ],
      proposalRows: [
        row("screwfix"),
        row("tesco", {
          outcome: "personal",
          category: null,
          reason: "Supermarket.",
        }),
        row("hmrc", {
          outcome: "never_allowable",
          category: null,
          confidence: null,
          reason: null,
          matched: "personal tax",
        }),
      ],
      statements: [],
    });

    // Every group's spend is in the gross total...
    expect(review.totalOutPence).toBe(93500);
    // ...but only the claimable one is in the provisional figure. An excluded or
    // never-allowable merchant inflating this would overstate a refund.
    expect(review.proposedTotalPence).toBe(21000);
  });

  it("reports the latest row per merchant, so an override wins", () => {
    const review = buildCategorizeReview({
      groups: [
        group("travis", [
          {
            date: "2025-04-09",
            description: "TRAVIS PERKINS",
            moneyOutPence: 72000,
          },
        ]),
      ],
      proposalRows: [
        row("travis", {
          category: "motor_and_fuel",
          proposedAt: "2026-09-01T10:00:00Z",
        }),
        // An admin correcting the model. Appended, never updated — the table is
        // append-only by trigger, and latest-per-merchant is what makes that work.
        row("travis", {
          category: "materials",
          proposedAt: "2026-09-01T11:00:00Z",
          proposedBy: "staff@quibo.co.uk",
        }),
      ],
      statements: [],
    });

    expect(review.groups[0]?.status).toMatchObject({
      kind: "proposed",
      category: "materials",
    });
    // Surfaced so the view can mark it as edited by a human rather than proposed
    // by the model — the provenance the `model` column alone could not carry.
    expect(review.groups[0]?.provenance).toEqual({
      kind: "corrected",
      by: "staff@quibo.co.uk",
    });
    // What a revert would go back to, so the offer can name it.
    expect(review.groups[0]?.modelStatus).toMatchObject({
      kind: "proposed",
      category: "motor_and_fuel",
    });
  });

  /**
   * THE REPORTED BUG. Gabriel put Travis Perkins back to `materials` — the category
   * the model had proposed in the first place — and the row still read "Corrected by
   * Gabriel". Nothing was corrected; it was restored.
   *
   * Derived rather than stored precisely so this is right however the admin got there:
   * picking the model's own value out of the dropdown and using the revert control
   * produce the same conclusion, so they must produce the same label.
   */
  it("calls it RESTORED, not corrected, when a human sets exactly what the model proposed", () => {
    const review = buildCategorizeReview({
      groups: [
        group("travis", [
          {
            date: "2025-04-09",
            description: "TRAVIS PERKINS",
            moneyOutPence: 72000,
          },
        ]),
      ],
      proposalRows: [
        row("travis", {
          category: "materials",
          proposedAt: "2026-09-01T10:00:00Z",
        }),
        row("travis", {
          category: "motor_and_fuel",
          proposedAt: "2026-09-01T11:00:00Z",
          proposedBy: "gabriel@move37.fun",
        }),
        // Back to the model's own answer. `confidence` and `reason` differ from the
        // model's row (an override always stores "high" and its own prose), which is
        // exactly why sameConclusion compares the CATEGORY and not the whole status.
        row("travis", {
          category: "materials",
          proposedAt: "2026-09-01T12:00:00Z",
          proposedBy: "gabriel@move37.fun",
        }),
      ],
      statements: [],
    });

    expect(review.groups[0]?.status).toMatchObject({
      kind: "proposed",
      category: "materials",
    });
    expect(review.groups[0]?.provenance).toEqual({
      kind: "restored",
      by: "gabriel@move37.fun",
    });
  });

  it("reports provenance as the model when nobody has touched a merchant", () => {
    const review = buildCategorizeReview({
      groups: [
        group("screwfix", [
          { date: "2025-04-17", description: "SCREWFIX", moneyOutPence: 21000 },
        ]),
      ],
      proposalRows: [row("screwfix", { category: "materials" })],
      statements: [],
    });

    // Not `{ kind: "restored" }`: a model row is not a human putting something back,
    // and collapsing the two would lose the fact that nobody has reviewed this.
    expect(review.groups[0]?.provenance).toEqual({ kind: "model" });
  });

  it("says whether categorisation has ever run", () => {
    const groups = [
      group("screwfix", [
        { date: "2025-04-17", description: "SCREWFIX", moneyOutPence: 21000 },
      ]),
    ];

    expect(
      buildCategorizeReview({ groups, proposalRows: [], statements: [] })
        .attempted,
    ).toBe(false);
    expect(
      buildCategorizeReview({
        groups,
        proposalRows: [row("screwfix")],
        statements: [],
      }).attempted,
    ).toBe(true);
  });
});
