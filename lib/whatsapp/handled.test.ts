/**
 * Unit tests for the thread-dismissal write, against the stubbed Supabase builder
 * (test/stubs/supabase-chain.ts).
 *
 * The behaviour that matters: the NEWEST inbound message is the one stamped, AND it must
 * be the same message the caller (the UI) actually rendered — `expectedMessageId` is a
 * compare-and-swap, not merely a hint. Resolving "newest" against live DB state without it
 * would let the server stamp a message that arrived after a staff member last looked,
 * silently clearing the badge for someone nobody has actually decided needs no reply.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChainCall, ChainResult } from "../../test/stubs/supabase-chain";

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

import { setThreadHandled } from "./handled";

const queue = h.queue as ChainResult[];
const calls = h.calls as ChainCall[];
const CONTACT = "+447700900001";
const ADMIN = "11111111-1111-1111-1111-111111111111";

beforeEach(() => {
  queue.length = 0;
  calls.length = 0;
});

function ok(data: unknown): ChainResult {
  return { data, error: null };
}

describe("setThreadHandled", () => {
  it("stamps the newest inbound message and reports its id and lead", async () => {
    queue.push(ok([{ id: "m9", lead_id: "lead-1" }])); // the newest-inbound read
    queue.push(ok(null)); // the update
    const result = await setThreadHandled(CONTACT, true, ADMIN, "m9");
    expect(result).toEqual({ ok: true, messageId: "m9", leadId: "lead-1" });

    // Read: inbound only, this contact, newest first, one row.
    const read = calls[0];
    expect(read.table).toBe("whatsapp_messages");
    const eqs = read.methods.filter((m) => m.name === "eq").map((m) => m.args);
    expect(eqs).toEqual([
      ["direction", "inbound"],
      ["from_number", CONTACT],
    ]);
    expect(read.methods.find((m) => m.name === "limit")?.args).toEqual([1]);
    // Newest-first, nulls last, id tiebreak — the same rule as getAllMessages()/
    // newestMessages() in conversations.ts, so all three reads agree on "newest".
    const orderCalls = read.methods
      .filter((m) => m.name === "order")
      .map((m) => m.args);
    expect(orderCalls).toEqual([
      ["sent_at", { ascending: false, nullsFirst: false }],
      ["id", { ascending: false }],
    ]);

    // Write: the timestamp and the actor, scoped to that one row.
    const write = calls[1];
    const payload = write.methods.find((m) => m.name === "update")
      ?.args[0] as Record<string, unknown>;
    expect(typeof payload.handled_at).toBe("string");
    expect(payload.handled_by).toBe(ADMIN);
    expect(
      write.methods.filter((m) => m.name === "eq").map((m) => m.args),
    ).toEqual([["id", "m9"]]);
  });

  it("clears both columns when undoing", async () => {
    queue.push(ok([{ id: "m9" }]));
    queue.push(ok(null));
    await setThreadHandled(CONTACT, false, ADMIN, "m9");
    const payload = calls[1].methods.find((m) => m.name === "update")
      ?.args[0] as Record<string, unknown>;
    // Null, not the actor: an undone dismissal must not keep naming who made it.
    expect(payload).toEqual({ handled_at: null, handled_by: null });
  });

  it("reports no_inbound when the contact has never written to us", async () => {
    queue.push(ok([]));
    expect(await setThreadHandled(CONTACT, true, ADMIN, "m9")).toEqual({
      ok: false,
      reason: "no_inbound",
    });
    // Nothing was written.
    expect(calls).toHaveLength(1);
  });

  it("reports read_failed without attempting a write", async () => {
    queue.push({ data: null, error: { message: "boom" } });
    expect(await setThreadHandled(CONTACT, true, ADMIN, "m9")).toEqual({
      ok: false,
      reason: "read_failed",
    });
    expect(calls).toHaveLength(1);
  });

  it("reports write_failed when the update errors", async () => {
    queue.push(ok([{ id: "m9" }]));
    queue.push({ data: null, error: { message: "boom" } });
    expect(await setThreadHandled(CONTACT, true, ADMIN, "m9")).toEqual({
      ok: false,
      reason: "write_failed",
    });
  });

  it("does not throw when the client rejects", async () => {
    queue.push({ data: null, error: null, throws: true });
    expect(await setThreadHandled(CONTACT, true, ADMIN, "m9")).toEqual({
      ok: false,
      reason: "read_failed",
    });
  });

  describe("compare-and-swap against a stale client view", () => {
    it("reports stale and writes NOTHING when a newer message has arrived since the client rendered", async () => {
      // The client rendered "m9" as newest; the server resolves "m10" — a message that
      // arrived after the staff member last looked. Stamping it would dismiss a message
      // nobody has actually seen.
      queue.push(ok([{ id: "m10", lead_id: null }]));
      const result = await setThreadHandled(CONTACT, true, ADMIN, "m9");
      expect(result).toEqual({ ok: false, reason: "stale" });
      // Only the read happened — no update call was ever attempted.
      expect(calls).toHaveLength(1);
      expect(calls[0].methods.some((m) => m.name === "update")).toBe(false);
    });
  });
});
