import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, it } from "vitest";
import {
  type CanonicalSnapshot,
  compareCanonicalSnapshot,
  loadCanonicalSnapshot,
} from "./check-canonical-documents";

const base = (): CanonicalSnapshot => ({
  legacyCis: [],
  legacyBatches: [],
  legacyBankAttempts: [],
  legacyCisAttempts: [],
  links: [],
  batches: [],
  documents: [],
  attempts: [],
  migrationMap: [],
  issues: [],
  databaseCheck: { ok: true, mismatches: [] },
});

it("accepts a canonical-only late upload without a legacy row", () => {
  const snapshot = base();
  snapshot.batches.push({
    id: "b",
    lead_id: "l",
    upload_link_id: null,
    intake_kind: "statement",
    bank_account_id: null,
    card_account_id: null,
    consent_at: "2026-10-13",
    superseded_at: null,
  });
  snapshot.documents.push({
    id: "d",
    lead_id: "l",
    batch_id: "b",
    document_type: "bank",
    file_index: 0,
    storage_bucket: "bank-statements",
    storage_path: "private/file.pdf",
    removed_at: null,
  });
  expect(compareCanonicalSnapshot(snapshot).ok).toBe(true);
});

it("uses the source-to-canonical map when CIS and bank parents share a UUID", () => {
  const snapshot = base();
  snapshot.legacyCis.push({
    id: "same",
    lead_id: "l",
    identity_claimed: false,
    statements_received_at: "2026-10-13",
    consent_at: null,
    encrypted_identity_fields: [],
    files: [{ path: "cis.pdf" }],
  });
  snapshot.legacyBatches.push({
    id: "same",
    lead_id: "l",
    bank_account_id: "account",
    card_account_id: null,
    superseded_at: null,
    files: [{ path: "bank.pdf", sourceType: "bank" }],
  });
  snapshot.links.push({
    id: "same",
    lead_id: "l",
    identity_claimed: false,
    statements_received_at: "2026-10-13",
    consent_at: null,
    encrypted_identity_fields: [],
  });
  snapshot.batches.push(
    {
      id: "same",
      lead_id: "l",
      upload_link_id: "same",
      intake_kind: "cis",
      bank_account_id: null,
      card_account_id: null,
      consent_at: null,
      superseded_at: null,
    },
    {
      id: "bank-canonical",
      lead_id: "l",
      upload_link_id: null,
      intake_kind: "statement",
      bank_account_id: "account",
      card_account_id: null,
      consent_at: null,
      superseded_at: null,
    },
  );
  snapshot.migrationMap.push(
    { source_table: "cis_documents", source_id: "same", canonical_id: "same" },
    {
      source_table: "bank_statement_uploads",
      source_id: "same",
      canonical_id: "bank-canonical",
    },
  );
  snapshot.documents.push(
    {
      id: "cis",
      lead_id: "l",
      batch_id: "same",
      document_type: "cis",
      file_index: 0,
      storage_bucket: "cis-statements",
      storage_path: "cis.pdf",
      removed_at: null,
    },
    {
      id: "bank",
      lead_id: "l",
      batch_id: "bank-canonical",
      document_type: "bank",
      file_index: 0,
      storage_bucket: "bank-statements",
      storage_path: "bank.pdf",
      removed_at: null,
    },
  );
  expect(compareCanonicalSnapshot(snapshot).ok).toBe(true);
  expect(compareCanonicalSnapshot(snapshot).counts.documents).toBe(2);
});

it("reports unresolved issues and missing account links without printing paths", () => {
  const snapshot = base();
  snapshot.legacyBatches.push({
    id: "old",
    lead_id: "l",
    bank_account_id: "account",
    card_account_id: null,
    superseded_at: null,
    files: [{ path: "secret/path.pdf" }],
  });
  snapshot.issues.push({
    source_table: "bank_statement_uploads",
    source_id: "old",
    file_index: 0,
    reason: "unmapped",
  });
  const report = compareCanonicalSnapshot(snapshot);
  expect(report.ok).toBe(false);
  expect(
    report.mismatches.some((item) => item.category === "unresolved_issue"),
  ).toBe(true);
  expect(JSON.stringify(report)).not.toContain("secret/path.pdf");
});

it("accepts a repeated CIS receipt in its own batch and checks token and identity fields", () => {
  const snapshot = base();
  snapshot.legacyCis.push({
    id: "link",
    lead_id: "l",
    upload_token: "private-token",
    identity_claimed: true,
    statements_received_at: "2026-10-13",
    consent_at: null,
    encrypted_identity_fields: ["full_name_encrypted"],
    files: [{ path: "repeat.pdf" }],
  });
  snapshot.links.push({
    id: "link",
    lead_id: "l",
    upload_token: "private-token",
    identity_claimed: true,
    statements_received_at: "2026-10-13",
    consent_at: null,
    encrypted_identity_fields: ["full_name_encrypted"],
  });
  snapshot.batches.push({
    id: "repeat",
    lead_id: "l",
    upload_link_id: "link",
    intake_kind: "cis",
    bank_account_id: null,
    card_account_id: null,
    consent_at: null,
    superseded_at: null,
  });
  snapshot.documents.push({
    id: "doc",
    lead_id: "l",
    batch_id: "repeat",
    document_type: "cis",
    file_index: 0,
    storage_bucket: "cis-statements",
    storage_path: "repeat.pdf",
    removed_at: null,
  });
  expect(compareCanonicalSnapshot(snapshot).ok).toBe(true);
  snapshot.links[0].upload_token = "changed";
  expect(compareCanonicalSnapshot(snapshot).mismatches).toContainEqual({
    category: "identity_mismatch",
    sourceId: "link",
  });
  expect(JSON.stringify(compareCanonicalSnapshot(snapshot))).not.toContain(
    "private-token",
  );
});

it("fails closed if a legacy table is inaccessible", async () => {
  const client = {
    from: (table: string) => {
      const query = {
        select: () => query,
        order: () => query,
        range: async () =>
          table === "cis_documents"
            ? { data: null, error: { message: "permission denied" } }
            : { data: [], error: null },
      };
      return query;
    },
    rpc: async () => ({ data: { ok: true, mismatches: [] }, error: null }),
  } as unknown as SupabaseClient;
  await expect(loadCanonicalSnapshot(client)).rejects.toThrow(
    "Could not read cis_documents",
  );
});
