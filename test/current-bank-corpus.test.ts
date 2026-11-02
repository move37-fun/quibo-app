import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { compareCorpusActual } from "@/lib/ai-corpus/compare";
import { listCorpusScenarios } from "@/lib/ai-corpus/load";
import { projectRunResults } from "@/lib/ai-corpus/project";

const root = join(process.cwd(), "test/fixtures/ai-intake-corpus");
it("registers 22 complete current-year positive bank cases with exact ledger and categorisation assertions", () => {
  const scenarios = listCorpusScenarios(root).filter((s) =>
    s.id.startsWith("11-current-bank-statements/"),
  );
  expect(scenarios).toHaveLength(22);
  for (const s of scenarios) {
    expect(s.taxYear).toBe("2026/27");
    const truth = JSON.parse(
      readFileSync(join(root, s.id, "inputs/source.json"), "utf8"),
    );
    let balance = truth.openingBalancePence;
    expect(truth.transactions.length).toBeGreaterThanOrEqual(8);
    for (const tx of truth.transactions) {
      expect(tx.date >= truth.periodStart && tx.date <= truth.periodEnd).toBe(
        true,
      );
      expect(tx.date >= "2026-04-06" && tx.date <= "2027-04-05").toBe(true);
      expect((tx.moneyInPence === null) !== (tx.moneyOutPence === null)).toBe(
        true,
      );
      balance += (tx.moneyInPence ?? 0) - (tx.moneyOutPence ?? 0);
      expect(tx.runningBalancePence).toBe(balance);
    }
    expect(balance).toBe(truth.closingBalancePence);
    expect(s.assertions).toContainEqual(
      expect.objectContaining({ path: "/runStatus", expected: "completed" }),
    );
    expect(s.assertions).toContainEqual(
      expect.objectContaining({
        path: "/documents/0/outcome",
        expected: "reconciled",
      }),
    );
    expect(s.assertions).toContainEqual(
      expect.objectContaining({
        path: "/documents/0/transactionCount",
        expected: truth.transactions.length,
      }),
    );
    expect(
      s.assertions.some((a) => a.path.startsWith("/transactionsByKey/")),
    ).toBe(true);
    expect(
      s.assertions.filter((a) => a.path.startsWith("/proposalsByMerchant/"))
        .length,
    ).toBeGreaterThanOrEqual(4);
  }
});

it("fails the live oracle when printed negative balances or categorisation proposals disappear", () => {
  const scenario = listCorpusScenarios(root).find(
    (s) => s.id === "11-current-bank-statements/the-co-operative-bank",
  );
  if (!scenario) throw new Error("Missing Co-op fixture");
  const parsed = JSON.parse(
    readFileSync(join(root, scenario.id, "inputs/source.json"), "utf8"),
  );
  const categories = [
    "tools_and_equipment",
    "materials",
    "motor_and_fuel",
    "protective_clothing",
    "professional_fees",
    "personal",
    "personal",
  ];
  const merchants = [
    "rookvale power tools",
    "fable timber supplies",
    "merevale diesel fuel",
    "fable safety boots",
    "rookvale accountants",
    "merevale home cinema",
    "fable family groceries",
  ];
  const actual = projectRunResults({
    run: {
      status: "completed",
      settingsSnapshot: {},
      promptVersionIds: {},
      stepResults: [],
      requestSnapshots: [],
    },
    files: [
      {
        document: { sha256: scenario.inputs[0].sha256, documentType: "bank" },
        outcome: "reconciled",
        code: null,
        parsed,
      },
    ],
    proposals: merchants.map((merchantKey, i) => ({
      merchantKey,
      batchId: "test",
      outcome: categories[i] === "personal" ? "personal" : "proposed",
      category: categories[i] === "personal" ? null : categories[i],
    })),
  } as never);
  expect(compareCorpusActual(scenario, actual)).toEqual({
    status: "passed",
    diffs: [],
  });
  for (const tx of Object.values(actual.transactionsByKey))
    delete (tx as { runningBalancePence?: number }).runningBalancePence;
  expect(
    compareCorpusActual(scenario, actual).diffs.some((d) =>
      d.path.endsWith("/runningBalancePence"),
    ),
  ).toBe(true);
  actual.proposalsByMerchant = {};
  actual.proposalCount = 0;
  expect(
    compareCorpusActual(scenario, actual).diffs.some(
      (d) => d.path === "/proposalCount",
    ),
  ).toBe(true);
});
