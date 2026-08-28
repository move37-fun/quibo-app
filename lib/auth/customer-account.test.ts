import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * createCustomerAccount is called from an unattended lead-form webhook (Task 6's
 * runLeadFormIntake), so the two properties that matter most are: a duplicate
 * address is treated as SUCCESS, and nothing here ever throws — a failure is
 * always a returned `reason`, never an exception that would take the whole
 * intake down with it.
 */

const h = vi.hoisted(() => ({
  svc: {
    auth: {
      admin: {
        createUser: vi.fn(),
      },
    },
  },
  configured: true,
}));

vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: () => (h.configured ? h.svc : null),
}));

import { createCustomerAccount } from "./customer-account";

beforeEach(() => {
  h.configured = true;
  h.svc.auth.admin.createUser.mockReset();
});

describe("createCustomerAccount", () => {
  it("creates the account with email_confirm true and no mail sent", async () => {
    h.svc.auth.admin.createUser.mockResolvedValue({
      data: { user: { id: "user-1" } },
      error: null,
    });

    const result = await createCustomerAccount(
      "subbie@example.com",
      "Dave Plumber",
    );

    expect(result).toEqual({ ok: true, userId: "user-1" });
    expect(h.svc.auth.admin.createUser).toHaveBeenCalledWith({
      email: "subbie@example.com",
      email_confirm: true,
      user_metadata: { full_name: "Dave Plumber" },
    });
  });

  // The trap: the same person can fill the Facebook form twice, or have signed
  // up through the calculator earlier. Supabase reports the duplicate address
  // as an error — for us that is the happy path, not a reason to drop the lead.
  it("treats an existing address as success, not failure", async () => {
    h.svc.auth.admin.createUser.mockResolvedValue({
      data: { user: null },
      error: {
        message: "A user with this email address has already been registered",
      },
    });

    await expect(
      createCustomerAccount("a@b.com", "Dave"),
    ).resolves.toMatchObject({ ok: true, reason: "exists" });
  });

  // PRIMARY signal: GoTrue's typed `error.code`, not the message. A message
  // deliberately chosen NOT to match the fallback regex, so this only passes
  // if the code check is actually doing the work.
  it("treats error.code 'email_exists' as a duplicate, independent of the message", async () => {
    h.svc.auth.admin.createUser.mockResolvedValue({
      data: { user: null },
      error: {
        code: "email_exists",
        message: "Unable to validate email address",
      },
    });

    await expect(
      createCustomerAccount("a@b.com", "Dave"),
    ).resolves.toMatchObject({ ok: true, reason: "exists" });
  });

  it("treats error.code 'user_already_exists' as a duplicate too", async () => {
    h.svc.auth.admin.createUser.mockResolvedValue({
      data: { user: null },
      error: {
        code: "user_already_exists",
        message: "Unable to validate email address",
      },
    });

    await expect(
      createCustomerAccount("a@b.com", "Dave"),
    ).resolves.toMatchObject({ ok: true, reason: "exists" });
  });

  it("also recognises the shorter 'already exists' wording as a duplicate", async () => {
    h.svc.auth.admin.createUser.mockResolvedValue({
      data: { user: null },
      error: { message: "User already exists" },
    });

    await expect(
      createCustomerAccount("a@b.com", "Dave"),
    ).resolves.toMatchObject({ ok: true, reason: "exists" });
  });

  it("reports not_configured without calling Supabase when the environment is dark", async () => {
    h.configured = false;

    const result = await createCustomerAccount("a@b.com", "Dave");

    expect(result).toEqual({ ok: false, reason: "not_configured" });
    expect(h.svc.auth.admin.createUser).not.toHaveBeenCalled();
  });

  it("reports failed on a genuine error, and never throws", async () => {
    h.svc.auth.admin.createUser.mockResolvedValue({
      data: { user: null },
      error: { message: "Internal server error" },
    });

    await expect(createCustomerAccount("a@b.com", "Dave")).resolves.toEqual({
      ok: false,
      reason: "failed",
    });
  });
});
