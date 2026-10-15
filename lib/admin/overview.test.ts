import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChainCall, ChainResult } from "../../test/stubs/supabase-chain";

/**
 * Unit test for `cisSubmittedLeadIds`, against a stubbed Supabase builder
 * (test/stubs/supabase-chain.ts). No test file existed for lib/admin/overview.ts
 * before, so its hand-written `.or("submitted_at.not.is.null,
 * statements_received_at.not.is.null")` filter — unchecked by `tsc` and the whole
 * behavioural point of the two-marker column work — went unexercised. Exercises the
 * one function directly rather than the whole `getOverview()` aggregate, which would
 * need queuing ~20 unrelated reads in Promise.all's exact invocation order for no
 * extra coverage of the thing this test cares about.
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

import { cisSubmittedLeadIds } from "./overview";

const queue = h.queue as ChainResult[];
const calls = h.calls as ChainCall[];

beforeEach(() => {
  queue.length = 0;
  calls.length = 0;
});

describe("cisSubmittedLeadIds", () => {
  it("counts a lead who has ONLY sent a files-only batch (statements_received_at set, submitted_at null) as a CIS-document lead", async () => {
    // The stub does not evaluate the filter itself — it returns whatever row is
    // queued — so this row stands in for exactly that lead: PostgREST's `.or()`
    // matched it on statements_received_at alone.
    queue.push({ data: [{ lead_id: "lead-1" }], error: null });
    const result = await cisSubmittedLeadIds();
    expect(result).toEqual(new Set(["lead-1"]));
  });

  it("filters on document receipt rather than minted links", async () => {
    queue.push({ data: [], error: null });
    await cisSubmittedLeadIds();
    const call = calls[0];
    expect(call.table).toBe("documents");
    expect(
      call.methods.find((m) => m.name === "eq" && m.args[0] === "document_type")
        ?.args,
    ).toEqual(["document_type", "cis"]);
    expect(call.methods.find((m) => m.name === "is")?.args).toEqual([
      "removed_at",
      null,
    ]);
    expect(call.methods).toContainEqual(
      expect.objectContaining({
        name: "eq",
        args: ["leads.is_test", false],
      }),
    );
  });

  it("returns null, not an empty set, when the read fails", async () => {
    queue.push({ data: null, error: { message: "boom" } });
    const result = await cisSubmittedLeadIds();
    expect(result).toBe(null);
  });
});
