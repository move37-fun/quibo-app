import type { AuthorizedFigures } from "@/lib/recompute/authorization-store";
import type { SecondCheckFlag } from "@/lib/recompute/second-check";

/** A successful payment entitles one case/year to revisions of its exact original. */
export interface PaidReturnPurchase {
  id: string;
  leadId: string;
  taxYear: string;
  paymentId: string;
  originalAuthorizationId: string;
}
export type FilingStatus = "not_filed" | "filed";
interface RevisionBase {
  id: string;
  purchaseId: string;
  leadId: string;
  predecessorId: string | null;
  filingStatus: FilingStatus;
  guidanceAcknowledged: boolean;
  profileId: string | null;
  createdAt: string;
}
export interface DraftRevision extends RevisionBase {
  status: "draft";
}
export interface PublishedRevision extends RevisionBase {
  status: "published";
  version: number;
  publishedAt: string;
  snapshot: AuthorizedFigures;
  digest: string;
  sourceVersion: number;
  declarationId: string;
  artifactId: string | null;
  acknowledgedFlagCodes: readonly string[];
}
export type RevisionRecord = DraftRevision | PublishedRevision;
export interface RevisionCandidate {
  snapshot: AuthorizedFigures;
  digest: string;
  sourceVersion: number;
  flags: readonly SecondCheckFlag[];
}
export type RevisionErrorCode =
  | "contact_support"
  | "inputs_outstanding"
  | "cis_review_required"
  | "statements_awaiting_processing"
  | "not_found"
  | "unavailable"
  | "purchase_unavailable"
  | "revision_required"
  | "guidance_required"
  | "figure_changed"
  | "declaration_required"
  | "second_check_flags"
  | "pdf_unavailable";
export interface RevisionFailure {
  kind: "error";
  code: RevisionErrorCode;
  flags?: readonly SecondCheckFlag[];
}
