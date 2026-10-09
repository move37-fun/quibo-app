import "server-only";
import { CUSTOMER_DASHBOARD_ENABLED } from "@/config/customer-dashboard";
import { EXPENSE_TAXONOMY_SIGNED_OFF } from "@/config/expense-categories";
import { SA_PDF_TEMPLATE_VERSION } from "@/config/hmrc-pdf-layout";
import { canonicalTaxYear } from "@/config/live-questions";
import { PAPER_POST_FLOW_ENABLED } from "@/config/paper-post";
import { RETURN_REVISIONS_ENABLED } from "@/config/return-revisions";
import { RETAINED_RETURN_TEMPLATES } from "@/config/return-template-archive";
import {
  DEFAULT_TAX_REGION,
  isSupportedTaxRegion,
  isTaxRegion,
} from "@/config/tax-rates";
import { TOKEN_JOURNEY_STEPPED } from "@/config/token-journey";
import { requireCustomerApiSession } from "@/lib/auth/customer-session";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { getLeadStore } from "@/lib/leads/store";
import { findAdoptableCases } from "@/lib/live-questions/adopt";
import { promoteLeadArtefacts } from "@/lib/live-questions/promote";
import type { CaseFigureSubject } from "@/lib/recompute/load-case-figure";
import type { CaseOwnership } from "@/lib/upload/case-ownership";

/** Verified case context; selectors supplied by a browser never establish ownership. */
export interface OwnedRevisionCase {
  leadId: string;
  profileId: string | null;
  taxYear: string;
  subject: CaseFigureSubject;
  proof: CaseOwnership;
  canCreateRevision?: boolean;
}
export async function resolveRevisionOwnership(
  proof: CaseOwnership,
  mode: "create" | "archive" = "create",
): Promise<OwnedRevisionCase | null> {
  if (
    !RETURN_REVISIONS_ENABLED ||
    !PAPER_POST_FLOW_ENABLED ||
    !EXPENSE_TAXONOMY_SIGNED_OFF
  )
    return null;
  if (proof.kind === "token") {
    if (!TOKEN_JOURNEY_STEPPED) return null;
    const leadId = await getCisDocumentStore().findLeadForUnexpiredToken(
      proof.token,
    );
    if (!leadId) return null;
    const context = await getLeadStore().taxContextFor(leadId);
    if (!supportedContext(context, mode)) return null;
    return {
      leadId,
      profileId: null,
      taxYear: context.taxYear,
      canCreateRevision:
        canonicalTaxYear(context.taxYear) ===
        canonicalTaxYear(SA_PDF_TEMPLATE_VERSION),
      subject: { kind: "lead", leadId },
      proof,
    };
  }
  if (!CUSTOMER_DASHBOARD_ENABLED) return null;
  const gate = await requireCustomerApiSession();
  if (gate.status !== "ok" || !gate.profile.email) return null;
  const selected = (await findAdoptableCases(gate.profile.email)).find(
    (c) => c.leadId === proof.leadId,
  );
  if (!selected || !supportedContext(selected, mode)) return null;
  // Verified adoption establishes the database actor required for session writes.
  if (!(await promoteLeadArtefacts(selected.leadId, gate.profile.id)))
    return null;
  return {
    leadId: selected.leadId,
    profileId: gate.profile.id,
    taxYear: selected.taxYear,
    canCreateRevision:
      canonicalTaxYear(selected.taxYear) ===
      canonicalTaxYear(SA_PDF_TEMPLATE_VERSION),
    proof,
    subject: {
      kind: "profile",
      leadId: selected.leadId,
      profileId: gate.profile.id,
      taxYear: selected.taxYear,
      taxRegion: selected.taxRegion,
    },
  };
}
function supportedContext(
  context: { taxYear: string | null; taxRegion: unknown } | null,
  mode: "create" | "archive",
): context is {
  taxYear: string;
  taxRegion: import("@/config/tax-rates").TaxRegion | null;
} {
  if (
    !context?.taxYear ||
    (canonicalTaxYear(context.taxYear) !==
      canonicalTaxYear(SA_PDF_TEMPLATE_VERSION) &&
      !(
        mode === "archive" &&
        RETAINED_RETURN_TEMPLATES[canonicalTaxYear(context.taxYear) ?? ""]
      ))
  )
    return false;
  const region = context.taxRegion ?? DEFAULT_TAX_REGION;
  return isTaxRegion(region) && isSupportedTaxRegion(region);
}
