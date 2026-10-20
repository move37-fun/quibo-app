import { expect, it, vi } from "vitest";

const prepare = vi.hoisted(() => vi.fn());
vi.mock("@/app/api/prepared-return/route", () => ({ POST: prepare }));

import { GET } from "./route";

it("uses only the receipt credential and prevents caching of the downloaded PDF", async () => {
  prepare.mockImplementation(async (request: Request) => {
    expect(new URL(request.url).search).toBe("?format=pdf");
    expect(await request.json()).toEqual({ downloadToken: "a".repeat(64) });
    expect(request.headers.get("cookie")).toBeNull();
    return new Response("%PDF-fixture", {
      headers: { "content-type": "application/pdf" },
    });
  });
  const response = await GET(
    new Request(
      "https://quibo.co.uk/api/paid-return/token?format=preflight&leadId=foreign",
      { headers: { cookie: "session=foreign" } },
    ),
    { params: Promise.resolve({ token: "a".repeat(64) }) },
  );
  expect(await response.text()).toBe("%PDF-fixture");
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  expect(response.headers.get("x-robots-tag")).toContain("noindex");
});
it("also prevents caching of invalid or revoked download responses", async () => {
  prepare.mockResolvedValue(new Response("Not found", { status: 404 }));
  const response = await GET(
    new Request("https://quibo.co.uk/api/paid-return/invalid"),
    { params: Promise.resolve({ token: "invalid" }) },
  );
  expect(response.status).toBe(404);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
});
