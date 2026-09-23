import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAX_PIPELINE_STEPS_PER_BATCH,
  PIPELINE_LEASE_TTL_MS,
  PIPELINE_RESUME_GIVE_UP_AFTER_MS,
  PIPELINE_STALL_AFTER_MS,
} from "@/config/auto-pipeline";

const insert = vi.fn();
const update = vi.fn();
const select = vi.fn();

// getServiceSupabase is called internally (not injected) by every function in this
// module, so mock the module to control "unconfigured" (null) vs a fake client per
// test — SAME pattern as lib/bank-statements/parsed-store.test.ts and
// proposal-store.test.ts: `vi.fn()` + `vi.mocked`, not a factory that always
// returns a client. A fixed factory (this file's first draft) made
// getServiceSupabase() unable to ever return null, so the fail-closed
// "Supabase not configured" branch of all four exported functions was untestable —
// see the per-`describe` "when Supabase is unconfigured" cases below.
vi.mock("@/lib/supabase/server", () => ({ getServiceSupabase: vi.fn() }));

import { getServiceSupabase } from "@/lib/supabase/server";
import {
  BATCH_WIDE_FILE_INDEX,
  claimPipelineStep,
  countPipelineClaims,
  expireStalePipelineClaims,
  finishPipelineStep,
  listStalledPipelineBatches,
  readBatchClaimActivity,
} from "./pipeline-lease";

const mockGetClient = vi.mocked(getServiceSupabase);

/** Fake client whose `.from()` delegates to the module-level insert/update/select
 * spies, so every existing test body configures behaviour exactly as before —
 * only the wiring from getServiceSupabase() to this object changed. */
const fakeClient = {
  from: () => ({
    insert: (row: unknown) => insert(row),
    update: (patch: unknown) => update(patch),
    select: (columns: unknown, opts?: unknown) => select(columns, opts),
  }),
} as unknown as SupabaseClient;

beforeEach(() => {
  insert.mockReset();
  update.mockReset();
  select.mockReset();
  mockGetClient.mockReset();
  // Configured by default; each "unconfigured" test overrides this to null.
  mockGetClient.mockReturnValue(fakeClient);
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

  it("reports unavailable, never claimed, when Supabase is unconfigured", async () => {
    mockGetClient.mockReturnValue(null);

    await expect(claimPipelineStep(parseClaim)).resolves.toEqual({
      kind: "unavailable",
    });
    expect(insert).not.toHaveBeenCalled();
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

  it("returns false, never true, when Supabase is unconfigured", async () => {
    mockGetClient.mockReturnValue(null);

    await expect(
      finishPipelineStep("claim-1", "succeeded", null),
    ).resolves.toBe(false);
    expect(update).not.toHaveBeenCalled();
  });
});

describe("expireStalePipelineClaims", () => {
  it("only expires claims older than the TTL", async () => {
    // `lt` is a real spy (not a bare arrow returning a fixed result) so we can
    // assert what column and cutoff it was called with — the previous version of
    // this test only checked eq1/eq2 and let ANY `.lt(...)` call through, so
    // dropping the whole clause, inverting it to `.gt`, or filtering on the wrong
    // column all still passed.
    const lt = vi.fn().mockResolvedValue({ error: null });
    const eq2 = vi.fn().mockReturnValue({ lt });
    const eq1 = vi.fn().mockReturnValue({ eq: eq2 });
    update.mockReturnValue({ eq: eq1 });

    const before = Date.now();
    await expireStalePipelineClaims(parseClaim.batchId);
    const after = Date.now();

    // Scoped to this batch AND to live claims AND to rows past the TTL. Dropping
    // any one of the three would expire a lease held by a runner that is still
    // working, and two runners would then transmit the same document.
    expect(eq1).toHaveBeenCalledWith("batch_id", parseClaim.batchId);
    expect(eq2).toHaveBeenCalledWith("outcome", "claimed");
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "expired" }),
    );

    expect(lt).toHaveBeenCalledTimes(1);
    const [column, cutoffIso] = lt.mock.calls[0] as [string, string];
    expect(column).toBe("created_at");

    // The cutoff must land EXACTLY at (now - TTL), bounded both directions by the
    // instant the call ran. Spec §10 requires both: a claim past the TTL must be
    // takeable, and one still inside it must not.
    //   - Too RECENT a cutoff (e.g. `Date.now()` with no TTL subtracted, or the
    //     sign flipped) would catch a brand-new claim too — a row still well
    //     inside its lease would read as stale and get stolen from a runner that
    //     is still working. The upper bound below catches that.
    //   - Too OLD a cutoff (e.g. subtracting the TTL twice) would let a claim
    //     that has genuinely outlived its TTL keep looking "live" — the lower
    //     bound below catches that.
    const cutoffMs = new Date(cutoffIso).getTime();
    expect(cutoffMs).toBeLessThanOrEqual(after - PIPELINE_LEASE_TTL_MS);
    expect(cutoffMs).toBeGreaterThanOrEqual(before - PIPELINE_LEASE_TTL_MS);
  });

  it("does nothing (and never calls update) when Supabase is unconfigured", async () => {
    mockGetClient.mockReturnValue(null);

    await expireStalePipelineClaims(parseClaim.batchId);

    expect(update).not.toHaveBeenCalled();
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

/**
 * The lead-batches read chains a third call, `.limit(200)` — the truncation
 * tripwire — after `.eq().gte()`, so the stub must carry the chain one link
 * further than `singleFilterResult`'s two-deep shape.
 */
function doubleFilterResult(result: Record<string, unknown>) {
  return { eq: () => ({ gte: () => ({ limit: async () => result }) }) };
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

  it.each([
    ["stepsForBatch", "count: null with no error on the batch total"],
    ["stepsToday", "count: null with no error on the 24h total"],
  ] as const)(
    "returns null, never zero-filling %s, on a null count with a FALSY error",
    async (which, _label) => {
      // `count: "exact"` should never return null alongside a falsy error — the
      // error branch above should always have fired first — but IF it ever does,
      // `?? 0` would zero-fill a spend ceiling exactly when the read is unhealthy,
      // which is the one thing this module's header forbids. This is the
      // defensive backstop for that shouldn't-happen case, not the primary path.
      const nullNoError = singleFilterResult({ count: null, error: null });
      const ok = singleFilterResult({ count: 0, error: null });
      const okData = doubleFilterResult({ data: [], error: null });

      select
        .mockReturnValueOnce(which === "stepsForBatch" ? nullNoError : ok)
        .mockReturnValueOnce(okData)
        .mockReturnValueOnce(which === "stepsToday" ? nullNoError : ok);

      await expect(
        countPipelineClaims(parseClaim.batchId, parseClaim.leadId),
      ).resolves.toBeNull();
    },
  );

  it("logs a tripwire, but still returns a count, when the lead-batches read hits the 200-row limit", async () => {
    // A silent PostgREST truncation carries error: null, so under-counting distinct
    // batches here would RELAX the per-lead ceiling with nothing else to notice —
    // fail-open, same class as the null-count case above. The console.error is
    // what turns that silent truncation into a visible one; it does not itself
    // stop the pipeline; every insert is bounded well under 200 rows by the caps
    // (see the comment on `.limit(200)`), so reaching the limit at all is the
    // signal worth surfacing.
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const rows = Array.from({ length: 200 }, (_, i) => ({
      batch_id: `batch-${i}`,
    }));

    select
      .mockReturnValueOnce(singleFilterResult({ count: 1, error: null }))
      .mockReturnValueOnce(doubleFilterResult({ data: rows, error: null }))
      .mockReturnValueOnce(singleFilterResult({ count: 1, error: null }));

    const result = await countPipelineClaims(
      parseClaim.batchId,
      parseClaim.leadId,
    );

    expect(result).toEqual({
      stepsForBatch: 1,
      batchesForLeadToday: 200,
      stepsToday: 1,
    });
    expect(errorSpy).toHaveBeenCalledWith(
      "[pipeline] lead claim rows hit the read limit; count may be truncated",
      expect.objectContaining({ batchId: parseClaim.batchId }),
    );
    errorSpy.mockRestore();
  });

  it("returns null, never a zero-filled count, when Supabase is unconfigured", async () => {
    mockGetClient.mockReturnValue(null);

    await expect(
      countPipelineClaims(parseClaim.batchId, parseClaim.leadId),
    ).resolves.toBeNull();
    expect(select).not.toHaveBeenCalled();
  });

  it("EXCLUDES the batch being advanced from batchesForLeadToday", async () => {
    // Off by one in the direction that strands a customer. The lead's rows include
    // this batch's own claims the moment its first hop lands, so counting them made
    // the third batch of a day parse exactly ONE file and then stop with
    // cap_exceeded — half-parsed, and only an admin click could finish it, on a
    // re-upload MAX_PIPELINE_BATCHES_PER_LEAD_PER_DAY's own comment calls expected.
    // Two OTHER batches here, so batch three is admitted for its whole run.
    select
      .mockReturnValueOnce(singleFilterResult({ count: 1, error: null }))
      .mockReturnValueOnce(
        doubleFilterResult({
          data: [
            { batch_id: "batch-a" },
            { batch_id: parseClaim.batchId },
            { batch_id: "batch-b" },
            { batch_id: parseClaim.batchId },
          ],
          error: null,
        }),
      )
      .mockReturnValueOnce(singleFilterResult({ count: 9, error: null }));

    await expect(
      countPipelineClaims(parseClaim.batchId, parseClaim.leadId),
    ).resolves.toEqual({
      stepsForBatch: 1,
      batchesForLeadToday: 2,
      stepsToday: 9,
    });
  });

  it("counts zero other batches when only this one has claimed today", async () => {
    // The first hop of a lead's first batch: its own claim row is already there, and
    // must not read as "this lead has run a batch today".
    select
      .mockReturnValueOnce(singleFilterResult({ count: 1, error: null }))
      .mockReturnValueOnce(
        doubleFilterResult({
          data: [{ batch_id: parseClaim.batchId }],
          error: null,
        }),
      )
      .mockReturnValueOnce(singleFilterResult({ count: 1, error: null }));

    await expect(
      countPipelineClaims(parseClaim.batchId, parseClaim.leadId),
    ).resolves.toEqual({
      stepsForBatch: 1,
      batchesForLeadToday: 0,
      stepsToday: 1,
    });
  });
});

/** ms-ago helper — every case here is relative to now. */
const iso = (msAgo: number) => new Date(Date.now() - msAgo).toISOString();

describe("readBatchClaimActivity", () => {
  const BATCH = "33333333-3333-3333-3333-333333333333";

  /** `select(...).eq(...)` resolving to these rows. */
  const rows = (
    data: unknown[] | null,
    error: { message: string } | null = null,
  ) =>
    select.mockReturnValue({
      eq: () => Promise.resolve({ data, error }),
    });

  it("counts every row, whatever its outcome — that is the hop position", async () => {
    rows([
      {
        created_at: iso(500_000),
        finished_at: iso(490_000),
        outcome: "succeeded",
      },
      {
        created_at: iso(400_000),
        finished_at: iso(390_000),
        outcome: "failed",
      },
      {
        created_at: iso(300_000),
        finished_at: iso(290_000),
        outcome: "expired",
      },
    ]);

    const activity = await readBatchClaimActivity(BATCH);

    expect(activity?.rowCount).toBe(3);
    expect(activity?.liveClaim).toBe(false);
  });

  it("reports a live claim while one is held inside the lease TTL", async () => {
    rows([
      {
        created_at: iso(PIPELINE_LEASE_TTL_MS / 2),
        finished_at: null,
        outcome: "claimed",
      },
    ]);

    await expect(readBatchClaimActivity(BATCH)).resolves.toMatchObject({
      liveClaim: true,
    });
  });

  it("does not report a claim held PAST the TTL as live", async () => {
    // A crashed runner. `expireStalePipelineClaims` frees it on the next claim
    // attempt, so a resume must be allowed to make that attempt.
    rows([
      {
        created_at: iso(PIPELINE_LEASE_TTL_MS + 1_000),
        finished_at: null,
        outcome: "claimed",
      },
    ]);

    await expect(readBatchClaimActivity(BATCH)).resolves.toMatchObject({
      liveClaim: false,
    });
  });

  it("takes the latest of finished_at and created_at as the last activity", async () => {
    const finished = iso(10_000);
    rows([
      { created_at: iso(90_000), finished_at: finished, outcome: "succeeded" },
      { created_at: iso(50_000), finished_at: null, outcome: "expired" },
    ]);

    await expect(readBatchClaimActivity(BATCH)).resolves.toMatchObject({
      lastActivityAt: finished,
    });
  });

  it("reports no activity for a batch the pipeline never touched", async () => {
    rows([]);

    await expect(readBatchClaimActivity(BATCH)).resolves.toEqual({
      rowCount: 0,
      liveClaim: false,
      lastActivityAt: null,
    });
  });

  it("returns null on a read error rather than an empty activity", async () => {
    // FAIL-CLOSED. An empty activity reads as "never started, nothing in flight",
    // which is precisely the state that invites a dispatch.
    rows(null, { message: "boom" });

    await expect(readBatchClaimActivity(BATCH)).resolves.toBeNull();
  });

  it("returns null when Supabase is unconfigured", async () => {
    mockGetClient.mockReturnValue(null);

    await expect(readBatchClaimActivity(BATCH)).resolves.toBeNull();
  });
});

describe("listStalledPipelineBatches", () => {
  const A = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
  const B = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";

  /** `select(...).gte(...).limit(...)` resolving to these rows. */
  const rows = (
    data: unknown[] | null,
    error: { message: string } | null = null,
  ) =>
    select.mockReturnValue({
      gte: () => ({ limit: () => Promise.resolve({ data, error }) }),
    });

  it("returns a batch whose last activity is older than the stall threshold", async () => {
    rows([
      {
        batch_id: A,
        created_at: iso(PIPELINE_STALL_AFTER_MS + 60_000),
        finished_at: iso(PIPELINE_STALL_AFTER_MS + 30_000),
        outcome: "succeeded",
      },
    ]);

    await expect(listStalledPipelineBatches()).resolves.toEqual([A]);
  });

  it("skips a batch that is still moving", async () => {
    rows([
      {
        batch_id: A,
        created_at: iso(5_000),
        finished_at: iso(1_000),
        outcome: "succeeded",
      },
    ]);

    await expect(listStalledPipelineBatches()).resolves.toEqual([]);
  });

  it("skips a batch holding a live claim, however old its other rows", async () => {
    rows([
      {
        batch_id: A,
        created_at: iso(PIPELINE_STALL_AFTER_MS + 600_000),
        finished_at: iso(PIPELINE_STALL_AFTER_MS + 500_000),
        outcome: "succeeded",
      },
      {
        batch_id: A,
        created_at: iso(30_000),
        finished_at: null,
        outcome: "claimed",
      },
    ]);

    await expect(listStalledPipelineBatches()).resolves.toEqual([]);
  });

  it("treats a claim held past the lease TTL as stalled, not live", async () => {
    rows([
      {
        batch_id: A,
        created_at: iso(PIPELINE_LEASE_TTL_MS + 60_000),
        finished_at: null,
        outcome: "claimed",
      },
    ]);

    await expect(listStalledPipelineBatches()).resolves.toEqual([A]);
  });

  it("orders the most recently stalled batch first", async () => {
    // Both inside PIPELINE_RESUME_GIVE_UP_AFTER_MS on purpose: this test is about
    // ORDER, not eligibility. A used to sit an hour back, which was incidental to
    // what it asserts and became a retired candidate once the give-up window landed.
    rows([
      {
        batch_id: A,
        created_at: iso(900_000),
        finished_at: iso(840_000),
        outcome: "succeeded",
      },
      {
        batch_id: B,
        created_at: iso(200_000),
        finished_at: iso(150_000),
        outcome: "succeeded",
      },
    ]);

    // B stalled more recently, so its customer is likeliest to still be waiting —
    // which matters because the caller resumes only the first N.
    await expect(listStalledPipelineBatches()).resolves.toEqual([B, A]);
  });

  it("still lists a stalled batch below the hop ceiling", async () => {
    // One row short of the ceiling: still a genuine candidate for a resume.
    const stepCount = MAX_PIPELINE_STEPS_PER_BATCH - 1;
    rows(
      Array.from({ length: stepCount }, (_, i) => ({
        batch_id: A,
        created_at: iso(PIPELINE_STALL_AFTER_MS + 60_000 + i),
        finished_at: iso(PIPELINE_STALL_AFTER_MS + 30_000 + i),
        outcome: "succeeded",
      })),
    );

    await expect(listStalledPipelineBatches()).resolves.toEqual([A]);
  });

  it("EXCLUDES a batch that has reached the hop ceiling — the unthrottled-alert fix", async () => {
    // A batch at MAX_PIPELINE_STEPS_PER_BATCH claim rows cannot be finished by
    // another hop: `resumeBatch` would only refuse it again and fire an unthrottled
    // ops SMS on every sweep. It must never reach the candidate list, however
    // stalled it looks otherwise.
    rows(
      Array.from({ length: MAX_PIPELINE_STEPS_PER_BATCH }, (_, i) => ({
        batch_id: A,
        created_at: iso(PIPELINE_STALL_AFTER_MS + 60_000 + i),
        finished_at: iso(PIPELINE_STALL_AFTER_MS + 30_000 + i),
        outcome: "succeeded",
      })),
    );

    await expect(listStalledPipelineBatches()).resolves.toEqual([]);
  });

  it("excludes only the batch at the ceiling, keeping a genuinely stalled sibling", async () => {
    const atCeiling = Array.from(
      { length: MAX_PIPELINE_STEPS_PER_BATCH },
      (_, i) => ({
        batch_id: A,
        created_at: iso(PIPELINE_STALL_AFTER_MS + 60_000 + i),
        finished_at: iso(PIPELINE_STALL_AFTER_MS + 30_000 + i),
        outcome: "succeeded",
      }),
    );
    rows([
      ...atCeiling,
      {
        batch_id: B,
        created_at: iso(PIPELINE_STALL_AFTER_MS + 60_000),
        finished_at: iso(PIPELINE_STALL_AFTER_MS + 30_000),
        outcome: "succeeded",
      },
    ]);

    await expect(listStalledPipelineBatches()).resolves.toEqual([B]);
  });

  it("drops a batch that has been stuck past the give-up window, though it is nowhere near the ceiling", async () => {
    // ⛔ THE LOOP THIS EXISTS TO CLOSE. A failed dispatch writes NO claim row, so a
    // batch whose dispatch keeps failing has its `stepCount` frozen at one and can
    // never be retired by the ceiling test above. Before the give-up window, the
    // sweep re-attempted it every minute for the full 24-hour scan, which at a
    // one-minute cron is ~1,440 identical attempts a day, each formerly an ops SMS.
    rows([
      {
        batch_id: A,
        created_at: iso(PIPELINE_RESUME_GIVE_UP_AFTER_MS + 60_000),
        finished_at: iso(PIPELINE_RESUME_GIVE_UP_AFTER_MS + 30_000),
        outcome: "succeeded",
      },
    ]);

    await expect(listStalledPipelineBatches()).resolves.toEqual([]);
  });

  it("still returns a batch stuck for less than the give-up window", async () => {
    // The window must not retire a transient fault. One claim row, well inside the
    // window: a redeploy or a brief 503 still gets its retries.
    rows([
      {
        batch_id: A,
        created_at: iso(PIPELINE_RESUME_GIVE_UP_AFTER_MS - 60_000),
        finished_at: iso(PIPELINE_RESUME_GIVE_UP_AFTER_MS - 90_000),
        outcome: "succeeded",
      },
    ]);

    await expect(listStalledPipelineBatches()).resolves.toEqual([A]);
  });

  it("measures the give-up window from the batch's LAST row, so claiming a step resets it", async () => {
    // A batch that is genuinely advancing must never be retired by this window,
    // however old its first row. `lastAt` is the clock, not `created_at` of row one.
    rows([
      {
        batch_id: A,
        created_at: iso(PIPELINE_RESUME_GIVE_UP_AFTER_MS + 600_000),
        finished_at: iso(PIPELINE_RESUME_GIVE_UP_AFTER_MS + 500_000),
        outcome: "succeeded",
      },
      {
        batch_id: A,
        created_at: iso(PIPELINE_STALL_AFTER_MS + 60_000),
        finished_at: iso(PIPELINE_STALL_AFTER_MS + 30_000),
        outcome: "succeeded",
      },
    ]);

    await expect(listStalledPipelineBatches()).resolves.toEqual([A]);
  });

  it("returns null on a read error rather than an empty candidate list", async () => {
    rows(null, { message: "boom" });

    await expect(listStalledPipelineBatches()).resolves.toBeNull();
  });

  it("returns null when Supabase is unconfigured", async () => {
    mockGetClient.mockReturnValue(null);

    await expect(listStalledPipelineBatches()).resolves.toBeNull();
  });
});
