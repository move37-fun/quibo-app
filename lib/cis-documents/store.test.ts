import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { MAX_STATEMENT_FILES } from "@/config/uploads";

const adAccess = vi.hoisted(() => vi.fn(async () => "allowed"));
vi.mock("@/lib/billing/ad-access", () => ({ requireAdPurchase: adAccess }));

import type { UploadFile } from "@/lib/uploads/files";
import {
  cisFileMetadata,
  MemoryCisDocumentStore,
  memoryCisDocumentStore,
  type RecordStatementsInput,
  SupabaseCisDocumentStore,
} from "./store";

vi.mock("@/lib/uploads/duplicates", () => ({
  prepareUniqueFiles: async (
    _client: unknown,
    _leadId: string,
    files: UploadFile[],
  ) => ({
    ok: true,
    files: files.map((file) => ({ ...file, sha256: "fixture-sha256" })),
    duplicates: [],
  }),
  removeRejectedFiles: async () => undefined,
}));

// A minimal, valid statement file for the memory stub (it never reads the bytes).
const pdf = (): UploadFile => ({
  name: "statement.pdf",
  type: "application/pdf",
  size: 1024,
  bytes: new Uint8Array([1, 2, 3]),
});

// A complete, valid SA100 page TR 1 identity payload (the six new fields + UTR/NI).
const identity = {
  fullName: "Allen Living",
  dateOfBirth: "1990-05-14",
  address: "12 Example Street, Leeds",
  postcode: "LS1 4DY",
  phone: "07123 456789",
  consent: true,
};

// The seven identity PII values that must never appear in any log line. (Employer
// reference used to be an eighth; it is no longer collected — Aaron, 2026-08-10.)
const PII_VALUES = [
  identity.fullName,
  identity.dateOfBirth,
  identity.address,
  identity.postcode,
  identity.phone,
];

/** Mint a fresh single-use token from the stub and pull it out of the returned link. */
async function mintToken(leadId = "lead-1"): Promise<string> {
  const res = await memoryCisDocumentStore.createUploadLink(leadId);
  expect(res.ok).toBe(true);
  // biome-ignore lint/style/noNonNullAssertion: res.ok asserted true above, so link is present
  return res.link!.split("/upload/")[1];
}

describe("MemoryCisDocumentStore.submitCisDocuments (identity fields)", () => {
  it("accepts a full identity submission", async () => {
    const token = await mintToken();
    const result = await memoryCisDocumentStore.submitCisDocuments({
      token,
      ...identity,
      files: [pdf()],
    });
    expect(result).toEqual({ ok: true });
  });

  // The employer reference is no longer part of SubmitInput at all (Aaron, 2026-08-10),
  // so its old "optional field accepts blank" case is gone rather than adapted — there
  // is no longer a field whose optionality could be asserted. This replaces it with the
  // property that now matters: the identity set is complete WITHOUT it.
  it("accepts a submission carrying no employer reference at all", async () => {
    const token = await mintToken();
    const result = await memoryCisDocumentStore.submitCisDocuments({
      token,
      ...identity,
      files: [pdf()],
    });
    expect(result.ok).toBe(true);
  });

  it("rejects a submission whose identity fields fail validation", async () => {
    const token = await mintToken();
    const result = await memoryCisDocumentStore.submitCisDocuments({
      token,
      ...identity,
      postcode: "not-a-postcode",
      files: [pdf()],
    });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/postcode/i);
  });

  it("never logs any PII — mint + submit emit only opaque token/file metadata", async () => {
    const spy = vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      const token = await mintToken();
      const result = await memoryCisDocumentStore.submitCisDocuments({
        token,
        ...identity,
        files: [pdf()],
      });
      expect(result.ok).toBe(true);

      // Flatten every console.info argument to a single searchable string.
      const logged = spy.mock.calls
        .map((args) => args.map((a) => JSON.stringify(a)).join(" "))
        .join(" ");
      for (const value of PII_VALUES) {
        expect(logged).not.toContain(value);
      }
    } finally {
      spy.mockRestore();
    }
  });
});

describe("MemoryCisDocumentStore.revokeUploadLink", () => {
  it("treats a revoked token as expired, not as valid", async () => {
    // A fresh instance, not the shared singleton, so this test's token can't
    // collide with tokens minted by other tests in this file.
    const store = new MemoryCisDocumentStore();
    const { link } = await store.createUploadLink("lead_1");
    // biome-ignore lint/style/noNonNullAssertion: createUploadLink succeeded, so link is present
    const token = link!.split("/upload/")[1];

    expect((await store.resolveToken(token)).status).toBe("valid");

    await store.revokeUploadLink("lead_1");

    // "expired" rather than a new status: the customer-facing copy must not
    // distinguish a revoked link from a lapsed one, and MessagePanel already
    // renders the friendly explanation for expired.
    expect((await store.resolveToken(token)).status).toBe("expired");
  });

  it("is idempotent and reports the count of rows it newly revoked", async () => {
    const store = new MemoryCisDocumentStore();
    await store.createUploadLink("lead_2");
    await store.createUploadLink("lead_2");
    await store.createUploadLink("other-lead");

    const first = await store.revokeUploadLink("lead_2");
    expect(first).toEqual({ ok: true, revoked: 2 });

    // Revoking again finds nothing left to revoke — already-revoked rows don't
    // get re-counted, and the other lead's link is untouched.
    const second = await store.revokeUploadLink("lead_2");
    expect(second).toEqual({ ok: true, revoked: 0 });
  });

  it("also closes the bank-statement door for a revoked token", async () => {
    // findLeadForUnexpiredToken deliberately ignores submitted_at (bank statements
    // are repeatable through the same link), but revocation is an off-switch for
    // the WHOLE link, not just the single-use CIS submission, so it must gate this
    // path too.
    const store = new MemoryCisDocumentStore();
    const { link } = await store.createUploadLink("lead_3");
    // biome-ignore lint/style/noNonNullAssertion: createUploadLink succeeded, so link is present
    const token = link!.split("/upload/")[1];

    expect(await store.findLeadForUnexpiredToken(token)).toBe("lead_3");

    await store.revokeUploadLink("lead_3");

    expect(await store.findLeadForUnexpiredToken(token)).toBeNull();
  });

  it("refuses submitCisDocuments on a revoked token — the door revocation exists for", async () => {
    // The gap this test exists to close: resolveToken honoured revocation, but
    // submitCisDocuments (which POST /api/cis-documents/submit calls with NO
    // resolveToken pre-check) did not, so a revoked link could still accept UTR, NI,
    // date of birth, address, phone and files. This asserts the actual PII-accepting
    // write refuses a revoked token, not just the classification the upload page reads.
    const store = new MemoryCisDocumentStore();
    const { link } = await store.createUploadLink("lead_4");
    // biome-ignore lint/style/noNonNullAssertion: createUploadLink succeeded, so link is present
    const token = link!.split("/upload/")[1];

    await store.revokeUploadLink("lead_4");

    const result = await store.submitCisDocuments({
      token,
      ...identity,
      files: [pdf()],
    });

    expect(result.ok).toBe(false);
    // Same non-revealing message as expired/used — the caller must not be able to tell
    // a revoked link apart from any other kind of invalid one.
    expect(result.error).toBe(
      "This link has already been used or has expired. Ask Quibo for a fresh one.",
    );
  });
});

it("resolves a customer token from canonical upload links when no legacy CIS row exists", async () => {
  const client = {
    from(table: string) {
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data:
                table === "upload_links"
                  ? {
                      lead_id: "lead-1",
                      token_expires_at: "2099-01-01T00:00:00Z",
                      identity_claimed: false,
                      revoked_at: null,
                    }
                  : null,
              error: null,
            }),
          }),
        }),
      };
    },
  } as unknown as SupabaseClient;

  expect(
    await new SupabaseCisDocumentStore(client).resolveToken("token"),
  ).toEqual({ status: "valid" });
});

it("refuses an unpaid ad lead's canonical upload token", async () => {
  adAccess.mockResolvedValueOnce("payment_required");
  const client = {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: {
              lead_id: "lead-unpaid",
              token_expires_at: "2099-01-01T00:00:00Z",
              identity_claimed: false,
              revoked_at: null,
            },
            error: null,
          }),
        }),
      }),
    }),
  } as unknown as SupabaseClient;
  expect(
    await new SupabaseCisDocumentStore(client).resolveToken("token"),
  ).toEqual({ status: "not_found" });
});

it("finds the lead from a claimed canonical link for repeatable uploads", async () => {
  const client = {
    from(table: string) {
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data:
                table === "upload_links"
                  ? {
                      lead_id: "lead-1",
                      token_expires_at: "2099-01-01T00:00:00Z",
                      revoked_at: null,
                      identity_claimed: true,
                    }
                  : null,
              error: null,
            }),
          }),
        }),
      };
    },
  } as unknown as SupabaseClient;

  expect(
    await new SupabaseCisDocumentStore(client).findLeadForUnexpiredToken(
      "token",
    ),
  ).toBe("lead-1");
});

it("finds the latest active token from canonical links for a returning lead", async () => {
  const client = {
    from(table: string) {
      const query = {
        eq: () => query,
        is: () => query,
        gt: () => query,
        order: () => query,
        limit: () => query,
        maybeSingle: async () => ({
          data:
            table === "upload_links"
              ? {
                  upload_token: "new-token",
                  token_expires_at: "2099-01-01T00:00:00Z",
                  revoked_at: null,
                }
              : null,
          error: null,
        }),
      };
      return { select: () => query };
    },
  } as unknown as SupabaseClient;

  expect(
    await new SupabaseCisDocumentStore(client).findActiveTokenForLead("lead-1"),
  ).toBe("new-token");
});

it("uses an older live link when the newest link was revoked", async () => {
  const rows = [
    {
      upload_token: "new-revoked",
      token_expires_at: "2099-01-01T00:00:00Z",
      revoked_at: "2026-10-13T00:00:00Z",
    },
    {
      upload_token: "older-live",
      token_expires_at: "2099-01-01T00:00:00Z",
      revoked_at: null,
    },
  ];
  let onlyUnrevoked = false;
  let expiresAfter = "";
  const query = {
    eq: () => query,
    is: () => {
      onlyUnrevoked = true;
      return query;
    },
    gt: (_column: string, value: string) => {
      expiresAfter = value;
      return query;
    },
    order: () => query,
    limit: () => query,
    maybeSingle: async () => ({
      data:
        rows.find(
          (row) =>
            (!onlyUnrevoked || row.revoked_at === null) &&
            (!expiresAfter || row.token_expires_at > expiresAfter),
        ) ?? null,
      error: null,
    }),
  };
  const client = {
    from: () => ({ select: () => query }),
  } as unknown as SupabaseClient;

  expect(
    await new SupabaseCisDocumentStore(client).findActiveTokenForLead("lead-1"),
  ).toBe("older-live");
});

describe("findActiveTokenForLead", () => {
  it("returns the token minted for the lead", async () => {
    const store = new MemoryCisDocumentStore();
    const minted = await store.createUploadLink("lead-1");
    expect(minted.ok).toBe(true);
    expect(await store.findActiveTokenForLead("lead-1")).toBe(minted.token);
  });

  it("still returns a token whose CIS submission was already spent", async () => {
    // The person asking to get back in is usually the person who already
    // submitted. Treating a spent token as absent would hide the journey from
    // exactly the people who need it, matching findLeadForUnexpiredToken.
    //
    // Spent via the real submitCisDocuments API (not a cast around SubmitInput):
    // an invalid identity payload would fail validation and return before
    // `entry.used` is ever set, so it would spend nothing and this test would
    // pass for the wrong reason.
    const store = new MemoryCisDocumentStore();
    const minted = await store.createUploadLink("lead-2");
    expect(minted.ok).toBe(true);
    const token = minted.token as string;
    const submitResult = await store.submitCisDocuments({
      token,
      ...identity,
      files: [pdf()],
    });
    expect(submitResult.ok).toBe(true);
    expect(await store.findActiveTokenForLead("lead-2")).toBe(token);
  });

  it("returns null once the link is revoked", async () => {
    const store = new MemoryCisDocumentStore();
    await store.createUploadLink("lead-3");
    await store.revokeUploadLink("lead-3");
    expect(await store.findActiveTokenForLead("lead-3")).toBeNull();
  });

  it("returns null for a lead that has no link", async () => {
    const store = new MemoryCisDocumentStore();
    expect(await store.findActiveTokenForLead("lead-4")).toBeNull();
  });

  it("returns null for an empty lead id", async () => {
    const store = new MemoryCisDocumentStore();
    expect(await store.findActiveTokenForLead("")).toBeNull();
  });
});

/**
 * cis_documents carried NO file metadata at all until 1 Sep 2026 — files were
 * enumerated by listing the bucket, so there was no size, no MIME and no record
 * once an object was gone. This helper closes that, and the risk worth pinning is
 * DRIFT: it exists to mirror lib/bank-statements/store.ts's `fileMetadata` field
 * for field, so a reader that handles one shape handles both. Dropping `size`
 * here — the field this was added for — would be silent, because nothing displays
 * it yet.
 */
describe("cisFileMetadata", () => {
  it("records name, type, size and path — never the bytes", () => {
    const meta = cisFileMetadata(
      {
        name: "october.pdf",
        type: "application/pdf",
        size: 20_480,
        bytes: new Uint8Array([1, 2, 3]),
      },
      "lead-1/tok-1/october.pdf",
    );

    expect(meta).toEqual({
      name: "october.pdf",
      type: "application/pdf",
      size: 20_480,
      path: "lead-1/tok-1/october.pdf",
    });
    // The bytes must never reach a column: this row is metadata about storage,
    // not a second copy of the document.
    expect(Object.keys(meta)).not.toContain("bytes");
  });

  it("sanitises the filename, so the stored name matches the stored path", () => {
    const meta = cisFileMetadata(
      {
        name: "../../etc/pass wd.pdf",
        type: "application/pdf",
        size: 1,
        bytes: new Uint8Array(),
      },
      "lead-1/tok-1/whatever.pdf",
    );

    // The upload path is built from sanitizeFilename(file.name), so recording the
    // RAW name here would put a name in the row that addresses no object.
    expect(meta.name).not.toContain("..");
    expect(meta.name).not.toContain("/");
  });
});

describe("recordStatements — files-only CIS statements", () => {
  const input = (over: Partial<RecordStatementsInput> = {}) => ({
    leadId: "lead-1",
    sessionId: "sid-1",
    consent: true,
    consentAt: new Date().toISOString(),
    files: [pdf()],
    ...over,
  });

  it("accepts a statements-only batch", async () => {
    const store = new MemoryCisDocumentStore();
    const res = await store.recordStatements(input());
    expect(res.ok).toBe(true);
  });

  it("DOES NOT claim the token — the emailed link keeps working", async () => {
    // The invariant the whole design rests on. Claiming it here would make
    // resolveToken report "used", closing the identity door and the repeatable
    // bank-statement door on the subbie's own link.
    const store = new MemoryCisDocumentStore();
    const link = await store.createUploadLink("lead-1");
    expect(link.ok).toBe(true);

    await store.recordStatements(input());

    const token = link.token as string;
    expect((await store.resolveToken(token)).status).toBe("valid");
  });

  it("refuses an empty file set", async () => {
    const store = new MemoryCisDocumentStore();
    const res = await store.recordStatements(input({ files: [] }));
    expect(res.ok).toBe(false);
    expect(res.error).toBeTruthy();
  });

  it("refuses more files than the CIS cap", async () => {
    const store = new MemoryCisDocumentStore();
    const tooMany = Array.from({ length: MAX_STATEMENT_FILES + 1 }, pdf);
    const res = await store.recordStatements(input({ files: tooMany }));
    expect(res.ok).toBe(false);
  });

  it("refuses a missing session id", async () => {
    const store = new MemoryCisDocumentStore();
    const res = await store.recordStatements(input({ sessionId: "  " }));
    expect(res.ok).toBe(false);
  });

  it("refuses an unticked consent box", async () => {
    const store = new MemoryCisDocumentStore();
    const res = await store.recordStatements(input({ consent: false }));
    expect(res.ok).toBe(false);
  });

  it("never logs file contents or the token", async () => {
    const store = new MemoryCisDocumentStore();
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const link = await store.createUploadLink("lead-1");
    await store.recordStatements(input());
    const logged = [...spy.mock.calls, ...errSpy.mock.calls]
      .flat()
      .map(String)
      .join(" ");
    expect(logged).not.toContain(link.token as string);
    expect(logged).not.toContain("statement.pdf");
    spy.mockRestore();
    errSpy.mockRestore();
  });
});
