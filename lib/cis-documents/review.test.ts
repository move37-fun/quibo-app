import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  parsedAt: "v1",
  confirmation: {
    evidence_version: "v1",
    gross_pence: 4_200_000,
    deducted_pence: 840_000,
    materials_pence: 25_000,
    claim_materials: true,
  },
}));

vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: () => ({
    from: (table: string) =>
      table === "cis_documents"
        ? {
            select: () => ({
              eq: () => ({
                or: async () => ({ data: [{ id: "doc-1" }], error: null }),
              }),
            }),
          }
        : {
            select: () => ({
              eq: () => ({
                order: () => ({
                  limit: () => ({
                    maybeSingle: async () => ({
                      data: state.confirmation,
                      error: null,
                    }),
                  }),
                }),
              }),
            }),
          },
  }),
}));
vi.mock("./parse-target", () => ({
  getCisParseTarget: async () => ({
    ok: true,
    target: { files: [{ name: "cis.pdf", path: "private/cis.pdf" }] },
  }),
}));
vi.mock("./parsed-store", () => ({
  getParsedCisStatementsForDocument: async () => [
    {
      filePath: "private/cis.pdf",
      outcome: "reconciled",
      parsed: {
        grossPence: 5_000_000,
        deductedPence: 1_000_000,
        materialsPence: 20_000,
      },
      parsedAt: state.parsedAt,
    },
  ],
}));
vi.mock("./pipeline-lease", () => ({
  readCisPipelineActivity: async () => ({ liveClaim: null }),
}));
vi.mock("./pipeline-status", () => ({
  summarizeCisFiles: () => [{ path: "private/cis.pdf", state: "reconciled" }],
}));

import { getCisReviewDraft } from "./review";

beforeEach(() => {
  state.parsedAt = "v1";
});

describe("getCisReviewDraft", () => {
  it("uses saved figures for the current evidence version", async () => {
    const draft = await getCisReviewDraft("lead-1");
    expect(draft).toMatchObject({
      status: "ready",
      confirmed: true,
      grossPence: 4_200_000,
      deductedPence: 840_000,
      materialsPence: 25_000,
      claimMaterials: true,
    });
  });

  it("does not carry a prior confirmation onto new evidence", async () => {
    state.parsedAt = "v2";
    const draft = await getCisReviewDraft("lead-1");
    expect(draft).toMatchObject({
      status: "ready",
      confirmed: false,
      grossPence: 5_000_000,
      deductedPence: 1_000_000,
      materialsPence: 20_000,
      claimMaterials: false,
    });
  });
});
