/**
 * Unit tests for the thread-dismissal write, against the stubbed Supabase builder
 * (test/stubs/supabase-chain.ts).
 *
 * The behaviour that matters: the NEWEST inbound message is the one stamped. The client
 * never names a row, so a stale tab cannot mark an older message and leave the newest one
 * counted — which would clear the badge for a thread that is still owed a reply.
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
  it("stamps the newest inbound message and reports its id", async () => {
    queue.push(ok([{ id: "m9" }])); // the newest-inbound read
    queue.push(ok(null)); // the update
    const result = await setThreadHandled(CONTACT, true, ADMIN);
    expect(result).toEqual({ ok: true, messageId: "m9" });

    // Read: inbound only, this contact, newest first, one row.
    const read = calls[0];
    expect(read.table).toBe("whatsapp_messages");
    const eqs = read.methods.filter((m) => m.name === "eq").map((m) => m.args);
    expect(eqs).toEqual([
      ["direction", "inbound"],
      ["from_number", CONTACT],
    ]);
    expect(read.methods.find((m) => m.name === "limit")?.args).toEqual([1]);
    // Newest-first is the whole correctness property of this helper: without it, ANY
    // inbound message could be resolved, and a stale tab could stamp an older one while a
    // genuinely newer, unanswered message stays uncounted-as-handled.
    expect(read.methods.find((m) => m.name === "order")?.args).toEqual([
      "sent_at",
      { ascending: false },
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
    await setThreadHandled(CONTACT, false, ADMIN);
    const payload = calls[1].methods.find((m) => m.name === "update")
      ?.args[0] as Record<string, unknown>;
    // Null, not the actor: an undone dismissal must not keep naming who made it.
    expect(payload).toEqual({ handled_at: null, handled_by: null });
  });

  it("reports no_inbound when the contact has never written to us", async () => {
    queue.push(ok([]));
    expect(await setThreadHandled(CONTACT, true, ADMIN)).toEqual({
      ok: false,
      reason: "no_inbound",
    });
    // Nothing was written.
    expect(calls).toHaveLength(1);
  });

  it("reports read_failed without attempting a write", async () => {
    queue.push({ data: null, error: { message: "boom" } });
    expect(await setThreadHandled(CONTACT, true, ADMIN)).toEqual({
      ok: false,
      reason: "read_failed",
    });
    expect(calls).toHaveLength(1);
  });

  it("reports write_failed when the update errors", async () => {
    queue.push(ok([{ id: "m9" }]));
    queue.push({ data: null, error: { message: "boom" } });
    expect(await setThreadHandled(CONTACT, true, ADMIN)).toEqual({
      ok: false,
      reason: "write_failed",
    });
  });

  it("does not throw when the client rejects", async () => {
    queue.push({ data: null, error: null, throws: true });
    expect(await setThreadHandled(CONTACT, true, ADMIN)).toEqual({
      ok: false,
      reason: "read_failed",
    });
  });
});
