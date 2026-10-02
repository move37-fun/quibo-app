import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ token: "secret" as string | undefined }));
const cleanupExpired = vi.hoisted(() => vi.fn(async () => 2));
vi.mock("@/lib/env", () => ({ readEnv: () => state.token }));
vi.mock("@/lib/filing/prepared-artifact-store", () => ({
  getPreparedArtifactStore: () => ({ cleanupExpired }),
}));

import { POST } from "./route";

beforeEach(() => {
  state.token = "secret";
  cleanupExpired.mockClear();
});

it("refuses missing or wrong credentials without touching stored PDFs", async () => {
  expect(
    (
      await POST(
        new Request("http://localhost/api/internal/prepared-returns/cleanup", {
          method: "POST",
        }),
      )
    ).status,
  ).toBe(401);
  expect(
    (
      await POST(
        new Request("http://localhost/api/internal/prepared-returns/cleanup", {
          method: "POST",
          headers: { authorization: "Bearer wrong" },
        }),
      )
    ).status,
  ).toBe(401);
  expect(cleanupExpired).not.toHaveBeenCalled();
});

it("prunes expired PDFs for the internal bearer", async () => {
  const response = await POST(
    new Request("http://localhost/api/internal/prepared-returns/cleanup", {
      method: "POST",
      headers: { authorization: "Bearer secret" },
    }),
  );
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true, removed: 2 });
  expect(cleanupExpired).toHaveBeenCalledOnce();
});
