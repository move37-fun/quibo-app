import "server-only";
import {
  type CisReviewDraft,
  getCisReviewDraft,
} from "@/lib/cis-documents/review";
import { preparePaidReturn } from "@/lib/filing/paid-return";
import { preparedArtifactDigest } from "@/lib/filing/prepared-artifact-digest";
import { incompleteReturnReason } from "@/lib/filing/return-readiness";
import { snapshotFromCaseFigure } from "@/lib/filing/snapshot-from-case-figure";
import {
  type CaseFigureSubject,
  type LoadedCaseFigure,
  loadCaseFigure,
} from "@/lib/recompute/load-case-figure";
import type { OwnedRevisionCase } from "./ownership";
import { getRevisionStore } from "./store";
import type {
  FilingStatus,
  PaidReturnPurchase,
  RevisionCandidate,
  RevisionFailure,
} from "./types";
export interface CandidateDependencies {
  sourceVersion(leadId: string): Promise<number | null | "unavailable">;
  load(subject: CaseFigureSubject): Promise<LoadedCaseFigure>;
  cis(leadId: string): Promise<CisReviewDraft>;
}
/** Load a consistent ready case, binding consent to figures and their source version. */
export async function loadRevisionCandidate(
  owner: OwnedRevisionCase,
  purchase: PaidReturnPurchase,
  deps: CandidateDependencies = {
    sourceVersion: (leadId) => getRevisionStore().sourceVersion(leadId),
    load: loadCaseFigure,
    cis: getCisReviewDraft,
  },
): Promise<RevisionCandidate | RevisionFailure> {
  if (purchase.leadId !== owner.leadId || purchase.taxYear !== owner.taxYear)
    return { kind: "error", code: "purchase_unavailable" };
  const before = await deps.sourceVersion(owner.leadId);
  if (before === null || before === "unavailable")
    return { kind: "error", code: "unavailable" };
  const [load, cis] = await Promise.all([
    deps.load(owner.subject),
    deps.cis(owner.leadId),
  ]);
  if (cis.status === "unavailable" || load.kind === "unreadable")
    return { kind: "error", code: "unavailable" };
  if (cis.status === "waiting" || (cis.status === "ready" && !cis.confirmed))
    return { kind: "error", code: "cis_review_required" };
  if (load.kind === "awaiting_processing")
    return { kind: "error", code: "statements_awaiting_processing" };
  if (
    load.figure.kind !== "ready" ||
    incompleteReturnReason(load.figure.result)
  )
    return { kind: "error", code: "inputs_outstanding" };
  const snapshot = snapshotFromCaseFigure(load);
  if (!snapshot || snapshot.taxYear !== purchase.taxYear)
    return { kind: "error", code: "purchase_unavailable" };
  // Reuse the supported-year/region/short-form validation before any attestation.
  try {
    preparePaidReturn(snapshot);
  } catch {
    return { kind: "error", code: "inputs_outstanding" };
  }
  const after = await deps.sourceVersion(owner.leadId);
  if (after === null || after === "unavailable")
    return { kind: "error", code: "unavailable" };
  if (before !== after) return { kind: "error", code: "figure_changed" };
  const digest = await fingerprint({
    figures: await preparedArtifactDigest(snapshot),
    sourceVersion: after,
  });
  return { snapshot, digest, sourceVersion: after, flags: load.figure.flags };
}
/** Version and filing instructions are part of the artifact's immutable identity. */
export async function revisionArtifactDigest(
  digest: string,
  revision: { version: number; filingStatus: FilingStatus },
): Promise<string> {
  return fingerprint({
    kind: "return-revision",
    instructionsVersion: 1,
    digest,
    ...revision,
  });
}
async function fingerprint(value: unknown): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(value)),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}
