import type { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The admin half of WhatsApp consent. What these pin:
 *
 *  1. `null` cannot be chosen. "Never asked" is a fact about the past, so the menu offers
 *     two states and the route refuses a third.
 *  2. A real change writes BOTH records — the live permission and the append-only event —
 *     with the acting admin on the event, which is what distinguishes it from a STOP.
 *  3. Re-picking the same value writes nothing, so the history holds decisions not clicks.
 */

const state = vi.hoisted(() => ({
  gateOk: true,
  lead: { id: "lead-1", mobile: "+447911123456", whatsapp_opt_in: null } as {
    id: string;
    mobile: string | null;
    whatsapp_opt_in: boolean | null;
  } | null,
  updated: null as Record<string, unknown> | null,
  events: [] as Record<string, unknown>[],
}));

const PROFILE = { id: "u-1", email: "gabriel@move37.fun", role: "admin" };

const logAdminAction = vi.fn(async (_entry: unknown) => true);
vi.mock("@/lib/admin/audit", () => ({
  logAdminAction: (entry: unknown) => logAdminAction(entry),
}));

vi.mock("@/lib/admin/api-guard", () => ({
  requireAdminApi: async () =>
    state.gateOk
      ? { ok: true, session: { userId: PROFILE.id, profile: PROFILE } }
      : {
          ok: false,
          response: new Response(null, { status: 403 }),
        },
}));

vi.mock("@/lib/admin/data", () => ({
  getAdminSupabase: () => ({
    from: (table: string) => {
      if (table === "leads") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: state.lead, error: null }),
            }),
          }),
          update: (patch: Record<string, unknown>) => ({
            eq: async () => {
              state.updated = patch;
              return { error: null };
            },
          }),
        };
      }
      return {
        insert: async (row: Record<string, unknown>) => {
          state.events.push(row);
          return { error: null };
        },
      };
    },
  }),
}));

import { PATCH } from "./route";

function request(body: unknown): NextRequest {
  return new Request(
    "https://quibo.co.uk/api/admin/leads/lead-1/whatsapp-opt-in",
    {
      method: "PATCH",
      body: JSON.stringify(body),
    },
  ) as unknown as NextRequest;
}

const params = Promise.resolve({ id: "lead-1" });

beforeEach(() => {
  state.gateOk = true;
  state.lead = {
    id: "lead-1",
    mobile: "+447911123456",
    whatsapp_opt_in: null,
  };
  state.updated = null;
  state.events = [];
  logAdminAction.mockClear();
});

describe("PATCH /api/admin/leads/[id]/whatsapp-opt-in", () => {
  it("refuses a caller the gate rejects", async () => {
    state.gateOk = false;

    const response = await PATCH(request({ optIn: false }), { params });

    expect(response.status).toBe(403);
    expect(state.updated).toBeNull();
  });

  it("refuses anything that is not a boolean", async () => {
    for (const optIn of [null, "false", 0, undefined]) {
      const response = await PATCH(request({ optIn }), { params });
      expect(response.status).toBe(400);
    }
    expect(state.updated).toBeNull();
    expect(state.events).toEqual([]);
  });

  it("404s an unknown lead", async () => {
    state.lead = null;

    const response = await PATCH(request({ optIn: false }), { params });

    expect(response.status).toBe(404);
  });

  it("records a decline on both the lead and the consent history", async () => {
    const response = await PATCH(request({ optIn: false }), { params });

    expect(response.status).toBe(200);
    expect(state.updated).toEqual({ whatsapp_opt_in: false });
    expect(state.events).toHaveLength(1);
    expect(state.events[0]).toMatchObject({
      lead_id: "lead-1",
      contact_e164: "+447911123456",
      previous_state: null,
      new_state: false,
      source: "admin",
      actor_email: "gabriel@move37.fun",
      message_sid: null,
    });
  });

  it("audits the change with both states", async () => {
    await PATCH(request({ optIn: false }), { params });

    expect(logAdminAction).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "whatsapp_opt_in_changed",
        leadId: "lead-1",
        metadata: { from: null, to: false },
      }),
    );
  });

  it("restores a declined lead", async () => {
    state.lead = {
      id: "lead-1",
      mobile: "+447911123456",
      whatsapp_opt_in: false,
    };

    await PATCH(request({ optIn: true }), { params });

    expect(state.updated).toEqual({ whatsapp_opt_in: true });
    expect(state.events[0]).toMatchObject({
      previous_state: false,
      new_state: true,
    });
  });

  it("writes nothing when the value is unchanged", async () => {
    state.lead = {
      id: "lead-1",
      mobile: "+447911123456",
      whatsapp_opt_in: false,
    };

    const response = await PATCH(request({ optIn: false }), { params });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ changed: false });
    expect(state.updated).toBeNull();
    expect(state.events).toEqual([]);
    expect(logAdminAction).not.toHaveBeenCalled();
  });
});
