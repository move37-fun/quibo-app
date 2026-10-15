import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  CaseQuestionsPage,
  QuestionsLoadFailureNotice,
} from "@/components/case-journey/CaseQuestionsPage";
import { EXPENSE_TAXONOMY_SIGNED_OFF } from "@/config/expense-categories";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { tokenJourneyContext } from "@/lib/journey/case-context";
export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Check what we found | Quibo",
  robots: { index: false, follow: false },
};
async function TokenQuestionsPageContent({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams?: Promise<{ revision?: string }>;
}) {
  const { token } = await params;
  const revisionSelector = (await searchParams)?.revision;
  // See the module doc: the taxonomy gate, and deliberately not the dashboard's.
  if (!EXPENSE_TAXONOMY_SIGNED_OFF) notFound();

  // ⛔ THE LEAD COMES FROM THE TOKEN AND ONLY FROM THE TOKEN. There is no
  // `?case=` here and there must never be one: a case id in the URL would be a
  // caller-chosen claim with nothing between it and this subbie's spending.
  //
  // `findLeadForUnexpiredToken` deliberately ignores `identity_claimed`, so this
  // still answers for a token whose CIS half has been claimed — which is most
  // people by the time they reach this page.
  let leadId: string | null;
  try {
    leadId = await getCisDocumentStore().findLeadForUnexpiredToken(token);
  } catch (error) {
    console.error(
      "[questions] token lookup threw",
      error instanceof Error ? error.message : "unknown error",
    );
    return (
      <main className="mx-auto max-w-6xl p-6">
        <QuestionsLoadFailureNotice />
      </main>
    );
  }
  // Unknown, expired and bogus collapse into one null upstream, and a 404 keeps
  // them indistinguishable here.
  if (!leadId) notFound();

  return CaseQuestionsPage({
    context: tokenJourneyContext(leadId, token),
    revisionSelector,
  });
}
export default TokenQuestionsPageContent;
