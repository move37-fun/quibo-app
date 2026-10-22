import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it } from "vitest";
import { whatsAppOptInFor } from "@/lib/whatsapp/opt-in-lookup";

/**
 * Coverage for the SUPPRESSION half of the lookup — the source added with STOP handling.
 *
 * The `leads`-backed half (decline-wins across matched rows) is already exercised end to
 * end through app/api/admin/whatsapp/send/route.test.ts and lib/lead-form/intake.test.ts,
 * which run the real function over faked rows. What those cannot reach is a number with
 * NO lead row, which is exactly the case whatsapp_consent_events exists for.
 */

interface LeadRow {
  id: string;
  mobile: string | null;
  whatsapp_opt_in: boolean | null;
}

const state = {
  leads: [] as LeadRow[],
  /** Newest-first, as the real query orders them. */
  consentEvents: [] as { new_state: boolean | null }[],
  consentError: null as { message: string } | null,
};

beforeEach(() => {
  state.leads = [];
  state.consentEvents = [];
  state.consentError = null;
});

function makeClient(): SupabaseClient {
  return {
    from(table: string) {
      if (table === "leads") {
        return {
          select: () => ({
            // biome-ignore lint/suspicious/noThenProperty: mimics Supabase's thenable query builder.
            then: (resolve: (v: unknown) => unknown) =>
              resolve({ data: state.leads, error: null }),
          }),
        };
      }
      return {
        select: () => ({
          eq: () => ({
            order: () => ({
              limit: async () =>
                state.consentError
                  ? { data: null, error: state.consentError }
                  : { data: state.consentEvents.slice(0, 1), error: null },
            }),
          }),
        }),
      };
    },
  } as unknown as SupabaseClient;
}

describe("whatsAppOptInFor — suppression by number", () => {
  it("refuses a number recorded as opted out even with no lead row", async () => {
    state.consentEvents = [{ new_state: false }];

    const result = await whatsAppOptInFor(makeClient(), null, "+447911123456");

    expect(result.state).toBe(false);
    expect(result.matchedLeadId).toBeNull();
    expect(result.lookupFailed).toBe(false);
  });

  // A later START is the same person changing their mind in a known order, so newest
  // wins here — this is the one place decline-wins deliberately does NOT apply.
  it("allows again when the newest event restored permission", async () => {
    state.consentEvents = [{ new_state: true }, { new_state: false }];

    const result = await whatsAppOptInFor(makeClient(), null, "+447911123456");

    expect(result.state).toBeUndefined();
  });

  it("refuses even when a lead row still says true", async () => {
    state.leads = [
      { id: "lead-1", mobile: "+447911123456", whatsapp_opt_in: true },
    ];
    state.consentEvents = [{ new_state: false }];

    const result = await whatsAppOptInFor(
      makeClient(),
      "lead-1",
      "+447911123456",
    );

    expect(result.state).toBe(false);
  });

  it("names the declining lead when there is one", async () => {
    state.leads = [
      { id: "lead-1", mobile: "+447911123456", whatsapp_opt_in: false },
    ];
    state.consentEvents = [{ new_state: false }];

    const result = await whatsAppOptInFor(
      makeClient(),
      "lead-1",
      "+447911123456",
    );

    expect(result.state).toBe(false);
    expect(result.matchedLeadId).toBe("lead-1");
  });

  // Fails OPEN, matching how the module already treats an unreadable `leads` table: an
  // outage that silently muted every send would be its own incident.
  it("allows when the consent-event lookup itself fails", async () => {
    state.consentError = { message: "unreachable" };

    const result = await whatsAppOptInFor(makeClient(), null, "+447911123456");

    expect(result.state).toBeUndefined();
    // Unattended payment receipts can fail closed without changing the legacy allow rule.
    expect(result.lookupFailed).toBe(true);
  });

  it("still allows a number with no record of any kind", async () => {
    const result = await whatsAppOptInFor(makeClient(), null, "+447911123456");

    expect(result.state).toBeUndefined();
    expect(result.lookupFailed).toBe(false);
  });
});
