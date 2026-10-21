import { beforeEach, expect, it, vi } from "vitest";

const resolve = vi.hoisted(() => vi.fn());
const details = vi.hoisted(() => vi.fn());
vi.mock("@/lib/upload/resolve-case-request", () => ({
  resolveCaseRequest: resolve,
}));
vi.mock("@/lib/contact/case-details", () => ({ contactDetailsFor: details }));

import { POST } from "./route";

beforeEach(() => {
  resolve.mockReset().mockResolvedValue({ leadId: "verified-lead" });
  details.mockReset().mockResolvedValue({
    name: "Synthetic Customer",
    email: "synthetic@example.com",
    phone: "07123456789",
    trade: "Carpenter",
  });
});

it("returns saved contact details only after resolving the case", async () => {
  const response = await POST(
    new Request("http://localhost/api/contact/details", {
      method: "POST",
      body: JSON.stringify({ ownership: { kind: "token", token: "private" } }),
    }),
  );
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    ok: true,
    details: {
      name: "Synthetic Customer",
      email: "synthetic@example.com",
      phone: "07123456789",
      trade: "Carpenter",
    },
  });
  expect(details).toHaveBeenCalledWith("verified-lead");
});

it("returns no contact details when case access is unavailable", async () => {
  resolve.mockResolvedValue(null);
  const response = await POST(
    new Request("http://localhost/api/contact/details", {
      method: "POST",
      body: JSON.stringify({ ownership: { kind: "token", token: "expired" } }),
    }),
  );
  expect(response.status).toBe(404);
  expect(details).not.toHaveBeenCalled();
});
