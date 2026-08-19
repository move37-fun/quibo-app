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

import { getAllMessages, getInbox, newestMessages } from "./conversations";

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
    // Two order() calls: sent_at desc with nulls LAST (Postgres defaults to NULLS FIRST
    // on a descending order, which would put an unparseable-timestamp row at the top of
    // this capped, newest-first window), then id desc as a deterministic tiebreak for
    // rows sharing a (second-resolution) Twilio timestamp.
    const orderCalls = calls[0].methods
      .filter((m) => m.name === "order")
      .map((m) => m.args);
    expect(orderCalls).toEqual([
      ["sent_at", { ascending: false, nullsFirst: false }],
      ["id", { ascending: false }],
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

  it("projects handled_at, so the badge can tell a dismissed thread from a live one", async () => {
    queue.push(ok([waRow()]));
    await newestMessages();
    const select = calls[0].methods.find((m) => m.name === "select");
    expect(String(select?.args[0])).toContain("handled_at");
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

describe("getAllMessages", () => {
  it("reads whatsapp_messages newest-first with a nulls-last, id-tiebreak order", async () => {
    queue.push(ok([]));
    await getAllMessages();
    expect(calls[0].table).toBe("whatsapp_messages");
    const orderCalls = calls[0].methods
      .filter((m) => m.name === "order")
      .map((m) => m.args);
    expect(orderCalls).toEqual([
      ["sent_at", { ascending: false, nullsFirst: false }],
      ["id", { ascending: false }],
    ]);
  });
});

describe("getInbox lead names", () => {
  it("maps lead ids to names", async () => {
    queue.push(ok([waRow({ id: "a", lead_id: "L1" })]));
    queue.push(ok([{ id: "L1", name: "Andrew Blake" }]));
    const { conversations, leadNames } = await getInbox();
    expect(conversations).toHaveLength(1);
    expect(leadNames).toEqual({ L1: "Andrew Blake" });
  });

  it("keeps a null name rather than inventing one", async () => {
    queue.push(ok([waRow({ id: "a", lead_id: "L1" })]));
    queue.push(ok([{ id: "L1", name: null }]));
    const { leadNames } = await getInbox();
    expect(leadNames).toEqual({ L1: null });
  });

  it("skips the leads query entirely when no thread is matched", async () => {
    queue.push(ok([waRow({ id: "a", lead_id: null })]));
    const { leadNames } = await getInbox();
    expect(leadNames).toEqual({});
    expect(calls.map((c) => c.table)).toEqual(["whatsapp_messages"]);
  });

  it("collapses repeated messages on one thread into a single id", async () => {
    // Both rows share a contact number, so buildConversations() groups them into ONE
    // Conversation before getInbox() ever sees a leadId — this pins that a repeated
    // thread doesn't multiply the query, but (being already-length-1 going into the
    // Set) it does NOT exercise de-duplication itself. See the next test for that.
    queue.push(
      ok([
        waRow({ id: "a", lead_id: "L1", from_number: "+4477001" }),
        waRow({ id: "b", lead_id: "L1", from_number: "+4477001" }),
      ]),
    );
    queue.push(ok([{ id: "L1", name: "Andrew" }]));
    await getInbox();
    const leadsCall = calls.find((c) => c.table === "leads");
    expect(leadsCall?.methods.find((m) => m.name === "in")?.args).toEqual([
      "id",
      ["L1"],
    ]);
  });

  it("de-duplicates one lead id shared across two distinct contacts", async () => {
    // Real-world case this test actually exercises: the SAME lead linked to two
    // different threads (e.g. messaging from two numbers). Distinct from_numbers force
    // buildConversations() to emit TWO Conversation objects, both carrying leadId "L1" —
    // so the array feeding new Set(...) is genuinely length 2 here, and the Set is what
    // collapses it to one id before the query goes out.
    queue.push(
      ok([
        waRow({ id: "a", lead_id: "L1", from_number: "+4477001" }),
        waRow({ id: "b", lead_id: "L1", from_number: "+4477002" }),
      ]),
    );
    queue.push(ok([{ id: "L1", name: "Andrew" }]));
    await getInbox();
    const leadsCall = calls.find((c) => c.table === "leads");
    expect(leadsCall?.methods.find((m) => m.name === "in")?.args).toEqual([
      "id",
      ["L1"],
    ]);
  });

  it("selects only id and name from leads", async () => {
    queue.push(ok([waRow({ id: "a", lead_id: "L1" })]));
    queue.push(ok([{ id: "L1", name: "A" }]));
    await getInbox();
    const leadsCall = calls.find((c) => c.table === "leads");
    expect(leadsCall?.methods.find((m) => m.name === "select")?.args).toEqual([
      "id, name",
    ]);
  });

  it("still returns the conversations when the leads query fails", async () => {
    queue.push(ok([waRow({ id: "a", lead_id: "L1" })]));
    queue.push(failed());
    const { conversations, leadNames } = await getInbox();
    expect(conversations).toHaveLength(1);
    expect(leadNames).toEqual({});
  });
});
