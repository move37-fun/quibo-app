import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ParsedStatementRecord } from "@/lib/bank-statements/parsed-store";
import type { ProposalRecord } from "@/lib/bank-statements/proposal-store";
import type { CisArrivalInput } from "./parse-progress";

const h = vi.hoisted(() => ({
  ids: ["bank", "card"] as string[] | null,
  parsed: [] as ParsedStatementRecord[] | null,
  proposals: [] as ProposalRecord[] | null,
  live: false,
  processingKnown: true,
  retry: false,
  cis: null as CisArrivalInput | null,
}));
vi.mock("@/lib/bank-statements/store", () => ({
  getBankStatementStore: () => ({
    listBatchIdsForLead: async () => h.ids,
    getBatch: async (id: string) => ({
      files: [
        {
          name: `${id}.pdf`,
          path: `${id}.pdf`,
          sourceType: id === "card" ? "credit_card" : "bank",
        },
      ],
    }),
  }),
}));
vi.mock("@/lib/bank-statements/parsed-store", () => ({
  getParsedStatementsForBatch: async (id: string) =>
    h.parsed?.filter((row) => row.batchId === id) ?? null,
}));
vi.mock("@/lib/bank-statements/proposal-store", () => ({
  getProposalsForBatch: async (id: string) =>
    h.proposals?.filter((row) => row.batchId === id) ?? null,
}));
vi.mock("@/lib/bank-statements/customer-processing", () => ({
  readCustomerProcessing: async () =>
    h.processingKnown
      ? {
          live: h.live,
          retries: h.retry ? [{ file_index: 0, claimed_at: null }] : [],
          sortingActive: false,
          queueState: null,
        }
      : null,
}));
vi.mock("@/lib/upload/cis-arrival", () => ({
  loadCisArrival: async () => h.cis,
}));

import { loadAiReviewCompletion } from "./ai-review-completion";

beforeEach(() => {
  h.ids = ["bank", "card"];
  h.live = false;
  h.processingKnown = true;
  h.retry = false;
  h.cis = {
    files: [{ name: "cis.pdf", state: "reconciled" }],
    receivedAt: "2026-01-01",
  };
  const common = {
    leadId: "lead",
    outcome: "reconciled" as const,
    reconCode: null,
    detail: null,
    model: "model",
    usage: null,
    parsedAt: "2026-01-01",
  };
  h.parsed = [
    {
      ...common,
      batchId: "bank",
      filePath: "bank.pdf",
      sourceType: "bank",
      parsed: {
        accountLabel: "Bank",
        accountNumberLast4: null,
        periodStart: "2025-04-06",
        periodEnd: "2025-05-05",
        openingBalancePence: 100_000,
        closingBalancePence: 99_000,
        transactions: [
          {
            date: "2025-04-10",
            description: "UNKNOWN BANK MERCHANT",
            moneyOutPence: 1_000,
            moneyInPence: null,
          },
        ],
        unreadable: [],
      },
    },
    {
      ...common,
      batchId: "card",
      filePath: "card.pdf",
      sourceType: "credit_card",
      parsed: {
        cardLabel: "Card",
        periodStart: "2025-04-06",
        periodEnd: "2025-05-05",
        previousBalancePence: 0,
        newBalancePence: 1_000,
        transactions: [
          {
            date: "2025-04-10",
            description: "UNKNOWN CARD MERCHANT",
            purchasePence: 1_000,
            paymentOrCreditPence: null,
          },
        ],
        unreadable: [],
      },
    },
  ];
  h.proposals = ["bank", "card"].map((id) => ({
    batchId: id,
    leadId: "lead",
    taxYear: "2025/26",
    merchantKey: `unknown ${id} merchant`,
    outcome: "unplaceable",
    category: null,
    confidence: null,
    reason: "Unknown merchant.",
    matched: null,
    model: "model",
    usage: null,
    proposedAt: "2026-01-01",
    proposedBy: null,
  }));
});

describe("live AI review completion read", () => {
  it("finishes bank, card and CIS review with unrecognised merchants", async () => {
    expect(await loadAiReviewCompletion("lead")).toBe(true);
  });
  it("does not treat the first bank proposal as completion of the card job", async () => {
    h.proposals = (h.proposals ?? []).filter((row) => row.batchId === "bank");
    expect(await loadAiReviewCompletion("lead")).toBe(false);
  });
  it("blocks a new active upload despite earlier saved proposals", async () => {
    h.ids?.push("new-bank");
    expect(await loadAiReviewCompletion("lead")).toBe(false);
  });
  it("blocks CIS still being parsed", async () => {
    if (!h.cis) throw new Error("Missing CIS fixture");
    h.cis.files = [{ name: "cis.pdf", state: "reading" }];
    expect(await loadAiReviewCompletion("lead")).toBe(false);
  });
  it("blocks a claimed job even if an earlier result already exists", async () => {
    h.live = true;
    expect(await loadAiReviewCompletion("lead")).toBe(false);
  });
  it("blocks an explicit retry awaiting its job", async () => {
    h.retry = true;
    expect(await loadAiReviewCompletion("lead")).toBe(false);
  });
  it.each(["ids", "parsed", "proposals", "processing", "cis"])(
    "fails closed when %s cannot be read",
    async (part) => {
      if (part === "ids") h.ids = null;
      if (part === "parsed") h.parsed = null;
      if (part === "proposals") h.proposals = null;
      if (part === "processing") h.processingKnown = false;
      if (part === "cis" && h.cis) h.cis.stateReadFailed = true;
      expect(await loadAiReviewCompletion("lead")).toBe(false);
    },
  );
});
