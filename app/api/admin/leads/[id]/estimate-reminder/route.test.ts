import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ allowed: true, prepare: vi.fn() }));
const ID = "00000000-0000-4000-8000-000000000001";
const profile = {
  id: "admin",
  email: "admin@example.com",
  role: "admin",
  display_name: null,
  avatar_url: null,
};

vi.mock("@/lib/admin/api-guard", () => ({
  requireAdminApi: async () =>
    h.allowed
      ? { ok: true, session: { profile } }
      : { ok: false, response: new Response("Forbidden", { status: 403 }) },
}));
vi.mock("@/lib/admin/estimate-reminder", () => ({
  prepareEstimateReminder: h.prepare,
}));

import { POST } from "./route";

beforeEach(() => {
  h.allowed = true;
  h.prepare.mockReset().mockResolvedValue({
    kind: "ready",
    variables: {
      "1": "Dave",
      "2": "£1,200 - £1,800",
      "3": "https://quibo.co.uk/upload/token",
    },
  });
});

it("returns prepared values only to an authenticated admin", async () => {
  const response = await POST({} as never, {
    params: Promise.resolve({ id: ID }),
  });
  expect(response.status).toBe(200);
  expect((await response.json()).variables["3"]).toBe(
    "https://quibo.co.uk/upload/token",
  );
  expect(h.prepare).toHaveBeenCalledWith(ID, profile);
});

it("does not prepare a private link without admin access", async () => {
  h.allowed = false;
  const response = await POST({} as never, {
    params: Promise.resolve({ id: ID }),
  });
  expect(response.status).toBe(403);
  expect(h.prepare).not.toHaveBeenCalled();
});

it("rejects malformed ids before preparing", async () => {
  const response = await POST({} as never, {
    params: Promise.resolve({ id: "bad" }),
  });
  expect(response.status).toBe(400);
  expect(h.prepare).not.toHaveBeenCalled();
});
