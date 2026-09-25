import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { prepareUniqueFiles } from "./duplicates";
import type { UploadFile } from "./files";

const leadId = "11111111-1111-4111-8111-111111111111";

function pdf(name: string, bytes: number[]): UploadFile {
  return {
    name,
    type: "application/pdf",
    size: bytes.length,
    bytes: new Uint8Array(bytes),
  };
}

function clientWithFingerprint(bytes: number[] | null): SupabaseClient {
  const stored = bytes
    ? [
        {
          lead_id: leadId,
          sha256: createHash("sha256")
            .update(new Uint8Array(bytes))
            .digest("hex"),
          bucket: "bank-statements",
          path: "account-1/original.pdf",
          name: "original.pdf",
          account_label: "Bank account 1",
          received_at: "2026-09-24T12:00:00.000Z",
        },
      ]
    : [];
  return {
    from(table: string) {
      const query = {
        select: () => query,
        eq: () => query,
        order: () => query,
        range: async () => ({
          data: table === "document_fingerprints" ? stored : [],
          error: null,
        }),
      };
      return query;
    },
  } as unknown as SupabaseClient;
}

describe("prepareUniqueFiles", () => {
  it("recognises the same PDF submitted under another account", async () => {
    const result = await prepareUniqueFiles(
      clientWithFingerprint([1, 2, 3]),
      leadId,
      [pdf("renamed.pdf", [1, 2, 3])],
    );
    expect(result).toEqual({
      ok: true,
      files: [],
      duplicates: [
        {
          name: "renamed.pdf",
          originalName: "original.pdf",
          accountLabel: "Bank account 1",
          receivedAt: "2026-09-24T12:00:00.000Z",
        },
      ],
    });
  });

  it("accepts different bytes even when the filename matches", async () => {
    const result = await prepareUniqueFiles(
      clientWithFingerprint([1, 2, 3]),
      leadId,
      [pdf("original.pdf", [4, 5, 6])],
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.files).toHaveLength(1);
      expect(result.duplicates).toEqual([]);
    }
  });

  it("accepts one copy when a submission repeats the same bytes", async () => {
    const result = await prepareUniqueFiles(
      clientWithFingerprint(null),
      leadId,
      [pdf("first.pdf", [1, 2, 3]), pdf("second.pdf", [1, 2, 3])],
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.files.map((file) => file.name)).toEqual(["first.pdf"]);
      expect(result.duplicates).toMatchObject([
        { name: "second.pdf", originalName: "first.pdf" },
      ]);
    }
  });
});
