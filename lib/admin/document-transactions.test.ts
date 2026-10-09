import { expect, it } from "vitest";
import type {
  CategorizeReview,
  ReviewLine,
} from "@/lib/categorize-review/types";
import { documentTransactions } from "./document-transactions";

const line: ReviewLine = {
  date: "2026-04-09",
  description: "SCREWFIX PAYMENT 123",
  amountPence: 2500,
  direction: "out",
  merchantKey: "screwfix",
  sourceFileIndex: 1,
  status: { kind: "personal", confidence: "high", reason: "Staff correction" },
};
const review: CategorizeReview = {
  attempted: true,
  totalOutPence: 5000,
  proposedTotalPence: 0,
  lines: [line, { ...line, sourceFileIndex: 0 }],
  incomeLines: [],
  groups: [
    {
      merchantKey: "screwfix",
      exampleDescription: line.description,
      totalPence: 5000,
      status: line.status,
      provenance: { kind: "corrected", by: "Staff" },
      modelStatus: {
        kind: "proposed",
        category: "materials",
        confidence: "high",
        reason: "Supplier of building materials",
      },
      lines: [line, { ...line, sourceFileIndex: 0 }],
    },
  ],
};

it("preserves source document indices and the original AI decision after a staff correction", () => {
  expect(documentTransactions({ kind: "ready", review })).toEqual({
    kind: "ready",
    rows: [1, 0].map((sourceFileIndex) => ({
      sourceFileIndex,
      name: "SCREWFIX PAYMENT 123",
      merchant: "screwfix",
      category: "Materials",
      reasoning: "Supplier of building materials",
    })),
  });
});

it("includes incoming lines without inventing an AI expense decision", () => {
  const result = documentTransactions({
    kind: "ready",
    review: {
      ...review,
      groups: [],
      lines: [],
      incomeLines: [
        {
          ...line,
          direction: "in",
          merchantKey: null,
          status: { kind: "income" },
        },
      ],
    },
  });
  expect(result).toMatchObject({
    kind: "ready",
    rows: [
      {
        merchant: "Not identified",
        category: "Not an expense",
        reasoning:
          "Money received or a card payment/credit; excluded from expense categorisation.",
      },
    ],
  });
});

it("keeps failures and processing states distinct from an empty transaction list", () => {
  expect(documentTransactions({ kind: "unavailable" })).toEqual({
    kind: "unavailable",
  });
  expect(
    documentTransactions({
      kind: "awaiting_processing",
      reason: "Missing statement",
    }),
  ).toEqual({ kind: "awaiting_processing", reason: "Missing statement" });
});

it("does not present a human-only decision as the AI answer", () => {
  expect(
    documentTransactions({
      kind: "ready",
      review: {
        ...review,
        groups: [{ ...review.groups[0], modelStatus: null }],
      },
    }),
  ).toMatchObject({
    kind: "ready",
    rows: [1, 0].map(() => ({
      category: "Not recorded",
      reasoning: "No original AI decision is recorded.",
    })),
  });
});
