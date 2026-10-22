import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getServiceSupabase } from "@/lib/supabase/server";
import type {
  DraftRevision,
  FilingStatus,
  PaidReturnPurchase,
  PublishedRevision,
  RevisionCandidate,
  RevisionFailure,
  RevisionRecord,
} from "./types";

export interface StartDraftInput {
  purchaseId: string;
  predecessorId: string | null;
  filingStatus: FilingStatus;
  guidanceAcknowledged: boolean;
  profileId: string | null;
}
export interface PublishRevisionInput {
  draftId: string;
  leadId: string;
  candidate: RevisionCandidate;
  declarationId: string;
  artifactId: string | null;
  acknowledgedFlagCodes: readonly string[];
  /** Number/instruction digest used while staging this exact PDF. */
  expectedVersion?: number;
  artifactDigest?: string;
}
export type PublicationResult =
  | { kind: "published"; revision: PublishedRevision }
  | RevisionFailure;
export type StoreRead<T> = T | null | "unavailable";
/** All failed reads remain distinct from absence; callers must fail closed. */
export interface RevisionStore {
  purchaseForCase(
    leadId: string,
    taxYear: string,
  ): Promise<StoreRead<PaidReturnPurchase>>;
  getRevision(id: string, leadId: string): Promise<StoreRead<RevisionRecord>>;
  listPublished(purchaseId: string): Promise<StoreRead<PublishedRevision[]>>;
  activeDraft(purchaseId: string): Promise<StoreRead<DraftRevision>>;
  startDraft(input: StartDraftInput): Promise<StoreRead<DraftRevision>>;
  sourceVersion(leadId: string): Promise<StoreRead<number>>;
  publish(input: PublishRevisionInput): Promise<PublicationResult>;
}

/** Isolated stub with the same consent/source/ownership invariants as the SQL RPC. */
export class MemoryRevisionStore implements RevisionStore {
  private purchases: PaidReturnPurchase[];
  private revisions: RevisionRecord[] = [];
  private versions = new Map<string, number>();
  private declarations = new Map<
    string,
    { revisionId: string; leadId: string; digest: string }
  >();
  private artifacts = new Map<string, string>();
  constructor(purchases: PaidReturnPurchase[] = []) {
    this.purchases = structuredClone(purchases);
  }
  recordDeclaration(
    id: string,
    revisionId: string,
    leadId: string,
    digest: string,
  ) {
    this.declarations.set(id, { revisionId, leadId, digest });
  }
  recordArtifact(id: string, leadId: string) {
    this.artifacts.set(id, leadId);
  }
  advanceSourceVersion(leadId: string) {
    this.versions.set(leadId, (this.versions.get(leadId) ?? 0) + 1);
  }
  async purchaseForCase(leadId: string, taxYear: string) {
    return structuredClone(
      this.purchases.find(
        (p) => p.leadId === leadId && p.taxYear === taxYear,
      ) ?? null,
    );
  }
  async getRevision(id: string, leadId: string) {
    return structuredClone(
      this.revisions.find((r) => r.id === id && r.leadId === leadId) ?? null,
    );
  }
  async listPublished(purchaseId: string) {
    return structuredClone(
      this.revisions.filter(
        (r): r is PublishedRevision =>
          r.purchaseId === purchaseId && r.status === "published",
      ),
    );
  }
  async activeDraft(purchaseId: string) {
    return structuredClone(
      this.revisions.find(
        (r): r is DraftRevision =>
          r.purchaseId === purchaseId && r.status === "draft",
      ) ?? null,
    );
  }
  async sourceVersion(leadId: string) {
    return this.versions.get(leadId) ?? 0;
  }
  async startDraft(input: StartDraftInput): Promise<DraftRevision | null> {
    // No await between checking and inserting: equivalent to the purchase row lock.
    const p = this.purchases.find((p) => p.id === input.purchaseId);
    if (!p || (input.filingStatus === "filed" && !input.guidanceAcknowledged))
      return null;
    if (
      input.predecessorId &&
      !this.revisions.some(
        (r) =>
          r.id === input.predecessorId &&
          r.purchaseId === p.id &&
          r.status === "published",
      )
    )
      return null;
    const existing = this.revisions.find(
      (r): r is DraftRevision => r.purchaseId === p.id && r.status === "draft",
    );
    if (existing) return structuredClone(existing);
    const draft: DraftRevision = {
      ...input,
      id: crypto.randomUUID(),
      leadId: p.leadId,
      status: "draft",
      createdAt: new Date().toISOString(),
    };
    this.revisions.push(draft);
    return structuredClone(draft);
  }
  async publish(input: PublishRevisionInput): Promise<PublicationResult> {
    const r = this.revisions.find(
      (r) => r.id === input.draftId && r.leadId === input.leadId,
    );
    if (!r) return { kind: "error", code: "revision_required" };
    if (r.status === "published")
      return r.declarationId === input.declarationId &&
        r.digest === input.candidate.digest
        ? { kind: "published", revision: structuredClone(r) }
        : { kind: "error", code: "figure_changed" };
    const p = this.purchases.find((p) => p.id === r.purchaseId);
    if (!p || p.taxYear !== input.candidate.snapshot.taxYear)
      return { kind: "error", code: "purchase_unavailable" };
    if ((this.versions.get(r.leadId) ?? 0) !== input.candidate.sourceVersion)
      return { kind: "error", code: "figure_changed" };
    const d = this.declarations.get(input.declarationId);
    if (
      !d ||
      d.revisionId !== r.id ||
      d.leadId !== r.leadId ||
      d.digest !== input.candidate.digest
    )
      return { kind: "error", code: "declaration_required" };
    if (input.artifactId && this.artifacts.get(input.artifactId) !== r.leadId)
      return { kind: "error", code: "pdf_unavailable" };
    const expected = [
      ...new Set(input.candidate.flags.map((f) => f.code)),
    ].sort();
    if (
      JSON.stringify(expected) !==
      JSON.stringify([...new Set(input.acknowledgedFlagCodes)].sort())
    )
      return {
        kind: "error",
        code: "second_check_flags",
        flags: input.candidate.flags,
      };
    const nextVersion =
      this.revisions.filter(
        (x) => x.purchaseId === p.id && x.status === "published",
      ).length + 1;
    if (
      input.expectedVersion !== undefined &&
      input.expectedVersion !== nextVersion
    )
      return { kind: "error", code: "figure_changed" };
    const published: PublishedRevision = {
      ...r,
      status: "published",
      version: nextVersion,
      publishedAt: new Date().toISOString(),
      snapshot: structuredClone(input.candidate.snapshot),
      digest: input.candidate.digest,
      sourceVersion: input.candidate.sourceVersion,
      declarationId: input.declarationId,
      artifactId: input.artifactId,
      acknowledgedFlagCodes: [...input.acknowledgedFlagCodes],
    };
    this.revisions[this.revisions.indexOf(r)] = published;
    return { kind: "published", revision: structuredClone(published) };
  }
}

function purchaseFromRow(r: Record<string, unknown>): PaidReturnPurchase {
  return {
    id: r.id as string,
    leadId: r.lead_id as string,
    taxYear: r.tax_year as string,
    paymentId: r.payment_id as string,
    originalAuthorizationId: r.original_authorization_id as string,
  };
}
function revisionFromRow(r: Record<string, unknown>): RevisionRecord {
  const base = {
    id: r.id as string,
    purchaseId: r.purchase_id as string,
    leadId: r.lead_id as string,
    predecessorId: r.predecessor_id as string | null,
    filingStatus: r.filing_status as FilingStatus,
    guidanceAcknowledged: r.guidance_acknowledged as boolean,
    profileId: r.profile_id as string | null,
    createdAt: r.created_at as string,
  };
  return r.status === "draft"
    ? { ...base, status: "draft" }
    : {
        ...base,
        status: "published",
        version: r.version as number,
        publishedAt: r.published_at as string,
        snapshot: r.snapshot as PublishedRevision["snapshot"],
        digest: r.figure_digest as string,
        sourceVersion: Number(r.source_version),
        declarationId: r.declaration_id as string,
        artifactId: (r.artifact_id as string | null) ?? null,
        acknowledgedFlagCodes: r.acknowledged_flag_codes as string[],
      };
}
class SupabaseRevisionStore implements RevisionStore {
  constructor(private db: SupabaseClient) {}
  async purchaseForCase(
    leadId: string,
    taxYear: string,
  ): Promise<StoreRead<PaidReturnPurchase>> {
    const { data, error } = await this.db
      .from("paid_return_purchases")
      .select("*")
      .eq("lead_id", leadId)
      .eq("tax_year", taxYear)
      // A post-write verification must not reuse Next's pre-write RSC GET.
      .abortSignal(new AbortController().signal)
      .maybeSingle();
    return error ? "unavailable" : data ? purchaseFromRow(data) : null;
  }
  async getRevision(
    id: string,
    leadId: string,
  ): Promise<StoreRead<RevisionRecord>> {
    const { data, error } = await this.db
      .from("paid_return_revisions")
      .select("*")
      .eq("id", id)
      .eq("lead_id", leadId)
      .maybeSingle();
    return error ? "unavailable" : data ? revisionFromRow(data) : null;
  }
  async listPublished(
    purchaseId: string,
  ): Promise<StoreRead<PublishedRevision[]>> {
    const { data, error } = await this.db
      .from("paid_return_revisions")
      .select("*")
      .eq("purchase_id", purchaseId)
      .eq("status", "published")
      .order("version");
    return error
      ? "unavailable"
      : data.map((r) => revisionFromRow(r) as PublishedRevision);
  }
  async activeDraft(purchaseId: string): Promise<StoreRead<DraftRevision>> {
    const { data, error } = await this.db
      .from("paid_return_revisions")
      .select("*")
      .eq("purchase_id", purchaseId)
      .eq("status", "draft")
      .maybeSingle();
    return error
      ? "unavailable"
      : data
        ? (revisionFromRow(data) as DraftRevision)
        : null;
  }
  async sourceVersion(leadId: string): Promise<StoreRead<number>> {
    const { data, error } = await this.db.rpc(
      "return_revision_source_version",
      { p_lead_id: leadId },
    );
    return error ? "unavailable" : Number(data);
  }
  async startDraft(input: StartDraftInput): Promise<StoreRead<DraftRevision>> {
    const { data, error } = await this.db.rpc("start_paid_return_revision", {
      p_purchase_id: input.purchaseId,
      p_predecessor_id: input.predecessorId,
      p_filing_status: input.filingStatus,
      p_guidance_acknowledged: input.guidanceAcknowledged,
      p_profile_id: input.profileId,
    });
    return error
      ? "unavailable"
      : data
        ? (revisionFromRow(data) as DraftRevision)
        : null;
  }
  async publish(input: PublishRevisionInput): Promise<PublicationResult> {
    const { data, error } = await this.db.rpc("publish_paid_return_revision", {
      p_draft_id: input.draftId,
      p_lead_id: input.leadId,
      p_snapshot: input.candidate.snapshot,
      p_digest: input.candidate.digest,
      p_source_version: input.candidate.sourceVersion,
      p_declaration_id: input.declarationId,
      p_artifact_id: input.artifactId,
      p_flag_codes: [...new Set(input.candidate.flags.map((f) => f.code))],
      p_acknowledged_flag_codes: input.acknowledgedFlagCodes,
      p_expected_version: input.expectedVersion ?? null,
      p_artifact_digest: input.artifactDigest ?? null,
    });
    if (error || !data) return { kind: "error", code: "unavailable" };
    return data.kind === "published"
      ? {
          kind: "published",
          revision: revisionFromRow(data.revision) as PublishedRevision,
        }
      : data;
  }
}
let memory: MemoryRevisionStore | undefined;
/** Feature-gated callers choose the database adapter; never fall back on a DB error. */
export function getRevisionStore(): RevisionStore {
  const db = getServiceSupabase();
  if (db) return new SupabaseRevisionStore(db);
  memory ??= new MemoryRevisionStore();
  return memory;
}
