import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it } from "vitest";
import { applyOptOutKeyword } from "@/lib/whatsapp/apply-opt-out";

/**
 * The rules these tests exist to pin, in the order they are easiest to regress:
 *
 *  1. EVERY matching lead row is written, not just the first. `leads.mobile` is free
 *     text and duplicate rows are normal, so writing one row leaves a sibling saying
 *     `true` and the person keeps hearing from us.
 *  2. START never promotes a `null` row. `true` means "agreed to WEB_CONSENT_STATEMENT",
 *     and nobody typing START has been shown that wording.
 *  3. A STOP from an unknown number still leaves a suppression record.
 *  4. A failed STATE write is reported, so the webhook can 500 and let Twilio retry.
 */

interface LeadRow {
  id: string;
  mobile: string | null;
  whatsapp_opt_in: boolean | null;
}

const state = {
  leads: [] as LeadRow[],
  eventError: null as { message: string } | null,
  leadsError: null as { message: string } | null,
  updateError: null as { message: string } | null,
  /** ids passed to the last `.in("id", …)` update, and the value written. */
  updated: null as { ids: string[]; value: boolean | null } | null,
  /** Rows handed to the consent-events upsert. */
  events: [] as Record<string, unknown>[],
};

beforeEach(() => {
  state.eventError = null;
  state.leads = [];
  state.leadsError = null;
  state.updateError = null;
  state.updated = null;
  state.events = [];
});

/**
 * Minimal stand-in for the Supabase query builder, in the style of
 * app/api/admin/whatsapp/send/route.test.ts: the `leads` select is awaited directly
 * (no filter — matching happens in code), so it has to be a thenable.
 */
function makeClient(): SupabaseClient {
  return {
    from(table: string) {
      if (table === "leads") {
        return {
          select: () => ({
            // biome-ignore lint/suspicious/noThenProperty: mimics Supabase's thenable query builder, which the unfiltered select awaits.
            then: (resolve: (v: unknown) => unknown) =>
              resolve(
                state.leadsError
                  ? { data: null, error: state.leadsError }
                  : { data: state.leads, error: null },
              ),
          }),
          update: (patch: { whatsapp_opt_in: boolean | null }) => ({
            in: async (_column: string, ids: string[]) => {
              state.updated = { ids, value: patch.whatsapp_opt_in };
              return { error: state.updateError };
            },
          }),
        };
      }
      return {
        upsert: async (rows: Record<string, unknown>[]) => {
          state.events.push(...rows);
          return { error: state.eventError };
        },
      };
    },
  } as unknown as SupabaseClient;
}

describe("applyOptOutKeyword", () => {
  it("writes false to EVERY lead row matching the number", async () => {
    state.leads = [
      { id: "lead-1", mobile: "07911 123456", whatsapp_opt_in: true },
      { id: "lead-2", mobile: "+447911123456", whatsapp_opt_in: null },
      { id: "other", mobile: "+447900000000", whatsapp_opt_in: true },
    ];

    const result = await applyOptOutKeyword(
      makeClient(),
      "stop",
      "+447911123456",
      "SM1",
    );

    expect(state.updated?.value).toBe(false);
    expect(state.updated?.ids.sort()).toEqual(["lead-1", "lead-2"]);
    expect(result.changedLeadIds.sort()).toEqual(["lead-1", "lead-2"]);
    expect(result.writeFailed).toBe(false);
  });

  it("appends one consent event per row that moved", async () => {
    state.leads = [
      { id: "lead-1", mobile: "+447911123456", whatsapp_opt_in: true },
      { id: "lead-2", mobile: "+447911123456", whatsapp_opt_in: null },
    ];

    await applyOptOutKeyword(makeClient(), "stop", "+447911123456", "SM1");

    expect(state.events).toHaveLength(2);
    expect(state.events[0]).toMatchObject({
      lead_id: "lead-1",
      contact_e164: "+447911123456",
      previous_state: true,
      new_state: false,
      source: "inbound_stop",
      actor_email: null,
      message_sid: "SM1",
    });
    expect(state.events[1]).toMatchObject({
      lead_id: "lead-2",
      previous_state: null,
      new_state: false,
    });
  });

  it("does not write again when the lead has already opted out", async () => {
    state.leads = [
      { id: "lead-1", mobile: "+447911123456", whatsapp_opt_in: false },
    ];

    const result = await applyOptOutKeyword(
      makeClient(),
      "stop",
      "+447911123456",
      "SM2",
    );

    expect(state.updated).toBeNull();
    expect(state.events).toEqual([]);
    expect(result.changedLeadIds).toEqual([]);
  });

  it("lifts an explicit decline on START", async () => {
    state.leads = [
      { id: "lead-1", mobile: "+447911123456", whatsapp_opt_in: false },
    ];

    const result = await applyOptOutKeyword(
      makeClient(),
      "start",
      "+447911123456",
      "SM3",
    );

    expect(state.updated).toEqual({ ids: ["lead-1"], value: true });
    expect(result.changedLeadIds).toEqual(["lead-1"]);
    expect(state.events[0]).toMatchObject({
      previous_state: false,
      new_state: true,
      source: "inbound_start",
    });
  });

  // The subtle one. `null` means never asked, and START must not turn that into an
  // agreement to wording the sender has never seen. `null` already permits sending, so
  // promoting it buys nothing and costs the honesty of the column.
  it("leaves a never-asked row alone on START", async () => {
    state.leads = [
      { id: "lead-1", mobile: "+447911123456", whatsapp_opt_in: null },
    ];

    const result = await applyOptOutKeyword(
      makeClient(),
      "start",
      "+447911123456",
      "SM4",
    );

    expect(state.updated).toBeNull();
    expect(result.changedLeadIds).toEqual([]);
    expect(state.events).toEqual([]);
  });

  // Without this row a STOP from someone we hold no lead for is honoured by nothing:
  // the send guard's lookup returns "no record", which allows.
  it("records a suppression event when the number matches no lead", async () => {
    state.leads = [
      { id: "other", mobile: "+447900000000", whatsapp_opt_in: true },
    ];

    const result = await applyOptOutKeyword(
      makeClient(),
      "stop",
      "+447911123456",
      "SM5",
    );

    expect(state.updated).toBeNull();
    expect(result.changedLeadIds).toEqual([]);
    expect(state.events).toHaveLength(1);
    expect(state.events[0]).toMatchObject({
      lead_id: null,
      contact_e164: "+447911123456",
      new_state: false,
      source: "inbound_stop",
      message_sid: "SM5",
    });
  });

  it("reports a failed state write so the caller can let Twilio retry", async () => {
    state.leads = [
      { id: "lead-1", mobile: "+447911123456", whatsapp_opt_in: true },
    ];
    state.updateError = { message: "boom" };

    const result = await applyOptOutKeyword(
      makeClient(),
      "stop",
      "+447911123456",
      "SM6",
    );

    expect(result.writeFailed).toBe(true);
    expect(result.changedLeadIds).toEqual([]);
    // No history row for a change that did not happen.
    expect(state.events).toEqual([]);
  });

  it("reports a failed lead lookup the same way", async () => {
    state.leadsError = { message: "unreachable" };

    const result = await applyOptOutKeyword(
      makeClient(),
      "stop",
      "+447911123456",
      "SM7",
    );

    expect(result.writeFailed).toBe(true);
    expect(state.events).toEqual([]);
  });
});

it("reports an unmatched STOP suppression failure as retryable", async () => {
  state.eventError = { message: "database unavailable" };
  expect(
    await applyOptOutKeyword(
      makeClient(),
      "stop",
      "+15555550101",
      "meta:wamid.stop",
    ),
  ).toMatchObject({ writeFailed: true });
});
