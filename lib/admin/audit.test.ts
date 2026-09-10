import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";

// logAdminAction calls getServiceSupabase() internally (not injected), so mock the
// module to control "unconfigured" (null) vs a fake client per test — same pattern
// as lib/bank-statements/proposal-store.test.ts.
vi.mock("@/lib/supabase/server", () => ({ getServiceSupabase: vi.fn() }));

import { logAdminAction, SYSTEM_ACTOR_EMAIL } from "@/lib/admin/audit";
import type { Profile } from "@/lib/admin/session";
import { getServiceSupabase } from "@/lib/supabase/server";

const mockGetClient = vi.mocked(getServiceSupabase);

const profile: Profile = {
  id: "u-1",
  email: "gabriel@move37.fun",
  role: "admin",
  display_name: null,
  avatar_url: null,
};

/** A fake client exposing only the `.from().insert()` chain logAdminAction uses. */
function fakeClient(insert: ReturnType<typeof vi.fn>): SupabaseClient {
  return { from: () => ({ insert }) } as unknown as SupabaseClient;
}

describe("logAdminAction", () => {
  afterEach(() => {
    vi.resetAllMocks();
  });

  it("records an automatic run against the named system actor, not a null one", async () => {
    // A bare null in both columns already means "identity couldn't be resolved", so
    // a system action would be indistinguishable from a broken one on /admin/audit —
    // which reads actor_email as its display fallback.
    const insert = vi.fn().mockResolvedValue({ error: null });
    mockGetClient.mockReturnValue(fakeClient(insert));

    await logAdminAction({
      action: "statements_parsed",
      actor: null,
      systemActor: true,
      subjectType: "file",
      subjectId: "bank-statements/x.pdf",
    });

    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({
        actor_id: null,
        actor_email: SYSTEM_ACTOR_EMAIL,
      }),
    );
  });

  it("still writes a null actor_email when identity genuinely could not be resolved", async () => {
    // The case systemActor exists to be distinguished from: no operator, no flag —
    // a plain unresolved actor, exactly as before this change.
    const insert = vi.fn().mockResolvedValue({ error: null });
    mockGetClient.mockReturnValue(fakeClient(insert));

    await logAdminAction({ action: "statements_parsed", actor: null });

    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({ actor_id: null, actor_email: null }),
    );
  });

  it("writes the real admin's id and email, unaffected by the systemActor branch", async () => {
    // Every existing call site passes a real Profile and never sets systemActor —
    // this pins that the new branch does not change that behaviour.
    const insert = vi.fn().mockResolvedValue({ error: null });
    mockGetClient.mockReturnValue(fakeClient(insert));

    await logAdminAction({ action: "signed_in", actor: profile });

    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({
        actor_id: "u-1",
        actor_email: "gabriel@move37.fun",
      }),
    );
  });

  it("makes a real actor PLUS systemActor a compile error, not a runtime one", async () => {
    // THE INVARIANT THIS FIX EXISTS FOR, and the only place it can be checked.
    //
    // `systemActor` wins unconditionally when the row is built, so the forbidden pair
    // writes "system:auto-pipeline" over a real person's email while `actor_id` still
    // carries their uuid — a compliance record attributing a human's action to the
    // system. Nothing at runtime can catch that: the row is well-formed and renders
    // perfectly on /admin/audit. `AuditActor` being a discriminated union is what
    // makes it unbuildable, so a type-level assertion is the test.
    //
    // If this line ever stops erroring, the union has been loosened back into two
    // independently-optional fields and the hole is open again.
    const insert = vi.fn().mockResolvedValue({ error: null });
    mockGetClient.mockReturnValue(fakeClient(insert));

    await logAdminAction({
      action: "statements_parsed",
      actor: profile,
      // @ts-expect-error `systemActor?: never` on the human-actor member of
      // AuditActor — a real Profile and a system run are mutually exclusive.
      systemActor: true,
    });
  });

  it("returns false and does not throw when Supabase is unconfigured", async () => {
    mockGetClient.mockReturnValue(null);

    await expect(
      logAdminAction({ action: "statements_parsed", actor: null }),
    ).resolves.toBe(false);
  });

  it("returns false and does not throw when the insert errors", async () => {
    const insert = vi
      .fn()
      .mockResolvedValue({ error: { message: "permission denied" } });
    mockGetClient.mockReturnValue(fakeClient(insert));

    await expect(
      logAdminAction({ action: "statements_parsed", actor: null }),
    ).resolves.toBe(false);
  });
});
