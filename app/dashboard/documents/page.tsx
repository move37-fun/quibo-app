import { CaseDocumentsPage } from "@/components/case-journey/CaseDocumentsPage";
import { sessionJourneyContext } from "@/lib/journey/case-context";
export const dynamic = "force-dynamic";
/** Thin account entry to the shared Documents station. */
export default async function DocumentsPage({
  searchParams,
}: {
  searchParams: Promise<{ case?: string }>;
}) {
  const { case: selectedId } = await searchParams;
  const context = await sessionJourneyContext(selectedId);
  return CaseDocumentsPage({
    leadId: context.leadId,
    ownership: context.ownership,
  });
}
