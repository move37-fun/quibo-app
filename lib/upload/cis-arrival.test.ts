import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The load-bearing properties here are the same two the dashboard listing has, plus
 * one this surface adds.
 *
 * 1. "Nothing arrived" and "we could not look" both answer null, because both render
 *    as no section. Neither may render as an assertion that we hold nothing.
 * 2. A row that proves arrival survives a failed storage listing, with no names. The
 *    row is the more important fact.
 * 3. BOTH arrival markers count. `submitted_at` alone would tell a subbie who had
 *    just uploaded twelve statements through the in-calculator step that we were
 *    still waiting for them.
 */

const state = vi.hoisted(() => ({
  configured: true,
  rows: {
    data: [
      {
        upload_token: "tok-secret",
        submitted_at: "2026-08-19T09:00:00Z",
        statements_received_at: null,
      },
    ] as unknown[] | null,
    error: null as { message: string } | null,
  },
  files: [{ name: "statement.pdf", path: "lead-1/tok-secret/statement.pdf" }],
  filesThrow: false,
  /** Every builder method called on the chain, in order. */
  calls: [] as { name: string; args: unknown[] }[],
}));

vi.mock("@/lib/admin/files", () => ({
  listCisFiles: async () => {
    if (state.filesThrow) throw new Error("storage down");
    return state.files;
  },
}));
vi.mock("@/lib/cis-documents/parse-target", () => ({
  getCisParseTarget: async () => ({
    ok: true,
    target: { files: state.files },
  }),
}));
vi.mock("@/lib/cis-documents/parsed-store", () => ({
  getParsedCisStatementsForDocument: async () => [],
}));
vi.mock("@/lib/cis-documents/pipeline-lease", () => ({
  readCisPipelineActivity: async () => ({ liveClaim: null }),
}));
vi.mock("@/lib/cis-documents/pipeline-status", () => ({
  summarizeCisFiles: (files: { name: string; path: string }[]) =>
    files.map((file) => ({ ...file, state: "waiting" })),
}));

vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: () => {
    if (!state.configured) return null;
    const chain = {
      select: (...args: unknown[]) => {
        state.calls.push({ name: "select", args });
        return chain;
      },
      eq: (...args: unknown[]) => {
        state.calls.push({ name: "eq", args });
        return chain;
      },
      or: (...args: unknown[]) => {
        state.calls.push({ name: "or", args });
        return chain;
      },
      // The chain terminates on `.order(...)`, so that is what resolves.
      order: (...args: unknown[]) => {
        state.calls.push({ name: "order", args });
        return Promise.resolve(state.rows);
      },
    };
    return { from: () => chain };
  },
}));

import { loadCisArrival } from "./cis-arrival";
import { documentRemovalReference } from "./document-removal-reference";

const LEAD = "lead-1";

beforeEach(() => {
  state.configured = true;
  state.rows = {
    data: [
      {
        upload_token: "tok-secret",
        submitted_at: "2026-08-19T09:00:00Z",
        statements_received_at: null,
      },
    ],
    error: null,
  };
  state.files = [
    { name: "statement.pdf", path: "lead-1/tok-secret/statement.pdf" },
  ];
  state.filesThrow = false;
  state.calls = [];
});

describe("loadCisArrival", () => {
  it("mints removable legacy CIS files against the viewer's current token", async () => {
    state.files = [
      { name: "statement.pdf", path: "lead-1/old-token/statement.pdf" },
    ];
    state.rows = {
      data: [
        {
          id: "doc-1",
          upload_token: "old-token",
          submitted_at: "2026-08-19T09:00:00Z",
          statements_received_at: null,
          files: [],
          manifest_locked: false,
        },
      ],
      error: null,
    };
    const arrival = await loadCisArrival(LEAD, "viewer-token");
    expect(arrival?.uploads?.[0]?.files[0]?.removeRef).toBe(
      documentRemovalReference(
        "viewer-token",
        "doc-1",
        "lead-1/old-token/statement.pdf",
      ),
    );
  });
  it("names the statements we hold and reports when they arrived", async () => {
    await expect(loadCisArrival(LEAD, "viewer-token")).resolves.toMatchObject({
      files: [
        { name: "statement.pdf", path: "lead-1/tok-secret/statement.pdf" },
      ],
      receivedAt: "2026-08-19T09:00:00Z",
    });
  });

  it("counts the in-calculator marker, not only the tokenised one", async () => {
    state.rows = {
      data: [
        {
          upload_token: "tok-secret",
          submitted_at: null,
          statements_received_at: "2026-09-10T09:00:00Z",
        },
      ],
      error: null,
    };

    const arrival = await loadCisArrival(LEAD, "viewer-token");

    expect(arrival?.receivedAt).toBe("2026-09-10T09:00:00Z");
    expect(arrival?.files).toHaveLength(1);
  });

  it("asks the database for either marker", async () => {
    await loadCisArrival(LEAD, "viewer-token");

    // Hand-written PostgREST strings `tsc` cannot check, so they are asserted.
    const or = state.calls.find((call) => call.name === "or");
    expect(or?.args[0]).toBe(
      "submitted_at.not.is.null,statements_received_at.not.is.null",
    );
    // Ordered on a column that is non-null on every row: both markers are nullable,
    // so ordering on one puts every row of the other kind in an undefined position.
    const order = state.calls.find((call) => call.name === "order");
    expect(order?.args[0]).toBe("created_at");
  });

  it("reports the newest arrival across several rows", async () => {
    state.rows = {
      data: [
        {
          upload_token: "tok-a",
          submitted_at: "2026-09-10T09:00:00Z",
          statements_received_at: null,
        },
        {
          upload_token: "tok-b",
          submitted_at: null,
          statements_received_at: "2026-08-01T09:00:00Z",
        },
      ],
      error: null,
    };

    const arrival = await loadCisArrival(LEAD, "viewer-token");

    expect(arrival?.receivedAt).toBe("2026-09-10T09:00:00Z");
    // Every arrived row's files, not just the newest one's: a subbie who sent
    // statements through two links has sent us both sets.
    expect(arrival?.files).toHaveLength(2);
  });

  it("says nothing when no statements have arrived", async () => {
    state.rows = { data: [], error: null };

    await expect(loadCisArrival(LEAD, "viewer-token")).resolves.toBeNull();
  });

  it("reports unknown processing when the row could not be read", async () => {
    state.rows = { data: null, error: { message: "boom" } };

    await expect(loadCisArrival(LEAD, "viewer-token")).resolves.toEqual({
      files: [],
      receivedAt: null,
      stateReadFailed: true,
    });
  });

  it("says nothing when Supabase is not configured", async () => {
    state.configured = false;

    await expect(loadCisArrival(LEAD, "viewer-token")).resolves.toBeNull();
  });

  it("still reports the arrival when the files cannot be listed", async () => {
    state.filesThrow = true;

    await expect(loadCisArrival(LEAD, "viewer-token")).resolves.toMatchObject({
      files: [],
      receivedAt: "2026-08-19T09:00:00Z",
    });
  });

  it("skips a row with no token rather than listing the whole bucket", async () => {
    state.rows = {
      data: [
        {
          upload_token: null,
          submitted_at: "2026-08-19T09:00:00Z",
          statements_received_at: null,
        },
      ],
      error: null,
    };

    await expect(loadCisArrival(LEAD, "viewer-token")).resolves.toMatchObject({
      files: [],
      receivedAt: "2026-08-19T09:00:00Z",
    });
  });
});
