import "server-only";
import { NextResponse } from "next/server";
import { getDeclarationStore } from "@/lib/declarations/store";
import { loadRevisionCandidate, revisionArtifactDigest } from "./candidate";
import type { OwnedRevisionCase } from "./ownership";
import { stageRevisionPdf } from "./pdf";
import { resolvePaidPurchase } from "./purchase";
import { getRevisionStore, type RevisionStore } from "./store";
import type {
  DraftRevision,
  FilingStatus,
  PaidReturnPurchase,
  RevisionFailure,
} from "./types";
export interface StartDependencies {
  store: RevisionStore;
  purchase(
    leadId: string,
    taxYear: string,
  ): Promise<PaidReturnPurchase | RevisionFailure>;
}
export type StartRevisionResult =
  | {
      kind: "draft";
      draft: DraftRevision;
      questionsHref: string;
      resumed: boolean;
    }
  | RevisionFailure;
/** Start/resume includes no billing operation; paid same-year entitlement is required. */
export async function startReturnRevision(
  owner: OwnedRevisionCase,
  input: { filingStatus: FilingStatus; guidanceAcknowledged: boolean },
  deps: StartDependencies = {
    store: getRevisionStore(),
    purchase: resolvePaidPurchase,
  },
): Promise<StartRevisionResult> {
  if (input.filingStatus === "filed" && !input.guidanceAcknowledged)
    return { kind: "error", code: "guidance_required" };
  const purchase = await deps.purchase(owner.leadId, owner.taxYear);
  if ("kind" in purchase) return purchase;
  if (purchase.leadId !== owner.leadId || purchase.taxYear !== owner.taxYear)
    return { kind: "error", code: "purchase_unavailable" };
  const prior = await deps.store.activeDraft(purchase.id);
  const published = await deps.store.listPublished(purchase.id);
  if (
    prior === "unavailable" ||
    published === "unavailable" ||
    published === null
  )
    return { kind: "error", code: "unavailable" };
  const draft = await deps.store.startDraft({
    purchaseId: purchase.id,
    predecessorId: published.at(-1)?.id ?? null,
    filingStatus: input.filingStatus,
    guidanceAcknowledged: input.guidanceAcknowledged,
    profileId: owner.profileId,
  });
  if (!draft || draft === "unavailable")
    return { kind: "error", code: "unavailable" };
  const questionsHref =
    owner.proof.kind === "token"
      ? `/upload/${encodeURIComponent(owner.proof.token)}/questions?revision=${encodeURIComponent(draft.id)}`
      : `/dashboard/questions?case=${encodeURIComponent(owner.leadId)}&revision=${encodeURIComponent(draft.id)}`;
  return { kind: "draft", draft, questionsHref, resumed: prior !== null };
}

/** Consistent actionable errors shared by all revision endpoints. */
export function revisionErrorResponse(failure: RevisionFailure) {
  return NextResponse.json(
    { error: failure.code, ...(failure.flags ? { flags: failure.flags } : {}) },
    {
      status:
        failure.code === "not_found"
          ? 404
          : ["unavailable", "pdf_unavailable"].includes(failure.code)
            ? 503
            : 409,
    },
  );
}

export interface PublishDependencies {
  store: RevisionStore;
  purchase: StartDependencies["purchase"];
  candidate: typeof import("./candidate").loadRevisionCandidate;
  declaration(
    draftId: string,
    digest: string,
  ): Promise<{ id: string; leadId: string } | null | "unavailable">;
  stage(
    candidate: import("./types").RevisionCandidate,
    context: import("./filing-guidance").RevisionPdfContext,
    digest: string,
    leadId: string,
    recovery?: {
      originalArtifactId: string;
      profile: import("@/lib/pdf-rendering/profiles").RenderingProfileId;
    },
  ): Promise<string | null>;
}
export async function publishReturnRevision(
  owner: OwnedRevisionCase,
  input: {
    draftId: string;
    declarationId: string;
    acknowledgedFlagCodes: readonly import("@/lib/recompute/second-check").SecondCheckCode[];
  },
  deps: PublishDependencies = publicationDependencies(),
): Promise<
  | { kind: "published"; revision: import("./types").PublishedRevision }
  | RevisionFailure
> {
  const draft = await deps.store.getRevision(input.draftId, owner.leadId);
  if (draft === "unavailable") return { kind: "error", code: "unavailable" };
  if (!draft || draft.leadId !== owner.leadId)
    return { kind: "error", code: "not_found" };
  const purchase = await deps.purchase(owner.leadId, owner.taxYear);
  if ("kind" in purchase) return purchase;
  if (
    purchase.id !== draft.purchaseId ||
    purchase.leadId !== owner.leadId ||
    purchase.taxYear !== owner.taxYear
  )
    return { kind: "error", code: "not_found" };
  if (draft.status === "published") {
    return draft.declarationId === input.declarationId
      ? { kind: "published", revision: draft }
      : { kind: "error", code: "declaration_required" };
  }
  if (draft.filingStatus === "filed" && !draft.guidanceAcknowledged)
    return { kind: "error", code: "guidance_required" };
  const candidate = await deps.candidate(owner, purchase);
  if ("kind" in candidate) return candidate;
  const declaration = await deps.declaration(draft.id, candidate.digest);
  if (declaration === "unavailable")
    return { kind: "error", code: "unavailable" };
  if (
    !declaration ||
    declaration.leadId !== owner.leadId ||
    declaration.id !== input.declarationId
  )
    return { kind: "error", code: "declaration_required" };
  const required = new Set(candidate.flags.map((flag) => flag.code));
  const acknowledged = new Set(input.acknowledgedFlagCodes);
  if (
    required.size !== acknowledged.size ||
    [...required].some((code) => !acknowledged.has(code))
  )
    return {
      kind: "error",
      code: "second_check_flags",
      flags: candidate.flags,
    };
  const published = await deps.store.listPublished(purchase.id);
  if (!published || published === "unavailable")
    return { kind: "error", code: "unavailable" };
  const context = {
    version: (published.at(-1)?.version ?? 0) + 1,
    filingStatus: draft.filingStatus,
  };
  const artifactDigest = await revisionArtifactDigest(
    candidate.digest,
    context,
  );
  let artifactId: string | null;
  try {
    artifactId = await deps.stage(
      candidate,
      context,
      artifactDigest,
      owner.leadId,
    );
  } catch {
    artifactId = null;
  }
  if (!artifactId) return { kind: "error", code: "pdf_unavailable" };
  return deps.store.publish({
    ...input,
    leadId: owner.leadId,
    candidate,
    artifactId,
    artifactDigest,
    expectedVersion: context.version,
  });
}
export function publicationDependencies(
  request?: Request,
): PublishDependencies {
  return {
    store: getRevisionStore(),
    purchase: resolvePaidPurchase,
    candidate: loadRevisionCandidate,
    declaration: (id, digest) =>
      getDeclarationStore().currentForRevision(id, digest),
    stage: (candidate, context, digest, leadId, recovery) =>
      stageRevisionPdf(
        leadId,
        candidate.snapshot,
        context,
        digest,
        request,
        recovery,
      ),
  };
}
