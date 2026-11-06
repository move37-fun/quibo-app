import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { SupabaseCisDocumentStore } from "./store";

vi.mock("@/lib/billing/ad-access", () => ({
  requireAdPurchase: async () => "allowed",
}));

vi.mock("@/lib/uploads/duplicates", () => ({
  prepareUniqueFiles: async (
    _client: unknown,
    _leadId: string,
    files: object[],
  ) => ({
    ok: true,
    files: files.map((file) => ({ ...file, sha256: "a".repeat(64) })),
    duplicates: [],
  }),
  removeRejectedFiles: async () => undefined,
}));

const file = () => ({
  name: "statement.pdf",
  type: "application/pdf",
  size: 1024,
  bytes: new Uint8Array([1, 2, 3, 4]),
});
const consentAt = "2026-10-13T10:00:00Z";

function fakeClient(
  options: { commitFails?: boolean; removeThrows?: boolean } = {},
) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const tables: string[] = [];
  const remove = vi.fn(async () => {
    if (options.removeThrows) throw new Error("storage unavailable");
    return { error: null };
  });
  const upload = vi.fn(async () => ({ error: null }));
  const client = {
    from(table: string) {
      tables.push(table);
      const query = {
        eq: () => query,
        is: () => query,
        gt: () => query,
        order: () => query,
        limit: async () => ({
          data: [{ upload_token: "tok-live" }],
          error: null,
        }),
        maybeSingle: async () => ({
          data:
            table === "leads"
              ? { id: "lead-1", session_id: "sid-1" }
              : table === "upload_links"
                ? {
                    id: "link-1",
                    lead_id: "lead-1",
                    token_expires_at: new Date(
                      Date.now() + 86_400_000,
                    ).toISOString(),
                    revoked_at: null,
                    identity_claimed: false,
                  }
                : null,
          error: null,
        }),
      };
      return { select: () => query, insert: async () => ({ error: null }) };
    },
    storage: { from: () => ({ upload, remove }) },
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args });
      if (options.commitFails && name === "commit_canonical_document_upload") {
        return { data: null, error: { message: "paid case" } };
      }
      if (name === "commit_canonical_document_upload") {
        const paths = (args.p_files as { path: string }[]).map(
          (entry) => entry.path,
        );
        return {
          data: {
            id: args.p_batch_id,
            acceptedCount: paths.length,
            acceptedPaths: paths,
            duplicates: [],
          },
          error: null,
        };
      }
      return { data: "lead-1", error: null };
    },
  } as unknown as SupabaseClient;
  return { client, calls, tables, remove };
}

describe("canonical CIS upload", () => {
  it.each([
    ["session", "customer_session"],
    ["verified", "customer_verified"],
    ["token", "customer_token"],
  ] as const)(
    "commits the %s door to canonical inventory",
    async (door, flow) => {
      const { client, calls, tables } = fakeClient();
      const store = new SupabaseCisDocumentStore(client);
      const result =
        door === "session"
          ? await store.recordStatements({
              leadId: "lead-1",
              sessionId: "sid-1",
              consent: true,
              consentAt,
              files: [file()],
            })
          : door === "verified"
            ? await store.recordStatementsForVerifiedCase({
                leadId: "lead-1",
                consent: true,
                consentAt,
                files: [file()],
              })
            : await store.recordStatementsByToken({
                token: "tok-live",
                consent: true,
                consentAt,
                files: [file()],
              });
      expect(result.ok).toBe(true);
      expect(calls).toContainEqual(
        expect.objectContaining({
          name: "commit_canonical_document_upload",
          args: expect.objectContaining({
            p_flow: flow,
            p_upload_token: "tok-live",
            p_bucket: "cis-statements",
            p_lead_id: "lead-1",
          }),
        }),
      );
      expect(tables).not.toContain("cis_documents");
    },
  );

  it("removes staged private objects if canonical commit refuses the case", async () => {
    const { client, remove } = fakeClient({ commitFails: true });
    const result = await new SupabaseCisDocumentStore(
      client,
    ).recordStatementsByToken({
      token: "tok-live",
      consent: true,
      consentAt,
      files: [file()],
    });
    expect(result.ok).toBe(false);
    expect(remove).toHaveBeenCalledWith([
      expect.stringMatching(/statement\.pdf$/),
    ]);
  });

  it("still returns a refusal when staged-object cleanup is unavailable", async () => {
    const { client } = fakeClient({ commitFails: true, removeThrows: true });
    const result = await new SupabaseCisDocumentStore(
      client,
    ).recordStatementsByToken({
      token: "tok-live",
      consent: true,
      consentAt,
      files: [file()],
    });
    expect(result.ok).toBe(false);
  });

  it("claims encrypted identity through the canonical RPC", async () => {
    const previous = process.env.SUPABASE_PII_ENCRYPTION_KEY;
    process.env.SUPABASE_PII_ENCRYPTION_KEY = "test-key";
    try {
      const { client, calls } = fakeClient();
      const result = await new SupabaseCisDocumentStore(
        client,
      ).submitCisDocuments({
        token: "tok-live",
        fullName: "Example Person",
        dateOfBirth: "1990-01-01",
        address: "12 Example Street",
        postcode: "LS1 4DY",
        phone: "07123456789",
        consent: true,
        files: [file()],
      });
      expect(result.ok).toBe(true);
      expect(calls.map((call) => call.name)).toEqual([
        "commit_canonical_document_upload",
        "claim_canonical_upload_identity",
      ]);
      expect(calls[1].args.p_key).toBe("test-key");
    } finally {
      if (previous === undefined)
        delete process.env.SUPABASE_PII_ENCRYPTION_KEY;
      else process.env.SUPABASE_PII_ENCRYPTION_KEY = previous;
    }
  });
});
