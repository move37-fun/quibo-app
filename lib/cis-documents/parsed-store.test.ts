import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  client: null as unknown,
}));

vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: () => state.client,
}));

import {
  buildParsedCisStatementInsert,
  getParsedCisStatementsForDocument,
  recordParsedCisStatement,
} from "@/lib/cis-documents/parsed-store";

const ROW = {
  documentId: "doc-1",
  leadId: "lead-1",
  filePath: "lead-1/tok/statement.pdf",
  outcome: "reconciled" as const,
  reconCode: null,
  detail: null,
  parsed: null,
  model: "claude-opus-5",
  usage: { inputTokens: 10, outputTokens: 20 },
};

beforeEach(() => {
  state.client = null;
});

describe("buildParsedCisStatementInsert", () => {
  it("maps the domain shape to snake_case columns", () => {
    expect(buildParsedCisStatementInsert(ROW)).toEqual({
      document_id: "doc-1",
      lead_id: "lead-1",
      file_path: "lead-1/tok/statement.pdf",
      outcome: "reconciled",
      recon_code: null,
      detail: null,
      parsed: null,
      model: "claude-opus-5",
      usage: { inputTokens: 10, outputTokens: 20 },
      prompt_sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
      schema_sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
      rule_version: "2026-10-02",
    });
  });
});

describe("recordParsedCisStatement", () => {
  it("returns false rather than throwing when Supabase is unconfigured", async () => {
    expect(await recordParsedCisStatement(ROW)).toBe(false);
  });

  it("returns false rather than throwing when the insert errors", async () => {
    state.client = {
      from: () => ({ insert: async () => ({ error: { message: "boom" } }) }),
    };
    expect(await recordParsedCisStatement(ROW)).toBe(false);
  });

  it("returns false rather than throwing when the client itself rejects", async () => {
    state.client = {
      from: () => ({
        insert: async () => {
          throw new Error("network");
        },
      }),
    };
    expect(await recordParsedCisStatement(ROW)).toBe(false);
  });

  it("returns true on a successful insert", async () => {
    state.client = { from: () => ({ insert: async () => ({ error: null }) }) };
    expect(await recordParsedCisStatement(ROW)).toBe(true);
  });

  it("retries without review metadata on the previous schema", async () => {
    const insert = vi
      .fn()
      .mockResolvedValueOnce({
        error: {
          code: "PGRST204",
          message:
            "Could not find the 'prompt_sha256' column in the schema cache",
        },
      })
      .mockResolvedValueOnce({ error: null });
    state.client = { from: () => ({ insert }) };
    expect(await recordParsedCisStatement(ROW)).toBe(true);
    expect(insert).toHaveBeenCalledTimes(2);
    expect(insert.mock.calls[1]?.[0]?.prompt_sha256).toBeUndefined();
    expect(insert.mock.calls[1]?.[0]?.document_id).toBe("doc-1");
  });
});

describe("getParsedCisStatementsForDocument", () => {
  /** Minimal stub of the select→eq→order chain. */
  function reader(result: { data: unknown; error: unknown }) {
    return {
      from: () => ({
        select: () => ({ eq: () => ({ order: async () => result }) }),
      }),
    };
  }

  it("returns null — NOT [] — when Supabase is unconfigured", async () => {
    expect(await getParsedCisStatementsForDocument("doc-1")).toBeNull();
  });

  it("returns null — NOT [] — when the read errors", async () => {
    // Load-bearing: the route treats "zero rows" as "not yet parsed", so collapsing a
    // transient read failure into an empty array would authorise re-transmitting a
    // statement that already reconciled.
    state.client = reader({ data: null, error: { message: "jwt expired" } });
    expect(await getParsedCisStatementsForDocument("doc-1")).toBeNull();
  });

  it("returns an empty array when the document genuinely has no rows", async () => {
    state.client = reader({ data: [], error: null });
    expect(await getParsedCisStatementsForDocument("doc-1")).toEqual([]);
  });

  it("maps columns back to the domain shape, carrying parsedAt", async () => {
    state.client = reader({
      data: [
        {
          document_id: "doc-1",
          lead_id: "lead-1",
          file_path: "p.pdf",
          outcome: "failed",
          recon_code: "liable_mismatch",
          detail: "liable ≠ gross − materials",
          parsed: null,
          model: "claude-opus-5",
          usage: null,
          parsed_at: "2026-09-03T10:00:00Z",
        },
      ],
      error: null,
    });
    expect(await getParsedCisStatementsForDocument("doc-1")).toEqual([
      {
        documentId: "doc-1",
        leadId: "lead-1",
        filePath: "p.pdf",
        outcome: "failed",
        reconCode: "liable_mismatch",
        detail: "liable ≠ gross − materials",
        parsed: null,
        model: "claude-opus-5",
        usage: null,
        parsedAt: "2026-09-03T10:00:00Z",
      },
    ]);
  });
});
