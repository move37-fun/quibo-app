import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The listing behind the template picker. The case worth pinning is the 502: an empty
 * list and a failed lookup must not look the same, or an operator concludes there is
 * nothing to send when in fact Twilio could not be reached — and stops chasing a lead
 * whose window has already closed.
 */
const state = vi.hoisted(() => ({ gateOk: true, ok: true }));

vi.mock("@/lib/admin/api-guard", () => ({
  requireAdminApi: async () =>
    state.gateOk
      ? {
          ok: true,
          session: {
            userId: "u-1",
            profile: { id: "u-1", email: "gabriel@move37.fun", role: "admin" },
          },
        }
      : { ok: false, response: new Response("forbidden", { status: 403 }) },
}));

vi.mock("@/lib/whatsapp/templates", () => ({
  fetchSendableTemplates: async () =>
    state.ok
      ? {
          ok: true,
          templates: [
            {
              sid: "HX1",
              name: "t",
              language: "en_GB",
              body: "b",
              variables: {},
            },
          ],
        }
      : { ok: false, error: "Could not reach Twilio." },
}));

import { GET } from "./route";

beforeEach(() => {
  state.gateOk = true;
  state.ok = true;
});

describe("GET /api/admin/whatsapp/templates", () => {
  it("returns the sendable templates", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { templates: unknown[] };
    expect(body.templates).toHaveLength(1);
  });

  it("502s when Twilio could not be asked, rather than returning an empty list", async () => {
    state.ok = false;
    const res = await GET();
    expect(res.status).toBe(502);
    await expect(res.json()).resolves.toEqual({
      error: "Could not reach Twilio.",
    });
  });

  it("is admin-gated", async () => {
    state.gateOk = false;
    const res = await GET();
    expect(res.status).toBe(403);
  });
});
