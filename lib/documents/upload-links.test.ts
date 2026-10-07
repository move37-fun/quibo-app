import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, it } from "vitest";
import type { UploadLink } from "./types";
import { MemoryUploadLinkStore, SupabaseUploadLinkStore } from "./upload-links";

const link: UploadLink = {
  id: "link",
  leadId: "lead",
  uploadToken: "secret",
  tokenExpiresAt: "2099-01-01T00:00:00Z",
  createdAt: "2026-10-07T00:00:00Z",
  revokedAt: null,
  identityClaimed: true,
  consentAt: null,
  statementsReceivedAt: null,
  cisSkippedAt: null,
};
it("keeps a claimed identity link usable for repeatable file uploads, until revoked", async () => {
  const store = new MemoryUploadLinkStore([link]);
  expect(await store.resolve("secret")).toEqual(link);
  expect(await store.resolve("unknown")).toBeNull();
  expect(await store.revokeForLead("lead")).toBe(1);
  expect(await store.resolve("secret")).toBeNull();
  expect(await store.revokeForLead("lead")).toBe(0);
});
it("refuses expired links", async () => {
  const store = new MemoryUploadLinkStore([
    { ...link, tokenExpiresAt: "2000-01-01T00:00:00Z" },
  ]);
  expect(await store.resolve("secret")).toBeNull();
});
it("mints distinct expiring credentials without creating a file", async () => {
  const store = new MemoryUploadLinkStore();
  const first = await store.mint("lead");
  const second = await store.mint("lead");
  expect(first.uploadToken).not.toBe(second.uploadToken);
  expect(first.identityClaimed).toBe(false);
  expect(Date.parse(first.tokenExpiresAt)).toBeGreaterThan(Date.now());
  expect((await store.resolve(first.uploadToken))?.leadId).toBe("lead");
});
it("closes credential access on query failure", async () => {
  const client = {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: null, error: { message: "down" } }),
        }),
      }),
    }),
  } as unknown as SupabaseClient;
  await expect(
    new SupabaseUploadLinkStore(client).resolve("secret"),
  ).rejects.toThrow("Could not read upload links");
});
