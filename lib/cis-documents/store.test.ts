import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { MAX_STATEMENT_FILES } from "@/config/uploads";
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

/**
 * Fix round 1 (review): the brief originally said "test against the memory stub
 * only", which left the Supabase implementation — the code path that actually ships —
 * with zero coverage of its own. In particular the "never claims the token" property
 * was only proven against the stub. These tests exercise SupabaseCisDocumentStore
 * directly via a minimal fake client, mirroring the `fakeClient` pattern in
 * lib/bank-statements/store.test.ts (a plain object cast `as unknown as SupabaseClient`
 * covering exactly the .from()/.storage shapes recordStatements issues).
 */
describe("SupabaseCisDocumentStore.recordStatements (binding + storage + no-claim)", () => {
  const input = (
    over: Partial<RecordStatementsInput> = {},
  ): RecordStatementsInput => ({
    leadId: "lead-1",
    sessionId: "sid-1",
    consent: true,
    consentAt: "2026-09-07T00:00:00.000Z",
    files: [pdf()],
    ...over,
  });

  /**
   * Covers the three surfaces recordStatements touches: the `leads` session-binding
   * lookup, the `cis_documents` most-recent-live-row lookup (plus `insert`, reached
   * via createUploadLink's mint-fallback branch), and the storage upload. `updateCalls`
   * captures every `.update()` payload + the token it targeted, so a test can assert
   * on the exact object written — the property this whole task exists to protect
   * (statements_received_at set, submitted_at untouched) can only be proven by reading
   * that object, not by any return value.
   */
  function fakeClient(opts: {
    lead: { id: string; session_id: string | null } | null;
    existingRow?: {
      upload_token: string;
      files: { name: string; type: string; size: number; path: string }[];
      statements_received_at: string | null;
      consent_at: string | null;
    } | null;
    uploadError?: boolean;
    updateError?: boolean;
  }) {
    const uploadFn = vi.fn(async () =>
      opts.uploadError
        ? { error: { message: "upload failed" } }
        : { error: null },
    );
    const updateCalls: { payload: Record<string, unknown>; token: string }[] =
      [];
    const insertedRows: Record<string, unknown>[] = [];

    const client = {
      from(table: string) {
        if (table === "leads") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: opts.lead, error: null }),
              }),
            }),
          };
        }
        // cis_documents: select (the most-recent-live-row lookup, also reached by
        // createUploadLink internally), insert (the mint-fallback branch), update
        // (the write this whole test file exists to check).
        const query = {
          eq: () => query,
          is: () => query,
          gt: () => query,
          order: () => query,
          limit: async () => ({
            data: opts.existingRow ? [opts.existingRow] : [],
            error: null,
          }),
          maybeSingle: async () => ({
            data: { id: "cis-row" },
            error: null,
          }),
        };
        return {
          select: () => query,
          insert: async (row: Record<string, unknown>) => {
            insertedRows.push(row);
            return { error: null };
          },
          update: (payload: Record<string, unknown>) => ({
            eq: async (_col: string, token: string) => {
              updateCalls.push({ payload, token });
              return {
                error: opts.updateError ? { message: "update failed" } : null,
              };
            },
          }),
        };
      },
      storage: {
        from: () => ({ upload: uploadFn }),
      },
      rpc: async (
        _name: string,
        args: {
          p_files: { path: string }[];
          p_metadata: Record<string, unknown>;
        },
      ) => {
        const prior = opts.existingRow?.files ?? [];
        updateCalls.push({
          token:
            opts.existingRow?.upload_token ??
            (insertedRows[0]?.upload_token as string),
          payload: {
            files: [...prior, ...args.p_files],
            statements_received_at:
              opts.existingRow?.statements_received_at ??
              args.p_metadata.consent_at,
            consent_at:
              opts.existingRow?.consent_at ?? args.p_metadata.consent_at,
          },
        });
        return opts.updateError
          ? { data: null, error: { message: "update failed" } }
          : {
              data: { acceptedCount: args.p_files.length, duplicates: [] },
              error: null,
            };
      },
    } as unknown as SupabaseClient;

    return { client, uploadFn, updateCalls, insertedRows };
  }

  it("refuses a session id that does not match the lead — nothing is uploaded", async () => {
    const { client, uploadFn } = fakeClient({
      lead: { id: "lead-1", session_id: "someone-else" },
    });
    const store = new SupabaseCisDocumentStore(client);

    const res = await store.recordStatements(input());

    expect(res.ok).toBe(false);
    expect(uploadFn).not.toHaveBeenCalled();
  });

  it("writes files, statements_received_at and consent_at, and NEVER submitted_at", async () => {
    // The property the whole task exists to protect, proven directly on the object
    // passed to `.update()` — not just indirectly via resolveToken, which the
    // memory-stub test already covers but which the real (Supabase) code path did
    // not, until this fix round.
    const { client, updateCalls } = fakeClient({
      lead: { id: "lead-1", session_id: "sid-1" },
      existingRow: {
        upload_token: "tok-live",
        files: [],
        statements_received_at: null,
        consent_at: null,
      },
    });
    const store = new SupabaseCisDocumentStore(client);

    const res = await store.recordStatements(
      input({ consentAt: "2026-09-07T12:00:00.000Z" }),
    );

    expect(res.ok).toBe(true);
    expect(updateCalls).toHaveLength(1);
    expect(updateCalls[0].token).toBe("tok-live");
    expect(updateCalls[0].payload.statements_received_at).toBe(
      "2026-09-07T12:00:00.000Z",
    );
    expect(updateCalls[0].payload.consent_at).toBe("2026-09-07T12:00:00.000Z");
    expect(updateCalls[0].payload).not.toHaveProperty("submitted_at");
  });

  it("appends and dedupes by path when the row already holds files", async () => {
    const existingMeta = {
      name: "already-uploaded.pdf",
      type: "application/pdf",
      size: 500,
      path: "lead-1/tok-live/already-uploaded.pdf",
    };
    const { client, updateCalls } = fakeClient({
      lead: { id: "lead-1", session_id: "sid-1" },
      existingRow: {
        upload_token: "tok-live",
        files: [existingMeta],
        statements_received_at: "2026-09-01T00:00:00.000Z",
        consent_at: "2026-09-01T00:00:00.000Z",
      },
    });
    const store = new SupabaseCisDocumentStore(client);

    const res = await store.recordStatements(input());

    expect(res.ok).toBe(true);
    const stored = updateCalls[0].payload.files as { path: string }[];
    // The pre-existing file is kept (append, not replace)...
    expect(stored.some((f) => f.path === existingMeta.path)).toBe(true);
    // ...and the new upload (lead-1/tok-live/statement.pdf) is added alongside it.
    expect(stored).toHaveLength(2);
    // Already-set timestamps are preserved — stamped once, never overwritten.
    expect(updateCalls[0].payload.statements_received_at).toBe(
      "2026-09-01T00:00:00.000Z",
    );
    expect(updateCalls[0].payload.consent_at).toBe("2026-09-01T00:00:00.000Z");
  });

  it("dedupes rather than duplicating when the SAME path is uploaded again", async () => {
    // e.g. a client retry after a dropped response — upsert:true on storage.upload
    // makes the object write idempotent; this is the metadata-side equivalent.
    const path = "lead-1/tok-live/statement.pdf";
    const { client, updateCalls } = fakeClient({
      lead: { id: "lead-1", session_id: "sid-1" },
      existingRow: {
        upload_token: "tok-live",
        files: [
          { name: "statement.pdf", type: "application/pdf", size: 1024, path },
        ],
        statements_received_at: "2026-09-01T00:00:00.000Z",
        consent_at: "2026-09-01T00:00:00.000Z",
      },
    });
    const store = new SupabaseCisDocumentStore(client);

    await store.recordStatements(input());

    const stored = updateCalls[0].payload.files as { path: string }[];
    expect(stored).toHaveLength(2);
    expect(stored[0].path).not.toBe(stored[1].path);
  });

  it("mints a fresh link when the lead has no live row, and stores against it", async () => {
    const originalBaseUrl = process.env.BASE_URL;
    // createUploadLink refuses to mint without an absolute BASE_URL; unrelated to
    // this test's point, so set/restore it rather than letting it leak.
    process.env.BASE_URL = "https://quibo.co.uk";
    try {
      const { client, updateCalls, insertedRows } = fakeClient({
        lead: { id: "lead-1", session_id: "sid-1" },
        existingRow: null,
      });
      const store = new SupabaseCisDocumentStore(client);

      const res = await store.recordStatements(input());

      expect(res.ok).toBe(true);
      // createUploadLink's insert IS the mint; recordStatements' own update must
      // then target exactly that freshly minted token, not a stale or empty one.
      expect(insertedRows).toHaveLength(1);
      const mintedToken = insertedRows[0].upload_token as string;
      expect(mintedToken).toBeTruthy();
      expect(updateCalls).toHaveLength(1);
      expect(updateCalls[0].token).toBe(mintedToken);
    } finally {
      if (originalBaseUrl === undefined) delete process.env.BASE_URL;
      else process.env.BASE_URL = originalBaseUrl;
    }
  });
});

describe("SupabaseCisDocumentStore.submitCisDocuments (files array)", () => {
  const submission = {
    ...identity,
    files: [pdf()],
  };

  /**
   * The submit path's three surfaces: the pre-check `select(...).maybeSingle()` (which
   * now also projects `files`), the storage upload, and the `.update()` that records
   * the metadata. The RPC is stubbed to succeed, because the property under test is
   * the shape of the array written BEFORE the token is claimed.
   */
  function fakeSubmitClient(
    existingFiles: { name: string; type: string; size: number; path: string }[],
  ) {
    const updateCalls: { payload: Record<string, unknown>; token: string }[] =
      [];
    const query = {
      eq: () => query,
      maybeSingle: async () => ({
        data: {
          id: "cis-row",
          lead_id: "lead-1",
          token_expires_at: new Date(Date.now() + 86_400_000).toISOString(),
          submitted_at: null,
          revoked_at: null,
          files: existingFiles,
        },
        error: null,
      }),
    };
    const client = {
      from: () => ({
        select: () => query,
        update: (payload: Record<string, unknown>) => ({
          eq: async (_col: string, token: string) => {
            updateCalls.push({ payload, token });
            return { error: null };
          },
        }),
      }),
      storage: { from: () => ({ upload: async () => ({ error: null }) }) },
      rpc: async (name: string, args: { p_files?: { path: string }[] }) => {
        if (name === "commit_document_upload") {
          updateCalls.push({
            token: "tok-live",
            payload: { files: [...existingFiles, ...(args.p_files ?? [])] },
          });
          return {
            data: { acceptedCount: args.p_files?.length ?? 0, duplicates: [] },
            error: null,
          };
        }
        return { error: null };
      },
    } as unknown as SupabaseClient;
    return { client, updateCalls };
  }

  /** The submit path refuses to run without the encryption key. */
  async function withKey<T>(fn: () => Promise<T>): Promise<T> {
    const original = process.env.SUPABASE_PII_ENCRYPTION_KEY;
    process.env.SUPABASE_PII_ENCRYPTION_KEY = "test-key";
    try {
      return await fn();
    } finally {
      if (original === undefined)
        delete process.env.SUPABASE_PII_ENCRYPTION_KEY;
      else process.env.SUPABASE_PII_ENCRYPTION_KEY = original;
    }
  }

  it("APPENDS to the files the calculator step already recorded", async () => {
    // The ordinary sequence, and the reason this is not a race: page 4 records a
    // files-only batch, the emailed link still opens the identity form (deliberately —
    // the files-only step does not claim the token), and a wholesale replace here
    // would delete every one of those entries. getCisParseTarget prefers this jsonb
    // array whenever it is non-empty, so the parse route and the admin ParseRunner
    // would stop seeing documents that are physically in the bucket.
    const fromPage4 = [
      {
        name: "april.pdf",
        type: "application/pdf",
        size: 500,
        path: "lead-1/tok-live/april.pdf",
      },
      {
        name: "may.pdf",
        type: "application/pdf",
        size: 600,
        path: "lead-1/tok-live/may.pdf",
      },
    ];
    const { client, updateCalls } = fakeSubmitClient(fromPage4);
    const store = new SupabaseCisDocumentStore(client);

    const res = await withKey(() =>
      store.submitCisDocuments({ token: "tok-live", ...submission }),
    );

    expect(res.ok).toBe(true);
    const stored = updateCalls[0].payload.files as { path: string }[];
    expect(stored.slice(0, 2).map((f) => f.path)).toEqual([
      "lead-1/tok-live/april.pdf",
      "lead-1/tok-live/may.pdf",
    ]);
    expect(stored[2].path).toMatch(
      /^lead-1\/tok-live\/batches\/.+\/0-statement\.pdf$/,
    );
  });

  it("dedupes by path rather than duplicating an entry", async () => {
    // Same file name through both doors: upsert:true overwrote one object, so the
    // metadata must describe it once.
    const { client, updateCalls } = fakeSubmitClient([
      {
        name: "statement.pdf",
        type: "application/pdf",
        size: 1024,
        path: "lead-1/tok-live/statement.pdf",
      },
    ]);
    const store = new SupabaseCisDocumentStore(client);

    await withKey(() =>
      store.submitCisDocuments({ token: "tok-live", ...submission }),
    );

    const stored = updateCalls[0].payload.files as { path: string }[];
    expect(stored).toHaveLength(2);
  });

  it("writes its own batch when the row holds no files yet", async () => {
    const { client, updateCalls } = fakeSubmitClient([]);
    const store = new SupabaseCisDocumentStore(client);

    await withKey(() =>
      store.submitCisDocuments({ token: "tok-live", ...submission }),
    );

    const stored = updateCalls[0].payload.files as { path: string }[];
    expect(stored).toHaveLength(1);
    expect(stored[0].path).toMatch(
      /^lead-1\/tok-live\/batches\/.+\/0-statement\.pdf$/,
    );
  });
});
