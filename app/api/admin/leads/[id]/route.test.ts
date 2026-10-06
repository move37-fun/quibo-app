import type { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  updatedOwner: undefined as string | null | undefined,
  changed: true,
}));
const logAdminAction = vi.fn(async (_entry: unknown) => true);

vi.mock("@/lib/admin/api-guard", () => ({
  requireAdminApi: async () => ({
    ok: true,
    session: { profile: { id: "admin-1", email: "admin@example.com" } },
  }),
}));
vi.mock("@/lib/admin/audit", () => ({
  logAdminAction: (entry: unknown) => logAdminAction(entry),
}));
vi.mock("@/lib/admin/lead-workflow", () => ({
  updateLeadWorkflow: async (_leadId: string, owner: string | null) => {
    state.updatedOwner = owner;
    return {
      ok: true,
      assignedTo: owner,
      previousAssignedTo: state.changed ? "admin-old" : owner,
      changed: state.changed,
    };
  },
}));

import { PATCH } from "./route";

function request(body: unknown): NextRequest {
  return new Request("https://quibo.co.uk/api/admin/leads/lead-1", {
    method: "PATCH",
    body: JSON.stringify(body),
  }) as unknown as NextRequest;
}

const params = Promise.resolve({ id: "lead-1" });

beforeEach(() => {
  state.updatedOwner = undefined;
  state.changed = true;
  logAdminAction.mockClear();
});

describe("PATCH /api/admin/leads/[id]", () => {
  it("rejects the removed pipeline field without writing", async () => {
    const response = await PATCH(request({ status: "filed" }), { params });
    expect(response.status).toBe(400);
    expect(state.updatedOwner).toBeUndefined();
    expect(logAdminAction).not.toHaveBeenCalled();
  });

  it("updates only the owner and audits a real change", async () => {
    const response = await PATCH(request({ assignedTo: "admin-new" }), {
      params,
    });
    expect(response.status).toBe(200);
    expect(state.updatedOwner).toBe("admin-new");
    expect(await response.json()).toEqual({
      ok: true,
      assignedTo: "admin-new",
      changed: true,
    });
    expect(logAdminAction).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "lead_owner_changed",
        leadId: "lead-1",
      }),
    );
  });

  it("does not audit a repeated owner selection", async () => {
    state.changed = false;
    const response = await PATCH(request({ assignedTo: "admin-old" }), {
      params,
    });
    expect(response.status).toBe(200);
    expect(logAdminAction).not.toHaveBeenCalled();
  });
});
