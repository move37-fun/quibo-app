import { afterEach, describe, expect, it, vi } from "vitest";
import { asProposal } from "@/lib/expense-categorize/types";
import { dispositionKeys } from "@/lib/expense-form/scope";
import type { Answer } from "@/lib/live-questions/types";
import {
  type AdminLeadAnswersDependencies,
  loadAdminLeadAnswers,
} from "./lead-answers-data";

const TAX_YEAR = "2025-26";
const LEAD_OWNER = { kind: "lead", leadId: "lead-1" } as const;

function dependencies(
  proposals: Awaited<ReturnType<AdminLeadAnswersDependencies["loadProposals"]>>,
  answers: readonly Answer[] = [],
): AdminLeadAnswersDependencies {
  return {
    loadProposals: vi.fn(async () => proposals),
    questionStore: {
      listAnswers: vi.fn(async () => answers),
      listAnswerScopes: vi.fn(async () => new Map()),
      listMethodLocks: vi.fn(async () => []),
      listVehicles: vi.fn(async () => []),
    },
    dispositionStore: {
      listDispositions: vi.fn(async () => new Map()),
    },
  } as unknown as AdminLeadAnswersDependencies;
}

afterEach(() => vi.restoreAllMocks());

describe("loadAdminLeadAnswers", () => {
  it.each([
    [{ kind: "none" }, "none"],
    [{ kind: "awaiting_processing" }, "awaiting_processing"],
    [{ kind: "unavailable" }, "unavailable"],
  ] as const)("preserves proposal state %s", async (proposals, expected) => {
    const result = await loadAdminLeadAnswers(
      { leadId: "lead-1", taxYear: TAX_YEAR, owner: LEAD_OWNER },
      dependencies(proposals),
    );

    expect(result.proposalStatus).toBe(expected);
  });

  it("uses the shared review derivation and its category order for ready proposals", async () => {
    const proposal = asProposal({
      group: {
        merchantKey: "screwfix",
        exampleDescription: "SCREWFIX",
        lines: [
          {
            date: "2025-04-21",
            description: "SCREWFIX",
            moneyOutPence: 3_800,
          },
        ],
        totalPence: 3_800,
      },
      outcome: {
        kind: "proposed",
        category: "tools_and_equipment",
        confidence: "high",
        reason: "Trade tools.",
      },
    });
    const result = await loadAdminLeadAnswers(
      { leadId: "lead-1", taxYear: TAX_YEAR, owner: LEAD_OWNER },
      dependencies({
        kind: "ready",
        proposals: [proposal],
        missingMerchantKeys: [],
        batchId: "batch-1",
        fileNames: [],
        sourceBatches: [],
        fileFamilies: [],
        coverageFiles: [],
        fileCount: 1,
        uploadedAt: "2025-04-22T00:00:00.000Z",
        blockedFamilies: [],
      }),
    );

    expect(result.proposalStatus).toBe("ready");
    expect(result.expense.status).toBe("ready");
    if (result.expense.status !== "ready") throw new Error("Expected review");
    expect(result.expense.groups.map((group) => group.title)).toContain(
      "Tools & equipment",
    );
    expect(
      result.expense.groups
        .flatMap((group) => group.merchants)
        .flatMap((merchant) => merchant.transactions),
    ).toMatchObject([
      {
        date: "2025-04-21",
        description: "SCREWFIX",
        amountPence: 3_800,
        category: "tools_and_equipment",
      },
    ]);
  });

  it("keeps duplicate merchant lines distinct and applies each latest line decision", async () => {
    const line = {
      date: "2025-04-21",
      description: "SCREWFIX",
      moneyOutPence: 3_800,
    };
    const lines = [line, line];
    const [firstKey, secondKey] = dispositionKeys(lines);
    const decisions = new Map([
      [
        firstKey,
        {
          lineKey: firstKey,
          merchantKey: "screwfix",
          category: "materials" as const,
          workUsePercent: 55,
          exclusionReason: null,
          decidedBy: "line" as const,
          decidedAt: "2025-04-22T00:00:00.000Z",
        },
      ],
      [
        secondKey,
        {
          lineKey: secondKey,
          merchantKey: "screwfix",
          category: null,
          workUsePercent: 0,
          exclusionReason: null,
          decidedBy: "line" as const,
          decidedAt: "2025-04-22T00:00:00.000Z",
        },
      ],
    ]);
    const deps = dependencies({
      kind: "ready",
      proposals: [
        asProposal({
          group: {
            merchantKey: "screwfix",
            exampleDescription: "SCREWFIX",
            lines,
            totalPence: 7_600,
          },
          outcome: {
            kind: "proposed",
            category: "tools_and_equipment",
            confidence: "high",
            reason: "Trade tools.",
          },
        }),
      ],
      missingMerchantKeys: [],
      batchId: "batch-1",
      fileNames: [],
      sourceBatches: [],
      fileFamilies: [],
      coverageFiles: [],
      fileCount: 1,
      uploadedAt: "2025-04-22T00:00:00.000Z",
      blockedFamilies: [],
    });
    vi.mocked(deps.dispositionStore.listDispositions).mockResolvedValue(
      decisions,
    );

    const result = await loadAdminLeadAnswers(
      { leadId: "lead-1", taxYear: TAX_YEAR, owner: LEAD_OWNER },
      deps,
    );

    if (result.expense.status !== "ready") throw new Error("Expected review");
    const transactions = result.expense.groups
      .flatMap((group) => group.merchants)
      .flatMap((merchant) => merchant.transactions);
    expect(
      new Set(transactions.map((transaction) => transaction.id)).size,
    ).toBe(2);
    expect(
      transactions.map((transaction) => [
        transaction.category,
        transaction.workUsePercent,
        transaction.decision,
      ]),
    ).toEqual([
      ["materials", 55, "included"],
      [null, 0, "excluded"],
    ]);
  });

  it("keeps tax and vehicle answers available when no statements exist", async () => {
    const answers: Answer[] = [
      {
        questionId: "turnover_declared",
        kind: "turnover_declared",
        turnoverPence: 1_000_000,
        cisDeductedPence: 100_000,
      },
      {
        questionId: "vehicle_roster",
        kind: "vehicle_roster",
        vehicles: [{ id: "vehicle-1", label: "Transit", kind: "van" }],
      },
    ];
    const result = await loadAdminLeadAnswers(
      { leadId: "lead-1", taxYear: TAX_YEAR, owner: LEAD_OWNER },
      dependencies({ kind: "none" }, answers),
    );

    expect(result.proposalStatus).toBe("none");
    expect(result.taxAnswers).toEqual([answers[0]]);
    expect(result.vehicleAnswers).toEqual([answers[1]]);
  });

  it.each(["scope", "dispositions"] as const)(
    "marks expense data unavailable when the %s read fails",
    async (failedRead) => {
      const deps = dependencies({ kind: "none" });
      if (failedRead === "scope") {
        vi.mocked(deps.questionStore.listAnswerScopes).mockResolvedValue(null);
      } else {
        vi.mocked(deps.dispositionStore.listDispositions).mockResolvedValue(
          null,
        );
      }

      const result = await loadAdminLeadAnswers(
        { leadId: "lead-1", taxYear: TAX_YEAR, owner: LEAD_OWNER },
        deps,
      );

      expect(result.proposalStatus).toBe("none");
      expect(result.expense.status).toBe("unavailable");
      expect(result.answerStatus).toBe("ready");
    },
  );

  it("loads durable vehicle facts from the verified profile owner", async () => {
    const deps = dependencies({ kind: "none" });
    const owner = { kind: "profile", profileId: "profile-1" } as const;

    await loadAdminLeadAnswers(
      { leadId: "lead-1", taxYear: TAX_YEAR, owner },
      deps,
    );

    expect(deps.questionStore.listMethodLocks).toHaveBeenCalledWith(owner);
    expect(deps.questionStore.listVehicles).toHaveBeenCalledWith(owner);
  });
});
