import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  parsedAt: "v1",
  rows: [
    {
      id: "batch-1",
      upload_link_id: "doc-1",
      removal_version: 0,
    },
  ],
  activeFiles: true,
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
      table === "document_batches"
        ? {
            select: () => ({
              eq: () => ({
                eq: async () => ({ data: state.rows, error: null }),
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
    target: {
      files: state.activeFiles
        ? [{ name: "cis.pdf", path: "private/cis.pdf" }]
        : [],
    },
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
  state.confirmation.evidence_version = "v1";
  state.rows = [
    {
      id: "batch-1",
      upload_link_id: "doc-1",
      removal_version: 0,
    },
  ];
  state.activeFiles = true;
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

  it("counts a repeated CIS link's live file once across receipt batches", async () => {
    state.rows.push({
      id: "batch-2",
      upload_link_id: "doc-1",
      removal_version: 0,
    });
    expect(await getCisReviewDraft("lead-1")).toMatchObject({
      reconciledFiles: 1,
      grossPence: 4_200_000,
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

  it("keeps existing timestamp confirmations valid after the text migration", async () => {
    state.parsedAt = "2026-09-29T12:00:00.000Z";
    state.confirmation.evidence_version = "2026-09-29 12:00:00+00";
    expect(await getCisReviewDraft("lead-1")).toMatchObject({
      status: "ready",
      confirmed: true,
    });
  });

  it("invalidates a prior confirmation when a CIS file is removed", async () => {
    state.rows[0].removal_version = 1;
    const draft = await getCisReviewDraft("lead-1");
    expect(draft).toMatchObject({
      status: "ready",
      confirmed: false,
      evidenceVersion: "v1:removed:batch-1:1",
      grossPence: 5_000_000,
      claimMaterials: false,
    });
  });

  it("requires no CIS confirmation after the final active file is removed", async () => {
    state.activeFiles = false;
    state.rows[0].removal_version = 1;
    expect(await getCisReviewDraft("lead-1")).toMatchObject({
      status: "not_required",
      confirmed: false,
      reconciledFiles: 0,
    });
  });
});
