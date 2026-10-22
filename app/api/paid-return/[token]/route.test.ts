import { expect, it, vi } from "vitest";

const prepare = vi.hoisted(() => vi.fn());
vi.mock("@/app/api/prepared-return/route", () => ({ POST: prepare }));

import { GET } from "./route";

it("opens the filing guide without forwarding query parameters or requesting a PDF", async () => {
  const response = await GET(
    new Request(
      "https://quibo.co.uk/api/paid-return/token?format=preflight&leadId=foreign",
      { headers: { cookie: "session=foreign" } },
    ),
    { params: Promise.resolve({ token: "a".repeat(64) }) },
  );
  expect(response.status).toBe(303);
  expect(response.headers.get("location")).toBe(
    `https://quibo.co.uk/upload/receipt/${"a".repeat(64)}`,
  );
  expect(prepare).not.toHaveBeenCalled();
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  expect(response.headers.get("x-robots-tag")).toContain("noindex");
});
it("refuses malformed receipt links without caching", async () => {
  const response = await GET(
    new Request("https://quibo.co.uk/api/paid-return/invalid"),
    { params: Promise.resolve({ token: "invalid" }) },
  );
  expect(response.status).toBe(404);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
});
