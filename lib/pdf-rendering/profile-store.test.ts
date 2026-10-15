import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";
import {
  MemoryRenderingProfileStore,
  SupabaseRenderingProfileStore,
} from "./profile-store";

const binding = {
  artifactId: "artifact",
  leadId: "lead",
  figureDigest: "digest",
  profile: "gotenberg-v1" as const,
};
it("profile_is_immutable", async () => {
  const store = new MemoryRenderingProfileStore();
  store.record(binding);
  expect(() => store.record({ ...binding, profile: "legacy-v1" })).toThrow();
  expect(await store.lookup("artifact", "lead", "digest")).toEqual({
    kind: "bound",
    binding,
  });
});
it("wrong_lead_or_digest_is_unavailable", async () => {
  const store = new MemoryRenderingProfileStore();
  store.record(binding);
  expect(await store.lookup("artifact", "wrong", "digest")).toEqual({
    kind: "unavailable",
  });
  expect(await store.lookup("artifact", "lead", "wrong")).toEqual({
    kind: "unavailable",
  });
});
function database(data: unknown, error: unknown) {
  const query = {
    select: vi.fn(),
    eq: vi.fn(),
    maybeSingle: vi.fn().mockResolvedValue({ data, error }),
  };
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  return { from: vi.fn().mockReturnValue(query) } as unknown as SupabaseClient;
}
it("lookup_error_is_not_legacy", async () => {
  expect(
    await new SupabaseRenderingProfileStore(
      database(null, { code: "08006" }),
    ).lookup("artifact", "lead", "digest"),
  ).toEqual({ kind: "unavailable" });
});
it("recognised_missing_registry_is_previous_schema", async () => {
  expect(
    await new SupabaseRenderingProfileStore(
      database(null, {
        code: "42P01",
        message:
          'relation "public.prepared_return_rendering_profiles" does not exist',
      }),
    ).lookup("artifact", "lead", "digest"),
  ).toEqual({ kind: "legacy", reason: "previous_schema" });
  expect(
    await new SupabaseRenderingProfileStore(
      database(null, {
        code: "42P01",
        message: 'relation "unrelated" does not exist',
      }),
    ).lookup("artifact", "lead", "digest"),
  ).toEqual({ kind: "unavailable" });
});
it("absent_historical_binding_is_legacy", async () => {
  expect(
    await new SupabaseRenderingProfileStore(database(null, null)).lookup(
      "artifact",
      "lead",
      "digest",
    ),
  ).toEqual({ kind: "legacy", reason: "absent" });
});
