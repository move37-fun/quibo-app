import "server-only";
import { authorizedRefundPence } from "@/lib/filing/paid-return";
import type { AuthorizedFigures } from "@/lib/recompute/authorization-store";
import { getAuthorizationStore } from "@/lib/recompute/authorization-store";
import { readOriginalPaidReturn } from "./original";
import type { OwnedRevisionCase } from "./ownership";
import type { PublishDependencies } from "./service";
import { publicationDependencies } from "./service";
import type {
  DraftRevision,
  PublishedRevision,
  RevisionCandidate,
  RevisionFailure,
} from "./types";
export interface RevisionView {
  kind: "original" | "draft" | "published";
  original: AuthorizedFigures;
  published: PublishedRevision[];
  activeDraft: DraftRevision | null;
  available: boolean;
  unavailableReason?: RevisionFailure["code"] | "archived_year";
  selected?: DraftRevision | PublishedRevision;
  candidate?: RevisionCandidate | RevisionFailure;
  previousRefundPence?: number;
}
export interface ViewDependencies
  extends Pick<PublishDependencies, "store" | "purchase" | "candidate"> {
  original(leadId: string): Promise<AuthorizedFigures | null | "unavailable">;
}
export async function loadRevisionView(
  owner: OwnedRevisionCase,
  selector: string | undefined,
  deps: ViewDependencies = viewDependencies(),
): Promise<RevisionView | RevisionFailure> {
  const original = await deps.original(owner.leadId);
  if (!original || original === "unavailable")
    return { kind: "error", code: "unavailable" };
  const base: RevisionView = {
    kind: "original",
    original,
    published: [],
    activeDraft: null,
    available: false,
  };
  try {
    const purchase = await deps.purchase(owner.leadId, owner.taxYear);
    if ("kind" in purchase)
      return selector
        ? purchase
        : { ...base, unavailableReason: purchase.code };
    if (purchase.leadId !== owner.leadId || purchase.taxYear !== owner.taxYear)
      return { kind: "error", code: "not_found" };
    const [published, active] = await Promise.all([
      deps.store.listPublished(purchase.id),
      deps.store.activeDraft(purchase.id),
    ]);
    if (!published || published === "unavailable" || active === "unavailable")
      return selector ? { kind: "error", code: "unavailable" } : base;
    const shared = {
      ...base,
      published,
      activeDraft: active,
      available: owner.canCreateRevision !== false,
      ...(owner.canCreateRevision === false
        ? { unavailableReason: "archived_year" as const }
        : {}),
    };
    if (!selector) return shared;
    const selected = await deps.store.getRevision(selector, owner.leadId);
    if (selected === "unavailable")
      return { kind: "error", code: "unavailable" };
    if (
      !selected ||
      selected.leadId !== owner.leadId ||
      selected.purchaseId !== purchase.id
    )
      return { kind: "error", code: "not_found" };
    if (selected.status === "published")
      return { ...shared, kind: "published", selected };
    if (active?.id !== selected.id)
      return { kind: "error", code: "revision_required" };
    const predecessor =
      published.find((r) => r.id === selected.predecessorId)?.snapshot ??
      original;
    return {
      ...shared,
      kind: "draft",
      selected,
      candidate: await deps.candidate(owner, purchase),
      previousRefundPence: authorizedRefundPence(predecessor),
    };
  } catch {
    return selector ? { kind: "error", code: "unavailable" } : base;
  }
}

function viewDependencies(): ViewDependencies {
  const { store, purchase, candidate } = publicationDependencies();
  return {
    store,
    purchase,
    candidate,
    original: async (leadId) => {
      const bound = await readOriginalPaidReturn(leadId);
      return bound === "unavailable"
        ? bound
        : (bound?.figures ?? getAuthorizationStore().latestForLead(leadId));
    },
  };
}
