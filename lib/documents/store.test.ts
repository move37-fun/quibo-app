import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import {
  commitDocumentUpload,
  MemoryDocumentStore,
  SupabaseDocumentStore,
} from "./store";
import type { DocumentRecord } from "./types";

const records: DocumentRecord[] = ["cis", "bank", "credit_card"].map(
  (kind, index) => ({
    id: `d${index}`,
    batchId: "b",
    leadId: "lead",
    documentType: kind as DocumentRecord["documentType"],
    fileIndex: index,
    storageBucket: kind === "cis" ? "cis-statements" : "bank-statements",
    storagePath: `lead/${index}.pdf`,
    name: `${index}.pdf`,
    mimeType: "application/pdf",
    sizeBytes: 12,
    uploadedAt: "2026-10-07T00:00:00Z",
    sha256: null,
    removedAt: null,
  }),
);

it("commits a verified token batch through the canonical RPC with ordered typed files", async () => {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const client = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args });
      return {
        data: {
          id: "batch-1",
          acceptedCount: 2,
          acceptedPaths: ["lead/bank.pdf", "lead/card.pdf"],
          duplicates: [],
        },
        error: null,
      };
    },
  } as unknown as SupabaseClient;
  const files = [
    {
      name: "statement.pdf",
      path: "lead/bank.pdf",
      type: "application/pdf",
      size: 42,
      sha256: "a".repeat(64),
      sourceType: "bank" as const,
    },
    {
      name: "statement.pdf",
      path: "lead/card.pdf",
      type: "application/pdf",
      size: 43,
      sha256: "b".repeat(64),
      sourceType: "credit_card" as const,
    },
  ];

  const receipt = await commitDocumentUpload(client, {
    flow: "customer_token",
    leadId: "lead-1",
    bucket: "bank-statements",
    batchId: "batch-1",
    uploadToken: "secret",
    files,
    metadata: { consentAt: "2026-10-13T12:00:00Z", accountLabel: "Current" },
  });

  expect(receipt).toEqual({
    id: "batch-1",
    acceptedCount: 2,
    acceptedPaths: ["lead/bank.pdf", "lead/card.pdf"],
    duplicates: [],
  });
  expect(calls).toEqual([
    {
      name: "commit_canonical_document_upload",
      args: {
        p_flow: "customer_token",
        p_lead_id: "lead-1",
        p_bucket: "bank-statements",
        p_batch_id: "batch-1",
        p_upload_token: "secret",
        p_files: files,
        p_metadata: {
          consent_at: "2026-10-13T12:00:00Z",
          account_label: "Current",
        },
      },
    },
  ]);
});

describe("DocumentStore", () => {
  it("searches the full inventory before paginating and sorts without changing processing indices", async () => {
    const store = new MemoryDocumentStore(records);
    const page = await store.listPage({
      search: "2.pdf",
      sort: "name",
      ascending: true,
      offset: 0,
      limit: 1,
    });
    expect(page).toEqual({ rows: [records[2]], total: 1 });
    expect(page.rows[0].fileIndex).toBe(2);
    const sorted = await store.listPage({
      sort: "name",
      ascending: false,
      offset: 1,
      limit: 1,
    });
    expect(sorted.rows.map((row) => row.name)).toEqual(["1.pdf"]);
  });
  it("filters by lead and type with stable original file indices", async () => {
    const store = new MemoryDocumentStore(records);
    expect(await store.getById("absent")).toBeNull();
    expect(await store.listForLead("absent")).toEqual([]);
    const page = await store.listPage({
      leadId: "lead",
      type: "credit_card",
      offset: 0,
      limit: 10,
    });
    expect(page).toEqual({ rows: [records[2]], total: 1 });
    expect((await store.listPage({ offset: 1, limit: 1 })).total).toBe(3);
  });
  it("reports a database failure rather than an empty successful inventory", async () => {
    const query = {
      select: () => query,
      is: () => query,
      order: () => query,
      range: async () => ({
        data: null,
        error: { message: "unavailable" },
        count: null,
      }),
    };
    const store = new SupabaseDocumentStore({
      from: () => query,
    } as unknown as SupabaseClient);
    await expect(store.listPage({ offset: 0, limit: 10 })).rejects.toThrow(
      "Could not read documents",
    );
  });
  it("rejects invalid pagination rather than fetching an unbounded inventory", async () => {
    const store = new MemoryDocumentStore(records);
    await expect(store.listPage({ offset: -1, limit: 10 })).rejects.toThrow();
    await expect(store.listPage({ offset: 0, limit: 0 })).rejects.toThrow();
  });
});
