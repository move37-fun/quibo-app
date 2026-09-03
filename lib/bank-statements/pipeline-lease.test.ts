import { beforeEach, describe, expect, it, vi } from "vitest";

const insert = vi.fn();
const update = vi.fn();
const select = vi.fn();

// Same mocking style as lib/bank-statements/parsed-store.test.ts and
// proposal-store.test.ts: mock the whole module so each test controls exactly what
// the (fake) client returns, with no real network involved. `select` is added
// beyond the brief's sketch of `insert`/`update` because countPipelineClaims reads
// via `head: true` counts.
vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: () => ({
    from: () => ({
      insert: (row: unknown) => insert(row),
      update: (patch: unknown) => update(patch),
      select: (columns: unknown, opts?: unknown) => select(columns, opts),
    }),
  }),
}));

import {
  BATCH_WIDE_FILE_INDEX,
  claimPipelineStep,
  countPipelineClaims,
  expireStalePipelineClaims,
  finishPipelineStep,
} from "./pipeline-lease";

beforeEach(() => {
  insert.mockReset();
  update.mockReset();
  select.mockReset();
});

const parseClaim = {
  batchId: "11111111-1111-1111-1111-111111111111",
  leadId: "22222222-2222-2222-2222-222222222222",
  step: "parse" as const,
  fileIndex: 0,
  hop: 0,
};

describe("claimPipelineStep", () => {
  it("claims a free step", async () => {
    insert.mockReturnValue({
      select: () => ({
        single: async () => ({ data: { id: "claim-1" }, error: null }),
      }),
    });

    await expect(claimPipelineStep(parseClaim)).resolves.toEqual({
      kind: "claimed",
      id: "claim-1",
    });
  });

  it("reports a live claim held elsewhere rather than throwing", async () => {
    // 23505 is Postgres' unique-violation code. The partial index turning a race
    // into this error IS the lock; a throw here would surface as a 500 on a path
    // whose correct behaviour is to stop quietly.
    insert.mockReturnValue({
      select: () => ({
        single: async () => ({ data: null, error: { code: "23505" } }),
      }),
    });

    await expect(claimPipelineStep(parseClaim)).resolves.toEqual({
      kind: "already_claimed",
    });
  });

  it("reports any other write failure as unavailable, never as claimed", async () => {
    // Fail-closed: an unavailable verdict must stop the pipeline. Treating a write
    // error as a successful claim would transmit with no lock and no record.
    insert.mockReturnValue({
      select: () => ({
        single: async () => ({ data: null, error: { code: "08006" } }),
      }),
    });

    await expect(claimPipelineStep(parseClaim)).resolves.toEqual({
      kind: "unavailable",
    });
  });

  it("uses -1 for a batch-wide step so the unique index still bites", async () => {
    insert.mockReturnValue({
      select: () => ({
        single: async () => ({ data: { id: "claim-2" }, error: null }),
      }),
    });

    await claimPipelineStep({
      ...parseClaim,
      step: "categorise",
      fileIndex: BATCH_WIDE_FILE_INDEX,
    });

    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({ step: "categorise", file_index: -1 }),
    );
    expect(BATCH_WIDE_FILE_INDEX).toBe(-1);
  });
});

describe("finishPipelineStep", () => {
  it("releases the lease so a retry can claim again", async () => {
    update.mockReturnValue({ eq: async () => ({ error: null }) });

    await expect(
      finishPipelineStep("claim-1", "succeeded", null),
    ).resolves.toBe(true);
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "succeeded", detail: null }),
    );
    // finished_at must be stamped, or a released row is indistinguishable from a
    // live one in the audit trail.
    expect(update.mock.calls[0][0]).toHaveProperty("finished_at");
  });

  it("returns false and logs rather than throwing on a write failure", async () => {
    // A held lease after a failed release blocks the admin fallback until the TTL,
    // so this is logged loudly — but it runs inside waitUntil with no request to
    // fail, so it must not throw.
    update.mockReturnValue({ eq: async () => ({ error: { message: "x" } }) });

    await expect(
      finishPipelineStep("claim-1", "failed", "read_failed"),
    ).resolves.toBe(false);
  });
});

describe("expireStalePipelineClaims", () => {
  it("only expires claims older than the TTL", async () => {
    const eq2 = vi.fn().mockReturnValue({ lt: async () => ({ error: null }) });
    const eq1 = vi.fn().mockReturnValue({ eq: eq2 });
    update.mockReturnValue({ eq: eq1 });

    await expireStalePipelineClaims(parseClaim.batchId);

    // Scoped to this batch AND to live claims AND to rows past the TTL. Dropping
    // any one of the three would expire a lease held by a runner that is still
    // working, and two runners would then transmit the same document.
    expect(eq1).toHaveBeenCalledWith("batch_id", parseClaim.batchId);
    expect(eq2).toHaveBeenCalledWith("outcome", "claimed");
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "expired" }),
    );
  });
});

/**
 * Stubs for the two filter-chain shapes countPipelineClaims uses, following the
 * same nested-callback style as the expireStalePipelineClaims test above (never a
 * `.then`-bearing "thenable" object — Biome's noThenProperty rule rejects those,
 * and the real query builder is always driven by an explicit terminal call here).
 *
 * `singleFilterResult` covers a query with exactly one filter before the result
 * (`.eq("batch_id", …)` or `.gte("created_at", …)` alone); `doubleFilterResult`
 * covers the two-filter lead-batches read (`.eq("lead_id", …).gte("created_at", …)`).
 */
function singleFilterResult(result: Record<string, unknown>) {
  const terminal = async () => result;
  return { eq: terminal, gte: terminal };
}

function doubleFilterResult(result: Record<string, unknown>) {
  return { eq: () => ({ gte: async () => result }) };
}

/** Sets up the three reads countPipelineClaims makes, in call order: batch total,
 * this lead's batch ids in the last 24h, then the global 24h total. */
function mockCounts({
  batch,
  leadBatches,
  today,
}: {
  batch: number;
  leadBatches: number;
  today: number;
}) {
  select
    .mockReturnValueOnce(singleFilterResult({ count: batch, error: null }))
    .mockReturnValueOnce(
      doubleFilterResult({
        data: Array.from({ length: leadBatches }, (_, i) => ({
          batch_id: `batch-${i}`,
        })),
        error: null,
      }),
    )
    .mockReturnValueOnce(singleFilterResult({ count: today, error: null }));
}

/** Same three reads, but one of them fails — the others succeed so the test proves
 * a SINGLE bad read is enough to fail the whole count closed. */
function mockCountsWithFailureOn(
  which: "stepsForBatch" | "batchesForLeadToday" | "stepsToday",
) {
  const ok = singleFilterResult({ count: 0, error: null });
  const okData = doubleFilterResult({ data: [], error: null });
  const failCount = singleFilterResult({
    count: null,
    error: { message: "x" },
  });
  const failData = doubleFilterResult({ data: null, error: { message: "x" } });

  select
    .mockReturnValueOnce(which === "stepsForBatch" ? failCount : ok)
    .mockReturnValueOnce(which === "batchesForLeadToday" ? failData : okData)
    .mockReturnValueOnce(which === "stepsToday" ? failCount : ok);
}

describe("countPipelineClaims", () => {
  it("returns null when any of the three counts cannot be read", async () => {
    // Fail-closed. Counting a failed read as zero would disable EVERY ceiling
    // exactly when the database is unhealthy — the moment a loop is most likely.
    // The runner treats null as "stop", so this is the safe direction.
    mockCountsWithFailureOn("stepsToday");

    await expect(
      countPipelineClaims(parseClaim.batchId, parseClaim.leadId),
    ).resolves.toBeNull();
  });

  it("returns all three counts when the reads succeed", async () => {
    mockCounts({ batch: 4, leadBatches: 1, today: 22 });

    await expect(
      countPipelineClaims(parseClaim.batchId, parseClaim.leadId),
    ).resolves.toEqual({
      stepsForBatch: 4,
      batchesForLeadToday: 1,
      stepsToday: 22,
    });
  });
});
