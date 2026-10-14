import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import type { Disposition } from "@/lib/dispositions/store";
import { normalizeNarrative } from "@/lib/expense-categorize/merchant";
import { asProposal } from "@/lib/expense-categorize/types";
import {
  isDefaultSelectedPayment,
  isVanFinancePayment,
} from "@/lib/expense-form/payment-selection";
import type { Answer } from "@/lib/live-questions/types";
import { answersForDecisions, runCustomerAssertions } from "./customer-flow";
import { loadCorpusScenario } from "./load";

const root = join(process.cwd(), "test/fixtures/ai-intake-corpus");
const id = "09-van-finance/01-bank-card-payments";

it("registers reproducible bank and card PDFs with exact printed balance arithmetic", () => {
  const scenario = loadCorpusScenario(root, id);
  expect(scenario.executor).toBe("live");
  expect(
    scenario.inputs.filter((input) => input.path.endsWith(".pdf")),
  ).toHaveLength(2);
  const expected = JSON.parse(
    readFileSync(join(root, id, "expected.json"), "utf8"),
  );
  const bank = expected.source_ground_truth.bank;
  const card = expected.source_ground_truth.card;
  expect(
    bank.openingBalancePence +
      bank.transactions.reduce(
        (
          sum: number,
          tx: { moneyInPence: number | null; moneyOutPence: number | null },
        ) => sum + (tx.moneyInPence ?? 0) - (tx.moneyOutPence ?? 0),
        0,
      ),
  ).toBe(bank.closingBalancePence);
  expect(
    card.previousBalancePence +
      card.transactions.reduce(
        (
          sum: number,
          tx: {
            purchasePence: number | null;
            paymentOrCreditPence: number | null;
          },
        ) => sum + (tx.purchasePence ?? 0) - (tx.paymentOrCreditPence ?? 0),
        0,
      ),
  ).toBe(card.newBalancePence);
  const bankPdf = readFileSync(join(root, id, "inputs/bank.pdf")).toString(
    "latin1",
  );
  const cardPdf = readFileSync(join(root, id, "inputs/card.pdf")).toString(
    "latin1",
  );
  expect(bankPdf).toContain("NORTHSTAR FLEET FINANCE");
  expect(bankPdf).toContain("CAIRNBRIDGE PAYMENTS");
  expect(cardPdf).toContain("HALDEN GARAGE SERVICE");
});

it("badges finance wording and provider-name matches without auto-selecting any van payment", () => {
  expect(isVanFinancePayment("NORTHSTAR FLEET FINANCE")).toBe(true);
  expect(isVanFinancePayment("CAIRNBRIDGE PAYMENTS")).toBe(false);
  expect(isVanFinancePayment("CAIRNBRIDGE PAYMENTS", "Cairnbridge Fleet")).toBe(
    true,
  );
  expect(isVanFinancePayment("QUAYRIDGE CAPITAL", "Cairnbridge Fleet")).toBe(
    false,
  );
  expect(isVanFinancePayment("MOTOR MARKET PARTS", "Cairnbridge Fleet")).toBe(
    false,
  );
  for (const description of [
    "NORTHSTAR FLEET FINANCE",
    "CAIRNBRIDGE PAYMENTS",
    "BP FUEL CARD",
    "HALDEN GARAGE SERVICE",
  ])
    expect(
      isDefaultSelectedPayment(
        "motor_and_fuel",
        description,
        "Cairnbridge Fleet",
      ),
    ).toBe(false);
});

it("contains a financed-van actuals script and a mileage alternative with no outright purchase claim", () => {
  const scenario = loadCorpusScenario(root, id);
  const script = scenario.answers as {
    answers: {
      kind: string;
      onFinance?: boolean;
      financeProvider?: string | null;
      purchasePence?: number | null;
      method?: string;
    }[];
    dispositions: { lineKey: string }[];
  };
  expect(script.answers).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: "van_details",
        onFinance: true,
        financeProvider: "Cairnbridge Fleet",
        purchasePence: null,
      }),
      expect.objectContaining({ kind: "motor_method", method: "actuals" }),
    ]),
  );
  expect(script.dispositions).toHaveLength(3);
  const mileage = JSON.parse(
    readFileSync(join(root, id, "inputs/mileage-answers.json"), "utf8"),
  );
  expect(mileage.answers).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ kind: "motor_method", method: "mileage" }),
    ]),
  );
  expect(mileage.dispositions).toEqual([]);
});

it("claims only selected actual costs at the work share and switches to mileage without double counting", () => {
  const loaded = loadCorpusScenario(root, id);
  const expected = JSON.parse(
    readFileSync(join(root, id, "expected.json"), "utf8"),
  );
  const bank = expected.source_ground_truth.bank.transactions as {
    date: string;
    description: string;
    moneyOutPence: number | null;
  }[];
  const card = expected.source_ground_truth.card.transactions as {
    date: string;
    description: string;
    purchasePence: number | null;
  }[];
  const payments = [
    ...bank
      .filter((tx) => tx.moneyOutPence !== null)
      .map((tx) => ({
        date: tx.date,
        description: tx.description,
        amount: tx.moneyOutPence as number,
      })),
    ...card
      .filter((tx) => tx.purchasePence !== null)
      .map((tx) => ({
        date: tx.date,
        description: tx.description,
        amount: tx.purchasePence as number,
      })),
  ];
  const proposals = payments.map((tx) =>
    asProposal({
      group: {
        merchantKey: normalizeNarrative(tx.description),
        exampleDescription: tx.description,
        totalPence: tx.amount,
        lines: [
          {
            date: tx.date,
            description: tx.description,
            moneyOutPence: tx.amount,
          },
        ],
      },
      outcome:
        tx.description === "DD BARCLAYCARD"
          ? {
              kind: "never_allowable" as const,
              matched: "barclaycard repayment",
            }
          : {
              kind: "proposed" as const,
              category: "motor_and_fuel" as const,
              confidence: "high" as const,
              reason: "Motor",
            },
    }),
  );
  const script = loaded.answers as {
    answers: Answer[];
    decisions: { merchantKey: string; category: "motor_and_fuel" | null }[];
    dispositions: Disposition[];
  };
  const actuals = runCustomerAssertions({
    scenario: {
      ...loaded,
      assertions: [
        { path: "/customer/confirmedPence", operator: "eq", expected: 40000 },
      ],
    },
    proposals,
    answers: [
      ...script.answers,
      ...answersForDecisions(proposals, script.decisions),
    ],
    taxYear: "2025/26",
    region: "rest_of_uk",
    dispositions: new Map(
      script.dispositions.map((item) => [item.lineKey, item]),
    ),
  });
  expect(actuals.status).toBe("passed");
  expect(actuals.actual).toMatchObject({
    customer: {
      confirmedPence: 40000,
      recompute: { box20: 400 },
      financeBadgeMerchantKeys: [
        "cairnbridge payments",
        "northstar fleet finance",
      ],
      initiallySelectedMotorMerchantKeys: [],
    },
  });
  const mileage = JSON.parse(
    readFileSync(join(root, id, "inputs/mileage-answers.json"), "utf8"),
  ) as { answers: Answer[] };
  const mileageResult = runCustomerAssertions({
    scenario: {
      ...loaded,
      assertions: [
        { path: "/customer/recompute/box20", operator: "eq", expected: 450 },
      ],
    },
    proposals,
    answers: mileage.answers,
    taxYear: "2025/26",
    region: "rest_of_uk",
  });
  expect(mileageResult.status).toBe("passed");
  expect(mileageResult.actual).toMatchObject({
    customer: { confirmedPence: 0, recompute: { box20: 450 } },
  });
});
