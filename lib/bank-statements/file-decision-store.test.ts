import { beforeEach, describe, expect, it, vi } from "vitest";

const { getServiceSupabase } = vi.hoisted(() => ({
  getServiceSupabase: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ getServiceSupabase }));

import {
  listHeldFileDecisions,
  recordHeldFile,
  recordStatementReviewComplete,
} from "./file-decision-store";

beforeEach(() => vi.clearAllMocks());

describe("statement file decision store", () => {
  it("maps held rows without exposing any parsed content", async () => {
    const chain: Record<string, unknown> = {};
    chain.select = vi.fn(() => chain);
    chain.eq = vi.fn(() => chain);
    chain.order = vi.fn(async () => ({
      data: [
        {
          lead_id: "lead-1",
          batch_id: "batch-1",
          file_index: 2,
          file_path: "lead-1/batch-1/may.pdf",
          source_type: "bank",
          decided_at: "2026-09-17T10:00:00Z",
        },
      ],
      error: null,
    }));
    getServiceSupabase.mockReturnValue({ from: vi.fn(() => chain) });

    await expect(listHeldFileDecisions("batch-1")).resolves.toEqual([
      {
        leadId: "lead-1",
        batchId: "batch-1",
        fileIndex: 2,
        filePath: "lead-1/batch-1/may.pdf",
        sourceType: "bank",
        decidedAt: "2026-09-17T10:00:00Z",
      },
    ]);
  });

  it("fails closed when decisions cannot be read", async () => {
    const chain: Record<string, unknown> = {};
    chain.select = vi.fn(() => chain);
    chain.eq = vi.fn(() => chain);
    chain.order = vi.fn(async () => ({
      data: null,
      error: { message: "denied" },
    }));
    getServiceSupabase.mockReturnValue({ from: vi.fn(() => chain) });

    await expect(listHeldFileDecisions("batch-1")).resolves.toBeNull();
  });

  it("writes holds and completions idempotently", async () => {
    const upsert = vi.fn(async () => ({ error: null }));
    getServiceSupabase.mockReturnValue({ from: vi.fn(() => ({ upsert })) });

    await expect(
      recordHeldFile({
        leadId: "lead-1",
        batchId: "batch-1",
        fileIndex: 0,
        filePath: "lead-1/batch-1/may.pdf",
        sourceType: "bank",
      }),
    ).resolves.toBe(true);
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({ action: "hold", file_index: 0 }),
      { onConflict: "batch_id,file_index,action", ignoreDuplicates: true },
    );

    await expect(recordStatementReviewComplete("lead-1")).resolves.toBe(true);
    expect(upsert).toHaveBeenLastCalledWith(
      { lead_id: "lead-1" },
      { onConflict: "lead_id", ignoreDuplicates: true },
    );
  });
});
