import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * `provisionCapturedLead` is the one place a web capture gains an account and a
 * token, and its whole contract is that it CANNOT fail the capture. So every test
 * here is about a degraded dependency still returning a usable result.
 */
const calls = vi.hoisted(() => ({
  accounts: [] as { email: string; name: string }[],
  links: [] as string[],
  accountResult: { ok: true, userId: "user_1" } as {
    ok: boolean;
    userId?: string;
    reason?: string;
  },
  linkResult: { ok: true, token: "tok_1", link: "http://x/upload/tok_1" } as {
    ok: boolean;
    token?: string;
    link?: string;
  },
  // Set by the "dependency throws" test to make the mocked createCustomerAccount
  // reject instead of resolve. A vi.spyOn on this module would be spying on the
  // mock itself (unreliable, once vi.mock has already replaced it) rather than on
  // real behaviour, so the throw path is driven through the hoisted mock instead.
  throws: false,
  // Set by the "getter throws synchronously" test. Distinct from `throws` above:
  // this makes getCisDocumentStore() itself throw BEFORE any promise exists,
  // mirroring the real failure mode (a malformed SUPABASE_URL throws inside
  // getServiceSupabase()'s synchronous constructor call) — a rejected
  // createUploadLink would not exercise this path at all.
  storeThrows: false,
}));

vi.mock("@/lib/auth/customer-account", () => ({
  createCustomerAccount: async (email: string, name: string) => {
    if (calls.throws) throw new Error("network");
    calls.accounts.push({ email, name });
    return calls.accountResult;
  },
}));

vi.mock("@/lib/cis-documents/store", () => ({
  getCisDocumentStore: () => {
    if (calls.storeThrows) throw new Error("invalid SUPABASE_URL");
    return {
      createUploadLink: async (leadId: string) => {
        calls.links.push(leadId);
        return calls.linkResult;
      },
    };
  },
}));

import { provisionCapturedLead } from "./provision";

const input = {
  leadId: "lead_1",
  email: "dave@example.com",
  name: "Dave Smith",
};

beforeEach(() => {
  calls.accounts = [];
  calls.links = [];
  calls.accountResult = { ok: true, userId: "user_1" };
  calls.linkResult = {
    ok: true,
    token: "tok_1",
    link: "http://x/upload/tok_1",
  };
  calls.throws = false;
  calls.storeThrows = false;
});

describe("provisionCapturedLead", () => {
  it("creates the account and mints the token for the lead", async () => {
    const result = await provisionCapturedLead(input);

    expect(result).toEqual({
      account: true,
      token: "tok_1",
      link: "http://x/upload/tok_1",
    });
    expect(calls.accounts).toEqual([
      { email: "dave@example.com", name: "Dave Smith" },
    ]);
    expect(calls.links).toEqual(["lead_1"]);
  });

  it("treats an already-existing account as provisioned", async () => {
    // createCustomerAccount reports a duplicate address as ok:true/reason:"exists",
    // and that IS the happy path: the same person may have captured before, or
    // arrived via the Facebook form, which pre-creates accounts.
    calls.accountResult = { ok: true, reason: "exists" };

    const result = await provisionCapturedLead(input);

    expect(result.account).toBe(true);
    expect(result.token).toBe("tok_1");
  });

  it("still mints the token when the account cannot be created", async () => {
    // An unconfigured service client must not cost the subbie their upload door.
    calls.accountResult = { ok: false, reason: "not_configured" };

    const result = await provisionCapturedLead(input);

    expect(result).toEqual({
      account: false,
      token: "tok_1",
      link: "http://x/upload/tok_1",
    });
  });

  it("reports no token when minting fails, without throwing", async () => {
    calls.linkResult = { ok: false };

    const result = await provisionCapturedLead(input);

    expect(result).toEqual({
      account: true,
      token: undefined,
      link: undefined,
    });
  });

  it("does not throw when a dependency throws", async () => {
    // Neither dependency is documented as throwing, but this function's caller
    // returns 201 on the strength of it never doing so — so the guarantee is
    // asserted rather than assumed. Driven via the hoisted mock's `throws` flag
    // rather than vi.spyOn, since spying on an already vi.mock'd module isn't
    // reliable.
    calls.throws = true;

    const result = await provisionCapturedLead(input);

    expect(result.account).toBe(false);
  });

  it("does not throw when the store getter itself throws synchronously", async () => {
    // getCisDocumentStore() runs before any promise exists, so a synchronous
    // throw here (e.g. a malformed SUPABASE_URL inside getServiceSupabase()'s
    // constructor) would escape a `.catch()` chained onto its result — this is
    // the path a `.catch()`-only guard cannot cover. The account step still
    // succeeds independently: minting the token is the only thing that failed.
    calls.storeThrows = true;

    const result = await provisionCapturedLead(input);

    expect(result).toEqual({
      account: true,
      token: undefined,
      link: undefined,
    });
  });
});
