import "server-only";
import { NextResponse } from "next/server";
import type { OwnedRevisionCase } from "./ownership";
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
