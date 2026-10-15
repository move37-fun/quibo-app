import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CaseReturnPage } from "@/components/case-journey/CaseReturnPage";
import { EXPENSE_TAXONOMY_SIGNED_OFF } from "@/config/expense-categories";
import { PAPER_POST_FLOW_ENABLED } from "@/config/paper-post";
import { TOKEN_JOURNEY_STEPPED } from "@/config/token-journey";
import { getPaymentStore } from "@/lib/billing/store";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { tokenJourneyContext } from "@/lib/journey/case-context";
export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Your return | Quibo",
  robots: { index: false, follow: false },
};
export default async function ReturnStepPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams?: Promise<{ revision?: string }>;
}) {
  // ⛔ FLAGS FIRST, BEFORE ANY OTHER WORK. This route is reachable directly and
  // not only through the redirector, so it must 404 exactly as its sibling
  // stations do while any of its three gates is closed. The route exists in the
  // tree either way; only the flags decide whether it answers.
  if (!PAPER_POST_FLOW_ENABLED || !EXPENSE_TAXONOMY_SIGNED_OFF) {
    notFound();
  }

  const { token } = await params;
  const revisionSelector = (await searchParams)?.revision;
  const documents = getCisDocumentStore();
  const resolved = await documents.resolveToken(token);

  // A guessed/bogus token should look like a page that doesn't exist.
  if (resolved.status === "not_found") notFound();

  // `findLeadForUnexpiredToken` deliberately ignores `identity_claimed`: a subbie
  // reaching the close has almost always already spent the CIS half.
  const leadId =
    resolved.status === "expired"
      ? null
      : await documents.findLeadForUnexpiredToken(token);

  // Turning off the new-purchase journey must never strand an existing paid token.
  if (
    !TOKEN_JOURNEY_STEPPED &&
    (!leadId || !(await getPaymentStore().successfulPaymentForLead(leadId)))
  )
    notFound();

  return CaseReturnPage({
    context: leadId ? tokenJourneyContext(leadId, token) : null,
    ownership: { kind: "token", token },
    expired: resolved.status === "expired",
    revisionSelector,
  });
}
