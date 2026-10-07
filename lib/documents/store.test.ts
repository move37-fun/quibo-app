import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { MemoryDocumentStore, SupabaseDocumentStore } from "./store";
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
