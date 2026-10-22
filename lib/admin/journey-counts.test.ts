import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChainCall, ChainResult } from "../../test/stubs/supabase-chain";

/**
 * Unit tests for `getJourneyCounts`, against a stubbed Supabase builder
 * (test/stubs/supabase-chain.ts), covering the two fixes made to
 * lib/admin/journey-counts.ts:
 *
 *  - FIX: `reached` per station is the UNION of visited leads and completed
 *    leads, not visited alone — so `reached >= completed` always, even with
 *    no `station_viewed` backfill (every pre-existing lead has an artefact
 *    and zero visit rows).
 *  - FIX: the visited-stations query orders by `created_at` descending, so a
 *    read past DEFAULT_ROW_CAP takes a stable, recent slice instead of an
 *    arbitrary one.
 *
 * `getAdminSupabase` is stubbed with the same chain the leads it queries
 * consume from, in the exact call order `getJourneyCounts` produces them:
 * five `eventCount` reads, then the visited-by-station read, then (inside
 * `completedByStation`'s own `Promise.all`) four `distinctLeadIds` reads.
 * The customer lead count is a separate SQL read with is_test=false.
 */

const h = vi.hoisted(() => ({
  queue: [] as unknown[],
  calls: [] as unknown[],
}));

vi.mock("@/lib/admin/data", async () => {
  const { chainClient } = await import("../../test/stubs/supabase-chain");
  return {
    DEFAULT_ROW_CAP: 2000,
    getAdminSupabase: () =>
      chainClient(h.queue as ChainResult[], h.calls as ChainCall[]),
  };
});

import { getJourneyCounts } from "./journey-counts";

const queue = h.queue as ChainResult[];
const calls = h.calls as ChainCall[];

/** Queue the five `eventCount` reads (all zero) ahead of the station reads. */
function queuePreCaptureReads() {
  for (let i = 0; i < 5; i++) queue.push({ data: [], error: null, count: 0 });
}

beforeEach(() => {
  queue.length = 0;
  calls.length = 0;
});

describe("getJourneyCounts", () => {
  it("unions visited and completed leads so reached is never below completed", async () => {
    queuePreCaptureReads();
    // Visited-by-station: no visit rows at all (the day-one, no-backfill case).
    queue.push({ data: [], error: null });
    queue.push({ data: null, error: null, count: 1 }); // customer leads
    // distinctLeadIds x4: bank_statement_uploads, parsed_statements,
    // live_question_answers, return_declarations — one completed lead each.
    queue.push({ data: [{ lead_id: "lead-1" }], error: null });
    queue.push({ data: [{ lead_id: "lead-1" }], error: null });
    queue.push({ data: [{ lead_id: "lead-1" }], error: null });
    queue.push({ data: [{ lead_id: "lead-1" }], error: null });

    const result = await getJourneyCounts(30);
    expect(calls.slice(7, 9).map((call) => call.table)).toEqual([
      "document_batches",
      "categorize_proposals",
    ]);
    expect(calls[6].methods).toContainEqual(
      expect.objectContaining({ name: "eq", args: ["is_test", false] }),
    );
    expect(calls[8].methods).toContainEqual(
      expect.objectContaining({ name: "is", args: ["test_run_id", null] }),
    );

    // Every station has a completed lead and zero visit rows — without the
    // union this would read `reached: 0` everywhere, going negative on the
    // very drop-off the card exists to show.
    for (const station of [
      "estimate",
      "documents",
      "ai_review",
      "questions",
      "form",
    ] as const) {
      expect(result.stations.reached[station]).toBe(1);
      expect(result.stations.completed[station]).toBe(1);
    }
  });

  it("counts a visited-but-not-completed lead in the union too", async () => {
    queuePreCaptureReads();
    // Repeated document visits collapse for one lead. A historical AI review
    // visit reaches Documents for a second lead.
    queue.push({
      data: [
        { lead_id: "lead-2", payload: { station: "cis_documents" } },
        { lead_id: "lead-3", payload: { station: "ai_review" } },
        { lead_id: "lead-2", payload: { station: "bank_documents" } },
        { lead_id: "lead-2", payload: { station: "documents" } },
      ],
      error: null,
    });
    queue.push({ data: null, error: null, count: 0 });
    // No completed leads on any of the four distinct-id tables.
    queue.push({ data: [], error: null });
    queue.push({ data: [], error: null });
    queue.push({ data: [], error: null });
    queue.push({ data: [], error: null });
    const result = await getJourneyCounts(30);

    expect(result.stations.reached.documents).toBe(2);
    expect(result.stations.completed.documents).toBe(0);
  });

  it("keeps reached null when the completed read failed, even with visits", async () => {
    queuePreCaptureReads();
    queue.push({
      data: [{ lead_id: "lead-3", payload: { station: "bank_documents" } }],
      error: null,
    });
    queue.push({ data: null, error: null, count: 0 });
    // bank_statement_uploads read fails.
    queue.push({ data: null, error: { message: "boom" } });
    queue.push({ data: [], error: null });
    queue.push({ data: [], error: null });
    queue.push({ data: [], error: null });

    const result = await getJourneyCounts(30);

    expect(result.stations.reached.documents).toBeNull();
    expect(result.stations.completed.documents).toBeNull();
  });

  it("keeps reached null for estimate when the lead count read failed", async () => {
    queuePreCaptureReads();
    queue.push({ data: [], error: null });
    queue.push({ data: null, error: { message: "boom" } });
    queue.push({ data: [], error: null });
    queue.push({ data: [], error: null });
    queue.push({ data: [], error: null });
    queue.push({ data: [], error: null });

    const result = await getJourneyCounts(30);

    expect(result.stations.reached.estimate).toBeNull();
    expect(result.stations.completed.estimate).toBeNull();
  });

  it("orders the visited-stations read by created_at descending", async () => {
    queuePreCaptureReads();
    queue.push({ data: [], error: null });
    queue.push({ data: null, error: null, count: 0 });
    queue.push({ data: [], error: null });
    queue.push({ data: [], error: null });
    queue.push({ data: [], error: null });
    queue.push({ data: [], error: null });

    await getJourneyCounts(30);

    // Call #6 is the visited-by-station read (5 eventCount reads precede it).
    const visitedCall = calls[5];
    expect(visitedCall.table).toBe("events");
    const orderCall = visitedCall.methods.find((m) => m.name === "order");
    expect(orderCall?.args).toEqual(["created_at", { ascending: false }]);
  });
});
