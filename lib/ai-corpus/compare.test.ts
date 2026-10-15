import { expect, it } from "vitest";
import { compareCorpusActual } from "./compare";
import type { CorpusAssertion, CorpusScenario } from "./types";

function scenario(
  assertions: CorpusAssertion[],
  knownDefect = false,
): CorpusScenario {
  return {
    id: "example",
    version: "2.1.0",
    taxYear: "2025/26",
    resultType: "expected",
    executor: "live",
    inputs: [],
    assertions,
    knownDefect,
  };
}

it("matches exact integer pence and ISO dates while ignoring unasserted timestamps", () => {
  const assertions: CorpusAssertion[] = [
    { path: "/amountPence", operator: "eq", expected: 10001 },
    { path: "/date", operator: "eq", expected: "2025-09-28" },
  ];
  expect(
    compareCorpusActual(scenario(assertions), {
      amountPence: 10001,
      date: "2025-09-28",
      createdAt: "new",
    }),
  ).toEqual({ status: "passed", diffs: [] });
  const result = compareCorpusActual(scenario(assertions), {
    amountPence: 10000,
    date: "2026-09-28",
  });
  expect(result.status).toBe("failed");
  expect(result.diffs).toEqual([
    { path: "/amountPence", expected: 10001, actual: 10000, kind: "changed" },
    {
      path: "/date",
      expected: "2025-09-28",
      actual: "2026-09-28",
      kind: "changed",
    },
  ]);
});

it("reports missing and extra nested fields with source pointers", () => {
  const result = compareCorpusActual(
    scenario([
      {
        path: "/summary",
        operator: "eq",
        expected: { bank: 2, card: 1 },
        sourcePath: "expected.json#/summary",
      },
    ]),
    { summary: { bank: 2, cis: 1 } },
  );
  expect(result.diffs).toEqual([
    {
      path: "/summary/card",
      expected: 1,
      actual: null,
      kind: "missing",
      sourcePath: "expected.json#/summary",
    },
    {
      path: "/summary/cis",
      expected: null,
      actual: 1,
      kind: "extra",
      sourcePath: "expected.json#/summary",
    },
  ]);
});

it("checks absent fields and order-independent membership without broad snapshots", () => {
  const assertions: CorpusAssertion[] = [
    { path: "/identity", operator: "absent", expected: null },
    { path: "/batchCodes", operator: "contains", expected: "period_gap" },
  ];
  expect(
    compareCorpusActual(scenario(assertions), {
      batchCodes: ["other", "period_gap"],
      volatile: "ignored",
    }).status,
  ).toBe("passed");
  const result = compareCorpusActual(scenario(assertions), {
    identity: "QQ123456C",
    batchCodes: [],
  });
  expect(result.diffs).toEqual([
    { path: "/identity", expected: null, actual: "QQ123456C", kind: "extra" },
    {
      path: "/batchCodes",
      expected: "period_gap",
      actual: [],
      kind: "missing",
    },
  ]);
});

it("returns unreviewed for no assertions and known_defect for a matching recorded defect", () => {
  expect(compareCorpusActual(scenario([]), {}).status).toBe("unreviewed");
  expect(
    compareCorpusActual(
      scenario(
        [{ path: "/runStatus", operator: "eq", expected: "completed" }],
        true,
      ),
      { runStatus: "completed" },
    ).status,
  ).toBe("known_defect");
});

it("compares an explicitly asserted volatile field and supports one_of", () => {
  const result = compareCorpusActual(
    scenario([
      { path: "/createdAt", operator: "eq", expected: "original" },
      {
        path: "/proposal/outcome",
        operator: "one_of",
        expected: ["personal", "unplaceable"],
      },
    ]),
    { createdAt: "changed", proposal: { outcome: "unplaceable" } },
  );
  expect(result.diffs).toEqual([
    {
      path: "/createdAt",
      expected: "original",
      actual: "changed",
      kind: "changed",
    },
  ]);
});
