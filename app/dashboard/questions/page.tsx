import { CaseQuestionsPage } from "@/components/case-journey/CaseQuestionsPage";
import { sessionJourneyContext } from "@/lib/journey/case-context";
export const dynamic = "force-dynamic";
/** A verified account enters the same Questions controller as a private link. */
export default async function QuestionsPage({
  searchParams,
}: {
  searchParams: Promise<{ case?: string; revision?: string }>;
}) {
  const query = await searchParams;
  return CaseQuestionsPage({
    context: await sessionJourneyContext(query.case),
    revisionSelector: query.revision,
  });
}
