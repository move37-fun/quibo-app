import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The load-bearing property is the difference between "you have sent us nothing" and
 * "we could not look" — an empty list rendered after a failed read tells a subbie who
 * uploaded last week that Quibo has lost their bank statements.
 *
 * The other one is the redaction rule: no storage path and no CIS upload token may
 * appear in the return value, because both are credentials.
 */

const state = vi.hoisted(() => ({
  configured: true,
  batches: {
    data: [
      {
        id: "batch-1",
        account_label: "Barclays current",
        period_start: "2025-10-01",
        period_end: "2025-11-30",
        uploaded_at: "2026-08-20T09:00:00Z",
        files: [
          { name: "oct.pdf", size: 2048, path: "lead-1/batch-1/oct.pdf" },
          { name: "nov.pdf", size: 4096, path: "lead-1/batch-1/nov.pdf" },
        ],
      },
    ] as unknown[] | null,
    error: null as { message: string } | null,
  },
  cis: {
    data: [
      {
        id: "cis-1",
        upload_token: "tok-secret",
        submitted_at: "2026-08-19T09:00:00Z",
      },
    ] as unknown[] | null,
    error: null as { message: string } | null,
  },
  cisFiles: [
    { name: "statement.pdf", path: "lead-1/tok-secret/statement.pdf" },
  ],
}));

vi.mock("@/lib/admin/files", () => ({
  listCisFiles: async () => state.cisFiles,
}));

/**
 * A minimal PostgREST-shaped chain. BOTH queries terminate on `.order(...)`, so that is
 * the method that resolves — a thenable chain object would be treated as a promise by
 * `await` anywhere it leaked, which Biome rightly refuses.
 *
 * The fixture is chosen by the table the chain started on, so the two reads can fail
 * independently.
 */
vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: () => {
    if (!state.configured) return null;
    return {
      from: (table: string) => {
        const result =
          table === "bank_statement_uploads" ? state.batches : state.cis;
        const chain = {
          select: () => chain,
          eq: () => chain,
          not: () => chain,
          order: async () => result,
        };
        return chain;
      },
    };
  },
}));

import { loadCaseDocuments } from "./documents";

beforeEach(() => {
  state.configured = true;
  state.batches.error = null;
  state.cis.error = null;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("loadCaseDocuments", () => {
  it("lists a batch's files with their display metadata", async () => {
    const docs = await loadCaseDocuments("lead-1");

    expect(docs.readFailed).toBe(false);
    expect(docs.statements).toHaveLength(1);
    expect(docs.statements[0]).toMatchObject({
      id: "batch-1",
      accountLabel: "Barclays current",
      periodStart: "2025-10-01",
      periodEnd: "2025-11-30",
    });
    expect(docs.statements[0]?.files).toEqual([
      { name: "oct.pdf", sizeBytes: 2048, index: 0 },
      { name: "nov.pdf", sizeBytes: 4096, index: 1 },
    ]);
  });

  it("never returns a storage path or a CIS upload token", async () => {
    const docs = await loadCaseDocuments("lead-1");

    const serialised = JSON.stringify(docs);
    // The token IS the WhatsApp upload link; a path plus the service role is a read
    // of someone's bank statement.
    expect(serialised).not.toContain("tok-secret");
    expect(serialised).not.toContain("lead-1/batch-1/oct.pdf");
  });

  it("distinguishes a failed read from an empty case", async () => {
    state.batches.error = { message: "boom" };

    const docs = await loadCaseDocuments("lead-1");

    // Not silently empty: the UI must be able to say "we couldn't load these".
    expect(docs.readFailed).toBe(true);
  });

  it("reports a failure rather than an empty list when Supabase is unconfigured", async () => {
    state.configured = false;

    const docs = await loadCaseDocuments("lead-1");

    expect(docs).toEqual({ statements: [], cis: [], readFailed: true });
  });
});
