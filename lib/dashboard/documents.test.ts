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
        uploaded_at: "2026-08-20T09:00:00Z",
        documents: [
          {
            name: "oct.pdf",
            size_bytes: 2048,
            storage_path: "lead-1/batch-1/oct.pdf",
            document_type: "bank",
            file_index: 0,
          },
          {
            name: "nov.pdf",
            size_bytes: 4096,
            storage_path: "lead-1/batch-1/nov.pdf",
            document_type: "bank",
            file_index: 1,
          },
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
        statements_received_at: "2026-08-19T09:00:00Z",
      },
    ] as unknown[] | null,
    error: null as { message: string } | null,
  },
  cisFiles: [
    { name: "statement.pdf", path: "lead-1/tok-secret/statement.pdf" },
  ],
  /** Every builder method called on the `cis_documents` chain, in order. */
  cisCalls: [] as { name: string; args: unknown[] }[],
  tables: [] as string[],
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
 * independently. The CIS chain also RECORDS every method call, because the filter and
 * the ordering column are hand-written PostgREST strings `tsc` cannot check.
 */
vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: () => {
    if (!state.configured) return null;
    return {
      from: (table: string) => {
        state.tables.push(table);
        const isCis = table === "upload_links";
        const result = isCis ? state.cis : state.batches;
        const record = (name: string, args: unknown[]) => {
          if (isCis) state.cisCalls.push({ name, args });
        };
        const chain = {
          select: (...args: unknown[]) => {
            record("select", args);
            return chain;
          },
          eq: (...args: unknown[]) => {
            record("eq", args);
            return chain;
          },
          is: (...args: unknown[]) => {
            record("is", args);
            return chain;
          },
          not: (...args: unknown[]) => {
            record("not", args);
            return chain;
          },
          or: (...args: unknown[]) => {
            record("or", args);
            return chain;
          },
          order: async (...args: unknown[]) => {
            record("order", args);
            return result;
          },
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
  state.cis.data = [
    {
      id: "cis-1",
      upload_token: "tok-secret",
      statements_received_at: "2026-08-19T09:00:00Z",
    },
  ];
  state.cisFiles = [
    { name: "statement.pdf", path: "lead-1/tok-secret/statement.pdf" },
  ];
  state.cisCalls = [];
  state.tables = [];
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
    });
    expect(docs.statements[0]?.files).toEqual([
      {
        name: "oct.pdf",
        sourceType: "bank",
        sizeBytes: 2048,
        index: 0,
        removeRef: expect.any(String),
      },
      {
        name: "nov.pdf",
        sourceType: "bank",
        sizeBytes: 4096,
        index: 1,
        removeRef: expect.any(String),
      },
    ]);
    expect(docs.cis[0]?.files[0]?.removeRef).toEqual(expect.any(String));
  });

  it("never returns a storage path or a CIS upload token", async () => {
    const docs = await loadCaseDocuments("lead-1");

    const serialized = JSON.stringify(docs);
    // The token IS the WhatsApp upload link; a path plus the service role is a read
    // of someone's bank statement.
    expect(serialized).not.toContain("tok-secret");
    expect(serialized).not.toContain("lead-1/batch-1/oct.pdf");
  });

  it("lists a files-only CIS batch, not just a claimed submission", async () => {
    // The in-calculator door stamps `statements_received_at` and leaves
    // `submitted_at` NULL. Filter on `submitted_at` alone and a subbie who has
    // uploaded twelve statements gets NO CIS section at all, while loadCaseArtefacts —
    // reading the same row — says `documents_received` on the very same page.
    state.cis.data = [
      {
        id: "cis-1",
        upload_token: "tok-secret",
        statements_received_at: "2026-09-07T08:00:00Z",
      },
    ];

    const docs = await loadCaseDocuments("lead-1");

    expect(docs.cis).toHaveLength(1);
    expect(docs.cis[0]?.receivedAt).toBe("2026-09-07T08:00:00Z");
    expect(docs.cis[0]?.files).toHaveLength(1);
  });

  it("hides a CIS link after all of its canonical files are removed", async () => {
    state.cisFiles = [];
    const docs = await loadCaseDocuments("lead-1");
    expect(docs.cis).toEqual([]);
  });

  it("dates a fully submitted row by its FIRST arrival, not the identity form", async () => {
    // Both markers set: the files came in through the calculator, the identity form
    // was completed later. "What you've sent us" should say when they sent it.
    state.cis.data = [
      {
        id: "cis-1",
        upload_token: "tok-secret",
        statements_received_at: "2026-09-07T08:00:00Z",
      },
    ];

    const docs = await loadCaseDocuments("lead-1");

    expect(docs.cis[0]?.receivedAt).toBe("2026-09-07T08:00:00Z");
  });

  it("requires a document receipt and orders on created_at", async () => {
    await loadCaseDocuments("lead-1");
    expect(state.tables).toEqual(["document_batches", "upload_links"]);

    // Hand-written PostgREST strings, invisible to tsc — and the whole behavioural
    // difference between "we have your statements" and "send us your statements".
    const or = state.cisCalls.find((c) => c.name === "not");
    expect(or?.args).toEqual(["statements_received_at", "is", null]);
    // NOT ordered on a marker: both are nullable, so ordering on one leaves every
    // row of the other kind in an undefined position.
    const order = state.cisCalls.find((c) => c.name === "order");
    expect(order?.args[0]).toBe("created_at");
    // The listing must project the second marker, or `receivedAt` cannot be derived.
    const select = state.cisCalls.find((c) => c.name === "select");
    expect(String(select?.args[0])).toContain("statements_received_at");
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

it("retains credit-card family metadata and original batch indices", async () => {
  state.batches.data = [
    {
      id: "mixed",
      account_label: null,
      uploaded_at: null,
      documents: [
        { name: "bank.pdf", document_type: "bank", file_index: 0 },
        { name: "card.pdf", document_type: "credit_card", file_index: 1 },
      ],
    },
  ];
  const docs = await loadCaseDocuments("lead-1");
  expect(
    docs.statements[0].files.map((file) => [file.sourceType, file.index]),
  ).toEqual([
    ["bank", 0],
    ["credit_card", 1],
  ]);
});
