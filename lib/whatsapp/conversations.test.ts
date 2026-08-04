/**
 * Unit tests for the admin WhatsApp reads, against a stubbed Supabase builder
 * (test/stubs/supabase-chain.ts).
 *
 * The most important behaviour here is the FAILURE path. newestMessages() runs in
 * app/admin/layout.tsx, which every /admin route passes through, so a throw would take
 * down the whole dashboard over a decorative count. Both helpers must degrade to an empty
 * result instead. The projection/order/cap assertions exist because "capped newest-first"
 * is what makes the read exact for its callers — if that silently changed, the badge and
 * the action queue would start disagreeing.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChainCall, ChainResult } from "../../test/stubs/supabase-chain";

// Hoisted so the vi.mock factory below can close over the same arrays the tests use.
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

import { newestMessages } from "./conversations";

const queue = h.queue as ChainResult[];
const calls = h.calls as ChainCall[];

beforeEach(() => {
  queue.length = 0;
  calls.length = 0;
});

function ok(data: unknown): ChainResult {
  return { data, error: null };
}

function failed(): ChainResult {
  return { data: null, error: { message: "boom" } };
}

function waRow(over: Record<string, unknown> = {}) {
  return {
    id: "m1",
    lead_id: null,
    direction: "inbound",
    channel: "whatsapp",
    from_number: "+447700900001",
    to_number: "+447728327316",
    body: "hello",
    status: "received",
    sent_at: "2026-07-28T10:00:00.000Z",
    ...over,
  };
}

describe("newestMessages", () => {
  it("returns the rows the client yields", async () => {
    queue.push(ok([waRow({ id: "a" }), waRow({ id: "b" })]));
    const rows = await newestMessages();
    expect(rows.map((r) => r.id)).toEqual(["a", "b"]);
  });

  it("reads whatsapp_messages newest-first, capped at DEFAULT_ROW_CAP", async () => {
    queue.push(ok([]));
    await newestMessages();
    expect(calls[0].table).toBe("whatsapp_messages");
    expect(calls[0].methods.find((m) => m.name === "order")?.args).toEqual([
      "sent_at",
      { ascending: false },
    ]);
    // range is inclusive, so the last index is cap - 1.
    expect(calls[0].methods.find((m) => m.name === "range")?.args).toEqual([
      0, 1999,
    ]);
  });

  it("never selects *", async () => {
    queue.push(ok([]));
    await newestMessages();
    const select = calls[0].methods.find((m) => m.name === "select");
    expect(String(select?.args[0])).not.toContain("*");
  });

  it("returns [] on a query error instead of throwing", async () => {
    queue.push(failed());
    await expect(newestMessages()).resolves.toEqual([]);
  });

  it("returns [] when the client itself throws", async () => {
    queue.push({ data: null, error: null, throws: true });
    await expect(newestMessages()).resolves.toEqual([]);
  });
});
