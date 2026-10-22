import "server-only";
import { getServiceSupabase } from "@/lib/supabase/server";

export type DocumentFamily = "bank" | "credit_card" | "cis";

export interface ProcessingHold {
  id: string;
  document_id: string;
  lead_id: string;
  family: DocumentFamily;
  sha256: string | null;
  reason: string;
  source_claim_id: string | null;
  source_request_id: string | null;
  detected_at: string;
  resolved_at: string | null;
  resolved_by: string | null;
  resolution_evidence: string | null;
}

type Identity = {
  documentId: string;
  leadId: string;
  family: DocumentFamily;
  sha256: string | null;
};

/** Narrow, service-only evidence for customer projections. Null means the read failed. */
export async function listActiveProcessingHoldsForLead(
  leadId: string,
): Promise<Pick<ProcessingHold, "document_id" | "family" | "sha256">[] | null> {
  const service = getServiceSupabase();
  if (!service) return null;
  const { data, error } = await service
    .from("document_processing_holds")
    .select("document_id,family,sha256")
    .eq("lead_id", leadId)
    .is("resolved_at", null);
  return error || !data
    ? null
    : (data as Pick<ProcessingHold, "document_id" | "family" | "sha256">[]);
}

export function documentHasProcessingHold(
  document: { id?: string; family: DocumentFamily; sha256?: string | null },
  holds: readonly Pick<ProcessingHold, "document_id" | "family" | "sha256">[],
): boolean {
  return holds.some(
    (hold) =>
      hold.family === document.family &&
      (hold.document_id === document.id ||
        Boolean(document.sha256 && hold.sha256 === document.sha256)),
  );
}

export type HoldInput = Identity & {
  reason: "uncertain_ai" | "missing_fingerprint" | "deadline_interrupted";
  sourceClaimId?: string | null;
  sourceRequestId?: string | null;
};

export type ResolveInput = {
  holdId: string;
  actorId: string;
  auditEventId: string;
  evidence: string;
  retry: boolean;
};

async function callHoldRpc(name: string, args: Record<string, unknown>) {
  const service = getServiceSupabase();
  if (!service) throw new Error("Processing hold store unavailable");
  const { data, error } = await service.rpc(name, args);
  if (error) throw new Error("Processing hold store unavailable");
  return data as ProcessingHold | null;
}

export function findActiveProcessingHold(input: Identity) {
  return callHoldRpc("find_processing_hold", {
    p_document_id: input.documentId,
    p_lead_id: input.leadId,
    p_family: input.family,
    p_sha256: input.sha256,
  });
}

export async function recordProcessingHold(
  input: HoldInput,
): Promise<ProcessingHold> {
  const result = await callHoldRpc("record_processing_hold", {
    p_document_id: input.documentId,
    p_lead_id: input.leadId,
    p_family: input.family,
    p_sha256: input.sha256,
    p_reason: input.reason,
    p_source_claim_id: input.sourceClaimId ?? null,
    p_source_request_id: input.sourceRequestId ?? null,
  });
  if (!result) throw new Error("Processing hold was not recorded");
  return result;
}

export async function resolveProcessingHold(
  input: ResolveInput,
): Promise<ProcessingHold> {
  const result = await callHoldRpc("resolve_processing_hold", {
    p_hold_id: input.holdId,
    p_actor_id: input.actorId,
    p_audit_event_id: input.auditEventId,
    p_evidence: input.evidence,
    p_retry: input.retry,
  });
  if (!result) throw new Error("Processing hold was not resolved");
  return result;
}
