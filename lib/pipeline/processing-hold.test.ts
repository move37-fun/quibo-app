import { readFileSync } from "node:fs";
import { beforeEach, expect, it, vi } from "vitest";
import { PIPELINE_LEASE_TTL_MS } from "@/config/auto-pipeline";
import { CIS_PIPELINE_LEASE_TTL_MS } from "@/lib/cis-documents/pipeline-lease";

const rpc = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: () => ({ rpc }),
}));

import {
  findActiveProcessingHold,
  recordProcessingHold,
  resolveProcessingHold,
} from "./processing-hold";

const identity = {
  documentId: "11111111-1111-1111-1111-111111111111",
  leadId: "22222222-2222-2222-2222-222222222222",
  family: "bank" as const,
  sha256: "a".repeat(64),
};

beforeEach(() => rpc.mockReset());

it("finds a hold by live lead, family and fingerprint, including after a reupload", async () => {
  rpc.mockResolvedValue({
    data: { id: "hold-1", reason: "uncertain_ai" },
    error: null,
  });
  await expect(findActiveProcessingHold(identity)).resolves.toMatchObject({
    id: "hold-1",
  });
  expect(rpc).toHaveBeenCalledWith("find_processing_hold", {
    p_document_id: identity.documentId,
    p_lead_id: identity.leadId,
    p_family: "bank",
    p_sha256: identity.sha256,
  });
});

it("records an uncertain request and keeps source evidence", async () => {
  rpc.mockResolvedValue({
    data: { id: "hold-1", reason: "uncertain_ai" },
    error: null,
  });
  await recordProcessingHold({
    ...identity,
    reason: "uncertain_ai",
    sourceClaimId: "claim-1",
    sourceRequestId: "request-1",
  });
  expect(rpc).toHaveBeenCalledWith(
    "record_processing_hold",
    expect.objectContaining({
      p_document_id: identity.documentId,
      p_source_claim_id: "claim-1",
      p_source_request_id: "request-1",
    }),
  );
});

it("resolves with staff evidence and an optional one-use retry permit", async () => {
  rpc.mockResolvedValue({
    data: { id: "hold-1", resolved_at: "2026-10-22T12:00:00Z" },
    error: null,
  });
  await resolveProcessingHold({
    holdId: "hold-1",
    actorId: "admin-1",
    auditEventId: "audit-1",
    evidence: "Provider request checked",
    retry: true,
  });
  expect(rpc).toHaveBeenCalledWith(
    "resolve_processing_hold",
    expect.objectContaining({
      p_hold_id: "hold-1",
      p_actor_id: "admin-1",
      p_audit_event_id: "audit-1",
      p_retry: true,
    }),
  );
});

it("uses a fourteen-minute database lease after a twelve-minute AI deadline", () => {
  expect(PIPELINE_LEASE_TTL_MS).toBe(840_000);
  expect(CIS_PIPELINE_LEASE_TTL_MS).toBe(840_000);
  const migration = readFileSync(
    "supabase/migrations/20261022100000_durable_statement_holds.sql",
    "utf8",
  );
  expect(migration).toContain("interval ''14 minutes''");
  expect(migration).toContain("document_processing_holds_fingerprint_active");
  expect(migration).toContain("pg_advisory_xact_lock");
});
