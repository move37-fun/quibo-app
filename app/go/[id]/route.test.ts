import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  row: null as {
    destination_url: string;
    first_clicked_at: string | null;
    preview_count: number;
  } | null,
  readError: false,
  updates: [] as Record<string, unknown>[],
}));
vi.mock("@/lib/env", () => ({
  readEnv: (key: string) =>
    key === "BASE_URL" ? "https://quibo.co.uk" : undefined,
}));
vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: () => ({
    from: (table: string) => {
      if (table !== "whatsapp_tracked_links") throw new Error("wrong table");
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: h.row,
              error: h.readError ? { message: "down" } : null,
            }),
          }),
        }),
        update: (values: Record<string, unknown>) => {
          h.updates.push(values);
          return { eq: () => ({ is: async () => ({ error: null }) }) };
        },
      };
    },
  }),
}));

import { GET, HEAD } from "./route";

const id = "a".repeat(48);
const context = { params: Promise.resolve({ id }) };
function request(userAgent = "Mozilla/5.0") {
  return new Request(`https://quibo.co.uk/go/${id}`, {
    headers: { "User-Agent": userAgent },
  });
}

beforeEach(() => {
  h.row = {
    destination_url: "https://quibo.co.uk/upload/private-token",
    first_clicked_at: null,
    preview_count: 0,
  };
  h.readError = false;
  h.updates = [];
});

it("records a first visit and redirects without caching or exposing the destination in the body", async () => {
  const response = await GET(request(), context);
  expect(response.status).toBe(302);
  expect(response.headers.get("location")).toBe(
    "https://quibo.co.uk/upload/private-token",
  );
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(await response.text()).toBe("");
  expect(h.updates).toEqual([
    expect.objectContaining({ first_clicked_at: expect.any(String) }),
  ]);
});

it("does not count a known link preview as a click", async () => {
  const response = await GET(request("facebookexternalhit/1.1"), context);
  expect(response.status).toBe(302);
  expect(h.updates.every((update) => !("first_clicked_at" in update))).toBe(
    true,
  );
});

it("does not count a HEAD probe as a click", async () => {
  const response = await HEAD(
    new Request(`https://quibo.co.uk/go/${id}`, { method: "HEAD" }),
    context,
  );
  expect(response.status).toBe(302);
  expect(h.updates).toEqual([]);
});

it("does not overwrite a first click on a repeat visit", async () => {
  h.row = {
    destination_url: "https://quibo.co.uk/upload/private-token",
    first_clicked_at: "2026-10-30T12:00:00.000Z",
    preview_count: 0,
  };
  await GET(request(), context);
  expect(h.updates).toEqual([]);
});

it("rejects a stored external redirect", async () => {
  h.row = {
    destination_url: "https://evil.test/phish",
    first_clicked_at: null,
    preview_count: 0,
  };
  const response = await GET(request(), context);
  expect(response.status).toBe(404);
  expect(h.updates).toEqual([]);
});

it("returns 404 for an unknown id and 503 for storage failure", async () => {
  h.row = null;
  expect((await GET(request(), context)).status).toBe(404);
  h.readError = true;
  expect((await GET(request(), context)).status).toBe(503);
});
