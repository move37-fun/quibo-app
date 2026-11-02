import { expect, it } from "vitest";
import { projectRunResults } from "./project";

const hash = "a".repeat(64);
const bank = {
  document: {
    documentId: "doc-1",
    batchId: "batch-1",
    documentType: "bank",
    fileIndex: 0,
    sha256: hash,
    storageBucket: "bank-statements",
    storagePath: "test/case-1/bank.pdf",
    name: "bank.pdf",
    mimeType: "application/pdf",
    sizeBytes: 100,
  },
  outcome: "reconciled",
  code: null,
  parsed: {
    openingBalancePence: 20000,
    closingBalancePence: 10000,
    transactions: [
      {
        date: "2025-04-10",
        description: "SCREWFIX DIRECT",
        moneyInPence: null,
        moneyOutPence: 5000,
      },
      {
        date: "2025-04-10",
        description: "SCREWFIX DIRECT",
        moneyInPence: null,
        moneyOutPence: 5000,
      },
    ],
  },
  promptSha256: "prompt",
  schemaSha256: "schema",
  attempts: 1,
} as const;

function results(
  proposals: {
    merchantKey: string;
    outcome: string;
    category: string | null;
  }[] = [],
) {
  return {
    run: {
      id: "run-1",
      testLeadId: "case-1",
      status: "completed",
      manifest: [bank.document],
      promptVersionIds: {},
      settingsSnapshot: {},
      schemaHashes: {},
      createdBy: "admin-1",
      createdAt: "2026-10-14T00:00:00Z",
      startedAt: "2026-10-14T00:01:00Z",
      finishedAt: "2026-10-14T00:02:00Z",
      note: null,
      stepResults: [{ kind: "categorize", code: "period_gap" }],
      requestSnapshots: [],
      errors: [],
    },
    files: [bank],
    proposals: proposals.map((proposal) => ({
      batchId: "batch-1",
      ...proposal,
      confidence: null,
      reason: null,
      matched: null,
      modelCategory: null,
      modelConfidence: null,
      modelReason: null,
      modelPersonalReason: null,
      codeOverride: null,
      proposedBy: null,
    })),
  };
}

it("keeps identical transaction occurrences distinct and preserves exact pence", () => {
  const actual = projectRunResults(results() as never);
  expect(
    (actual.documents[0].parsed as typeof bank.parsed).transactions,
  ).toHaveLength(2);
  expect(
    (actual.documents[0].parsed as typeof bank.parsed).closingBalancePence,
  ).toBe(10000);
  expect(Object.keys(actual.transactionsByKey)).toEqual([
    `${hash}|2025-04-10|-5000|screwfix direct|1`,
    `${hash}|2025-04-10|-5000|screwfix direct|2`,
  ]);
  expect(actual.documents[0]).toHaveProperty("transactionCount", 2);
  expect(actual.batchCodes).toEqual(["period_gap"]);
});

it("maps source narratives to proposals independent of proposal row order", () => {
  const first = {
    merchantKey: "screwfix direct",
    outcome: "proposed",
    category: "tools_and_equipment",
  };
  const second = {
    merchantKey: "other merchant",
    outcome: "unplaceable",
    category: null,
  };
  const left = projectRunResults(results([second, first]) as never);
  const right = projectRunResults(results([first, second]) as never);
  expect(left.proposals).toEqual(right.proposals);
  expect(left.proposalsBySourceNarrative["SCREWFIX DIRECT"]).toMatchObject({
    outcome: "proposed",
    category: "tools_and_equipment",
  });
  expect(left.proposalCount).toBe(2);
});
