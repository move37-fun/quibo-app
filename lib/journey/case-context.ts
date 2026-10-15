import "server-only";
import { notFound, redirect } from "next/navigation";
import { CUSTOMER_DASHBOARD_ENABLED } from "@/config/customer-dashboard";
import { EXPENSE_TAXONOMY_SIGNED_OFF } from "@/config/expense-categories";
import { requireCustomerSession } from "@/lib/auth/customer-session";
import { findAdoptableCases } from "@/lib/live-questions/adopt";
import type { ArtefactOwner } from "@/lib/live-questions/owner";
import { promoteLeadArtefacts } from "@/lib/live-questions/promote";
import type { CaseFigureSubject } from "@/lib/recompute/load-case-figure";
import type { CaseOwnership } from "@/lib/upload/case-ownership";

/** Server-only context, constructed after the entry route proves ownership. */
export interface CaseJourneyContext {
  leadId: string;
  ownership: CaseOwnership;
  artefactOwner: ArtefactOwner;
  figureSubject: CaseFigureSubject;
}

/** A token establishes the case, never a person inferred from the lead's email. */
export function tokenJourneyContext(
  leadId: string,
  token: string,
): CaseJourneyContext {
  return {
    leadId,
    ownership: { kind: "token", token },
    artefactOwner: { kind: "lead", leadId },
    figureSubject: { kind: "lead", leadId },
  };
}

/** A case selector is checked against the signed-in customer's verified email. */
export async function sessionJourneyContext(
  selectedId: string | undefined,
): Promise<CaseJourneyContext> {
  if (!CUSTOMER_DASHBOARD_ENABLED || !EXPENSE_TAXONOMY_SIGNED_OFF) notFound();
  const profile = await requireCustomerSession();
  const cases = profile.email ? await findAdoptableCases(profile.email) : [];
  const selected = cases.find((entry) => entry.leadId === selectedId);
  if (!selected) redirect("/dashboard");
  return {
    leadId: selected.leadId,
    ownership: { kind: "session", leadId: selected.leadId },
    artefactOwner: { kind: "profile", profileId: profile.id },
    figureSubject: {
      kind: "profile",
      leadId: selected.leadId,
      profileId: profile.id,
      taxYear: selected.taxYear,
      taxRegion: selected.taxRegion,
    },
  };
}

/** Adopt only before live roster reads; frozen purchases never need this mutation. */
export async function prepareCaseArtefacts(
  context: CaseJourneyContext,
): Promise<boolean> {
  if (context.artefactOwner.kind === "lead") return true;
  try {
    return await promoteLeadArtefacts(
      context.leadId,
      context.artefactOwner.profileId,
    );
  } catch {
    return false;
  }
}
